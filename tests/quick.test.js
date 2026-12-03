// KartCoin quick race: daily key / seed / track, quick score, the deterministic `laps` race
// option (1-lap races, replay header), quick-race params (team -> hero livery, share link).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dailyKey, dailySeed, dailyTrack, dailyNumber, msToNextDay, quickScore, scoreParts, DAILY_TRACKS, SCORE_MAX,
} from '../src/kc/daily.js';
import { createRace, step, normalizeLaps } from '../src/sim/race.js';
import { createRecorder, record, verify, replayLaps, replayOptions, replayPhysics, replayVersion } from '../src/sim/replay.js';
import { buildTrack } from '../src/sim/track.js';
import { TRACK_IDS, trackById } from '../src/sim/tracks/index.js';
import { botInput } from '../src/sim/ai.js';
import { COUNTDOWN_TICKS, LAPS, QUICK_LAPS } from '../src/sim/constants.js';
import {
  parseQuickParams, teamLivery, teamHero, quickRaceOptions, createCoinCounter, shareLink, normalizeTicker, TEAM_BODY, leagueMode,
} from '../src/quick/params.js';
import { qt, QUICK_STRINGS } from '../src/quick/strings.js';
import { CHARACTERS } from '../src/render/characters.js';
import { KART_BODY_IDS } from '../src/render/kart-bodies.js';
import { COIN_IDS } from '../src/sim/liveries.js';

// ------------------------------------------------------------------ daily
test('dailyKey is the UTC calendar day', () => {
  assert.equal(dailyKey(new Date('2026-12-03T00:00:00Z')), '2026-12-03');
  assert.equal(dailyKey(new Date('2026-12-03T23:59:59.999Z')), '2026-12-03');
  assert.equal(dailyKey(new Date('2026-12-04T00:00:00Z')), '2026-12-04');
  // 02:00 in Tbilisi (UTC+4) is still the previous UTC day
  assert.equal(dailyKey(new Date('2026-12-04T02:00:00+04:00')), '2026-12-03');
  assert.match(dailyKey(), /^\d{4}-\d{2}-\d{2}$/);
  assert.match(dailyKey(new Date('nonsense')), /^\d{4}-\d{2}-\d{2}$/); // invalid -> today
});

test('dailySeed is stable, uint32, and differs day to day', () => {
  // pinned: changing these would give everyone a different "today's race" mid-day
  assert.equal(dailySeed('2026-12-03'), 210881989);
  assert.equal(dailySeed('2026-12-04'), 4116317242);
  const seen = new Set();
  for (let d = 0; d < 400; d++) {
    const key = dailyKey(new Date(Date.UTC(2026, 11, 1) + d * 86400000));
    const s = dailySeed(key);
    assert.equal(s, dailySeed(key));
    assert.ok(Number.isInteger(s) && s > 0 && s <= 0xffffffff, `seed ${s}`);
    seen.add(s);
  }
  assert.equal(seen.size, 400);
});

test('dailyTrack rotates the 3 registered tracks, one per UTC day', () => {
  assert.deepEqual([...DAILY_TRACKS].sort(), [...TRACK_IDS].sort());
  const keys = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'];
  const tr = keys.map(dailyTrack);
  assert.equal(new Set(tr.slice(0, 3)).size, 3);
  assert.equal(tr[3], tr[0]);
  assert.equal(dailyTrack('2026-12-03'), dailyTrack('2026-12-03'));
  for (const t of tr) assert.ok(TRACK_IDS.includes(t));
  assert.equal(dailyTrack('garbage'), DAILY_TRACKS[0]);
  // across a month / year boundary it keeps rotating
  assert.notEqual(dailyTrack('2026-12-31'), dailyTrack('2027-01-01'));
});

test('dailyNumber counts from the launch day; msToNextDay ends at UTC midnight', () => {
  assert.equal(dailyNumber('2026-12-01'), 1);
  assert.equal(dailyNumber('2026-12-03'), 3);
  assert.equal(dailyNumber('2027-01-01'), 32);
  assert.equal(msToNextDay(new Date('2026-12-03T23:00:00Z')), 3600000);
  assert.equal(msToNextDay(new Date('2026-12-03T00:00:00Z')), 86400000);
});

