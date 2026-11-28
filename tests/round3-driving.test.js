// ROUND3.md section 2: gas / brake / coast / engine braking / reverse / hop + drift.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KART_PARAMS, REVERSE_DELAY_TICKS, stepKart } from '../src/sim/kart.js';
import { createRace, step } from '../src/sim/race.js';
import { COUNTDOWN_TICKS } from '../src/sim/constants.js';
import { LAKE, PAD, padKart } from './round3-helpers.js';

const DT = 1 / 60;
function run(k, input, n) {
  for (let i = 0; i < n; i++) stepKart(k, typeof input === 'function' ? input(i, k) : input, PAD, DT);
  return k;
}

test('gas from standstill: 0 -> 20 m/s in 2.6-3.4 s, top speed ~33 m/s (same as auto-gas)', () => {
  const k = padKart(0);
  let t20 = -1;
  for (let i = 0; i < 1200; i++) {
    stepKart(k, { gas: true }, PAD, DT);
    if (t20 < 0 && k.speed >= 20) t20 = (i + 1) / 60;
  }
  assert.ok(t20 >= 2.6 && t20 <= 3.4, `0-20 in ${t20} s`);
  assert.ok(k.speed > 31 && k.speed < 34.5, `top ${k.speed}`);
  assert.equal(k.gas, true);
  const auto = run(padKart(0), { left: false, right: false }, 1200);
  assert.ok(Math.abs(auto.speed - k.speed) < 0.2, 'auto-gas (gas undefined) == gas held');
});

test('coast: engine braking 30 -> 16-22 m/s in 3 s, never a dead stop above 2 m/s', () => {
  assert.equal(KART_PARAMS.engineBrake, 420);
  const k = run(padKart(30), { gas: false }, 180);
  assert.ok(k.speed >= 16 && k.speed <= 22, `coast 3 s: ${k.speed}`);
  assert.equal(k.gas, false);
  assert.equal(k.brake, 0, 'no brake light while coasting');
  // still rolling after 6 s
  run(k, { gas: false }, 180);
  assert.ok(k.speed > 2, `still rolling ${k.speed}`);
});

test('brake: 30 -> 0 in 2.2-3.2 s with the brake light on; gas + brake = brake wins', () => {
  const k = padKart(30);
  let t0 = -1;
  let light = true;
  for (let i = 0; i < 300 && t0 < 0; i++) {
    stepKart(k, { gas: false, brake: true }, PAD, DT);
    if (k.speed > 1 && !(k.brake > 0)) light = false;
    if (k.speed < 0.3) t0 = (i + 1) / 60;
  }
  assert.ok(t0 >= 2.2 && t0 <= 3.2, `30 -> 0 in ${t0} s`);
  assert.ok(light, 'brake light while braking');
  const both = padKart(30);
  stepKart(both, { gas: true, brake: true, left: false, right: false }, PAD, DT);
  assert.equal(both.throttle, 0, 'no drive with both pedals');
  assert.ok(both.brake >= 1);
  const a = run(padKart(30), { gas: true, brake: true }, 60);
  const b = run(padKart(30), { gas: false, brake: true }, 60);
  assert.ok(Math.abs(a.speed - b.speed) < 0.5, 'gas + brake decelerates like brake alone');
});

test('reverse: brake at standstill reverses after the delay, top 7 m/s; gas drives forward again', () => {
  const k = padKart(0);
  let at = -1;
  for (let i = 0; i < 600; i++) {
    stepKart(k, { gas: false, brake: true }, PAD, DT);
    if (at < 0 && k.reverse) at = i + 1;
  }
  assert.equal(at, REVERSE_DELAY_TICKS, `reverse engaged at tick ${at}`);
  assert.ok(k.speed < -6 && k.speed > -(KART_PARAMS.reverseTop + 0.3), `reverse top ${k.speed}`);
  // gas: brakes the backward roll, then drives forward without delay
  stepKart(k, { gas: true, brake: false }, PAD, DT);
  assert.equal(k.reverse, false);
  run(k, { gas: true }, 150);
  assert.ok(k.speed > 8, `forward again ${k.speed}`);
  // reverse steering: same wheel, the kart backs the other way (bicycle model)
  const r = padKart(0);
  run(r, { gas: false, brake: true }, 90);
  const h0 = r.heading;
  run(r, { gas: false, brake: true, left: true }, 60);
  assert.ok(r.heading > h0 + 0.05, 'steering left while reversing swings the nose right (heading +)');
});

