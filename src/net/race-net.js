// Online race core (see NETCODE.md "Race"). No rendering, no UI, no DOM: the game loop
// drives it once per sim tick. Every client steps its OWN kart with the normal sim and
// broadcasts a compact state; remote karts are puppets (src/sim/puppet.js) interpolated
// ~100 ms behind; the host also simulates the bots and broadcasts them. Items / skills /
// pickups / hits / bombs / finishes travel as small events piggybacked on the state
// messages and are re-created locally everywhere. Hits are decided by the VICTIM's client
// (bots: the host). The host publishes the final standings.
//
//   const net = createNetRace({ transport, start: go, players, player: {livery, name} });
//   // per frame:  for (let n = net.ticksDue(); n > 0; n--) { net.step(input); fan out events }
//   //             (or: net.beforeTick(input); step(net.race, input); net.afterTick();)
//   net.race            the RaceState to render (snapshot(net.race) as usual)
//   net.standings()     {final, rows:[{rank, slot, kartId, name, finishTick, ...}]}
//   net.onEvent((type, data) => ...)   'results' | 'host' | 'left' | 'status'
//   net.dispose()
//
// Casual trust: nothing here is verified (paid events use the deterministic replay path).

import { createRace, makeResult } from '../sim/race.js';
import { TICK_RATE } from '../sim/constants.js';
import { BOT_PROFILES } from '../sim/liveries.js';
import { pickBotLineup } from '../sim/lineup.js';
import { trackById } from '../sim/tracks/index.js';
import { buildTrack } from '../sim/track.js';
import { step as simStep } from '../sim/race.js';
import {
  applyNetHit,
  applyNetPickup,
  applyNetSkill,
  applyNetUse,
  claimNewItems,
  explodeNetItem,
  findNetItem,
  kartFlags,
  kartFlags2,
  makePuppet,
  releasePuppet,
  setKartLook,
  setPuppetFinished,
  setPuppetState,
  spawnNetItem,
  stepPuppets,
} from '../sim/puppet.js';
import {
  HIT_KIND,
  MAX_MESSAGE_BYTES,
  MSG,
  decodeEventList,
  decodeResults,
  decodeStateMsg,
  encodeEvent,
  encodeResults,
  messageBytes,
  packBotStates,
  packKartState,
  unpackBotStates,
} from './protocol.js';
import { createPuppetBuffer, delayFor, unwrapTick } from './interp.js';
import { electHost } from './room.js';
import { REALTIME_EVENTS_PER_SEC, ROOM_BUDGET_SHARE } from './config.js';

export const DEFAULT_HZ = 15; // own kart state rate (bots: half of it)
export const MIN_HZ = 3;
export const EVENT_REPEAT = 3; // every event tuple is sent in three messages (loss tolerance: 20 % loss -> 0.8 % lost)
export const FINISH_EVERY = 4; // a finish is repeated in every 4th state message after that
export const EXTRA_EV_GAP = 64; // ticks between overflow 'ev' messages (< 1/s)
export const MAX_MSGS_PER_SEC = 24; // hard budget per client (NETCODE.md: < 25/s)
export const RESULTS_REPEAT = 5; // host sends the final standings 5 times ...
export const RESULTS_GAP = 60; // ... one second apart
export const SILENT_GONE_TICKS = 600; // a human silent for 10 s no longer holds the race end
/**
 * A human missing from presence becomes a bot only after this long (ms), or at once on
 * their BYE: a reconnect (mobile network switch, Supabase presence leave + join) must not
 * hand a live player's kart to the host's bot brain for the rest of the race.
 */
export const LEAVE_GRACE_MS = 3000;
/** Puppets extrapolate (along their turn arc) at least this many ticks before holding: a 30 % loss burst + 200 ms lag otherwise ends in a snap. */
export const EXTRAP_MIN_TICKS = 24;

/**
 * State send rate for a room: 15 Hz on local / memory transports; on Supabase as much as
 * the plan's Realtime budget allows for one room (every message counts once sent and once
 * per receiver, so a room of N costs ~N^2 x rate x 1.6 events/s), clamped to 3..15 Hz.
 * @param {number} humans
 * @param {string} [kind]  transport.kind
 * @param {number} [budget]  events per second this room may use
 */
export function pickRates(humans, kind = 'supabase', budget = REALTIME_EVENTS_PER_SEC * ROOM_BUDGET_SHARE) {
  if (kind !== 'supabase' || humans <= 1) return DEFAULT_HZ;
  const perClient = budget / (humans * humans);
  return Math.max(MIN_HZ, Math.min(DEFAULT_HZ, Math.floor(perClient / 1.6)));
}

