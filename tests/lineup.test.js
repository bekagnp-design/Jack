// Integration: bot line-up (7 other heroes, varied bodies) is deterministic and cosmetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pickBotLineup, applyLineup } from '../src/lineup.js';
import { CHARACTERS } from '../src/render/characters.js';
import { KART_BODY_IDS } from '../src/render/kart-bodies.js';
import { createRace, step, stateHash } from '../src/sim/race.js';
import { lakeForest } from '../src/sim/tracks/index.js';
import * as THREE from 'three';

const HERO_IDS = CHARACTERS.map((c) => c.id);

test('lineup: 7 distinct heroes, never the player, 7 distinct bodies other than the player', () => {
  for (let seed = 1; seed < 200; seed++) {
    const player = { character: HERO_IDS[seed % 20], body: KART_BODY_IDS[seed % 8] };
    const l = pickBotLineup(seed, player);
    assert.equal(l.length, 7);
    const heroes = new Set(l.map((x) => x.character));
    assert.equal(heroes.size, 7);
    assert.ok(!heroes.has(player.character));
    for (const h of heroes) assert.ok(HERO_IDS.includes(h));
    const bodies = new Set(l.map((x) => x.body));
    assert.equal(bodies.size, 7);
    assert.ok(!bodies.has(player.body));
    for (const x of l) assert.ok(typeof x.name === 'string' && x.name.length > 0);
  }
});

test('lineup: same seed -> same field; seeds vary the field', () => {
  const p = { character: 'doge', body: 'classic' };
  assert.deepEqual(pickBotLineup(1234, p), pickBotLineup(1234, p));
  const fields = new Set();
  for (let s = 0; s < 30; s++) fields.add(pickBotLineup(s, p).map((x) => x.character).join());
  assert.ok(fields.size > 20);
  assert.equal(pickBotLineup('abc', p).length, 7);
});

test('lineup: applying it to a race changes nothing in the sim', () => {
  const player = { character: 'pepe', body: 'rocket', color: '#e8304a', coin: 'LAMBRO', number: 1 };
  const a = createRace({ seed: 77, track: lakeForest, player: { livery: player } });
  const b = applyLineup(createRace({ seed: 77, track: lakeForest, player: { livery: player } }), player);
  assert.equal(b.karts[0].livery.character, 'pepe');
  for (const k of b.karts.slice(1)) assert.ok(k.livery.character && k.livery.body && k.livery.coin);
  for (let i = 0; i < 900; i++) {
    step(a, { left: i % 120 < 30, right: false, useItem: i % 200 === 0 });
    step(b, { left: i % 120 < 30, right: false, useItem: i % 200 === 0 });
  }
  assert.equal(stateHash(a), stateHash(b));
});

test('player kart (full hero) reacts: overtake -> smug, overtaken -> angry, hit -> dizzy, finish -> cheer', async () => {
  const { makeKart, updateKart } = await import('../src/render/kart-model.js');
  const g = makeKart({ character: 'doge', body: 'sofa', color: '#3a5cff', coin: 'DOGO', number: 5 }, { hero: 'full' });
  assert.equal(g.userData.realHero, true);
  const hero = g.userData.hero;
  const base = { speed: 20, steer: 0, onGround: true, spinTicks: 0, place: 4, finished: false };
  const run = (k, n = 6) => { for (let i = 0; i < n; i++) updateKart(g, k, 1 / 60); };
  run(base, 30);
  run({ ...base, place: 3 }, 2);
  assert.equal(hero.userData.expression(), 'smug');
  run({ ...base, place: 3 }, 200); // settle back to happy
  run({ ...base, place: 5 }, 2);
  assert.equal(g.userData.anim.expr, 'angry');
  run({ ...base, place: 5, spinTicks: 90 }, 3);
  assert.equal(hero.userData.expression(), 'dizzy');
  run({ ...base, place: 5 }, 300);
  run({ ...base, place: 5, finished: true }, 120);
  // cheer: both mitts raised well above the steering-wheel grip
  const y = new THREE.Vector3();
  hero.userData.armL.getWorldPosition(y);
  const cheerY = y.y;
  run({ ...base, place: 5, finished: false }, 120);
  hero.userData.armL.getWorldPosition(y);
  assert.ok(cheerY > y.y + 0.1, `cheer raises the arms (${cheerY.toFixed(2)} vs ${y.y.toFixed(2)})`);
  g.userData.dispose();
});
