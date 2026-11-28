// Online puppets: karts that another client simulates (remote humans, and the host's bots
// on every non-host client). See NETCODE.md. Sim-only code (no DOM, no clocks), but the
// values written here come from the network, so a race with puppets is NOT replayable.
// Single-player races never call this module and stay bit-for-bit deterministic.
//
// Contract with race.step (race.js) when kart.puppet is truthy ('human' | 'bot'):
//   - no input / useItem / stepKart: the pose comes from setPuppetState (called by the net
//     layer before step, with an interpolated remote state)
//   - track projection still runs (s / lateral / trackIndex for rockets and the minimap),
//     checkpoints / laps do not: lap and progress are the reported values
//   - collisions: only the local kart is pushed (kart.js collidePuppet)
//   - items and boxes never hit / give anything to a puppet locally (items.js); the owning
//     client decides and broadcasts, applyNetHit / applyNetPickup mirror it here
//   - a reported finish (setPuppetFinished) counts once and ranks by finishTick
//   - the local grace timer after the player finishes waits for unfinished human puppets
//     unless kart.puppetGone (disconnected)

import { ITEM_TYPES } from './constants.js';
import { cos, q, sin, wrapAngle } from './math.js';
import {
  BOMB_FUSE,
  BOX_RESPAWN,
  HIT_SPIN,
  OIL_MAX,
  OIL_SPIN_TICKS,
  OIL_TTL,
  ROCKET_TTL,
  SHIELD_DURATION,
  TURBO_DURATION,
  explode,
} from './items.js';

/** Bit flags of the compact kart state (shared with src/net/protocol.js). */
export const PF = Object.freeze({
  FINISHED: 1,
  LOOK_BACK: 2,
  SHIELD: 4,
  SPIN: 8,
  BOOST: 16,
  AIR: 32, // not on the ground
  SLOW: 64,
});

/**
 * Turn a kart into a puppet. Keeps id / gridSlot; optional cosmetics.
 * @param {import('./race.js').RaceState} state
 * @param {number} kartId
 * @param {{kind?:'human'|'bot', name?:string, livery?:Object}} [opts]
 */
export function makePuppet(state, kartId, opts = {}) {
  const k = state.karts[kartId];
  if (!k) throw new Error(`no kart ${kartId}`);
  if (k.id === state.playerId) throw new Error('the local player cannot be a puppet');
  k.puppet = opts.kind === 'bot' ? 'bot' : 'human';
  k.puppetGone = false;
  k.bestLapTicks = -1;
  k.botSkill = 0;
  if (opts.name) k.name = opts.name;
  if (opts.livery) k.livery = { ...k.livery, ...opts.livery };
  return k;
}

/** Turn a puppet back into a locally simulated bot (e.g. the new host takes over bots). */
export function releasePuppet(state, kartId, botSkill = 0.6) {
  const k = state.karts[kartId];
  if (!k || !k.puppet) return k;
  k.puppet = false;
  k.botSkill = botSkill;
  k.vy = 0;
  k._ps = k.speed;
  return k;
}

/**
 * Write a (remote, interpolated) pose into a puppet. Call before step().
 * @param {Object} k  puppet kart
 * @param {{x:number,z:number,y:number,heading:number,speed:number,steer?:number,slip?:number,
 *          lap:number,progress:number,item?:string|null,flags?:number}} s
 */
