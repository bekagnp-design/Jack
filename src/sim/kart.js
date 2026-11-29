// Kart physics. Owned by the PHYSICS builder.
//
// Arcade-realistic single-track ("bicycle") model, integrated with 4 fixed substeps per
// 60 Hz tick:
//   - body-frame state: u (forward m/s), v (lateral m/s, + = right), r (yaw rate, + = right)
//   - pedals (gas / brake / reverse, ROUND3.md section 2; a missing input.gas means
//     auto-gas for legacy callers) -> engine torque curve (rpm locked to rear wheel speed, no gearbox,
//     centrifugal clutch at low speed), rev limiter, aero drag + rolling resistance
//   - front / rear lateral tyre forces from slip angles with a saturating "Pacejka-lite"
//     curve (peak, then a gentle fall-off => slides hold instead of snapping back)
//   - longitudinal + lateral weight transfer (axle loads, load-sensitivity grip loss)
//   - rear friction circle: drive force eats rear lateral grip => natural power oversteer
//   - speed-sensitive max steering angle, steering-rate limiting, counter-steer assist
//   - surfaces: road / kerb (bump, slight grip loss) / grass (grip, drag, ~60% top speed) /
//     wall (barrier: pushed back, into-wall velocity removed, scrub, slides along)
//   - height follows the track; pitch from the grade, ballistic airtime over sharp crests
//   - effects: boostTicks (rocket thrust, higher top speed), slowTicks (power cut + drag),
//     spinTicks (no control, one full controlled spin, sliding friction)
//
// PROFILES (REALISM.md 2): stepKart(kart, input, track, dt, prof) takes a physics profile
// (profiles.js). prof.real runs integrateReal() below (per-wheel load transfer, tyre
// relaxation, front ellipse, rear lock-up, engine + clutch, slipstream, gravel / wet); the
// arcade profile runs the original loop untouched (bit-identical to before).
//
// DETERMINISM: only + - * /, Math.sqrt/abs/min/max/floor and the trig helpers of math.js;
// fixed dt; no globals besides scratch objects that are fully rewritten before use;
// quantizeKart() at the end of every stepKart and in collideKarts.
//
// Extra (non-ARCHITECTURE) kart fields written here, all plain numbers:
//   vy      vertical velocity (m/s)            pitch   nose-up angle (rad), render hint
//   roll    body roll (rad, + = lean right)    wallImpact  into-wall speed this tick (m/s), 0 if none
//   latG / longG  lateral / longitudinal acceleration in g (hud/fx; also weight transfer)
//   brake   0..1 applied rear brake (input.brake + steer-brake aid; brake-light / sfx)
//   _ps / _gy / _spinLeft / _spinPrev / _spinDir  internal (keep them, replays need them)
//
// Inputs read: steer (analog, overrides left/right), left, right, gas (bool; undefined =
// auto-gas), brake (bool or 0..1), throttle (analog 0..1, overrides gas; bots).
//   throttle = input.throttle ?? (input.gas === undefined || input.gas ? 1 : 0)
//   brake    = input.brake === true ? 1 : number ? clamp : 0
// Pedal rules (non-analog inputs): gas + brake together => the brake wins; brake held at
// standstill with the gas off for REVERSE_DELAY_TICKS => reverse (kart.reverse); a brake
// press EDGE with gas + steer held above 12 m/s => hop + drift (kart.drift = -1 | +1).
// Driver aids for one-touch steering: holding full lock at speed lifts the throttle and
// trail-brakes the rear (=> slide + scrub); halved (manualAidScale) for pedal drivers.
//
// Round-3 kart fields written here: gas, reverse, hop / hopTicks (set at the drift hop,
// counted down by race.js), drift, driftTicks, and the one-tick event hints _evHop,
// _evDriftEnd (ticks), _evBoost, _evSkid that race.js turns into events.

import { DT, KART_COUNT } from './constants.js';
import { approach, atan, atan2, clamp, cos, q, sin, TAU, wrapAngle } from './math.js';
import { surfaceAt } from './track.js';
import { ARCADE_PROFILE, KART_PARAMS, SURFACES } from './profiles.js';

export { KART_PARAMS, SURFACES };

/**
 * @typedef {Object} Kart
 * @property {number} id
 * @property {string} name
 * @property {number} x @property {number} z @property {number} y   position (m), y = ground height (+ air)
 * @property {number} heading   rad, forward = (cos h, sin h); increasing = turning right
 * @property {number} vx @property {number} vz   world velocity (m/s)
 * @property {number} vy        vertical velocity (m/s)
 * @property {number} speed     signed forward speed (m/s). External code may scale it
 *                              (e.g. hitKart): stepKart rescales the velocity to match.
 * @property {number} yawRate   rad/s
 * @property {number} steer     current steering -1..1 (smoothed, for render wheel angle)
 * @property {number} slip      body slip angle atan2(v,u) (rad), >0 = velocity points right of the nose
 * @property {number} pitch     nose-up (rad), render hint
 * @property {number} roll      body roll (rad), render hint
 * @property {number} latG      lateral acceleration in g
 * @property {number} longG     longitudinal acceleration in g
 * @property {number} brake     0..1 rear brake applied this tick
 * @property {number} rpm       engine rpm (audio)
 * @property {number} throttle  0..1 (audio)
 * @property {boolean} onGround
 * @property {number} wallImpact  >0 on a tick where the kart hit the barrier (m/s into wall)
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
export function createKart({ id, x, z, y, heading, isPlayer, name, botSkill, livery, hero }) {
  return {
    id,
    name,
    x,
    z,
    y,
    heading,
    vx: 0,
    vz: 0,
    vy: 0,
    speed: 0,
    yawRate: 0,
    steer: 0,
    slip: 0,
    pitch: 0,
    roll: 0,
    latG: 0,
    longG: 0,
    rpm: IDLE_RPM,
    brake: 0,
    throttle: 0,
    onGround: true,
    wallImpact: 0,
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
    lookBack: false, // input.lookBack of the last tick (rear camera; rockets fly backward)
    shieldTicks: 0,
    spinTicks: 0,
    boostTicks: 0,
    superTicks: 0, // skill super-boost (BURST, GRAPPLE release): stronger thrust + higher cap while boosting
    slowTicks: 0,
    isPlayer: !!isPlayer,
    botSkill: botSkill || 0,
    livery,
    input: null,
    gridSlot: 0,
    // ---- round 3: pedals / drift (kart.js)
    gas: false, // resolved throttle > 0.5 this tick
    reverse: false,
    hop: 0, // 0..1 cosmetic hop height hint
    hopTicks: 0,
    drift: 0, // -1 left, +1 right, 0 none
    driftTicks: 0,
    // ---- round 3: reset (reset.js)
    resetTicks: 0,
    resetCooldown: 0,
    ghostTicks: 0,
    safeS: -1,
    stuckTicks: 0,
    wallTicks: 0,
    wrongTicks: 0,
    outTicks: 0,
    airTicks: 0,
    rollTicks: 0,
    resetCount: 0,
    // ---- round 3: hero skill (skills.js)
    hero: hero || 'doge',
    skill: '',
    skillCharge: 0, // 1/100 points, full = SKILL_FULL * 100
    skillTicks: 0,
    skillWindup: 0,
    ramTicks: 0,
    tetherTo: -1,
    skillImmuneTicks: 0,
    overtakeCd: 0,
    bounceAir: false,
    _ramHit: 0,
    _pp: id + 1, // place one tick ago (overtake charge)
    // input edges / pedal state
    _pb: false, // brake pedal held last tick
    _pg: false, // gas pedal held last tick
    _pr: false, // reset button held last tick
    _pk: false, // skill button held last tick
    _rev: 0, // ticks at standstill with the brake held (reverse delay)
    _driftRel: 0, // ticks without brake and steer while drifting
    _skidTicks: 0,
    _startEdge: -1000, // tick of the last gas press edge (rocket start)
    _startDone: false,
    _evHop: 0,
    _evDriftEnd: 0,
    _evBoost: 0,
    _evSkid: 0,
    // internal physics state
    _ps: 0, // speed value written last tick (detects external edits of kart.speed)
    _gy: y, // ground-follow height without kerb bump
    _spinLeft: 0, // remaining spin rotation (rad, signed)
    _spinPrev: 0, // spinTicks seen last tick
    _spinDir: 1,
    // ---- realistic physics (profile 'real', REALISM.md 2.2). Constants in arcade.
    alphaF: 0, // relaxed front slip angle (rad)
    alphaR: 0, // relaxed rear slip angle (rad)
    engRpm: IDLE_RPM, // engine speed (kart.rpm mirrors it)
    draft: 0, // slipstream 0..1
    lock: 0, // rear lock-up 0..1 (smoothed)
    lift: 0, // inner rear wheel unload -1..1 (+ = right wheel)
    wl0: 1, // wheel loads FL FR RL RR, static = 1
    wl1: 1,
    wl2: 1,
    wl3: 1,
    gripUse: 0, // 0..1 how close the busiest axle is to its peak
    flat: 0, // flat-spot timer (ticks)
    _locked: false, // rear lock-up hysteresis flag
    _lockTicks: 0,
    _draftTarget: 0, // written by race.step (slipstream), read by stepKart
  };
}

// ---------------------------------------------------------------------------
// Tuning (SI units). A 125cc race kart + driver.
// ---------------------------------------------------------------------------
const P = KART_PARAMS;
const IDLE_RPM = 2200;
const SUBSTEPS = 4;
const AIR_LAUNCH = 1.1; // launch when the crest needs more than this many g downwards
const U_MIN = 1.5; // m/s floor for slip-angle denominators
export const REVERSE_DELAY_TICKS = 12;
export const HOP_TICKS = 10;
export const DRIFT_RELEASE_TICKS = 12;
export const DRIFT_TURBO_1 = 66; // ticks of drift for the small mini-turbo (36 ticks)
export const DRIFT_TURBO_2 = 132; // ... for the big one (60 ticks)

/** End the current drift (if any). turbo = it ended cleanly with the gas still held. */
function endDrift(kart, turbo) {
  if (!kart.drift) return;
  const t = kart.driftTicks;
  kart._evDriftEnd = t > 0 ? t : 1;
  if (turbo && t >= DRIFT_TURBO_1) {
    const b = t >= DRIFT_TURBO_2 ? 60 : 36;
    if (kart.boostTicks < b) kart.boostTicks = b;
    kart._evBoost = 1;
  }
  kart.drift = 0;
  kart.driftTicks = 0;
  kart._driftRel = 0;
}

