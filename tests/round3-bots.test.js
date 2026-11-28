// ROUND3.md sections 2-5 for the bots: pedals (gas / brake), skills, ball, reset, lap
// times, a 100-seed x 3-track robustness sweep and a hero-skill balance check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRace, step } from '../src/sim/race.js';
import { botInput } from '../src/sim/ai.js';
import { sampleAt } from '../src/sim/track.js';
import { KERB_WIDTH } from '../src/sim/track.js';
import { BOT_RESET_STUCK_TICKS } from '../src/sim/reset.js';
import { SKILLS } from '../src/sim/skills.js';
import { TRACKS } from '../src/sim/tracks/index.js';
import { BUILT, clearField, pedalDriver, pedalMasher, place, racing } from './round3-helpers.js';

const IDLE = { left: false, right: false, gas: false, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false };

test('sweep: 100 seeds x 3 tracks (1 lap, v2 pedal players) -> no NaN, no stuck bot, every bot finishes', () => {
  const players = ['pedal', 'idle', 'mash'];
  for (const def of TRACKS) {
    for (let seed = 1; seed <= 100; seed++) {
      const s = createRace({ seed: `${def.id}-${seed}`, track: BUILT[def.id], laps: 1 });
      const kind = players[seed % 3];
      const mash = kind === 'mash' ? pedalMasher(seed) : null;
      const best = s.karts.map(() => -1e9);
      const since = s.karts.map(() => 0);
      while (s.phase !== 'finished' && !s.karts.every((k) => k.isPlayer || k.finished)) {
        step(s, kind === 'pedal' ? pedalDriver(s) : mash ? mash() : IDLE);
        if (s.phase === 'countdown') continue;
        for (const k of s.karts) {
          for (const f of ['x', 'y', 'z', 'heading', 'speed', 'vx', 'vz', 'progress', 'skillCharge'])
            if (!Number.isFinite(k[f])) assert.fail(`${def.id} seed ${seed} tick ${s.tick}: kart ${k.id}.${f}=${k[f]}`);
          if (k.isPlayer || k.finished) continue;
          if (k.progress > best[k.id] + 5) {
            best[k.id] = k.progress;
            since[k.id] = s.tick;
          }
          // 4 s auto-reset + 1.2 s drop + getting going again
          assert.ok(s.tick - since[k.id] < 7 * 60, `${def.id} seed ${seed}: bot ${k.id} stuck at s=${k.s.toFixed(1)}`);
        }
      }
      // (a pedal player that finishes ends the race 10 s later: bots may still be out)
      if (kind !== 'pedal') for (const k of s.karts) if (!k.isPlayer) assert.ok(k.finished, `${def.id} seed ${seed}: bot ${k.id} DNF`);
    }
  }
});

test('bots: flying laps average 36-46 s on every track; bots brake before tight corners', () => {
  for (const def of TRACKS) {
    const laps = [];
    let braked = 0;
    let fast = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const s = createRace({ seed: `lap-${seed}`, track: BUILT[def.id], laps: 3 });
      while (s.phase !== 'finished') {
        step(s, botInput(s, s.karts[0]));
        if (s.phase !== 'racing') continue;
        for (const k of s.karts) {
          if (k.isPlayer || k.finished || k.spinTicks > 0) continue;
          if (k.speed > 20) fast++;
          if (k.speed > 20 && typeof k.input.brake === 'number' && k.input.brake > 0.3) braked++;
        }
      }
      for (const k of s.karts) {
        if (k.isPlayer) continue;
        for (let i = 2; i < k.lapTicks.length; i++) laps.push((k.lapTicks[i] - k.lapTicks[i - 1]) / 60);
      }
    }
    const avg = laps.reduce((a, b) => a + b, 0) / laps.length;
    assert.ok(avg >= 36 && avg <= 46, `${def.id}: average bot lap ${avg.toFixed(2)} s`);
    const inside = laps.filter((x) => x >= 34 && x <= 50).length / laps.length;
    assert.ok(inside >= 0.9, `${def.id}: ${(inside * 100).toFixed(0)} % of laps in 34-50 s`);
    console.log(`${def.id}: avg lap ${avg.toFixed(2)} s, ${(inside * 100).toFixed(0)} % in 34-50 s, brake > 0.3 on ${braked} of ${fast} fast ticks`);
    assert.ok(braked > 100, `${def.id}: bots use the brake (${braked} of ${fast} fast ticks)`);
  }
});

