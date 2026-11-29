// Physics profiles (REALISM.md section 2). A profile bundles everything the sim needs to
// know about "which physics": kart parameters, surface table, absolute-speed scale for
// items / skills and the bot tune id. The race option `physics: 'arcade' | 'real'` selects
// one (replay header, online room config); a missing / unknown value means arcade, so old
// logs keep their physics.
//
// ARCADE_PROFILE.P === KART_PARAMS (same object) and SURF === SURFACES: the arcade path of
// kart.js is bit-identical to before this file existed. Everything the real profile adds
// lives behind `prof.real`.
//
// Pure data, no imports (kart.js re-exports KART_PARAMS / SURFACES for old importers).

/** Arcade-realistic kart parameters (SI units). A 125cc race kart + driver. */
export const KART_PARAMS = {
  mass: 165, // kg incl. driver
  wheelbase: 1.05, // m
  cgToFront: 0.6, // m  (static load ~43% front / 57% rear)
  cgHeight: 0.3, // m
  trackWidth: 1.2, // m
  yawInertia: 38, // kg m^2
  gravity: 9.81,
  // engine / drivetrain
  peakForce: 1150, // N at the rear contact patch at peak torque
  rpmPerMs: 430, // rpm per m/s of rear wheel speed (fixed ratio, no gearbox)
  limiterRpm: 14200, // rev limiter (~33 m/s)
  clutchRpm: 5200, // centrifugal clutch engagement rpm
  // resistance
  dragCoef: 0.3, // 0.5 * rho * CdA
  rollCoef: 0.018, // rolling resistance coefficient on road
  // tyres
  muFront: 1.9,
  muRear: 1.9,
  peakSlipFront: 0.12, // rad
  peakSlipRear: 0.1, // rad
  slideFalloff: 0.08, // fraction of grip lost far past the peak
  loadSens: 0.12, // grip lost at full lateral load transfer
  // steering
  maxSteerLow: 0.42, // rad at standstill
  steerSpeedRef: 13, // m/s: max angle halves at this speed
  steerRateIn: 4.2, // 1/s full-lock per second (towards lock)
  steerRateOut: 7.0, // 1/s (back to centre)
  counterSteer: 0.25, // counter-steer assist gain (fraction of body slip)
  counterSteerMax: 0.3, // rad
  stabSoft: 0.3, // rad body slip before the arcade yaw stabiliser engages
  stabGain: 1500, // N m per rad of slip beyond stabSoft
  tractionShare: 0.75, // max fraction of rear grip usable for drive
  lowSpeedBlend: 5, // m/s below which yaw blends towards the kinematic rate
  yawDamp: 150, // N m per rad/s (tyre scrub / chassis damping)
  autoLift: 0.8, // driver aid: throttle lift at full lock and high speed
  steerBrake: 0.6, // driver aid: rear brake at full lock and high speed (0..1 of brakeForce)
  brakeForce: 2600, // N max rear brake force
  frontBrake: 800, // N extra front brake of the brake pedal / analog brake (not the steer aid)
  engineBrake: 420, // N engine braking with the throttle closed above 2 m/s
  reverseForce: 0.45, // x peakForce while reversing
  reverseTop: 7, // m/s reverse top speed
  manualAidScale: 0.5, // autoLift / steerBrake factor for pedal drivers
  driftMinSpeed: 12, // m/s to start a drift
  driftEndSpeed: 8, // m/s below which a drift ends
  driftGrip: 0.8, // rear grip factor while drifting
  driftYaw: 0.55, // rad/s yaw assist towards the drift side
  driftYawGain: 800, // N m per rad/s of driftYaw
  driftStabSoft: 0.45, // rad body slip allowed while drifting (stabSoft otherwise)
  launchBoost: 0.45, // extra drive at standstill, fading to 0 at launchSpeed (0-20 m/s in ~3 s)
  launchSpeed: 14, // m/s
  gasBrake: 1500, // N: the gas pedal brakes a backward roll before it drives forward
  autoLiftFrom: 12, // m/s where auto-lift starts (full effect 12 m/s later)
  // effects
  boostForce: 1500, // N extra thrust while boostTicks > 0 ("to the moon")
  boostLimiterRpm: 18500, // rev limiter while boosting (~43 m/s)
  boostTopSpeed: 42, // m/s where the rocket thrust fades to zero
  superForce: 2100, // N thrust of a skill super-boost (BURST / GRAPPLE release; superTicks > 0)
  superTopSpeed: 46, // m/s top of a skill super-boost
  superLimiterRpm: 20200, // rev limiter during a skill super-boost (~47 m/s)
  superGrip: 1.4, // tyre grip factor during a skill super-boost ("turbo tyres": it can corner on it)
  slowPower: 0.65, // drive force factor while slowTicks > 0
  slowDrag: 20, // N per m/s extra drag while slowTicks > 0
  spinTurns: 1, // full turns during a spin-out
  spinDecel: 7.5, // m/s^2 sliding deceleration while spinning
};

/**
 * Surface tables: grip factor, extra rolling-resistance coefficient, extra drag N per m/s
 * (visc) and N per (m/s)^2 (quad: grass/dirt being ploughed, caps speed at ~60%).
 */
export const SURFACES = {
  road: { grip: 1.0, roll: 0, visc: 0, quad: 0 },
  kerb: { grip: 0.86, roll: 0.03, visc: 2.5, quad: 0 },
  grass: { grip: 0.55, roll: 0.06, visc: 0, quad: 1.2 },
  wall: { grip: 0.55, roll: 0.06, visc: 0, quad: 1.2 },
};