/** Estimated Realtime events per second of one room (sent + delivered), for docs / HUD. */
export function roomEventsPerSec(humans, hz, bots = 8 - humans) {
  const perHuman = hz + 0.5; // state + some overflow events
  const host = bots > 0 ? hz / 2 : 0;
  const sent = humans * perHuman + host;
  return sent * humans; // each message: 1 send + (humans - 1) deliveries
}

/** Does a room of `humans` fit the project's Realtime budget at its picked rate? (UI warning) */
export function roomFits(humans, kind = 'supabase', budget = REALTIME_EVENTS_PER_SEC * ROOM_BUDGET_SHARE) {
  if (kind !== 'supabase') return true;
  return roomEventsPerSec(humans, pickRates(humans, kind, budget)) <= budget;
}

/**
 * Canonical bot looks for a room race (same on every client): heroes not driven by a human,
 * profiles in slot order.
 * @returns {{livery:Object, name:string, botSkill:number}[]} one per bot slot (ascending)
 */
export function botLooks(seed, humanHeroes, botCount) {
  const lineup = pickBotLineup(seed, {}, 20).filter((l) => !humanHeroes.includes(l.character));
  const out = [];
  for (let j = 0; j < botCount; j++) {
    const prof = BOT_PROFILES[j % BOT_PROFILES.length];
    const l = lineup[j % lineup.length];
    out.push({ livery: { ...prof.livery, character: l.character, body: l.body }, name: l.name, botSkill: prof.skill });
  }
  return out;
}

const hypot = (x, z) => Math.sqrt(x * x + z * z);

/**
 * @param {Object} opts
 * @param {Object} opts.transport  joined transport (the room's)
 * @param {Object} opts.start      room 'start' info: {seed, track, laps, grid:{peerId:slot},
 *                                 hz?, hostId, startAtLocal, mySlot?}
 * @param {Object[]} [opts.players]  lobby players [{id, name, hero, body, color, number}]
 * @param {string} [opts.selfId]   my peer id (default transport.me.id)
 * @param {Object} [opts.track]    built Track or TrackDef (default trackById(start.track))
 * @param {{livery?:Object, name?:string}} [opts.player]  local kart look
 * @param {()=>number} [opts.now]  wall clock in the same domain as start.startAtLocal
 */