export function setPuppetState(k, s) {
  k.x = q(s.x);
  k.z = q(s.z);
  k.y = q(s.y);
  k.heading = q(wrapAngle(s.heading));
  k.speed = q(s.speed);
  // velocity along the heading (slip ignored): enough for soft contacts and extrapolation
  k.vx = q(cos(k.heading) * k.speed);
  k.vz = q(sin(k.heading) * k.speed);
  k.steer = q(s.steer || 0);
  k.slip = q(s.slip || 0);
  k.throttle = 1;
  k.rpm = 2000 + Math.min(1, Math.abs(k.speed) / 30) * 6000;
  if (!k.finished) {
    k.lap = s.lap;
    k.progress = s.progress;
  }
  k.item = s.item || null;
  const f = s.flags || 0;
  k.lookBack = !!(f & PF.LOOK_BACK);
  k.onGround = !(f & PF.AIR);
  // timers are display-only for puppets: keep them alive while the flag is set
  k.shieldTicks = f & PF.SHIELD ? Math.max(k.shieldTicks, 8) : 0;
  k.spinTicks = f & PF.SPIN ? Math.max(k.spinTicks, 8) : 0;
  k.boostTicks = f & PF.BOOST ? Math.max(k.boostTicks, 8) : 0;
  k.slowTicks = f & PF.SLOW ? Math.max(k.slowTicks, 8) : 0;
}

/** Flags of a local kart for the compact state (inverse of setPuppetState). */
export function kartFlags(k) {
  return (
    (k.finished ? PF.FINISHED : 0) |
    (k.lookBack ? PF.LOOK_BACK : 0) |
    (k.shieldTicks > 0 ? PF.SHIELD : 0) |
    (k.spinTicks > 0 ? PF.SPIN : 0) |
    (k.boostTicks > 0 ? PF.BOOST : 0) |
    (k.onGround === false ? PF.AIR : 0) |
    (k.slowTicks > 0 ? PF.SLOW : 0)
  );
}

/** A remote client reports that its kart finished (finishTick on the shared race clock). */
export function setPuppetFinished(state, k, finishTick, bestLapTicks = -1) {
  if (k.finished) return;
  k.finished = true;
  k.finishTick = finishTick;
  k.lap = state.laps;
  if (bestLapTicks > 0) k.bestLapTicks = bestLapTicks;
  // race.step counts it (finishedCount, 'finish' event) on its next tick
}

/**
 * Spawn an item another client fired (its sim made the same item on its side). Pushes the
 * matching event (rocket_fire / oil_drop / bomb_drop / turbo / shield_on) for audio / FX.
 * `age` = ticks since it was fired (latency catch-up: moves rockets forward, burns ttl).
 * @param {{type:string, owner:number, targetId?:number, x:number, z:number, heading:number,
 *          speed?:number, dir?:number, net:{o:number, s:number}, age?:number}} d
 * @returns {Object|null} the world item (null for turbo / shield / duplicates)
 */
export function spawnNetItem(state, d) {
  const owner = state.karts[d.owner];
  if (d.type === 'turbo') {
    if (owner) owner.boostTicks = TURBO_DURATION;
    state.events.push({ type: 'turbo', kartId: d.owner }, { type: 'boost', kartId: d.owner });
    return null;
  }
  if (d.type === 'shield') {
    if (owner) owner.shieldTicks = SHIELD_DURATION;
    state.events.push({ type: 'shield_on', kartId: d.owner });
    return null;
  }
  if (!ITEM_TYPES.includes(d.type)) return null;
  if (findNetItem(state, d.net)) return null; // duplicate delivery
  const age = Math.max(0, Math.min(30, d.age | 0));
  const dir = d.dir === -1 ? -1 : 1;
  const heading = q(wrapAngle(d.heading));
  let x = d.x;
  let z = d.z;
  let vx = 0;
  let vz = 0;
  if (d.type === 'rocket') {
    const sp = d.speed || 45;
    vx = cos(heading) * sp;
    vz = sin(heading) * sp;
    x += (vx * age) / 60;
    z += (vz * age) / 60;
  } else if (d.type === 'oil') {
    let count = 0;
    for (const it of state.items) if (it.type === 'oil') count++;
    if (count >= OIL_MAX) state.items.splice(state.items.findIndex((it) => it.type === 'oil'), 1);
  }
  const ttl0 = d.type === 'rocket' ? ROCKET_TTL : d.type === 'oil' ? OIL_TTL : BOMB_FUSE;
  const arm0 = d.type === 'rocket' ? 4 : d.type === 'oil' ? 24 : 12;
  const it = {
    id: state.nextItemId++,
    type: d.type,
    x: q(x),
    z: q(z),
    vx: q(vx),
    vz: q(vz),
    heading,
    owner: d.owner,
    targetId: d.targetId ?? -1,
    ttl: Math.max(1, ttl0 - age),
    armTicks: Math.max(0, arm0 - age),
    trackIndex: owner ? owner.trackIndex : -1,
    s: owner ? owner.s : 0,
    dir,
    net: { o: d.net.o, s: d.net.s },
  };
  state.items.push(it);
  if (d.type === 'rocket') {
    const e = { type: 'rocket_fire', kartId: d.owner, targetId: it.targetId };
    if (dir === -1) e.backward = true;
    state.events.push(e);
  } else {
    state.events.push({ type: d.type === 'oil' ? 'oil_drop' : 'bomb_drop', kartId: d.owner, x: it.x, z: it.z });
  }
  return it;
}

