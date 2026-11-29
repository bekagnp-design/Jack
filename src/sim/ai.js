// Bot driver. Deterministic: depends only on (state, kart). No state is mutated and no
// RNG stream is consumed: per-tick "dice" are a hash of (seed, tick, kart id, salt), so the
// bots never shift the item-roll RNG sequence.
//
// Driving model:
//   - racing line: per track (cached, pure function of the track) a lateral offset that
//     moves to the inside of corners and to the outside before them, derived from smoothed
//     curvature; each bot adds its own lane preference, faded out where the line matters.
//   - steering: pure pursuit at a speed-dependent look-ahead point on the line, with a
//     small yaw-rate damping term so it stays stable with realistic (sliding) physics.
//   - speed: corner speed from curvature v = sqrt(aLat / |k|), braking envelope scanned
//     ahead (v_target(d) = sqrt(v_c^2 + 2 * decel * d)); lift/brake when above it.
//   - avoidance: karts ahead on a collision course and oil / bombs on the track shift the
//     lateral target.
//   - pedals: analog throttle + brake (rear + front brake, see kart.js): lift when the
//     corner speed profile says so, brake when more than 2 m/s over it (before tight
//     corners), steer mirrored while rolling backwards.
//   - items: rocket when a target is ahead within 60 m, oil/bomb when someone is close
//     behind, shield when a rocket is incoming, turbo on straights, ball forward at a kart
//     6-40 m ahead on a straight or backward (lookBack) at a kart 3-25 m behind.
//   - hero skill (ROUND3.md 4.5): used when charged and the archetype has a target, after a
//     reaction delay of 12-40 ticks scaled by 1 - botSkill (dice, no RNG).
//   - reset: presses the reset button after 150 stuck ticks (auto-reset fires at 240).
//   - skill: botSkill (0..1) scales cornering grip, braking, line precision and reactions.
//   - rubber-banding: mild (bots ahead of the player give up <= 9 %, bots behind gain <= 5 %) based on distance to the player.

import { angleDiff, atan2, clamp, cos, sin } from './math.js';
import { hashSeed } from './rng.js';
import { sampleAt, wrapS } from './track.js';
import { untouchable } from './items.js';
import {
  GRAPPLE_MAX_GAP, GRAPPLE_MIN_GAP, SKILLS, SKILL_FULL, SMASH_PUSH_RADIUS, SMASH_SPIN_RADIUS, grappleTarget, magnetTarget,
} from './skills.js';
import { BOT_RESET_STUCK_TICKS } from './reset.js';

/** Driving tuning (read-only at runtime; tests/tools may inspect it). */
export const AI_TUNE = {
  aLat: 10, // m/s^2 cornering a skill-0 bot trusts the tyres with (audit: 14.5 -> 10 after the racing-line fix made bots faster)
  aLatSkill: 3, // + per unit of skill (was 2: wider pace spread across the field)
  decel: 1.25, // scale on the modelled lift-off deceleration (drag + rolling + scrub)
  decelSkill: 0.3,
  lead: 0.25, // s of reaction: target = min profile over the next lead*speed metres
  steerP: 3,
  steerD: 0.25,
  velSteer: 0, // 1 = steer the velocity vector instead of the nose (worse with kart.js)
  throttleRate: 0.05, // max pedal change per tick
  slideThrottle: 0.3, // keep some drive while sliding (stabilises the rear)
  superGrip: 1.35, // aLat factor while a skill super-boost grips harder (kart.js superGrip 1.4)
  superDecel: 4, // m/s^2 the bot plans to shed before its super-boost grip ends
  boostBrakeMax: 0.6, // brake cap while a boost pushes (thrust + full rear brake spins the kart)
  rubber: 0.05, // max fraction of target speed a bot BEHIND the player gains (rubber band)
  rubberAhead: 0.09, // max fraction of target speed a bot AHEAD of the player gives up
  rubberRange: 200, // m of race distance for the full rubber-band effect
};

/**
 * Bot tune of the real physics profile (REALISM.md 2.5). Same fields as AI_TUNE plus
 * `brakePlan` (m/s^2 the braking envelope assumes, about 0.8 g of the 1.1 g the kart can do)
 * and `trailLat` (lateral g above which the brake pedal fades out, no trail braking).
 */
