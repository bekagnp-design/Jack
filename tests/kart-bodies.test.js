// Headless checks for the 8 cartoon kart bodies + hero seating (geometry/scene graph only).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  makeKart, updateKart, countTriangles, KART_LIVERIES, REAR_WHEEL_OFFSETS, FRONT_WHEEL_OFFSETS,
  defaultHeroFor, defaultBodyFor, HERO_EXPRESSIONS,
} from '../src/render/kart-model.js';
import { KART_BODIES, KART_BODY_IDS, WHEEL_LAYOUT, makeKartBody, stickerCoin } from '../src/render/kart-bodies.js';
import { CHARACTER_IDS } from '../src/render/characters.js';

const meshCount = (g) => {
  let n = 0;
  g.traverse((o) => o.isMesh && n++);
  return n;
};

test('kart bodies: 8 bodies, shared wheel set, phone budget, sane size', () => {
  assert.equal(KART_BODIES.length, 8);
  for (const [i, body] of KART_BODY_IDS.entries()) {
    const character = CHARACTER_IDS[(i * 3) % CHARACTER_IDS.length];
    const g = makeKart({ character, body, color: '#3a5cff', coin: 'DOGE', number: 7 });
    const ud = g.userData;
    assert.equal(ud.bodyId, body);
    assert.equal(ud.character, character);
    // identical wheel positions for every body (physics/fx offsets match the visuals)
    assert.deepEqual(ud.wheels.map((w) => w.name), ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR']);
    assert.equal(ud.wheels[2].position.x, REAR_WHEEL_OFFSETS[0].x);
    assert.equal(ud.wheels[3].position.z, REAR_WHEEL_OFFSETS[1].z);
    assert.equal(ud.wheels[0].position.x, FRONT_WHEEL_OFFSETS[0].x);
    assert.equal(ud.wheels[0].position.y, WHEEL_LAYOUT.front.r);
    assert.equal(ud.wheels[2].position.y, WHEEL_LAYOUT.rear.r);
    assert.ok(WHEEL_LAYOUT.front.x - WHEEL_LAYOUT.rear.x === 1.05, 'sim wheelbase');
    // draw calls: shell + outline + wheels + wheel outline + head + head outline (+ shadow in a browser)
    assert.ok(meshCount(g) <= 7, `${body}: draw calls ${meshCount(g)}`);
    const tris = countTriangles(g);
    assert.ok(tris < 7500, `${body}: triangles ${tris}`); // bots <= 8k (REALISM.md), raised after the emblem decals
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g, true);
    const size = box.getSize(new THREE.Vector3());
    assert.ok(size.x > 1.6 && size.x < 2.3, `${body}: length ${size.x}`);
    assert.ok(size.z > 1.4 && size.z < 1.65, `${body}: width ${size.z}`);
    assert.ok(Math.abs(box.min.y) < 0.02, `${body}: min y ${box.min.y}`);
    assert.ok(box.max.y > 0.95 && box.max.y < 1.45, `${body}: height ${box.max.y}`);
    ud.dispose();
  }
});

test('kart bodies: standalone body contract (anchors, outline toggle)', () => {
  for (const id of KART_BODY_IDS) {
    const b = makeKartBody(id, { color: '#ff4d6d', coin: 'PEPU', number: 3 });
    const ud = b.userData;
    assert.equal(ud.wheelAnchors.length, 4);
    assert.ok(ud.seat && ud.steeringWheel && ud.exhaust && ud.liveryAnchors.left && ud.liveryAnchors.right && ud.liveryAnchors.front);
    assert.equal(meshCount(b), 2, 'one merged shell + one outline');
    assert.ok(ud.shell.geometry.getAttribute('outlineNormal'));
    assert.ok(ud.exhaust.position.x < -0.8);
    ud.dispose();
    const noOutline = makeKartBody(id, { outline: false });
    assert.equal(meshCount(noOutline), 1);
    noOutline.userData.dispose();
  }
});

test('kart model: every hero seats with 5 expression heads; low quality drops outlines', () => {
  for (const id of CHARACTER_IDS) {
    const g = makeKart({ character: id, body: 'classic', color: '#ffd21f', coin: id, number: 1 });
    const head = g.getObjectByName('heroHead');
    assert.ok(head, `${id}: head mesh`);
    const seen = new Set();
    for (const e of HERO_EXPRESSIONS.filter((x) => x !== 'blink')) {
      g.userData.hero.setExpression(e);
      seen.add(head.geometry);
      assert.equal(head.children[0].geometry, head.geometry, 'outline hull follows the expression');
    }
    assert.equal(seen.size, 4, `${id}: distinct expression geometry`);
    g.userData.dispose();
  }
  const low = makeKart({ character: 'doge', body: 'sofa' }, { quality: 'low' });
  assert.equal(meshCount(low), 3, 'low: shell + wheels + head');
  low.userData.dispose();
});