/** World item by network id {o: owner slot/peer index, s: per-owner sequence}. */
export function findNetItem(state, net) {
  if (!net) return null;
  for (const it of state.items) if (it.net && it.net.o === net.o && it.net.s === net.s) return it;
  return null;
}

/**
 * Tag the local karts' freshly fired items with a network id. Call after step().
 * @param {(kart:Object)=>boolean} isLocal  true for karts this client owns (player, host bots)
 * @param {(it:Object)=>{o:number,s:number}} makeNet
 * @returns {Object[]} newly tagged items (to broadcast as 'fire')
 */
export function claimNewItems(state, isLocal, makeNet) {
  const out = [];
  for (const it of state.items) {
    if (it.net) continue;
    const k = state.karts[it.owner];
    if (!k || k.puppet || !isLocal(k)) continue;
    it.net = makeNet(it);
    out.push(it);
  }
  return out;
}

/** Remove a world item (another client consumed it). Returns it, or null. */
export function removeNetItem(state, net) {
  const it = findNetItem(state, net);
  if (it) state.items.splice(state.items.indexOf(it), 1);
  return it;
}

/**
 * A bomb went off on another client: explode it here too (hits only local karts; puppets
 * are hit by their own clients). x/z = where it exploded there.
 */
export function explodeNetItem(state, net, x, z) {
  const it = removeNetItem(state, net);
  if (!it) return false;
  if (x !== undefined) {
    it.x = q(x);
    it.z = q(z);
  }
  explode(state, it);
  return true;
}

/**
 * Mirror a hit the victim's client decided (victim = a puppet here). Removes the item if
 * the message names one. cause: 'rocket' | 'oil' | 'bomb'; blocked = shield ate it.
 */
export function applyNetHit(state, kartId, cause, by, { blocked = false, net = null } = {}) {
  const k = state.karts[kartId];
  if (net) {
    const it = findNetItem(state, net);
    if (it && !(it.type === 'bomb' && cause === 'bomb')) removeNetItem(state, net);
  }
  if (!k) return;
  if (blocked) {
    k.shieldTicks = 0;
    state.events.push({ type: 'shield_block', kartId, cause });
  } else if (cause === 'oil') {
    k.spinTicks = Math.max(k.spinTicks, OIL_SPIN_TICKS);
    state.events.push({ type: 'oil_spin', kartId, by });
  } else {
    k.spinTicks = Math.max(k.spinTicks, HIT_SPIN);
    k.boostTicks = 0;
    state.events.push({ type: 'hit', kartId, by, cause });
  }
}

/** Another client broke item box `boxId` (it rolled its own item). */
export function applyNetPickup(state, boxId, kartId = -1) {
  const b = state.boxes[boxId];
  if (!b) return;
  if (b.activeAtTick <= state.tick) b.activeAtTick = state.tick + BOX_RESPAWN;
  if (kartId >= 0) state.events.push({ type: 'item_pickup', kartId, item: null, boxId, remote: true });
}