export const AI_TUNE_REAL = {
  aLat: 8.2, // m/s^2: a skill-0 bot trusts 0.84 g (peak is about 1.3 g with load transfer)
  aLatSkill: 2.6, // + per unit of skill: skill 1 = 1.1 g
  decel: 1.25,
  decelSkill: 0.3,
  brakePlan: 5, // m/s^2 planned braking (skill scales it in botInput)
  brakePlanSkill: 1.5,
  lead: 0.8, // s of look-ahead for the speed profile (the kart needs the corner speed BEFORE the corner: no trail braking)
  steerP: 2.6,
  steerD: 0.3,
  velSteer: 0,
  throttleRate: 0.06,
  slideThrottle: 0.2,
  superGrip: 1.35,
  superDecel: 4,
  boostBrakeMax: 0.5,
  rubber: 0.05,
  rubberAhead: 0.09,
  rubberRange: 200,
  brakeOver: 0.2, // m/s over the profile before the pedal is touched
  brakeGain: 0.8,
  trailLat: 0.6, // brake fades out between trailLat and trailLat + trailWidth g of lateral accel
  trailWidth: 0.5,
  tractLat: 0.8, // throttle is capped from this lateral g upwards (rear friction circle)
  tractWidth: 0.5,
  tractMax: 0.8,
  wetGrip: 0.65, // matches the wet surface table
  lookK: 0.42,
  lookBase: 5,
};

/** @type {WeakMap<object, {line: Float64Array, ck: Float64Array}>} */
const CACHE = new WeakMap();

/**
 * Per-track AI data (pure function of the track, cached).
 *  ck[i]   |curvature| smoothed over +-5 m (for corner speeds)
 *  line[i] racing-line lateral offset in metres (>0 right)
 */
export function trackAI(track) {
  let c = CACHE.get(track);
  if (c) return c;
  const n = track.n;
  const sp = track.spacing || 1;
  const box = (src, half) => {
    const out = new Float64Array(n);
    const h = Math.max(1, Math.round(half / sp));
    let acc = 0;
    for (let o = -h; o <= h; o++) acc += src[(o + n) % n];
    const inv = 1 / (2 * h + 1);
    for (let i = 0; i < n; i++) {
      out[i] = acc * inv;
      acc += src[(i + h + 1) % n] - src[(i - h + n) % n];
    }
    return out;
  };
  const cs = box(track.curv, 5);
  const ck = new Float64Array(n);
  for (let i = 0; i < n; i++) ck[i] = Math.abs(cs[i]);
  const cw = box(box(track.curv, 9), 9);
  const raw = new Float64Array(n);
  const ahead = Math.round(18 / sp);
  for (let i = 0; i < n; i++) {
    const here = clamp(cw[i] * 34, -1, 1);
    const next = clamp(cw[(i + ahead) % n] * 34, -1, 1);
    const a = Math.abs(here);
    // track.curv > 0 bends towards +lateral (the inside of the bend is on the curvature's
    // side): inside at the apex (+sign), outside on the approach (-sign of the coming bend).
    // (Audit fix: the signs were inverted, which put bots on the OUTSIDE at the apex of
    // tight corners and into the outer wall.)
    const u = here * a - next * 0.7 * (1 - a);
    const W = Math.max(0, track.pw[i] - 1.3);
    raw[i] = clamp(u, -1, 1) * W;
  }
  const line = box(box(box(raw, 6), 6), 6);
  // real physics: per-sample grip estimate from the track's wet patches (same data as
  // kart.js surfaceReal, so the AI "knows" where the road is wet)
  const grip = new Float64Array(n).fill(1);
  const wp = track.def && track.def.wetPatches;
  if (wp) {
    for (let i = 0; i < n; i++) {
      const s = i * sp;
      for (let j = 0; j < wp.length; j++) if (s >= wp[j].s0 - 6 && s < wp[j].s1) grip[i] = AI_TUNE_REAL.wetGrip;
    }
  }
  // real physics: the path curvature of the racing line (the line cuts to the inside of a bend,
  // so the radius the kart really drives is smaller than the centerline's)
  const ckl = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const kc = cs[i];
    let den = 1 - kc * line[i];
    if (den < 0.4) den = 0.4;
    ckl[i] = Math.abs(kc) / den;
  }
  c = { line, ck, ckl, grip, profiles: new Map() };
  CACHE.set(track, c);
  return c;
}

