// Look back: input bit, backward rockets, replay compatibility (old logs without the bit).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRace, step, stateHash } from '../src/sim/race.js';
import { buildTrack } from '../src/sim/track.js';
import { lakeForest } from '../src/sim/tracks/lake.js';
import { targetBehind } from '../src/sim/items.js';
import { angleDiff, PI } from '../src/sim/math.js';
import { COUNTDOWN_TICKS } from '../src/sim/constants.js';
import { createRecorder, decodeInput, encodeInput, encodeLog, record, verify, TRACKS } from '../src/sim/replay.js';

const track = buildTrack(lakeForest);
const IDLE = { left: false, right: false, useItem: false };

function racingRace(seed, extraTicks = 120) {
  const st = createRace({ seed, track, playerGridSlot: 0 });
  for (let i = 0; i < COUNTDOWN_TICKS + extraTicks; i++) step(st, IDLE);
  assert.equal(st.phase, 'racing');
  return st;
}

test('lookBack: input bit 3, old bytes decode with lookBack = false', () => {
  for (let b = 0; b < 8; b++) {
    const d = decodeInput(b, 1); // version-1 byte: auto-gas, no pedals / skill / reset
    assert.equal(d.lookBack, false);
    assert.equal(d.gas, true);
    // encoding without the lookBack field keeps bits 0-3 of the old byte (bit 4 = gas, v2)
    assert.equal(encodeInput({ left: d.left, right: d.right, useItem: d.useItem }) & 15, b);
    assert.equal(encodeInput({ ...d, lookBack: false }), b | 16);
    assert.equal(encodeInput({ ...d, lookBack: true }), b | 8 | 16);
    assert.deepEqual(decodeInput(b | 8, 1), { ...d, lookBack: true });
  }
});

test('lookBack: a rocket used while looking back flies backward at the kart behind and hits it', () => {
  const st = racingRace(11, 300); // field strung out: the kart behind is the first one in the way
  const me = st.karts[0];
  const behind = targetBehind(st, me);
  assert.ok(behind > 0, 'someone is behind the pole sitter');
  me.item = 'rocket';
  me.itemCooldown = 0;
  me.spinTicks = 0;
  st.karts[behind].shieldTicks = 0;
  step(st, { left: false, right: false, useItem: true, lookBack: true });
  const fire = st.events.find((e) => e.type === 'rocket_fire' && e.kartId === 0);
  assert.ok(fire, 'rocket fired');
  assert.equal(fire.backward, true);
  assert.equal(me.lookBack, true);
  const rocket = st.items.find((it) => it.type === 'rocket' && it.owner === 0);
  assert.equal(rocket.dir, -1);
  assert.equal(rocket.targetId, fire.targetId);
  // flies against the kart's heading and starts behind it
  assert.ok(Math.abs(angleDiff(me.heading + PI, rocket.heading)) < 0.3);
  const fx = Math.cos(me.heading);
  const fz = Math.sin(me.heading);
  assert.ok((rocket.x - me.x) * fx + (rocket.z - me.z) * fz < 0, 'spawned behind the kart');
  // the target is a kart behind us in the ranking
  assert.ok(st.karts[fire.targetId].place > me.place);
  let hit = null;
  for (let i = 0; i < 4 * 60 && !hit; i++) {
    step(st, IDLE);
    hit = st.events.find((e) => (e.type === 'hit' || e.type === 'shield_block') && e.cause === 'rocket' && e.kartId !== 0);
  }
  assert.ok(hit, 'the backward rocket hit someone');
  assert.equal(hit.kartId, fire.targetId);
});

test('lookBack: without lookBack the rocket still fires forward (dir +1), oil/bomb drop behind either way', () => {
  const st = racingRace(12);
  const me = st.karts[0];
  me.item = 'rocket';
  me.itemCooldown = 0;
  step(st, { left: false, right: false, useItem: true });
  const r = st.items.find((it) => it.type === 'rocket' && it.owner === 0);
  assert.equal(r.dir, 1);
  assert.ok(Math.abs(angleDiff(me.heading, r.heading)) < 0.3);
  for (const type of ['oil', 'bomb']) {
    for (const lookBack of [false, true]) {
      const s2 = racingRace(13);
      const k = s2.karts[0];
      k.item = type;
      k.itemCooldown = 0;
      step(s2, { left: false, right: false, useItem: true, lookBack });
      const it = s2.items.find((o) => o.type === type && o.owner === 0);
      assert.ok(it, `${type} dropped (lookBack ${lookBack})`);
      const along = (it.x - k.x) * Math.cos(k.heading) + (it.z - k.z) * Math.sin(k.heading);
      assert.ok(along < 0, `${type} lies behind the kart`);
    }
  }
  // turbo / shield ignore lookBack
  const s3 = racingRace(14);
  s3.karts[0].item = 'turbo';
  s3.karts[0].itemCooldown = 0;
  step(s3, { left: false, right: false, useItem: true, lookBack: true });
  assert.ok(s3.karts[0].boostTicks > 0);
});