// ------------------------------------------------------------------ score
test('quickScore: integer 0..2000 for any input', () => {
  const vals = [undefined, null, NaN, -5, 0, 1, 3, 8, 99, 1e9, '3', {}, Infinity, -Infinity];
  for (const place of vals)
    for (const finishTicks of vals)
      for (const coins of [undefined, -3, 0, 7, 500, NaN]) {
        const s = quickScore({ place, finishTicks, coins });
        assert.ok(Number.isInteger(s) && s >= 0 && s <= SCORE_MAX, `${place} ${finishTicks} ${coins} -> ${s}`);
      }
  assert.ok(Number.isInteger(quickScore()) && quickScore() >= 0);
  assert.equal(quickScore({ place: 1, finishTicks: 30 * 60, coins: 50 }), SCORE_MAX);
  assert.equal(quickScore({ place: 1, finishTicks: 30 * 60, coins: 20 }), SCORE_MAX);
});

test('quickScore rewards a better place, a faster time and coins; DNF scores less', () => {
  for (let p = 1; p < 8; p++) assert.ok(quickScore({ place: p, finishTicks: 2700 }) > quickScore({ place: p + 1, finishTicks: 2700 }));
  assert.ok(quickScore({ place: 3, finishTicks: 2500 }) > quickScore({ place: 3, finishTicks: 3000 }));
  assert.ok(quickScore({ place: 3, finishTicks: 2700, coins: 5 }) > quickScore({ place: 3, finishTicks: 2700, coins: 0 }));
  assert.ok(quickScore({ place: 3, finishTicks: -1 }) < quickScore({ place: 3, finishTicks: 60 * 90 }));
  // per-lap pace: a 3-lap race at the same pace scores the same time bonus
  assert.equal(scoreParts({ place: 2, finishTicks: 3 * 2700, laps: 3 }).time, scoreParts({ place: 2, finishTicks: 2700, laps: 1 }).time);
  const p = scoreParts({ place: 2, finishTicks: 2640, coins: 4 });
  assert.equal(p.total, p.place + p.time + p.coins);
});

// ------------------------------------------------------------------ laps race option
test('normalizeLaps: integers 1..9, anything else is the default', () => {
  assert.equal(normalizeLaps(1), 1);
  assert.equal(normalizeLaps('2'), 2);
  assert.equal(normalizeLaps(9), 9);
  for (const v of [undefined, null, 0, -1, 10, 1.5, NaN, 'x', '', {}]) assert.equal(normalizeLaps(v), LAPS);
  assert.equal(normalizeLaps(undefined, 4), 4);
  assert.equal(QUICK_LAPS, 1);
});

test('default race length is unchanged (3 laps); laps is a race option', () => {
  for (const id of TRACK_IDS) {
    const tk = buildTrack(trackById(id));
    assert.equal(createRace({ seed: 1, track: tk }).laps, 3);
    assert.equal(createRace({ seed: 1, track: tk, laps: 1 }).laps, 1);
    assert.equal(createRace({ seed: 1, track: tk, laps: 0 }).laps, 3);
  }
});

/** A recorded 1-lap race with the bot brain on the player's buttons (v2 input log). */
function runRecorded(trackId, seed, laps) {
  const tk = buildTrack(trackById(trackId));
  const livery = teamLivery('PEPE');
  const s = createRace({ seed, track: tk, laps, player: { livery } });
  const rec = createRecorder();
  while (s.phase !== 'finished') {
    const b = botInput(s, s.karts[0]);
    const input = { left: b.steer < -0.2, right: b.steer > 0.2, gas: true, brake: false, useItem: !!b.useItem, useSkill: !!b.useSkill, lookBack: false, reset: false };
    rec.push(input);
    step(s, input);
  }
  const header = { v: rec.version, seed, track: trackId, livery: s.karts[0].livery, log: rec.toBase64(), hash: s.result.hash, physics: 'arcade', laps: s.laps };
  return { s, header };
}

