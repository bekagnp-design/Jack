// RESET (ROUND3.md section 3): the kart is lifted off wherever it got stuck and dropped
// from above onto the last safe point of the road, under a little parachute. Manual
// (input.reset edge, 3 s cooldown) or automatic (stuck / wall / wrong way / out / flipped).
//
// Timeline, kart.resetTicks counts 72 -> 0 (1.2 s without control):
//   72..26  parachute descent from RESET_DROP_HEIGHT (fast first, soft at the end)
//   26      touchdown (event reset_land)        26..12  one bounce, apex 0.30 m
//   12..0   wheels down, settling               0       control back, ghostTicks = 45
// While resetting: input ignored, no collisions, no hits, no pickups, no skill charge, no
// checkpoint / lap changes. While ghostTicks > 0: immune to item / skill hits.
//
// DETERMINISM: integers and + - * / only; trig through math.js; fixed candidate order.

import { atan2, cos, q, sin } from './math.js';
import { KERB_WIDTH, sampleAt } from './track.js';
import { cancelDrift } from './kart.js';
import { cancelSkill } from './skills.js';

export const RESET_COOLDOWN_TICKS = 180; // 3.0 s from the trigger
export const RESET_DROP_HEIGHT = 4.0; // m above the road
export const RESET_FALL_TICKS = 46; // parachute descent (0.77 s)
export const RESET_BOUNCE_TICKS = 14; // one bounce, apex 0.30 m
export const RESET_SETTLE_TICKS = 12; // wheels down, no control yet
export const RESET_TOTAL_TICKS = 72; // 1.2 s without control
export const RESET_GHOST_TICKS = 45; // after control returns: no item/skill hits (kart blinks)
export const RESET_BOUNCE_HEIGHT = 0.3;
export const AUTO_RESET_TICKS = 240; // 4.0 s of a bad condition
export const AUTO_RESET_WALL_TICKS = 180; // leaky wall-contact counter
export const AUTO_RESET_OUT_TICKS = 60; // 1.0 s when out of the world
export const AUTO_RESET_AIR_TICKS = 180;
export const AUTO_RESET_ROLL_TICKS = 60;
export const BOT_RESET_STUCK_TICKS = 150; // bots press the button a little before the 4 s rule
const FREE_RADIUS = 2.4;
const WALL_CONTACT = 0.3; // m: kart centre this close to the barrier line = touching it
const SIDE_STEP = 1.6;
const BACK_STEP = 3;
const COS_100 = -0.17364817766693033; // heading within 100 deg of the track direction
const COS_110 = -0.3420201433256687;

/** Manual reset allowed right now? */
export function canReset(state, kart) {
  return (
    state.phase === 'racing' &&
    !kart.finished &&
    !kart.puppet &&
    kart.resetTicks === 0 &&
    kart.resetCooldown === 0
  );
}

function wrapDelta(d, L) {
  if (d > L / 2) return d - L;
  if (d < -L / 2) return d + L;
  return d;
}

const _pt = { x: 0, z: 0, y: 0, heading: 0, s: 0, i: 0, lateral: 0 };

/**
 * Where a reset puts the kart: the centerline at kart.safeS, never ahead of the kart's
 * current lap distance; first free spot of (0, +1.6, -1.6) m lateral, then 3 m further back.
 */
export function resetPoint(state, kart, out = _pt) {
  const track = state.track;
  const L = track.length;
  let s0 = kart.safeS;
  if (!(s0 >= 0) || wrapDelta(s0 - kart.s, L) > 0) s0 = kart.s;
  let first = true;
  for (let back = 0; back < 5; back++) {
    for (let j = 0; j < 3; j++) {
      const lat = j === 0 ? 0 : j === 1 ? SIDE_STEP : -SIDE_STEP;
      const c = sampleAt(track, s0 - back * BACK_STEP);
      const x = c.x + c.nx * lat;
      const z = c.z + c.nz * lat;
      let free = true;
      for (const o of state.karts) {
        if (o.id === kart.id) continue;
        const dx = o.x - x;
        const dz = o.z - z;
        if (dx * dx + dz * dz < FREE_RADIUS * FREE_RADIUS) {
          free = false;
          break;
        }
      }
      if (first || free) {
        out.x = x;
        out.z = z;
        out.y = c.y;
        out.heading = atan2(c.tz, c.tx);
        out.s = s0 - back * BACK_STEP;
        if (out.s < 0) out.s += L;
        out.i = c.i;
        out.lateral = lat;
        first = false;
      }
      if (free) return out;
    }
  }
  return out;
}