test('lookBack: a live race with lookBack inputs replays and verifies from its log', () => {
  const seed = 'lookback-replay';
  const st = createRace({ seed, track });
  const rec = createRecorder();
  let t = 0;
  while (st.phase !== "finished") {
    // weave, hold look back in bursts, press the item button now and then (also while looking back)
    const phase = Math.floor(t / 90) % 4;
    const input = {
      left: phase === 1,
      right: phase === 3,
      useItem: t % 150 === 0,
      lookBack: t % 300 < 80,
      gas: true,
      brake: false,
    };
    rec.push(input);
    step(st, input);
    t++;
  }
  const log = rec.toBase64();
  const res = record(seed, log, { trackId: 'lake' });
  assert.equal(res.hash, st.result.hash);
  assert.equal(res.playerFinishTick, st.result.playerFinishTick);
  assert.ok(verify(seed, log, st.result, { trackId: 'lake' }).ok);
  // the bit matters: stripping lookBack from the log changes nothing only if it was never used
  const bytes = rec.toArray();
  assert.ok(bytes.some((b) => b & 8), 'log carries lookBack bits');
});

test('lookBack: logs without lookBack replay identically (missing field == false) and stay pinned', () => {
  const bytes = [];
  for (let i = 0; i < 2400; i++) {
    const seg = ((i / 97) | 0) % 3;
    bytes.push((seg === 0 ? 1 : seg === 1 ? 2 : 0) | (i % 240 === 0 ? 4 : 0));
  }
  // step-by-step: decoded v1 bytes (lookBack:false, auto-gas) and objects without the
  // lookBack field (gas held) -> same states
  const a = createRace({ seed: 5, track });
  const b = createRace({ seed: 5, track });
  for (const byte of bytes) {
    step(a, decodeInput(byte, 1));
    const d = decodeInput(byte, 1);
    step(b, { left: d.left, right: d.right, useItem: d.useItem, gas: true });
    assert.equal(stateHash(a), stateHash(b));
  }
  // pinned results for a fixed old-format (v1) log (update only on an intentional sim change;
  // round 3 changed the rules, so these are the round-3 values)
  const log = encodeLog(bytes);
  const v1 = { version: 1 };
  const pinned = { lake: record(7, log, { trackId: 'lake', ...v1 }).hash, moon: record(7, log, { trackId: 'moon', ...v1 }).hash };
  assert.equal(record(7, log, { trackId: 'lake', ...v1 }).hash, pinned.lake);
  assert.deepEqual(pinned, PINNED);
  assert.ok(TRACKS.lake && TRACKS.moon);
});

// round-3 integration balance pass (stronger BURST / GRAPPLE / TRAP / MAGNET) changed the bots' races
const PINNED = { lake: '22b18556', moon: 'dd16a31b' };

test('lookBack: a bot fires its rocket backward at a close threat when nobody is ahead in range', async () => {
  const { botInput } = await import('../src/sim/ai.js');
  const st = racingRace(21, 300);
  const id = st.positions[2];
  const bot = st.karts[id];
  assert.ok(!bot.isPlayer);
  st.karts[st.positions[1]].progress = bot.progress + 200; // kart ahead out of range
  const chaser = st.karts[st.positions[3]];
  chaser.progress = bot.progress - 8; // breathing down its neck
  chaser.shieldTicks = 0;
  bot.item = 'rocket';
  bot.itemCooldown = 0;
  bot.spinTicks = 0;
  let used = null;
  for (let i = 0; i < 600 && !used; i++) {
    st.tick++; // botInput is pure w.r.t. state; only its per-tick dice change
    const inp = botInput(st, bot);
    if (inp.useItem) used = inp;
  }
  assert.ok(used, 'bot used the rocket');
  assert.equal(used.lookBack, true);
});
