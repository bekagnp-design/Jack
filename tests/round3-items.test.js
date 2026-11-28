// ROUND3.md section 5: the BALL item and the final item table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { step } from '../src/sim/race.js';
import { sampleAt, surfaceAt } from '../src/sim/track.js';
import {
  BALL_ARM_TICKS, BALL_MAX, BALL_SPIN_TICKS, BALL_TTL, explode, itemWeights, rollItem, stepItems, useItem,
} from '../src/sim/items.js';
import { ITEM_TYPES } from '../src/sim/constants.js';
import { clearField, place, racing } from './round3-helpers.js';

const GAS = { left: false, right: false, gas: true, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false };

function arena(n = 2, seed = 21) {
  const s = racing(seed);
  clearField(s, [s.karts[0]]);
  for (let i = 1; i < n; i++) {
    const k = s.karts[i];
    k.finished = false;
    k.finishTick = -1;
    k.item = null;
    k.skillCharge = 0;
    s.finishedCount--;
  }
  return s;
}
/** Advance only the world items (karts frozen). */
function tickItems(s, n = 1) {
  for (let i = 0; i < n; i++) {
    s.tick++;
    s.events.length = 0;
    stepItems(s);
  }
}
const speedOf = (it) => Math.hypot(it.vx, it.vz);

test('weights: six items, sums 1.00 (leader) and 1.20 (last), ball 0.18 everywhere', () => {
  assert.deepEqual(ITEM_TYPES, ['rocket', 'oil', 'turbo', 'shield', 'bomb', 'ball']);
  const sum = (w) => w.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum(itemWeights(0)) - 1) < 1e-9);
  assert.ok(Math.abs(sum(itemWeights(1)) - 1.2) < 1e-9);
  for (const t of [0, 0.5, 1]) assert.equal(itemWeights(t)[5], 0.18);
  // balls do show up in rolls
  const s = racing(1);
  let balls = 0;
  for (let i = 0; i < 2000; i++) if (rollItem(s, s.karts[i % 8]) === 'ball') balls++;
  assert.ok(balls > 200 && balls < 450, `${balls} balls of 2000 rolls`);
});

test('ball: thrown forward from the nose at speed + 24 (26..52), backward at 22 when looking back', () => {
  const s = arena(1);
  const k = s.karts[0];
  place(s, k, 300, 0, 20);
  k.item = 'ball';
  useItem(s, k, false);
  const b = s.items.find((i) => i.type === 'ball');
  assert.ok(Math.abs(speedOf(b) - 44) < 0.01, `forward ${speedOf(b)}`);
  assert.ok(Math.abs(Math.hypot(b.x - k.x, b.z - k.z) - 1.8) < 0.01);
  assert.equal(b.ttl, BALL_TTL);
  assert.equal(b.armTicks, BALL_ARM_TICKS);
  assert.ok(s.events.some((e) => e.type === 'ball_throw' && e.backward === false));
  // standstill: min 26
  k.speed = 0;
  k.item = 'ball';
  useItem(s, k, false);
  assert.ok(Math.abs(speedOf(s.items.at(-1)) - 26) < 0.01);
  // backward
  k.item = 'ball';
  k.speed = 20;
  useItem(s, k, true);
  const back = s.items.at(-1);
  const along = back.vx * Math.cos(k.heading) + back.vz * Math.sin(k.heading);
  assert.ok(Math.abs(along + 22) < 0.01, `backward ${along}`);
  assert.ok(s.events.some((e) => e.type === 'ball_throw' && e.backward === true));
});

test('ball: bounces off the barriers (90 %, never under 16 m/s), stays on the track, gone after 6 s', () => {
  const s = arena(1);
  const k = s.karts[0];
  place(s, k, 300, 0, 10);
  // aim it almost straight at the outside barrier
  const c = sampleAt(s.track, 300);
  k.heading = Math.atan2(c.tz * 0.3 + c.nz, c.tx * 0.3 + c.nx);
  k.item = 'ball';
  useItem(s, k, false);
  const ball = s.items[0];
  k.x += 500; // out of the way
  let bounces = 0;
  let minSp = 99;
  let ticks = 0;
  while (s.items.includes(ball)) {
    const sp0 = speedOf(ball);
    tickItems(s);
    ticks++;
    const ev = s.events.find((e) => e.type === 'ball_bounce');
    if (ev) {
      bounces++;
      assert.ok(Math.abs(speedOf(ball) - Math.max(16, sp0 * 0.9)) < 0.05, 'keeps 90 %');
    }
    minSp = Math.min(minSp, speedOf(ball));
    const sf = surfaceAt(s.track, ball.x, ball.z, ball.trackIndex, {});
    assert.notEqual(sf.surface, 'wall', `inside the barriers (tick ${ticks})`);
  }
  assert.ok(bounces >= 2, `bounced ${bounces}x`);
  assert.ok(minSp >= 16 - 1e-6);
  assert.equal(ticks, BALL_TTL, 'rolls 6 s');
});