/**
 * Lift the kart and put it above the reset point. Auto reasons ignore the cooldown.
 * @param {'manual'|'stuck'|'wrong_way'|'out'|'flipped'} reason
 */
export function startReset(state, kart, reason) {
  const auto = reason !== 'manual';
  const fromX = kart.x;
  const fromY = kart.y;
  const fromZ = kart.z;
  cancelDrift(kart);
  cancelSkill(state, kart);
  const p = resetPoint(state, kart);
  kart.x = q(p.x);
  kart.z = q(p.z);
  kart._gy = q(p.y);
  kart.y = q(p.y + RESET_DROP_HEIGHT);
  kart.heading = q(p.heading);
  kart.s = q(p.s);
  kart.safeS = kart.s;
  kart.trackIndex = p.i;
  kart.lateral = p.lateral;
  kart.vx = 0;
  kart.vz = 0;
  kart.vy = 0;
  kart.speed = 0;
  kart._ps = 0;
  kart.yawRate = 0;
  kart.slip = 0;
  kart.steer = 0;
  kart.pitch = 0;
  kart.roll = 0;
  kart.latG = 0;
  kart.longG = 0;
  kart.brake = 0;
  kart.throttle = 0;
  kart.gas = false;
  kart.reverse = false;
  kart._rev = 0;
  kart.wallImpact = 0;
  kart.surface = 'road';
  kart.onGround = false;
  kart.spinTicks = 0;
  kart._spinLeft = 0;
  kart._spinPrev = 0;
  kart.boostTicks = 0;
  kart.slowTicks = 0;
  kart.hopTicks = 0;
  kart.hop = 0;
  kart.stuckTicks = 0;
  kart.wallTicks = 0;
  kart.wrongTicks = 0;
  kart.outTicks = 0;
  kart.airTicks = 0;
  kart.rollTicks = 0;
  kart.resetTicks = RESET_TOTAL_TICKS;
  kart.resetCooldown = RESET_COOLDOWN_TICKS;
  kart.ghostTicks = 0;
  kart.resetCount++;
  const id = kart.id;
  state.events.push({ type: 'reset_start', kartId: id, reason, auto, fromX, fromY, fromZ, x: kart.x, y: kart.y, z: kart.z });
  state.events.push({ type: 'reset_lift', kartId: id, reason, auto, x: fromX, y: fromY, z: fromZ });
  state.events.push({ type: 'reset_drop', kartId: id, x: kart.x, y: kart.y, z: kart.z });
}

/** One tick of the drop sequence (called instead of stepKart while kart.resetTicks > 0). */
export function stepReset(state, kart) {
  const rt = --kart.resetTicks;
  const ground = kart._gy;
  const landAt = RESET_TOTAL_TICKS - RESET_FALL_TICKS; // 26
  let y = ground;
  if (rt > landAt) {
    const p = (RESET_TOTAL_TICKS - rt) / RESET_FALL_TICKS;
    y = ground + RESET_DROP_HEIGHT * (1 - p) * (1 - p);
    kart.onGround = false;
  } else {
    kart.onGround = true;
    if (rt === landAt) state.events.push({ type: 'reset_land', kartId: kart.id, x: kart.x, z: kart.z });
    if (rt > RESET_SETTLE_TICKS) {
      const p = (landAt - rt) / RESET_BOUNCE_TICKS;
      y = ground + RESET_BOUNCE_HEIGHT * 4 * p * (1 - p);
    }
  }
  kart.y = q(y);
  kart.vx = 0;
  kart.vz = 0;
  kart.vy = 0;
  kart.speed = 0;
  kart._ps = 0;
  kart.yawRate = 0;
  kart.steer = 0;
  kart.throttle = 0;
  kart.brake = 0;
  kart.wallImpact = 0;
  kart.rpm = q(kart.rpm + (2200 - kart.rpm) * 0.2);
  if (rt === 0) {
    kart.ghostTicks = RESET_GHOST_TICKS;
    kart.y = q(ground);
  }
}