test('a 1-lap quick race finishes, and its replay header (with laps) reproduces it', () => {
  for (const id of TRACK_IDS) {
    const seed = dailySeed(`2026-12-0${TRACK_IDS.indexOf(id) + 1}`);
    const { s, header } = runRecorded(id, seed, QUICK_LAPS);
    assert.equal(s.phase, 'finished');
    assert.equal(s.laps, 1);
    const me = s.karts[0];
    assert.ok(me.finished, `${id}: player finished`);
    const raceS = (me.finishTick - COUNTDOWN_TICKS) / 60;
    assert.ok(raceS > 25 && raceS < 120, `${id}: 1 lap in ${raceS.toFixed(1)} s`);
    // every bot also finished one lap: the result is a real 1-lap race
    assert.ok(s.result.finishTicks.filter((t) => t > 0).length >= 6);
    assert.equal(header.laps, 1);
    assert.equal(replayLaps(header), 1);
    const opts = replayOptions(header);
    assert.equal(opts.laps, 1);
    assert.equal(opts.trackId, id);
    const again = record(header.seed, header.log, opts);
    assert.equal(again.hash, header.hash);
    assert.equal(again.playerFinishTick, s.result.playerFinishTick);
    assert.ok(verify(header.seed, header.log, s.result, opts).ok);
    // the same log replayed as a default (3-lap) race is a different race
    const wrong = verify(header.seed, header.log, s.result, { ...opts, laps: undefined });
    assert.equal(wrong.ok, false);
  }
});

test('old replay headers (no laps field) still mean 3 laps', () => {
  const old = { v: 2, seed: 7, track: 'lake', log: '', hash: 'x', physics: 'arcade' };
  assert.equal(replayLaps(old), undefined);
  assert.equal(replayOptions(old).laps, undefined);
  assert.equal(replayVersion({}), 1);
  assert.equal(replayPhysics(old), 'arcade');
  assert.equal(replayLaps({ laps: 'x' }), undefined);
  assert.equal(replayLaps({ laps: 2 }), 2);
  // an empty log replays the default race length
  const r = record(7, '', { trackId: 'lake' });
  const r3 = record(7, '', { trackId: 'lake', laps: 3 });
  assert.equal(r.hash, r3.hash);
});

test('quick race is deterministic: same daily seed + inputs -> same result', () => {
  const a = runRecorded('moon', dailySeed('2026-12-04'), 1);
  const b = runRecorded('moon', dailySeed('2026-12-04'), 1);
  assert.equal(a.header.hash, b.header.hash);
  assert.equal(a.header.log, b.header.log);
});

// ------------------------------------------------------------------ params
test('parseQuickParams reads quick / team / daily / from / track / lang', () => {
  const p = parseQuickParams('?quick=1&team=pepe&daily=1&from=site&lang=en&track=city');
  assert.deepEqual(p, { quick: true, team: 'PEPE', daily: true, fromSite: true, track: 'city', lang: 'en' });
  const q = parseQuickParams('?team=NOPE&track=mars');
  assert.deepEqual(q, { quick: false, team: '', daily: false, fromSite: false, track: null, lang: null });
  assert.equal(parseQuickParams('').quick, false);
  assert.equal(parseQuickParams('?quick=true&team=$doge').team, 'DOGE');
  assert.equal(normalizeTicker(' $Bonk '), 'BONK');
  assert.equal(normalizeTicker('<script>'), '');
});

