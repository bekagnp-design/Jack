import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createKart,
  stepKart,
  collidePair,
  collideKarts,
  quantizeKart,
  tyreCurve,
  maxSteerAngle,
  KART_COLLIDE_RADIUS,
} from '../src/sim/kart.js';
import { buildTrack, project, surfaceAt, sampleAt } from '../src/sim/track.js';
import { lakeForest } from '../src/sim/tracks/lake.js';
import { createRng } from '../src/sim/rng.js';
import { atan2, angleDiff, clamp, wrapAngle } from '../src/sim/math.js';

const R2D = 180 / Math.PI;

// ---- test tracks -----------------------------------------------------------
function ring(radius, w, r = 10, step = 15, yFn = () => 0) {
  const pts = [];
  for (let a = 0; a < 360; a += step) {
    const t = (a * Math.PI) / 180;
    pts.push({ x: radius * Math.cos(t), z: radius * Math.sin(t), y: yFn(a), w, r });
  }
  return buildTrack({ id: 'ring', name: 'ring', points: pts, startCp: 0 });
}
/** Huge flat area that is all road (half-width 450 m around a 600 m ring). */
const PAD = ring(600, 450);
/** Huge flat area that is all grass (road half-width 0.3 m, 450 m of run-off). */
const GRASS = ring(600, 0.3, 450);
/** Stadium oval with 60 m radius corners, 7 m half-width. */
function oval() {
  const pts = [];
  const Ls = 300;
  const R = 60;
  for (let x = -Ls / 2; x < Ls / 2; x += 50) pts.push({ x, z: -R, y: 0, w: 7 });
  for (let a = -90; a < 90; a += 15) {
    const t = (a * Math.PI) / 180;
    pts.push({ x: Ls / 2 + R * Math.cos(t), z: R * Math.sin(t), y: 0, w: 7 });
  }
  for (let x = Ls / 2; x > -Ls / 2; x -= 50) pts.push({ x, z: R, y: 0, w: 7 });
  for (let a = 90; a < 270; a += 15) {
    const t = (a * Math.PI) / 180;
    pts.push({ x: -Ls / 2 + R * Math.cos(t), z: R * Math.sin(t), y: 0, w: 7 });
  }
  return buildTrack({ id: 'oval', name: 'oval', points: pts, startCp: 0 });
}
const OVAL = oval();
const LAKE = buildTrack(lakeForest);

function padKart(speed = 0, heading = 0) {
  const k = createKart({ id: 0, x: 300, z: 0, y: 0, heading, isPlayer: true });
  k.vx = Math.cos(heading) * speed;
  k.vz = Math.sin(heading) * speed;
  k.speed = speed;
  k._ps = speed;
  return k;
}
function gridKart(track, slot = 0, id = 0) {
  const g = track.grid[slot];
  const k = createKart({ id, x: g.x, z: g.z, y: g.y, heading: g.heading, isPlayer: id === 0 });
  k.trackIndex = g.i;
  return k;
}
function run(k, input, track, ticks, each) {
  for (let i = 0; i < ticks; i++) {
    stepKart(k, typeof input === 'function' ? input(i, k) : input, track);
    if (each) each(k, i);
  }
  return k;
}
/** Simple line-following driver (pure pursuit on the velocity heading). */
function follower(track, maxSteer = 1, gain = 3) {
  return (i, k) => {
    const p = project(track, k.x, k.z, k.trackIndex);
    const c = sampleAt(track, p.s + 5 + Math.abs(k.speed) * 0.45);
    const want = atan2(c.z - k.z, c.x - k.x);
    const vh = k.vx * k.vx + k.vz * k.vz > 4 ? atan2(k.vz, k.vx) : k.heading;
    return { steer: clamp(angleDiff(vh, want) * gain, -maxSteer, maxSteer) };
  };
}
function finite(k) {
  for (const f of ['x', 'y', 'z', 'heading', 'vx', 'vz', 'vy', 'speed', 'yawRate', 'steer', 'slip', 'rpm', 'pitch', 'roll'])
    if (!Number.isFinite(k[f])) return f;
  return null;
}

