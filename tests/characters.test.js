// Headless checks for the 20 round-3 heroes (characters.js): data, budgets, expressions,
// light bot heroes, recognisability cues.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CHARACTERS, CHARACTER_IDS, EXPRESSIONS, characterById, makeCharacter, makeHeroLite, disposeHeroCaches,
} from '../src/render/characters.js';
import { HERO_IDS } from '../src/sim/skills.js';

const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

test('heroes: 20 heroes in sim order, each with colours and recognisability cues', () => {
  assert.equal(CHARACTERS.length, 20);
  assert.deepEqual(CHARACTER_IDS, [...HERO_IDS]);
  for (const h of CHARACTERS) {
    assert.match(h.colors.main, /^#[0-9a-f]{6}$/i);
    assert.ok(Array.isArray(h.cues) && h.cues.length >= 3, `${h.id}: cues`);
    assert.ok(h.ticker.length <= 7);
  }
  assert.equal(characterById('frogo').id, 'pepe');
  assert.equal(characterById('nope').id, 'pepe');
});

test('heroes: full detail budget, draw calls and every expression variant', () => {
  for (const id of CHARACTER_IDS) {
    const h = makeCharacter(id);
    const ud = h.userData;
    const head = h.getObjectByName('heroHead');
    const seen = new Set();
    for (const e of EXPRESSIONS) {
      h.setExpression(e);
      seen.add(head.geometry);
      assert.equal(head.children[0].geometry, head.geometry, `${id}/${e}: outline hull follows the face`);
      h.update(1 / 60, { steer: 0.5, accel: 1 });
    }
    assert.ok(seen.size >= 6, `${id}: distinct expression faces (${seen.size})`);
    // ~3000 triangles per hero (worst expression incl. arms x2, MOG shades and dizzy stars)
    assert.ok(ud.maxTriangles() <= 3800, `${id}: ${ud.maxTriangles()} triangles`);
    assert.ok(ud.drawCalls <= 7, `${id}: draw calls ${ud.drawCalls}`);
    // merged: body, head, instanced arms (+ shades for MOG, + stars) - never dozens of meshes
    let meshes = 0;
    h.traverse((o) => o.isMesh && !o.userData.isOutline && meshes++);
    assert.ok(meshes <= 5, `${id}: ${meshes} meshes`);
    // seated size + big head (ART.md: head ~45 % of the seated height)
    h.userData.stars.visible = false;
    h.updateMatrixWorld(true);
    const box = new THREE.Box3();
    h.traverse((o) => { if (o.isMesh && o.visible && !o.userData.isOutline && o.name !== 'dizzyStars') box.expandByObject(o); });
    const hb = new THREE.Box3().expandByObject(head);
    const H = box.max.y - box.min.y;
    assert.ok(H > 0.75 && H < 1.4, `${id}: seated height ${H.toFixed(2)}`);
    assert.ok((hb.max.y - hb.min.y) / H >= 0.42, `${id}: head share ${((hb.max.y - hb.min.y) / H).toFixed(2)}`);
    ud.dispose();
  }
});

test('heroes: signature parts exist (shades, pop mouth, skill pose, hit -> dizzy)', () => {
  const mog = makeCharacter('mog');
  assert.ok(mog.getObjectByName('pixelShades'), 'MOG pixel shades');
  mog.update(1 / 60, { overtake: true });
  assert.equal(mog.userData.expression(), 'smug');
  const pop = makeCharacter('popcat');
  const head = pop.getObjectByName('heroHead');
  const g0 = head.geometry;
  pop.skillPose(1);
  pop.update(1 / 60, {});
  assert.notEqual(head.geometry, g0, 'POPCAT pops its O mouth on the skill pose');
  const bonk = makeCharacter('bonk');
  bonk.update(1 / 60, { hit: true });
  assert.equal(bonk.userData.expression(), 'dizzy');
  for (let i = 0; i < 120; i++) bonk.update(1 / 60, {});
  assert.equal(bonk.userData.expression(), 'happy');
  assert.ok(Math.abs(bonk.scale.y - 1) < 0.05, 'squash spring settles');
  // a long frame never explodes the springs
  bonk.update(5, { hit: true });
  assert.ok(Number.isFinite(bonk.scale.y) && bonk.scale.y > 0.5 && bonk.scale.y < 1.5);
  for (const h of [mog, pop, bonk]) h.userData.dispose();
});

test('heroes: lite bot heroes are cached, light and merge-ready', () => {
  for (const id of CHARACTER_IDS) {
    const a = makeHeroLite(id);
    const b = makeHeroLite(id);
    assert.equal(a, b, `${id}: cached`);
    assert.ok(a.bodyGeo.getAttribute('color') && a.bodyGeo.getAttribute('outlineNormal'));
    let worst = 0;
    for (const e of ['happy', 'angry', 'shocked', 'dizzy']) worst = Math.max(worst, tris(a.head(e)));
    assert.ok(tris(a.bodyGeo) + worst < 2700, `${id}: lite ${tris(a.bodyGeo)} + ${worst}`);
    assert.equal(a.head('happy'), a.head('happy'), 'head variants cached');
  }
  disposeHeroCaches();
});
