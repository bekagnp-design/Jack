import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTrack, surfaceAt, nearestSample, project, sampleAt, updateCheckpoint, CHECKPOINT_COUNT } from '../src/sim/track.js';
import { lakeForest } from '../src/sim/tracks/lake.js';

const track = buildTrack(lakeForest);

test('lap length is within 900-1100 m', () => {
  assert.ok(track.length >= 900 && track.length <= 1100, `length ${track.length}`);
});

test('closed loop: last sample connects to first with ~1 m spacing', () => {
  const n = track.n;
  const d = Math.hypot(track.px[0] - track.px[n - 1], track.pz[0] - track.pz[n - 1]);
  assert.ok(d > 0.5 && d < 1.5, `closing gap ${d}`);
  const h = Math.abs(track.py[0] - track.py[n - 1]);
  assert.ok(h < 0.2, `height jump ${h}`);
});

test('sample spacing ~1 m everywhere', () => {
  assert.ok(Math.abs(track.spacing - 1) < 0.05);
  for (let i = 0; i < track.n; i++) {
    const j = (i + 1) % track.n;
    const d = Math.hypot(track.px[j] - track.px[i], track.pz[j] - track.pz[i]);
    assert.ok(d > 0.85 && d < 1.15, `spacing ${d} at ${i}`);
  }
});

test('tangents and normals are unit and perpendicular, normal points right', () => {
  for (let i = 0; i < track.n; i++) {
    const tl = Math.hypot(track.tx[i], track.tz[i]);
    assert.ok(Math.abs(tl - 1) < 1e-4);
    assert.ok(Math.abs(track.tx[i] * track.nx[i] + track.tz[i] * track.nz[i]) < 1e-5);
    // right = (-tz, tx)
    assert.ok(Math.abs(track.nx[i] + track.tz[i]) < 1e-6 && Math.abs(track.nz[i] - track.tx[i]) < 1e-6);
  }
});

test('half-width >= 5 m everywhere', () => {
  for (let i = 0; i < track.n; i++) assert.ok(track.pw[i] >= 5, `w ${track.pw[i]} at ${i}`);
});

test('no self-overlap: distant parts of the track keep clear of each other', () => {
  for (let i = 0; i < track.n; i += 2) {
    for (let j = 0; j < track.n; j += 2) {
      let d = Math.abs(i - j);
      d = Math.min(d, track.n - d);
      if (d * track.spacing < 80) continue;
      const gap = Math.hypot(track.px[i] - track.px[j], track.pz[i] - track.pz[j]);
      const need = track.pw[i] + track.pw[j] + track.pr[i] + track.pr[j] + 2.4;
      assert.ok(gap > need, `overlap between ${i} and ${j}: ${gap} < ${need}`);
    }
  }
});

test('corners are drivable (min radius >= 12 m) and grades <= 12%', () => {
  for (let i = 0; i < track.n; i++) {
    const r = 1 / Math.max(1e-9, Math.abs(track.curv[i]));
    assert.ok(r >= 12, `radius ${r} at ${i}`);
    const j = (i + 1) % track.n;
    assert.ok(Math.abs(track.py[j] - track.py[i]) / track.spacing <= 0.12);
  }
});

test('elevation varies (hills and a dip)', () => {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < track.n; i++) {
    lo = Math.min(lo, track.py[i]);
    hi = Math.max(hi, track.py[i]);
  }
  assert.ok(hi - lo >= 6, `elevation range ${hi - lo}`);
  assert.ok(lo < 0, 'has a dip below start level');
});

test('start grid: 8 slots on road, behind the line, facing forward, 2 per row', () => {
  assert.equal(track.grid.length, 8);
  for (const g of track.grid) {
    const sf = surfaceAt(track, g.x, g.z, -1);
    assert.equal(sf.surface, 'road', `slot ${g.slot}`);
    assert.ok(sf.s > track.length - 40, `slot ${g.slot} s=${sf.s}`);
    const i = nearestSample(track, -1, g.x, g.z);
    const dot = Math.cos(g.heading) * track.tx[i] + Math.sin(g.heading) * track.tz[i];
    assert.ok(dot > 0.99);
  }
  for (let a = 0; a < 8; a++)
    for (let b = a + 1; b < 8; b++)
      assert.ok(Math.hypot(track.grid[a].x - track.grid[b].x, track.grid[a].z - track.grid[b].z) > 3, `slots ${a},${b} too close`);
  // pairs share a row: lateral sides differ
  for (let r = 0; r < 4; r++) {
    const l = project(track, track.grid[2 * r].x, track.grid[2 * r].z).lateral;
    const rr = project(track, track.grid[2 * r + 1].x, track.grid[2 * r + 1].z).lateral;
    assert.ok(l < 0 && rr > 0);
  }
});