/** Drop a drift without any reward (reset, external cancel). */
export function cancelDrift(kart) {
  kart.drift = 0;
  kart.driftTicks = 0;
  kart._driftRel = 0;
}

/** Normalised engine torque curve (piecewise linear over rpm). */
const TQ_RPM = [0, 3000, 6000, 9000, 11000, 12500, 13500, 14200, 15000, 20000];
const TQ_VAL = [0.62, 0.66, 0.84, 0.97, 1.0, 0.93, 0.8, 0.62, 0.45, 0.3];
export function torqueCurve(rpm) {
  if (rpm <= TQ_RPM[0]) return TQ_VAL[0];
  for (let i = 1; i < TQ_RPM.length; i++) {
    if (rpm <= TQ_RPM[i]) {
      const t = (rpm - TQ_RPM[i - 1]) / (TQ_RPM[i] - TQ_RPM[i - 1]);
      return TQ_VAL[i - 1] + (TQ_VAL[i] - TQ_VAL[i - 1]) * t;
    }
  }
  return TQ_VAL[TQ_VAL.length - 1];
}

/**
 * Pacejka-lite normalised lateral force for slip ratio x = alpha / alphaPeak.
 * Rises like x(2-|x|) to 1 at x = 1, then falls off by `falloff` until |x| = 4.
 */
export function tyreCurve(x, falloff) {
  const a = x < 0 ? -x : x;
  let f;
  if (a <= 1) f = a * (2 - a);
  else f = 1 - falloff * clamp((a - 1) / 3, 0, 1);
  return x < 0 ? -f : f;
}

/** Max front wheel angle (rad) at forward speed u. */
export function maxSteerAngle(u) {
  const a = u < 0 ? -u : u;
  return P.maxSteerLow / (1 + a / P.steerSpeedRef);
}

const _surf = {};

/**
 * Advance one kart by dt. Mutates kart. Must not touch other karts or global state.
 * @param {Kart} kart
 * @param {import('./race.js').Input} input
 * @param {import('./track.js').Track} track
 * @param {number} [dt=DT]
 * @param {import('./profiles.js').Profile} [prof=ARCADE_PROFILE]  physics profile
 */
