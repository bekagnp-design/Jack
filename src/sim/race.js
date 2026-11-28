// Race orchestration: createRace / step / snapshot. Deterministic, fixed 60 Hz.
// Owned by the SIM builder. The skeleton below is functional (karts drive, laps count,
// race finishes) so the rest of the team can work against it; physics/AI/items live in
// kart.js / ai.js / items.js.
//
// Tick order inside step() (keep it stable: replays depend on it):
//   1. state.tick++, clear state.events
//   2. countdown handling (karts frozen until GO)
//   3. for each kart by id: input (player or botInput) -> useItem -> stepKart
//   4. collideKarts (kart-kart)
//   5. track progress, checkpoints, laps, finish
//   6. stepItems (move/expire/hit), pickupBoxes
//   7. timers (shield/spin/boost/slow/itemCooldown) decrement
//   8. ranking (state.positions), race end check
//
// Online puppets (kart.puppet = 'human' | 'bot', see puppet.js and NETCODE.md): karts
// driven by another client. step() skips their input/physics/checkpoints (the net layer
// writes their pose and reported lap/progress via setPuppetState before each step), they
// push the local kart softly (kart.js collidePuppet), and local items never hit them.
// Single-player races have no puppets, so every puppet branch below is skipped.

import {
  COUNTDOWN_TICKS,
  DT,
  KART_COUNT,
  LAPS,
  MAX_RACE_TICKS,
} from './constants.js';
import { createRng } from './rng.js';
import { buildTrack, project, raceProgress, updateCheckpoint, CHECKPOINT_COUNT } from './track.js';
import { stepKart, collideKarts, createKart } from './kart.js';
import { botInput } from './ai.js';
import { stepItems, useItem, pickupBoxes } from './items.js';
import { BOT_PROFILES, DEFAULT_PLAYER_LIVERY } from './liveries.js';

/** Race ends this long after the player finishes (or when everybody has finished). */
export const RACE_END_GRACE_TICKS = 10 * 60;

/** @typedef {import('./track.js').Track} Track */

/**
 * @typedef {Object} Input
 * @property {boolean} left
 * @property {boolean} right
 * @property {boolean} useItem   edge or level; the sim fires only if item && itemCooldown===0
 * @property {boolean} [lookBack] looking back (camera flip); a rocket used meanwhile flies
 *                                backward. Missing = false (old replay logs stay valid).
 * @property {number} [steer]    optional analog steer -1 (left) .. 1 (right); overrides left/right
 * @property {number} [throttle] optional 0..1 (bots may lift); default 1 (auto-accelerate)
 */

/**
 * Create a race.
 * @param {Object} opts
 * @param {number|string} opts.seed
 * @param {Track|import('./track.js').TrackDef} opts.track  built track or a definition
 * @param {{livery?:{color:string, coin:string, number:number}, name?:string}} [opts.player]
 * @param {number} [opts.botCount=7]
 * @param {number} [opts.laps]
 * @param {number} [opts.playerGridSlot]  0 = pole; default = last slot
 * @returns {RaceState}
 */
export function createRace(opts) {
  const seed = opts.seed ?? 1;
  const track = opts.track && opts.track.points ? buildTrack(opts.track) : opts.track;
  const botCount = Math.min(opts.botCount ?? KART_COUNT - 1, KART_COUNT - 1);
  const total = botCount + 1;
  const playerSlot = Math.min(opts.playerGridSlot ?? total - 1, total - 1);
  const rng = createRng(seed);

  const karts = [];
  // bots fill the grid slots in profile order, skipping the player's slot
  let slot = 0;
  for (let id = 0; id < total; id++) {
    const isPlayer = id === 0;
    let gridSlot;
    if (isPlayer) gridSlot = playerSlot;
    else {
      if (slot === playerSlot) slot++;
      gridSlot = slot++;
    }
    const g = track.grid[gridSlot];
    const prof = isPlayer ? null : BOT_PROFILES[(id - 1) % BOT_PROFILES.length];
    const kart = createKart({
      id,
      x: g.x,
      z: g.z,
      y: g.y,
      heading: g.heading,
      isPlayer,
      name: isPlayer ? opts.player?.name || 'You' : prof.name,
      botSkill: isPlayer ? 0 : prof.skill,
      livery: isPlayer ? { ...DEFAULT_PLAYER_LIVERY, ...(opts.player?.livery || {}) } : { ...prof.livery },
    });
    kart.gridSlot = gridSlot;
    kart.trackIndex = g.i;
    kart.lastCheckpoint = CHECKPOINT_COUNT - 1;
    const p = project(track, kart.x, kart.z, g.i);
    kart.s = p.s;
    kart.progress = kartProgress(track, kart, p.s);
    karts.push(kart);
  }

  /** @type {RaceState} */
  const state = {
    tick: 0,
    seed,
    laps: opts.laps ?? track.laps ?? LAPS,
    track,
    rng,
    karts,
    items: [],
    boxes: track.boxes.map((b, i) => ({ id: i, x: b.x, z: b.z, y: b.y, activeAtTick: 0 })),
    events: [],
    phase: 'countdown',
    countdownTicks: COUNTDOWN_TICKS,
    positions: karts.map((k) => k.id).sort((a, b) => karts[a].gridSlot - karts[b].gridSlot),
    finishedCount: 0,
    playerId: 0,
    playerFinishTick: -1,
    result: null,
    nextItemId: 1,
  };
  rankKarts(state);
  return state;
}