function idx(track, s) {
  const n = track.n;
  const i = Math.floor(wrapS(track, s) / (track.spacing || 1));
  return i >= n ? n - 1 : i;
}

/** Deterministic dice in [0, 1) for (state, kart, salt); consumes no RNG. */
function dice(state, kart, salt) {
  let h = hashSeed(state.seed) ^ Math.imul(state.tick + 1, 0x9e3779b1) ^ Math.imul(kart.id + 1, 0x85ebca6b);
  h ^= Math.imul(salt + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Speed profile (m/s per sample) for a cornering limit aLat and a lift-off deceleration
 * model a(v) = decelScale * (DRAG * v^2 + ROLL) (no brakes: aero drag + rolling + scrub).
 * Backward pass around the closed loop (twice, for the wrap). Cached per track + params.
 */
const DRAG_PER_MASS = 0.3 / 165;
const ROLL_DECEL = 0.018 * 9.81;
const REAL_DRAG_PER_MASS = 0.33 / 170;
const REAL_ROLL_DECEL = 0.015 * 9.81;
/**
 * @param {number} aLat    cornering limit (m/s^2)
 * @param {number} decelScale  scale on the modelled lift-off deceleration
 * @param {number} [brake=0]  real physics: extra braking deceleration (m/s^2) the pedal adds
 *                            (0 = arcade model, bit-identical to before)
 */
export function speedProfile(track, aLat, decelScale, brake = 0) {
  const ai = trackAI(track);
  const key = Math.round(aLat * 100) + ':' + Math.round(decelScale * 100) + (brake > 0 ? ':b' + Math.round(brake * 100) : '');
  let prof = ai.profiles.get(key);
  if (prof) return prof;
  const n = track.n;
  const ds = track.spacing || 1;
  const vc2 = new Float64Array(n);
  const real = brake > 0;
  const dragM = real ? REAL_DRAG_PER_MASS : DRAG_PER_MASS;
  const rollD = real ? REAL_ROLL_DECEL : ROLL_DECEL;
  for (let i = 0; i < n; i++) vc2[i] = ai.ck[i] > 1e-4 ? (real ? aLat * ai.grip[i] : aLat) / (real ? ai.ckl[i] : ai.ck[i]) : 1e6;
  const v2 = Float64Array.from(vc2);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 2 * n - 1; j >= 0; j--) {
      const i = j % n;
      const nx = v2[(i + 1) % n];
      const allowed = nx + 2 * ds * (decelScale * (dragM * nx + rollD) + brake);
      const lim = allowed < vc2[i] ? allowed : vc2[i];
      v2[i] = lim;
    }
  }
  prof = new Float64Array(n);
  for (let i = 0; i < n; i++) prof[i] = v2[i] >= 1e6 ? 1e3 : Math.sqrt(v2[i]);
  ai.profiles.set(key, prof);
  return prof;
}

/** Corner-limited target speed at lap distance s (min over [s, s + lead]). */
export function targetSpeed(track, s, aLat, decelScale, lead = 0, brake = 0) {
  const prof = speedProfile(track, aLat, decelScale, brake);
  let best = prof[idx(track, s)];
  for (let d = 2; d <= lead; d += 2) {
    const v = prof[idx(track, s + d)];
    if (v < best) best = v;
  }
  return best;
}

/**
 * Compute a bot's input for this tick. Also used as the player's autopilot after the
 * finish line. Pure w.r.t. state.
 * @param {import('./race.js').RaceState} state
 * @param {import('./kart.js').Kart} kart
 * @returns {import('./race.js').Input}
 */