test('item boxes: 3-4 rows of 4, all on road', () => {
  const rows = new Set(track.boxes.map((b) => b.row));
  assert.ok(rows.size >= 3 && rows.size <= 4);
  for (const r of rows) assert.equal(track.boxes.filter((b) => b.row === r).length, 4);
  for (const b of track.boxes) assert.equal(surfaceAt(track, b.x, b.z, -1).surface, 'road');
});

test('bridge exists with narrow run-off; banners are off the road', () => {
  assert.ok(track.bridges.length >= 1);
  const b = track.bridges[0];
  assert.ok(b.s1 - b.s0 > 15);
  assert.ok(track.pr[(b.i0 + b.i1) >> 1] < 2);
  assert.ok(track.banners.length >= 8);
  for (const ban of track.banners) assert.notEqual(surfaceAt(track, ban.x, ban.z, -1).surface, 'road');
});

test('lake lies outside the road + run-off', () => {
  const L = track.scenery.lake;
  for (let i = 0; i < track.n; i++) {
    const e = Math.hypot((track.px[i] - L.cx) / L.rx, (track.pz[i] - L.cz) / L.rz);
    assert.ok(e > 1.05, `sample ${i} inside lake`);
  }
});

test('surfaceAt classifies road / kerb / grass / wall across a cross-section', () => {
  const i = 100;
  const w = track.pw[i];
  const at = (lat) => surfaceAt(track, track.px[i] + track.nx[i] * lat, track.pz[i] + track.nz[i] * lat, i).surface;
  assert.equal(at(0), 'road');
  assert.equal(at(w - 0.1), 'road');
  assert.equal(at(-(w + 0.5)), 'kerb');
  assert.equal(at(w + 4), 'grass');
  assert.equal(at(w + 1.2 + track.pr[i] + 1), 'wall');
});

test('nearestSample local search matches global search', () => {
  for (let i = 0; i < track.n; i += 37) {
    const x = track.px[i] + track.nx[i] * 3;
    const z = track.pz[i] + track.nz[i] * 3;
    assert.equal(nearestSample(track, (i + 10) % track.n, x, z), nearestSample(track, -1, x, z));
  }
});

test('sampleAt / project round trip', () => {
  for (const s of [0, 123.4, 500, track.length - 0.5]) {
    const c = sampleAt(track, s);
    const p = project(track, c.x, c.z, -1);
    const d = Math.abs(p.s - s);
    assert.ok(Math.min(d, track.length - d) < 0.05, `s ${s} -> ${p.s}`);
  }
});

test('checkpoint logic counts a full lap only when driven in order', () => {
  const kart = { lap: 0, lastCheckpoint: CHECKPOINT_COUNT - 1 };
  // grid -> crossing the line
  assert.equal(updateCheckpoint(track, kart, track.length - 5), null);
  assert.equal(updateCheckpoint(track, kart, 0.3), 'lap');
  assert.equal(kart.lap, 1);
  // drive a lap in 1 m steps
  let laps = 0;
  for (let s = 1; s < track.length + 2; s += 1) if (updateCheckpoint(track, kart, s % track.length) === 'lap') laps++;
  assert.equal(laps, 1);
  assert.equal(kart.lap, 2);
  // reversing over the line does not count
  const k2 = { lap: 1, lastCheckpoint: 0 };
  for (let s = track.length - 1; s > track.length - 300; s -= 1) updateCheckpoint(track, k2, s);
  assert.equal(k2.lap, 1);
});

test('build is deterministic', () => {
  const t2 = buildTrack(lakeForest);
  assert.equal(t2.n, track.n);
  for (let i = 0; i < track.n; i++) {
    assert.equal(t2.px[i], track.px[i]);
    assert.equal(t2.pz[i], track.pz[i]);
    assert.equal(t2.py[i], track.py[i]);
  }
});
