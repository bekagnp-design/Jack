// Items & item boxes. Deterministic; all rolls use state.rng; events go to state.events.
//
// Item types:
//   rocket  homing missile (~45 m/s) at the kart directly ahead in the ranking. It follows
//           the track (steers at a point on the centerline ahead of itself) until the target
//           is close, then homes in directly. Hit => spin + big speed loss. Leader's rocket
//           (no target) flies down the track and hits the first kart in its way.
//           LOOK BACK (input.lookBack while using it): the rocket is fired BACKWARD at the
//           kart directly behind in the ranking and follows the track in reverse (dir -1).
//           Oil and bomb are always dropped behind; turbo/shield ignore lookBack.
//   oil     slick dropped behind; whoever drives over it spins. Stays 25 s, max 8 on track.
//   turbo   "to the moon": 1.5 s boost (kart.js reads boostTicks).
//   shield  blocks one hit, lasts 8 s.
//   bomb    dropped behind; explodes after 1.5 s or on contact, 4 m blast radius.
//
// World item object (state.items[]):
//   { id, type:'rocket'|'oil'|'bomb', x, z, vx, vz, heading, owner, targetId, ttl,
//     armTicks, trackIndex, s, dir }   dir: +1 flies with the race, -1 backward (rockets)

import { BOX_RADIUS, ITEM_COOLDOWN_TICKS, ITEM_TYPES, KART_RADIUS } from './constants.js';
import { PI, atan2, angleDiff, clamp, cos, q, sin, wrapAngle } from './math.js';
import { sampleAt, surfaceAt } from './track.js';

// Tuning (these intentionally override constants.js where the race spec differs).
export const BOX_RESPAWN = Math.round(4.5 * 60); // audit: 3 s -> 4.5 s (item uses per race were up to ~50)
export const SHIELD_DURATION = 8 * 60;
export const TURBO_DURATION = Math.round(1.5 * 60);
export const OIL_SPIN_TICKS = Math.round(1.2 * 60);
export const HIT_SPIN = Math.round(1.6 * 60);
export const ROCKET_SPEED = 45;
export const ROCKET_TURN = 4.2; // rad/s
export const ROCKET_TTL = 5 * 60;
export const OIL_TTL = 25 * 60;
export const OIL_MAX = 8;
export const BOMB_FUSE = Math.round(1.5 * 60);
export const BOMB_RADIUS = 4;
const DROP_BACK = 2.4;
const ROCKET_HIT_R = 1.7; // centre distance (kart radius included)
const OIL_HIT_R = 1.5;
const BOMB_CONTACT_R = 1.6;

const DT = 1 / 60;

/**
 * Pick up item boxes: any kart overlapping an active box takes it (box respawns after 4.5 s).
 * A kart that already holds an item still breaks the box but gets nothing.
 * @param {import('./race.js').RaceState} state
 */
export function pickupBoxes(state) {
  const r2 = (BOX_RADIUS + KART_RADIUS) * (BOX_RADIUS + KART_RADIUS);
  for (const box of state.boxes) {
    if (box.activeAtTick > state.tick) continue;
    for (const k of state.karts) {
      if (k.finished || k.puppet) continue; // puppets: their own client reports pickups
      const dx = k.x - box.x;
      const dz = k.z - box.z;
      if (dx * dx + dz * dz > r2) continue;
      box.activeAtTick = state.tick + BOX_RESPAWN;
      if (k.item == null) {
        k.item = rollItem(state, k);
        k.itemCooldown = ITEM_COOLDOWN_TICKS;
        state.events.push({ type: 'item_pickup', kartId: k.id, item: k.item, boxId: box.id });
      }
      break;
    }
  }
}

/**
 * Item weights for a race position. t = 0 leader .. 1 last.
 * Order matches ITEM_TYPES: rocket, oil, turbo, shield, bomb.
 */
export function itemWeights(t) {
  return [
    0.06 + 0.4 * t, // rocket: back markers
    0.32 - 0.24 * t, // oil: leaders
    0.08 + 0.42 * t, // turbo: back markers
    0.26 - 0.18 * t, // shield: leaders
    0.26 - 0.18 * t, // bomb: leaders
  ];
}

/** Deterministic, position-weighted item roll (consumes one state.rng value). */
export function rollItem(state, kart) {
  const n = state.karts.length;
  const t = n > 1 ? clamp((kart.place - 1) / (n - 1), 0, 1) : 0;
  const w = itemWeights(t);
  let sum = 0;
  for (const v of w) sum += v;
  let r = state.rng.next() * sum;
  for (let i = 0; i < w.length; i++) {
    r -= w[i];
    if (r < 0) return ITEM_TYPES[i];
  }
  return ITEM_TYPES[ITEM_TYPES.length - 1];
}