export function stepKart(kart, input, track, dt = DT, prof = ARCADE_PROFILE) {
  input = input || {};
  const P = prof.P; // shadows the arcade module constant: the arcade profile IS KART_PARAMS
  const SURF = prof.SURF;
  const real = prof.real;
  const m = P.mass;
  const g = P.gravity;
  const L = P.wheelbase;
  const a = P.cgToFront;
  const b = L - a;

  // --- external speed edits (e.g. items: speed *= 0.3) -> rescale world velocity
  if (kart.speed !== kart._ps) {
    const fx0 = cos(kart.heading);
    const fz0 = sin(kart.heading);
    const u0 = kart.vx * fx0 + kart.vz * fz0;
    if (u0 > 0.05 || u0 < -0.05) {
      const k = kart.speed / u0;
      kart.vx *= k;
      kart.vz *= k;
    } else {
      kart.vx = fx0 * kart.speed;
      kart.vz = fz0 * kart.speed;
    }
  }

  // --- spin-out bookkeeping
  const spinning = kart.spinTicks > 0;
  kart._evHop = 0;
  kart._evDriftEnd = 0;
  kart._evBoost = 0;
  kart._evSkid = 0;
  if (spinning) {
    if (kart._spinPrev <= 0 || kart.spinTicks > kart._spinPrev) {
      // new spin (or re-hit while spinning): add a full turn in the slide direction
      const dir = kart.yawRate < -0.05 ? -1 : kart.yawRate > 0.05 ? 1 : kart.slip > 0 ? -1 : 1;
      if (kart._spinPrev <= 0) kart._spinDir = dir;
      kart._spinLeft += kart._spinDir * TAU * P.spinTurns;
    }
  } else {
    kart._spinLeft = 0;
  }
  kart._spinPrev = kart.spinTicks;

  // --- steering input (rate limited, speed sensitive rate)
  let target =
    input.steer != null ? clamp(input.steer, -1, 1) : (input.right ? 1 : 0) - (input.left ? 1 : 0);
  if (spinning) target = 0;
  const fwd0 = kart.vx * cos(kart.heading) + kart.vz * sin(kart.heading);
  const spd0 = fwd0 < 0 ? -fwd0 : fwd0;

  // --- pedals (ROUND3.md 1.1): analog throttle (bots) > gas boolean > auto-gas (legacy)
  const analog = input.throttle != null;
  const thrIn = analog ? clamp(input.throttle, 0, 1) : input.gas === undefined ? 1 : input.gas ? 1 : 0;
  const brakeIn = input.brake === true ? 1 : typeof input.brake === 'number' ? clamp(input.brake, 0, 1) : 0;
  const pedals = !analog && typeof input.gas === 'boolean';
  const gasHeld = thrIn > 0.5;
  const brakeHeld = brakeIn >= 0.5;
  kart.gas = gasHeld;

  // --- hop + drift (pedal drivers only; bots do not drift)
  const steerDir = target > 0.3 ? 1 : target < -0.3 ? -1 : 0;
  if (kart.drift !== 0) {
    if (spinning || !kart.onGround) endDrift(kart, false);
    else if (!gasHeld || fwd0 < P.driftEndSpeed) endDrift(kart, false);
    else if (!brakeHeld && steerDir === 0) {
      if (++kart._driftRel >= DRIFT_RELEASE_TICKS) endDrift(kart, true);
    } else kart._driftRel = 0;
  } else if (pedals && !spinning && brakeHeld && !kart._pb && gasHeld && steerDir !== 0 && fwd0 > P.driftMinSpeed && kart.onGround) {
    kart.drift = steerDir;
    kart.driftTicks = 0;
    kart._driftRel = 0;
    kart.hopTicks = HOP_TICKS;
    kart._evHop = 1;
  }
  const drifting = kart.drift !== 0;
  if (drifting) {
    kart.driftTicks++;
    // steering the drift way tightens, the other way widens; the wheel never flips side
    target = kart.drift * clamp(0.5 + 0.5 * target * kart.drift, 0.1, 1);
  }

  // --- reverse: brake held at standstill with the gas off
  if (!analog && !spinning && !drifting && brakeHeld && !gasHeld) {
    if (!kart.reverse) {
      if (spd0 < 0.6) {
        if (++kart._rev >= prof.reverseDelay) kart.reverse = true;
      } else kart._rev = 0;
    }
  } else {
    kart.reverse = false;
    kart._rev = 0;
  }
  const reversing = kart.reverse;
  const towardLock = target * kart.steer >= 0 && (target < 0 ? -target : target) > (kart.steer < 0 ? -kart.steer : kart.steer);
  const rate = (towardLock ? P.steerRateIn : P.steerRateOut) / (1 + spd0 / 45);
  kart.steer = approach(kart.steer, target, rate * dt);

  let throttle = spinning || reversing ? 0 : thrIn;
  // the brake pedal: wins over the gas (no drive), does nothing while drifting / reversing
  let pedalBrake = spinning || reversing || drifting ? 0 : brakeIn;
  if (!analog && pedalBrake >= 0.5) throttle = 0;
  // real: the brake button is digital, the demand ramps (rise brakeRise /s, release brakeFall /s)
  if (real) pedalBrake = approach(kart.brake, pedalBrake, (pedalBrake > kart.brake ? P.brakeRise : P.brakeFall) * dt);
  // real: slipstream (race.step writes the target from the previous tick's positions)
  if (real) kart.draft += clamp(kart._draftTarget - kart.draft, -dt, 2 * dt);
  // one-touch driver aid: lift a little when holding full lock at speed (like a real
  // driver would), which also lets the slide scrub speed for hairpins. Pedal drivers get
  // half of it; none while drifting.
  const st = kart.steer < 0 ? -kart.steer : kart.steer;
  let aidK = st * st * st * clamp((spd0 - P.autoLiftFrom) / 12, 0, 1);
  if (pedals) aidK *= P.manualAidScale;
  if (drifting || reversing) aidK = 0;
  throttle *= 1 - P.autoLift * aidK;
  kart.throttle = throttle;
  let brake = pedalBrake + P.steerBrake * aidK;
  if (brake > 1) brake = 1;
  kart.brake = brake;
  // hard pedal braking at speed: skid hint (race.js -> brake_skid event)
  if (pedalBrake >= 0.5 && fwd0 > 10 && kart.onGround) {
    if (kart._skidTicks % 20 === 0) kart._evSkid = 1;
    kart._skidTicks++;
  } else kart._skidTicks = 0;

  const sf = SURF[kart.surface] || SURF.road;
  const boosting = kart.boostTicks > 0;
  const superB = boosting && kart.superTicks > 0;
  const boostTop = superB ? P.superTopSpeed : P.boostTopSpeed;
  const boostLim = superB ? P.superLimiterRpm : P.boostLimiterRpm;
  // the extra grip fades out over the last 30 ticks (no sudden slide when it ends)
  const superGrip = superB ? 1 + (P.superGrip - 1) * Math.min(1, Math.min(kart.superTicks, kart.boostTicks) / 30) : 1;
  const slowed = kart.slowTicks > 0;
  const inAir = !kart.onGround;
  // a bounce-skill jump keeps half of the steering in the air
  const gripScale = inAir ? (kart.bounceAir ? 0.5 : 0) : sf.grip;

  // --- integrate body dynamics in substeps
  const h = dt / SUBSTEPS;
  let heading = kart.heading;
  let vx = kart.vx;
  let vz = kart.vz;
  let r = kart.yawRate;
  let ax = kart.longG * P.gravity; // longitudinal accel (body), for weight transfer
  let ay = kart.latG * P.gravity; // lateral accel (body)
  let rpmWheel = 0;
  let rearUse = 0;
  const spinW = spinning ? kart._spinLeft / (kart.spinTicks * dt) : 0;
  if (real) {
    const c = _ctx;
    c.h = h;
    c.sf = sf;
    c.throttle = throttle;
    c.pedalBrake = pedalBrake;
    c.brake = brake;
    c.brakeIn = brakeIn;
    c.boosting = boosting;
    c.boostLim = boostLim;
    c.boostTop = boostTop;
    c.superB = superB;
    c.superGrip = superGrip;
    c.slowed = slowed;
    c.inAir = inAir;
    c.gripScale = gripScale;
    c.drifting = drifting;
    c.reversing = reversing;
    c.spinning = spinning;
    c.spinW = spinW;
    integrateReal(kart, c, prof, track);
    heading = _R.heading;
    vx = _R.vx;
    vz = _R.vz;
    r = _R.r;
    ax = _R.ax;
    ay = _R.ay;
    rpmWheel = _R.rpmWheel;
    rearUse = _R.rearUse;
  }
  for (let it = 0; it < (real ? 0 : SUBSTEPS); it++) {
    const ch = cos(heading);
    const sh = sin(heading);
    let u = vx * ch + vz * sh; // forward
    let v = -vx * sh + vz * ch; // right

    if (spinning) {
      // no tyre control: kinematic yaw through the remaining spin angle, sliding friction
      r = spinW;
      const rot = spinW * h;
      kart._spinLeft -= rot;
      heading += rot;
      const sp = Math.sqrt(vx * vx + vz * vz);
      if (sp > 1e-6 && !inAir) {
        const ns = sp - P.spinDecel * h - ((sf.visc + sf.quad * sp) * sp * h) / m;
        const k = ns > 0 ? ns / sp : 0;
        vx *= k;
        vz *= k;
      }
      ax = 0;
      ay = 0;
      rpmWheel = (u < 0 ? -u : u) * P.rpmPerMs;
      continue;
    }

    // axle loads with longitudinal weight transfer (from previous substep accel)
    let fzF = (m * g * b) / L - (m * ax * P.cgHeight) / L;
    let fzR = (m * g * a) / L + (m * ax * P.cgHeight) / L;
    if (fzF < 0.1 * m * g) fzF = 0.1 * m * g;
    if (fzR < 0.1 * m * g) fzR = 0.1 * m * g;
    // lateral load transfer -> load sensitivity (inner wheels unload, total grip drops)
    let lt = ((ay < 0 ? -ay : ay) * 2 * P.cgHeight) / (P.trackWidth * g);
    if (lt > 1) lt = 1;
    let loadGrip = 1 - P.loadSens * lt * lt;
    if (superB) loadGrip *= superGrip;
    const maxF = P.muFront * fzF * gripScale * loadGrip;
    const maxR = P.muRear * fzR * gripScale * loadGrip * (drifting ? P.driftGrip : 1);

    // steering angle: speed-sensitive lock + counter-steer assist towards the velocity
    const au = u < 0 ? -u : u;
    let delta = kart.steer * maxSteerAngle(u);
    if (u > 3) {
      const beta = atan2(v, au);
      let cs = beta * P.counterSteer;
      if (cs > P.counterSteerMax) cs = P.counterSteerMax;
      else if (cs < -P.counterSteerMax) cs = -P.counterSteerMax;
      delta += cs;
    }
    // (reverse keeps the same wheel angle: the kart backs the other way, like a real one)
    const cd = cos(delta);
    const sd = sin(delta);

    // front slip (wheel frame)
    const vfl = v + a * r;
    const wLong = u * cd + vfl * sd;
    const wLat = -u * sd + vfl * cd;
    const wl = wLong < 0 ? -wLong : wLong;
    const alphaF = atan2(wLat, wl > U_MIN ? wl : U_MIN);
    const fyF = -maxF * tyreCurve(alphaF / P.peakSlipFront, P.slideFalloff);

    // drive force (rear), rpm locked to wheel speed, centrifugal clutch at low speed
    rpmWheel = au * P.rpmPerMs;
    let engRpm = rpmWheel > P.clutchRpm ? rpmWheel : P.clutchRpm;
    const limiter = boosting ? boostLim : P.limiterRpm;
    let drive = throttle * P.peakForce * torqueCurve(engRpm);
    if (rpmWheel > limiter) drive = 0;
    else if (rpmWheel > limiter - 400) drive *= (limiter - rpmWheel) / 400;
    if (u >= 0 && u < P.launchSpeed) drive *= 1 + P.launchBoost * (1 - u / P.launchSpeed);
    if (slowed) drive *= P.slowPower;
    if (u < -0.5) drive = drive * 0.6 + throttle * P.gasBrake; // rolling backwards: clutch slips, gas brakes the roll
    if (reversing) {
      // reverse gear: gentle drive backwards, fading out at the reverse top speed
      drive = -P.reverseForce * P.peakForce * brakeIn;
      if (u < -(P.reverseTop - 1.5)) drive *= clamp((P.reverseTop + u) / 1.5, 0, 1);
      if (slowed) drive *= P.slowPower;
    }
    // rear friction circle
    // rear friction circle (the clutch/tyre never spend more than tractionShare on drive)
    if (drive > maxR * P.tractionShare) drive = maxR * P.tractionShare;
    else if (drive < -maxR * P.tractionShare) drive = -maxR * P.tractionShare;
    // rocket thrust fades out approaching the boost top speed
    let thrust = 0;
    if (boosting && u < boostTop) {
      thrust = superB ? P.superForce : P.boostForce;
      if (u > boostTop - 4) thrust *= (boostTop - u) / 4;
      // the brake pedal wins over the rocket too (brake + boost would only spin the kart)
      if (pedalBrake > 0) thrust *= 1 - pedalBrake;
    }
    // rear-axle brake (karts brake the rear only): explicit input + steer-brake aid.
    // Uses the rear friction circle, so braking into a corner unsettles the rear (slide).
    let fx = drive;
    let fFront = 0; // front brake (pedal only): longitudinal, outside the rear circle
    if (brake > 0 && au > 0.3) {
      let fb = brake * P.brakeForce;
      if (fb > maxR * 0.95) fb = maxR * 0.95;
      let ff = pedalBrake * P.frontBrake;
      if (ff > maxF * 0.6) ff = maxF * 0.6;
      const maxFb = (au * m) / h; // never reverse within a substep
      if (fb + ff > maxFb) {
        const k = maxFb / (fb + ff);
        fb *= k;
        ff *= k;
      }
      fx -= u > 0 ? fb : -fb;
      fFront = u > 0 ? -ff : ff;
    }
    // engine braking with the throttle closed (not below 2 m/s: the kart keeps rolling)
    if (throttle === 0 && !reversing && !boosting && u > 2 && !inAir) fx -= P.engineBrake;

    const vrl = v - b * r;
    const ur = u < 0 ? -u : u;
    const alphaR = atan2(vrl, ur > U_MIN ? ur : U_MIN);
    const latCapR2 = maxR * maxR - fx * fx;
    const latCapR = latCapR2 > 0 ? Math.sqrt(latCapR2) : 0;
    const fyR = -latCapR * tyreCurve(alphaR / P.peakSlipRear, P.slideFalloff);
    rearUse = maxR > 0 ? Math.sqrt(fx * fx + fyR * fyR) / maxR : 0;

    // resistances: aero + rolling + surface viscosity (opposing velocity direction)
    const sp = Math.sqrt(u * u + v * v);
    let resist = P.dragCoef * sp * sp + (inAir ? 0 : (P.rollCoef + sf.roll) * m * g + (sf.visc + sf.quad * sp) * sp);
    if (slowed) resist += P.slowDrag * sp;
    let rx = 0;
    let ry = 0;
    if (sp > 1e-4) {
      // never let resistance reverse the velocity within a substep
      const maxRes = (sp * m) / h;
      if (resist > maxRes) resist = maxRes;
      rx = (-resist * u) / sp;
      ry = (-resist * v) / sp;
    }

    // slope (gravity along the forward direction)
    const grade = slopeAlong(track, kart.trackIndex, ch, sh);
    const fGrav = inAir ? 0 : -m * g * grade;

    // forces in body frame
    const fxB = fx + fFront + thrust - fyF * sd + rx + fGrav;
    const fyB = fyF * cd + fyR + ry;
    ax = fxB / m;
    ay = fyB / m;
    let torque = a * fyF * cd - b * fyR - P.yawDamp * r;
    // drift: yaw assist towards the drift side (as if the damper aimed at driftYaw rad/s)
    if (drifting) torque += kart.drift * P.driftYaw * P.driftYawGain;
    // arcade stabiliser: past stabSoft of body slip, pull the nose back towards the velocity
    if (au > 3) {
      const beta = atan2(v, au);
      const soft = drifting ? P.driftStabSoft : P.stabSoft;
      if (beta > soft) torque += P.stabGain * (beta - soft) * (au < 12 ? au / 12 : 1);
      else if (beta < -soft) torque += P.stabGain * (beta + soft) * (au < 12 ? au / 12 : 1);
    }

    // integrate (semi-implicit: velocity first, then heading/position)
    u += (ax + v * r) * h;
    v += (ay - u * r) * h;
    r += (torque / P.yawInertia) * h;
    if (inAir) r *= 0.995;
    else if (au < P.lowSpeedBlend) {
      // low speed: tyre forces are stiff vs. tiny velocities; blend towards the kinematic
      // (no-slip) yaw rate and kill sideways creep so the kart never pirouettes in place
      const kin = (u * sin(delta)) / (L * (cd > 0.2 ? cd : 0.2));
      const wgt = 1 - au / P.lowSpeedBlend;
      r += (kin - r) * wgt * 0.5;
      v *= 1 - wgt * 0.5;
    }
    // very low speed: tyres hold the kart (prevents creeping / pirouettes at standstill)
    if (sp < 0.6 && throttle === 0 && !reversing) {
      u *= 0.9;
      v *= 0.9;
      r *= 0.8;
    }
    heading += r * h;
    const ch2 = cos(heading);
    const sh2 = sin(heading);
    vx = u * ch2 - v * sh2;
    vz = u * sh2 + v * ch2;
    kart.x += vx * h;
    kart.z += vz * h;
  }
  if (spinning && !real) {
    kart.x += vx * dt; // spin: positions integrated once per tick
    kart.z += vz * dt;
  }
  heading = wrapAngle(heading);

  // --- surface / walls
  kart.wallImpact = 0;
  let s = surfaceAt(track, kart.x, kart.z, kart.trackIndex, _surf);
  kart.trackIndex = s.i;
  if (s.surface === 'wall') {
    const side = s.lateral >= 0 ? 1 : -1;
    const onx = s.nx * side; // outward normal (into the wall)
    const onz = s.nz * side;
    const push = s.edge + 0.02;
    kart.x -= onx * push;
    kart.z -= onz * push;
    const vn = vx * onx + vz * onz;
    if (vn > 0) {
      // remove into-wall velocity (small bounce) and scrub tangential speed by friction
      const tx = vx - vn * onx;
      const tz = vz - vn * onz;
      const ts = Math.sqrt(tx * tx + tz * tz);
      let scrub = ts > 1e-6 ? (ts - 0.6 * vn - 0.04 * ts) / ts : 0;
      if (scrub < 0) scrub = 0;
      const wallRest = real ? P.wallRestitution : 0.2;
      vx = tx * scrub - wallRest * vn * onx;
      vz = tz * scrub - wallRest * vn * onz;
      // slide along: yaw the nose towards the wall tangent
      const fx = cos(heading);
      const fz = sin(heading);
      const tdx = fx - (fx * onx + fz * onz) * onx;
      const tdz = fz - (fx * onx + fz * onz) * onz;
      if (tdx * tdx + tdz * tdz > 1e-6) {
        const want = atan2(tdz, tdx);
        let d = wrapAngle(want - heading);
        const k = clamp(vn / 12, 0.15, 0.6);
        heading = wrapAngle(heading + d * k);
      }
      r *= 0.5;
      if (real) {
        // yaw kick: a front corner hitting the wall pushes the nose away from it
        const lat = onx * -sin(heading) + onz * cos(heading); // wall side in the body frame (+ = right)
        const side2 = lat > 0.1 ? 1 : lat < -0.1 ? -1 : 0;
        r -= clamp(P.wallYawKick * vn, 0, P.wallYawMax) * side2;
      }
      kart.wallImpact = vn;
      if (kart.drift !== 0) endDrift(kart, false);
    }
    s = surfaceAt(track, kart.x, kart.z, kart.trackIndex, _surf);
    kart.trackIndex = s.i;
    kart.surface = s.surface === 'wall' ? (real ? surfaceReal(track, s, 'grass') : 'grass') : real ? surfaceReal(track, s, s.surface) : s.surface;
  } else {
    kart.surface = real ? surfaceReal(track, s, s.surface) : s.surface;
  }

  // --- height: follow the ground, ballistic over sharp crests. The launch test uses the
  // smooth centerline profile (not the per-tick height delta, which jitters when the
  // nearest sample switches): a ground-follower needs vertical accel = V^2 * y''(s); when
  // that is below -g the ground falls away faster than gravity and the kart flies.
  const ground = s.height;
  const prevY = kart._gy;
  const tdx = track.tx ? track.tx[s.i] : 1;
  const tdz = track.tz ? track.tz[s.i] : 0;
  const vAlong = vx * tdx + vz * tdz; // speed along the centerline direction
  const pf = profileAt(track, s.i);
  if (kart.onGround) {
    const vertAcc = vAlong * vAlong * pf.curv;
    if (vertAcc < -g * AIR_LAUNCH && vAlong > 8) {
      kart.onGround = false;
      kart.vy = vAlong * pf.grade;
      kart._gy = prevY + kart.vy * dt - 0.5 * g * dt * dt;
      if (kart._gy < ground) {
        // the ground still holds us this tick
        kart.onGround = true;
        kart._gy = ground;
      }
    } else {
      kart.vy = vAlong * pf.grade;
      kart._gy = ground;
    }
  } else {
    kart.vy -= g * dt;
    let ny = prevY + kart.vy * dt;
    if (ny <= ground) {
      ny = ground;
      kart.onGround = true;
      kart.vy = vAlong * pf.grade;
    }
    kart._gy = ny;
  }
  if (kart._gy < ground) kart._gy = ground;
  let bump = 0;
  if (kart.surface === 'kerb' && kart.onGround) bump = (Math.floor(s.s * 1.25) & 1) * 0.035;
  else if ((kart.surface === 'grass' || kart.surface === 'gravel') && kart.onGround) bump = (Math.floor(s.s * 3) & 1) * 0.008;
  kart.y = kart._gy + bump;

  // --- outputs
  const ch = cos(heading);
  const sh = sin(heading);
  const u = vx * ch + vz * sh;
  const v = -vx * sh + vz * ch;
  kart.heading = heading;
  kart.vx = vx;
  kart.vz = vz;
  kart.yawRate = r;
  kart.speed = u;
  const au = u < 0 ? -u : u;
  kart.slip = au > 1 || (v > 1 || v < -1) ? atan2(v, au) : 0;
  const grade = slopeAlong(track, kart.trackIndex, ch, sh);
  const targetPitch = kart.onGround ? atan(grade) - ax * 0.004 : kart.pitch - 0.01;
  kart.pitch = clamp(kart.pitch + (targetPitch - kart.pitch) * 0.35, -0.6, 0.6);
  kart.latG = ay / g;
  kart.longG = ax / g;
  kart.roll = clamp(kart.roll + (ay * 0.0045 - kart.roll) * 0.3, -0.12, 0.12);

  // engine rpm (audio): wheel-locked above clutch speed; flare when rear tyres slide / airborne
  if (real) {
    // the engine model owns the rpm (kart.engRpm); a little flare while the rear tyres spin
    let rpmOut = kart.engRpm;
    if (throttle > 0 && (rearUse > 0.98 || inAir)) rpmOut += 900 * throttle;
    kart.rpm = rpmOut;
  } else {
    let rpmTarget = rpmWheel > P.clutchRpm ? rpmWheel : IDLE_RPM + (P.clutchRpm - IDLE_RPM) * throttle;
    if (throttle > 0 && (rearUse > 0.98 || inAir)) rpmTarget += 900 * throttle;
    const lim = boosting ? boostLim : P.limiterRpm;
    if (rpmTarget > lim + 300) rpmTarget = lim + 300;
    kart.rpm = kart.rpm + (rpmTarget - kart.rpm) * 0.3;
  }

  kart._pb = brakeHeld;
  kart._pg = gasHeld;
  quantizeKart(kart);
  kart._ps = kart.speed;
}

