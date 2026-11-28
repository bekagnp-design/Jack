// Garage / track select pure helpers: roster data, localisation, selection sanitising, SVG art.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HEROES, HERO_IDS, BODIES, BODY_IDS, TRACK_LIST, DEFAULT_HERO, heroInfo, bodyInfo, trackInfo,
  sanitizeSelection, sanitizeTrackId, stepIndex,
} from '../src/ui/roster.js';
import { heroFace, bodyIcon, trackArt, garageFallback } from '../src/ui/art.js';
import { STRINGS } from '../src/ui/i18n.js';
import { DEFAULT_PLAYER_LIVERY } from '../src/sim/liveries.js';

test('roster: 20 heroes, 8 bodies, 3 tracks', () => {
  assert.equal(HEROES.length, 20);
  assert.equal(new Set(HERO_IDS).size, 20);
  assert.equal(BODIES.length, 8);
  assert.deepEqual(TRACK_LIST.map((t) => t.id), ['lake', 'moon', 'city']);
  assert.equal(DEFAULT_HERO, 'pepe');
});

test('hero / body / track info is localized in ka and en', () => {
  for (const id of HERO_IDS) {
    const en = heroInfo('en', id);
    const ka = heroInfo('ka', id);
    assert.equal(en.id, id);
    assert.match(en.ticker, /^\$[A-Z]+$/);
    assert.ok(en.personality.length > 10 && en.taunt.length > 0);
    assert.ok(ka.personality !== en.personality, `ka personality for ${id}`);
    assert.match(ka.personality, /[ა-ჿ]/);
  }
  for (const id of BODY_IDS) {
    assert.ok(bodyInfo('en', id).name);
    assert.match(bodyInfo('ka', id).name, /[ა-ჿ]/);
  }
  assert.equal(trackInfo('en', 'moon').name, 'Moon Base');
  assert.equal(trackInfo('ka', 'city').name, 'კრიპტო-ქალაქი ღამით');
  assert.equal(trackInfo('en', 'nope').id, 'lake');
  for (const k of ['tab_hero', 'tab_kart', 'tab_paint', 'next', 'tracks', 'best', 'no_best', 'laps_n']) {
    assert.ok(STRINGS.en[k] && STRINGS.ka[k], k);
  }
});

test('selection sanitising keeps hero + body and falls back safely', () => {
  const d = sanitizeSelection(null);
  assert.deepEqual(d, { ...DEFAULT_PLAYER_LIVERY, character: 'pepe', body: 'classic' });
  const s = sanitizeSelection({ character: 'doge', body: 'rocket', color: '#3FBF4A', coin: 'PEPU', number: 7 });
  assert.deepEqual(s, { color: '#3fbf4a', coin: 'PEPU', number: 7, character: 'doge', body: 'rocket' });
  assert.equal(sanitizeSelection({ character: 'frogo' }).character, 'pepe');
  assert.equal(sanitizeSelection({ character: 'btc', body: 'tank' }).character, 'pepe');
  assert.equal(sanitizeSelection({ body: 'tank' }).body, 'classic');
  assert.equal(sanitizeTrackId('moon'), 'moon');
  assert.equal(sanitizeTrackId('mars'), 'lake');
  assert.equal(sanitizeTrackId(null), 'lake');
});

test('carousel index wraps', () => {
  assert.equal(stepIndex(19, 1, 20), 0);
  assert.equal(stepIndex(0, -1, 20), 19);
  assert.equal(stepIndex(5, 2, 20), 7);
  assert.equal(stepIndex(3, 1, 0), 0);
});

test('procedural SVG art for every hero, body and track', () => {
  for (const h of HEROES) {
    const s = heroFace(h);
    assert.match(s, /^<svg[^>]*viewBox="0 0 100 108"/);
    assert.ok(!s.includes('undefined') && !s.includes('NaN'), h.id);
  }
  for (const id of BODY_IDS) {
    const s = bodyIcon(id, '#ff5ab4');
    assert.match(s, /^<svg/);
    assert.ok(!s.includes('undefined') && !s.includes('NaN'), id);
  }
  assert.ok(bodyIcon('classic', 'red').includes('#e8304a'), 'bad colour falls back');
  for (const th of ['lake', 'moon', 'city']) assert.match(trackArt(th), /^<svg/);
  const fb = garageFallback(sanitizeSelection({ character: 'mog', number: 42 }), HEROES.find((h) => h.id === 'mog'));
  assert.ok(fb.includes('>42<'));
});