export function botInput(state, kart) {
  const track = state.track;
  const ai = trackAI(track);
  const skill = kart.isPlayer ? 0.8 : clamp(kart.botSkill, 0, 1);
  const speed = kart.speed;
  const absV = Math.abs(speed);
  const L = track.length;
  const real = !!(state.profile && state.profile.real);
  const T = real ? AI_TUNE_REAL : AI_TUNE;
  const bk = real ? T.brakePlan + T.brakePlanSkill * skill : 0; // planned braking (m/s^2), real only

  // ---- lateral target: racing line + personal lane + avoidance -------------------
  // (real: T.lookBase / T.lookK)
  const look = real ? T.lookBase + absV * T.lookK : 5 + absV * 0.42;
  const sLook = kart.s + look;
  const iLook = idx(track, sLook);
  const c = sampleAt(track, sLook);
  const W = Math.max(0.5, c.w - 1.1);
  const lineOff = ai.line[iLook];
  const pref = (((kart.id * 5) % 7) / 6 - 0.5) * 0.55 * W; // -0.27W .. +0.27W
  let lat = lineOff + pref * (1 - Math.min(1, Math.abs(lineOff) / W));
  // line precision: lower skill drifts a little (slow deterministic wobble)
  lat += (1 - skill) * 1.2 * sin(state.tick * 0.021 + kart.id * 1.7);

  // no item: drift towards an active item box coming up (only gently, never off the line much)
  if (kart.item == null && !kart.finished) {
    let bestW = 0;
    let bestLat = 0;
    for (const b of state.boxes) {
      if (b.activeAtTick > state.tick + 20) continue;
      const tb = track.boxes[b.id];
      if (!tb) continue;
      let ds = track.dist[tb.i] - kart.s;
      if (ds < -L / 2) ds += L;
      else if (ds > L / 2) ds -= L;
      if (ds < 3 || ds > 35) continue;
      const bl = (b.x - track.px[tb.i]) * track.nx[tb.i] + (b.z - track.pz[tb.i]) * track.nz[tb.i];
      const w = (0.2 + 0.4 * skill) * (1 - Math.abs(bl - lat) / 4);
      if (w > bestW) {
        bestW = w;
        bestLat = bl;
      }
    }
    if (bestW > 0) lat += (bestLat - lat) * Math.min(1, bestW);
  }

  const fx = cos(kart.heading);
  const fz = sin(kart.heading);
  let avoid = 0;
  let blocked = 0;
  for (const o of state.karts) {
    if (o.id === kart.id) continue;
    let ds = o.s - kart.s;
    if (ds > L / 2) ds -= L;
    else if (ds < -L / 2) ds += L;
    if (ds <= 0.5 || ds > 16) continue;
    const closing = speed - o.speed;
    if (closing < -1 && ds > 4) continue; // pulling away from us
    const dl = o.lateral - lat;
    const gap = 2.3;
    if (Math.abs(dl) >= gap) continue;
    const w = 1 - ds / 16;
    // pass on the side with more room
    const roomLeft = o.lateral + c.w;
    const roomRight = c.w - o.lateral;
    const side = roomRight > roomLeft ? 1 : -1;
    const want = o.lateral + side * gap;
    avoid += (want - lat) * w;
    if (ds < 5 && Math.abs(o.lateral - kart.lateral) < 1.6) blocked = Math.max(blocked, 1 - ds / 5);
  }
  for (const it of state.items) {
    if (it.type === 'rocket' || it.armTicks > 20) continue;
    // items: along-track distance from world position (relative to our heading)
    const dx = it.x - kart.x;
    const dz = it.z - kart.z;
    const along = dx * fx + dz * fz;
    if (along < 1 || along > 26) continue;
    const side = -dx * fz + dz * fx; // >0 = right of our heading
    const futureSide = side - (lat - kart.lateral) * 0.5;
    const r = it.type === 'bomb' ? 5 : 2.6;
    if (Math.abs(futureSide) > r) continue;
    const w = (1 - along / 26) * (0.5 + 0.5 * skill);
    avoid += (futureSide >= 0 ? -1 : 1) * (r - Math.abs(futureSide)) * w;
  }
  lat = clamp(lat + clamp(avoid, -4, 4), -c.w + 0.9, c.w - 0.9);

  const tx = c.x + c.nx * lat;
  const tz = c.z + c.nz * lat;
  const want = atan2(tz - kart.z, tx - kart.x);
  // steer the velocity vector, not the nose: a sliding kart aims where it is going
  const vh = absV > 3 && T.velSteer ? atan2(kart.vz, kart.vx) : kart.heading;
  const err = angleDiff(speed < 0 ? kart.heading : vh, want);
  const dist = Math.sqrt((tx - kart.x) * (tx - kart.x) + (tz - kart.z) * (tz - kart.z)) || 1;
  const desiredYaw = (2 * sin(err) * absV) / dist; // pure pursuit
  let steer = err * T.steerP + (desiredYaw - kart.yawRate) * T.steerD;
  if (Math.abs(err) > 1.2) steer = err > 0 ? 1 : -1;
  steer = clamp(steer, -1, 1);
  // rolling backwards (after a hit / against a wall): the wheel works mirrored
  if (speed < -0.5) steer = -steer;

  // ---- speed control ------------------------------------------------------------
  const aLat = T.aLat + T.aLatSkill * skill;
  const decel = T.decel + T.decelSkill * skill;
  // (real: a boost adds speed the corner will not forgive: look further ahead while it pushes)
  const leadT = real && kart.boostTicks > 0 ? T.lead + 0.6 : T.lead;
  let vt = targetSpeed(track, kart.s, aLat, decel, absV * leadT, bk);
  // skill super-boost (BURST / GRAPPLE release) grips harder: the bot trusts it in corners
  // it reaches while still boosted, but must be back on the normal profile where it ends
  const superLeft = kart.boostTicks > 0 ? Math.min(kart.superTicks || 0, kart.boostTicks) : 0;
  if (superLeft > 0) {
    const vs = targetSpeed(track, kart.s, aLat * T.superGrip, decel, absV * T.lead, bk);
    const after = targetSpeed(track, kart.s + (absV * superLeft) / 60, aLat, decel, absV * T.lead, bk);
    // where the super grip ends the kart must be at the normal profile; until then it can
    // still brake (the pedal cuts the rocket): allow that much more now
    const covered = (absV * superLeft) / 60;
    const endAllowed = Math.sqrt(after * after + 2 * T.superDecel * covered);
    vt = Math.min(vs, Math.max(vt, endAllowed));
  }
  // sliding or far off the line: back off a bit
  const slip = Math.abs(kart.slip || 0);
  // (real: not at crawling speed, where this back-off would hold a sideways kart at 1 m/s forever)
  if (slip > 0.12 && (!real || absV > 6)) vt = Math.min(vt, absV * (1 - Math.min(0.15, (slip - 0.12) * 0.6)));
  // rubber band (mild, deterministic): relative to the player while the player races
  const player = state.karts[state.playerId ?? 0];
  if (!kart.isPlayer && player && !player.finished && !kart.finished) {
    const d = kart.progress - player.progress;
    const rb = clamp(d / T.rubberRange, -1, 1);
    vt *= 1 - rb * (rb > 0 ? T.rubberAhead : T.rubber);
  }
  if (blocked > 0) vt = Math.min(vt, Math.max(4, absV - 2 * blocked));
  let throttle;
  let brake = 0;
  if (absV < vt - 0.6) throttle = 1;
  else {
    const over = absV - vt + 0.6;
    throttle = clamp(1 - over * 0.35, 0, 1);
    if (real) {
      if (over > T.brakeOver) {
        brake = clamp((over - T.brakeOver) * T.brakeGain, 0, 1);
        // no trail braking: the pedal fades out as the corner takes the grip (lock-up)
        const lg = absV > 6 ? Math.abs(kart.latG) : 0; // (latG is noise at a crawl)
        brake *= clamp(1 - (lg - T.trailLat) / T.trailWidth, 0, 1);
      }
    } else if (over > 2) brake = clamp((over - 2) * 0.25, 0, 1);
  }
  // the rear brake unsettles the kart: gentler while boosting (thrust + brake = spin) and
  // almost none once it already slides
  if (kart.boostTicks > 0 && brake > T.boostBrakeMax) brake = T.boostBrakeMax;
  if (slip > 0.2) brake *= 0.3;
  // real physics: the rear friction circle: drive force eats lateral grip (power oversteer),
  // so the throttle is capped while the corner uses the grip
  if (real && absV > 6) throttle = Math.min(throttle, 1 - clamp((Math.abs(kart.latG) - T.tractLat) / T.tractWidth, 0, T.tractMax));
  // smooth pedal: sudden lifts mid-corner unload the rear (lift-off oversteer)
  const prevT = kart.throttle == null ? 1 : kart.throttle;
  const rateT = T.throttleRate;
  if (throttle < prevT - rateT) throttle = prevT - rateT;
  else if (throttle > prevT + rateT) throttle = prevT + rateT;
  if (slip > 0.25) throttle = Math.max(throttle, T.slideThrottle);

  // ---- items --------------------------------------------------------------------
  const use = !kart.finished && kart.item != null && kart.itemCooldown === 0 && kart.spinTicks === 0
    ? wantsItem(state, kart, skill, absV)
    : 0;

  // ---- hero skill / reset ---------------------------------------------------------
  const useSkill = !kart.finished && kart.skillCharge >= SKILL_FULL * 100 && kart.skillTicks === 0 && kart.spinTicks === 0
    ? wantsSkill(state, kart, skill, absV)
    : false;
  const reset = !kart.finished && kart.stuckTicks >= BOT_RESET_STUCK_TICKS && kart.resetCooldown === 0;

  // use === 2: rocket / ball over the shoulder (lookBack for this tick only)
  return {
    left: steer < -0.15,
    right: steer > 0.15,
    steer,
    throttle,
    brake,
    gas: throttle > 0.5,
    useItem: use > 0,
    lookBack: use === 2,
    useSkill,
    reset,
  };
}

