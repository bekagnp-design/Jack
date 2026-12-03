// Race orchestration: createRace / step / snapshot. Deterministic, fixed 60 Hz.
// Owned by the SIM builder. The skeleton below is functional (karts drive, laps count,
// race finishes) so the rest of the team can work against it; physics/AI/items live in
// kart.js / ai.js / items.js.
//
// Tick order inside step() (keep it stable: replays depend on it; ROUND3.md 4.5):
//   1. state.tick++, clear state.events
//   2. countdown handling (karts frozen until GO; records the player's gas edge for the
//      rocket start)
//   3. for each kart by id: input (player or botInput) -> rocket start -> watchKart
//      (auto-reset) -> reset edge
//        resetting: stepReset, skip the rest of 3
//        else: useItem -> useSkill -> stepKart -> surface / wall / hop / drift events
//   4. collideKarts (kart-kart; skips resetting karts)
//   5. track progress, checkpoints, laps, finish
//   6. stepItems (rocket, oil, bomb, ball, trap) -> pickupBoxes -> stepSkills (wind-ups,
//      tether, ram contacts, bounce landing)
//   7. timers (shield, spin, boost, slow, itemCooldown, skillTicks, ramTicks, ghostTicks,
//      skillImmuneTicks, resetCooldown, hopTicks, overtakeCd) decrement
//   8. ranking (state.positions) -> overtake + passive skill charge -> race end check
//
// Online puppets (kart.puppet = 'human' | 'bot', see puppet.js and NETCODE.md): karts
// driven by another client. step() skips their input/physics/checkpoints (the net layer
// writes their pose and reported lap/progress via setPuppetState before each step), they
// push the local kart softly (kart.js collidePuppet), and local items never hit them.
// Single-player races have no puppets, so every puppet branch below is skipped.

import {
  COUNTDOWN_TICKS,
  DT,
  ITEM_CODE,
  KART_COUNT,
  LAPS,
  MAX_LAPS,
  MAX_RACE_TICKS,
  MIN_LAPS,
} from './constants.js';
import { createRng } from './rng.js';
import { clamp, cos, q, sin } from './math.js';
import { buildTrack, project, raceProgress, updateCheckpoint, CHECKPOINT_COUNT } from './track.js';
import { stepKart, collideKarts, createKart } from './kart.js';
import { getProfile } from './profiles.js';
import { botInput } from './ai.js';
import { stepItems, useItem, pickupBoxes } from './items.js';
import { BOT_PROFILES, DEFAULT_PLAYER_LIVERY } from './liveries.js';
import { pickBotLineup } from './lineup.js';
import { SKILL_FULL, SKILL_START, chargeSkills, grappleRelease, heroOf, skillOf, stepSkills, useSkill } from './skills.js';
import { canReset, startReset, stepReset, watchKart } from './reset.js';

/** Rocket start (ROUND3.md 2): gas press edge inside [GO - 18, GO + 12] ticks. */
export const ROCKET_START_EARLY = 18;
export const ROCKET_START_LATE = 12;
export const ROCKET_START_BOOST = 45;
export const ROCKET_START_BOT_CHANCE = 0.6; // x botSkill

/** Race ends this long after the player finishes (or when everybody has finished). */
export const RACE_END_GRACE_TICKS = 10 * 60;

/** @typedef {import('./track.js').Track} Track */

/**
 * The race-length option: an integer MIN_LAPS..MAX_LAPS, anything else (missing, 0, NaN,
 * "x") -> `fallback` (the track's laps, 3). Same answer on every client and the verifier.
 * @param {*} v
 * @param {number} [fallback=LAPS]
 */
export function normalizeLaps(v, fallback = LAPS) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return Number.isInteger(n) && n >= MIN_LAPS && n <= MAX_LAPS ? n : fallback;
}

/**
 * @typedef {Object} Input
 * @property {boolean} left
 * @property {boolean} right
 * @property {boolean} useItem   edge or level; the sim fires only if item && itemCooldown===0
 * @property {boolean} [lookBack] looking back (camera flip); a rocket used meanwhile flies
 *                                backward. Missing = false (old replay logs stay valid).
 * @property {boolean} [gas]      gas pedal. undefined = AUTO-GAS (legacy callers, v1 replays)
 * @property {boolean|number} [brake]  brake pedal (true == 1); reverse at standstill; bots pass 0..1
 * @property {boolean} [useSkill] hero skill button (edge)
 * @property {boolean} [reset]    reset button (edge): lift + drop onto the road
 * @property {number} [steer]    optional analog steer -1 (left) .. 1 (right); overrides left/right
 * @property {number} [throttle] optional analog 0..1, overrides gas (bots)
 */

