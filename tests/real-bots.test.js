// REALISM.md 2.5 / 2.8: the bot AI in the real profile. Lap-time ratio vs arcade, no stuck
// bots over 100 seeds x 3 tracks, driving quality (off-track time, self spins, resets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runBotRace, TRACK_IDS, median } from './real-helpers.js';

const between = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v} not in [${lo}, ${hi}]`);

test('bots: lap time of the real profile is +5..+16 % vs arcade (median lap 2 of 5 seeded races per track, same bots)', () => {
  const rows = [];
  for (const id of TRACK_IDS) {
    const lap = { arcade: [], real: [] };
    for (const physics of ['arcade', 'real']) {
      for (let seed = 1; seed <= 5; seed++) {
        const { stats } = runBotRace({ trackId: id, seed, physics, laps: 2 });
        for (const s of stats) if (s.laps[1]) lap[physics].push(s.laps[1]);
      }
    }
    const a = median(lap.arcade);
    const r = median(lap.real);
    rows.push(`  ${id.padEnd(5)} arcade lap2 ${a.toFixed(2)} s   real ${r.toFixed(2)} s   ratio ${(r / a).toFixed(3)}`);
    between(r / a, 1.05, 1.16, `${id} real/arcade lap time`);
  }
  console.log('  --- lap time (bots, items on) ---\n' + rows.join('\n'));
});

test('bots: no stuck bots over 100 seeds x 3 tracks (1 lap, 8 karts, items on): every stall ends in a reset, resets are rare, nobody parks', () => {
  const rows = [];
  for (const id of TRACK_IDS) {
    let botLaps = 0;
    let resets = 0;
    let botsWithReset = 0;
    let spins = 0;
    let off = 0;
    let stallMax = 0;
    let unfinished = 0;
    let worstOff = 0;
    for (let seed = 1; seed <= 100; seed++) {
      const { stats, state } = runBotRace({ trackId: id, seed, physics: 'real', laps: 1 });
      for (const s of stats) {
        botLaps++;
        resets += s.resets;
        if (s.resets) botsWithReset++;
        spins += s.spins;
        off += s.offTicks / 60;
        worstOff = Math.max(worstOff, s.offTicks / 60);
        stallMax = Math.max(stallMax, s.maxStall);
      }
      // the race ends 10 s after the player: karts still racing then are far behind, not parked
      for (const k of state.karts) {
        if (!k.finished) {
          unfinished++;
          assert.ok(k.progress > 0.5 * state.karts[0].progress || k.progress > 100, `${id} seed ${seed} kart ${k.id} is parked (progress ${k.progress})`);
        }
      }
    }
    rows.push(
      `  ${id.padEnd(5)} bot-laps ${botLaps}  resets ${resets} (${((100 * botsWithReset) / botLaps).toFixed(1)} % of bot-laps)  ` +
        `self spins ${spins}  off-track mean ${(off / botLaps).toFixed(2)} s/lap (worst ${worstOff.toFixed(1)} s)  max stall ${stallMax} ticks  unfinished at the end ${unfinished}`,
    );
    assert.ok(stallMax <= 160, `${id}: a bot sat still for ${stallMax} ticks without being reset`);
    assert.ok(botsWithReset / botLaps <= 0.08, `${id}: ${botsWithReset} of ${botLaps} bot-laps needed the reset button`);
    assert.ok(spins / botLaps <= 1 / 3, `${id}: self spins per bot-lap ${spins / botLaps}`);
    assert.ok(off / botLaps < 2, `${id}: mean off-track time ${off / botLaps} s per lap`);
  }
  console.log('  --- bots, real physics, 100 seeds ---\n' + rows.join('\n'));
});

test('bots: a 3-lap race finishes for the player-autopilot and most bots on every track (real), no NaN anywhere', () => {
  for (const id of TRACK_IDS) {
    const { state, stats } = runBotRace({ trackId: id, seed: 7, physics: 'real', laps: 3 });
    assert.equal(state.phase, 'finished');
    assert.ok(state.karts[0].finished, `${id}: the autopilot finished`);
    const fin = state.karts.filter((k) => k.finished).length;
    assert.ok(fin >= 4, `${id}: ${fin} finished`);
    // the race ends 10 s after the player: the slower bots are still racing but nobody is far behind
    const total = state.laps * state.track.length;
    for (const k of state.karts) {
      assert.ok(Number.isFinite(k.x) && Number.isFinite(k.progress));
      assert.ok(k.progress > 0.7 * total, `${id}: kart ${k.id} only reached ${((100 * k.progress) / total).toFixed(0)} % of the race`);
    }
    for (const s of stats) assert.ok(s.maxStall <= 160);
  }
});
