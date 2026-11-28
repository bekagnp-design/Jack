// ROUND3.md section 1: input contract, replay byte v2, old (v1) logs, determinism.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRace, step, stateHash, snapshot } from '../src/sim/race.js';
import {
  REPLAY_VERSION, createRecorder, decodeInput, encodeInput, encodeLog, record, replayVersion, verify,
} from '../src/sim/replay.js';
import { TRACKS } from '../src/sim/tracks/index.js';
import { COUNTDOWN_TICKS, EVENT_TYPES, ITEM_CODE, ITEM_TYPES } from '../src/sim/constants.js';
import { BUILT, LAKE, pedalDriver, pedalMasher } from './round3-helpers.js';

test('replay v2: all eight bits round-trip; version constant and header version', () => {
  assert.equal(REPLAY_VERSION, 2);
  assert.equal(createRecorder().version, 2);
  for (let b = 0; b < 256; b++) {
    const d = decodeInput(b);
    assert.deepEqual(Object.keys(d).sort(), ['brake', 'gas', 'left', 'lookBack', 'reset', 'right', 'useItem', 'useSkill']);
    for (const v of Object.values(d)) assert.equal(typeof v, 'boolean');
    assert.equal(encodeInput(d), b);
  }
  assert.deepEqual(decodeInput(0b11110000), { left: false, right: false, useItem: false, lookBack: false, gas: true, brake: true, useSkill: true, reset: true });
  assert.equal(replayVersion({ seed: 1 }), 1);
  assert.equal(replayVersion({ v: 2 }), 2);
  assert.equal(replayVersion(undefined), 1);
});

test('replay v1: bits 4-7 are ignored and the gas is always on (auto-gas)', () => {
  assert.deepEqual(decodeInput(0b0101, 1), { left: true, right: false, useItem: true, lookBack: false, gas: true, brake: false, useSkill: false, reset: false });
  for (let b = 0; b < 256; b++) assert.deepEqual(decodeInput(b, 1), decodeInput(b & 15, 1));
});

test('encodeInput: auto-gas and analog inputs map onto the pedal bits', () => {
  assert.equal(encodeInput({ left: true }), 1 | 16); // gas undefined = auto-gas
  assert.equal(encodeInput({ gas: false }), 0);
  assert.equal(encodeInput({ throttle: 0.2, brake: 0.7 }), 32);
  assert.equal(encodeInput({ throttle: 0.9, brake: 0.2 }), 16);
  assert.equal(encodeInput({ gas: true, brake: true, useSkill: true, reset: true }), 16 | 32 | 64 | 128);
});

test('replay v1: an old-format log still runs a full race with a moving player', () => {
  // old client: steer bits only, auto-accelerate
  const bytes = [];
  for (let i = 0; i < 60 * 240; i++) bytes.push(0);
  const live = createRace({ seed: 9, track: LAKE, laps: 1 });
  let maxSpeed = 0;
  while (live.phase !== 'finished') {
    const k = live.karts[0];
    // the same weaving the log encodes, decoded as v1 (gas on)
    const byte = Math.floor(live.tick / 50) % 2 ? 1 : 2;
    bytes[live.tick] = byte;
    step(live, decodeInput(byte, 1));
    if (k.speed > maxSpeed) maxSpeed = k.speed;
  }
  assert.ok(maxSpeed > 15, `v1 player drives (max ${maxSpeed.toFixed(1)} m/s)`);
  const log = encodeLog(bytes.slice(0, live.tick));
  const res = record(9, log, { trackId: 'lake', laps: 1, version: 1 });
  assert.equal(res.hash, live.result.hash);
  assert.equal(record(9, log, { trackId: 'lake', laps: 1, version: replayVersion({ seed: 9 }) }).hash, res.hash);
  // the same bytes read as v2 mean "gas never pressed": a different race
  assert.notEqual(record(9, log, { trackId: 'lake', laps: 1 }).hash, res.hash);
});

