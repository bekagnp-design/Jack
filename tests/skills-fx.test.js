// Headless checks for render/skills-fx.js (hero skill visuals) and the kart RESET parachute.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createSkillFx } from '../src/render/skills-fx.js';
import { HERO_IDS, HERO_SKILL } from '../src/sim/skills.js';
import { makeKart, updateKart } from '../src/render/kart-model.js';

const kart = (id, x, extra = {}) => ({
  id, x, y: 0, z: 0, heading: 0.3, speed: 20, hero: HERO_IDS[id % 20], skill: HERO_SKILL[HERO_IDS[id % 20]],
  drift: 0, driftTicks: 0, resetTicks: 0, ghostTicks: 0, tetherTo: -1, ramTicks: 0, bounceAir: false, ...extra,
});

test('skills-fx: every hero skill fires, events never throw, pools stay bounded', () => {
  const scene = new THREE.Scene();
  const objs = new Map();
  const fx = createSkillFx(scene, { quality: 'high', getKartObject: (id) => objs.get(id) || null });
  const karts = [0, 1, 2, 3].map((i) => kart(i, i * 6, i === 1 ? { drift: 1, driftTicks: 140 } : {}));
  for (const k of karts) {
    const o = new THREE.Object3D();
    o.position.set(k.x, 0, 0);
    objs.set(k.id, o);
  }
  const snap = {
    karts,
    items: [
      { type: 'trap', skin: 'ice', x: 1, z: 1, heading: 0, owner: 0 },
      { type: 'trap', skin: 'goo', x: 2, z: 1, heading: 0, owner: 1 },
      { type: 'trap', skin: 'hat', x: 3, z: 1, heading: 0, owner: 2, armTicks: 10 },
      { type: 'trap', skin: 'mystery', x: 3, z: 1 },
    ],
  };
  for (const h of HERO_IDS) {
    assert.equal(fx.trigger(h, karts[0], karts[1]), true, h);
    for (let i = 0; i < 20; i++) fx.update(1 / 60, snap);
  }
  assert.equal(fx.trigger('nobody', karts[0]), false);
  const events = [
    { type: 'skill_use', kartId: 0, skill: 'tongue_grapple', hero: 'pepe', archetype: 'grapple', targetId: 1 },
    { type: 'skill_use', kartId: 2, skill: 'boing', hero: 'moodeng', archetype: 'ram', variant: 'bounce', targetId: -1 },
    { type: 'skill_hit', kartId: 1, by: 0, skill: 'bonk_bat' },
    { type: 'skill_end', kartId: 2, skill: 'boing' },
    { type: 'skill_land', kartId: 2, x: 0, z: 0 },
    { type: 'skill_steal', kartId: 3, from: 1, item: 'rocket' },
    { type: 'trap_drop', kartId: 0, x: 0, z: 0, skin: 'ice' },
    { type: 'reset_start', kartId: 2, reason: 'manual', fromX: 0, fromZ: 0, x: 5, y: 4, z: 5 },
    { type: 'reset_land', kartId: 2, x: 5, z: 5 },
    { type: 'hop', kartId: 1 }, { type: 'drift_end', kartId: 1, ticks: 140 },
    { type: 'skill_use', kartId: 99 }, { type: 'unknown' }, null,
  ];
  for (const e of events) fx.event(e, snap);
  // ghost blink + landing squash on the kart objects
  karts[2].ghostTicks = 30;
  for (let i = 0; i < 400; i++) fx.sync(null, snap, 1, 1 / 60);
  assert.ok(fx.activeCount() < 400, `bounded: ${fx.activeCount()}`);
  const trapMeshes = scene.getObjectByName('skillFx').children.filter((c) => c.name.startsWith('skillTrap_'));
  assert.equal(trapMeshes.length, 3, 'ice, goo, hat');
  karts[2].ghostTicks = 0;
  fx.sync(null, snap, 1, 1 / 60);
  assert.equal(objs.get(2).visible, true, 'blink ends visible');
  // draw calls: only a handful of meshes ever exist
  let meshes = 0;
  scene.traverse((o) => o.isMesh && meshes++);
  assert.ok(meshes <= 22, `pooled meshes ${meshes}`);
  fx.reset();
  assert.equal(fx.activeCount(), 0);
  fx.dispose();
  assert.equal(scene.getObjectByName('skillFx'), undefined);
});

test('kart model: RESET parachute opens while falling and folds away after landing', () => {
  const g = makeKart({ character: 'shib', body: 'classic', coin: 'SHIB', number: 2 });
  const ud = g.userData;
  assert.equal(typeof ud.setResetState, 'function');
  const base = { speed: 0, steer: 0, yawRate: 0, onGround: false, vy: 0, spinTicks: 0, slowTicks: 0, boostTicks: 0 };
  for (let rt = 72; rt > 26; rt--) updateKart(g, { ...base, resetTicks: rt }, 1 / 60);
  const chute = g.getObjectByName('parachute');
  assert.ok(chute && chute.visible, 'parachute open during the drop');
  assert.ok(chute.position.y > 1.5, `canopy above the kart ${chute.position.y}`);
  for (let rt = 26; rt > 0; rt--) updateKart(g, { ...base, onGround: true, resetTicks: rt }, 1 / 60);
  for (let i = 0; i < 30; i++) updateKart(g, { ...base, onGround: true, resetTicks: 0 }, 1 / 60);
  assert.equal(chute.visible, false, 'parachute folded away');
  ud.setResetState('fall');
  for (let i = 0; i < 30; i++) updateKart(g, { ...base, onGround: true }, 1 / 60);
  assert.equal(chute.visible, true, 'manual setResetState');
  ud.setResetState('none');
  updateKart(g, base, 1 / 60);
  assert.equal(chute.visible, false);
  ud.dispose();
});