// ---------------------------------------------------------------------------
// Realistic physics profile (REALISM.md 2.4). Everything below runs only for prof.real.
// ---------------------------------------------------------------------------

const _ctx = {
  h: 0, sf: null, throttle: 0, pedalBrake: 0, brake: 0, brakeIn: 0, boosting: false, boostLim: 0, boostTop: 0,
  superB: false, superGrip: 1, slowed: false, inAir: false, gripScale: 1, drifting: false, reversing: false,
  spinning: false, spinW: 0,
};
const _R = { heading: 0, vx: 0, vz: 0, r: 0, ax: 0, ay: 0, rpmWheel: 0, rearUse: 0 };

/** Per-wheel friction coefficient factor: mu(Fz) / mu0 = 1 - cLoad (Fz / Fz0 - 1), floor 0.6. */
function loadMu(P, fz, fz0) {
  const f = 1 - P.cLoad * (fz / fz0 - 1);
  return f < 0.6 ? 0.6 : f;
}

/** Peak slip angle of a wheel (rad): the peak moves out when the wheel is unloaded. */
function peakAlpha(P, base, fz, fz0) {
  let a = base + P.peakSlipLoad * (fz0 / (fz > 1 ? fz : 1) - 1);
  if (a < 0.8 * base) a = 0.8 * base;
  else if (a > 1.3 * base) a = 1.3 * base;
  return a;
}