// ---- tyre / steering helpers -------------------------------------------------
test('tyre curve saturates and falls off gently, odd symmetric', () => {
  assert.equal(tyreCurve(0, 0.1), 0);
  assert.ok(Math.abs(tyreCurve(1, 0.1) - 1) < 1e-12);
  assert.ok(tyreCurve(0.5, 0.1) > 0.7 && tyreCurve(0.5, 0.1) < 1);
  assert.ok(tyreCurve(3, 0.1) < 1 && tyreCurve(3, 0.1) > 0.85);
  assert.equal(tyreCurve(-0.7, 0.1), -tyreCurve(0.7, 0.1));
  assert.ok(maxSteerAngle(0) > maxSteerAngle(15) && maxSteerAngle(15) > maxSteerAngle(30));
});

// ---- longitudinal ----------------------------------------------------------
test('straight-line: top speed 30-33 m/s on road, 0-100 km/h in under 7 s', () => {
  const k = padKart(0, Math.PI / 2);
  let t100 = -1;
  run(k, {}, PAD, 60 * 15, (kk, i) => {
    if (t100 < 0 && kk.speed >= 27.78) t100 = (i + 1) / 60;
  });
  assert.ok(k.speed >= 30 && k.speed <= 33.5, `top speed ${k.speed}`);
  assert.ok(t100 > 0 && t100 < 7, `0-100 ${t100}s`);
  assert.equal(k.surface, 'road');
  assert.ok(Math.abs(k.slip) < 0.01);
  assert.ok(k.rpm > 12000 && k.rpm < 15000, `rpm ${k.rpm}`);
});

test('throttle 0 coasts down; brake input stops the kart', () => {
  const k = padKart(25);
  run(k, { throttle: 0 }, PAD, 120);
  assert.ok(k.speed < 25 && k.speed > 15, `coast ${k.speed}`);
  run(k, { throttle: 0, brake: 1 }, PAD, 240);
  assert.ok(k.speed >= 0 && k.speed < 0.5, `brake ${k.speed}`);
});

test('grass slows: ~60% top speed and strong deceleration', () => {
  const road = run(padKart(0), {}, PAD, 900).speed;
  const g = run(padKart(0), {}, GRASS, 900);
  assert.equal(g.surface, 'grass');
  assert.ok(g.speed / road > 0.5 && g.speed / road < 0.7, `grass ratio ${g.speed / road}`);
  const k = padKart(32);
  run(k, {}, GRASS, 180);
  assert.ok(k.speed < 24, `after 3 s on grass ${k.speed}`);
});

test('effects: boost raises top speed (~42), slow lowers it', () => {
  const b = padKart(0);
  b.boostTicks = 1e9;
  run(b, {}, PAD, 900);
  assert.ok(b.speed > 39 && b.speed < 44, `boost top ${b.speed}`);
  const t = padKart(30);
  t.boostTicks = 96;
  run(t, {}, PAD, 96);
  assert.ok(t.speed > 36, `turbo gain ${t.speed}`);
  const s = padKart(0);
  s.slowTicks = 1e9;
  run(s, {}, PAD, 900);
  assert.ok(s.speed > 15 && s.speed < 26, `slow top ${s.speed}`);
});

// ---- lateral ---------------------------------------------------------------
test('moderate constant steer: stable grip circle, small slip, no spin', () => {
  for (const v0 of [12, 20, 30]) {
    const k = padKart(v0);
    let maxSlip = 0;
    run(k, { steer: 0.5 }, PAD, 240, (kk) => (maxSlip = Math.max(maxSlip, Math.abs(kk.slip))));
    assert.ok(maxSlip < 0.12, `v0 ${v0}: slip ${maxSlip}`);
    assert.ok(k.yawRate > 0.2, `turns right (yaw ${k.yawRate})`);
    const rad = Math.hypot(k.vx, k.vz) / k.yawRate;
    assert.ok(rad > 20 && rad < 150, `radius ${rad}`);
  }
});

test('left steer turns left, right steer turns right (heading convention)', () => {
  const r = run(padKart(15), { right: true }, PAD, 30);
  const l = run(padKart(15), { left: true }, PAD, 30);
  assert.ok(r.heading > 0.1 && l.heading < -0.1, `${r.heading} ${l.heading}`);
  assert.ok(r.steer > 0 && l.steer < 0);
});