/** Kart directly ahead in the ranking that is still racing, or -1. */
function targetAhead(state, kart) {
  const rank = state.positions.indexOf(kart.id);
  for (let r = rank - 1; r >= 0; r--) {
    const k = state.karts[state.positions[r]];
    if (!k.finished) return k.id;
  }
  return -1;
}

/** Kart directly behind in the ranking that is still racing, or -1. */
export function targetBehind(state, kart) {
  const rank = state.positions.indexOf(kart.id);
  for (let r = rank + 1; r < state.positions.length; r++) {
    const k = state.karts[state.positions[r]];
    if (!k.finished) return k.id;
  }
  return -1;
}

/**
 * Use the kart's held item. Caller (race.step) checks kart.item && itemCooldown === 0.
 * @param {import('./race.js').RaceState} state
 * @param {import('./kart.js').Kart} kart
 * @param {boolean} [backward=false]  input.lookBack: fire the rocket backward
 */
export function useItem(state, kart, backward = false) {
  const type = kart.item;
  if (!type) return;
  kart.item = null;
  kart.itemCooldown = ITEM_COOLDOWN_TICKS;
  const fx = cos(kart.heading);
  const fz = sin(kart.heading);
  if (type === 'turbo') {
    kart.boostTicks = TURBO_DURATION;
    state.events.push({ type: 'turbo', kartId: kart.id });
    state.events.push({ type: 'boost', kartId: kart.id });
  } else if (type === 'shield') {
    kart.shieldTicks = SHIELD_DURATION;
    state.events.push({ type: 'shield_on', kartId: kart.id });
  } else if (type === 'rocket' && backward) {
    // fired over the shoulder: starts behind the kart, flies against the race direction
    const targetId = targetBehind(state, kart);
    const h = wrapAngle(kart.heading + PI);
    state.items.push({
      id: state.nextItemId++,
      type: 'rocket',
      x: q(kart.x - fx * 1.8),
      z: q(kart.z - fz * 1.8),
      vx: q(-fx * ROCKET_SPEED),
      vz: q(-fz * ROCKET_SPEED),
      heading: q(h),
      owner: kart.id,
      targetId,
      ttl: ROCKET_TTL,
      armTicks: 4,
      trackIndex: kart.trackIndex,
      s: q(kart.s),
      dir: -1,
    });
    state.events.push({ type: 'rocket_fire', kartId: kart.id, targetId, backward: true });
  } else if (type === 'rocket') {
    const targetId = targetAhead(state, kart);
    const sp = Math.max(ROCKET_SPEED, kart.speed + 12);
    state.items.push({
      id: state.nextItemId++,
      type: 'rocket',
      x: q(kart.x + fx * 1.6),
      z: q(kart.z + fz * 1.6),
      vx: q(fx * sp),
      vz: q(fz * sp),
      heading: q(kart.heading),
      owner: kart.id,
      targetId,
      ttl: ROCKET_TTL,
      armTicks: 4,
      trackIndex: kart.trackIndex,
      s: q(kart.s),
      dir: 1,
    });
    state.events.push({ type: 'rocket_fire', kartId: kart.id, targetId });
  } else if (type === 'oil' || type === 'bomb') {
    const x = q(kart.x - fx * DROP_BACK);
    const z = q(kart.z - fz * DROP_BACK);
    if (type === 'oil') {
      // limit oil on track: remove the oldest slick
      let count = 0;
      for (const it of state.items) if (it.type === 'oil') count++;
      if (count >= OIL_MAX) {
        const i = state.items.findIndex((it) => it.type === 'oil');
        state.items.splice(i, 1);
      }
    }
    state.items.push({
      id: state.nextItemId++,
      type,
      x,
      z,
      vx: 0,
      vz: 0,
      heading: q(kart.heading),
      owner: kart.id,
      targetId: -1,
      ttl: type === 'oil' ? OIL_TTL : BOMB_FUSE,
      armTicks: type === 'oil' ? 24 : 12, // owner immunity while driving away
      trackIndex: kart.trackIndex,
      s: q(kart.s),
    });
    state.events.push({ type: type === 'oil' ? 'oil_drop' : 'bomb_drop', kartId: kart.id, x, z });
  }
}

/**
 * Apply a hit to a kart (respects shield). Returns true if it landed.
 * @param {'rocket'|'oil'|'bomb'} cause
 */
export function hitKart(state, kart, cause, by, itemId) {
  if (kart.finished) return false;
  // puppets (online: karts simulated by another client) are hit only by their own client,
  // which broadcasts the result (see NETCODE.md); src/sim/puppet.js applies it here
  if (kart.puppet) return false;
  if (kart.shieldTicks > 0) {
    kart.shieldTicks = 0;
    state.events.push(withItem({ type: 'shield_block', kartId: kart.id, cause }, itemId));
    return false;
  }
  if (cause === 'oil') {
    kart.spinTicks = Math.max(kart.spinTicks, OIL_SPIN_TICKS);
    scaleVel(kart, 0.75);
    state.events.push(withItem({ type: 'oil_spin', kartId: kart.id, by }, itemId));
  } else {
    kart.spinTicks = Math.max(kart.spinTicks, HIT_SPIN);
    kart.boostTicks = 0;
    scaleVel(kart, cause === 'bomb' ? 0.35 : 0.3);
    state.events.push(withItem({ type: 'hit', kartId: kart.id, by, cause }, itemId));
  }
  return true;
}