/**
 * Real-profile integration of one tick (4 substeps). Reads/writes the kart's real state
 * (alphaF/R, engRpm, lock, ...), writes the body state to _R (heading, vx, vz, r, ax, ay).
 * Position (kart.x/z) is advanced here, like the arcade loop.
 */
function integrateReal(kart, c, prof, track) {
  const P = prof.P;
  const m = P.mass;
  const g = P.gravity;
  const L = P.wheelbase;
  const a = P.cgToFront;
  const b = L - a;
  const h = c.h;
  const sf = c.sf;
  const fz0 = (m * g) / 4;
  let heading = kart.heading;
  let vx = kart.vx;
  let vz = kart.vz;
  let r = kart.yawRate;
  let ax = kart.longG * g;
  let ay = kart.latG * g;
  let engRpm = kart.engRpm;
  let alphaF = kart.alphaF;
  let alphaR = kart.alphaR;
  let locked = kart._locked;
  let rpmWheel = 0;
  let rearUse = 0;
  let gripUse = 0;
  let wl0 = 1;
  let wl1 = 1;
  let wl2 = 1;
  let wl3 = 1;
  let lift = 0;
  const spinning = c.spinning;
  const inAir = c.inAir;
  const throttle = c.throttle;
  const draft = kart.draft;
  const flatK = kart.flat > 0 ? 0.95 : 1;
  const gF = c.gripScale * (c.superB ? c.superGrip : 1);
  const gR = gF * (c.drifting ? P.driftGrip : 1) * flatK;
  const limiter = c.boosting ? c.boostLim : P.limiterRpm * (1 + P.draftLimiter * draft);
  const dragK = P.dragCoef * (1 - P.draftDrag * draft);

  for (let it = 0; it < SUBSTEPS; it++) {
    const ch = cos(heading);
    const sh = sin(heading);
    let u = vx * ch + vz * sh;
    let v = -vx * sh + vz * ch;

    if (spinning) {
      r = c.spinW;
      const rot = c.spinW * h;
      kart._spinLeft -= rot;
      heading += rot;
      const sp = Math.sqrt(vx * vx + vz * vz);
      if (sp > 1e-6 && !inAir) {
        const ns = sp - P.spinDecel * h - ((sf.visc + sf.quad * sp) * sp * h) / m;
        const k = ns > 0 ? ns / sp : 0;
        vx *= k;
        vz *= k;
      }
      ax = 0;
      ay = 0;
      rpmWheel = (u < 0 ? -u : u) * P.rpmPerMs;
      alphaF = 0;
      alphaR = 0;
      engRpm = rpmWheel > P.idleRpm ? rpmWheel : P.idleRpm;
      continue;
    }

    const au = u < 0 ? -u : u;
    // ---- axle loads: longitudinal transfer + per-axle lateral transfer (inner wheel unloads)
    let fzF = (m * g * b) / L - (m * ax * P.cgHeightLong) / L;
    let fzR = (m * g * a) / L + (m * ax * P.cgHeightLong) / L;
    if (fzF < 0.1 * m * g) fzF = 0.1 * m * g;
    if (fzR < 0.1 * m * g) fzR = 0.1 * m * g;
    const dT = (m * ay * P.cgHeight) / P.trackWidth; // + = load moves to the left wheels
    const dF = P.rollShareFront * dT;
    const dR = P.rollShareRear * dT;
    const adF = dF < 0 ? -dF : dF;
    const adR = dR < 0 ? -dR : dR;
    let inF = fzF * 0.5 - adF;
    if (inF < 0) inF = 0;
    let inR = fzR * 0.5 - adR;
    if (inR < 0) inR = 0;
    const outF = fzF - inF;
    const outR = fzR - inR;
    const flz = dF >= 0 ? outF : inF;
    const frz = fzF - flz;
    const rlz = dR >= 0 ? outR : inR;
    const rrz = fzR - rlz;
    wl0 = flz / fz0;
    wl1 = frz / fz0;
    wl2 = rlz / fz0;
    wl3 = rrz / fz0;
    {
      const half = fzR * 0.5;
      let l = adR / half;
      if (l > 1) l = 1;
      lift = dT < 0 ? -l : l;
    }

    // ---- steering angle
    let delta = kart.steer * maxSteerAngle(u);
    if (u > 3) {
      const beta = atan2(v, au);
      let cs = beta * P.counterSteer;
      if (cs > P.counterSteerMax) cs = P.counterSteerMax;
      else if (cs < -P.counterSteerMax) cs = -P.counterSteerMax;
      delta += cs;
    }
    const cd = cos(delta);
    const sd = sin(delta);

    // ---- tyre capacities per wheel (surface x load sensitivity x state factors)
    const mF = P.muFront * gF;
    const mR = P.muRear * gR;
    const cFl = mF * loadMu(P, flz, fz0) * flz;
    const cFr = mF * loadMu(P, frz, fz0) * frz;
    const cRl = mR * loadMu(P, rlz, fz0) * rlz;
    const cRr = mR * loadMu(P, rrz, fz0) * rrz;
    const capF = cFl + cFr;
    const capR = cRl + cRr;

    // ---- front slip with relaxation
    const vfl = v + a * r;
    const wLong = u * cd + vfl * sd;
    const wLat = -u * sd + vfl * cd;
    const wlg = wLong < 0 ? -wLong : wLong;
    const aFraw = atan2(wLat, wlg > U_MIN ? wlg : U_MIN);
    let kF = ((au > 3 ? au : 3) * h) / P.sigmaF;
    if (kF > 1) kF = 1;
    alphaF += (aFraw - alphaF) * kF;
    const pkFl = peakAlpha(P, P.peakSlipFront, flz, fz0);
    const pkFr = peakAlpha(P, P.peakSlipFront, frz, fz0);
    const rawF = cFl * tyreCurve(alphaF / pkFl, P.slideFalloff) + cFr * tyreCurve(alphaF / pkFr, P.slideFalloff);

    // ---- drive: engine inertia + centrifugal clutch (REALISM.md 2.4.7)
    rpmWheel = au * P.rpmPerMs;
    let drive;
    if (c.reversing) {
      drive = -P.reverseForce * P.peakForce * c.brakeIn;
      if (u < -(P.reverseTop - 1.5)) drive *= clamp((P.reverseTop + u) / 1.5, 0, 1);
      if (c.slowed) drive *= P.slowPower;
      engRpm = rpmWheel > P.idleRpm ? rpmWheel : P.idleRpm;
    } else {
      let ffree = throttle * P.peakForce * torqueCurve(engRpm);
      if (engRpm > limiter) ffree = 0;
      else if (engRpm > limiter - 400) ffree *= (limiter - engRpm) / 400;
      if (u >= 0 && u < P.launchSpeed) ffree *= 1 + P.launchBoost * (1 - u / P.launchSpeed);
      if (c.slowed) ffree *= P.slowPower;
      if (rpmWheel >= P.clutchLo && engRpm <= rpmWheel + 150) {
        // clutch locked: the engine turns with the rear wheels
        engRpm = rpmWheel;
        drive = ffree;
      } else {
        // clutch slipping (launch, below the engagement speed): the engine revs freely
        let engage = (engRpm - P.clutchLo) / (P.clutchHi - P.clutchLo);
        engage = engage < 0 ? 0 : engage > 1 ? 1 : engage;
        let xfer = P.clutchMaxK * P.peakForce * engage;
        if (xfer > ffree) xfer = ffree;
        drive = xfer;
        const fric = 120 + (160 * engRpm) / P.limiterRpm;
        engRpm += (ffree - xfer - fric) * P.revGain * h;
        if (engRpm < P.idleRpm) engRpm = P.idleRpm;
        else if (engRpm > limiter) engRpm = limiter;
      }
      if (u < -0.5) drive = drive * 0.6 + throttle * P.gasBrake;
    }

    // ---- rear brake demand, lock-up (hysteresis) and the rear friction circle
    let thrust = 0;
    if (c.boosting && u < c.boostTop) {
      thrust = c.superB ? P.superForce : P.boostForce;
      if (u > c.boostTop - 4) thrust *= (c.boostTop - u) / 4;
      if (c.pedalBrake > 0) thrust *= 1 - c.pedalBrake;
    }
    const capRs = capR > 1e-3 ? capR : 1e-3;
    const maxDrive = capR * P.tractionShare;
    if (drive > maxDrive) drive = maxDrive;
    else if (drive < -maxDrive) drive = -maxDrive;
    let fx = drive;
    let fFront = 0;
    let ffAbs = 0;
    if (c.brake > 0 && au > 0.3) {
      const fxr = c.brake * P.brakeForce;
      // combined demand on the rear tyres: brake force + the lateral force the corner needs
      // (trail braking): the rear axle locks when it exceeds the friction circle
      const fyReq = (1.0 * m * (ay < 0 ? -ay : ay) * a) / L;
      const comb = Math.sqrt(fxr * fxr + fyReq * fyReq);
      if (!locked) {
        if (comb > 0.95 * capR) locked = true;
      } else if (comb < 0.8 * capR) locked = false;
      let fb = fxr;
      if (locked && fb > 0.8 * capR) fb = 0.8 * capR;
      let ff = c.pedalBrake * P.frontBrake;
      if (ff > capF * 0.95) ff = capF * 0.95;
      const maxFb = (au * m) / h;
      if (fb + ff > maxFb) {
        const k = maxFb / (fb + ff);
        fb *= k;
        ff *= k;
      }
      fx -= u > 0 ? fb : -fb;
      fFront = u > 0 ? -ff : ff;
      ffAbs = ff;
    } else {
      locked = false;
    }
    // engine braking (fades out under the brake pedal: the rear circle belongs to the brake)
    if (throttle === 0 && !c.reversing && !c.boosting && u > 2 && !inAir) fx -= P.engineBrake * (1 - c.pedalBrake);
    // the rear circle: drive / brake force eats lateral capacity
    let fxAbs = fx < 0 ? -fx : fx;
    if (fxAbs > capR) fxAbs = capR;
    const fr = fxAbs / capRs;
    const circR = Math.sqrt(1 - fr * fr);
    // front ellipse: the front brake force takes front lateral capacity
    const ffr = ffAbs / (capF > 1e-3 ? capF : 1e-3);
    const ellF = Math.sqrt(ffr < 1 ? 1 - ffr * ffr : 0);
    const fyF = -rawF * ellF;

    // ---- rear lateral force (relaxed slip angle)
    const vrl = v - b * r;
    const aRraw = atan2(vrl, au > U_MIN ? au : U_MIN);
    let kR = ((au > 3 ? au : 3) * h) / P.sigmaR;
    if (kR > 1) kR = 1;
    alphaR += (aRraw - alphaR) * kR;
    const pkRl = peakAlpha(P, P.peakSlipRear, rlz, fz0);
    const pkRr = peakAlpha(P, P.peakSlipRear, rrz, fz0);
    const rawR = cRl * tyreCurve(alphaR / pkRl, P.slideFalloff) + cRr * tyreCurve(alphaR / pkRr, P.slideFalloff);
    const fyR = -rawR * circR * (locked ? P.lockMuScale : 1);
    rearUse = Math.sqrt(fx * fx + fyR * fyR) / capRs;
    if (rearUse > 1) rearUse = 1;
    let useF = capF > 1e-3 ? (alphaF < 0 ? -alphaF : alphaF) / pkFl : 0;
    const useR = (alphaR < 0 ? -alphaR : alphaR) / pkRl;
    if (useR > useF) useF = useR;
    if (rearUse > useF) useF = rearUse;
    gripUse = useF > 1 ? 1 : useF;

    // ---- resistances
    const sp = Math.sqrt(u * u + v * v);
    let resist = dragK * sp * sp + (inAir ? 0 : (P.rollCoef + sf.roll) * m * g + (sf.visc + sf.quad * sp) * sp);
    if (c.slowed) resist += P.slowDrag * sp;
    let rx = 0;
    let ry = 0;
    if (sp > 1e-4) {
      const maxRes = (sp * m) / h;
      if (resist > maxRes) resist = maxRes;
      rx = (-resist * u) / sp;
      ry = (-resist * v) / sp;
    }
    const grade = slopeAlong(track, kart.trackIndex, ch, sh);
    const fGrav = inAir ? 0 : -m * g * grade;

    const fxB = fx + fFront + thrust - fyF * sd + rx + fGrav;
    const fyB = fyF * cd + fyR + ry;
    ax = fxB / m;
    ay = fyB / m;
    let torque = a * fyF * cd - b * fyR - P.yawDamp * r;
    if (c.drifting) torque += kart.drift * P.driftYaw * P.driftYawGain;
    if (drive > 0) {
      // solid rear axle: the driven inner wheel is pushed round, the kart runs wide on power
      let sSteer = delta / P.maxSteerLow;
      sSteer = sSteer < -1 ? -1 : sSteer > 1 ? 1 : sSteer;
      torque -= P.kDiff * drive * (P.trackWidth * 0.5) * sSteer;
    }

    u += (ax + v * r) * h;
    v += (ay - u * r) * h;
    r += (torque / P.yawInertia) * h;
    if (inAir) r *= 0.995;
    else if (au < P.lowSpeedBlend) {
      const kin = (u * sin(delta)) / (L * (cd > 0.2 ? cd : 0.2));
      const wgt = 1 - au / P.lowSpeedBlend;
      r += (kin - r) * wgt * 0.5;
      v *= 1 - wgt * 0.5;
    }
    if (sp < 0.6 && throttle === 0 && !c.reversing) {
      u *= 0.9;
      v *= 0.9;
      r *= 0.8;
    }
    heading += r * h;
    const ch2 = cos(heading);
    const sh2 = sin(heading);
    vx = u * ch2 - v * sh2;
    vz = u * sh2 + v * ch2;
    kart.x += vx * h;
    kart.z += vz * h;
  }
  if (spinning) {
    kart.x += vx * c.h * SUBSTEPS;
    kart.z += vz * c.h * SUBSTEPS;
  }

  // ---- tick-level state
  kart.alphaF = alphaF;
  kart.alphaR = alphaR;
  kart.engRpm = engRpm;
  kart._locked = locked;
  kart.lock = approach(kart.lock, locked ? 1 : 0, 0.25);
  if (kart.flat > 0) kart.flat--;
  if (locked) {
    if (++kart._lockTicks >= 20) kart.flat = 180; // flat spot: 3 s of reduced rear grip
  } else kart._lockTicks = 0;
  kart.wl0 = wl0;
  kart.wl1 = wl1;
  kart.wl2 = wl2;
  kart.wl3 = wl3;
  kart.lift = lift;
  kart.gripUse = gripUse;
  _R.heading = heading;
  _R.vx = vx;
  _R.vz = vz;
  _R.r = r;
  _R.ax = ax;
  _R.ay = ay;
  _R.rpmWheel = rpmWheel;
  _R.rearUse = rearUse;
}

