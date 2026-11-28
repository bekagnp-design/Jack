// Track registry + Moon Base / Crypto City Night geometry and headless bot races.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTrack, surfaceAt, sampleAt, KERB_WIDTH } from '../src/sim/track.js';
import { createRace, step } from '../src/sim/race.js';
import { botInput } from '../src/sim/ai.js';
import { TRACKS, TRACK_IDS, DEFAULT_TRACK_ID, trackById, lakeForest, moonBase, cryptoCity } from '../src/sim/tracks/index.js';
import { COIN_IDS } from '../src/sim/liveries.js';
import { COUNTDOWN_TICKS } from '../src/sim/constants.js';

const BUILT = new Map(TRACKS.map((d) => [d.id, buildTrack(d)]));
const wrapI = (i, n) => ((i % n) + n) % n;

test('registry: lake, moon, city in order, each with a theme; trackById falls back to lake', () => {
  assert.deepEqual([...TRACK_IDS], ['lake', 'moon', 'city']);
  assert.equal(DEFAULT_TRACK_ID, 'lake');
  assert.deepEqual(
    TRACKS.map((t) => t.theme),
    ['lake', 'moon', 'city'],
  );
  assert.equal(trackById('moon'), moonBase);
  assert.equal(trackById('city'), cryptoCity);
  assert.equal(trackById('lake').points, lakeForest.points);
  assert.equal(trackById('nope').id, 'lake');
  assert.equal(new Set(TRACKS.map((t) => t.name)).size, 3);
});

for (const def of TRACKS) {
  const track = BUILT.get(def.id);
  const tag = def.id;

  test(`${tag}: closed loop with ~1 m spacing, no height jump at the seam`, () => {
    const n = track.n;
    assert.ok(Math.abs(track.spacing - 1) < 0.05);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const d = Math.hypot(track.px[j] - track.px[i], track.pz[j] - track.pz[i]);
      assert.ok(d > 0.85 && d < 1.15, `spacing ${d} at ${i}`);
      assert.ok(Math.abs(track.py[j] - track.py[i]) < 0.2, `height step at ${i}`);
    }
    assert.ok(track.checkpoints.length === 8 && track.checkpoints[0] === 0);
  });

  test(`${tag}: lap length, widths, corner radii and grades are drivable`, () => {
    assert.ok(track.length >= 800 && track.length <= 1350, `length ${track.length}`);
    for (let i = 0; i < track.n; i++) {
      assert.ok(track.pw[i] >= 5 && track.pw[i] <= 9, `w ${track.pw[i]} at ${i}`);
      assert.ok(track.pr[i] >= 0.5, `runoff ${track.pr[i]} at ${i}`);
      const r = 1 / Math.max(1e-9, Math.abs(track.curv[i]));
      assert.ok(r >= 12, `radius ${r} at ${i}`);
      const j = (i + 1) % track.n;
      const g = Math.abs(track.py[j] - track.py[i]) / track.spacing;
      assert.ok(g <= 0.12, `grade ${g} at ${i}`);
    }
  });

  test(`${tag}: start grid (8 slots) on the road, behind the line, facing the racing direction`, () => {
    assert.equal(track.grid.length, 8);
    const seen = new Set();
    for (const g of track.grid) {
      const s = surfaceAt(track, g.x, g.z, g.i);
      assert.equal(s.surface, 'road', `slot ${g.slot}`);
      assert.ok(Math.abs(s.lateral) < track.pw[g.i] - 1, `slot ${g.slot} lateral ${s.lateral}`);
      assert.ok(s.s > track.length - 40, `slot ${g.slot} at s ${s.s}`);
      assert.ok(Math.abs(Math.cos(g.heading) - track.tx[g.i]) < 0.02 && Math.abs(Math.sin(g.heading) - track.tz[g.i]) < 0.02);
      assert.equal(track.bridge[g.i], 0, 'grid not on a bridge');
      seen.add(`${Math.round(g.x)},${Math.round(g.z)}`);
    }
    assert.equal(seen.size, 8, 'distinct slots');
  });

  test(`${tag}: item boxes, banners and bridges are valid`, () => {
    assert.ok(track.boxes.length >= 12);
    for (const b of track.boxes) assert.equal(surfaceAt(track, b.x, b.z, b.i).surface, 'road', `box ${b.row}/${b.col}`);
    const coins = new Set(COIN_IDS);
    for (const b of def.banners || []) {
      assert.ok(b.u >= 0 && b.u < 1);
      assert.ok(coins.has(b.coin), `banner coin ${b.coin} is a parody catalogue coin`);
    }
    for (const br of def.bridges || []) {
      assert.ok(br.cpFrom < br.cpTo && br.cpTo < def.points.length);
      assert.equal(track.bridge[Math.round((track.cpS[br.cpFrom] + track.cpS[br.cpTo]) / 2 / track.spacing) % track.n], 1);
    }
  });

  test(`${tag}: distant parts keep clear of each other (except a declared overpass crossing)`, () => {
    const cross = def.scenery?.crossing;
    for (let i = 0; i < track.n; i += 2) {
      for (let j = i + 2; j < track.n; j += 2) {
        const d = Math.min(j - i, track.n - (j - i));
        if (d * track.spacing < 80) continue;
        const gap = Math.hypot(track.px[i] - track.px[j], track.pz[i] - track.pz[j]);
        const need = track.pw[i] + track.pw[j] + track.pr[i] + track.pr[j] + 2 * KERB_WIDTH;
        if (gap > need) continue;
        assert.ok(cross, `overlap between ${i} and ${j}: ${gap} < ${need}`);
        const near = (k) => Math.hypot(track.px[k] - cross.x, track.pz[k] - cross.z) < 40;
        assert.ok(near(i) && near(j), `overlap ${i}/${j} away from the crossing`);
        assert.ok(Math.abs(track.py[i] - track.py[j]) >= 4, `overlap ${i}/${j} without height separation`);
      }
    }
  });
}

