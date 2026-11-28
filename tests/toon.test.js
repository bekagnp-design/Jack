// Headless checks for the toon toolkit + cartoon stubs (scene graph only, no WebGL).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  PALETTE, makeGradientTexture, makeToonMaterial, addOutline, removeOutline, ensureOutlineNormals,
  paintVertexColors, bakeVertexAO, makeToonLights, setOutlineVisible,
} from '../src/render/toon.js';
import { CHARACTERS, makeCharacter, characterById, EXPRESSIONS } from '../src/render/characters.js';
import { KART_BODIES, makeKartBody } from '../src/render/kart-bodies.js';
import { createComic } from '../src/render/comic.js';

test('toon: gradient ramp cached, banded, never black', () => {
  const t = makeGradientTexture(3);
  assert.equal(t, makeGradientTexture(3));
  assert.equal(t.image.width, 3);
  assert.equal(t.magFilter, THREE.NearestFilter);
  assert.ok(t.image.data[0] > 90, 'shadow band lifted');
  assert.equal(t.image.data[8], 255);
});

test('toon: materials shared by params, rim injected', () => {
  const a = makeToonMaterial({ color: '#ff0000' });
  const b = makeToonMaterial({ color: 0xff0000 });
  assert.equal(a, b);
  assert.ok(a.isMeshToonMaterial && a.userData.shared);
  assert.notEqual(a, makeToonMaterial({ color: '#ff0000', shared: false }));
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.toon.vertexShader, fragmentShader: THREE.ShaderLib.toon.fragmentShader };
  a.onBeforeCompile(shader);
  assert.ok(shader.fragmentShader.includes('uRimStrength'));
  assert.ok(shader.fragmentShader.includes('#include <opaque_fragment>'));
});

test('toon: outlines on group, instanced, smoothed normals, thickness 0', () => {
  const g = new THREE.Group();
  const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), makeToonMaterial({ color: 'red' }));
  const inst = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 8, 6), makeToonMaterial({ color: 'blue' }), 5);
  inst.count = 3;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(), makeToonMaterial({ color: 'white', transparent: true, opacity: 0.5 }));
  g.add(box, inst, glass);
  const hulls = addOutline(g, { thickness: 0.05 });
  assert.equal(hulls.length, 2);
  assert.ok(hulls.every((h) => h.userData.isOutline && h.material.side === THREE.BackSide));
  const ih = hulls.find((h) => h.isInstancedMesh);
  assert.equal(ih.instanceMatrix, inst.instanceMatrix);
  inst.count = 4; ih.onBeforeRender(); assert.equal(ih.count, 4);
  // box corners: all 3 split vertices at a corner share one smoothed normal
  const on = box.geometry.getAttribute('outlineNormal');
  assert.ok(Math.abs(Math.abs(on.getX(0)) - 1 / Math.sqrt(3)) < 1e-5);
  assert.equal(ensureOutlineNormals(box.geometry), on);
  addOutline(g, { thickness: 0.05 }); // re-adding replaces, no duplicates
  let n = 0; g.traverse((o) => o.userData.isOutline && n++);
  assert.equal(n, 2);
  setOutlineVisible(g, false);
  assert.equal(box.children[0].visible, false);
  assert.equal(removeOutline(g), 2);
  assert.equal(addOutline(g, { thickness: 0 }).length, 0);
  const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: '' };
  hulls[0].material.onBeforeCompile(shader);
  assert.ok(shader.vertexShader.includes('outlineNormal * uOutlineThickness'));
});

test('toon: vertex colour AO darkens the bottom', () => {
  const geo = new THREE.BoxGeometry(1, 2, 1, 1, 4, 1);
  paintVertexColors(geo, '#ffffff');
  bakeVertexAO(geo, { strength: 0.5 });
  const pos = geo.getAttribute('position');
  const col = geo.getAttribute('color');
  let top = 0, bottom = 1;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) > 0.99) top = Math.max(top, col.getX(i));
    if (pos.getY(i) < -0.99) bottom = Math.min(bottom, col.getX(i));
  }
  assert.ok(top > 0.95 && bottom < 0.5, `top ${top} bottom ${bottom}`);
});

test('toon: palette themes + lights', () => {
  for (const t of ['lake', 'moon', 'city']) {
    assert.match(PALETTE.themes[t].skyTop, /^#[0-9a-f]{6}$/);
    assert.ok(makeToonLights(t).userData.sun.isDirectionalLight);
  }
});

test('characters stub: 20 heroes, contract', () => {
  assert.equal(CHARACTERS.length, 20);
  assert.equal(new Set(CHARACTERS.map((c) => c.id)).size, 20);
  assert.equal(characterById('frogo').id, 'pepe');
  const h = makeCharacter('doge');
  assert.equal(typeof h.setExpression, 'function');
  for (const e of EXPRESSIONS) h.setExpression(e);
  for (let i = 0; i < 10; i++) h.update(1 / 60, { steer: 1, accel: 1, hit: i === 0, boost: true });
  assert.ok(h.userData.head && h.userData.dispose);
  h.userData.dispose();
});

test('kart bodies stub: 8 bodies with anchors', () => {
  assert.equal(KART_BODIES.length, 8);
  for (const b of KART_BODIES) {
    const g = makeKartBody(b.id, { color: '#3a5cff', coin: 'DOGE', number: 7 });
    assert.equal(g.userData.wheelAnchors.length, 4);
    assert.ok(g.userData.seat && g.userData.steeringWheel);
    g.userData.dispose();
  }
});

test('comic stub: lifetimes', () => {
  const scene = new THREE.Scene();
  const c = createComic(scene, new THREE.PerspectiveCamera());
  c.burst('BOOM', { x: 0, y: 0, z: 0 });
  c.coinRain({ x: 0, y: 0, z: 0 });
  c.confetti({ x: 0, y: 0, z: 0 });
  assert.equal(c.activeCount(), 3);
  for (let i = 0; i < 150; i++) c.update(1 / 60);
  assert.equal(c.activeCount(), 0);
  c.dispose();
});

test('characters: hero springs stay bounded on long frames (hit at 10 fps)', () => {
  for (const id of ['pepe', 'mog', 'doge']) {
    const h = makeCharacter(id, { outline: false });
    for (let i = 0; i < 120; i++) h.update(0.1, { hit: i % 30 === 0, steer: i % 2 ? 1 : -1, boost: i % 7 === 0 });
    for (const v of h.scale.toArray()) assert.ok(Number.isFinite(v) && v > 0.5 && v < 1.5, `${id} scale ${v}`);
    assert.ok(Math.abs(h.userData.head.rotation.x) < 1, `${id} head roll`);
  }
});