test('replay v2: a live race with pedal / skill / reset / item inputs verifies on every track', () => {
  for (const def of TRACKS) {
    const seed = `r3-${def.id}`;
    const s = createRace({ seed, track: BUILT[def.id], laps: 1, player: { livery: { character: 'bonk', body: 'sofa' } } });
    const rec = createRecorder();
    const mash = pedalMasher(seed);
    const seen = new Set();
    while (s.phase !== 'finished') {
      // drive properly most of the time; mash every button for stretches; brake taps; resets
      const t = s.tick;
      let inp = t % 900 > 700 ? mash() : pedalDriver(s, { brake: t % 240 < 12, reset: t % 1100 === 700 });
      rec.push(inp);
      step(s, inp);
      for (const e of s.events) if (e.kartId === 0 || e.kartId === undefined) seen.add(e.type);
    }
    assert.ok(seen.has('reset_start') && seen.has('reset_land'), `${def.id}: player reset happened`);
    assert.ok(seen.has('skill_use'), `${def.id}: player skill used`);
    assert.ok(seen.has('brake_skid'), `${def.id}: brake_skid seen`);
    const v = verify(seed, rec.toBase64(), s.result, { trackId: def.id, laps: 1, player: { livery: { character: 'bonk', body: 'sofa' } } });
    assert.ok(v.ok, `${def.id}: ${v.reason}`);
    assert.deepEqual(v.result, s.result);
    // another hero = another skill = another race
    const other = record(seed, rec.toBase64(), { trackId: def.id, laps: 1, player: { livery: { character: 'doge', body: 'sofa' } } });
    assert.notEqual(other.hash, s.result.hash, `${def.id}: the hero matters to the sim`);
  }
});

test('determinism: two identical pedal races match tick by tick on every track (stateHash)', () => {
  for (const def of TRACKS) {
    const A = createRace({ seed: 314, track: BUILT[def.id] });
    const B = createRace({ seed: 314, track: BUILT[def.id] });
    const ma = pedalMasher(314);
    const mb = pedalMasher(314);
    for (let t = 0; t < 60 * 45 && A.phase !== 'finished'; t++) {
      const ia = t < 60 * 20 ? pedalDriver(A, { reset: t % 500 === 499 }) : ma();
      const ib = t < 60 * 20 ? pedalDriver(B, { reset: t % 500 === 499 }) : mb();
      step(A, ia);
      step(B, ib);
      assert.equal(stateHash(A), stateHash(B), `${def.id}: diverged at tick ${A.tick}`);
    }
    assert.deepEqual(JSON.parse(JSON.stringify(snapshot(A).karts)), JSON.parse(JSON.stringify(snapshot(B).karts)));
  }
});

test('stateHash: reset, skill charge and skill ticks are part of the hash', () => {
  const mk = () => {
    const s = createRace({ seed: 5, track: LAKE });
    for (let i = 0; i < COUNTDOWN_TICKS + 5; i++) step(s, { gas: true });
    return s;
  };
  const base = stateHash(mk());
  for (const f of ['resetTicks', 'skillCharge', 'skillTicks']) {
    const s = mk();
    s.karts[3][f] += 1000;
    assert.notEqual(stateHash(s), base, f);
  }
});

test('contract data: ball is item 6, new event types are registered, snapshot carries round-3 fields', () => {
  assert.deepEqual(ITEM_TYPES, ['rocket', 'oil', 'turbo', 'shield', 'bomb', 'ball']);
  assert.equal(ITEM_CODE.ball, 6);
  for (const e of ['reset_start', 'reset_lift', 'reset_drop', 'reset_land', 'skill_ready', 'skill_use', 'skill_hit', 'skill_end', 'skill_land',
    'skill_steal', 'item_pop', 'trap_drop', 'hop', 'drift_end', 'ball_throw', 'ball_bounce', 'ball_hit', 'brake_skid']) {
    assert.ok(EVENT_TYPES.includes(e), e);
  }
  const s = createRace({ seed: 1, track: LAKE, player: { livery: { character: 'pepe' } } });
  const k = snapshot(s).karts[0];
  assert.equal(k.hero, 'pepe');
  assert.equal(k.skill, 'tongue_grapple');
  assert.equal(k.skillCharge01, 0.25);
  assert.equal(k.skillReady, false);
  for (const f of ['gas', 'reverse', 'hop', 'hopTicks', 'drift', 'driftTicks', 'resetTicks', 'resetCooldown', 'ghostTicks', 'skillTicks', 'ramTicks', 'tetherTo']) {
    assert.ok(f in k, f);
  }
  assert.equal(k.tetherTo, -1);
});

test('every event the sim emits in full races is a registered EVENT_TYPE', () => {
  const known = new Set(EVENT_TYPES);
  for (const def of TRACKS) {
    const s = createRace({ seed: 77, track: BUILT[def.id], laps: 1 });
    const mash = pedalMasher(77);
    while (s.phase !== 'finished') {
      step(s, s.tick % 600 > 400 ? mash() : pedalDriver(s));
      for (const e of s.events) assert.ok(known.has(e.type), `unknown event ${e.type}`);
    }
  }
});