test('kart model: liveries without hero/body get 8 distinct heroes and bodies; old API works', () => {
  const heroes = new Set(KART_LIVERIES.map(defaultHeroFor));
  const bodies = new Set(KART_LIVERIES.map(defaultBodyFor));
  assert.equal(heroes.size, 8);
  assert.equal(bodies.size, 8);
  const g = makeKart({ color: '#3a5cff', coin: 'MOONCAT', number: 7 });
  assert.ok(g.userData.driver && g.userData.head && g.userData.body && g.userData.steeringWheel);
  g.userData.dispose();
  const alias = makeKart({ character: 'frogo', body: 'nope', coin: 'NOPE', number: 8 });
  assert.equal(alias.userData.character, 'pepe');
  assert.ok(KART_BODY_IDS.includes(alias.userData.bodyId), 'unknown body falls back to a real one');
  alias.userData.dispose();
  assert.equal(stickerCoin('DOGE').ticker, 'DOGE');
  assert.equal(stickerCoin('pengu').ticker, 'PENGU');
  assert.equal(stickerCoin('PEPU').id, 'PEPU');
});

test('kart model: hits make the hero dizzy and pop the body; landings squash', () => {
  const g = makeKart({ character: 'bonk', body: 'barrel', color: '#ff8c1a', coin: 'BONK', number: 4 });
  const ud = g.userData;
  const base = { speed: 10, steer: 0, yawRate: 0, slip: 0, onGround: true, vy: 0, spinTicks: 0, slowTicks: 0, boostTicks: 0 };
  for (let i = 0; i < 10; i++) updateKart(g, base, 1 / 60);
  updateKart(g, { ...base, spinTicks: 60 }, 1 / 60);
  for (let i = 0; i < 8; i++) updateKart(g, { ...base, spinTicks: 50 }, 1 / 60);
  assert.equal(ud.anim.expr, 'dizzy');
  assert.ok(ud.body.position.y > 0.3, `pop ${ud.body.position.y}`);
  for (let i = 0; i < 120; i++) updateKart(g, base, 1 / 60);
  assert.equal(ud.anim.expr, 'happy', 'back to happy after the hold');
  assert.ok(Math.abs(ud.body.scale.y - 1) < 0.02, 'spring settles');
  // airborne -> landing with a downward speed squashes the body
  for (let i = 0; i < 5; i++) updateKart(g, { ...base, onGround: false, vy: -5 }, 1 / 60);
  updateKart(g, base, 1 / 60);
  let minY = 1;
  for (let i = 0; i < 14; i++) {
    updateKart(g, base, 1 / 60);
    minY = Math.min(minY, ud.body.scale.y);
  }
  assert.ok(minY < 0.9, `landing squash ${minY}`);
  // steering wheel is instance 4 of the wheel InstancedMesh and follows the rig
  updateKart(g, { ...base, steer: 1 }, 0.1);
  g.updateMatrixWorld(true);
  const im = g.getObjectByName('wheels');
  assert.equal(im.count, 5);
  const m = new THREE.Matrix4();
  im.getMatrixAt(4, m);
  const p = new THREE.Vector3().setFromMatrixPosition(m);
  assert.ok(p.y > 0.4 && p.y < 1.0, `steering wheel height ${p.y}`);
  ud.dispose();
});

test('kart model: hero "full" seats the characters.js hero on every body', () => {
  for (const [i, body] of KART_BODY_IDS.entries()) {
    const character = CHARACTER_IDS[(i * 5 + 2) % CHARACTER_IDS.length];
    const g = makeKart({ character, body, color: '#38b6ff', coin: character, number: i }, { hero: 'full' });
    const ud = g.userData;
    assert.equal(ud.realHero, true, `${body}: real hero seated`);
    assert.ok(ud.driver.getObjectByName('heroBody') && ud.driver.getObjectByName('heroHead'));
    assert.equal(g.getObjectByName('shell').geometry.attributes.position.count > 0, true);
    const base = { speed: 12, steer: 0.5, yawRate: 0.3, slip: 0, onGround: true, vy: 0, spinTicks: 0, slowTicks: 0, boostTicks: 0, place: 3 };
    for (let k = 0; k < 20; k++) updateKart(g, base, 1 / 60);
    updateKart(g, { ...base, spinTicks: 60, place: 4 }, 1 / 60);
    updateKart(g, { ...base, spinTicks: 59, place: 2 }, 1 / 60);
    g.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(g, true);
    assert.ok(box.max.y < 1.6, `${body}: height ${box.max.y}`);
    ud.dispose();
  }
});