/**
 * Real-profile surface of a kart: gravel (grass within track.def.gravelBand metres of the
 * kerb) and wet (road inside a track.def.wetPatches lap-distance window). Pure data, no RNG.
 * Arcade never calls this. `s` is a surfaceAt() result.
 */
export function surfaceReal(track, s, surface) {
  const def = track.def;
  if (!def) return surface;
  if (surface === 'grass') {
    const band = def.gravelBand || 0;
    if (band > 0 && (s.lateral < 0 ? -s.lateral : s.lateral) - s.kerbEdge <= band) return 'gravel';
  } else if (surface === 'road') {
    const wp = def.wetPatches;
    if (wp) {
      for (let i = 0; i < wp.length; i++) if (s.s >= wp[i].s0 && s.s < wp[i].s1) return 'wet';
    }
  }
  return surface;
}

/** Smoothed centerline grade dy/ds and curvature d2y/ds2 at sample i (+-3 samples). */
function profileAt(track, i) {
  const o = _prof;
  if (i < 0 || !track.py) {
    o.grade = 0;
    o.curv = 0;
    return o;
  }
  const n = track.n;
  const im = (i - 3 + n) % n;
  const ip = (i + 3) % n;
  const d = 3 * track.spacing;
  o.grade = (track.py[ip] - track.py[im]) / (2 * d);
  o.curv = (track.py[ip] - 2 * track.py[i] + track.py[im]) / (d * d);
  return o;
}
const _prof = { grade: 0, curv: 0 };