test('steering is rate limited', () => {
  const k = padKart(10);
  stepKart(k, { right: true }, PAD);
  assert.ok(k.steer > 0 && k.steer < 0.1, `steer after one tick ${k.steer}`);
  run(k, { right: true }, PAD, 30);
  assert.equal(k.steer, 1);
});

test('powerslide: full lock at speed slides, scrubs speed and recovers on release', () => {
  const k = padKart(31);
  let maxSlip = 0;
  run(k, { right: true }, PAD, 120, (kk) => (maxSlip = Math.max(maxSlip, Math.abs(kk.slip))));
  assert.ok(maxSlip > 0.2 && maxSlip < 1.2, `slide angle ${maxSlip * R2D} deg`);
  assert.ok(k.speed < 24, `scrubbed to ${k.speed}`);
  let rec = -1;
  run(k, {}, PAD, 120, (kk, i) => {
    if (rec < 0 && Math.abs(kk.slip) < 0.05 && Math.abs(kk.yawRate) < 0.15) rec = i;
  });
  assert.ok(rec >= 0 && rec < 90, `recovered after ${rec} ticks`);
});

test('cornering keeps on road at moderate steer (oval, 60 m corners, 2 laps)', () => {
  const k = gridKart(OVAL);
  const drive = follower(OVAL, 0.6);
  const counts = { road: 0, kerb: 0, grass: 0, wall: 0 };
  let walls = 0;
  run(k, drive, OVAL, 60 * 45, (kk) => {
    counts[kk.surface]++;
    if (kk.wallImpact > 0) walls++;
  });
  assert.equal(counts.grass, 0, JSON.stringify(counts));
  assert.equal(walls, 0);
  assert.ok(counts.kerb < counts.road * 0.02, JSON.stringify(counts));
});

test('Lake Forest: a simple driver laps in 33-45 s, mostly on road, no wall hits', () => {
  const k = gridKart(LAKE);
  const drive = follower(LAKE, 1);
  let prevS = project(LAKE, k.x, k.z, k.trackIndex).s;
  const laps = [];
  const counts = { road: 0, kerb: 0, grass: 0, wall: 0 };
  let walls = 0;
  run(k, drive, LAKE, 60 * 125, (kk, i) => {
    const s = project(LAKE, kk.x, kk.z, kk.trackIndex).s;
    if (s - prevS < -LAKE.length / 2) laps.push(i);
    prevS = s;
    counts[kk.surface]++;
    if (kk.wallImpact > 0) walls++;
  });
  assert.ok(laps.length >= 3, `laps ${laps}`);
  const lapTime = (laps[2] - laps[1]) / 60;
  assert.ok(lapTime > 33 && lapTime < 45, `lap ${lapTime}s`);
  assert.equal(walls, 0);
  assert.ok(counts.grass < 0.08 * 60 * 125, JSON.stringify(counts));
});

// ---- walls / height --------------------------------------------------------
test('barrier: kart is kept inside, loses speed and slides along', () => {
  const T = ring(400, 6, 1, 10);
  for (const ang of [10, 30, 60, 90]) {
    const h = Math.PI / 2 - (ang * Math.PI) / 180; // pointing outwards from the tangent
    const k = createKart({ id: 0, x: 400, z: 0, y: 0, heading: h });
    k.vx = 30 * Math.cos(h);
    k.vz = 30 * Math.sin(h);
    k.speed = 30;
    k._ps = 30;
    let hit = false;
    let speedAfter = -1;
    run(k, {}, T, 180, (kk) => {
      const sf = surfaceAt(T, kk.x, kk.z, kk.trackIndex);
      assert.ok(sf.edge <= 0.001, `inside wall by ${sf.edge}`);
      if (kk.wallImpact > 0 && !hit) {
        hit = true;
        speedAfter = Math.hypot(kk.vx, kk.vz);
      }
      assert.equal(finite(kk), null);
    });
    assert.ok(hit, `angle ${ang}: hit`);
    assert.ok(speedAfter < 30, `angle ${ang}: speed after ${speedAfter}`);
    if (ang <= 30) assert.ok(speedAfter > 12, `glancing hit keeps speed: ${speedAfter}`);
  }
});