test('every team has a hero, a valid kart body and its sticker', () => {
  for (const c of CHARACTERS) {
    assert.equal(teamHero(c.ticker)?.id, c.id);
    assert.ok(KART_BODY_IDS.includes(TEAM_BODY[c.id]), `${c.id} body`);
    const l = teamLivery(c.ticker);
    assert.equal(l.character, c.id);
    assert.equal(l.body, TEAM_BODY[c.id]);
    assert.ok(COIN_IDS.includes(l.coin), `${c.id} coin ${l.coin}`);
    assert.match(l.color, /^#[0-9a-f]{6}$/);
  }
  const pepe = teamLivery('PEPE');
  assert.deepEqual(pepe, { character: 'pepe', body: 'bathtub', color: '#3fae3a', coin: 'PEPE', number: 1 });
  // the player's own garage livery for the same hero wins; for another hero it is ignored
  assert.deepEqual(teamLivery('PEPE', { character: 'pepe', body: 'sofa', color: '#123456', number: 42 }), { character: 'pepe', body: 'sofa', color: '#123456', coin: 'PEPE', number: 42 });
  assert.equal(teamLivery('PEPE', { character: 'doge', body: 'sofa', number: 7 }).body, 'bathtub');
  assert.equal(teamLivery('PEPE', { character: 'doge', body: 'sofa', number: 7 }).number, 7);
  // unknown team: the saved hero, else PEPE
  assert.equal(teamLivery('', { character: 'mog' }).character, 'mog');
  assert.equal(teamLivery('NOPE').character, 'pepe');
});

test('quickRaceOptions: daily = today for everyone, quick = random seed', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const a = quickRaceOptions({ daily: true }, { now });
  const b = quickRaceOptions({ daily: true, track: 'city' }, { now, random: () => 0.5 });
  assert.deepEqual(a, { seed: dailySeed('2026-12-03'), trackId: dailyTrack('2026-12-03'), laps: 1, daily: true, key: '2026-12-03' });
  assert.deepEqual(a, b);
  const q1 = quickRaceOptions({}, { now, random: () => 0.1 });
  const q2 = quickRaceOptions({}, { now, random: () => 0.9 });
  assert.notEqual(q1.seed, q2.seed);
  assert.equal(q1.laps, 1);
  assert.equal(q1.daily, false);
  assert.equal(q1.trackId, dailyTrack('2026-12-03'));
  assert.equal(quickRaceOptions({ track: 'moon' }, { now }).trackId, 'moon');
  assert.equal(leagueMode(a), 'daily');
  assert.equal(leagueMode(q1), 'quick');
});

test('coin counter: item boxes +1, knocks on rivals +2, nothing else', () => {
  const c = createCoinCounter(0);
  c.event({ type: 'item_pickup', kartId: 0, item: 'ball' });
  c.event({ type: 'item_pickup', kartId: 3, item: 'ball' });
  c.event({ type: 'hit', kartId: 2, by: 0, cause: 'rocket' });
  c.event({ type: 'ball_hit', kartId: 2, by: 0 }); // paired with a 'hit': not counted twice
  c.event({ type: 'oil_spin', kartId: 5, by: 0 });
  c.event({ type: 'hit', kartId: 0, by: 4, cause: 'bomb' });
  c.event(null);
  assert.equal(c.count, 5);
  c.reset();
  assert.equal(c.count, 0);
});

test('share link points at race.html next to the current page', () => {
  assert.equal(shareLink('https://x.github.io/Jack/race.html?quick=1&team=DOGE&test=1#x', { team: 'pepe', daily: true }), 'https://x.github.io/Jack/race.html?quick=1&daily=1&team=PEPE');
  assert.equal(shareLink('https://x.github.io/Jack/', { team: 'BONK', daily: false }), 'https://x.github.io/Jack/race.html?quick=1&team=BONK');
});

test('quick strings exist in Georgian and English', () => {
  const ka = Object.keys(QUICK_STRINGS.ka).sort();
  assert.deepEqual(Object.keys(QUICK_STRINGS.en).sort(), ka);
  for (const k of ka) {
    assert.ok(QUICK_STRINGS.ka[k].trim(), k);
    assert.ok(QUICK_STRINGS.en[k].trim(), k);
  }
  assert.equal(qt('en', 'points_to', { n: 120, team: 'PEPE' }), '+120 points to PEPE');
  assert.equal(qt('xx', 'again'), QUICK_STRINGS.ka.again);
});
