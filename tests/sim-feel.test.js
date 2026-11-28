// Simulation audit: multi-track tick-by-tick lockstep, replay of every registered track,
// a 200-seed robustness sweep (NaN / stuck bots) and the race-feel targets on Lake Forest
// (bot lap 38-45 s, bots on the road, finish spread 3-15 s, 15-40 item uses per race,
// a simple centerline-following player finishes mid-pack).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRace, step, stateHash } from '../src/sim/race.js';
import { createRecorder, verify, TRACKS as REPLAY_TRACKS } from '../src/sim/replay.js';
import { buildTrack, sampleAt } from '../src/sim/track.js';
import { TRACKS, trackById } from '../src/sim/tracks/index.js';
import { atan2, angleDiff } from '../src/sim/math.js';
import { createRng, hashSeed } from '../src/sim/rng.js';
import { COUNTDOWN_TICKS } from '../src/sim/constants.js';
import { useItem, stepItems } from '../src/sim/items.js';
import { botInput } from '../src/sim/ai.js';

const BUILT = Object.fromEntries(TRACKS.map((t) => [t.id, buildTrack(t)]));
const USE_EVENTS = new Set(['rocket_fire', 'oil_drop', 'bomb_drop', 'turbo', 'shield_on']);

/**
 * The reference "casual player": 3 phone buttons, aims at the centerline a speed-dependent
 * distance ahead, never brakes, fires any item as soon as it has one.
 */
function centerline(state) {
  const k = state.karts[state.playerId];
  const c = sampleAt(state.track, k.s + 5 + Math.abs(k.speed) * 0.45);
  const e = angleDiff(k.heading, atan2(c.z - k.z, c.x - k.x));
  return { left: e < -0.06, right: e > 0.06, useItem: k.item != null };
}

function masher(seed) {
  const r = createRng(hashSeed(seed) ^ 0x51f00d);
  let cur = { left: false, right: false, useItem: false };
  return () => {
    if (r.next() < 0.04) cur = { left: r.bool(), right: r.bool(), useItem: r.next() < 0.3 };
    return cur;
  };
}

test('determinism: every track, two identical races match tick by tick (stateHash)', () => {
  for (const def of TRACKS) {
    const A = createRace({ seed: 77, track: buildTrack(def) });
    const B = createRace({ seed: 77, track: buildTrack(def) });
    const ma = masher(77);
    const mb = masher(77);
    for (let t = 0; t < 60 * 50 && A.phase !== 'finished'; t++) {
      // first half centerline, then mashing (walls, spins, items)
      const ia = t < 60 * 30 ? centerline(A) : ma();
      const ib = t < 60 * 30 ? centerline(B) : mb();
      step(A, ia);
      step(B, ib);
      assert.equal(stateHash(A), stateHash(B), `${def.id}: diverged at tick ${A.tick}`);
    }
  }
});

test('replay: verify() equals the live result on every registered track', () => {
  assert.deepEqual(Object.keys(REPLAY_TRACKS).sort(), TRACKS.map((t) => t.id).sort());
  for (const def of TRACKS) {
    const seed = hashSeed(def.id);
    const s = createRace({ seed, track: BUILT[def.id], laps: 1 });
    const rec = createRecorder();
    while (s.phase !== 'finished') {
      const inp = { ...centerline(s), gas: true }; // v2 pedal contract: explicit gas
      rec.push(inp);
      step(s, inp);
    }
    const v = verify(seed, rec.toBase64(), s.result, { trackId: def.id, laps: 1 });
    assert.ok(v.ok, `${def.id}: ${v.reason}`);
    assert.deepEqual(v.result, s.result);
  }
  assert.throws(() => verify(1, '', null, { trackId: 'nope' }), /unknown track/);
});

test('sweep: 200 seeds (all tracks, 1 lap) -> no NaN, no bot stalled > 8 s, every bot finishes', () => {
  const players = [(s) => centerline(s), null, 'mash'];
  for (let seed = 1; seed <= 200; seed++) {
    const def = TRACKS[seed % TRACKS.length];
    const s = createRace({ seed, track: BUILT[def.id], laps: 1 });
    const kind = players[seed % players.length];
    const mash = kind === 'mash' ? masher(seed) : null;
    const idle = { left: false, right: false, useItem: false };
    const best = s.karts.map(() => -1e9);
    const since = s.karts.map(() => 0);
    // an idle / mashing player may never finish: stop once every bot is home
    while (s.phase !== 'finished' && !s.karts.every((k) => k.isPlayer || k.finished)) {
      step(s, mash ? mash() : kind ? kind(s) : idle);
      if (s.phase === 'countdown') continue;
      for (const k of s.karts) {
        for (const f of ['x', 'y', 'z', 'heading', 'speed', 'vx', 'vz', 'yawRate', 'progress'])
          if (!Number.isFinite(k[f])) assert.fail(`${def.id} seed ${seed} tick ${s.tick}: kart ${k.id}.${f}=${k[f]}`);
        if (k.isPlayer || k.finished) continue;
        if (k.progress > best[k.id] + 5) {
          best[k.id] = k.progress;
          since[k.id] = s.tick;
        }
        assert.ok(s.tick - since[k.id] < 8 * 60, `${def.id} seed ${seed}: bot ${k.id} stalled at s=${k.s.toFixed(1)}`);
      }
    }
    // (with a centerline player the race may end 10 s after it finishes)
    if (kind !== players[0]) for (const k of s.karts) if (!k.isPlayer) assert.ok(k.finished, `${def.id} seed ${seed}: bot ${k.id} DNF`);
  }
});

