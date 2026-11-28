// Headless checks for the per-frame world culling (src/render/instance-lod.js): no WebGL.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createInstanceLod } from '../src/render/instance-lod.js';
import { addOutline, makeToonMaterial } from '../src/render/toon.js';

// a row of 100 boxes along +x (x = 0..495 m), each with its own colour
function row({ outline = 0.04, far = false } = {}) {
  const root = new THREE.Group();
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), makeToonMaterial({ vertexColors: false, shared: false }), 100);
  const m = new THREE.Matrix4();
  for (let i = 0; i < 100; i++) {
    mesh.setMatrixAt(i, m.makeTranslation(i * 5, 0, 0));
    mesh.setColorAt(i, new THREE.Color(i / 100, 0, 0));
  }
  if (far) mesh.userData.lodFar = { geometry: new THREE.BoxGeometry(1, 1, 1, 1, 1, 1), distance: 50 };
  root.add(mesh);
  if (outline) addOutline(mesh, { thickness: outline });
  root.updateMatrixWorld(true);
  return { root, mesh };
}

function cam(x, lookX) {
  const c = new THREE.PerspectiveCamera(60, 2, 0.3, 3000);
  c.position.set(x, 2, 0);
  c.lookAt(lookX, 2, 0);
  c.updateMatrixWorld(true);
  c.userData.viewHeightPx = 600;
  return c;
}

test('instance-lod: packs only instances in view, in original order, colours follow', () => {
  const { root, mesh } = row();
  const lod = createInstanceLod(root);
  assert.equal(lod.meshes.length, 1);
  lod.update(cam(250, 1000), 520); // at x=250 looking +x: everything behind is dropped
  assert.ok(mesh.count > 40 && mesh.count < 60, `count ${mesh.count}`);
  const p = new THREE.Vector3();
  const mm = new THREE.Matrix4();
  let prev = -Infinity;
  for (let k = 0; k < mesh.count; k++) {
    mesh.getMatrixAt(k, mm);
    p.setFromMatrixPosition(mm);
    assert.ok(p.x > prev, 'original order kept');
    assert.ok(p.x >= 240, `behind-camera instance kept at ${p.x}`);
    prev = p.x;
    const c = new THREE.Color();
    mesh.getColorAt(k, c);
    assert.ok(Math.abs(c.r - p.x / 500) < 1e-6, 'colour moved with its instance');
  }
  // fog distance limits it too
  lod.update(cam(250, 1000), 100);
  assert.ok(mesh.count < 25, `fog cut ${mesh.count}`);
  // dispose restores the full set
  lod.dispose();
  assert.equal(mesh.count, 100);
  mesh.getMatrixAt(99, mm);
  assert.equal(p.setFromMatrixPosition(mm).x, 495);
});

test('instance-lod: outline hull only holds near instances', () => {
  const { root, mesh } = row({ outline: 0.04 });
  const hull = mesh.children.find((c) => c.userData.isOutline);
  const lod = createInstanceLod(root);
  lod.update(cam(0, 1000), 1000);
  assert.ok(mesh.count >= 99);
  assert.ok(hull.count > 0 && hull.count < 20, `hull ${hull.count}`);
  assert.notEqual(hull.instanceMatrix, mesh.instanceMatrix);
  // looking away from the row: nothing near in view -> hull hidden, no empty draw
  lod.update(cam(-30, -1000), 1000);
  assert.equal(hull.visible, false);
  lod.update(cam(0, 1000), 1000);
  assert.equal(hull.visible, true);
  lod.dispose();
  assert.equal(hull.instanceMatrix, mesh.instanceMatrix);
  assert.equal(hull.count, 100);
});

test('instance-lod: far geometry takes over past lodFar.distance', () => {
  const { root, mesh } = row({ outline: 0, far: true });
  const lod = createInstanceLod(root);
  lod.update(cam(0, 1000), 1000);
  const farMesh = mesh.children.find((c) => c.name.endsWith('_far'));
  assert.ok(farMesh);
  assert.equal(mesh.count + farMesh.count, 100);
  assert.ok(mesh.count >= 10 && mesh.count <= 12, `near ${mesh.count}`);
  lod.dispose();
  assert.ok(!mesh.children.includes(farMesh));
});

test('instance-lod: a mesh animated by someone else is handed back untouched', () => {
  const { root, mesh } = row({ outline: 0 });
  const lod = createInstanceLod(root);
  lod.update(cam(250, 1000), 520);
  mesh.instanceMatrix.needsUpdate = true; // another system writes the matrices
  lod.update(cam(250, 1000), 520);
  assert.equal(mesh.count, 100);
  assert.equal(lod.meshes.length, 0);
});

test('instance-lod: merged meshes draw only the ground cells in view', () => {
  const root = new THREE.Group();
  const parts = [];
  for (let i = 0; i < 40; i++) parts.push(new THREE.BoxGeometry(2, 2, 2, 4, 4, 4).translate(i * 25, 0, (i % 5) * 25));
  const g = new THREE.BufferGeometry();
  // hand-merge (positions + normals + index)
  const pos = [];
  const nor = [];
  const idx = [];
  let base = 0;
  for (const p of parts) {
    pos.push(...p.attributes.position.array);
    nor.push(...p.attributes.normal.array);
    for (const v of p.index.array) idx.push(base + v);
    base += p.attributes.position.count;
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  const total = idx.length;
  const mesh = new THREE.Mesh(g, makeToonMaterial({ shared: false }));
  root.add(mesh);
  addOutline(mesh, { thickness: 0.05 });
  const hull = mesh.children[0];
  root.updateMatrixWorld(true);
  const lod = createInstanceLod(root, { minTris: 100, minRadius: 50 });
  assert.equal(lod.mergedMeshes.length, 1);
  lod.update(cam(500, 2000), 2000);
  assert.ok(g.drawRange.count > 0 && g.drawRange.count < total * 0.75, `drawn ${g.drawRange.count}/${total}`);
  assert.equal(g.drawRange.count % 3, 0);
  assert.notEqual(hull.geometry, g, 'hull has its own near-only index');
  assert.ok(hull.geometry.drawRange.count <= g.drawRange.count);
  assert.equal(hull.geometry.attributes.position, g.attributes.position, 'vertex data shared');
  lod.dispose();
  assert.equal(g.index.count, total);
  assert.equal(g.drawRange.count, Infinity);
  assert.equal(hull.geometry, g);
});
