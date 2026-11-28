// Race / AI / items / replay integration tests (headless, Node).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRace, step, snapshot, makeResult, stateHash, kartProgress, estimateFinishTicks, RACE_END_GRACE_TICKS } from '../src/sim/race.js';
import { botInput, trackAI, speedProfile } from '../src/sim/ai.js';
import { rollItem, useItem, stepItems, hitKart, itemWeights, BOMB_RADIUS, BOX_RESPAWN } from '../src/sim/items.js';
import { createRecorder, verify, record, encodeLog, decodeLog } from '../src/sim/replay.js';
import { buildTrack, sampleAt } from '../src/sim/track.js';
import { lakeForest } from '../src/sim/tracks/lake.js';
import { COUNTDOWN_TICKS, ITEM_TYPES, MAX_RACE_TICKS } from '../src/sim/constants.js';

const track = buildTrack(lakeForest);
const IDLE = { left: false, right: false, useItem: false };

/** Player input from the bot brain, reduced to what a phone can send (3 buttons). */
function autopilotButtons(state) {
  const k = state.karts[0];
  const saved = k.botSkill;
  const inp = botInput(state, k);
  k.botSkill = saved;
  return { left: inp.steer < -0.25, right: inp.steer > 0.25, useItem: inp.useItem };
}

/** Full race; the player is driven by the analog autopilot (bot brain). */
function runRace(seed, { buttons = false, recorder = null } = {}) {
  const s = createRace({ seed, track, player: { name: 'Tester', livery: { color: '#123456', coin: 'PEPU', number: 5 } } });
  const counts = {};
  let prevPhase = s.phase;
  const invalid = [];
  while (s.phase !== 'finished') {
    let input;
    if (buttons) input = autopilotButtons(s);
    else {
      const a = botInput(s, s.karts[0]);
      input = { left: a.steer < 0, right: a.steer > 0, steer: a.steer, throttle: a.throttle, useItem: a.useItem };
    }
    // recorded races use the v2 pedal contract: explicit gas (auto-gas cannot round-trip)
    if (recorder) input = { ...input, gas: true, brake: false };
    if (recorder) recorder.push(input);
    step(s, input);
    for (const e of s.events) counts[e.type] = (counts[e.type] || 0) + 1;
    // positions always a permutation of ids, places consistent
    if (s.tick % 61 === 0) {
      const seen = [...s.positions].sort((a, b) => a - b);
      if (seen.join() !== '0,1,2,3,4,5,6,7') invalid.push(`perm@${s.tick}`);
      s.positions.forEach((id, r) => {
        if (s.karts[id].place !== r + 1) invalid.push(`place@${s.tick}`);
      });
    }
    if (prevPhase === 'countdown' && s.phase === 'racing') assert.equal(s.tick, COUNTDOWN_TICKS);
    prevPhase = s.phase;
  }
  return { s, counts, invalid };
}

test('ai: racing line stays on the road and speed profile is sane', () => {
  const ai = trackAI(track);
  for (let i = 0; i < track.n; i++) assert.ok(Math.abs(ai.line[i]) <= track.pw[i], `line ${i}`);
  const prof = speedProfile(track, 12.5, 1.4);
  let min = Infinity;
  for (const v of prof) min = Math.min(min, v);
  assert.ok(min > 8 && min < 20, `slowest corner ${min}`);
  assert.strictEqual(trackAI(track), ai, 'cached');
});

test('ai: botInput is pure (same state -> same input, state untouched)', () => {
  const s = createRace({ seed: 3, track });
  for (let i = 0; i < 400; i++) step(s, IDLE);
  const h = stateHash(s);
  const rngState = s.rng.getState();
  const a = botInput(s, s.karts[2]);
  const b = botInput(s, s.karts[2]);
  assert.deepEqual(a, b);
  assert.equal(stateHash(s), h);
  assert.equal(s.rng.getState(), rngState);
  assert.ok(a.steer >= -1 && a.steer <= 1 && a.throttle >= 0 && a.throttle <= 1);
});