/**
 * Advance the race by exactly one tick (1/60 s). Mutates state.
 * @param {RaceState} state
 * @param {Input} playerInput
 */
export function step(state, playerInput) {
  if (state.phase === 'finished') return state;
  state.tick++;
  state.events.length = 0;
  const track = state.track;

  // ---- countdown -----------------------------------------------------------
  if (state.phase === 'countdown') {
    const left = COUNTDOWN_TICKS - state.tick;
    state.countdownTicks = Math.max(0, left);
    if (state.tick === 1) state.events.push({ type: 'countdown', n: 3 });
    else if (left === 2 * 60) state.events.push({ type: 'countdown', n: 2 });
    else if (left === 60) state.events.push({ type: 'countdown', n: 1 });
    if (left <= 0) {
      state.phase = 'racing';
      state.events.push({ type: 'countdown', n: 0 });
    } else {
      // frozen on the grid (kart.js / audio may still show engine revs); the player may
      // already look back (camera only: nothing to use yet)
      const pk = state.karts[state.playerId ?? 0];
      if (pk) pk.lookBack = !!(playerInput && playerInput.lookBack);
      return state;
    }
  }

  // ---- karts ---------------------------------------------------------------
  for (const kart of state.karts) {
    if (kart.puppet) continue; // externally driven (puppet.js)
    const input = kart.isPlayer && !kart.finished ? playerInput || NO_INPUT : botInput(state, kart);
    kart.input = input;
    kart.lookBack = !!input.lookBack;
    if (input.useItem && kart.item && kart.itemCooldown === 0 && kart.spinTicks === 0) useItem(state, kart, kart.lookBack);
    const prevSurface = kart.surface;
    stepKart(kart, input, track, DT);
    if (kart.surface !== prevSurface) state.events.push({ type: 'surface', kartId: kart.id, surface: kart.surface });
    // barrier hits (kart.js cannot reach state.events): b = -1 means "wall"
    if (kart.wallImpact > 0.5) state.events.push({ type: 'collide', a: kart.id, b: -1, impulse: kart.wallImpact });
  }
  collideKarts(state);

  // ---- progress / laps -----------------------------------------------------
  for (const kart of state.karts) {
    const p = project(track, kart.x, kart.z, kart.trackIndex, _proj);
    kart.trackIndex = p.i;
    kart.s = p.s;
    kart.lateral = p.lateral;
    if (kart.puppet) {
      puppetProgress(state, kart);
      continue;
    }
    if (!kart.finished && updateCheckpoint(track, kart, p.s) === 'lap') {
      kart.lapTicks.push(state.tick);
      if (kart.lap > state.laps && !kart.finished) {
        kart.finished = true;
        kart.finishTick = state.tick;
        state.finishedCount++;
        kart.lap = state.laps; // stay on the final lap number for display
        state.events.push({ type: 'finish', kartId: kart.id, rank: state.finishedCount, tick: state.tick });
        if (kart.isPlayer) state.playerFinishTick = state.tick;
      } else if (kart.lap >= 1) {
        state.events.push({ type: 'lap', kartId: kart.id, lap: kart.lap });
      }
    }
    kart.progress = kart.finished
      ? raceProgress(track, state.laps + 1, 0) + (MAX_RACE_TICKS - kart.finishTick)
      : kartProgress(track, kart, p.s);
  }

  // ---- items ---------------------------------------------------------------
  stepItems(state);
  pickupBoxes(state);

  // ---- timers --------------------------------------------------------------
  for (const k of state.karts) {
    if (k.shieldTicks > 0) k.shieldTicks--;
    if (k.spinTicks > 0) k.spinTicks--;
    if (k.boostTicks > 0) k.boostTicks--;
    if (k.slowTicks > 0) k.slowTicks--;
    if (k.itemCooldown > 0) k.itemCooldown--;
  }

  // ---- ranking / end -------------------------------------------------------
  rankKarts(state);
  const allDone = state.finishedCount === state.karts.length;
  const grace =
    state.playerFinishTick >= 0 &&
    state.tick - state.playerFinishTick >= RACE_END_GRACE_TICKS &&
    !waitingForHumans(state);
  if (allDone || grace || state.tick >= MAX_RACE_TICKS) finishRace(state);
  return state;
}