test('height follows the track; pitch up on climbs; airtime over a sharp crest', () => {
  const hill = ring(500, 8, 10, 5, (a) => (a === 20 ? 6 : 0));
  const k = createKart({ id: 0, x: 500, z: 0, y: 0, heading: Math.PI / 2 });
  k.vz = 32;
  k.speed = 32;
  k._ps = 32;
  const drive = (i, kk) => {
    const p = project(hill, kk.x, kk.z, kk.trackIndex);
    const e = angleDiff(kk.heading, atan2(p.tz, p.tx));
    return { steer: clamp(e * 4 - p.lateral * 0.1, -1, 1) };
  };
  let maxPitch = 0;
  let air = 0;
  let maxY = 0;
  run(k, drive, hill, 600, (kk) => {
    const g = surfaceAt(hill, kk.x, kk.z, kk.trackIndex).height;
    assert.ok(kk.y >= g - 1e-6, 'never below ground');
    if (kk.onGround) assert.ok(kk.y - g < 0.05, 'on the ground when grounded');
    else air++;
    maxPitch = Math.max(maxPitch, kk.pitch);
    maxY = Math.max(maxY, kk.y);
  });
  assert.ok(maxY > 5, `climbed to ${maxY}`);
  assert.ok(maxPitch > 0.05, `pitch ${maxPitch}`);
  assert.ok(air > 10 && air < 150, `air ticks ${air}`);
  assert.ok(k.onGround);
  // smooth Lake Forest profile: no airtime at racing speed
  const lk = gridKart(LAKE);
  let lakeAir = 0;
  run(lk, follower(LAKE), LAKE, 60 * 45, (kk) => {
    if (!kk.onGround) lakeAir++;
  });
  assert.ok(lakeAir < 10, `lake air ${lakeAir}`);
});

// ---- effects ---------------------------------------------------------------
test('spin-out: one full controlled turn, no control, speed lost, then drives on', () => {
  const k = padKart(30);
  const h0 = k.heading;
  k.spinTicks = 72;
  let total = 0;
  let prev = k.heading;
  for (let i = 0; i < 72; i++) {
    stepKart(k, { right: true }, PAD);
    total += wrapAngle(k.heading - prev);
    prev = k.heading;
    k.spinTicks--; // race.js decrements timers after stepKart
  }
  assert.ok(Math.abs(Math.abs(total) - 2 * Math.PI) < 1e-3, `rotated ${total}`);
  assert.ok(Math.abs(angleDiff(h0, k.heading)) < 1e-3);
  assert.ok(k.speed < 24 && k.speed > 10, `speed after spin ${k.speed}`);
  assert.equal(k.steer, 0);
  run(k, {}, PAD, 60);
  assert.ok(k.speed > 20 && Math.abs(k.slip) < 0.05);
});

test('external speed edits (items: speed *= 0.3) rescale the velocity', () => {
  const k = run(padKart(30), {}, PAD, 5);
  k.speed *= 0.3;
  stepKart(k, {}, PAD);
  const v = Math.hypot(k.vx, k.vz);
  assert.ok(v > 8 && v < 10.5, `velocity ${v}`);
});

// ---- kart vs kart ----------------------------------------------------------
test('collidePair: separates, conserves momentum, reports closing speed', () => {
  const a = padKart(20);
  const b = padKart(10);
  b.x = a.x + 1.2;
  const pxBefore = a.vx + b.vx;
  const imp = collidePair(a, b);
  assert.ok(imp > 9 && imp < 11, `closing ${imp}`);
  assert.ok(Math.abs(a.vx + b.vx - pxBefore) < 1e-5, 'momentum');
  assert.ok(b.vx > a.vx, 'separating after impact');
  assert.ok(b.x - a.x >= 2 * KART_COLLIDE_RADIUS - 1e-5);
  assert.ok(b.speed > 10 && a.speed < 20, 'rear-ender pushes the front kart');
  // separated karts are untouched
  const c = padKart(5);
  c.x += 10;
  assert.equal(collidePair(a, c), 0);
});