/**
 * Per tick, before the kart moves: refresh the safe point and run the auto-reset
 * detectors. Starts the reset itself; returns the reason when it did, else null.
 * @param {import('./race.js').RaceState} state
 * @param {import('./kart.js').Kart} kart
 * @param {import('./race.js').Input} input  the input the kart is about to use
 */
export function watchKart(state, kart, input) {
  if (kart.resetTicks > 0 || kart.puppet || state.phase !== 'racing') return null;
  const track = state.track;
  const i = kart.trackIndex >= 0 ? kart.trackIndex : 0;
  const ch = cos(kart.heading);
  const sh = sin(kart.heading);
  const dot = ch * track.tx[i] + sh * track.tz[i]; // cos(angle between kart and track)
  const sp = kart.speed < 0 ? -kart.speed : kart.speed;
  const spinning = kart.spinTicks > 0;

  // ---- last valid centerline point
  if (kart.onGround && (kart.surface === 'road' || kart.surface === 'kerb') && dot > COS_100 && kart.speed > 2 && !spinning) {
    kart.safeS = kart.s;
  }

  // ---- out of the world
  const lat = kart.lateral < 0 ? -kart.lateral : kart.lateral;
  const edge = lat - (track.pw[i] + KERB_WIDTH + track.pr[i]);
  const b = track.scenery && track.scenery.bounds;
  const outside = b ? kart.x < b.minX || kart.x > b.maxX || kart.z < b.minZ || kart.z > b.maxZ : false;
  if (edge > 3 || outside || kart.y < track.py[i] - 3) kart.outTicks++;
  else kart.outTicks = 0;

  // ---- flipped / flying (hook: the 2.5D physics cannot roll over today)
  if (!kart.onGround) kart.airTicks++;
  else kart.airTicks = 0;
  if (kart.roll > 1.2 || kart.roll < -1.2) kart.rollTicks++;
  else kart.rollTicks = 0;

  // ---- stuck: wants to move but does not
  const thr = input.throttle != null ? input.throttle : input.gas === undefined ? 1 : input.gas ? 1 : 0;
  const brakeHeld = input.brake === true || (typeof input.brake === 'number' && input.brake >= 0.5);
  const wants = thr > 0.2 ? !brakeHeld : brakeHeld;
  if (wants && sp < 1.5 && !spinning) kart.stuckTicks++;
  else if (!spinning) kart.stuckTicks = 0;

  // ---- grinding along / into the barrier (leaky counter)
  // (pressing a parked kart into the barrier reports no impact after the first touch:
  // being at the wall line counts as contact too)
  if (kart.surface === 'wall' || kart.wallImpact > 0 || edge > -WALL_CONTACT) kart.wallTicks++;
  else if (kart.wallTicks > 0) kart.wallTicks--;

  // ---- wrong way: nose against the track at speed, or rolling back along it
  const vAlong = kart.vx * track.tx[i] + kart.vz * track.tz[i];
  if ((dot < COS_110 && sp > 2) || vAlong < -2) kart.wrongTicks++;
  else kart.wrongTicks = 0;

  let reason = null;
  if (kart.outTicks >= AUTO_RESET_OUT_TICKS) reason = 'out';
  else if (kart.airTicks > AUTO_RESET_AIR_TICKS || kart.rollTicks >= AUTO_RESET_ROLL_TICKS) reason = 'flipped';
  else if (kart.stuckTicks >= AUTO_RESET_TICKS) reason = 'stuck';
  else if (kart.wallTicks >= AUTO_RESET_WALL_TICKS) reason = 'stuck'; // spec: 'stuck (wall)'
  else if (kart.wrongTicks >= AUTO_RESET_TICKS) reason = 'wrong_way';
  if (reason) startReset(state, kart, reason);
  return reason;
}
