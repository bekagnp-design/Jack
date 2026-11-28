import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sin, cos, atan2, atan, wrapAngle, q, PI, ipow } from '../src/sim/math.js';
import { createRng } from '../src/sim/rng.js';
import { createRace, step, snapshot } from '../src/sim/race.js';
import { buildTrack } from '../src/sim/track.js';
import { lakeForest } from '../src/sim/tracks/lake.js';
import { record, verify, encodeLog, decodeLog } from '../src/sim/replay.js';

test('LUT sin/cos accurate to 1e-6', () => {
  for (let a = -20; a < 20; a += 0.0137) {
    assert.ok(Math.abs(sin(a) - Math.sin(a)) < 1e-6, `sin ${a}`);
    assert.ok(Math.abs(cos(a) - Math.cos(a)) < 1e-6, `cos ${a}`);
  }
});

test('atan2 / atan accurate to 1e-9', () => {
  for (let y = -3; y <= 3; y += 0.25)
    for (let x = -3; x <= 3; x += 0.25) {
      if (x === 0 && y === 0) continue;
      assert.ok(Math.abs(atan2(y, x) - Math.atan2(y, x)) < 1e-9, `atan2 ${y},${x}`);
    }
  assert.ok(Math.abs(atan(1e6) - Math.atan(1e6)) < 1e-9);
});

test('wrapAngle / q / ipow', () => {
  assert.ok(Math.abs(wrapAngle(3 * PI) - -PI) < 1e-12);
  assert.ok(wrapAngle(0.5) === 0.5);
  assert.equal(q(1.23456789), 1.234568);
  assert.ok(Object.is(q(-1e-9), 0));
  assert.equal(ipow(1.5, 3), 3.375);
});

test('rng is seeded and reproducible', () => {
  const a = createRng(123);
  const b = createRng(123);
  for (let i = 0; i < 100; i++) assert.equal(a.next(), b.next());
  const c = createRng(124);
  assert.notEqual(createRng(123).next(), c.next());
  const r = createRng('x');
  for (let i = 0; i < 1000; i++) {
    const v = r.int(5);
    assert.ok(v >= 0 && v < 5 && Number.isInteger(v));
    const f = r.range(2, 3);
    assert.ok(f >= 2 && f < 3);
  }
});

test('race: creates 8 karts and runs countdown then racing', () => {
  const track = buildTrack(lakeForest);
  const s = createRace({ seed: 7, track, player: { livery: { color: '#fff', coin: 'PEPU', number: 5 } } });
  assert.equal(s.karts.length, 8);
  assert.equal(s.phase, 'countdown');
  assert.equal(s.karts[0].isPlayer, true);
  for (let i = 0; i < 200; i++) step(s, { left: false, right: false, useItem: false });
  assert.equal(s.phase, 'racing');
  const snap = snapshot(s);
  assert.equal(snap.karts.length, 8);
  assert.ok(snap.karts.some((k) => k.speed > 0));
});

test('replay: same seed + inputs => identical result; log codec round-trips', () => {
  const log = [];
  for (let i = 0; i < 3000; i++) log.push(i % 97 < 10 ? 1 : i % 89 < 8 ? 2 : i % 400 === 0 ? 4 : 0);
  const enc = encodeLog(log);
  assert.deepEqual(Array.from(decodeLog(enc)), log);
  const r1 = record(99, log);
  const r2 = record(99, enc);
  assert.equal(r1.hash, r2.hash);
  assert.deepEqual(r1.finishTicks, r2.finishTicks);
  assert.ok(verify(99, log, r1).ok);
  assert.ok(!verify(99, log, { ...r1, hash: 'deadbeef' }).ok);
});