/**
 * Puppet laps / finish come from the owning client (setPuppetState / setPuppetFinished):
 * count a reported finish once, keep the reported progress for the ranking.
 */
function puppetProgress(state, kart) {
  if (kart.finished && !kart._finSeen) {
    kart._finSeen = true;
    state.finishedCount++;
    state.events.push({ type: 'finish', kartId: kart.id, rank: state.finishedCount, tick: kart.finishTick });
  }
  if (kart.finished) kart.progress = raceProgress(state.track, state.laps + 1, 0) + (MAX_RACE_TICKS - kart.finishTick);
}

/** Online: the grace timer after the local player's finish waits for connected humans. */
function waitingForHumans(state) {
  for (const k of state.karts) if (k.puppet === 'human' && !k.finished && !k.puppetGone) return true;
  return false;
}

const NO_INPUT = Object.freeze({ left: false, right: false, useItem: false, lookBack: false });

/**
 * Anti-shortcut race distance. The lap distance s is measured relative to the last
 * checkpoint the kart actually passed (signed, so reversing over the line does not add a
 * lap) and capped just past the next checkpoint's window: skipping a checkpoint by cutting
 * across the infield gains no ranking distance.
 */
export function kartProgress(track, kart, s) {
  const L = track.length;
  const cps = track.checkpoints;
  const K = cps.length;
  const last = cps[kart.lastCheckpoint];
  const next = cps[(kart.lastCheckpoint + 1) % K];
  let gap = next - last;
  if (gap <= 0) gap += L;
  let rel = s - last;
  if (rel >= L / 2) rel -= L;
  else if (rel < -L / 2) rel += L;
  const cap = gap + L / K / 2;
  if (rel > cap) rel = cap;
  // lap counter refers to the start line: checkpoint k sits at last within lap `lap`
  return (kart.lap - 1) * L + last + rel;
}
const _proj = {};

/** Sort karts: finished by finishTick, then by race progress, tie -> lower id. */
function rankKarts(state) {
  const ks = state.karts;
  const order = ks.map((k) => k.id);
  order.sort((a, b) => {
    const ka = ks[a];
    const kb = ks[b];
    if (ka.finished !== kb.finished) return ka.finished ? -1 : 1;
    if (ka.finished) return ka.finishTick - kb.finishTick || a - b;
    return kb.progress - ka.progress || a - b;
  });
  state.positions = order;
  for (let r = 0; r < order.length; r++) ks[order[r]].place = r + 1;
}

function finishRace(state) {
  state.phase = 'finished';
  state.result = makeResult(state);
}

/**
 * @typedef {Object} RaceResult
 * @property {number|string} seed
 * @property {number} ticks           tick when the race ended
 * @property {number[]} order         kart ids by final rank (unfinished karts ranked by progress)
 * @property {number[]} finishTicks   per kart id, -1 if not finished
 * @property {number} playerRank      1-based
 * @property {number} playerFinishTick -1 if the player did not finish
 * @property {{id:number,name:string,rank:number,finishTick:number,livery:Object,isPlayer:boolean,bestLapTicks:number}[]} table
 * @property {string} hash            checksum of final state (replay verification)
 */
export function makeResult(state) {
  rankKarts(state);
  const table = state.positions.map((id, r) => {
    const k = state.karts[id];
    let best = -1;
    for (let i = 1; i < k.lapTicks.length; i++) {
      const d = k.lapTicks[i] - k.lapTicks[i - 1];
      if (best < 0 || d < best) best = d;
    }
    if (k.puppet && k.bestLapTicks > 0) best = k.bestLapTicks; // reported by its client
    return {
      id,
      name: k.name,
      rank: r + 1,
      finishTick: k.finished ? k.finishTick : -1,
      livery: k.livery,
      isPlayer: k.isPlayer,
      bestLapTicks: best,
    };
  });
  // unfinished karts: estimated finish from their average race pace, kept in rank order
  const est = estimateFinishTicks(state);
  for (const row of table) {
    row.estimated = !state.karts[row.id].finished;
    if (row.estimated) row.finishTick = est[row.id];
  }
  const player = state.karts[state.playerId];
  return {
    seed: state.seed,
    ticks: state.tick,
    order: state.positions.slice(),
    finishTicks: state.karts.map((k) => (k.finished ? k.finishTick : -1)),
    estimatedFinishTicks: est,
    playerRank: player.place,
    playerFinishTick: player.finished ? player.finishTick : -1,
    table,
    hash: stateHash(state),
  };
}