/** Surfaces of the real profile (REALISM.md 2.4.9). gravel / wet need opt-in track data. */
export const REAL_SURFACES = {
  road: { grip: 1.0, roll: 0, visc: 0, quad: 0 },
  kerb: { grip: 0.82, roll: 0.03, visc: 2.5, quad: 0 },
  grass: { grip: 0.4, roll: 0.06, visc: 0, quad: 1.2 },
  gravel: { grip: 0.3, roll: 0.09, visc: 2, quad: 2.0 },
  wet: { grip: 0.65, roll: 0, visc: 0, quad: 0 },
  wall: { grip: 0.55, roll: 0.06, visc: 0, quad: 1.2 },
};

/**
 * Overrides of the real profile on top of KART_PARAMS. Values follow REALISM.md 2.3; the
 * ones marked (tuned) were adjusted (<= 15 %) against the tuning table 2.8, see
 * tests/real-physics.test.js for the measured numbers.
 */
export const REAL_OVERRIDES = {
  mass: 170,
  cgHeightLong: 0.15, // (tuned) pitch-axis transfer height: a real kart cg is 0.12-0.2 m; 0.3 made the kart spin under braking
  stabGain: 0,
  counterSteer: 0.05,
  counterSteerMax: 0.1,
  autoLift: 0,
  steerBrake: 0,
  manualAidScale: 0,
  yawDamp: 110,
  lowSpeedBlend: 4,
  muFront: 1.55,
  muRear: 1.55,
  cLoad: 0.15, // mu(Fz) = mu0 * (1 - cLoad * (Fz / Fz0 - 1)), floor 0.6 mu0
  peakSlipFront: 0.13,
  peakSlipRear: 0.11,
  peakSlipLoad: 0.02, // alphaPeak = base + peakSlipLoad * (Fz0 / Fz - 1), clamped 0.8x .. 1.3x
  slideFalloff: 0.12,
  loadSens: 0,
  sigmaF: 0.25, // tyre relaxation length (m)
  sigmaR: 0.3,
  rollShareFront: 0.4, // (tuned)
  rollShareRear: 0.6, // (tuned)
  kDiff: 0.15,
  brakeForce: 400, // (tuned) rear pedal share
  frontBrake: 1250, // (tuned) front-biased: total about 1.1 g
  brakeRise: 5, // brake demand ramp (1/s): the button is digital
  brakeFall: 12,
  lockMuScale: 0.7, // (tuned, -12 %)
  engineBrake: 260,
  limiterRpm: 12600,
  idleRpm: 2200,
  jEng: 0.04,
  revGain: 35, // rpm per second per N of unbalanced engine force
  clutchLo: 3000, // (tuned, -14 %)
  clutchHi: 4400, // (tuned, -15 %)
  clutchMaxK: 1.25, // clutch slip capacity in x peakForce
  launchBoost: 0.45, // (tuned) the slipping clutch holds back about 170 N, 0-60 in 3 s needs the arcade boost
  dragCoef: 0.33,
  rollCoef: 0.015,
  driftYaw: 0.35,
  driftGrip: 0.85,
  boostTopSpeed: 36,
  boostLimiterRpm: 15500,
  superGrip: 1.2, // (tuned) turbo tyres: arcade 1.4 would let the grip fade end in a spin without the arcade yaw stabiliser
  superTopSpeed: 40,
  superLimiterRpm: 17200,
  reverseTop: 8,
  draftDrag: 0.18, // aero drag removed at full slipstream
  draftLimiter: 0.035, // (tuned) // limiter rpm gained at full slipstream
  collideRestitution: 0.25,
  collideYawGain: 0.12, // kart-kart yaw kick: lever * J * gain / yawInertia (rad/s, clamped)
  collideYawMax: 1.2,
  wallRestitution: 0.2,
  wallYawKick: 0.08,
  wallYawMax: 0.8,
};

/** Kart parameters of the real profile (frozen). */
export const REAL_PARAMS = Object.freeze({ ...KART_PARAMS, ...REAL_OVERRIDES });

/**
 * @typedef {Object} Profile
 * @property {'arcade'|'real'} id
 * @property {boolean} real
 * @property {typeof KART_PARAMS} P
 * @property {typeof SURFACES} SURF
 * @property {number} speedScale   absolute speeds of items / skills are multiplied by this
 * @property {number} rocketSpeed  m/s
 * @property {number} reverseDelay ticks of brake at standstill before reversing
 * @property {string} ai           bot tune id (ai.js)
 * @property {number} version      bump when the real physics changes (hash / replay bookkeeping)
 */

/** @type {Profile} */
export const ARCADE_PROFILE = Object.freeze({
  id: 'arcade',
  real: false,
  P: KART_PARAMS,
  SURF: SURFACES,
  speedScale: 1,
  rocketSpeed: 45,
  reverseDelay: 12,
  ai: 'arcade',
  version: 1,
});

/** @type {Profile} */
export const REAL_PROFILE = Object.freeze({
  id: 'real',
  real: true,
  P: REAL_PARAMS,
  SURF: REAL_SURFACES,
  speedScale: 0.89,
  rocketSpeed: 40,
  reverseDelay: 8,
  ai: 'real',
  version: 1,
});

export const PHYSICS_IDS = Object.freeze(['arcade', 'real']);

/** Normalise a race option / header value: anything but 'real' is arcade (old logs). */
export function normalizePhysics(id) {
  return id === 'real' ? 'real' : 'arcade';
}

/** @param {string} [id] 'arcade' | 'real' (missing / unknown = arcade) @returns {Profile} */
export function getProfile(id) {
  return id === 'real' || id === REAL_PROFILE ? REAL_PROFILE : ARCADE_PROFILE;
}