/**
 * Create a race.
 * @param {Object} opts
 * @param {number|string} opts.seed
 * @param {Track|import('./track.js').TrackDef} opts.track  built track or a definition
 * @param {{livery?:{color:string, coin:string, number:number}, name?:string}} [opts.player]
 * @param {number} [opts.botCount=7]
 * @param {number} [opts.laps]  race length option (normalizeLaps); missing = the track's laps (3)
 * @param {number} [opts.playerGridSlot]  0 = pole; default = last slot
 * @param {'arcade'|'real'} [opts.physics]  physics profile (profiles.js); missing = 'arcade' (old logs)
 * @returns {RaceState}
 */
export function createRace(opts) {
  const seed = opts.seed ?? 1;
  const track = opts.track && opts.track.points ? buildTrack(opts.track) : opts.track;
  const botCount = Math.min(opts.botCount ?? KART_COUNT - 1, KART_COUNT - 1);
  const total = botCount + 1;
  const playerSlot = Math.min(opts.playerGridSlot ?? total - 1, total - 1);
  const rng = createRng(seed);
  const profile = getProfile(opts.physics);
  // bot heroes / bodies / names (own random stream: never shifts state.rng)
  const lineup = pickBotLineup(seed, opts.player?.livery || {}, botCount);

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
      name: isPlayer ? opts.player?.name || 'You' : lineup[id - 1].name,
      botSkill: isPlayer ? 0 : prof.skill,
      livery: isPlayer
        ? { ...DEFAULT_PLAYER_LIVERY, ...(opts.player?.livery || {}) }
        : { ...prof.livery, character: lineup[id - 1].character, body: lineup[id - 1].body },
    });
    kart.hero = heroOf(kart.livery.character);
    kart.skill = skillOf(kart.hero).id;
    kart.skillCharge = SKILL_START * 100;
    kart.gridSlot = gridSlot;
    kart.trackIndex = g.i;
    kart.lastCheckpoint = CHECKPOINT_COUNT - 1;
    const p = project(track, kart.x, kart.z, g.i);
    kart.s = p.s;
    kart.safeS = p.s;
    kart.progress = kartProgress(track, kart, p.s);
    karts.push(kart);
  }

  /** @type {RaceState} */
  const state = {
    tick: 0,
    seed,
    laps: normalizeLaps(opts.laps, track.laps ?? LAPS),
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
    physics: profile.id,
    profile,
  };
  rankKarts(state);
  for (const k of karts) k._pp = k.place;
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
      if (pk) {
        pk.lookBack = !!(playerInput && playerInput.lookBack);
        // rocket start: remember the last gas PRESS (holding it through gives nothing)
        const g = !!playerInput && playerInput.gas === true && playerInput.throttle == null;
        if (g && !pk._pg) pk._startEdge = state.tick;
        pk._pg = g;
        pk.gas = g;
      }
      return state;
    }
  }

  // ---- slipstream (real physics): targets from the previous tick's final positions ----
  if (state.profile.real) computeDraft(state);

  // ---- karts ---------------------------------------------------------------
  for (const kart of state.karts) {
    if (kart.puppet) continue; // externally driven (puppet.js)
    const human = kart.isPlayer && !kart.finished;
    const input = human ? playerInput || NO_INPUT : kart.resetTicks > 0 ? NO_INPUT : botInput(state, kart);
    kart.input = input;
    kart.lookBack = !!input.lookBack;
    if (!kart._startDone) rocketStart(state, kart, input, human);
    const resetEdge = !!input.reset && !kart._pr;
    const skillEdge = !!input.useSkill && !kart._pk;
    kart._pr = !!input.reset;
    kart._pk = !!input.useSkill;
    // auto-reset detectors first, then the button
    if (kart.resetTicks === 0 && !watchKart(state, kart, input) && resetEdge && canReset(state, kart)) {
      startReset(state, kart, 'manual');
    }
    if (kart.resetTicks > 0) {
      stepReset(state, kart); // hanging under the parachute: no input, no physics
      continue;
    }
    if (input.useItem && kart.item && kart.itemCooldown === 0 && kart.spinTicks === 0) useItem(state, kart, kart.lookBack);
    if (skillEdge) useSkill(state, kart);
    const prevSurface = kart.surface;
    const prevReverse = kart.reverse;
    stepKart(kart, input, track, DT, state.profile);
    if (kart.surface !== prevSurface) state.events.push({ type: 'surface', kartId: kart.id, surface: kart.surface });
    // barrier hits (kart.js cannot reach state.events): b = -1 means "wall"
    if (kart.wallImpact > 0.5) state.events.push({ type: 'collide', a: kart.id, b: -1, impulse: kart.wallImpact });
    if (kart._evHop) state.events.push({ type: 'hop', kartId: kart.id });
    if (kart._evDriftEnd) state.events.push({ type: 'drift_end', kartId: kart.id, ticks: kart._evDriftEnd });
    if (kart._evBoost) state.events.push({ type: 'boost', kartId: kart.id, cause: 'drift' });
    if (kart._evSkid) state.events.push({ type: 'brake_skid', kartId: kart.id, speed: kart.speed });
    if (kart.reverse !== prevReverse) state.events.push({ type: 'reverse', kartId: kart.id, on: kart.reverse });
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
    if (kart.resetTicks > 0) continue; // under the parachute: checkpoints / laps / progress untouched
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
  stepSkills(state);

  // ---- timers --------------------------------------------------------------
  for (const k of state.karts) {
    if (k.shieldTicks > 0) k.shieldTicks--;
    if (k.spinTicks > 0) k.spinTicks--;
    if (k.boostTicks > 0) k.boostTicks--;
    if (k.superTicks > 0 && (--k.superTicks === 0 || k.boostTicks === 0)) k.superTicks = 0;
    if (k.slowTicks > 0) k.slowTicks--;
    if (k.itemCooldown > 0) k.itemCooldown--;
    if (k.skillTicks > 0 && --k.skillTicks === 0) {
      if (k.tetherTo >= 0 && k.spinTicks === 0 && !(k.resetTicks > 0)) grappleRelease(state, k);
      k.tetherTo = -1;
      k.ramTicks = 0;
      k.bounceAir = false;
      k.skillWindup = 0;
      state.events.push({ type: 'skill_end', kartId: k.id, skill: k.skill });
    }
    if (k.ramTicks > 0) k.ramTicks--;
    if (k.ghostTicks > 0) k.ghostTicks--;
    if (k.skillImmuneTicks > 0) k.skillImmuneTicks--;
    if (k.resetCooldown > 0) k.resetCooldown--;
    if (k.overtakeCd > 0) k.overtakeCd--;
    if (k.hopTicks > 0) {
      k.hopTicks--;
      const p = k.hopTicks / 10;
      k.hop = q(4 * p * (1 - p));
    } else if (k.hop !== 0) k.hop = 0;
  }

  // ---- ranking / skill charge / end ----------------------------------------
  rankKarts(state);
  chargeSkills(state);
  const allDone = state.finishedCount === state.karts.length;
  const grace =
    state.playerFinishTick >= 0 &&
    state.tick - state.playerFinishTick >= RACE_END_GRACE_TICKS &&
    !waitingForHumans(state);
  if (allDone || grace || state.tick >= MAX_RACE_TICKS) finishRace(state);
  return state;
}