test('pedal aids: autoLift/steerBrake halved for an explicit gas boolean, unchanged for legacy', () => {
  assert.equal(KART_PARAMS.manualAidScale, 0.5);
  const legacy = padKart(30);
  const pedal = padKart(30);
  for (let i = 0; i < 40; i++) {
    stepKart(legacy, { left: true }, PAD, DT);
    stepKart(pedal, { left: true, gas: true }, PAD, DT);
  }
  assert.ok(pedal.brake < legacy.brake, `steer-brake aid ${pedal.brake} < ${legacy.brake}`);
  assert.ok(pedal.throttle > legacy.throttle, 'less auto-lift for pedal drivers');
});

test('hop + drift: brake edge with gas + steer above 12 m/s; ends on release with a mini-turbo', () => {
  const k = padKart(24);
  run(k, { gas: true }, 5);
  stepKart(k, { gas: true, brake: true, right: true }, PAD, DT);
  assert.equal(k.drift, 1);
  assert.equal(k.hopTicks, 10);
  assert.equal(k._evHop, 1);
  run(k, { gas: true, brake: true, right: true }, 80);
  assert.equal(k.drift, 1, 'still drifting');
  assert.ok(k.driftTicks >= 80);
  assert.ok(k.speed > 14, `drift keeps speed ${k.speed}`);
  assert.equal(k.brake, 0, 'brake does not brake while drifting');
  let ended = 0;
  for (let i = 0; i < 20 && !ended; i++) {
    stepKart(k, { gas: true }, PAD, DT);
    ended = k._evDriftEnd;
  }
  assert.ok(ended >= 80, 'drift_end after release');
  assert.equal(k.drift, 0);
  assert.ok(k.boostTicks >= 30, `mini-turbo ${k.boostTicks}`);
  // no drift below 12 m/s, without steer, or without gas
  for (const [sp, inp] of [[10, { gas: true, brake: true, right: true }], [24, { gas: true, brake: true }], [24, { gas: false, brake: true, right: true }]]) {
    const n = padKart(sp);
    run(n, { gas: inp.gas }, 3);
    stepKart(n, inp, PAD, DT);
    assert.equal(n.drift, 0, JSON.stringify([sp, inp]));
  }
  // legacy / analog inputs never drift (bots)
  const bot = padKart(24);
  stepKart(bot, { throttle: 1, brake: 0 }, PAD, DT);
  stepKart(bot, { throttle: 1, brake: 1, steer: 1 }, PAD, DT);
  assert.equal(bot.drift, 0);
});

test('grid: karts stand still at GO until gas; auto-gas callers still launch', () => {
  const s = createRace({ seed: 2, track: LAKE, botCount: 0 });
  for (let i = 0; i < COUNTDOWN_TICKS + 60; i++) step(s, { left: false, right: false, gas: false, brake: false, useItem: false });
  assert.ok(Math.abs(s.karts[0].speed) < 0.05, `no gas -> no motion (${s.karts[0].speed})`);
  for (let i = 0; i < 60; i++) step(s, { gas: true });
  assert.ok(s.karts[0].speed > 5);
  const a = createRace({ seed: 2, track: LAKE, botCount: 0 });
  for (let i = 0; i < COUNTDOWN_TICKS + 60; i++) step(a, { left: false, right: false, useItem: false });
  assert.ok(a.karts[0].speed > 5, 'missing gas = auto-gas');
});

test('rocket start: a gas press just before GO boosts, holding through the countdown does not', () => {
  const press = createRace({ seed: 2, track: LAKE, botCount: 0 });
  const hold = createRace({ seed: 2, track: LAKE, botCount: 0 });
  let boosted = false;
  let held = false;
  for (let t = 1; t < COUNTDOWN_TICKS + 30; t++) {
    step(press, { gas: t >= COUNTDOWN_TICKS - 10 });
    step(hold, { gas: true });
    if (press.events.some((e) => e.type === 'boost' && e.cause === 'start')) boosted = true;
    if (hold.events.some((e) => e.type === 'boost' && e.cause === 'start')) held = true;
  }
  assert.ok(boosted, 'well-timed press boosts');
  assert.ok(!held, 'holding through gives nothing');
});
