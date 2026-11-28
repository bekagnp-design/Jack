// Headless checks for the kart model + fx (no WebGL needed: geometry/scene graph only).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { makeKart, updateKart, countTriangles, KART_LIVERIES, EXHAUST_OFFSET } from '../src/render/kart-model.js';
import { createFx } from '../src/render/fx.js';

test('kart model: contract, budget, named parts', () => {
  const g = makeKart(KART_LIVERIES[3]);
  const ud = g.userData;
  assert.equal(ud.wheels.length, 4);
  assert.deepEqual(ud.wheels.map((w) => w.name), ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR']);
  assert.equal(ud.frontWheels[0], ud.wheels[0]);
  assert.ok(ud.driver && ud.head && ud.body && ud.steeringWheel);
  assert.equal(typeof ud.update, 'function');
  assert.equal(typeof ud.dispose, 'function');
  const tris = countTriangles(g);
  // round 3: nicer lite heroes + ticker plates; outline hulls are counted too (x2)
  assert.ok(tris < 7000, `triangles ${tris}`);
  let meshes = 0;
  g.traverse((o) => o.isMesh && meshes++);
  assert.ok(meshes <= 7, `draw calls ${meshes}`);
  // size: ~1.9 m long, ~1.35 m wide, nose +x, sits on the ground
  g.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(g, true);
  const size = box.getSize(new THREE.Vector3());
  assert.ok(size.x > 1.8 && size.x < 2.4, `length ${size.x}`);
  assert.ok(size.z > 1.25 && size.z < 1.7, `width ${size.z}`);
  assert.ok(box.min.y > -0.02 && box.min.y < 0.03, `min y ${box.min.y}`);
  assert.ok(box.max.y > 0.85 && box.max.y < 1.3, `height ${box.max.y}`);
  assert.ok(EXHAUST_OFFSET.x < -0.8);
  ud.dispose();
});

test('kart model: update animates wheels, steering, roll', () => {
  const g = makeKart({ color: '#3a5cff', coin: 'MOONCAT', number: 7 });
  const ud = g.userData;
  for (let i = 0; i < 30; i++) updateKart(g, { speed: 20, steer: 1, yawRate: 0.8, slip: 0.1 }, 1 / 60);
  assert.ok(ud.wheels[0].rotation.z !== 0, 'front wheels spin');
  assert.ok(ud.frontWheels[0].rotation.y < -0.2, 'steer right => wheels yaw toward +z');
  assert.ok(ud.body.rotation.x < 0, 'right turn rolls body to the left');
  assert.ok(ud.steeringWheel.rotation.x > 0);
  // instanced wheel matrices follow the pivots
  g.updateMatrixWorld(true);
  const im = g.getObjectByName('wheels');
  const m = new THREE.Matrix4();
  im.getMatrixAt(0, m);
  ud.wheels[0].updateMatrix();
  const a = m.elements;
  const b = ud.wheels[0].matrix.elements;
  for (let i = 0; i < 16; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-5, `matrix[${i}]`);
  ud.dispose();
});

test('fx: sync/event over fake snapshots does not throw and pools stay bounded', () => {
  const scene = new THREE.Scene();
  const fx = createFx(scene);
  const kart = (id, x, extra = {}) => ({ id, x, y: 0, z: 0, heading: 0.3, vx: 10, vz: 0, speed: 10, yawRate: 0.5, steer: 0.5, slip: 0.4, surface: 'road', shieldTicks: 100, boostTicks: 20, spinTicks: 0, ...extra });
  let snap = null;
  for (let t = 0; t < 400; t++) {
    snap = {
      tick: t,
      karts: [kart(0, t * 0.16), kart(1, 5, { surface: 'grass' })],
      items: [
        { id: 1, type: 'rocket', x: t * 0.5, z: 2, heading: 0, trackIndex: -1 },
        { id: 2, type: 'oil', x: 3, z: 3, ttl: 500 },
        { id: 3, type: 'bomb', x: 6, z: 3, armTicks: 0, ttl: 50 },
      ],
      boxes: [{ id: 0, x: 0, y: 0, z: 5, active: t % 100 < 50 }],
      events: t % 50 === 0 ? [{ type: 'bomb_explode', x: 6, z: 3 }, { type: 'hit', kartId: 1, cause: 'rocket' }, { type: 'turbo', kartId: 0 }] : [],
    };
    fx.sync(snap, 0.5, null, 1 / 60);
  }
  fx.event({ type: 'finish', kartId: 0, rank: 1 });
  fx.event({ type: 'collide', a: 0, b: -1, impulse: 6 });
  fx.sync({ ...snap, tick: 401 }, 1, null, 1 / 60);
  const byName = (n) => fx.group.getObjectByName(n);
  assert.equal(byName('rockets').count, 1);
  assert.equal(byName('oilSlicks').count, 1);
  assert.equal(byName('bombs').count, 1);
  assert.equal(byName('shields').count, 2);
  assert.ok(byName('flames').count >= 3);
  assert.equal(byName('itemBoxes').count, 1);
  fx.reset();
  fx.dispose();
  assert.equal(scene.children.length, 0);
});
