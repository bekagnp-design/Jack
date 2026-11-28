// Kart physics. Owned by the PHYSICS builder.
//
// TODO(physics): replace the simple placeholder model in stepKart with REALISTIC kart
// physics: inertia, tyre grip curve (slip angle -> lateral force, saturation => slides),
// weight transfer (accel/brake/cornering load), engine torque curve + rpm (kart has no
// gearbox: rpm ~ wheel speed), rolling resistance + aero drag, speed loss on grass/kerb,
// wall impacts, slopes from track height. Keep it DETERMINISTIC:
//   - fixed dt (1/60), only math.js trig helpers, Math.sqrt allowed
//   - quantizeKart(kart) at the end of every stepKart
//   - read only: kart, input, track (no global state, no render state)
// The placeholder below is intentionally simple but complete enough to drive a lap.

import { DT } from './constants.js';
import { approach, clamp, cos, q, sin, wrapAngle } from './math.js';
import { surfaceAt, KERB_WIDTH } from './track.js';

/**
 * @typedef {Object} Kart
 * @property {number} id
 * @property {string} name
 * @property {number} x @property {number} z @property {number} y   position (m), y = ground height
 * @property {number} heading   rad, forward = (cos h, sin h); increasing = turning right
 * @property {number} vx @property {number} vz   world velocity (m/s)
 * @property {number} speed     signed forward speed (m/s)
 * @property {number} yawRate   rad/s
 * @property {number} steer     current steering -1..1 (smoothed, for render wheel angle)
 * @property {number} slip      body slip angle (rad), >0 sliding outwards to the right
 * @property {number} rpm       engine rpm (audio)
 * @property {number} throttle  0..1 (audio)
 * @property {boolean} onGround
 * @property {'road'|'kerb'|'grass'|'wall'} surface
 * @property {number} lap       0 on grid, 1..laps while racing
 * @property {number} s         lap distance along centerline (m)
 * @property {number} lateral   signed offset from centerline (m), >0 = right
 * @property {number} trackIndex  nearest sample index (search hint)
 * @property {number} progress  race distance (m) used for ranking
 * @property {number} lastCheckpoint
 * @property {number[]} lapTicks  tick of every line crossing
 * @property {number} place     1-based rank
 * @property {boolean} finished
 * @property {number} finishTick  -1 until finished
 * @property {null|'rocket'|'oil'|'turbo'|'shield'|'bomb'} item
 * @property {number} itemCooldown @property {number} shieldTicks @property {number} spinTicks
 * @property {number} boostTicks @property {number} slowTicks
 * @property {boolean} isPlayer
 * @property {number} botSkill  0..1 (0 for player)
 * @property {{color:string, coin:string, number:number}} livery
 * @property {Object} input     last input used (render: steering wheel / driver lean)
 * @property {number} gridSlot
 */

/** @returns {Kart} */
export function createKart({ id, x, z, y, heading, isPlayer, name, botSkill, livery }) {
  return {
    id,
    name,
    x,
    z,
    y,
    heading,
    vx: 0,
    vz: 0,
    speed: 0,
    yawRate: 0,
    steer: 0,
    slip: 0,
    rpm: 1800,
    throttle: 0,
    onGround: true,
    surface: 'road',
    lap: 0,
    s: 0,
    lateral: 0,
    trackIndex: -1,
    progress: 0,
    lastCheckpoint: 0,
    lapTicks: [],
    place: id + 1,
    finished: false,
    finishTick: -1,
    item: null,
    itemCooldown: 0,
    shieldTicks: 0,
    spinTicks: 0,
    boostTicks: 0,
    slowTicks: 0,
    isPlayer: !!isPlayer,
    botSkill: botSkill || 0,
    livery,
    input: null,
    gridSlot: 0,
  };
}

// Placeholder tuning (physics builder: replace)
const TOP_SPEED = 33; // m/s on road (~119 km/h)
const ACCEL = 9; // m/s^2
const GRASS_TOP = 14;
const BOOST_TOP = 44;
const STEER_RATE = 4.5; // 1/s steering input smoothing
const MAX_TURN_RATE = 1.9; // rad/s at low/mid speed

/**
 * Advance one kart by dt. Mutates kart. Must not touch other karts or global state.
 * @param {Kart} kart
 * @param {import('./race.js').Input} input
 * @param {import('./track.js').Track} track
 * @param {number} [dt=DT]
 */