test('ball: hits the first kart within 1.5 m (0.9 s spin, x0.6), shield blocks, thrower safe for 30 ticks', () => {
  const s = arena(3);
  const [me, a, b] = s.karts;
  place(s, me, 300, 0, 0);
  place(s, a, 310, 0, 20);
  place(s, b, 314, 0, 20);
  me.item = 'ball';
  useItem(s, me, false);
  let hit = null;
  for (let t = 0; t < 60 && !hit; t++) {
    tickItems(s);
    hit = s.events.find((e) => e.type === 'ball_hit');
  }
  assert.ok(hit, 'ball_hit');
  assert.equal(hit.kartId, a.id);
  assert.equal(hit.by, 0);
  assert.equal(a.spinTicks, BALL_SPIN_TICKS);
  assert.ok(Math.abs(a.speed - 12) < 0.01, `x0.6 (${a.speed})`);
  assert.ok(s.events.some((e) => e.type === 'hit' && e.cause === 'ball'));
  assert.equal(s.items.length, 0, 'the ball is gone');
  assert.equal(b.spinTicks, 0, 'only the first kart');
  // shield blocks, ball gone
  b.shieldTicks = 100;
  me.item = 'ball';
  me.x = b.x - 3 * Math.cos(me.heading);
  me.z = b.z - 3 * Math.sin(me.heading);
  useItem(s, me, false);
  tickItems(s, 5);
  assert.equal(b.spinTicks, 0);
  assert.equal(b.shieldTicks, 0);
  assert.equal(s.items.length, 0);
  // the thrower: safe before BALL_ARM_TICKS, fair game after (the joke)
  const t = arena(1, 22);
  const k = t.karts[0];
  place(t, k, 300, 0, 0);
  k.item = 'ball';
  useItem(t, k, true);
  const ball = t.items[0];
  ball.vx = -ball.vx * 0.001; // creeping
  ball.vz = -ball.vz * 0.001;
  ball.x = k.x;
  ball.z = k.z;
  tickItems(t, BALL_ARM_TICKS - 1);
  assert.equal(k.spinTicks, 0, 'not before arming');
  tickItems(t, 2);
  assert.equal(k.spinTicks, BALL_SPIN_TICKS, 'own ball hits after arming');
});

test('ball: passes through resetting / ghost karts; max 6 on track; a bomb blast pops it', () => {
  const s = arena(2);
  const [me, a] = s.karts;
  place(s, me, 300, 0, 0);
  place(s, a, 305, 0, 0);
  a.ghostTicks = 100;
  me.item = 'ball';
  useItem(s, me, false);
  tickItems(s, 10);
  assert.equal(a.spinTicks, 0, 'ghost kart passed through');
  for (let i = 0; i < 8; i++) {
    me.item = 'ball';
    useItem(s, me, false);
  }
  assert.equal(s.items.filter((i) => i.type === 'ball').length, BALL_MAX);
  const ball = s.items[0];
  const bomb = { id: 999, type: 'bomb', x: ball.x + 1, z: ball.z, owner: 1, armTicks: 0, ttl: 1 };
  explode(s, bomb);
  assert.ok(s.events.some((e) => e.type === 'item_pop' && e.item === ball.id));
  stepItems(s);
  assert.ok(!s.items.includes(ball));
});

test('ball in a live race: a bot throws at the kart ahead and the events flow', () => {
  const s = racing(31);
  let thrown = 0;
  let bounced = 0;
  let hits = 0;
  for (let t = 0; t < 60 * 60; t++) {
    for (const k of s.karts) if (k.item == null && t % 120 === 0) k.item = 'ball';
    step(s, GAS);
    for (const e of s.events) {
      if (e.type === 'ball_throw') thrown++;
      if (e.type === 'ball_bounce') bounced++;
      if (e.type === 'ball_hit') hits++;
    }
  }
  assert.ok(thrown > 20, `thrown ${thrown}`);
  assert.ok(hits > 3, `hits ${hits}`);
  assert.ok(bounced > 0, `bounces ${bounced}`);
});