/** Slipstream cone: distance LUT (gap in m from the rear of the leader -> strength). */
const DRAFT_GAP = [0, 2, 4, 6, 8, 10, 12, 14];
const DRAFT_VAL = [1, 1, 0.9, 0.75, 0.55, 0.35, 0.15, 0];
export function draftStrength(gap) {
  if (gap <= 0) return 1;
  for (let i = 1; i < DRAFT_GAP.length; i++) {
    if (gap <= DRAFT_GAP[i]) {
      const t = (gap - DRAFT_GAP[i - 1]) / (DRAFT_GAP[i] - DRAFT_GAP[i - 1]);
      return DRAFT_VAL[i - 1] + (DRAFT_VAL[i] - DRAFT_VAL[i - 1]) * t;
    }
  }
  return 0;
}

/**
 * Real profile: tow strength of every kart from the karts ahead of it (id order, but the
 * result is a max, so order free). Writes kart._draftTarget; stepKart ramps kart.draft.
 */
export function computeDraft(state) {
  const ks = state.karts;
  for (const k of ks) k._draftTarget = 0;
  for (const a of ks) {
    if (a.puppet || a.resetTicks > 0) continue;
    const fx = cos(a.heading);
    const fz = sin(a.heading);
    let best = 0;
    for (const o of ks) {
      if (o === a || o.resetTicks > 0 || o.spinTicks > 0) continue;
      const dx = o.x - a.x;
      const dz = o.z - a.z;
      const gap = dx * fx + dz * fz - 1.9;
      if (gap <= 0 || gap >= 14) continue;
      if (fx * cos(o.heading) + fz * sin(o.heading) < 0.9) continue;
      const lat = -dx * fz + dz * fx;
      const hw = 1.1 - 0.02 * gap;
      const al = lat < 0 ? -lat : lat;
      if (al >= hw) continue;
      const t = draftStrength(gap) * (1 - al / hw);
      if (t > best) best = t;
    }
    a._draftTarget = best;
  }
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

// (no gas field: a missing input means auto-gas, like every legacy caller)
const NO_INPUT = Object.freeze({ left: false, right: false, useItem: false, lookBack: false });

/**
 * Rocket start. Player: a gas PRESS inside [GO - 18, GO + 12] ticks (still held) boosts;
 * holding the gas through the countdown gives nothing. Bots: one state.rng draw at GO.
 */
function rocketStart(state, kart, input, human) {
  const go = COUNTDOWN_TICKS;
  const fire = () => {
    kart.boostTicks = Math.max(kart.boostTicks, ROCKET_START_BOOST);
    state.events.push({ type: 'boost', kartId: kart.id, cause: 'start' });
  };
  if (!human) {
    kart._startDone = true;
    if (!kart.isPlayer && state.tick === go && state.rng.next() < kart.botSkill * ROCKET_START_BOT_CHANCE) fire();
    return;
  }
  if (typeof input.gas !== 'boolean' || input.throttle != null || state.tick > go + ROCKET_START_LATE) {
    kart._startDone = true; // auto-gas / analog: no rocket start
    return;
  }
  if (!input.gas) return;
  if (!kart._pg) kart._startEdge = state.tick;
  kart._startDone = true;
  if (kart._startEdge >= go - ROCKET_START_EARLY) fire();
}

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
    physics: state.physics || 'arcade',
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
    mix(k.resetTicks || 0);
    mix((k.skillCharge || 0) / 1000);
    mix(k.skillTicks || 0);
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
  // real physics: the extra state joins the hash (arcade hashes are unchanged)
  if (state.profile && state.profile.real) {
    for (const k of state.karts) {
      mix(k.engRpm);
      mix(k.alphaF * 100);
      mix(k.alphaR * 100);
      mix(k.draft);
      mix(k.lock);
      mix(k.flat || 0);
      mix(k.yawRate);
    }
  }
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
    physics: state.physics || 'arcade',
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
      rpmMax: state.profile.P.limiterRpm,
      draft: k.draft ?? 0,
      lock: k.lock ?? 0,
      lift: k.lift ?? 0,
      wl0: k.wl0 ?? 1,
      wl1: k.wl1 ?? 1,
      wl2: k.wl2 ?? 1,
      wl3: k.wl3 ?? 1,
      gripUse: k.gripUse ?? 0,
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
      // round 3: pedals / drift
      gas: !!k.gas,
      reverse: !!k.reverse,
      hop: k.hop ?? 0,
      hopTicks: k.hopTicks ?? 0,
      drift: k.drift ?? 0,
      driftTicks: k.driftTicks ?? 0,
      // round 3: reset
      resetTicks: k.resetTicks ?? 0,
      resetCooldown: k.resetCooldown ?? 0,
      ghostTicks: k.ghostTicks ?? 0,
      resetCount: k.resetCount ?? 0,
      // round 3: hero skill
      hero: k.hero,
      skill: k.skill,
      skillCharge01: clamp((k.skillCharge || 0) / (SKILL_FULL * 100), 0, 1),
      skillReady: (k.skillCharge || 0) >= SKILL_FULL * 100,
      skillTicks: k.skillTicks ?? 0,
      skillWindup: k.skillWindup ?? 0,
      ramTicks: k.ramTicks ?? 0,
      tetherTo: k.tetherTo ?? -1,
      skillImmuneTicks: k.skillImmuneTicks ?? 0,
      bounceAir: !!k.bounceAir,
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