/** Track grade (rise/run) along the direction (dx, dz) at sample i. */
function slopeAlong(track, i, dx, dz) {
  if (i < 0 || !track.py) return 0;
  const n = track.n;
  const i0 = (i - 1 + n) % n;
  const i1 = (i + 1) % n;
  const gr = (track.py[i1] - track.py[i0]) / (2 * track.spacing);
  return gr * (dx * track.tx[i] + dz * track.tz[i]);
}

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
  if (k.vy !== undefined) {
    k.vy = q(k.vy);
    k.pitch = q(k.pitch);
    k.roll = q(k.roll);
    k.latG = q(k.latG);
    k.longG = q(k.longG);
    k.brake = q(k.brake);
    k.wallImpact = q(k.wallImpact);
    k._gy = q(k._gy);
    k._spinLeft = q(k._spinLeft);
    if (k.engRpm !== undefined) {
      k.alphaF = q(k.alphaF);
      k.alphaR = q(k.alphaR);
      k.engRpm = q(k.engRpm);
      k.draft = q(k.draft);
      k.lock = q(k.lock);
      k.lift = q(k.lift);
      k.wl0 = q(k.wl0);
      k.wl1 = q(k.wl1);
      k.wl2 = q(k.wl2);
      k.wl3 = q(k.wl3);
      k.gripUse = q(k.gripUse);
    }
  }
}