test('moon: wide sweepers, a crest steep enough to launch, a narrow walled dome tunnel', () => {
  const t = BUILT.get('moon');
  let minR = Infinity;
  for (let i = 0; i < t.n; i++) minR = Math.min(minR, 1 / Math.max(1e-9, Math.abs(t.curv[i])));
  assert.ok(minR >= 45, `tightest moon corner ${minR}`);
  const { cpCrest } = moonBase.scenery.jump;
  const i = Math.round(t.cpS[cpCrest] / t.spacing);
  const d = 3 * t.spacing; // same stencil as kart.js profileAt
  let yy = 0;
  for (let k = i - 8; k <= i + 8; k++) {
    const c = (t.py[wrapI(k + 3, t.n)] - 2 * t.py[wrapI(k, t.n)] + t.py[wrapI(k - 3, t.n)]) / (d * d);
    yy = Math.min(yy, c);
  }
  // a kart at 32 m/s (flat-out after the sweeper) needs > 1.1 g downwards to follow the
  // crest -> it flies (kart.js AIR_LAUNCH)
  assert.ok(32 * 32 * yy < -1.1 * 9.81, `crest curvature ${yy}`);
  const { cpFrom, cpTo } = moonBase.scenery.dome.tunnel;
  const mid = sampleAt(t, (t.cpS[cpFrom] + t.cpS[cpTo]) / 2);
  assert.ok(mid.r < 1.5 && mid.w < 7, 'tunnel has walls close to the road');
});