test('collidePair: side swipe induces yaw, coincident karts separate deterministically', () => {
  const a = padKart(25);
  const b = padKart(25, 0.4);
  b.z = a.z + 1.5;
  b.x = a.x + 0.3;
  b.vx = 25;
  b.vz = -6; // drifting into a
  collidePair(a, b);
  assert.ok(a.yawRate !== 0 || b.yawRate !== 0);
  const c = padKart(10);
  const d = padKart(10);
  collidePair(c, d);
  assert.ok(Math.hypot(d.x - c.x, d.z - c.z) >= 2 * KART_COLLIDE_RADIUS - 1e-5);
  assert.equal(finite(c), null);
  assert.equal(finite(d), null);
});

test('collideKarts emits collide events in id order', () => {
  const ks = [padKart(20), padKart(0), padKart(0)];
  ks.forEach((k, i) => (k.id = i));
  ks[1].x = ks[0].x + 1.0;
  ks[2].x = ks[0].x + 50;
  const state = { karts: ks, events: [] };
  collideKarts(state);
  assert.equal(state.events.length, 1);
  assert.deepEqual([state.events[0].a, state.events[0].b], [0, 1]);
  assert.ok(state.events[0].impulse > 15);
});

// ---- determinism / robustness ----------------------------------------------
function randomDrive(seed, ticks, track) {
  const rng = createRng(seed);
  const ks = [0, 1, 2].map((slot) => gridKart(track, slot, slot));
  let inputs = ks.map(() => ({}));
  const drivers = ks.map(() => follower(track, 1));
  for (let t = 0; t < ticks; t++) {
    if (t % 15 === 0)
      inputs = ks.map((k, i) => {
        const r = rng.next();
        if (r < 0.45) return drivers[i](t, k); // sensible driving keeps it moving around the lap
        if (r < 0.6) return { left: true };
        if (r < 0.75) return { right: true };
        if (r < 0.85) return { steer: rng.range(-1, 1), throttle: rng.next(), brake: rng.next() < 0.3 ? 1 : 0 };
        return {};
      });
    for (let i = 0; i < ks.length; i++) {
      const k = ks[i];
      if (rng.next() < 0.002) k.spinTicks = 72;
      if (rng.next() < 0.003) k.boostTicks = 96;
      if (rng.next() < 0.002) k.slowTicks = 60;
      if (rng.next() < 0.002) k.speed *= 0.3;
      stepKart(k, inputs[i], track);
      if (k.spinTicks > 0) k.spinTicks--;
      if (k.boostTicks > 0) k.boostTicks--;
      if (k.slowTicks > 0) k.slowTicks--;
    }
    collideKarts({ karts: ks, events: [] });
  }
  return ks;
}

test('determinism: same inputs twice => bit-identical kart state', () => {
  const a = randomDrive(1234, 3000, LAKE);
  const b = randomDrive(1234, 3000, LAKE);
  for (let i = 0; i < a.length; i++) {
    for (const key of Object.keys(a[i])) {
      const va = a[i][key];
      const vb = b[i][key];
      if (typeof va === 'number') assert.ok(Object.is(va, vb), `kart ${i} ${key}: ${va} vs ${vb}`);
      else assert.deepEqual(va, vb);
    }
  }
  const c = randomDrive(99, 3000, LAKE);
  assert.notEqual(c[0].x, a[0].x);
});

test('state is quantized to 1e-6 after every step', () => {
  const k = run(gridKart(LAKE), follower(LAKE), LAKE, 600);
  for (const f of ['x', 'z', 'y', 'heading', 'vx', 'vz', 'speed', 'yawRate', 'slip', 'rpm']) {
    assert.ok(Math.abs(k[f] * 1e6 - Math.round(k[f] * 1e6)) < 1e-6, f);
  }
  const before = JSON.stringify(k);
  quantizeKart(k);
  assert.equal(JSON.stringify(k), before);
});

test('no NaN / runaway over 10,000 ticks of seeded random inputs and effects', () => {
  const ks = randomDrive(777, 10000, LAKE);
  for (const k of ks) {
    assert.equal(finite(k), null, `kart ${k.id}`);
    assert.ok(Math.abs(k.speed) < 50 && Math.abs(k.yawRate) < 20, `kart ${k.id} speed ${k.speed} yaw ${k.yawRate}`);
    const sf = surfaceAt(LAKE, k.x, k.z, -1);
    assert.ok(sf.edge < 0.5, `kart ${k.id} escaped the track (${sf.edge})`);
  }
});
