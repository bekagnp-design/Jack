// Deterministic math helpers for the simulation (src/sim/**).
//
// RULES for sim code:
//  - Only IEEE-754 basic ops (+ - * /), Math.sqrt, Math.abs, Math.floor, Math.round,
//    Math.min, Math.max, Math.imul, Math.sign are allowed directly. They are exactly
//    specified and give bit-identical results in every JS engine.
//  - Math.sin/cos/tan/atan/atan2/exp/log/pow/hypot/cbrt are NOT exactly specified and
//    may differ in the last bit between V8 / JSC / SpiderMonkey. Use sin/cos/atan2/ipow
//    from this file instead.
//  - Call q() on persisted physics state after each tick (see quantizeKart in kart.js)
//    so tiny accumulated differences can never grow.
//
// The sin LUT is built with a Taylor series using only + - * /, so the table itself is
// bit-identical everywhere.

export const PI = 3.141592653589793;
export const TAU = 6.283185307179586;
export const HALF_PI = 1.5707963267948966;
export const DEG = PI / 180;

/** Round to 1e-6 (fixed precision). Deterministic: multiply + Math.round + divide. */
export function q(x) {
  // Math.round(-0.4) is -0; normalise -0 to 0 so JSON / comparisons are stable.
  const r = Math.round(x * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

/** Round to an arbitrary step (e.g. q2(x, 1e-3)). */
export function qStep(x, step) {
  const r = Math.round(x / step) * step;
  return r === 0 ? 0 : r;
}

export function clamp(x, lo, hi) {
  return x < lo ? lo : x > hi ? hi : x;
}

export function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function invLerp(a, b, x) {
  return b === a ? 0 : (x - a) / (b - a);
}

export function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

export function sign(x) {
  return x > 0 ? 1 : x < 0 ? -1 : 0;
}

/** Move x towards target by at most maxDelta. */
export function approach(x, target, maxDelta) {
  if (x < target) return x + maxDelta < target ? x + maxDelta : target;
  return x - maxDelta > target ? x - maxDelta : target;
}

/** Wrap angle to [-PI, PI). Deterministic (floor based). */
export function wrapAngle(a) {
  if (a >= -PI && a < PI) return a;
  return a - TAU * Math.floor((a + PI) / TAU);
}

/** Shortest signed difference b - a, wrapped to [-PI, PI). */
export function angleDiff(a, b) {
  return wrapAngle(b - a);
}

/** Interpolate angles along the shortest arc (render helper too). */
export function lerpAngle(a, b, t) {
  return a + wrapAngle(b - a) * t;
}

/** Integer power using repeated multiplication (n >= 0 integer). */
export function ipow(x, n) {
  let r = 1;
  let b = x;
  let e = n | 0;
  while (e > 0) {
    if (e & 1) r *= b;
    b *= b;
    e >>= 1;
  }
  return r;
}

/**
 * Per-tick exponential damping factor approximation without Math.exp:
 * returns (1 - rate*dt) clamped to [0,1]. Use for drag-like decay at fixed dt.
 */
export function dampFactor(rate, dt) {
  return clamp01(1 - rate * dt);
}

export const sqrt = Math.sqrt; // IEEE-754 correctly rounded => deterministic.

// ---------------------------------------------------------------------------
// sin / cos lookup table (4096 entries per full turn, linear interpolation)
// ---------------------------------------------------------------------------

export const LUT_SIZE = 4096;
const LUT_MASK = LUT_SIZE - 1;
const LUT_SCALE = LUT_SIZE / TAU;
const SIN_LUT = new Float64Array(LUT_SIZE + 1);

/** Taylor sine for |x| <= PI/4 using only + - * / (deterministic). */
function taylorSin(x) {
  const x2 = x * x;
  // terms up to x^17: error < 1e-17 on [-PI/4, PI/4]
  let term = x;
  let sum = x;
  for (let k = 1; k <= 8; k++) {
    term = (-term * x2) / ((2 * k) * (2 * k + 1));
    sum += term;
  }
  return sum;
}

function taylorCos(x) {
  const x2 = x * x;
  let term = 1;
  let sum = 1;
  for (let k = 1; k <= 8; k++) {
    term = (-term * x2) / ((2 * k - 1) * (2 * k));
    sum += term;
  }
  return sum;
}

/** Exact-ish sine for table construction, any x in [0, TAU]. */
function baseSin(x) {
  // reduce to octant using only basic ops
  const quarter = HALF_PI;
  let k = Math.floor(x / quarter + 0.5); // nearest multiple of PI/2
  const r = x - k * quarter; // |r| <= PI/4
  k = ((k % 4) + 4) % 4;
  if (k === 0) return taylorSin(r);
  if (k === 1) return taylorCos(r);
  if (k === 2) return -taylorSin(r);
  return -taylorCos(r);
}

for (let i = 0; i <= LUT_SIZE; i++) {
  SIN_LUT[i] = baseSin((i * TAU) / LUT_SIZE);
}

/** Deterministic sine (LUT + linear interpolation, max error ~3e-7). */
export function sin(a) {
  let f = a * LUT_SCALE;
  const fl = Math.floor(f);
  const t = f - fl;
  const i = fl & LUT_MASK; // works for negatives (two's complement)
  return SIN_LUT[i] + (SIN_LUT[i + 1] - SIN_LUT[i]) * t;
}

/** Deterministic cosine. */
export function cos(a) {
  return sin(a + HALF_PI);
}

// ---------------------------------------------------------------------------
// atan / atan2 (argument halving + series, only + - * / sqrt => deterministic)
// ---------------------------------------------------------------------------

/** atan for x in [0, 1]. Error < 1e-12. */
function atan01(x) {
  // two halvings: atan(x) = 2*atan(x / (1 + sqrt(1 + x^2)))
  let y = x / (1 + Math.sqrt(1 + x * x));
  y = y / (1 + Math.sqrt(1 + y * y)); // now y <= tan(PI/16) ~ 0.199
  const y2 = y * y;
  let term = y;
  let sum = y;
  for (let k = 1; k <= 9; k++) {
    term *= -y2;
    sum += term / (2 * k + 1);
  }
  return 4 * sum;
}

/** Deterministic atan. */
export function atan(x) {
  if (x < 0) return -atan(-x);
  if (x <= 1) return atan01(x);
  return HALF_PI - atan01(1 / x);
}

/** Deterministic atan2(y, x), range (-PI, PI]. */
export function atan2(y, x) {
  if (x === 0 && y === 0) return 0;
  const ax = Math.abs(x);
  const ay = Math.abs(y);
  let a = ay <= ax ? atan01(ay / ax) : HALF_PI - atan01(ax / ay);
  if (x < 0) a = PI - a;
  if (y < 0) a = -a;
  return a;
}

// ---------------------------------------------------------------------------
// Heading convention (shared by sim + render, see ARCHITECTURE.md):
//   forward = (cos h, sin h) in the (x, z) plane
//   right   = (-sin h, cos h)
//   increasing heading = turning RIGHT (clockwise seen from above, y up).
//   three.js: object.rotation.y = -heading for a model whose nose points to +x.
// ---------------------------------------------------------------------------

/** Heading of a direction vector (dx, dz). */
export function headingOf(dx, dz) {
  return atan2(dz, dx);
}

// ---------------------------------------------------------------------------
// vec2 helpers in the (x, z) plane. Plain numbers or {x, z} objects.
// ---------------------------------------------------------------------------

export function v2(x = 0, z = 0) {
  return { x, z };
}
export function v2add(a, b, out = { x: 0, z: 0 }) {
  out.x = a.x + b.x;
  out.z = a.z + b.z;
  return out;
}
export function v2sub(a, b, out = { x: 0, z: 0 }) {
  out.x = a.x - b.x;
  out.z = a.z - b.z;
  return out;
}
export function v2scale(a, s, out = { x: 0, z: 0 }) {
  out.x = a.x * s;
  out.z = a.z * s;
  return out;
}
export function v2dot(a, b) {
  return a.x * b.x + a.z * b.z;
}
/** 2D cross (a.x*b.z - a.z*b.x). Positive when b is to the RIGHT of a (heading convention). */
export function v2cross(a, b) {
  return a.x * b.z - a.z * b.x;
}
export function v2len(a) {
  return Math.sqrt(a.x * a.x + a.z * a.z);
}
export function v2lenSq(a) {
  return a.x * a.x + a.z * a.z;
}
export function v2dist(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dz * dz);
}
export function v2distSq(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}
export function v2norm(a, out = { x: 0, z: 0 }) {
  const l = Math.sqrt(a.x * a.x + a.z * a.z);
  if (l > 0) {
    out.x = a.x / l;
    out.z = a.z / l;
  } else {
    out.x = 0;
    out.z = 0;
  }
  return out;
}
/** Rotate vector by angle (deterministic trig). */
export function v2rotate(a, ang, out = { x: 0, z: 0 }) {
  const c = cos(ang);
  const s = sin(ang);
  const x = a.x * c - a.z * s;
  const z = a.x * s + a.z * c;
  out.x = x;
  out.z = z;
  return out;
}
/** Unit forward vector for heading h. */
export function forward(h, out = { x: 0, z: 0 }) {
  out.x = cos(h);
  out.z = sin(h);
  return out;
}
/** Unit right vector for heading h. */
export function right(h, out = { x: 0, z: 0 }) {
  out.x = -sin(h);
  out.z = cos(h);
  return out;
}

/** Scalar helpers (avoid allocations in hot loops). */
export function len2(x, z) {
  return Math.sqrt(x * x + z * z);
}
export function dist2(x1, z1, x2, z2) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  return Math.sqrt(dx * dx + dz * dz);
}
export function distSq2(x1, z1, x2, z2) {
  const dx = x2 - x1;
  const dz = z2 - z1;
  return dx * dx + dz * dz;
}