/**
 * Finish tick per kart id: real for finished karts, estimated for the rest
 * (remaining distance / average pace since GO), never earlier than the kart ranked ahead.
 */
export function estimateFinishTicks(state) {
  const L = state.track.length;
  const total = state.laps * L;
  const out = state.karts.map((k) => (k.finished ? k.finishTick : -1));
  let prev = 0;
  for (const id of state.positions) {
    const k = state.karts[id];
    if (k.finished) {
      prev = Math.max(prev, k.finishTick);
      continue;
    }
    const raced = Math.max(1, state.tick - COUNTDOWN_TICKS);
    const done = Math.max(0, k.progress);
    const pace = Math.max(done / raced, 1 / 60); // m per tick, at least 1 m/s
    const remaining = Math.max(0, total - k.progress);
    let t = Math.round(state.tick + remaining / pace);
    if (t <= prev) t = prev + 1;
    out[id] = t;
    prev = t;
  }
  return out;
}

/** FNV-1a checksum over the karts' quantized physics state, world items and rng state. */
const ITEM_CODE = { rocket: 1, oil: 2, turbo: 3, shield: 4, bomb: 5 };
export function stateHash(state) {
  let h = 0x811c9dc5;
  const mix = (v) => {
    const n = Math.round(v * 1000) | 0;
    h ^= n & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (n >>> 8) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (n >>> 16) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (n >>> 24) & 0xff;
    h = Math.imul(h, 0x01000193);
  };
  mix(state.tick);
  for (const k of state.karts) {
    mix(k.x);
    mix(k.z);
    mix(k.heading);
    mix(k.speed);
    mix(k.lap);
    mix(k.finishTick);
    mix(k.spinTicks);
    mix(ITEM_CODE[k.item] ?? 0);
  }
  mix(state.items.length);
  for (const it of state.items) {
    mix(it.id);
    mix(it.x);
    mix(it.z);
    mix(it.ttl);
  }
  const r = state.rng.getState() >>> 0;
  mix(r & 0xffff);
  mix(r >>> 16);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * Plain-data copy of everything the renderer / UI / audio need for one tick.
 * Never mutated by the sim afterwards; never read back by the sim.
 * @param {RaceState} state
 * @returns {Snapshot}
 */
export function snapshot(state) {
  return {
    tick: state.tick,
    phase: state.phase,
    laps: state.laps,
    countdownTicks: state.countdownTicks,
    positions: state.positions.slice(),
    karts: state.karts.map((k) => ({
      id: k.id,
      name: k.name,
      x: k.x,
      y: k.y,
      z: k.z,
      heading: k.heading,
      vx: k.vx,
      vz: k.vz,
      speed: k.speed,
      yawRate: k.yawRate,
      vy: k.vy ?? 0,
      pitch: k.pitch ?? 0,
      roll: k.roll ?? 0,
      latG: k.latG ?? 0,
      longG: k.longG ?? 0,
      brake: k.brake ?? 0,
      wallImpact: k.wallImpact ?? 0,
      steer: k.steer,
      slip: k.slip,
      rpm: k.rpm,
      throttle: k.throttle,
      onGround: k.onGround,
      surface: k.surface,
      lap: k.lap,
      s: k.s,
      progress: k.progress,
      place: k.place,
      finished: k.finished,
      finishTick: k.finishTick,
      item: k.item,
      lookBack: !!k.lookBack,
      itemCooldown: k.itemCooldown,
      shieldTicks: k.shieldTicks,
      spinTicks: k.spinTicks,
      boostTicks: k.boostTicks,
      slowTicks: k.slowTicks,
      isPlayer: k.isPlayer,
      puppet: k.puppet || false,
      livery: k.livery,
    })),
    items: state.items.map((it) => ({ ...it })),
    boxes: state.boxes.map((b) => ({ id: b.id, x: b.x, y: b.y, z: b.z, active: b.activeAtTick <= state.tick })),
    events: state.events.slice(),
    result: state.result,
  };
}

/**
 * @typedef {Object} Kart  see ARCHITECTURE.md "RaceState" for field docs
 * @typedef {Object} RaceState
 * @typedef {Object} Snapshot
 */