test('city: right-angle corners, a long straight boulevard and an overpass over it', () => {
  const t = BUILT.get('city');
  // count ~90 degree turns: heading change over 70 m windows
  let corners = 0;
  for (let s = 0; s < t.length; ) {
    const a = sampleAt(t, s);
    const b = sampleAt(t, s + 70);
    const turn = Math.abs(Math.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz));
    if (turn > 1.35) {
      corners++;
      s += 70;
    } else s += 5;
  }
  assert.ok(corners >= 7, `right-angle corners ${corners}`);
  // longest stretch with (almost) no curvature
  let best = 0;
  let run = 0;
  for (let k = 0; k < 2 * t.n; k++) {
    if (Math.abs(t.curv[k % t.n]) < 0.004) run++;
    else run = 0;
    best = Math.max(best, run);
  }
  assert.ok(best * t.spacing >= 200, `longest straight ${best * t.spacing}`);
  const c = cryptoCity.scenery.crossing;
  const over = t.cpS[c.overCp];
  const under = t.cpS[c.underCp];
  const so = sampleAt(t, over);
  const su = sampleAt(t, under);
  assert.ok(Math.hypot(so.x - c.x, so.z - c.z) < 1 && Math.abs(su.z - c.z) < 1, 'crossing at the declared point');
  assert.ok(so.y - su.y >= 4, 'overpass clearance');
  assert.ok(Math.abs(so.tx * su.tx + so.tz * su.tz) < 0.1, 'roads cross at right angles');
  assert.equal(t.bridge[so.i], 1, 'overpass is a bridge');
});

/**
 * Full headless race on a track; player 0 is driven by the bot brain (analog autopilot).
 * Tracks stalls (no 5 m of progress for a while) and level jumps at the crossing.
 */
function botRace(track, seed) {
  const s = createRace({ seed, track, player: { name: 'Auto', livery: { color: '#ffffff', coin: 'PEPU', number: 1 } } });
  const lastProg = s.karts.map((k) => k.progress);
  const lastTick = s.karts.map(() => COUNTDOWN_TICKS);
  let maxStall = 0;
  let maxLevelErr = 0;
  let airTicks = 0;
  while (s.phase !== 'finished') {
    const a = botInput(s, s.karts[0]);
    step(s, { left: a.steer < 0, right: a.steer > 0, steer: a.steer, throttle: a.throttle, useItem: a.useItem });
    if (s.phase !== 'racing') continue;
    for (const k of s.karts) {
      if (k.finished) continue;
      if (!k.onGround) airTicks++;
      else maxLevelErr = Math.max(maxLevelErr, Math.abs(k.y - track.py[k.trackIndex]));
      if (k.progress > lastProg[k.id] + 5) {
        lastProg[k.id] = k.progress;
        lastTick[k.id] = s.tick;
      } else maxStall = Math.max(maxStall, s.tick - lastTick[k.id]);
    }
  }
  return { s, maxStall, maxLevelErr, airTicks };
}

for (const [id, seed] of [
  ['moon', 7],
  ['city', 7],
]) {
  test(`${id}: headless 8-bot race finishes, laps ~38-46 s, nobody gets stuck`, () => {
    const track = BUILT.get(id);
    const { s, maxStall, maxLevelErr, airTicks } = botRace(track, seed);
    const r = s.result;
    assert.ok(r, 'result');
    assert.equal(r.order.length, 8);
    const finished = r.finishTicks.filter((t) => t >= 0);
    assert.ok(finished.length >= 6, `finishers ${finished.length}`);
    const winner = Math.min(...finished) / 60;
    assert.ok(winner >= 3 * 36 && winner <= 3 * 48, `winner ${winner}s`);
    for (const row of r.table) {
      const k = s.karts[row.id];
      assert.ok(k.lapTicks.length >= 3, `${k.name} line crossings ${k.lapTicks.length}`);
      assert.ok(row.bestLapTicks >= 34 * 60 && row.bestLapTicks <= 50 * 60, `${k.name} best lap ${row.bestLapTicks / 60}`);
    }
    assert.ok(maxStall < 6 * 60, `a kart made no progress for ${maxStall / 60}s`);
    assert.ok(maxLevelErr < 1.5, `kart left its road level by ${maxLevelErr} m`);
    if (id === 'moon') assert.ok(airTicks > 8 * 3 * 10, `moon jump airtime ${airTicks} ticks`);
  });
}
