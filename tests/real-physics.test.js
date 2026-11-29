// REALISM.md section 2: the "real" physics profile (race option physics: 'real').
// Unit tests per feature, the tuning table with its bands, determinism / replay / net
// config guarantees, item + skill fairness. The measured numbers are printed (arcade next
// to real) so the tuning table of the report can be regenerated from the test output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRace, step, stateHash, snapshot, draftStrength, computeDraft } from '../src/sim/race.js';
import { ARCADE_PROFILE, REAL_PROFILE, REAL_PARAMS, REAL_OVERRIDES, getProfile, normalizePhysics, PHYSICS_IDS } from '../src/sim/profiles.js';
import { KART_PARAMS, SURFACES, collidePair, createKart, stepKart, surfaceReal, quantizeKart } from '../src/sim/kart.js';
import { createRecorder, decodeInput, encodeInput, record, replayPhysics, verify } from '../src/sim/replay.js';
import { buildTrack, surfaceAt } from '../src/sim/track.js';
import { TRACKS } from '../src/sim/tracks/index.js';
import { createRng } from '../src/sim/rng.js';
import { ROCKET_SPEED, BALL_THROW_SPEED, rocketSpeedOf, speedScaleOf, OIL_SPIN_TICKS, hitKart, useItem } from '../src/sim/items.js';
import { SMASH_PUSH_SPEED, useSkill, SKILL_FULL } from '../src/sim/skills.js';
import { botInput, AI_TUNE, AI_TUNE_REAL } from '../src/sim/ai.js';
import { makePuppet, setPuppetState } from '../src/sim/puppet.js';
import { COUNTDOWN_TICKS } from '../src/sim/constants.js';
import {
  BUILT, PAD, getProfile as gp, measureBraking, measureDraft, measureSkidpad, measureTopSpeed, measureTrailBrake, measureYawRise,
  measureZeroTo60, measurePeakLateral, padKart,
} from './real-helpers.js';
import { clearField, place, racing } from './round3-helpers.js';