test('bots: use skills, throw balls and press reset when stuck (before the 4 s auto rule)', () => {
  const used = new Set();
  let balls = 0;
  for (const def of TRACKS) {
    const s = createRace({ seed: `use-${def.id}`, track: BUILT[def.id], laps: 2 });
    while (s.phase !== 'finished') {
      step(s, botInput(s, s.karts[0]));
      for (const e of s.events) {
        if (e.type === 'skill_use' && e.kartId !== 0) used.add(e.archetype);
        if (e.type === 'ball_throw' && e.kartId !== 0) balls++;
      }
    }
  }
  assert.ok(used.size >= 4, `archetypes used by bots: ${[...used]}`);
  assert.ok(balls >= 3, `bot balls ${balls}`);
  // a bot nosed into the barrier presses reset after ~150 ticks
  const s = racing(41);
  const bot = s.karts[1];
  clearField(s, [bot]);
  bot.finished = false;
  bot.finishTick = -1;
  place(s, bot, 300, 0, 0);
  const c = sampleAt(s.track, 300);
  const w = s.track.pw[bot.trackIndex] + KERB_WIDTH + s.track.pr[bot.trackIndex] - 1.05;
  bot.x = c.x + c.nx * w;
  bot.z = c.z + c.nz * w;
  bot.heading = Math.atan2(c.nz, c.nx);
  s.karts[0].finished = true;
  let ev = null;
  let t = 0;
  for (; t < 300 && !ev; t++) {
    // pin it: the AI would otherwise reverse out on its own
    bot.x = c.x + c.nx * w;
    bot.z = c.z + c.nz * w;
    bot.vx = 0;
    bot.vz = 0;
    bot.speed = 0;
    bot._ps = 0;
    step(s, IDLE);
    ev = s.events.find((e) => e.type === 'reset_start' && e.kartId === bot.id);
  }
  assert.ok(ev, 'bot reset');
  assert.ok(ev.reason === 'manual' || ev.reason === 'stuck', ev.reason);
  assert.ok(t <= BOT_RESET_STUCK_TICKS + 40, `bot reset after ${t} ticks`);
});

test('balance: every skill archetype as an autopilot hero finishes within a fair place spread', () => {
  // one representative hero per archetype / variant (heroes inside one share all numbers)
  const reps = {};
  for (const sk of Object.values(SKILLS)) {
    const key = sk.archetype === 'smash' || sk.archetype === 'ram' ? `${sk.archetype}/${sk.variant}` : sk.archetype;
    reps[key] ??= sk.hero;
  }
  assert.equal(Object.keys(reps).length, 8);
  const avgPlace = {};
  for (const [key, hero] of Object.entries(reps)) {
    let sum = 0;
    let n = 0;
    for (const def of TRACKS) {
      for (let seed = 1; seed <= 4; seed++) {
        const s = createRace({ seed: `bal${seed}`, track: BUILT[def.id], laps: 2, playerGridSlot: seed % 8, player: { livery: { character: hero } } });
        const p = s.karts[0];
        p.botSkill = 0.75; // the autopilot drives like a good bot
        while (s.phase !== 'finished') step(s, botInput(s, p));
        sum += p.place;
        n++;
      }
    }
    avgPlace[key] = sum / n;
  }
  const v = Object.values(avgPlace);
  const spread = Math.max(...v) - Math.min(...v);
  const txt = Object.entries(avgPlace).map(([k, x]) => `${k} ${x.toFixed(2)}`).join(', ');
  // 12 races per hero: the noise alone is about +-0.6 places; a broken skill shows as > 2.5
  assert.ok(spread <= 2.5, `average place spread ${spread.toFixed(2)}: ${txt}`);
  for (const x of v) assert.ok(x >= 2 && x <= 7, txt);
});
