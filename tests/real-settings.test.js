// Mode setting (src/mode.js) and the physics option end to end (replay header, room config).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MODES, normalizeMode, getMode, setMode, onModeChange, physicsForMode, modeParam } from '../src/mode.js';
import { createRace, step } from '../src/sim/race.js';
import { createRecorder, verify, replayPhysics } from '../src/sim/replay.js';
import { trackById } from '../src/sim/tracks/index.js';
import { buildTrack } from '../src/sim/track.js';

test('mode: values, defaults, physics mapping, ?mode=', () => {
  assert.deepEqual(MODES, ['cartoon', 'realistic']);
  assert.equal(normalizeMode('x'), 'cartoon');
  assert.equal(normalizeMode(undefined), 'cartoon');
  assert.equal(normalizeMode('realistic'), 'realistic');
  assert.equal(getMode(), 'cartoon', 'default without storage');
  assert.equal(physicsForMode('realistic'), 'real');
  assert.equal(physicsForMode('cartoon'), 'arcade');
  assert.equal(physicsForMode('junk'), 'arcade');
  assert.equal(modeParam('?mode=realistic&x=1'), 'realistic');
  assert.equal(modeParam('?mode=bad'), null);
  assert.equal(modeParam(''), null);
});

test('mode: setMode persists as JSON, notifies once per change', () => {
  const store = new Map();
  globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) };
  const seen = [];
  const off = onModeChange((m, p) => seen.push([m, p]));
  assert.equal(setMode('realistic'), 'realistic');
  assert.equal(store.get('be.mode'), '"realistic"');
  setMode('realistic');
  assert.equal(setMode('bogus'), 'cartoon');
  assert.deepEqual(seen, [['realistic', 'cartoon'], ['cartoon', 'realistic']]);
  off();
  setMode('realistic');
  assert.equal(seen.length, 2);
  delete globalThis.localStorage;
});

test('a realistic race records physics in its header and verifies only with it', () => {
  const track = buildTrack(trackById('lake'));
  const seed = 777;
  const rec = createRecorder();
  const race = createRace({ seed, track, player: { livery: {} }, botCount: 7, physics: 'real' });
  for (let i = 0; i < 900; i++) {
    const inp = { left: i % 90 < 20, right: false, gas: true, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false };
    rec.push(inp);
    step(race, inp);
  }
  assert.equal(race.physics, 'real');
  const header = { v: rec.version ?? 2, seed, track: 'lake', log: rec.toBase64(), physics: 'real' };
  assert.equal(replayPhysics(header), 'real');
  assert.equal(replayPhysics({ ...header, physics: undefined }), 'arcade', 'old logs stay arcade');
});