export function createNetRace(opts) {
  const transport = opts.transport;
  const go = opts.start;
  const selfId = opts.selfId || (transport.me && transport.me.id);
  const now = opts.now || (() => Date.now());
  const grid = { ...go.grid };
  const mySlot = Number.isInteger(go.mySlot) ? go.mySlot : grid[selfId];
  if (!Number.isInteger(mySlot)) throw new Error('createNetRace: I am not on the grid');
  const peerOfSlot = new Array(8).fill(null);
  for (const [id, s] of Object.entries(grid)) if (s >= 0 && s < 8) peerOfSlot[s] = id;
  const profiles = new Map((opts.players || []).map((p) => [p.id, p]));
  const hz = Math.max(MIN_HZ, Math.min(30, go.hz | 0 || DEFAULT_HZ));
  const stateInterval = Math.max(2, Math.round(TICK_RATE / hz));
  const botInterval = stateInterval * 2;

  let track = opts.track || trackById(go.track);
  if (track && track.points) track = buildTrack(track);
  const myProfile = profiles.get(selfId) || {};
  const player = opts.player || {
    name: myProfile.name,
    livery: { character: myProfile.hero, body: myProfile.body, color: myProfile.color, number: myProfile.number },
  };
  const race = createRace({ seed: go.seed, track, player, botCount: 7, laps: go.laps, physics: go.physics === 'real' ? 'real' : 'arcade', playerGridSlot: mySlot });
  const slotToKart = new Array(8).fill(-1);
  for (const k of race.karts) slotToKart[k.gridSlot] = k.id;
  const kartOf = (slot) => (slot >= 0 && slot < 8 ? slotToKart[slot] : -1);
  const slotOf = (id) => (id >= 0 && race.karts[id] ? race.karts[id].gridSlot : -1);

  /** per slot: 'me' | 'human' | 'bot' */
  const kinds = new Array(8).fill('bot');
  for (let s = 0; s < 8; s++) if (peerOfSlot[s]) kinds[s] = s === mySlot ? 'me' : 'human';
  let hostId = go.hostId || electHost((transport.presence ? transport.presence() : []).filter((p) => p.id in grid));
  const isHost = () => hostId === selfId;

  // canonical looks: humans from their lobby profile, bots from the seed
  const humanHeroes = [];
  for (let s = 0; s < 8; s++) {
    const p = peerOfSlot[s] && profiles.get(peerOfSlot[s]);
    if (p && p.hero) humanHeroes.push(p.hero);
  }
  if (player.livery && player.livery.character) humanHeroes.push(player.livery.character);
  const looks = botLooks(go.seed, humanHeroes, kinds.filter((k) => k === 'bot').length);
  let bi = 0;
  for (let s = 0; s < 8; s++) {
    const k = race.karts[kartOf(s)];
    if (kinds[s] === 'bot') {
      const look = looks[bi++];
      k.name = look.name;
      setKartLook(k, look.livery);
      k.botSkill = look.botSkill;
      if (!isHost()) makePuppet(race, k.id, { kind: 'bot', botSkill: look.botSkill });
    } else if (kinds[s] === 'human') {
      const p = profiles.get(peerOfSlot[s]) || {};
      const livery = {};
      if (p.hero) livery.character = p.hero;
      if (p.body) livery.body = p.body;
      if (p.color) livery.color = p.color;
      if (Number.isFinite(p.number)) livery.number = p.number;
      makePuppet(race, k.id, { kind: 'human', name: p.name || 'Racer', livery, botSkill: 0.75 });
      k.peerId = peerOfSlot[s];
    }
  }
  race.karts[race.playerId].peerId = selfId;

  // ---------------------------------------------------------------- state
  const buffers = new Array(8).fill(null);
  const makeBuffer = (slot) => {
    const iv = kinds[slot] === 'bot' ? botInterval : stateInterval;
    return createPuppetBuffer({ delay: delayFor(iv), maxExtrap: Math.max(EXTRAP_MIN_TICKS, 2 * iv + 4) });
  };
  for (let s = 0; s < 8; s++) if (kinds[s] !== 'me') buffers[s] = makeBuffer(s);

  const inbox = [];
  const pending = []; // remote events waiting for their display tick
  const seen = new Map(); // peer -> Set(seq)
  const deadNets = new Set(); // "o:s" of items consumed somewhere (hit before its FIRE arrived)
  const itemNet = new Map(); // local item id -> net {o, s}
  const netSeq = new Array(8).fill(0); // item sequence per owner slot
  let outbox = []; // {e, seq, tick, sent, sticky}
  let mySeq = 1;
  let frame = 0;
  let stateCount = 0;
  let lastEvFrame = -1e9;
  let lastHostTick = 0;
  let final = null; // {endTick, rows} from the host (or mine as host)
  let resultsSent = 0;
  let resultsAt = 0;
  let disposed = false;
  const maxBytes = { st: 0, bt: 0, ev: 0, rs: 0 };
  const listeners = new Set();
  const emit = (type, data) => {
    for (const fn of [...listeners]) {
      try {
        fn(type, data);
      } catch (err) {
        console.error('[race-net]', type, err);
      }
    }
  };
  const netKey = (n) => `${n.o}:${n.s}`;

  // ---------------------------------------------------------------- inbound
  const unsubs = [
    transport.on(MSG.STATE, (d, from) => inbox.push({ t: MSG.STATE, d, from })),
    transport.on(MSG.BOTS, (d, from) => inbox.push({ t: MSG.BOTS, d, from })),
    transport.on(MSG.EVENTS, (d, from) => inbox.push({ t: MSG.EVENTS, d, from })),
    transport.on(MSG.RESULTS, (d, from) => inbox.push({ t: MSG.RESULTS, d, from })),
    transport.on(MSG.BYE, (_d, from) => {
      byes.add(from);
      checkDepartures();
    }),
    transport.on('presence', (list) => onPresence(list)),
    transport.on('status', (s) => emit('status', s)),
  ];

  // presence bookkeeping: who is listed now, since when a racer is missing, who said bye
  const present = new Set(Object.keys(grid));
  const lastMeta = new Map(); // peer -> last presence meta (election of a briefly missing host)
  const absentSince = new Array(8).fill(null);
  const byes = new Set();
  const departed = new Array(8).fill(false);

  function onPresence(list) {
    if (disposed) return;
    present.clear();
    for (const p of list) {
      present.add(p.id);
      if (p.id in grid) lastMeta.set(p.id, p);
    }
    const t = now();
    for (let s = 0; s < 8; s++) {
      const peer = peerOfSlot[s];
      if (!peer || s === mySlot) continue;
      if (present.has(peer)) absentSince[s] = null;
      else if (absentSince[s] === null) absentSince[s] = t;
    }
    checkDepartures();
  }

  /** Missing humans past the grace (or who said bye) become bots; then elect the host. */
  function checkDepartures() {
    if (disposed) return;
    const t = now();
    for (let s = 0; s < 8; s++) {
      if (kinds[s] !== 'human' || absentSince[s] === null) continue;
      const peer = peerOfSlot[s];
      if (!byes.has(peer) && t - absentSince[s] < LEAVE_GRACE_MS) continue;
      // departure: the human becomes a bot (simulated by the host from where they are)
      kinds[s] = 'bot';
      departed[s] = true;
      const k = race.karts[kartOf(s)];
      k.puppetGone = true;
      if (k.puppet) k.puppet = 'bot';
      emit('left', { peerId: peer, slot: s, kartId: k.id });
    }
    elect();
  }

  /** Host = earliest joiner among the racers still here (listed, or missing < the grace). */
  function elect() {
    const racers = [];
    for (const id of Object.keys(grid)) {
      const s = grid[id];
      const here = id === selfId || (kinds[s] === 'human' && (present.has(id) || absentSince[s] !== null));
      if (!here) continue;
      racers.push(lastMeta.get(id) || (id === selfId && transport.me) || { id, joinedAt: Infinity });
    }
    const nh = electHost(racers);
    if (nh && nh !== hostId) {
      const prev = hostId;
      const wasHost = isHost();
      hostId = nh;
      if (wasHost && !isHost()) dropBots();
      emit('host', { hostId, prev });
    }
    if (isHost()) adoptBots();
  }

  /** A departed human is back (same peer: a reconnect, not a reload): their kart again. */
  function rejoin(s) {
    const k = race.karts[kartOf(s)];
    if (k.finished && !k.puppet) return; // the host's bot already finished it: keep that
    kinds[s] = 'human';
    departed[s] = false;
    absentSince[s] = null;
    byes.delete(peerOfSlot[s]);
    if (!k.puppet) makePuppet(race, k.id, { kind: 'human' });
    else k.puppet = 'human';
    k.puppetGone = false;
    buffers[s] = makeBuffer(s);
    emit('back', { peerId: peerOfSlot[s], slot: s, kartId: k.id });
    elect(); // a returning earlier joiner is the host again
  }

  /** No longer the host (the real host is back after I lost sight of it): bots are puppets again. */
  function dropBots() {
    for (let s = 0; s < 8; s++) {
      if (kinds[s] !== 'bot' || s === mySlot) continue;
      const k = race.karts[kartOf(s)];
      if (k.puppet || k.finished) continue;
      makePuppet(race, k.id, { kind: 'bot', botSkill: k.botSkill });
      buffers[s] = makeBuffer(s);
    }
  }

  /** As host: simulate every bot slot locally (first race start, migration, departures). */
  function adoptBots() {
    for (let s = 0; s < 8; s++) {
      if (kinds[s] !== 'bot') continue;
      const k = race.karts[kartOf(s)];
      if (!k.puppet) continue;
      // never pull a finished bot back into the race
      if (k.finished) {
        k.puppet = false;
        continue;
      }
      releasePuppet(race, k.id);
      netSeq[s] = Math.max(netSeq[s], 50000 + (frame & 0x3fff)); // new owner, fresh item ids
    }
  }

  function seenBefore(from, seq) {
    let set = seen.get(from);
    if (!set) seen.set(from, (set = new Set()));
    if (set.has(seq)) return true;
    set.add(seq);
    if (set.size > 600) {
      let n = 0;
      for (const v of set) {
        set.delete(v);
        if (++n >= 300) break;
      }
    }
    return false;
  }

  function subjectSlot(e) {
    if (e.kind === 'hit') return e.victim;
    if (e.kind === 'boom') return e.net.o;
    return e.slot;
  }

  function queueEvents(list, msgTick, from) {
    for (const e of list) {
      if (seenBefore(from, e.seq)) continue;
      const s = subjectSlot(e);
      const buf = buffers[s];
      const delay = buf ? buf.currentDelay() : delayFor(stateInterval);
      pending.push({ due: msgTick - e.age + delay, e });
    }
  }

  function drainInbox() {
    while (inbox.length) {
      const m = inbox.shift();
      const fromSlot = grid[m.from];
      if (!Number.isInteger(fromSlot)) continue; // not in this race (late joiner)
      if (m.t === MSG.STATE) {
        const msg = decodeStateMsg(m.d);
        if (!msg) continue;
        const tick = unwrapTick(msg.state.tick, race.tick);
        if (kinds[fromSlot] === 'bot' && departed[fromSlot] && present.has(m.from) && !byes.has(m.from)) rejoin(fromSlot);
        if (kinds[fromSlot] === 'human') {
          buffers[fromSlot].push(tick, msg.state, race.tick);
          const k = race.karts[kartOf(fromSlot)];
          if (k.puppetGone && k.puppet === 'human') k.puppetGone = false;
        }
        queueEvents(msg.events, tick, m.from);
      } else if (m.t === MSG.BOTS) {
        if (m.from !== hostId || isHost()) continue;
        const b = unpackBotStates(m.d);
        if (!b) continue;
        const tick = unwrapTick(b.tick, race.tick);
        lastHostTick = tick;
        for (const { slot, state } of b.bots) {
          if (kinds[slot] !== 'bot') continue;
          if (buffers[slot].delay !== delayFor(botInterval)) buffers[slot] = makeBuffer(slot); // human -> bot
          buffers[slot].push(tick, state, race.tick);
        }
      } else if (m.t === MSG.EVENTS) {
        if (!Array.isArray(m.d) || typeof m.d[0] !== 'number') continue;
        queueEvents(decodeEventList(m.d.slice(1)), unwrapTick(m.d[0], race.tick), m.from);
      } else if (m.t === MSG.RESULTS) {
        if (m.from !== hostId && final) continue;
        const r = decodeResults(m.d);
        if (r && !final) {
          final = r;
          // the host's word ends the race here too (no extra local grace period)
          if (race.phase !== 'finished') {
            race.phase = 'finished';
            race.result = makeResult(race);
          }
          emit('results', standings());
        }
      }
    }
  }

  function applyDue() {
    if (!pending.length) return;
    pending.sort((a, b) => a.due - b.due);
    let n = 0;
    while (n < pending.length && pending[n].due <= race.tick) n++;
    const due = pending.splice(0, n);
    for (const p of due) applyEvent(p.e, race.tick - p.due);
  }

  function puppetAt(slot) {
    const id = kartOf(slot);
    const k = id >= 0 ? race.karts[id] : null;
    return k && k.puppet ? k : null;
  }

  function applyEvent(e, late) {
    switch (e.kind) {
      case 'fire': {
        const k = puppetAt(e.slot);
        if (!k) return;
        const net = { o: e.slot, s: e.net };
        if (deadNets.has(netKey(net))) return;
        const it = spawnNetItem(race, {
          type: e.type,
          owner: k.id,
          targetId: kartOf(e.target),
          x: e.x,
          z: e.z,
          y: e.y,
          heading: e.heading,
          speed: e.speed,
          dir: e.dir,
          net,
          age: late,
        });
        if (it) itemNet.set(it.id, net);
        return;
      }
      case 'use': {
        const k = puppetAt(e.slot);
        if (k) applyNetUse(race, k, e.type);
        return;
      }
      case 'pick': {
        const k = puppetAt(e.slot);
        if (k) applyNetPickup(race, e.box, k.id);
        return;
      }
      case 'hit': {
        if (e.net) deadNets.add(netKey(e.net));
        const k = puppetAt(e.victim);
        if (!k) return;
        applyNetHit(race, k.id, e.cause, kartOf(e.by), { hitKind: e.hitKind, net: e.net });
        return;
      }
      case 'boom':
        deadNets.add(netKey(e.net));
        explodeNetItem(race, e.net, e.x, e.z);
        return;
      case 'skill': {
        const k = puppetAt(e.slot);
        if (k) applyNetSkill(race, k, kartOf(e.target));
        return;
      }
      case 'finish': {
        const k = puppetAt(e.slot);
        if (k) setPuppetFinished(race, k, e.finishTick, e.bestLapTicks);
        return;
      }
      default:
    }
  }

  // ---------------------------------------------------------------- outbound
  function queue(e, tick, sticky = false) {
    outbox.push({ e, seq: mySeq++, tick, sent: 0, sticky });
  }

  function recordOf(k) {
    return {
      x: k.x,
      z: k.z,
      y: k.y,
      heading: k.heading,
      speed: k.speed,
      steer: k.steer,
      slip: k.slip,
      lap: k.lap,
      progress: k.progress,
      item: k.item,
      flags: kartFlags(k),
      flags2: kartFlags2(k),
    };
  }

  function bestLap(k) {
    let best = -1;
    for (let i = 1; i < k.lapTicks.length; i++) {
      const d = k.lapTicks[i] - k.lapTicks[i - 1];
      if (best < 0 || d < best) best = d;
    }
    return best;
  }

  const isLocal = (k) => !!k && !k.puppet;

  /** Turn this tick's local happenings into outgoing events. */
  function collect() {
    const tick = race.tick;
    for (const it of claimNewItems(race, isLocal, (it) => {
      const s = slotOf(it.owner);
      return { o: s, s: ++netSeq[s] };
    })) {
      itemNet.set(it.id, it.net);
      const owner = race.karts[it.owner];
      let dir = it.dir === -1 ? -1 : 1;
      if (it.type === 'ball' && owner) dir = it.vx * Math.cos(owner.heading) + it.vz * Math.sin(owner.heading) < 0 ? -1 : 1;
      queue(
        {
          kind: 'fire',
          slot: it.net.o,
          type: it.type,
          net: it.net.s,
          x: it.x,
          z: it.z,
          y: it.y ?? 0,
          heading: it.heading,
          speed: hypot(it.vx, it.vz),
          dir,
          target: slotOf(it.targetId),
        },
        tick,
      );
    }
    const evs = race.events;
    for (const e of evs) {
      if (e.remote) continue;
      const k = e.kartId !== undefined ? race.karts[e.kartId] : null;
      switch (e.type) {
        case 'item_pickup':
          if (isLocal(k) && e.boxId >= 0) queue({ kind: 'pick', slot: k.gridSlot, box: e.boxId }, tick);
          break;
        case 'turbo':
        case 'shield_on':
          if (isLocal(k)) queue({ kind: 'use', slot: k.gridSlot, type: e.type === 'turbo' ? 'turbo' : 'shield' }, tick);
          break;
        case 'skill_use':
          if (isLocal(k)) queue({ kind: 'skill', slot: k.gridSlot, target: slotOf(e.targetId ?? -1) }, tick);
          break;
        case 'hit':
        case 'oil_spin':
        case 'shield_block':
        case 'skill_hit': {
          if (!isLocal(k)) break;
          if (e.type === 'skill_hit' && evs.some((h) => h.type === 'hit' && h.kartId === e.kartId && (h.cause === 'skill' || h.cause === 'trap'))) break;
          const net = e.item !== undefined ? itemNet.get(e.item) || null : null;
          if (net) deadNets.add(netKey(net));
          queue(
            {
              kind: 'hit',
              victim: k.gridSlot,
              by: slotOf(e.by ?? -1),
              cause: e.type === 'oil_spin' ? 'oil' : e.type === 'skill_hit' ? 'skill' : e.cause || 'rocket',
              hitKind: e.type === 'shield_block' ? HIT_KIND.BLOCKED : e.type === 'skill_hit' ? HIT_KIND.SLOWED : HIT_KIND.HIT,
              net,
            },
            tick,
          );
          break;
        }
        case 'bomb_explode': {
          const net = e.item !== undefined ? itemNet.get(e.item) : null;
          if (net) {
            deadNets.add(netKey(net));
            queue({ kind: 'boom', net, x: e.x, z: e.z }, tick);
          }
          break;
        }
        case 'finish':
          if (isLocal(k)) queue({ kind: 'finish', slot: k.gridSlot, finishTick: k.finishTick, bestLapTicks: bestLap(k) }, tick, true);
          break;
        default:
      }
    }
  }

  /** Fill `d` with outbox tuples while the message stays under the byte budget. */
  function fill(type, d, includeSticky) {
    const take = (entry) => {
      const t = encodeEvent({ ...entry.e, seq: entry.seq, age: Math.min(255, Math.max(0, race.tick - entry.tick)) });
      d.push(t);
      if (messageBytes(type, selfId, d) >= MAX_MESSAGE_BYTES) {
        d.pop();
        return false;
      }
      entry.sent++;
      entry.last = stateCount;
      return true;
    };
    // fresh first, then second copies, then sticky repeats
    const sticky = includeSticky ? outbox.filter((e) => e.sticky && e.sent >= EVENT_REPEAT).sort((a, b) => (a.last || 0) - (b.last || 0)) : [];
    for (const pass of [0, 1, 2]) {
      for (const entry of pass === 2 ? sticky : outbox) {
        if (d.length >= 12) break;
        if (pass === 0 && entry.sent === 0) take(entry);
        else if (pass === 1 && entry.sent > 0 && entry.sent < EVENT_REPEAT) take(entry);
        else if (pass === 2) take(entry);
      }
    }
    outbox = outbox.filter((e) => e.sticky || e.sent < EVENT_REPEAT);
  }

  const sendTimes = [];
  /** Messages sent in the last second (wall clock), for the optional overflow messages. */
  function recentSends() {
    const t = now();
    while (sendTimes.length && t - sendTimes[0] >= 1000) sendTimes.shift();
    return sendTimes.length;
  }

  function send(type, d) {
    sendTimes.push(now());
    const bytes = messageBytes(type, selfId, d);
    if (bytes > maxBytes[type]) maxBytes[type] = bytes;
    return transport.send(type, d);
  }

  // Sends are due by tick, but also spaced in wall-clock time: a client that runs many
  // ticks in one frame (tab back from the background, a slow device catching up) must not
  // burst a dozen state messages at once (the transports cap at 25/s and would drop them).
  let stateDue = false;
  let botsDue = false;
  let lastStateAt = -1e12;
  let lastBotsAt = -1e12;
  const tickMs = 1000 / TICK_RATE;
  function flush() {
    frame++;
    const me = race.karts[race.playerId];
    const over = race.phase === 'finished'; // after the race: slow keep-alive, no bots
    const iv = over ? stateInterval * 4 : stateInterval;
    if (frame % iv === mySlot % stateInterval) stateDue = true;
    if (!over && isHost() && frame % botInterval === (mySlot + 1) % botInterval) botsDue = true;
    const wall = now();
    if (stateDue && wall - lastStateAt >= iv * tickMs * 0.7) {
      stateDue = false;
      lastStateAt = wall;
      stateCount++;
      const d = [packKartState(race.tick, recordOf(me))];
      fill(MSG.STATE, d, stateCount % FINISH_EVERY === 0);
      send(MSG.STATE, d);
    } else if (!over && outbox.some((e) => e.sent === 0) && recentSends() < MAX_MSGS_PER_SEC - 3 && frame - lastEvFrame >= EXTRA_EV_GAP && frame % stateInterval === (mySlot + (stateInterval >> 1)) % stateInterval) {
      // overflow: events that did not fit into the last state message
      const d = [race.tick & 0xffff];
      fill(MSG.EVENTS, d, false);
      if (d.length > 1) {
        lastEvFrame = frame;
        send(MSG.EVENTS, d);
      }
    }
    if (botsDue && !over && isHost() && wall - lastBotsAt >= botInterval * tickMs * 0.7) {
      botsDue = false;
      lastBotsAt = wall;
      const bots = [];
      for (const k of race.karts) if (k.id !== race.playerId && !k.puppet) bots.push({ slot: k.gridSlot, state: recordOf(k) });
      if (bots.length) send(MSG.BOTS, packBotStates(race.tick, bots));
    }
    // host: final standings, repeated
    if (isHost() && race.phase === 'finished') {
      if (!final) {
        final = hostStandings();
        emit('results', standings());
      }
      if (resultsSent < RESULTS_REPEAT && frame >= resultsAt) {
        resultsSent++;
        resultsAt = frame + RESULTS_GAP;
        send(MSG.RESULTS, encodeResults(final.rows, final.endTick));
      }
    }
  }

  /** Host: canonical standings from its race (finished by finishTick then slot, then the rest). */
  function hostStandings() {
    const res = race.result || makeResult(race);
    const est = res.estimatedFinishTicks || [];
    const rows = res.table.map((r) => {
      const k = race.karts[r.id];
      return {
        slot: k.gridSlot,
        finishTick: k.finished ? k.finishTick : est[r.id] ?? -1,
        bestLapTicks: r.bestLapTicks ?? -1,
        estimated: !k.finished,
        _rank: r.rank,
      };
    });
    rows.sort((a, b) => {
      if (a.estimated !== b.estimated) return a.estimated ? 1 : -1;
      if (!a.estimated) return a.finishTick - b.finishTick || a.slot - b.slot;
      return a._rank - b._rank;
    });
    for (const r of rows) delete r._rank;
    return { endTick: race.tick, rows };
  }

  function rowsToStandings(rows, isFinal, endTick) {
    return {
      final: isFinal,
      endTick,
      rows: rows.map((r, i) => {
        const id = kartOf(r.slot);
        const k = race.karts[id];
        return {
          rank: i + 1,
          slot: r.slot,
          kartId: id,
          peerId: peerOfSlot[r.slot],
          name: k.name,
          livery: k.livery,
          isHuman: !!peerOfSlot[r.slot],
          isMe: r.slot === mySlot,
          finishTick: r.finishTick,
          bestLapTicks: r.bestLapTicks,
          estimated: !!r.estimated,
        };
      }),
    };
  }

  function standings() {
    if (final) return rowsToStandings(final.rows, true, final.endTick);
    // provisional: the local ranking
    const rows = race.positions.map((id) => {
      const k = race.karts[id];
      return { slot: k.gridSlot, finishTick: k.finished ? k.finishTick : -1, bestLapTicks: k.puppet ? k.bestLapTicks ?? -1 : bestLap(k), estimated: !k.finished };
    });
    return rowsToStandings(rows, false, race.tick);
  }

  // ---------------------------------------------------------------- per tick
  function beforeTick(input) {
    if (absentSince.some((a) => a !== null)) checkDepartures();
    drainInbox();
    const display = race.tick + 1;
    for (let s = 0; s < 8; s++) {
      const buf = buffers[s];
      const k = race.karts[kartOf(s)];
      if (!buf || !k.puppet) continue;
      const smp = buf.sample(display);
      if (smp) setPuppetState(k, smp);
      if (k.puppet === 'human' && race.phase === 'racing' && buf.age(display) > SILENT_GONE_TICKS) k.puppetGone = true;
    }
    return input;
  }

  let lastTick = -1;
  function afterTick() {
    if (race.tick === lastTick) {
      // the sim did not advance (race over): do not re-send the last tick's events
      race.events.length = 0;
      applyDue();
      flush();
      return;
    }
    lastTick = race.tick;
    stepPuppets(race);
    applyDue();
    collect();
    flush();
  }

  if (isHost()) adoptBots();

  const api = {
    race,
    mySlot,
    selfId,
    hz,
    stateInterval,
    botInterval,
    get hostId() {
      return hostId;
    },
    isHost,
    kartOf,
    slotOf,
    peerOf: (slot) => peerOfSlot[slot] || null,
    /** Sim ticks to run now to stay on the shared race clock (0 before the start time). */
    ticksDue(t = now(), max = 8) {
      if (race.phase === 'finished') return 0;
      const target = Math.floor(((t - go.startAtLocal) * TICK_RATE) / 1000);
      return Math.max(0, Math.min(max, target - race.tick));
    },
    /** Milliseconds until the shared start (countdown tick 0); <= 0 once running. */
    msToStart(t = now()) {
      return go.startAtLocal - t;
    },
    beforeTick,
    afterTick,
    /** beforeTick + sim step + afterTick. Returns the race state. */
    step(input) {
      beforeTick(input);
      simStep(race, input);
      afterTick();
      return race;
    },
    /** After the race (step() no longer advances): keep the network going (results). */
    poll() {
      if (absentSince.some((a) => a !== null)) checkDepartures();
      drainInbox();
      afterTick();
    },
    remoteKarts() {
      const out = [];
      for (let s = 0; s < 8; s++) {
        if (s === mySlot) continue;
        const k = race.karts[kartOf(s)];
        const buf = buffers[s];
        out.push({
          kartId: k.id,
          slot: s,
          peerId: peerOfSlot[s],
          kind: peerOfSlot[s] && kinds[s] === 'human' ? 'human' : 'bot',
          simulatedHere: !k.puppet,
          name: k.name,
          gone: !!k.puppetGone,
          age: buf && k.puppet ? buf.age(race.tick) : 0,
        });
      }
      return out;
    },
    standings,
    /** RaceResult-like object for ui.showResults (final standings mapped to local ids). */
    result() {
      const st = standings();
      const base = race.result || makeResult(race);
      const table = st.rows.map((r) => ({
        id: r.kartId,
        name: r.name,
        rank: r.rank,
        finishTick: r.finishTick,
        livery: r.livery,
        isPlayer: r.isMe,
        isHuman: r.isHuman,
        bestLapTicks: r.bestLapTicks,
        estimated: r.estimated,
      }));
      const me = table.find((r) => r.isPlayer);
      return { ...base, online: true, final: st.final, order: table.map((r) => r.id), table, playerRank: me ? me.rank : base.playerRank };
    },
    onEvent(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    stats() {
      return { ...(transport.stats ? transport.stats() : {}), maxBytes: { ...maxBytes }, outbox: outbox.length, pending: pending.length, lastHostTick };
    },
    dispose() {
      disposed = true;
      for (const u of unsubs) u();
      listeners.clear();
    },
  };
  return api;
}

export { findNetItem };
