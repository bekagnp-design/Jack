// ROUND3.md section 3: manual + automatic RESET (lift, drop from 4 m, 1.2 s no control).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRace, step, stateHash } from '../src/sim/race.js';
import { KERB_WIDTH, sampleAt, surfaceAt } from '../src/sim/track.js';
import { hitKart } from '../src/sim/items.js';
import {
  AUTO_RESET_TICKS, RESET_COOLDOWN_TICKS, RESET_DROP_HEIGHT, RESET_GHOST_TICKS, RESET_TOTAL_TICKS, canReset, resetPoint,
} from '../src/sim/reset.js';
import { BUILT, LAKE, clearField, headingError, place, racing } from './round3-helpers.js';
import { TRACKS } from '../src/sim/tracks/index.js';

const GAS = { left: false, right: false, gas: true, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false };
const IDLE = { ...GAS, gas: false };

function onRoad(track, k) {
  const sf = surfaceAt(track, k.x, k.z, k.trackIndex, {});
  return sf.surface === 'road';
}

test('manual reset: lift, drop from 4 m, land on the road facing forward, no progress gain', () => {
  for (const def of TRACKS) {
    const s = racing(3, { track: BUILT[def.id] });
    const k = s.karts[0];
    clearField(s, [k]);
    place(s, k, 300, 0, 25);
    for (let i = 0; i < 60; i++) step(s, GAS); // drive: safe point refreshed
    // shove it onto the grass, turned sideways
    const c = sampleAt(s.track, k.s);
    k.x += c.nx * (s.track.pw[k.trackIndex] + 6);
    k.z += c.nz * (s.track.pw[k.trackIndex] + 6);
    k.heading += 1.7;
    const prog = k.progress;
    const lap = k.lap;
    const cp = k.lastCheckpoint;
    step(s, { ...GAS, reset: true });
    const ev = s.events.find((e) => e.type === 'reset_start');
    assert.ok(ev, `${def.id}: reset_start`);
    assert.equal(ev.auto, false);
    assert.equal(ev.reason, 'manual');
    assert.ok(s.events.some((e) => e.type === 'reset_lift') && s.events.some((e) => e.type === 'reset_drop'));
    const ground = sampleAt(s.track, k.s).y;
    assert.ok(Math.abs(k.y - ground - RESET_DROP_HEIGHT) < 0.2, `${def.id}: starts ~4 m up (${k.y - ground})`);
    assert.equal(k.speed, 0);
    let landed = -1;
    let lastY = k.y;
    let ticks = 1;
    let controlled = false;
    while (k.resetTicks > 0) {
      // input is ignored while resetting
      step(s, { ...GAS, left: true });
      ticks++;
      if (s.events.some((e) => e.type === 'reset_land' && e.kartId === 0)) landed = ticks;
      if (landed < 0) assert.ok(k.y <= lastY + 1e-9, 'falls monotonically');
      lastY = k.y;
      if (k.speed !== 0) controlled = true;
    }
    assert.ok(!controlled, 'no motion during the drop');
    assert.equal(ticks, RESET_TOTAL_TICKS, `${def.id}: 1.2 s without control (trigger tick included)`);
    assert.ok(landed > 40 && landed < 55, `${def.id}: touchdown after the parachute descent (${landed})`);
    assert.equal(k.ghostTicks, RESET_GHOST_TICKS - 1, 'ghost window (timer pass of the landing tick already ran)');
    assert.ok(onRoad(s.track, k), `${def.id}: on the road`);
    assert.ok(Math.abs(headingError(s, k)) < 0.05, `${def.id}: facing forward`);
    assert.ok(k.progress <= prog + 0.01, `${def.id}: no progress gain`);
    assert.equal(k.lap, lap);
    assert.equal(k.lastCheckpoint, cp);
    // drives on
    for (let i = 0; i < 90; i++) step(s, GAS);
    assert.ok(k.speed > 7, `${def.id}: drives away (${k.speed})`);
  }
});

test('manual reset: cooldown blocks a second press for 3 s; not before GO, not when finished', () => {
  const s = racing(4);
  const k = s.karts[0];
  clearField(s, [k]);
  place(s, k, 200, 0, 20);
  step(s, { ...GAS, reset: true });
  assert.equal(k.resetCount, 1);
  let second = -1;
  for (let t = 1; t < RESET_COOLDOWN_TICKS + 30 && second < 0; t++) {
    // press every 10 ticks (edges)
    step(s, { ...GAS, reset: t % 10 === 0 });
    if (s.events.some((e) => e.type === 'reset_start')) second = t;
  }
  assert.ok(second >= RESET_COOLDOWN_TICKS - 1, `second reset only after the cooldown (${second})`);
  // a held button is one press
  const h = racing(4);
  clearField(h, [h.karts[0]]);
  place(h, h.karts[0], 200, 0, 20);
  for (let t = 0; t < 400; t++) step(h, { ...GAS, reset: true });
  assert.equal(h.karts[0].resetCount, 1, 'held reset = one press');
  // countdown
  const c = createRace({ seed: 1, track: LAKE });
  assert.equal(canReset(c, c.karts[0]), false);
  const f = racing(4);
  f.karts[0].finished = true;
  assert.equal(canReset(f, f.karts[0]), false);
});