/** Events name the world item that caused them (item = WorldItem.id) when known. */
function withItem(e, itemId) {
  if (itemId !== undefined) e.item = itemId;
  return e;
}

function scaleVel(kart, f) {
  kart.speed = q(kart.speed * f);
  kart.vx = q(kart.vx * f);
  kart.vz = q(kart.vz * f);
}

/**
 * Move / expire / collide world items. Iterates in array order (spawn order).
 * @param {import('./race.js').RaceState} state
 */
export function stepItems(state) {
  const items = state.items;
  const out = [];
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    it.ttl--;
    if (it.armTicks > 0) it.armTicks--;
    let alive = true;
    if (it.type === 'rocket') alive = stepRocket(state, it);
    else if (it.type === 'oil') alive = stepOil(state, it);
    else if (it.type === 'bomb') alive = stepBomb(state, it);
    if (alive && it.ttl > 0) out.push(it);
  }
  state.items = out;
}

function stepRocket(state, it) {
  const track = state.track;
  const target = it.targetId >= 0 ? state.karts[it.targetId] : null;
  let want;
  const dxT = target ? target.x - it.x : 0;
  const dzT = target ? target.z - it.z : 0;
  const dT2 = dxT * dxT + dzT * dzT;
  if (target && !target.finished && dT2 < 22 * 22) {
    want = atan2(dzT, dxT); // terminal homing
  } else {
    // follow the track: aim at the centerline (or the target's lane) ahead of the rocket
    const p = sampleAt(track, it.s + (it.dir === -1 ? -14 : 14));
    const lat = target && !target.finished ? clamp(target.lateral, -p.w, p.w) * 0.5 : 0;
    want = atan2(p.z + p.nz * lat - it.z, p.x + p.nx * lat - it.x);
  }
  const d = clamp(angleDiff(it.heading, want), -ROCKET_TURN * DT, ROCKET_TURN * DT);
  it.heading = q(wrapAngle(it.heading + d));
  it.vx = q(cos(it.heading) * ROCKET_SPEED);
  it.vz = q(sin(it.heading) * ROCKET_SPEED);
  it.x = q(it.x + it.vx * DT);
  it.z = q(it.z + it.vz * DT);
  const sf = surfaceAt(track, it.x, it.z, it.trackIndex, _sf);
  it.trackIndex = sf.i;
  it.s = q(sf.s);
  if (sf.surface === 'wall') return false;
  if (it.armTicks > 0) return true;
  for (const k of state.karts) {
    if (k.id === it.owner || k.finished || k.puppet) continue;
    const dx = k.x - it.x;
    const dz = k.z - it.z;
    if (dx * dx + dz * dz > ROCKET_HIT_R * ROCKET_HIT_R) continue;
    hitKart(state, k, 'rocket', it.owner, it.id);
    return false;
  }
  return true;
}

function stepOil(state, it) {
  for (const k of state.karts) {
    if (k.finished || k.puppet) continue;
    if (k.id === it.owner && it.armTicks > 0) continue;
    if (k.spinTicks > 0) continue; // already spinning: slides through
    const dx = k.x - it.x;
    const dz = k.z - it.z;
    if (dx * dx + dz * dz > OIL_HIT_R * OIL_HIT_R) continue;
    hitKart(state, k, 'oil', it.owner, it.id);
    return false;
  }
  return true;
}

function stepBomb(state, it) {
  if (it.ttl <= 0) {
    explode(state, it);
    return false;
  }
  for (const k of state.karts) {
    if (k.finished || k.puppet) continue;
    if (k.id === it.owner && it.armTicks > 0) continue;
    const dx = k.x - it.x;
    const dz = k.z - it.z;
    if (dx * dx + dz * dz > BOMB_CONTACT_R * BOMB_CONTACT_R) continue;
    explode(state, it);
    return false;
  }
  return true;
}
const _sf = {};

export function explode(state, it) {
  state.events.push({ type: 'bomb_explode', x: it.x, z: it.z, owner: it.owner, item: it.id });
  for (const k of state.karts) {
    const dx = k.x - it.x;
    const dz = k.z - it.z;
    // the dropper is immune while the bomb is still arming (someone ran into it at once)
    if (k.id === it.owner && it.armTicks > 0) continue;
    if (dx * dx + dz * dz <= BOMB_RADIUS * BOMB_RADIUS) hitKart(state, k, 'bomb', it.owner, it.id);
  }
}