export function stepKart(kart, input, track, dt = DT) {
  // --- steering input
  let target = input.steer != null ? clamp(input.steer, -1, 1) : (input.right ? 1 : 0) - (input.left ? 1 : 0);
  if (kart.spinTicks > 0) target = 0;
  kart.steer = approach(kart.steer, target, STEER_RATE * dt);
  const throttle = kart.spinTicks > 0 ? 0 : input.throttle ?? 1;
  kart.throttle = throttle;

  // --- longitudinal
  const surf = kart.surface;
  let top = surf === 'grass' ? GRASS_TOP : surf === 'kerb' ? TOP_SPEED * 0.9 : TOP_SPEED;
  if (kart.boostTicks > 0) top = BOOST_TOP;
  if (kart.slowTicks > 0) top *= 0.6;
  top *= throttle;
  if (kart.speed < top) kart.speed = Math.min(top, kart.speed + (kart.boostTicks > 0 ? ACCEL * 2.5 : ACCEL) * dt);
  else kart.speed = Math.max(top, kart.speed - (surf === 'grass' ? 18 : 6) * dt);

  // --- yaw (placeholder: kinematic with speed-dependent limit)
  const speedFactor = clamp(kart.speed / 8, 0, 1) / (1 + kart.speed * 0.018);
  kart.yawRate = kart.spinTicks > 0 ? 9 : kart.steer * MAX_TURN_RATE * speedFactor * 1.6;
  kart.heading = wrapAngle(kart.heading + kart.yawRate * dt);
  kart.slip = 0;

  // --- integrate
  const fx = cos(kart.heading);
  const fz = sin(kart.heading);
  kart.vx = fx * kart.speed;
  kart.vz = fz * kart.speed;
  kart.x += kart.vx * dt;
  kart.z += kart.vz * dt;

  // --- surface / walls
  const sf = surfaceAt(track, kart.x, kart.z, kart.trackIndex, _surf);
  kart.trackIndex = sf.i;
  if (sf.surface === 'wall') {
    // push back inside the wall line and lose speed
    const side = sf.lateral >= 0 ? 1 : -1;
    const push = sf.edge + 0.05;
    kart.x -= sf.nx * side * push;
    kart.z -= sf.nz * side * push;
    kart.speed *= 0.55;
    kart.surface = 'grass';
  } else {
    kart.surface = sf.surface;
  }
  kart.y = sf.height;
  kart.onGround = true;
  kart.rpm = 1800 + Math.abs(kart.speed) * 380;
  quantizeKart(kart);
}
const _surf = {};
void KERB_WIDTH;

/** Round persisted physics fields to 1e-6 so cross-engine drift can never accumulate. */
export function quantizeKart(k) {
  k.x = q(k.x);
  k.z = q(k.z);
  k.y = q(k.y);
  k.heading = q(k.heading);
  k.vx = q(k.vx);
  k.vz = q(k.vz);
  k.speed = q(k.speed);
  k.yawRate = q(k.yawRate);
  k.steer = q(k.steer);
  k.slip = q(k.slip);
  k.rpm = q(k.rpm);
}

/**
 * Kart-kart collisions (circle vs circle, equal mass). Mutates karts, pushes 'collide'
 * events. TODO(physics): proper impulse with restitution + friction, spin on side hits.
 * @param {import('./race.js').RaceState} state
 */
export function collideKarts(state) {
  const ks = state.karts;
  const R = 1.0;
  for (let i = 0; i < ks.length; i++) {
    for (let j = i + 1; j < ks.length; j++) {
      const a = ks[i];
      const b = ks[j];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d2 = dx * dx + dz * dz;
      if (d2 >= 4 * R * R || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const nz = dz / d;
      const pen = 2 * R - d;
      a.x = q(a.x - nx * pen * 0.5);
      a.z = q(a.z - nz * pen * 0.5);
      b.x = q(b.x + nx * pen * 0.5);
      b.z = q(b.z + nz * pen * 0.5);
      const rel = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
      if (rel < 0) {
        a.speed = q(a.speed * 0.97);
        b.speed = q(b.speed * 0.97);
        state.events.push({ type: 'collide', a: a.id, b: b.id, impulse: q(-rel) });
      }
    }
  }
}