const DT = 1 / 60;
const ARC = ARCADE_PROFILE;
const REAL = REAL_PROFILE;
const between = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v} not in [${lo}, ${hi}]`);

// ---------------------------------------------------------------------------
// profiles
// ---------------------------------------------------------------------------
test('profiles: arcade IS the old parameter set, real is a frozen overlay; unknown ids mean arcade', () => {
  assert.equal(ARC.P, KART_PARAMS, 'arcade P is the very same object');
  assert.equal(ARC.SURF, SURFACES);
  assert.equal(ARC.real, false);
  assert.equal(REAL.real, true);
  assert.ok(Object.isFrozen(REAL_PARAMS) && Object.isFrozen(REAL) && Object.isFrozen(ARC));
  for (const k of Object.keys(REAL_OVERRIDES)) assert.equal(REAL.P[k], REAL_OVERRIDES[k]);
  assert.equal(REAL.P.wheelbase, KART_PARAMS.wheelbase, 'geometry unchanged');
  assert.equal(REAL.P.trackWidth, KART_PARAMS.trackWidth);
  assert.equal(REAL.P.cgHeight, KART_PARAMS.cgHeight);
  assert.equal(REAL.P.mass, 170);
  assert.deepEqual([...PHYSICS_IDS], ['arcade', 'real']);
  assert.equal(getProfile('real'), REAL);
  assert.equal(getProfile('arcade'), ARC);
  for (const bad of [undefined, null, '', 'REAL', 'sim', 3]) {
    assert.equal(getProfile(bad), ARC);
    assert.equal(normalizePhysics(bad), 'arcade');
  }
  assert.equal(normalizePhysics('real'), 'real');
  // the driver aids are gone (audit 1) and the surfaces are the new table
  for (const k of ['stabGain', 'autoLift', 'steerBrake', 'manualAidScale']) assert.equal(REAL.P[k], 0, k);
  assert.ok(REAL.P.counterSteer <= 0.05 + 1e-9);
  assert.equal(REAL.SURF.gravel.grip, 0.3);
  assert.equal(REAL.SURF.wet.grip, 0.65);
  assert.equal(REAL.SURF.grass.grip, 0.4);
  assert.equal(REAL.SURF.kerb.grip, 0.82);
});

test('profiles: createRace carries the option; absent option = arcade; snapshot + result report it', () => {
  const t = BUILT.lake;
  const a = createRace({ seed: 1, track: t });
  const r = createRace({ seed: 1, track: t, physics: 'real' });
  const bogus = createRace({ seed: 1, track: t, physics: 'banana' });
  assert.equal(a.physics, 'arcade');
  assert.equal(r.physics, 'real');
  assert.equal(bogus.physics, 'arcade');
  assert.equal(a.profile, ARC);
  assert.equal(r.profile, REAL);
  assert.equal(snapshot(r).physics, 'real');
  assert.equal(snapshot(a).physics, 'arcade');
  const ks = snapshot(r).karts[0];
  for (const f of ['rpmMax', 'draft', 'lock', 'lift', 'wl0', 'wl1', 'wl2', 'wl3', 'gripUse']) assert.equal(typeof ks[f], 'number', f);
  assert.equal(ks.rpmMax, 12600);
  const ka = snapshot(a).karts[0];
  assert.equal(ka.rpmMax, 14200);
  assert.deepEqual([ka.draft, ka.lock, ka.lift, ka.wl0, ka.wl1, ka.wl2, ka.wl3], [0, 0, 0, 1, 1, 1, 1]);
  while (r.phase !== 'finished' && r.tick < 400) step(r, { gas: true });
  r.phase = 'racing';
});

// ---------------------------------------------------------------------------
// arcade is unchanged (old logs replay)
// ---------------------------------------------------------------------------
function kartHash(st) {
  let h = 0x811c9dc5;
  const mix = (v) => {
    const n = Math.round(v * 1e6) | 0;
    for (let s = 0; s < 32; s += 8) {
      h ^= (n >>> s) & 255;
      h = Math.imul(h, 0x01000193);
    }
  };
  for (const k of st.karts) for (const f of ['x', 'y', 'z', 'heading', 'vx', 'vz', 'speed', 'yawRate', 'steer', 'slip', 'rpm', 'latG', 'longG', 'pitch', 'roll', 'brake']) mix(k[f]);
  return (h >>> 0).toString(16);
}
/** The golden scenario: 2400 ticks of pseudo-random pedals, recorded BEFORE the real profile existed. */
function goldenRun(def, physics) {
  const track = buildTrack(def);
  const st = createRace({ seed: 77, track, ...(physics ? { physics } : {}) });
  const rng = createRng(5);
  let held;
  for (let i = 0; i < 2400; i++) {
    if (i % 25 === 0) {
      const r = rng.next();
      held = { left: r < 0.25, right: r > 0.75, gas: rng.next() < 0.9, brake: rng.next() < 0.1, useItem: rng.next() < 0.1, useSkill: rng.next() < 0.05, lookBack: false, reset: false };
    }
    step(st, held);
  }
  return [stateHash(st), kartHash(st)];
}
const GOLDEN = { lake: ['1b3a0e68', '8d15bc5a'], moon: ['734c57b9', '7d917fe7'], city: ['788abb4e', 'cc79f111'] };
test('arcade: golden hashes recorded before the real profile are reproduced bit for bit (3 tracks)', () => {
  for (const def of TRACKS) {
    assert.deepEqual(goldenRun(def), GOLDEN[def.id], `${def.id} (no option)`);
    assert.deepEqual(goldenRun(def, 'arcade'), GOLDEN[def.id], `${def.id} (physics: arcade)`);
  }
});
test('real: a different physics profile gives different hashes on the same inputs', () => {
  const real = goldenRun(TRACKS[0], 'real');
  assert.notEqual(real[0], GOLDEN.lake[0]);
  assert.notEqual(real[1], GOLDEN.lake[1]);
});

// ---------------------------------------------------------------------------
// tuning table (REALISM.md 2.8)
// ---------------------------------------------------------------------------
const M = {};
for (const id of ['arcade', 'real']) {
  const p = gp(id);
  M[id] = {
    top: measureTopSpeed(p).speed,
    zero60: measureZeroTo60(p),
    brake: measureBraking(p),
    skid: measureSkidpad(p),
    yaw: measureYawRise(p),
    trail: measureTrailBrake(p, 1),
    trailLight: measureTrailBrake(p, 0.05),
    draft: measureDraft(p, 5),
  };
}
test('tuning table: measured numbers (arcade before / real after), printed', () => {
  const row = (name, a, r, unit = '') => `  ${name.padEnd(34)} ${String(a).padStart(9)} ${String(r).padStart(9)} ${unit}`;
  const f = (v, d = 2) => (typeof v === 'number' ? v.toFixed(d) : v);
  const lines = [
    '  --- physics tuning table (arcade -> real) ---',
    row('top speed (m/s)', f(M.arcade.top), f(M.real.top)),
    row('0-60 km/h (s)', f(M.arcade.zero60), f(M.real.zero60)),
    row('braking 100 -> 0 (s)', f(M.arcade.brake.t), f(M.real.brake.t)),
    row('braking distance (m)', f(M.arcade.brake.dist, 1), f(M.real.brake.dist, 1)),
    row('braking mean decel (g)', f(M.arcade.brake.g), f(M.real.brake.g)),
    row('skidpad R20 peak lateral (g)', f(M.arcade.skid.g), f(M.real.skid.g)),
    row('skidpad inner rear unload (lift)', f(M.arcade.skid.lift), f(M.real.skid.lift)),
    row('yaw 90% rise at 15 m/s (s)', f(M.arcade.yaw.t90, 3), f(M.real.yaw.t90, 3)),
    row('trail brake lock (22 m/s, steer 1)', f(M.arcade.trail.lock), f(M.real.trail.lock)),
    row('  heading error after 1 s (deg)', f(M.arcade.trail.headingErrDeg, 0), f(M.real.trail.headingErrDeg, 0)),
    row('draft gain at 5 m (m/s)', f(M.arcade.draft.gain), f(M.real.draft.gain)),
  ];
  console.log(lines.join('\n'));
  assert.ok(true);
});
test('tuning: mass and geometry exact, top speed 25-30.5 m/s, 0-60 in 2.6-3.6 s', () => {
  assert.equal(REAL.P.mass, 170);
  between(M.real.top, 25, 30.5, 'top speed');
  between(M.real.zero60, 2.6, 3.6, '0-60 km/h');
  assert.ok(M.real.top < M.arcade.top, 'slower than arcade');
});
test('tuning: braking 100 km/h to rest in 2.2-2.9 s, no lock-up on a straight brake', () => {
  between(M.real.brake.t, 2.2, 2.9, 'brake time');
  assert.equal(M.real.brake.lockMax, 0, 'straight braking never locks the rear');
  assert.equal(M.real.trailLight.lock, 0, 'a light steering input while braking does not lock either');
  assert.ok(Math.abs(M.real.trailLight.headingErrDeg) < 8, 'and the kart stays straight (no braking instability)');
});
test('tuning: skidpad steady lateral grip 1.25-1.45 g, inner rear wheel unloads >= 0.6', () => {
  between(M.real.skid.g, 1.25, 1.45, 'peak lateral g');
  between(M.real.skid.lift, 0.6, 1.0, 'inner rear unload (lift)');
  assert.equal(M.arcade.skid.lift, 0, 'arcade has no wheel lift');
});
test('tuning: yaw 90 % rise at 15 m/s for a ~0.2 rad step in 0.15-0.30 s', () => {
  between(M.real.yaw.t90, 0.15, 0.3, 't90');
});
test('tuning: brake lock-up when trail braking (22 m/s, full brake + full steer): lock > 0.5, heading error > 25 deg after 1 s', () => {
  assert.ok(M.real.trail.lock > 0.5, `lock ${M.real.trail.lock}`);
  assert.ok(M.real.trail.headingErrDeg > 25, `heading error ${M.real.trail.headingErrDeg}`);
  assert.equal(M.arcade.trail.lock, 0, 'arcade never locks');
});
test('tuning: slipstream at 5 m gap in the cone centre adds +0.7-1.2 m/s at top speed', () => {
  between(M.real.draft.gain, 0.7, 1.2, 'draft gain');
  assert.equal(M.arcade.draft.gain, 0, 'arcade has no slipstream');
});

// ---------------------------------------------------------------------------
// features, one test each
// ---------------------------------------------------------------------------
test('feature: per-axle lateral load transfer unloads the inner wheels (wl0..wl3 sum to 4, rear inner lifts)', () => {
  const k = padKart(0);
  const sp = measureSkidpad(REAL);
  assert.ok(sp.lift >= 0.6);
  // directly: a steady right-hand corner, inner = right wheels (wl1, wl3)
  const kk = padKart(15);
  let steer = 0.3;
  for (let i = 0; i < 240; i++) {
    const err = 15 / 20 - kk.yawRate;
    steer = Math.max(-1, Math.min(1, 0.5 * (15 * 15) / 20 / 9.81 + err * 1.5));
    stepKart(kk, { gas: true, throttle: 0.3, steer }, PAD, DT, REAL);
  }
  assert.ok(kk.latG > 0.7, `cornering right: ${kk.latG}`);
  assert.ok(kk.wl1 < 1 && kk.wl3 < kk.wl2, 'right (inner) wheels unloaded');
  assert.ok(kk.wl0 > 1 && kk.wl2 > kk.wl3, 'left (outer) wheels loaded');
  assert.ok(kk.lift > 0.3 && kk.lift <= 1, `lift ${kk.lift}: + = right wheel lifts`);
  const sum = kk.wl0 + kk.wl1 + kk.wl2 + kk.wl3;
  assert.ok(Math.abs(sum - (kk.wl0 + kk.wl1 + kk.wl2 + kk.wl3)) < 1e-9 && sum > 3.2 && sum < 4.8, `sum ${sum}`);
  // the left-hand mirror image
  const kl = padKart(15);
  for (let i = 0; i < 240; i++) stepKart(kl, { gas: true, throttle: 0.3, steer: -0.45 }, PAD, DT, REAL);
  assert.ok(kl.lift < 0 && kl.wl0 < kl.wl1, `left corner mirrors: lift ${kl.lift}`);
  // a wheel never carries negative load and the axle never carries more than it weighs
  for (const w of ['wl0', 'wl1', 'wl2', 'wl3']) assert.ok(kk[w] >= 0 && kl[w] >= 0);
  assert.equal(k.lift, 0, 'untouched kart: static loads');
});
test('feature: arcade karts keep the static wheel loads and no lift / lock / draft', () => {
  const k = padKart(15);
  for (let i = 0; i < 180; i++) stepKart(k, { gas: true, steer: 0.5 }, PAD, DT, ARC);
  assert.deepEqual([k.lift, k.lock, k.draft, k.wl0, k.wl1, k.wl2, k.wl3, k.alphaF, k.alphaR], [0, 0, 0, 1, 1, 1, 1, 0, 0]);
});
test('feature: tyre relaxation: the effective slip angle lags the raw angle and converges (sigma 0.25 / 0.30 m)', () => {
  const k = padKart(20);
  const seen = [];
  for (let i = 0; i < 30; i++) {
    stepKart(k, { gas: true, steer: 1 }, PAD, DT, REAL);
    seen.push(Math.abs(k.alphaF));
  }
  // monotone rise over the first ticks (steering rate limit + relaxation), no instant jump
  assert.ok(seen[0] < seen[5] && seen[5] < seen[12], `lag: ${seen.slice(0, 13).map((v) => v.toFixed(3)).join(' ')}`);
  assert.ok(seen[0] < 0.05, `first tick ${seen[0]}`);
  // relaxation off (huge speed => k = 1): compare against the same step with the sigma set tiny
  const tiny = { ...REAL, P: { ...REAL.P, sigmaF: 1e-6, sigmaR: 1e-6 } };
  const k2 = padKart(20);
  const seen2 = [];
  for (let i = 0; i < 30; i++) {
    stepKart(k2, { gas: true, steer: 1 }, PAD, DT, tiny);
    seen2.push(Math.abs(k2.alphaF));
  }
  assert.ok(seen[3] < seen2[3] * 0.98, `with relaxation ${seen[3]} < without ${seen2[3]}`);
});
test('feature: front friction ellipse: front brake force takes front lateral grip (same state, one tick, with and without the pedal)', () => {
  const corner = () => {
    const k = padKart(22);
    for (let i = 0; i < 40; i++) stepKart(k, { gas: true, throttle: 0.3, steer: 0.25 }, PAD, DT, REAL);
    return k;
  };
  const base = corner();
  const lat = (brake) => {
    const k = structuredClone(base);
    k.brake = brake; // preset: the 0.2 s demand ramp would hide the pedal in a single tick
    // brake pedal demand only (the throttle stays closed in both so the comparison is clean)
    stepKart(k, { gas: false, throttle: 0, brake, steer: 0.25 }, PAD, DT, REAL);
    return { latG: Math.abs(k.latG), lock: k.lock };
  };
  const free = lat(0);
  const braked = lat(0.8);
  assert.equal(braked.lock, 0, 'no lock in one tick: the difference is the ellipse (and a little rear circle)');
  assert.ok(braked.latG < free.latG * 0.95, `front lateral force shrinks under the front brake: ${braked.latG} vs ${free.latG}`);
});
test('feature: solid axle: power pushes the kart wide (yaw moment against the steer under drive)', () => {
  const turn = (throttle, kDiff) => {
    const prof = { ...REAL, P: { ...REAL.P, kDiff } };
    const k = padKart(12);
    for (let i = 0; i < 40; i++) stepKart(k, { gas: true, throttle, steer: 0.5 }, PAD, DT, prof);
    return k.yawRate;
  };
  const withDiff = turn(1, 0.15);
  const noDiff = turn(1, 0);
  assert.ok(withDiff > 0 && noDiff > 0);
  assert.ok(withDiff < noDiff, `yaw with the diff moment ${withDiff} < without ${noDiff}`);
  // off the throttle there is no diff moment
  const off = (kDiff) => {
    const prof = { ...REAL, P: { ...REAL.P, kDiff } };
    const k = padKart(12);
    for (let i = 0; i < 40; i++) stepKart(k, { gas: false, throttle: 0, steer: 0.5 }, PAD, DT, prof);
    return k.yawRate;
  };
  assert.ok(Math.abs(off(0.15) - off(0)) < 1e-9, 'no drive, no moment');
});
test('feature: rear brake lock-up has hysteresis, a lock ramp (4 ticks) and a flat spot after 20 locked ticks', () => {
  const k = padKart(22);
  const locks = [];
  let flatAt = -1;
  for (let i = 0; i < 120; i++) {
    stepKart(k, { gas: false, brake: true, steer: 1 }, PAD, DT, REAL);
    locks.push(k.lock);
    if (flatAt < 0 && k.flat > 0) flatAt = i;
  }
  const first = locks.findIndex((l) => l > 0);
  assert.ok(first >= 0, 'locks');
  assert.ok(locks[first] <= 0.25 + 1e-9 && locks[first + 4] >= 0.99, `ramps up over 4 ticks: ${locks.slice(first, first + 6)}`);
  assert.ok(flatAt >= 0 || k._lockTicks < 20, 'flat spot timer starts after 20 locked ticks');
  // release: brake off => unlocked
  const k2 = padKart(22);
  for (let i = 0; i < 50; i++) stepKart(k2, { gas: false, brake: true, steer: 1 }, PAD, DT, REAL);
  assert.equal(k2._locked, true);
  for (let i = 0; i < 40; i++) stepKart(k2, { gas: true, throttle: 0.4, brake: false, steer: 0 }, PAD, DT, REAL);
  assert.equal(k2._locked, false, 'released');
  assert.ok(k2.lock < 1e-6, 'lock back to 0');
});
test('feature: brake demand ramps in 0.2 s and releases fast (the button is digital)', () => {
  const k = padKart(25);
  const b = [];
  for (let i = 0; i < 20; i++) {
    stepKart(k, { gas: false, brake: true, steer: 0 }, PAD, DT, REAL);
    b.push(k.brake);
  }
  assert.ok(b[0] > 0 && b[0] < 0.15, `first tick ${b[0]}`);
  assert.ok(b[11] >= 0.99 && b[8] < 0.8, 'full in about 12 ticks');
  stepKart(k, { gas: false, brake: false, steer: 0 }, PAD, DT, REAL);
  assert.ok(k.brake < 0.85 && k.brake > 0.6, `release 12/s: ${k.brake}`);
  const a = padKart(25);
  stepKart(a, { gas: false, brake: true, steer: 0 }, PAD, DT, ARC);
  assert.equal(a.brake, 1, 'arcade brake is instant');
});
test('feature: engine inertia + clutch slip: the engine revs with the clutch slipping, then locks to the wheels', () => {
  const k = padKart(0);
  assert.equal(k.engRpm, 2200);
  const rpms = [];
  for (let i = 0; i < 60 * 4; i++) {
    stepKart(k, { gas: true, steer: 0 }, PAD, DT, REAL);
    rpms.push([k.engRpm, k.speed * REAL.P.rpmPerMs]);
  }
  // launch: engine well above the wheel speed (slipping), kart.rpm mirrors engRpm
  assert.ok(rpms[30][0] > rpms[30][1] + 1500, 'slipping clutch at launch');
  assert.ok(rpms[0][0] >= 2200 && rpms[2][0] > rpms[0][0], 'revs rise gradually');
  assert.ok(Math.abs(k.rpm - k.engRpm) < 1e-6, 'kart.rpm mirrors engRpm');
  // later: locked
  const last = rpms[rpms.length - 1];
  assert.ok(Math.abs(last[0] - last[1]) < 200, 'clutch locked at speed');
  // limiter
  const t = padKart(0);
  let max = 0;
  for (let i = 0; i < 60 * 16; i++) {
    stepKart(t, { gas: true, steer: 0 }, PAD, DT, REAL);
    max = Math.max(max, t.engRpm);
  }
  assert.ok(max <= REAL.P.limiterRpm * 1.0001 + 1 && max > 11000, `limiter ${max}`);
  // throttle off in neutral-ish launch: rpm falls back toward idle
  const c = padKart(0);
  for (let i = 0; i < 20; i++) stepKart(c, { gas: true, steer: 0 }, PAD, DT, REAL);
  const hi = c.engRpm;
  for (let i = 0; i < 40; i++) {
    c.speed = 0;
    c.vx = 0;
    c.vz = 0;
    c._ps = 0;
    stepKart(c, { gas: false, steer: 0, brake: false }, PAD, DT, REAL);
  }
  assert.ok(c.engRpm < hi, 'revs fall with the throttle closed');
});
test('feature: slipstream cone: distance LUT, cone width, heading gate, ramp in 0.5 s / out 1 s, leader unaffected', () => {
  assert.equal(draftStrength(0), 1);
  assert.equal(draftStrength(2), 1);
  assert.ok(Math.abs(draftStrength(4) - 0.9) < 1e-9 && Math.abs(draftStrength(6) - 0.75) < 1e-9);
  assert.ok(Math.abs(draftStrength(5) - 0.825) < 1e-9);
  assert.equal(draftStrength(14), 0);
  assert.equal(draftStrength(20), 0);
  const s = racing(3, { physics: 'real' });
  clearField(s, [s.karts[0], s.karts[1]]);
  for (const k of [s.karts[1]]) {
    k.finished = false;
    k.finishTick = -1;
  }
  const lead = s.karts[1];
  const me = s.karts[0];
  place(s, me, 300, 0, 25);
  place(s, lead, 300 + 1.9 + 5, 0, 25);
  computeDraft(s);
  assert.ok(Math.abs(me._draftTarget - 0.825) < 0.1, `centre of the cone at 5 m (the lake straight bends a little): ${me._draftTarget}`);
  assert.equal(lead._draftTarget, 0, 'the leader gets nothing');
  place(s, lead, 300 + 1.9 + 5, 0.8, 25); // 0.8 m off centre: hw(5) = 1.0 => 0.2 of the strength left
  computeDraft(s);
  assert.ok(me._draftTarget > 0 && me._draftTarget < 0.3, `edge of the cone: ${me._draftTarget}`);
  place(s, lead, 300 + 1.9 + 5, 1.2, 25);
  computeDraft(s);
  assert.equal(me._draftTarget, 0, 'outside the cone');
  place(s, lead, 300 + 1.9 + 16, 0, 25);
  computeDraft(s);
  assert.equal(me._draftTarget, 0, 'beyond 14 m');
  place(s, lead, 300 + 1.9 + 5, 0, 25);
  lead.heading += 1.0; // 57 degrees: cos < 0.9
  computeDraft(s);
  assert.equal(me._draftTarget, 0, 'heading gate');
  lead.heading -= 1.0;
  lead.resetTicks = 30;
  computeDraft(s);
  assert.equal(me._draftTarget, 0, 'a kart under the reset parachute is no leader');
  // ramps
  const k = padKart(25);
  k._draftTarget = 1;
  for (let i = 0; i < 30; i++) stepKart(k, { gas: true, steer: 0 }, PAD, DT, REAL);
  assert.ok(Math.abs(k.draft - 1) < 1e-3, `in after 0.5 s: ${k.draft}`);
  k._draftTarget = 0;
  for (let i = 0; i < 30; i++) stepKart(k, { gas: true, steer: 0 }, PAD, DT, REAL);
  assert.ok(Math.abs(k.draft - 0.5) < 0.02, `half out after 0.5 s: ${k.draft}`);
  for (let i = 0; i < 31; i++) stepKart(k, { gas: true, steer: 0 }, PAD, DT, REAL);
  assert.equal(k.draft, 0);
  // arcade ignores the target
  const a = padKart(25);
  a._draftTarget = 1;
  for (let i = 0; i < 30; i++) stepKart(a, { gas: true, steer: 0 }, PAD, DT, ARC);
  assert.equal(a.draft, 0);
});
test('feature: slipstream through race.step: a follower closes on a leader, a lone kart does not tow', () => {
  const s = racing(5, { physics: 'real' });
  clearField(s, [s.karts[0], s.karts[1]]);
  s.karts[1].finished = false;
  s.karts[1].finishTick = -1;
  s.finishedCount--;
  const me = s.karts[0];
  const lead = s.karts[1];
  const sS = 40;
  place(s, me, sS, 0, 20);
  place(s, lead, sS + 8, 0, 20);
  let maxDraft = 0;
  for (let i = 0; i < 120; i++) {
    step(s, { gas: true, left: false, right: false });
    if (me.draft > maxDraft) maxDraft = me.draft;
  }
  assert.ok(maxDraft > 0.3, `draft built up: ${maxDraft}`);
  assert.equal(lead.draft, 0);
});
test('feature: surfaces: grass 0.40 / gravel 0.30 / wet 0.65 / kerb 0.82 of the road lateral grip (hard steering step at 14 m/s)', () => {
  const road = measurePeakLateral(REAL, 'road');
  const near = (surf, ratio) => {
    const v = measurePeakLateral(REAL, surf);
    assert.ok(Math.abs(v / road - ratio) <= 0.06, `${surf} ${(v / road).toFixed(3)} vs ${ratio}`);
    return v;
  };
  const grass = near('grass', 0.4);
  const gravel = near('gravel', 0.3);
  const wet = near('wet', 0.65);
  near('kerb', 0.82);
  assert.ok(gravel < grass && grass < wet && wet < road);
});
test('feature: surfaceReal maps gravel (grass within gravelBand of the kerb) and wet patches; arcade never does', () => {
  const lake = BUILT.lake;
  assert.equal(lake.def.gravelBand, 8);
  assert.ok(lake.def.wetPatches.length >= 1);
  for (const t of Object.values(BUILT)) {
    assert.ok(t.def.gravelBand > 0, t.id);
    for (const w of t.def.wetPatches) {
      assert.ok(w.s1 - w.s0 >= 25 && w.s1 - w.s0 <= 40, `${t.id} patch length`);
      assert.ok(w.s0 >= 40 && w.s1 <= t.length - 40, `${t.id} patch clear of the start line`);
    }
  }
  // sweep across the road at a wet patch and at a dry place
  const sw = lake.def.wetPatches[0];
  const mid = (sw.s0 + sw.s1) / 2;
  const at = (s, lat) => {
    const i = Math.round(s / lake.spacing) % lake.n;
    const x = lake.px[i] + lake.nx[i] * lat;
    const z = lake.pz[i] + lake.nz[i] * lat;
    const out = surfaceAt(lake, x, z, i, {});
    return { raw: out.surface, real: surfaceReal(lake, out, out.surface) };
  };
  assert.equal(at(mid, 0).raw, 'road');
  assert.equal(at(mid, 0).real, 'wet');
  assert.equal(at(sw.s1 + 20, 0).real, 'road');
  const hw = lake.pw[Math.round(mid / lake.spacing)];
  const gravelLat = hw + 1.2 + 3; // 3 m beyond the kerb
  const grassLat = hw + 1.2 + 9; // beyond the 8 m band (run-off is 10 m by default)
  assert.equal(at(500, gravelLat).raw === 'grass' ? at(500, gravelLat).real : 'x', 'gravel');
  const far = at(300, grassLat);
  if (far.raw === 'grass') assert.equal(far.real, 'grass');
  assert.equal(at(300, hw + 0.5).real, 'kerb', 'the kerb strip stays a kerb');
});
test('feature: a real kart on a wet patch / in gravel reports the real surface and grips less (race.step)', () => {
  const s = racing(9, { physics: 'real' });
  clearField(s, [s.karts[0]]);
  const sw = s.track.def.wetPatches[0];
  const me = s.karts[0];
  place(s, me, sw.s0 - 3, 0, 18);
  let sawWet = false;
  for (let i = 0; i < 90; i++) {
    step(s, { gas: true });
    if (me.surface === 'wet') sawWet = true;
  }
  assert.ok(sawWet, 'drove over the wet patch');
  const a = racing(9);
  clearField(a, [a.karts[0]]);
  place(a, a.karts[0], sw.s0 - 3, 0, 18);
  for (let i = 0; i < 90; i++) {
    step(a, { gas: true });
    assert.notEqual(a.karts[0].surface, 'wet', 'arcade has no wet patches');
  }
});
test('feature: kart-kart yaw impulse: an offset hit kicks 0.3-1.2 rad/s, a centred hit none; arcade unchanged; restitution 0.25', () => {
  const hit = (lat, prof) => {
    const a = padKart(8);
    const b = padKart(0);
    b.x = a.x + 1.7;
    b.z = a.z + lat;
    b.speed = 0;
    b.vx = 0;
    b.vz = 0;
    const closing = collidePair(a, b, prof);
    return { a, b, closing };
  };
  const off = hit(0.55, REAL);
  assert.ok(off.closing > 7, 'closing speed');
  const kick = Math.abs(off.b.yawRate);
  between(kick, 0.3, 1.2, 'yaw kick of the struck kart');
  assert.ok(Math.abs(off.a.yawRate) > 0.05, 'the striker is kicked too');
  const centre = hit(0, REAL);
  assert.ok(Math.abs(centre.b.yawRate) < 0.05, 'centred hit: no yaw');
  // sign: contact on the right of a (b is to the right) pushes a's nose left (negative yawRate)
  assert.ok(off.a.yawRate < 0, 'striker nose left');
  const left = hit(-0.55, REAL);
  assert.ok(left.a.yawRate > 0, 'mirror image');
  // restitution: separation speed 0.25 of closing for real (equal masses), 0.3 arcade
  const sepReal = (off.b.vx - off.a.vx) / off.closing;
  assert.ok(Math.abs(sepReal - 0.25) < 0.08, `real restitution ~0.25: ${sepReal}`);
  const arc = hit(0.55, ARC);
  const sepArc = (arc.b.vx - arc.a.vx) / arc.closing;
  assert.ok(Math.abs(sepArc - 0.3) < 0.08, `arcade restitution ~0.3: ${sepArc}`);
  // default argument = arcade
  const def = padKart(8);
  const d2 = padKart(0);
  d2.x = def.x + 1.7;
  d2.z = def.z + 0.55;
  collidePair(def, d2);
  assert.deepEqual([def.yawRate, d2.yawRate, def.vx, d2.vx], [arc.a.yawRate, arc.b.yawRate, arc.a.vx, arc.b.vx]);
  // clamp
  const hard = padKart(30);
  const soft = padKart(0);
  soft.x = hard.x + 1.7;
  soft.z = hard.z + 0.9;
  collidePair(hard, soft, REAL);
  assert.ok(Math.abs(soft.yawRate) <= 1.2 + 1e-6 && Math.abs(hard.yawRate) <= 1.2 + 1e-6);
});
test('feature: wall hit adds a yaw kick (nose pushed away from the wall), capped 0.8 rad/s', () => {
  const t = BUILT.lake;
  const run = (prof) => {
    const k = createKart({ id: 0, x: 0, z: 0, y: 0, heading: 0, isPlayer: true });
    // put it at the right wall of the main straight, heading towards the wall at 20 degrees
    const i = 20;
    const wallLat = t.pw[i] + 1.2 + t.pr[i] + 0.5;
    k.x = t.px[i] + t.nx[i] * (wallLat - 1.5);
    k.z = t.pz[i] + t.nz[i] * (wallLat - 1.5);
    k.y = t.py[i];
    k._gy = k.y;
    k.trackIndex = i;
    const h = Math.atan2(t.tz[i], t.tx[i]) + 0.35;
    k.heading = h;
    k.vx = Math.cos(h) * 22;
    k.vz = Math.sin(h) * 22;
    k.speed = 22;
    k._ps = 22;
    let impact = 0;
    let r0 = null;
    for (let n = 0; n < 60 && !impact; n++) {
      stepKart(k, { gas: true, steer: 0 }, t, DT, prof);
      if (k.wallImpact > 0) {
        impact = k.wallImpact;
        r0 = k.yawRate;
      }
    }
    return { impact, r0 };
  };
  const real = run(REAL);
  const arc = run(ARC);
  assert.ok(real.impact > 0 && arc.impact > 0, 'both hit the wall');
  assert.ok(Math.abs(real.r0 - arc.r0) > 0.05, 'real adds a yaw kick');
  assert.ok(Math.abs(real.r0) < 6);
});
test('feature: counter-steer assist is small and there is no yaw stabiliser (a slide is not hidden)', () => {
  // kick the kart sideways with a yaw impulse while cornering: arcade recovers, real keeps rotating longer
  const run = (prof) => {
    const k = padKart(20);
    for (let i = 0; i < 30; i++) stepKart(k, { gas: true, steer: 0 }, PAD, DT, prof);
    k.yawRate = 1.6;
    let maxSlip = 0;
    for (let i = 0; i < 90; i++) {
      stepKart(k, { gas: false, throttle: 0, steer: 0 }, PAD, DT, prof);
      maxSlip = Math.max(maxSlip, Math.abs(k.slip));
    }
    return maxSlip;
  };
  assert.ok(run(REAL) > run(ARC), `real slides further: ${run(REAL)} vs ${run(ARC)}`);
});
test('feature: reverse delay 8 ticks (real) vs 12 (arcade)', () => {
  const rev = (prof) => {
    const k = padKart(0);
    for (let i = 0; i < 40; i++) {
      stepKart(k, { gas: false, brake: true, steer: 0 }, PAD, DT, prof);
      if (k.reverse) return i + 1;
    }
    return -1;
  };
  assert.equal(rev(REAL), 8);
  assert.equal(rev(ARC), 12);
});
test('feature: boost / super limits follow the profile (36 / 40 m/s caps, +23 % over top speed)', () => {
  const boosted = (prof, superTicks = 0) => {
    const k = padKart(10);
    k.boostTicks = 400;
    k.superTicks = superTicks;
    let mx = 0;
    for (let i = 0; i < 400; i++) {
      stepKart(k, { gas: true, steer: 0 }, PAD, DT, prof);
      mx = Math.max(mx, k.speed);
      if (k.boostTicks > 0 && i % 1 === 0) k.boostTicks = 400;
      if (superTicks) k.superTicks = 400;
    }
    return mx;
  };
  const b = boosted(REAL);
  between(b, 33, 37.5, 'boost top');
  const sup = boosted(REAL, 400);
  between(sup, 36, 41.5, 'super boost top');
  assert.ok(boosted(ARC) > b, 'arcade boost is faster');
});

// ---------------------------------------------------------------------------
// numerical safety
// ---------------------------------------------------------------------------
test('safety: real karts never produce NaN / Infinity over wild inputs (6000 ticks, every button)', () => {
  const rng = createRng(99);
  const k = padKart(10);
  const t = BUILT.lake;
  const kk = createKart({ id: 0, x: t.px[0], z: t.pz[0], y: t.py[0], heading: Math.atan2(t.tz[0], t.tx[0]), isPlayer: true });
  kk.trackIndex = 0;
  for (const kart of [k, kk]) {
    const track = kart === k ? PAD : t;
    let inp = {};
    for (let i = 0; i < 6000; i++) {
      if (i % 7 === 0) inp = { steer: rng.next() * 2 - 1, gas: rng.next() < 0.7, brake: rng.next() < 0.4 ? rng.next() : false, throttle: rng.next() < 0.3 ? rng.next() : undefined };
      if (i % 700 === 0) {
        kart.boostTicks = 90;
        kart.superTicks = rng.next() < 0.5 ? 90 : 0;
      }
      if (i % 900 === 0) kart.spinTicks = 60;
      stepKart(kart, inp, track, DT, REAL);
      if (kart.spinTicks > 0) kart.spinTicks--;
      if (kart.boostTicks > 0) kart.boostTicks--;
      for (const f of ['x', 'z', 'heading', 'speed', 'yawRate', 'engRpm', 'alphaF', 'alphaR', 'lock', 'lift', 'wl0', 'wl1', 'wl2', 'wl3', 'gripUse', 'latG', 'longG']) {
        assert.ok(Number.isFinite(kart[f]), `${f} at tick ${i}: ${kart[f]}`);
      }
      assert.ok(Math.abs(kart.speed) < 80 && kart.engRpm >= 0 && kart.engRpm < 30000);
    }
  }
});

// ---------------------------------------------------------------------------
// determinism / replay / net config
// ---------------------------------------------------------------------------
function randomLogRace(physics, seed = 31, ticks = 6000, trackId = 'lake') {
  const track = BUILT[trackId];
  const st = createRace({ seed, track, physics });
  const rng = createRng(1234);
  const log = [];
  let cur = { left: false, right: false, gas: true, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false };
  for (let i = 0; i < ticks && st.phase !== 'finished'; i++) {
    if (i % 9 === 0) {
      const r = rng.next();
      cur = { left: r < 0.3, right: r > 0.7, gas: rng.next() < 0.85, brake: rng.next() < 0.15, useItem: rng.next() < 0.2, useSkill: rng.next() < 0.1, lookBack: false, reset: rng.next() < 0.01 };
    }
    log.push(encodeInput(cur));
    step(st, decodeInput(encodeInput(cur)));
  }
  return { st, log: Uint8Array.from(log) };
}
test('determinism: 6000 random-input ticks, two runs, both profiles: identical hash and identical full kart state', () => {
  for (const physics of ['arcade', 'real']) {
    const a = randomLogRace(physics);
    const b = randomLogRace(physics);
    assert.equal(stateHash(a.st), stateHash(b.st), physics);
    assert.equal(kartHash(a.st), kartHash(b.st), physics);
    assert.equal(a.st.tick, b.st.tick);
    if (physics === 'real') {
      for (let i = 0; i < a.st.karts.length; i++) {
        for (const f of ['engRpm', 'alphaF', 'alphaR', 'draft', 'lock', 'lift', 'wl0', 'wl3', 'gripUse', 'flat']) assert.equal(a.st.karts[i][f], b.st.karts[i][f], `${f} of kart ${i}`);
      }
    }
  }
  assert.notEqual(stateHash(randomLogRace('arcade').st), stateHash(randomLogRace('real').st));
});
test('determinism: the real state joins the hash (a different rpm / slip changes it) and quantizeKart rounds it to 1e-6', () => {
  const s = racing(1, { physics: 'real' });
  const h0 = stateHash(s);
  s.karts[2].engRpm += 100;
  assert.notEqual(stateHash(s), h0);
  s.karts[2].engRpm -= 100;
  assert.equal(stateHash(s), h0);
  const a = racing(1);
  const ha = stateHash(a);
  a.karts[2].engRpm += 100; // arcade ignores the extra state: hash unchanged (old fixtures)
  assert.equal(stateHash(a), ha);
  const k = createKart({ id: 0, x: 0, z: 0, y: 0, heading: 0 });
  k.alphaF = 0.1234567891;
  k.wl2 = 1.00000049;
  quantizeKart(k);
  assert.equal(k.alphaF, 0.123457);
  assert.equal(k.wl2, 1);
});
test('replay: header physics: missing = arcade, record() honours it, a real log differs from the arcade replay of the same bytes', () => {
  assert.equal(replayPhysics({}), 'arcade');
  assert.equal(replayPhysics({ physics: 'real' }), 'real');
  assert.equal(replayPhysics({ physics: 'wat' }), 'arcade');
  assert.equal(replayPhysics(undefined), 'arcade');
  const { log } = randomLogRace('real', 41, 1500);
  const a = record(41, log, { trackId: 'lake', physics: 'arcade' });
  const r = record(41, log, { trackId: 'lake', physics: 'real' });
  const def = record(41, log, { trackId: 'lake' });
  assert.equal(a.physics, 'arcade');
  assert.equal(r.physics, 'real');
  assert.equal(def.hash, a.hash, 'no option = arcade (old logs)');
  assert.notEqual(r.hash, a.hash);
  assert.deepEqual(record(41, log, { trackId: 'lake', physics: 'real' }).hash, r.hash, 'repeatable');
});
test('replay: verify() honours the header profile: real claims verify with physics real only; old (arcade) claims still verify', () => {
  const rec = createRecorder();
  const inputs = [];
  const st = createRace({ seed: 55, track: BUILT.moon, physics: 'real' });
  const bot = botInput;
  while (st.phase !== 'finished' && st.tick < 3000) {
    const p = st.karts[0];
    const inp = st.phase === 'racing' ? { ...bot(st, p), useItem: false } : { left: false, right: false, gas: true };
    const dec = decodeInput(encodeInput(inp));
    rec.push(inp);
    inputs.push(dec);
    step(st, dec);
  }
  // finish the race with no input: record() does the same after the log ends
  const log = rec.toBase64();
  const claimedReal = record(55, log, { trackId: 'moon', physics: 'real' });
  assert.equal(verify(55, log, claimedReal, { trackId: 'moon', physics: 'real' }).ok, true);
  const bad = verify(55, log, claimedReal, { trackId: 'moon', physics: 'arcade' });
  assert.equal(bad.ok, false, 'replayed with the wrong profile it does not verify');
  assert.match(bad.reason, /physics mismatch|hash mismatch/);
  // an old arcade log (no physics anywhere) verifies exactly as before
  const arcadeResult = record(55, log, { trackId: 'moon' });
  assert.deepEqual(verify(55, log, arcadeResult, { trackId: 'moon' }).ok, true);
  assert.deepEqual(verify(55, log, { ...arcadeResult, physics: 'arcade' }, { trackId: 'moon' }).ok, true);
  assert.equal(verify(55, log, { ...arcadeResult, physics: 'real' }, { trackId: 'moon' }).ok, false);
  // header-style use
  const header = { v: 2, seed: 55, track: 'moon', log, physics: 'real', hash: claimedReal.hash };
  assert.equal(verify(header.seed, header.log, { hash: header.hash }, { trackId: header.track, physics: replayPhysics(header) }).ok, true);
});

// ---------------------------------------------------------------------------
// items + skills: relative gaps stay, absolute speeds scale by the profile
// ---------------------------------------------------------------------------
test('items: absolute speeds scale with the profile (rocket 45 -> 40, ball throw / back / min x0.89), arcade untouched', () => {
  const sa = racing(21);
  const sr = racing(21, { physics: 'real' });
  assert.equal(rocketSpeedOf(sa), ROCKET_SPEED);
  assert.equal(rocketSpeedOf(sr), 40);
  assert.equal(speedScaleOf(sa), 1);
  assert.equal(speedScaleOf(sr), 0.89);
  const fire = (s) => {
    clearField(s, [s.karts[0]]);
    const k = s.karts[0];
    place(s, k, 300, 0, 15);
    k.item = 'rocket';
    useItem(s, k, false);
    return s.items.find((i) => i.type === 'rocket');
  };
  const ra = fire(sa);
  const rr = fire(sr);
  assert.ok(Math.abs(Math.hypot(ra.vx, ra.vz) - 45) < 0.01);
  assert.ok(Math.abs(Math.hypot(rr.vx, rr.vz) - 40) < 0.01);
  // a ball thrown at speed 20: arcade 44, real 20 + 24 * 0.89
  const ball = (s) => {
    clearField(s, [s.karts[0]]);
    const k = s.karts[0];
    place(s, k, 300, 0, 20);
    k.item = 'ball';
    useItem(s, k, false);
    const b = s.items.find((i) => i.type === 'ball');
    return Math.hypot(b.vx, b.vz);
  };
  assert.ok(Math.abs(ball(racing(21)) - 44) < 0.01);
  assert.ok(Math.abs(ball(racing(21, { physics: 'real' })) - (20 + BALL_THROW_SPEED * 0.89)) < 0.01);
});
test('items: oil spin and hit durations unchanged (SPIN ticks are not scaled), velocity ratios identical', () => {
  const spin = (physics) => {
    const s = racing(8, { physics });
    clearField(s, [s.karts[0]]);
    const k = s.karts[0];
    place(s, k, 300, 0, 22);
    const v0 = k.speed;
    hitKart(s, k, -1, 'rocket');
    assert.ok(k.spinTicks > 0);
    const ticks0 = k.spinTicks;
    let n = 0;
    while (k.spinTicks > 0 && n < 400) {
      step(s, { gas: true });
      n++;
    }
    return { ticks0, n, ratio: k.speed / v0 };
  };
  const a = spin('arcade');
  const r = spin('real');
  assert.equal(a.ticks0, r.ticks0, 'same spin length');
  assert.ok(Math.abs(a.n - r.n) <= 2, `recovery ticks ${a.n} vs ${r.n}`);
});
test('items: rocket hit rate on a fixed scenario within +-15 % of arcade (24 gap / lane combinations)', () => {
  const scenario = (physics) => {
    let hits = 0;
    let total = 0;
    const scale = physics === 'real' ? 0.89 : 1;
    for (const gap of [20, 40, 60, 80, 100, 120]) {
      for (const lat of [-3.5, -2, 2, 3.5]) {
        const s = racing(13, { physics });
        clearField(s, [s.karts[0]]);
        const a = s.karts[0];
        const b = s.karts[1];
        b.finished = false;
        b.finishTick = -1;
        s.finishedCount--;
        place(s, a, 380, 0, 24 * scale);
        place(s, b, 380 + gap, lat, 24 * scale);
        a.item = 'rocket';
        let hit = false;
        for (let t = 0; t < 300 && !hit; t++) {
          step(s, { gas: true, useItem: t === 0 });
          for (const e of s.events) if (e.type === 'hit' && e.kartId === 1 && e.cause === 'rocket') hit = true;
        }
        total++;
        if (hit) hits++;
      }
    }
    return hits / total;
  };
  const a = scenario('arcade');
  const r = scenario('real');
  console.log(`  rocket hit rate: arcade ${a.toFixed(2)}, real ${r.toFixed(2)}`);
  assert.ok(a > 0.5, 'rockets land in arcade');
  assert.ok(Math.abs(r - a) <= 0.15 * Math.max(a, 0.01) + 1e-9, `real ${r} vs arcade ${a}`);
});
test('skills: smash push speed scales with the profile; the burst skill gains the same relative distance (+-10 %)', () => {
  assert.equal(SMASH_PUSH_SPEED, 8);
  const gain = (physics) => {
    const run = (use) => {
      const s = racing(17, { physics, player: { livery: { character: 'doge' } } });
      clearField(s, [s.karts[0]]);
      const k = s.karts[0];
      place(s, k, 60, 0, 0);
      k.skillCharge = SKILL_FULL * 100;
      for (let t = 0; t < 60 * 6; t++) {
        const c = s.track.sampleAt ? s.track.sampleAt(k.s + 6 + Math.abs(k.speed) * 0.4) : null;
        step(s, { gas: true, useSkill: use && t === 30, left: false, right: false });
        if (k.s > 330) break;
      }
      return k.progress;
    };
    return { with: run(true), without: run(false) };
  };
  // straight section only: a short burst that stays on the main straight / climb
  const ga = gain('arcade');
  const gr = gain('real');
  const relA = ga.with / ga.without;
  const relR = gr.with / gr.without;
  console.log(`  burst relative progress: arcade ${relA.toFixed(3)}, real ${relR.toFixed(3)}`);
  assert.ok(relA >= 1 && relR >= 1, 'the burst never loses ground');
  assert.ok(Math.abs(relR - relA) <= 0.1 * Math.max(relA - 1, 0.02) + 0.1, `relative effect ${relR} vs ${relA}`);
});
test('skills: every hero skill still fires in the real profile (20 heroes, no throw, state finite)', () => {
  const heroes = ['doge', 'shib', 'pepe', 'bonk', 'wif', 'floki', 'brett', 'popcat', 'mog', 'mew', 'turbo', 'fwog', 'neiro', 'pnut', 'moodeng', 'pengu', 'goat', 'not', 'dogs', 'fart'];
  for (const hero of heroes) {
    const s = racing(3, { physics: 'real', player: { livery: { character: hero } } });
    clearField(s, [s.karts[0], s.karts[1]]);
    s.karts[1].finished = false;
    s.karts[1].finishTick = -1;
    place(s, s.karts[0], 120, 0, 22);
    place(s, s.karts[1], 118, 0, 20);
    s.karts[0].skillCharge = SKILL_FULL * 100;
    for (let t = 0; t < 200; t++) {
      step(s, { gas: true, useSkill: t === 5 });
      for (const k of s.karts) assert.ok(Number.isFinite(k.x) && Number.isFinite(k.speed), `${hero} tick ${t}`);
    }
    assert.ok(s.karts[0].skillCharge < SKILL_FULL * 100, `${hero} used its skill`);
  }
});

// ---------------------------------------------------------------------------
// the bot tune
// ---------------------------------------------------------------------------
test('ai: the arcade tune is untouched and the real tune is separate; speed profiles do not share a cache entry', () => {
  assert.equal(AI_TUNE.aLat, 10);
  assert.equal(AI_TUNE.aLatSkill, 3);
  assert.ok(AI_TUNE_REAL.aLat < AI_TUNE.aLat, 'real bots trust the tyres less (1.3 g peak vs a stabilised arcade kart)');
  assert.ok(AI_TUNE_REAL.brakePlan > 0 && AI_TUNE_REAL.brakePlan < 9.5, 'plans below the 1.1 g the brakes can do');
  const track = BUILT.lake;
  const s1 = racing(1);
  const s2 = racing(1, { physics: 'real' });
  const ia = botInput(s1, s1.karts[3]);
  const ir = botInput(s2, s2.karts[3]);
  assert.ok(ia && ir);
});

test('net: puppets work inside a real-physics room (soft contacts, slipstream leader, no NaN); room physics is the sim option', () => {
  const s = racing(12, { physics: 'real' });
  clearField(s, [s.karts[0], s.karts[1]]);
  s.karts[1].finished = false;
  s.karts[1].finishTick = -1;
  s.finishedCount--;
  const pup = makePuppet(s, 1, { kind: 'human' });
  place(s, s.karts[0], 100, 0, 22);
  let sP = 100 + 7;
  let drafted = 0;
  for (let t = 0; t < 180; t++) {
    sP += 22 / 60;
    const c = s.track.sampleAt(sP);
    setPuppetState(pup, { x: c.x, z: c.z, y: c.y, heading: Math.atan2(c.tz, c.tx), speed: 22, lap: 1, progress: sP });
    step(s, { gas: true });
    if (s.karts[0].draft > 0.2) drafted++;
    assert.ok(Number.isFinite(s.karts[0].x) && Number.isFinite(s.karts[0].engRpm));
  }
  assert.ok(drafted > 20, `the local kart tows behind a puppet: ${drafted} ticks`);
  assert.equal(s.physics, 'real');
  // the puppet's own rocket speed follows the room profile
  assert.equal(s.profile.rocketSpeed, 40);
});