/** True when the next `dist` metres are (nearly) straight: |curvature| below 1/80 m. */
export function straightAhead(track, s, dist) {
  const ck = trackAI(track).ck;
  for (let d = 0; d <= dist; d += 4) if (ck[idx(track, s + d)] > 0.0125) return false;
  return true;
}

/** Nearest racing kart with a race-distance gap in [lo, hi] ahead (dir 1) / behind (dir -1). */
function kartInGap(state, kart, dir, lo, hi) {
  for (const o of state.karts) {
    if (o.id === kart.id || o.finished || o.resetTicks > 0) continue;
    const gap = (o.progress - kart.progress) * dir;
    if (gap >= lo && gap <= hi) return o;
  }
  return null;
}

/** Use the hero skill now? One decision per tick; randomness only via dice. */
function wantsSkill(state, kart, skill, absV) {
  const sk = SKILLS[kart.skill];
  if (!sk) return false;
  // reaction delay: 12 ticks (skill 1) .. 40 ticks (skill 0) on average
  if (dice(state, kart, 7) >= 1 / (12 + 28 * (1 - skill))) return false;
  // real physics: a super-boost carries the kart ~110 m at 35+ m/s and cannot brake hard
  // while it pushes: only start one when the whole boost distance is fast road (the speed
  // profile, which already contains the braking envelope, stays above the boosted speed, 38.5 m/s)
  const real = !!(state.profile && state.profile.real);
  const fastAhead = (dist) =>
    !real ||
    targetSpeed(
      state.track,
      kart.s,
      AI_TUNE_REAL.aLat + AI_TUNE_REAL.aLatSkill * skill,
      AI_TUNE_REAL.decel + AI_TUNE_REAL.decelSkill * skill,
      dist,
      AI_TUNE_REAL.brakePlan + AI_TUNE_REAL.brakePlanSkill * skill,
    ) >= 38.5;
  switch (sk.archetype) {
    case 'burst':
      return kart.boostTicks === 0 && kart.surface !== 'grass' && absV > 8 && straightAhead(state.track, kart.s, 40) && fastAhead(110);
    case 'smash': {
      const r = (sk.variant === 'push' ? SMASH_PUSH_RADIUS : SMASH_SPIN_RADIUS) * 0.8;
      for (const o of state.karts) {
        if (o.id === kart.id || untouchable(o)) continue;
        const dx = o.x - kart.x;
        const dz = o.z - kart.z;
        if (dx * dx + dz * dz < r * r) return true;
      }
      return false;
    }
    case 'grapple':
      // the pull + boost needs room: on a straight, like the burst
      return kart.surface !== 'grass' && straightAhead(state.track, kart.s, 30) && fastAhead(80) && grappleTarget(state, kart) >= 0;
    case 'trap':
      return absV > 8 && fastAhead(60) && kartInGap(state, kart, -1, 3, 14) != null;
    case 'ram': {
      if (sk.variant !== 'bounce') return fastAhead(60) && kartInGap(state, kart, 1, 2, 8) != null;
      if (absV < 10) return false;
      if (kartInGap(state, kart, 1, 4, 10)) return true;
      const fx = cos(kart.heading);
      const fz = sin(kart.heading);
      for (const it of state.items) {
        if (it.type !== 'oil' && it.type !== 'trap') continue;
        if (it.type === 'trap' && it.owner === kart.id) continue;
        const dx = it.x - kart.x;
        const dz = it.z - kart.z;
        const along = dx * fx + dz * fz;
        const side = -dx * fz + dz * fx;
        if (along >= 4 && along <= 10 && side > -2.5 && side < 2.5) return true;
      }
      return false;
    }
    case 'magnet':
      if (kart.item != null || !fastAhead(60)) return false;
      return magnetTarget(state, kart) >= 0 || dice(state, kart, 8) < 0.05;
    default:
      return false;
  }
}