// ---------------------------------------------------------------------------
// Kart vs kart
// ---------------------------------------------------------------------------
export const KART_COLLIDE_RADIUS = 0.9;
const RESTITUTION = 0.3;
const CONTACT_FRICTION = 0.25;

/**
 * Resolve one kart pair (circle colliders, equal mass). Mutates both karts.
 * @returns {number} closing speed along the contact normal (m/s), 0 if no contact/separating
 */
export function collidePair(a, b, prof = ARCADE_PROFILE) {
  const R = KART_COLLIDE_RADIUS;
  const real = prof.real;
  const rest = real ? prof.P.collideRestitution : RESTITUTION;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const d2 = dx * dx + dz * dz;
  if (d2 >= 4 * R * R) return 0;
  // airborne karts pass over each other when clearly separated in height
  const dy = (b.y || 0) - (a.y || 0);
  if (dy > 0.6 || dy < -0.6) return 0;
  let nx;
  let nz;
  let d;
  if (d2 < 1e-12) {
    // exactly overlapping: separate along a's right vector (deterministic)
    nx = -sin(a.heading);
    nz = cos(a.heading);
    d = 0;
  } else {
    d = Math.sqrt(d2);
    nx = dx / d;
    nz = dz / d;
  }
  // positional correction, split evenly
  const pen = 2 * R - d;
  a.x -= nx * pen * 0.5;
  a.z -= nz * pen * 0.5;
  b.x += nx * pen * 0.5;
  b.z += nz * pen * 0.5;
  // relative velocity of b w.r.t. a
  const rvx = b.vx - a.vx;
  const rvz = b.vz - a.vz;
  const vn = rvx * nx + rvz * nz;
  let closing = 0;
  if (vn < 0) {
    closing = -vn;
    // normal impulse per unit mass (equal masses => reduced mass m/2)
    const jn = (-(1 + rest) * vn) / 2;
    // friction impulse along the tangent (Coulomb-limited)
    const tx = -nz;
    const tz = nx;
    const vt = rvx * tx + rvz * tz;
    let jt = -vt / 2;
    const jtMax = CONTACT_FRICTION * jn;
    if (jt > jtMax) jt = jtMax;
    else if (jt < -jtMax) jt = -jtMax;
    const ix = jn * nx + jt * tx;
    const iz = jn * nz + jt * tz;
    a.vx -= ix;
    a.vz -= iz;
    b.vx += ix;
    b.vz += iz;
    // yaw kick from off-centre (side) hits: torque = r x J, contact at R along the normal
    // seen from each kart; tangential impulse spins them. Scaled for a ~1 m kart.
    if (real) {
      // yaw impulse from the lateral offset of the contact point in each kart's body frame:
      // a hit on the right side pushes the nose left (yawRate decreases), clamped per contact
      const Pr = prof.P;
      const J = jn * Pr.mass;
      const la = clamp((nx * -sin(a.heading) + nz * cos(a.heading)) * 0.9, -0.6, 0.6);
      const lb = clamp((-nx * -sin(b.heading) + -nz * cos(b.heading)) * 0.9, -0.6, 0.6);
      const ka = clamp((la * J * Pr.collideYawGain) / Pr.yawInertia, -Pr.collideYawMax, Pr.collideYawMax);
      const kb = clamp((lb * J * Pr.collideYawGain) / Pr.yawInertia, -Pr.collideYawMax, Pr.collideYawMax);
      a.yawRate = clamp(a.yawRate - ka, -6, 6);
      b.yawRate = clamp(b.yawRate - kb, -6, 6);
    } else {
      const kick = (jt * R * P.mass) / P.yawInertia;
      a.yawRate = clamp(a.yawRate - kick * 0.35, -6, 6);
      b.yawRate = clamp(b.yawRate - kick * 0.35, -6, 6);
    }
    // sideways shove also induces body slip, handled naturally by the tyre model
  }
  for (const k of [a, b]) {
    k.speed = k.vx * cos(k.heading) + k.vz * sin(k.heading);
    quantizeKart(k);
    k._ps = k.speed;
  }
  return closing;
}

/**
 * Kart-kart collisions for the whole field (fixed id order). Mutates karts, pushes
 * 'collide' events {a, b, impulse} for closing contacts.
 * @param {import('./race.js').RaceState} state
 */
export function collideKarts(state) {
  const ks = state.karts;
  const n = ks.length < KART_COUNT * 4 ? ks.length : KART_COUNT * 4;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // karts hanging under the reset parachute touch nobody
      if (ks[i].resetTicks > 0 || ks[j].resetTicks > 0) continue;
      // a bounce-skill jump flies over the other karts
      if (ks[i].bounceAir || ks[j].bounceAir) continue;
      // online puppets (externally driven, see sim/puppet.js) only push the local kart
      if (ks[i].puppet || ks[j].puppet) {
        if (ks[i].puppet && ks[j].puppet) continue;
        const imp = ks[i].puppet ? collidePuppet(ks[j], ks[i]) : collidePuppet(ks[i], ks[j]);
        if (imp > 0.3) state.events.push({ type: 'collide', a: ks[i].id, b: ks[j].id, impulse: q(imp) });
        continue;
      }
      const imp = collidePair(ks[i], ks[j], state.profile || ARCADE_PROFILE);
      if (imp > 0.3) state.events.push({ type: 'collide', a: ks[i].id, b: ks[j].id, impulse: q(imp) });
    }
  }
}

/** How much of the overlap a puppet contact resolves per tick (soft: remote positions jitter). */
const PUPPET_PUSH = 0.5;

/**
 * Soft contact between a simulated kart and a puppet (a kart driven by another client).
 * Only `kart` is moved: the puppet acts like a heavy, slightly yielding body, so a lagging
 * remote position never launches anyone. Same circle collider as collidePair.
 * @returns {number} closing speed (m/s), 0 if no contact
 */
export function collidePuppet(kart, puppet) {
  const R = KART_COLLIDE_RADIUS;
  const dx = puppet.x - kart.x;
  const dz = puppet.z - kart.z;
  const d2 = dx * dx + dz * dz;
  if (d2 >= 4 * R * R) return 0;
  const dy = (puppet.y || 0) - (kart.y || 0);
  if (dy > 0.6 || dy < -0.6) return 0;
  let nx;
  let nz;
  let d;
  if (d2 < 1e-12) {
    nx = -sin(kart.heading);
    nz = cos(kart.heading);
    d = 0;
  } else {
    d = Math.sqrt(d2);
    nx = dx / d;
    nz = dz / d;
  }
  const pen = 2 * R - d;
  kart.x -= nx * pen * PUPPET_PUSH;
  kart.z -= nz * pen * PUPPET_PUSH;
  const rvx = (puppet.vx || 0) - kart.vx;
  const rvz = (puppet.vz || 0) - kart.vz;
  const vn = rvx * nx + rvz * nz;
  let closing = 0;
  if (vn < 0) {
    closing = -vn;
    // half the impulse an equal-mass hit would give, applied to the local kart only
    const jn = (-(1 + RESTITUTION) * vn) / 2;
    kart.vx -= jn * nx;
    kart.vz -= jn * nz;
  }
  kart.speed = kart.vx * cos(kart.heading) + kart.vz * sin(kart.heading);
  quantizeKart(kart);
  kart._ps = kart.speed;
  return closing;
}
