// UI pure helpers (no DOM): i18n, formatting, settings/livery sanitising, wrong-way detector.
import test from 'node:test';
import assert from 'node:assert/strict';
import { t, ordinal, detectLang, STRINGS } from '../src/ui/i18n.js';
import {
  formatTime, raceClockTicks, countdownLabel, sanitizeSettings, sanitizeLivery, wrapNumber,
  leaderboardStub, createWrongWay, GARAGE_COLORS,
} from '../src/ui/format.js';
import { ITEM_ICONS, coinSticker, kartCard } from '../src/ui/icons.js';
import { COINS, DEFAULT_PLAYER_LIVERY } from '../src/sim/liveries.js';
import { ITEM_TYPES } from '../src/sim/constants.js';

test('every string key exists in ka and en', () => {
  assert.deepEqual(Object.keys(STRINGS.ka).sort(), Object.keys(STRINGS.en).sort());
  assert.equal(t('en', 'lap_toast', { lap: 2, laps: 3 }), 'Lap 2/3');
  assert.equal(t('ka', 'lap_toast', { lap: 2, laps: 3 }), 'წრე 2/3');
  assert.equal(t('xx', 'play'), STRINGS.en.play);
});

test('ordinals', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22].map((n) => ordinal('en', n)),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd']);
  assert.equal(ordinal('ka', 1), '1-ლი');
  assert.equal(ordinal('ka', 3), 'მე-3');
});

test('language detection', () => {
  assert.equal(detectLang({ tgLanguageCode: 'ka' }), 'ka');
  assert.equal(detectLang({ tgLanguageCode: 'en', navigatorLanguage: 'ka-GE' }), 'en');
  assert.equal(detectLang({ tgLanguageCode: 'ru' }), 'en');
  assert.equal(detectLang({}), 'en');
  assert.equal(detectLang({ navigatorLanguage: 'ka-GE' }), 'ka');
  assert.equal(detectLang({ saved: 'en', tgLanguageCode: 'ka' }), 'en');
});

test('time formatting', () => {
  assert.equal(formatTime(0), '0:00.00');
  assert.equal(formatTime(60), '0:01.00');
  assert.equal(formatTime(61 * 60 + 30), '1:01.50');
  assert.equal(formatTime(-1), '--:--.--');
  assert.equal(raceClockTicks(100, {}), 0);
  assert.equal(raceClockTicks(300, {}), 120);
  assert.equal(raceClockTicks(900, { finished: true, finishTick: 480 }), 300);
  assert.equal(countdownLabel('countdown', 180), '3');
  assert.equal(countdownLabel('countdown', 61), '2');
  assert.equal(countdownLabel('countdown', 1), '1');
  assert.equal(countdownLabel('racing', 0), null);
});

test('settings + livery sanitising', () => {
  assert.equal(sanitizeSettings({ quality: 'ultra' }).quality, 'medium');
  assert.equal(sanitizeSettings({ music: false }).music, false);
  assert.equal(sanitizeSettings(null).lang, null);
  assert.deepEqual(sanitizeLivery({ color: 'red', coin: 'BTC', number: 500 }), DEFAULT_PLAYER_LIVERY);
  assert.deepEqual(sanitizeLivery({ color: '#3FBF4A', coin: 'PEPU', number: 42 }), { color: '#3fbf4a', coin: 'PEPU', number: 42 });
  assert.equal(wrapNumber(100), 1);
  assert.equal(wrapNumber(0), 99);
  assert.equal(GARAGE_COLORS.length, 8);
});

test('leaderboard stub includes the player when they have a time', () => {
  assert.equal(leaderboardStub().some((r) => r.isYou), false);
  const rows = leaderboardStub({ bestTicks: 1, name: 'Me' });
  assert.equal(rows[0].isYou, true);
  assert.equal(rows[0].rank, 1);
});

test('wrong-way detector needs a sustained wrong heading', () => {
  const w = createWrongWay({ holdTicks: 30 });
  let on = false;
  for (let tick = 0; tick < 20; tick++) on = w.update({ tick, speed: 10, progress: tick, trackDot: -1, racing: true });
  assert.equal(on, false);
  for (let tick = 20; tick < 40; tick++) on = w.update({ tick, speed: 10, progress: tick, trackDot: -1, racing: true });
  assert.equal(on, true);
  for (let tick = 40; tick < 80; tick++) on = w.update({ tick, speed: 10, progress: tick, trackDot: 1, racing: true });
  assert.equal(on, false);
  // fallback: progress decreasing
  const w2 = createWrongWay({ holdTicks: 30 });
  for (let tick = 0; tick < 60; tick++) on = w2.update({ tick, speed: 8, progress: 100 - tick * 0.2, racing: true });
  assert.equal(on, true);
  assert.equal(w2.update({ tick: 61, speed: 8, progress: 0, racing: false }), false);
});

test('icons exist for every item and coin', () => {
  for (const it of ITEM_TYPES) assert.match(ITEM_ICONS[it], /^<svg/);
  for (const c of COINS) assert.match(coinSticker(c.id), /<svg[\s\S]*<\/svg>$/);
  assert.match(kartCard({ color: '#ff0000', coin: 'DOGO', number: 7 }), />7</);
});