test('race: full headless race with 7 bots finishes in 100-160 s, positions valid, items used', () => {
  const { s, counts, invalid } = runRace(11);
  assert.deepEqual(invalid, []);
  const r = s.result;
  assert.ok(r, 'result');
  const finishTicks = r.finishTicks.filter((t) => t >= 0);
  const winner = Math.min(...finishTicks) / 60;
  assert.ok(winner >= 100 && winner <= 160, `winner time ${winner}s`);
  assert.ok(r.ticks / 60 <= 180, `race end ${r.ticks / 60}s`);
  // ends: all finished, or 10 s after the player finished
  const allDone = s.karts.every((k) => k.finished);
  assert.ok(allDone || r.ticks - r.playerFinishTick === RACE_END_GRACE_TICKS, 'end rule');
  // ranks: finished karts first, by finish tick
  assert.equal(r.order.length, 8);
  assert.deepEqual([...r.order].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
  for (let i = 1; i < r.table.length; i++) assert.ok(r.table[i].finishTick > r.table[i - 1].finishTick || (r.table[i].finishTick === r.table[i - 1].finishTick && r.table[i].id > r.table[i - 1].id));
  assert.equal(r.table[r.playerRank - 1].isPlayer, true);
  // every kart did 3 laps worth of line crossings (or is estimated)
  for (const row of r.table) {
    const k = s.karts[row.id];
    if (!row.estimated) assert.equal(k.lapTicks.length, 4, `${k.name} crossings`);
    assert.ok(row.bestLapTicks > 30 * 60 && row.bestLapTicks < 70 * 60, `${k.name} best lap ${row.bestLapTicks / 60}`);
  }
  // close race: everyone within 40 s of the winner
  const last = Math.max(...r.table.map((t) => t.finishTick)) / 60;
  assert.ok(last - winner < 40, `spread ${last - winner}`);
  // events
  assert.equal(counts.countdown, 4);
  assert.equal(counts.lap, 8 * 3 - (8 - finishTicks.length));
  assert.equal(counts.finish, finishTicks.length);
  assert.ok(counts.item_pickup >= 15, `pickups ${counts.item_pickup}`);
  const fired = (counts.rocket_fire || 0) + (counts.oil_drop || 0) + (counts.bomb_drop || 0) + (counts.turbo || 0) + (counts.shield_on || 0);
  assert.ok(fired >= 12, `items used ${fired}`);
  assert.ok((counts.rocket_fire || 0) >= 1 && (counts.turbo || 0) >= 1, 'rocket + turbo used');
  assert.ok((counts.hit || 0) + (counts.oil_spin || 0) + (counts.shield_block || 0) >= 3, 'items connect');
});

test('race: deterministic (same seed + inputs -> identical result) and seed matters', () => {
  const a = runRace(5).s.result;
  const b = runRace(5).s.result;
  assert.deepEqual(a, b);
  const c = runRace(6).s.result;
  assert.notEqual(a.hash, c.hash);
});

test('replay: verify(seed, log) reproduces the live result exactly', () => {
  const rec = createRecorder();
  const live = runRace(21, { buttons: true, recorder: rec }).s.result;
  assert.equal(rec.length, live.ticks);
  const b64 = rec.toBase64();
  assert.deepEqual(Array.from(decodeLog(b64)), Array.from(rec.toArray()));
  const opts = { player: { name: 'Tester', livery: { color: '#123456', coin: 'PEPU', number: 5 } } };
  const v = verify(21, b64, live, opts);
  assert.equal(v.ok, true, v.reason);
  assert.deepEqual(v.result, live);
  // tampered log -> mismatch
  const bytes = rec.toArray();
  for (let i = 900; i < 1500; i++) bytes[i] = 1; // hold left for 10 s
  const bad = verify(21, encodeLog(bytes), live, opts);
  assert.equal(bad.ok, false);
  // claimed better rank is rejected
  const fake = { ...live, playerRank: Math.max(1, live.playerRank - 1), hash: live.hash };
  if (fake.playerRank !== live.playerRank) assert.equal(verify(21, b64, { playerRank: fake.playerRank }, opts).ok, false);
  assert.equal(record(21, b64, opts).hash, live.hash);
});

test('race: countdown freezes karts and emits 3,2,1,GO', () => {
  const s = createRace({ seed: 1, track });
  const x0 = s.karts.map((k) => k.x);
  const ns = [];
  for (let i = 0; i < COUNTDOWN_TICKS; i++) {
    step(s, { left: true, right: false, useItem: true });
    for (const e of s.events) if (e.type === 'countdown') ns.push(e.n);
    if (s.phase === 'countdown') assert.deepEqual(s.karts.map((k) => k.x), x0);
  }
  assert.deepEqual(ns, [3, 2, 1, 0]);
  assert.equal(s.phase, 'racing');
});

test('race: anti-shortcut progress (no gain for skipped checkpoints or reversing over the line)', () => {
  const L = track.length;
  const cps = track.checkpoints;
  const k = { lap: 1, lastCheckpoint: 0 };
  assert.equal(kartProgress(track, k, 10), 10);
  // reversing back over the line: s jumps to ~L but progress goes slightly negative
  assert.ok(Math.abs(kartProgress(track, k, L - 5) - -5) < 1e-9);
  // cut across to far ahead without passing checkpoint 1: capped near checkpoint 1
  const cap = kartProgress(track, k, cps[3]);
  assert.ok(cap <= cps[1] + L / cps.length / 2 + 1e-9, `cap ${cap}`);
  // on the grid (lap 0, last checkpoint = final one): small negative progress
  const g = { lap: 0, lastCheckpoint: cps.length - 1 };
  const p = kartProgress(track, g, L - 12);
  assert.ok(Math.abs(p - -12) < 1e-9);
});

test('result: unfinished karts get estimated, rank-ordered finish times', () => {
  const s = createRace({ seed: 2, track });
  for (let i = 0; i < 60 * 60; i++) step(s, botInput(s, s.karts[0]));
  const est = estimateFinishTicks(s);
  let prev = 0;
  for (const id of s.positions) {
    assert.ok(est[id] > s.tick && est[id] > prev, 'monotonic');
    prev = est[id];
  }
  const r = makeResult(s);
  assert.ok(r.table.every((row) => row.estimated && row.finishTick > s.tick));
  assert.ok(r.finishTicks.every((t) => t === -1));
});

test('race: ends 10 s after the player finishes if bots are still racing', () => {
  const s = createRace({ seed: 4, track, laps: 1, playerGridSlot: 0 });
  // give the player a big head start: bots spin on the start line
  let done = false;
  while (s.phase !== 'finished') {
    if (s.tick === COUNTDOWN_TICKS + 1) for (const k of s.karts) if (!k.isPlayer) k.spinTicks = 60 * 25;
    step(s, botInput(s, s.karts[0]));
    if (s.playerFinishTick >= 0 && !done) done = true;
  }
  assert.ok(s.playerFinishTick > 0);
  assert.equal(s.result.ticks, s.playerFinishTick + RACE_END_GRACE_TICKS);
  assert.equal(s.result.playerRank, 1);
  assert.ok(s.result.table.slice(1).every((r) => r.estimated));
});

test('items: position-weighted rolls (leaders defensive, back markers attack)', () => {
  const lead = itemWeights(0);
  const back = itemWeights(1);
  const I = (t) => ITEM_TYPES.indexOf(t);
  assert.ok(lead[I('oil')] > back[I('oil')] && lead[I('shield')] > back[I('shield')] && lead[I('bomb')] > back[I('bomb')]);
  assert.ok(back[I('rocket')] > lead[I('rocket')] && back[I('turbo')] > lead[I('turbo')]);
  const s = createRace({ seed: 9, track });
  const tally = (place) => {
    const c = {};
    s.karts[1].place = place;
    for (let i = 0; i < 4000; i++) {
      const it = rollItem(s, s.karts[1]);
      c[it] = (c[it] || 0) + 1;
    }
    return c;
  };
  const a = tally(1);
  const b = tally(8);
  assert.ok(a.oil > b.oil * 2 && b.rocket > a.rocket * 2 && b.turbo > a.turbo * 2);
});

function racingState(seed = 1) {
  const s = createRace({ seed, track });
  for (let i = 0; i < COUNTDOWN_TICKS + 1; i++) step(s, IDLE);
  return s;
}

test('items: rocket homes onto the kart ahead and spins it; shield blocks one hit', () => {
  const s = racingState();
  const ahead = s.karts[s.positions[0]];
  const shooter = s.karts[s.positions[3]];
  shooter.item = 'rocket';
  useItem(s, shooter);
  const rocket = s.items.find((i) => i.type === 'rocket');
  assert.ok(rocket);
  assert.equal(rocket.targetId, s.positions[2]);
  // freeze karts; target 35 m down the track (around the next bend), everyone else away
  const target = s.karts[rocket.targetId];
  for (const o of s.karts) if (o !== target && o !== shooter) o.x += 500;
  const spot = sampleAt(track, shooter.s + 35);
  target.x = spot.x + spot.nx * 2;
  target.z = spot.z + spot.nz * 2;
  let hit = null;
  for (let t = 0; t < 300 && !hit; t++) {
    s.events.length = 0;
    stepItems(s);
    hit = s.events.find((e) => e.type === 'hit');
  }
  assert.ok(hit, 'rocket hit');
  assert.equal(hit.kartId, target.id);
  assert.ok(target.spinTicks > 0);
  // shield
  ahead.shieldTicks = 8 * 60;
  s.events.length = 0;
  assert.equal(hitKart(s, ahead, 'rocket', 3), false);
  assert.equal(ahead.shieldTicks, 0);
  assert.equal(s.events[0].type, 'shield_block');
  assert.equal(hitKart(s, ahead, 'rocket', 3), true);
});

test('items: bomb fuse 1.5 s + 4 m blast, oil spins, turbo boosts, boxes respawn in 4.5 s', () => {
  const s = racingState(2);
  const k = s.karts[1];
  k.item = 'bomb';
  useItem(s, k);
  const bomb = s.items.find((i) => i.type === 'bomb');
  // move every kart away except one victim within 4 m
  for (const o of s.karts) {
    o.x += 500;
  }
  const victim = s.karts[2];
  victim.x = bomb.x + BOMB_RADIUS - 0.5;
  victim.z = bomb.z;
  victim.spinTicks = 0;
  let boom = -1;
  for (let t = 1; t <= 120 && boom < 0; t++) {
    s.events.length = 0;
    stepItems(s);
    if (s.events.some((e) => e.type === 'bomb_explode')) boom = t;
  }
  assert.equal(boom, 90);
  assert.ok(victim.spinTicks > 0);

  // oil
  const s2 = racingState(3);
  const d = s2.karts[4];
  d.item = 'oil';
  useItem(s2, d);
  const oil = s2.items.find((i) => i.type === 'oil');
  const v = s2.karts[5];
  v.x = oil.x;
  v.z = oil.z;
  s2.events.length = 0;
  stepItems(s2);
  assert.ok(s2.events.some((e) => e.type === 'oil_spin' && e.kartId === 5));
  assert.equal(s2.items.filter((i) => i.type === 'oil').length, 0);

  // turbo
  d.item = 'turbo';
  useItem(s2, d);
  assert.equal(d.boostTicks, 90);

  // boxes
  const s3 = racingState(4);
  const box = s3.boxes[0];
  const p = s3.karts[0];
  p.item = null;
  p.x = box.x;
  p.z = box.z;
  step(s3, IDLE);
  assert.ok(box.activeAtTick > s3.tick, 'taken');
  assert.equal(box.activeAtTick - s3.tick, BOX_RESPAWN - 0);
  assert.equal(BOX_RESPAWN, 270);
});

test('snapshot: plain copy, not read back', () => {
  const s = racingState(5);
  const snap = snapshot(s);
  snap.karts[0].x = 9999;
  snap.positions.reverse();
  assert.notEqual(s.karts[0].x, 9999);
  assert.ok(snap.items !== s.items && snap.boxes.length === s.boxes.length);
  assert.ok(MAX_RACE_TICKS > 0);
});