test('feel: Lake Forest race targets over 16 seeds (centerline player)', () => {
  const track = BUILT.lake;
  const laps = [];
  const spreads = [];
  const uses = [];
  const ranks = [];
  let off = 0;
  let total = 0;
  for (let seed = 1; seed <= 16; seed++) {
    const s = createRace({ seed, track });
    let used = 0;
    while (s.phase !== 'finished') {
      step(s, centerline(s));
      for (const e of s.events) if (USE_EVENTS.has(e.type)) used++;
      if (s.phase !== 'racing') continue;
      for (const k of s.karts) {
        if (k.isPlayer || k.finished) continue;
        total++;
        if (k.surface === 'grass' || k.surface === 'wall') off++;
      }
    }
    const ft = [];
    for (const k of s.karts) {
      if (!k.finished) continue;
      ft.push(k.finishTick);
      if (!k.isPlayer) for (let i = 1; i < k.lapTicks.length; i++) laps.push((k.lapTicks[i] - k.lapTicks[i - 1]) / 60);
    }
    spreads.push((Math.max(...ft) - Math.min(...ft)) / 60);
    uses.push(used);
    ranks.push(s.result.playerRank);
  }
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const lap = avg(laps);
  assert.ok(lap >= 38 && lap <= 45, `average bot lap ${lap.toFixed(1)} s`);
  assert.ok(off / total < 0.02, `bots off the road ${((100 * off) / total).toFixed(2)} % of the time`);
  const spread = avg(spreads);
  assert.ok(spread >= 3 && spread <= 15, `average finish spread ${spread.toFixed(1)} s`);
  assert.ok(spreads.filter((x) => x >= 3 && x <= 15).length >= 12, `spreads ${spreads.map((x) => x.toFixed(1))}`);
  const u = avg(uses);
  assert.ok(u >= 15 && u <= 40, `average item uses ${u.toFixed(1)}`);
  assert.ok(uses.filter((x) => x >= 15 && x <= 40).length >= 13, `uses ${uses}`);
  const rank = avg(ranks);
  assert.ok(rank >= 3 && rank <= 6.5, `centerline player average rank ${rank.toFixed(2)} (${ranks})`);
});

test('items: a bomb that is set off at once does not blast its own dropper', () => {
  const s = createRace({ seed: 3, track: BUILT.lake, botCount: 1 });
  s.phase = 'racing';
  const [me, other] = s.karts;
  me.item = 'bomb';
  me.speed = 20;
  // follower parked exactly on the drop point (2.4 m behind)
  other.x = me.x - Math.cos(me.heading) * 2.4;
  other.z = me.z - Math.sin(me.heading) * 2.4;
  useItem(s, me);
  stepItems(s);
  assert.ok(s.events.some((e) => e.type === 'bomb_explode'));
  assert.ok(other.spinTicks > 0, 'follower hit');
  assert.equal(me.spinTicks, 0, 'dropper immune while arming');
});

test('ai: bots never drop a bomb or oil while crawling', () => {
  const s = createRace({ seed: 4, track: BUILT.lake });
  for (let i = 0; i < COUNTDOWN_TICKS + 1; i++) step(s, { left: false, right: false, useItem: false });
  const bot = s.karts[1];
  const chaser = s.karts[2];
  chaser.progress = bot.progress - 10; // someone close behind: normally a drop
  for (const item of ['bomb', 'oil']) {
    bot.item = item;
    bot.itemCooldown = 0;
    bot.speed = 3;
    let fired = false;
    for (let t = 0; t < 600; t++) {
      s.tick++;
      if (botInput(s, bot).useItem) fired = true;
    }
    assert.equal(fired, false, `${item} dropped at 3 m/s`);
  }
});

test('tracks: replay registry and track registry agree', () => {
  for (const t of TRACKS) assert.equal(REPLAY_TRACKS[t.id].points, trackById(t.id).points);
});