test('reset point: never ahead of the kart, free spot when another kart is parked there', () => {
  const s = racing(5);
  const [a, b] = s.karts;
  clearField(s, [a, b]);
  place(s, a, 400, 0, 20);
  a.safeS = 450; // ahead: not allowed
  const p = resetPoint(s, a, {});
  assert.ok(p.s <= 400.01, `no gain (${p.s})`);
  place(s, b, 400, 0, 0);
  const q = resetPoint(s, a, {});
  const d = Math.hypot(q.x - b.x, q.z - b.z);
  assert.ok(d >= 2.4, `free spot ${d.toFixed(2)} m from the parked kart`);
});

test('auto-reset: parked against a wall with gas -> reset within 4.2 s (stuck)', () => {
  const s = racing(6);
  const k = s.karts[0];
  clearField(s, [k]);
  place(s, k, 300, 0, 15);
  for (let i = 0; i < 30; i++) step(s, GAS);
  // nose into the outside barrier
  const c = sampleAt(s.track, k.s);
  const w = s.track.pw[k.trackIndex] + KERB_WIDTH + s.track.pr[k.trackIndex] - 1.05;
  k.x = c.x + c.nx * w;
  k.z = c.z + c.nz * w;
  k.heading = Math.atan2(c.nz, c.nx);
  k.vx = 0;
  k.vz = 0;
  k.speed = 0;
  k._ps = 0;
  let t = 0;
  let ev = null;
  for (; t < 300 && !ev; t++) {
    step(s, GAS);
    ev = s.events.find((e) => e.type === 'reset_start');
  }
  assert.ok(ev, 'auto reset fired');
  assert.equal(ev.auto, true);
  assert.equal(ev.reason, 'stuck');
  assert.ok(t <= 252, `within 4.2 s (${t} ticks)`);
});

test('auto-reset: driving the wrong way is reset after ~4 s; standing still without pedal never', () => {
  const s = racing(7);
  const k = s.karts[0];
  clearField(s, [k]);
  place(s, k, 300, 0, 0);
  k.heading += Math.PI;
  let t = 0;
  let ev = null;
  for (; t < 400 && !ev; t++) {
    step(s, { ...GAS, left: false, right: false });
    ev = s.events.find((e) => e.type === 'reset_start');
  }
  assert.ok(ev, 'wrong-way reset fired');
  assert.equal(ev.reason, 'wrong_way');
  assert.ok(t >= AUTO_RESET_TICKS && t <= AUTO_RESET_TICKS + 90, `after ~4 s (${t})`);
  assert.ok(Math.abs(headingError(s, k)) < 0.05, 'facing forward after the reset');
  // idle player: never reset
  const idle = racing(7);
  clearField(idle, [idle.karts[0]]);
  place(idle, idle.karts[0], 300, 0, 0);
  for (let i = 0; i < 900; i++) step(idle, IDLE);
  assert.equal(idle.karts[0].resetCount, 0);
});

test('auto-reset: outside the world bounds -> out within ~1 s', () => {
  const s = racing(8);
  const k = s.karts[0];
  clearField(s, [k]);
  place(s, k, 300, 0, 0);
  // the barriers keep karts inside on today's tracks: shrink the world instead
  s.track = { ...s.track, scenery: { ...(s.track.scenery || {}), bounds: { minX: k.x + 50, maxX: k.x + 60, minZ: k.z + 50, maxZ: k.z + 60 } } };
  let t = 0;
  let ev = null;
  for (; t < 120 && !ev; t++) {
    step(s, IDLE);
    ev = s.events.find((e) => e.type === 'reset_start');
  }
  assert.ok(ev && ev.reason === 'out', `out reset (${ev && ev.reason})`);
  assert.ok(t <= 62, `within 1 s (${t})`);
});

test('no hit lands during the reset or the ghost window; no box pickup or collision while hanging', () => {
  const s = racing(9);
  const [a, b] = s.karts;
  clearField(s, [a, b]);
  place(s, a, 300, 0, 20);
  place(s, b, 300, 1.6, 20);
  step(s, { ...GAS, reset: true });
  for (const cause of ['rocket', 'bomb', 'ball', 'skill', 'trap']) assert.equal(hitKart(s, a, cause, 1), false, cause);
  a.item = null;
  while (a.resetTicks > 0) {
    // a box right under the kart and the other kart on top of it
    s.boxes[0].x = a.x;
    s.boxes[0].z = a.z;
    s.boxes[0].activeAtTick = 0;
    b.x = a.x + 0.5;
    b.z = a.z;
    step(s, GAS);
    if (a.resetTicks > 0) assert.equal(a.item, null, 'no pickup while hanging');
    assert.ok(!s.events.some((e) => e.type === 'collide' && (e.a === 0 || e.b === 0) && e.b !== -1), 'no collision');
  }
  assert.ok(a.ghostTicks > 0);
  for (const cause of ['rocket', 'ball', 'skill']) assert.equal(hitKart(s, a, cause, 1), false, `ghost ${cause}`);
  while (a.ghostTicks > 0) step(s, GAS);
  assert.equal(hitKart(s, a, 'rocket', 1), true, 'hittable again');
});

test('determinism with reset inputs: identical tick hashes', () => {
  const A = racing(10);
  const B = racing(10);
  for (let t = 0; t < 1500; t++) {
    const inp = { ...GAS, left: t % 200 < 40, reset: t % 260 === 100 };
    step(A, inp);
    step(B, inp);
    assert.equal(stateHash(A), stateHash(B), `tick ${t}`);
  }
  assert.ok(A.karts[0].resetCount >= 4);
});
