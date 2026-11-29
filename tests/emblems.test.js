// Coin emblems: one original symbol per hero coin, shared SVG data, legacy ids resolve.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COINS, COIN_IDS, LEGACY_COIN_ALIAS, coinById } from '../src/sim/liveries.js';
import { CHARACTERS } from '../src/render/characters.js';
import { EMBLEM_KEYS, emblemSvg } from '../src/emblems.js';
import { coinSticker } from '../src/ui/icons.js';

test('20 coins, one per hero, each with its own emblem symbol', () => {
  assert.equal(COINS.length, 20);
  assert.deepEqual(COINS.map((c) => c.id), CHARACTERS.map((h) => h.ticker));
  assert.equal(new Set(COINS.map((c) => c.glyph)).size, 20);
  for (const c of COINS) assert.ok(EMBLEM_KEYS.includes(c.glyph), c.id);
});

test('legacy coin ids stay valid and resolve to a hero emblem', () => {
  for (const [old, hero] of Object.entries(LEGACY_COIN_ALIAS)) {
    assert.ok(COIN_IDS.includes(old));
    const c = coinById(old);
    assert.equal(c.id, old);
    assert.equal(c.glyph, coinById(hero).glyph);
  }
});

test('emblem svg is well formed with and without ticker', () => {
  for (const c of COINS) {
    for (const ticker of [true, false]) {
      const s = emblemSvg(c, { ticker });
      assert.match(s, /^<svg[\s\S]*<\/svg>$/);
      assert.equal(s.includes('<text'), ticker);
      assert.ok(!/NaN|undefined/.test(s), c.id);
    }
    assert.match(coinSticker(c.id), /<svg/);
  }
});
