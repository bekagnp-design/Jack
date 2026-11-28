// Determinism audit tests: forbidden APIs in src/sim, tick-by-tick lockstep of two races,
// independence from module/cache history, replay of a live recorded race, multi-seed sweep.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRace, step, stateHash } from '../src/sim/race.js';
import { botInput } from '../src/sim/ai.js';
import { createRecorder, verify } from '../src/sim/replay.js';
import { buildTrack } from '../src/sim/track.js';
import { lakeForest } from '../src/sim/tracks/lake.js';
import { createRng, hashSeed } from '../src/sim/rng.js';
import { COUNTDOWN_TICKS } from '../src/sim/constants.js';

const SIM_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'sim');

function simFiles(dir = SIM_DIR) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...simFiles(p));
    else if (e.name.endsWith('.js')) out.push(p);
  }
  return out;
}

/** Strip // and /* *\/ comments (good enough for our own sources: no URLs in strings). */
function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test('determinism: src/sim uses no forbidden / engine-dependent APIs', () => {
  const forbidden = [
    /Math\.random/,
    /Date\.now|new Date\b|performance\.now/,
    /Math\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|exp|expm1|log|log2|log10|log1p|pow|hypot|cbrt)\b/,
    /\*\*/, // exponent operator == Math.pow
    /\b(window|document|navigator|localStorage)\.|\b(requestAnimationFrame|setTimeout|setInterval)\s*\(/,
    /\bfor\s*\(\s*(const|let|var)\s+\w+\s+in\b/, // object key order assumptions
    /from\s+['"](?!\.)/, // no imports outside src/sim (render state, three.js, ...)
  ];
  const files = simFiles();
  assert.ok(files.length >= 8);
  for (const f of files) {
    const src = stripComments(fs.readFileSync(f, 'utf8'));
    for (const re of forbidden) {
      const m = src.match(re);
      assert.equal(m, null, `${path.relative(SIM_DIR, f)} uses forbidden ${m && m[0]}`);
    }
  }
});

/** Hash of the complete sim state (every kart / item / box field, positions, rng, events). */
function fullHash(state) {
  let h = 0x811c9dc5;
  const mix = (s) => {
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  };
  const walk = (o) => {
    if (o == null) return mix('~');
    if (typeof o === 'number') return mix(Object.is(o, -0) ? '0' : String(o));
    if (typeof o !== 'object') return mix(String(o));
    if (Array.isArray(o) || ArrayBuffer.isView(o)) {
      mix('[');
      for (const v of o) walk(v);
      return mix(']');
    }
    for (const k of Object.keys(o).sort()) {
      if (k === 'input' || k === 'name') continue; // per-tick input object; display name (cosmetic)
      mix(k);
      walk(o[k]);
    }
  };
  mix(state.tick + state.phase);
  walk(state.karts);
  walk(state.items);
  walk(state.boxes);
  walk(state.positions);
  walk(state.events);
  mix(String(state.rng.getState()));
  return h >>> 0;
}

/** Scripted button masher (own seeded stream; exercises steering, items, walls, spins). */
function masher(seed) {
  const r = createRng(hashSeed(seed) ^ 0xabcdef);
  let cur = { left: false, right: false, useItem: false };
  return () => {
    if (r.next() < 0.05) cur = { left: r.bool(), right: r.bool(), useItem: r.next() < 0.3 };
    return cur;
  };
}

function autopilot(s) {
  const a = botInput(s, s.karts[0]);
  return { left: a.steer < -0.25, right: a.steer > 0.25, useItem: a.useItem };
}

test('determinism: two races with identical inputs match on the full state every tick', () => {
  const livery = { color: '#ff3366', coin: 'PEPU', number: 7 };
  // separate track objects => separate AI caches; the result must not depend on them
  const A = createRace({ seed: 9001, track: buildTrack(lakeForest), player: { livery } });
  const B = createRace({ seed: 9001, track: buildTrack(lakeForest), player: { livery, name: 'other name' } });
  const fa = masher(9001);
  const fb = masher(9001);
  let ticks = 0;
  while (A.phase !== 'finished' && ticks < 60 * 75) {
    step(A, fa());
    step(B, fb());
    ticks++;
    assert.equal(fullHash(A), fullHash(B), `full state diverged at tick ${A.tick}`);
    assert.equal(stateHash(A), stateHash(B), `stateHash diverged at tick ${A.tick}`);
  }
  assert.ok(A.items.length >= 0 && A.tick === B.tick);
});

test('determinism: result does not depend on earlier races in the same process', () => {
  const track = buildTrack(lakeForest);
  const run = (seed) => {
    const s = createRace({ seed, track });
    while (s.phase !== 'finished') step(s, autopilot(s));
    return s.result;
  };
  const cold = run(31337);
  // pollute module scratch objects / AI caches with unrelated races
  for (const sd of [1, 2]) {
    const s = createRace({ seed: sd, track: buildTrack(lakeForest), botCount: 3 });
    const m = masher(sd);
    for (let i = 0; i < 2500; i++) step(s, m());
  }
  const warm = run(31337);
  assert.equal(warm.hash, cold.hash);
  assert.deepEqual(warm.finishTicks, cold.finishTicks);
});

test('replay: verify() reproduces a live recorded race with button input; tampering is detected', () => {
  const track = buildTrack(lakeForest);
  const livery = { color: '#00ff88', coin: 'DOGO', number: 42 };
  const seed = 0x5eed;
  const rec = createRecorder();
  const s = createRace({ seed, track, player: { livery, name: 'Live' } });
  const m = masher(seed);
  while (s.phase !== 'finished') {
    // autopilot for most of the race, mashing for a stretch (walls, spins, items)
    // v2 pedal contract: explicit gas (an auto-gas input cannot round-trip through the log)
    const inp = { ...(s.tick > COUNTDOWN_TICKS + 1200 && s.tick < COUNTDOWN_TICKS + 2400 ? m() : autopilot(s)), gas: true };
    rec.push(inp);
    step(s, inp);
  }
  assert.equal(rec.length, s.tick);
  const ok = verify(seed, rec.toBase64(), s.result, { player: { livery } });
  assert.ok(ok.ok, ok.reason);
  assert.equal(ok.result.hash, s.result.hash);
  assert.deepEqual(ok.result.finishTicks, s.result.finishTicks);
  const bad = rec.toArray();
  for (let i = COUNTDOWN_TICKS + 300; i < COUNTDOWN_TICKS + 420; i++) bad[i] ^= 2;
  assert.equal(verify(seed, bad, s.result, { player: { livery } }).ok, false);
  assert.equal(verify(seed + 1, rec.toArray(), s.result, { player: { livery } }).ok, false);
});

test('sweep: several seeds, idle player -> no NaN, every bot finishes within 240 s', () => {
  const track = buildTrack(lakeForest);
  for (const seed of [11, 222, 3333, 44444]) {
    const s = createRace({ seed, track });
    const idle = { left: false, right: false, useItem: false };
    while (s.phase !== 'finished') {
      step(s, idle);
      if (s.tick % 60 === 0) {
        for (const k of s.karts)
          for (const key of ['x', 'z', 'y', 'heading', 'speed', 'vx', 'vz', 'yawRate', 'progress'])
            assert.ok(Number.isFinite(k[key]), `seed ${seed} tick ${s.tick} kart ${k.id}.${key}=${k[key]}`);
      }
    }
    for (const k of s.karts) {
      if (k.isPlayer) continue;
      assert.ok(k.finished, `seed ${seed}: bot ${k.id} did not finish`);
      assert.ok(k.finishTick - COUNTDOWN_TICKS <= 240 * 60, `seed ${seed}: bot ${k.id} took ${(k.finishTick - COUNTDOWN_TICKS) / 60} s`);
    }
  }
});

test('rng: numeric seeds hash without collisions for fractions / huge values', () => {
  assert.equal(hashSeed(12345), 12345);
  assert.equal(hashSeed(0xffffffff), 0xffffffff);
  assert.equal(hashSeed(-1), 0xffffffff);
  assert.notEqual(hashSeed(1.25), hashSeed(1));
  assert.notEqual(hashSeed(2 ** 40 + 0.5), hashSeed(0));
  assert.notEqual(hashSeed(2 ** 33), hashSeed(0));
  assert.equal(hashSeed(1.25), hashSeed(1.25));
  assert.equal(hashSeed(NaN), hashSeed(NaN));
});