/** Rocket backward? A kart close behind is a threat and nobody is ahead in range. */
function rocketBackThreat(state, kart, rank) {
  const ks = state.karts;
  for (let r = rank + 1; r < state.positions.length; r++) {
    const b = ks[state.positions[r]];
    if (b.finished) continue;
    const gap = kart.progress - b.progress;
    return gap > 3 && gap < 25 && b.shieldTicks === 0;
  }
  return false;
}

/** 0 = keep the item, 1 = use it, 2 = use it looking back (rocket fired backward). */
function wantsItem(state, kart, skill, absV) {
  const react = dice(state, kart, 1) < 0.04 + 0.12 * skill; // reaction: a few ticks of delay
  const idle = dice(state, kart, 2) < 1 / 900; // ~15 s average: use it anyway
  const ks = state.karts;
  const rank = state.positions.indexOf(kart.id);
  switch (kart.item) {
    case 'rocket': {
      if (rank > 0) {
        const t = ks[state.positions[rank - 1]];
        const gap = t.progress - kart.progress;
        if (!t.finished && gap > 2 && gap < 60) return react && t.shieldTicks === 0 ? 1 : 0;
      }
      // nobody ahead in range: defend against a kart breathing down our neck
      if (react && rocketBackThreat(state, kart, rank)) return 2;
      if (rank <= 0) return idle && dice(state, kart, 3) < 0.3 ? 1 : 0;
      return 0;
    }
    case 'oil':
    case 'bomb': {
      // never drop while crawling (e.g. right after a spin): the bot would sit in its own
      // blast radius / slide over its own slick (audit: bots blew themselves up)
      if (absV < (kart.item === 'bomb' ? 14 : 8)) return false;
      for (const o of ks) {
        if (o.id === kart.id || o.finished) continue;
        const gap = kart.progress - o.progress;
        // bomb: leave room so a follower touching it does not catch us in the 4 m blast
        if (gap > (kart.item === 'bomb' ? 6 : 3) && gap < (kart.item === 'bomb' ? 20 : 24)) return react;
      }
      return idle;
    }
    case 'shield': {
      for (const it of state.items) {
        if (it.type === 'rocket' && it.targetId === kart.id) {
          const dx = it.x - kart.x;
          const dz = it.z - kart.z;
          if (dx * dx + dz * dz < 40 * 40) return react || dx * dx + dz * dz < 12 * 12;
        }
      }
      return idle && dice(state, kart, 4) < 0.5;
    }
    case 'ball': {
      // forward at a kart 6-40 m ahead on a straight ...
      if (kartInGap(state, kart, 1, 6, 40)) return react && straightAhead(state.track, kart.s, 30) ? 1 : 0;
      // ... or over the shoulder at a chaser when nobody is ahead in range
      if (kartInGap(state, kart, -1, 3, 25)) return react ? 2 : 0;
      return idle ? 1 : 0;
    }
    case 'turbo': {
      if (kart.spinTicks > 0 || kart.surface === 'grass') return false;
      // straight ahead: corner-limited speed far above current speed over the boost distance
      const vAhead = targetSpeed(
        state.track,
        kart.s,
        (state.profile && state.profile.real ? AI_TUNE_REAL : AI_TUNE).aLat + (state.profile && state.profile.real ? AI_TUNE_REAL : AI_TUNE).aLatSkill * skill,
        AI_TUNE.decel + AI_TUNE.decelSkill * skill,
        90,
        state.profile && state.profile.real ? AI_TUNE_REAL.brakePlan + AI_TUNE_REAL.brakePlanSkill * skill : 0,
      );
      const n = ks.length;
      const back = n > 1 ? (kart.place - 1) / (n - 1) : 0;
      return react && vAhead > absV + 14 - 6 * back;
    }
    default:
      return false;
  }
}
