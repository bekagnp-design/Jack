// Lively cartoon props for Lake Forest (ART.md section 8), all procedural:
//   life mesh   ONE merged, vertex-coloured toon mesh (+1 outline) animated in the vertex
//               shader (LIFE_CHUNK): inflatable arches, flags + bunting, party balloons,
//               hot-air balloons, the windmill tower, cheering animals (bears, deer, bunnies,
//               foxes, ducks), the waterfall cliff and its bubbling foam
//   crowd       instanced bobbing critters for the grandstands (+1 outline on high)
//   windmill    spinning sails (1 mesh + 1 outline)
//   waterfall   scrolling toon water sheet (1) + spray points (1)
//   flowers     instanced flower patches (1)
// All placement keeps clear of the drivable area (wall line), the lake, pond and stream.
import * as THREE from 'three';
import { makeToonMaterial, addOutline, INK } from '../toon.js';
import { prng } from './noise.js';
import { streamWaterY } from './terrain.js';
import {
  PartBuilder, PRIM, worldTime, worldHype, LIFE_CHUNK, LIFE_PARS, makeAnimatedToon, addAnimatedOutline,
} from './toonfx.js';

const UP = new THREE.Vector3(0, 1, 0);
const ACCENTS = ['#ff4d6d', '#ffd21f', '#38b6ff', '#a66cff', '#3ddc84', '#ff8c1a'];
const CREAM = 0xfffaf0;
const INKC = 0x1b1030;

// ---------------------------------------------------------------------------------------
// local-frame placement: local +x = facing (fx, fz), local +z = right of that, +y up
const _q = new THREE.Quaternion();
const _ql = new THREE.Quaternion();
const _e = new THREE.Euler();
function rig(pb, x, y, z, fx, fz) {
  const yaw = -Math.atan2(fz, fx);
  const qy = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
  const rx = -fz;
  const rz = fx;
  return (geo, [lx, ly, lz], scale, color, anim = [0, 0, 0, 0], rot = [0, 0, 0], extra = {}) => {
    _ql.setFromEuler(_e.set(rot[0], rot[1], rot[2], 'YXZ'));
    _q.copy(qy).multiply(_ql);
    pb.add(geo, { pos: [x + fx * lx + rx * lz, y + ly, z + fz * lx + rz * lz], quat: _q, scale, color, anim, ...extra });
  };
}

function triPrism(w, h, depth) {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(w, h / 2);
  shape.lineTo(0, h);
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  g.translate(0, -h / 2, -depth / 2);
  g.deleteAttribute('uv');
  return g;
}
const FLAG = triPrism(1.5, 0.95, 0.05);
const PENNANT = (() => {
  const g = triPrism(0.45, 0.38, 0.03);
  g.rotateZ(-Math.PI / 2); // point down
  g.translate(-0.19, 0, 0);
  return g;
})();
const SLICES = Array.from({ length: 8 }, (_, k) => {
  const g = new THREE.SphereGeometry(1, 3, 10, (k * Math.PI) / 4, Math.PI / 4);
  g.deleteAttribute('uv');
  return g;
});

// ---------------------------------------------------------------------------------------
// animals (cheering by the track). Each takes (put, phase) in a local frame facing the road.
function bear(put, ph, color = '#8a5a33') {
  const a = [ph, 0.14, 0, 0];
  const arm = [ph, 0.14, 0.1, 0];
  put(PRIM.sphere, [0, 0.7, 0], [0.55, 0.68, 0.52], color, a);
  put(PRIM.sphere, [0.42, 0.65, 0], [0.12, 0.42, 0.36], 0xffe8c8, a);
  put(PRIM.sphere, [0, 1.5, 0], 0.44, color, a);
  for (const s of [-1, 1]) {
    put(PRIM.sphereLo, [-0.02, 1.86, s * 0.3], 0.15, color, a);
    put(PRIM.sphereLo, [0.33, 1.62, s * 0.15], 0.07, INKC, a);
    put(PRIM.cylLo, [0.1, 1.45, s * 0.55], [0.11, 0.7, 0.11], color, arm, [s * 0.6, 0, 0]);
    put(PRIM.sphereLo, [0.12, 1.8, s * 0.75], 0.14, color, arm);
  }
  put(PRIM.sphereLo, [0.36, 1.4, 0], [0.2, 0.15, 0.22], 0xffe8c8, a);
  put(PRIM.sphereLo, [0.55, 1.45, 0], 0.07, INKC, a);
}
function deer(put, ph) {
  const a = [ph, 0.05, 0, 0];
  const head = [ph, 0.05, 0.04, 0];
  const body = 0xc98a4a;
  put(PRIM.sphere, [0, 1.05, 0], [0.62, 0.42, 0.36], body, a);
  for (const [x, z] of [[0.35, 0.2], [0.35, -0.2], [-0.35, 0.2], [-0.35, -0.2]]) put(PRIM.cylLo, [x, 0.45, z], [0.07, 0.95, 0.07], 0x8a5a33, [ph, 0.05, 0, 0]);
  put(PRIM.cylLo, [0.5, 1.45, 0], [0.13, 0.7, 0.13], body, head, [0, 0, -0.5]);
  put(PRIM.sphere, [0.7, 1.85, 0], [0.3, 0.27, 0.27], body, head);
  put(PRIM.sphereLo, [0.95, 1.8, 0], [0.13, 0.1, 0.12], 0xffe8c8, head);
  put(PRIM.sphereLo, [1.05, 1.82, 0], 0.05, INKC, head);
  put(PRIM.sphereLo, [-0.6, 1.2, 0], 0.13, CREAM, a);
  for (const s of [-1, 1]) {
    put(PRIM.sphereLo, [0.86, 1.94, s * 0.13], 0.06, INKC, head);
    put(PRIM.cone, [0.62, 2.1, s * 0.22], [0.08, 0.25, 0.05], body, head, [s * 0.9, 0, 0]);
    // antlers: a main beam and two tines
    put(PRIM.cylLo, [0.62, 2.35, s * 0.15], [0.035, 0.6, 0.035], 0xffe0b0, head, [s * 0.4, 0, 0]);
    put(PRIM.cylLo, [0.7, 2.45, s * 0.32], [0.03, 0.3, 0.03], 0xffe0b0, head, [s * 1.2, 0, 0.3]);
    put(PRIM.sphereLo, [0.62, 2.65, s * 0.28], 0.06, 0xffe0b0, head);
  }
}
function bunny(put, ph, color = '#ffffff') {
  const a = [ph, 0.32, 0, 0];
  const ear = [ph, 0.32, 0.03, 0];
  put(PRIM.sphere, [0, 0.42, 0], [0.32, 0.4, 0.3], color, a);
  put(PRIM.sphere, [0.12, 0.95, 0], 0.27, color, a);
  put(PRIM.sphereLo, [-0.3, 0.32, 0], 0.12, CREAM, a);
  for (const s of [-1, 1]) {
    put(PRIM.cylLo, [0.08, 1.4, s * 0.1], [0.07, 0.55, 0.1], color, ear, [s * 0.2, 0, -0.1]);
    put(PRIM.sphereLo, [0.33, 1.02, s * 0.11], 0.05, INKC, a);
  }
  put(PRIM.sphereLo, [0.38, 0.92, 0], 0.05, 0xff8fab, a);
}
function fox(put, ph) {
  const a = [ph, 0.1, 0, 0];
  const tail = [ph, 0.1, 0.12, 0];
  const c = 0xff8c1a;
  put(PRIM.sphere, [0, 0.62, 0], [0.5, 0.34, 0.3], c, a);
  put(PRIM.sphere, [0.42, 0.55, 0], [0.18, 0.26, 0.24], CREAM, a);
  for (const [x, z] of [[0.3, 0.15], [0.3, -0.15], [-0.3, 0.15], [-0.3, -0.15]]) put(PRIM.cylLo, [x, 0.25, z], [0.06, 0.5, 0.06], 0x4a2a1a, a);
  put(PRIM.sphere, [0.5, 1.0, 0], 0.27, c, a);
  put(PRIM.cone, [0.78, 0.95, 0], [0.12, 0.3, 0.12], CREAM, a, [0, 0, -Math.PI / 2]);
  put(PRIM.sphereLo, [0.93, 0.95, 0], 0.05, INKC, a);
  for (const s of [-1, 1]) {
    put(PRIM.cone, [0.45, 1.3, s * 0.14], [0.1, 0.28, 0.08], c, a);
    put(PRIM.sphereLo, [0.7, 1.08, s * 0.1], 0.045, INKC, a);
  }
  put(PRIM.sphere, [-0.65, 0.85, 0], [0.42, 0.2, 0.2], c, tail, [0, 0, 0.6]);
  put(PRIM.sphereLo, [-0.98, 1.08, 0], 0.15, CREAM, tail);
}
function duck(put, ph, swim = false) {
  const a = swim ? [ph, 0, 0, 0.06] : [ph, 0.12, 0, 0];
  const wing = swim ? [ph, 0, 0.03, 0.06] : [ph, 0.12, 0.1, 0];
  put(PRIM.sphere, [0, 0.3, 0], [0.42, 0.3, 0.32], 0xffd21f, a);
  put(PRIM.sphere, [0.3, 0.7, 0], 0.21, 0xffd21f, a);
  put(PRIM.cone, [0.55, 0.68, 0], [0.09, 0.22, 0.12], 0xff8c1a, a, [0, 0, -Math.PI / 2]);
  put(PRIM.cone, [-0.42, 0.42, 0], [0.12, 0.2, 0.12], 0xffd21f, a, [0, 0, 1.2]);
  for (const s of [-1, 1]) {
    put(PRIM.sphereLo, [0.43, 0.78, s * 0.1], 0.045, INKC, a);
    put(PRIM.sphereLo, [-0.02, 0.36, s * 0.3], [0.25, 0.12, 0.08], 0xffe680, wing, [s * 0.5, 0, 0]);
  }
}

// ---------------------------------------------------------------------------------------
function addArch(pb, track, s, colors, placer) {
  const c = track.sampleAt(s);
  const wl = c.w + 1.2 + c.r;
  const span = wl + 0.7;
  const H = Math.min(11, span * 0.62);
  for (const side of [-1, 1]) {
    const lx = c.x + c.nx * span * side;
    const lz = c.z + c.nz * span * side;
    if (placer.trackClearance(lx, lz) < 0.2 || placer.inWater(lx, lz)) return false;
  }
  const put = rig(pb, c.x, c.y - 0.3, c.z, c.nx, c.nz); // local x = across the road
  const tube = 0.85;
  for (let k = 0; k < 8; k++) {
    // unit-radius arc piece (rotated into place first, then stretched to span x height)
    const g = new THREE.TorusGeometry(1, tube / span, 8, 4, Math.PI / 8).rotateZ((k * Math.PI) / 8);
    g.deleteAttribute('uv');
    put(g, [0, 0, 0], [span, H, span], colors[k % 2], [0, 0, 0, 0], [0, 0, 0], {
      animFn: (x, y) => [s * 0.01, 0, 0, Math.max(0, y - c.y) * 0.012],
    });
    g.dispose();
  }
  // fat feet + party balloons at both legs
  for (const side of [-1, 1]) {
    put(PRIM.sphere, [side * span, 0.5, 0], [1.2, 0.8, 1.2], colors[1], [0, 0, 0, 0]);
    balloonCluster(pb, c.x + c.nx * (span + 1.6) * side, c.y - 0.3, c.z + c.nz * (span + 1.6) * side, s * 0.3 + side);
  }
  placer.reserve(c.x + c.nx * span, c.z + c.nz * span, 3);
  placer.reserve(c.x - c.nx * span, c.z - c.nz * span, 3);
  return true;
}

function balloonCluster(pb, x, y, z, seed) {
  const r = prng((seed * 1000) | 0 || 7);
  const n = 5 + Math.floor(r() * 3);
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + r();
    const d = 0.35 + r() * 0.3;
    const bx = x + Math.cos(a) * d;
    const bz = z + Math.sin(a) * d;
    const by = y + 2.4 + r() * 1.1;
    const ph = r() * 6;
    const sw = (yy) => [ph, 0, 0, Math.max(0, (yy - y) / (by - y)) * 0.18];
    pb.add(PRIM.sphereLo, { pos: [bx, by, bz], scale: [0.36, 0.44, 0.36], color: ACCENTS[Math.floor(r() * ACCENTS.length)], animFn: (vx, vy) => sw(vy) });
    // string from the ground peg to the balloon
    const sx = (bx + x) / 2;
    const sz = (bz + z) / 2;
    const len = Math.hypot(bx - x, by - 0.4 - y, bz - z);
    const dir = new THREE.Vector3(bx - x, by - 0.4 - y, bz - z).normalize();
    pb.add(PRIM.cylLo, { pos: [sx, (y + by - 0.4) / 2, sz], quat: new THREE.Quaternion().setFromUnitVectors(UP, dir), scale: [0.015, len, 0.015], color: CREAM, animFn: (vx, vy) => sw(vy) });
  }
  pb.add(PRIM.cylLo, { pos: [x, y + 0.15, z], scale: [0.12, 0.3, 0.12], color: 0x4a2a7a });
}

function hotAirBalloon(pb, x, y, z, r, colors, ph) {
  const anim = [ph, 0, 0, 2.2];
  for (let k = 0; k < 8; k++) pb.add(SLICES[k], { pos: [x, y, z], scale: [r, r * 1.12, r], color: colors[k % 2], anim });
  pb.add(PRIM.cone, { pos: [x, y - r * 1.05, z], quat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI), scale: [r * 0.62, r * 0.75, r * 0.62], color: colors[0], anim });
  pb.add(PRIM.box, { pos: [x, y - r * 1.75, z], scale: [r * 0.32, r * 0.24, r * 0.32], color: 0xc4823f, anim });
  pb.add(PRIM.torus, { pos: [x, y - r * 0.2, z], quat: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2), scale: [r * 1.0, r * 1.0, r * 0.4], color: colors[2] ?? CREAM, anim });
}

function addFlagsAndBunting(pb, track, placer, heightAt) {
  const poles = [[], []];
  for (let s = -84; s <= 96; s += 10) {
    if (Math.abs(s) < 9) continue;
    for (const side of [-1, 1]) {
      const sp = placer.beside(s, side, 1.4, 0.3);
      if (!sp) continue;
      const y = Math.max(sp.y, sp.roadY - 0.3);
      const put = rig(pb, sp.x, y, sp.z, sp.tx, sp.tz); // local x = along the track
      const ci = ((Math.round(s / 10) % ACCENTS.length) + ACCENTS.length) % ACCENTS.length;
      const col = ACCENTS[ci];
      put(PRIM.cylLo, [0, 2.4, 0], [0.07, 4.8, 0.07], CREAM);
      put(PRIM.sphereLo, [0, 4.85, 0], 0.13, 0xffd21f);
      const ph = s * 0.37 + side;
      put(FLAG, [0.04, 4.15, 0], 1, side > 0 ? col : ACCENTS[(ci + 3) % ACCENTS.length], [ph, 0, 0, 0], [0, 0, 0], {
        animFn: (vx, vy, vz) => [ph, 0, 0.16 * Math.min(1, Math.hypot(vx - sp.x, vz - sp.z) / 1.5), 0],
      });
      poles[side < 0 ? 0 : 1].push({ x: sp.x, y: y + 4.6, z: sp.z, s });
    }
  }
  // bunting between neighbouring poles on each side
  let pi = 0;
  for (const list of poles) {
    for (let k = 0; k < list.length - 1; k++) {
      const a = list[k];
      const b = list[k + 1];
      if (b.s - a.s > 12) continue;
      const L = Math.hypot(b.x - a.x, b.z - a.z);
      const n = Math.max(3, Math.floor(L / 0.75));
      const fx = (b.x - a.x) / L;
      const fz = (b.z - a.z) / L;
      for (let j = 1; j < n; j++) {
        const t = j / n;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const y = a.y + (b.y - a.y) * t - Math.sin(t * Math.PI) * 0.7;
        const put = rig(pb, x, y, z, fx, fz);
        const ph = pi++ * 0.6;
        put(PENNANT, [0, 0, 0], 1, ACCENTS[(j + k) % ACCENTS.length], [ph, 0, 0.035, 0]);
      }
      // the string
      for (let j = 0; j < 2; j++) {
        const t0 = j / 2;
        const t1 = (j + 1) / 2;
        const p0 = new THREE.Vector3(a.x + (b.x - a.x) * t0, a.y + (b.y - a.y) * t0 - Math.sin(t0 * Math.PI) * 0.7, a.z + (b.z - a.z) * t0);
        const p1 = new THREE.Vector3(a.x + (b.x - a.x) * t1, a.y + (b.y - a.y) * t1 - Math.sin(t1 * Math.PI) * 0.7, a.z + (b.z - a.z) * t1);
        const d = p1.clone().sub(p0);
        pb.add(PRIM.cylLo, { pos: p0.clone().add(p1).multiplyScalar(0.5).toArray(), quat: new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize()), scale: [0.02, d.length(), 0.02], color: CREAM });
      }
    }
  }
  void heightAt;
}

// ---------------------------------------------------------------------------------------
function findWindmillSpot(track, heightAt, placer, scoreHeight = heightAt) {
  let best = null;
  for (let s = 0; s < track.length; s += 12) {
    for (const side of [-1, 1]) {
      for (const extra of [26, 38, 52]) {
        const c = track.sampleAt(s);
        const wl = c.w + 1.2 + c.r;
        const x = c.x + c.nx * (wl + extra) * side;
        const z = c.z + c.nz * (wl + extra) * side;
        if (!placer.clearAt(x, z, 8, 2)) continue;
        // prefer high ground that is still close enough to read from the track (scored on
        // the quality-independent natural height so the spot does not move with quality)
        const score = Math.round(scoreHeight(x, z) * 4) / 4 - extra * 0.08;
        if (!best || score > best.score + 1e-6) best = { x, z, y: heightAt(x, z), score, fx: -c.nx * side, fz: -c.nz * side };
      }
    }
  }
  return best;
}

function addWindmill(pb, spot) {
  const { x, y, z, fx, fz } = spot;
  const put = rig(pb, x, y, z, fx, fz);
  const towerG = new THREE.CylinderGeometry(1.7, 2.6, 9, 10, 1);
  towerG.deleteAttribute('uv');
  put(towerG, [0, 4.3, 0], 1, CREAM);
  put(PRIM.cyl, [0, 3.0, 0], [2.32, 0.6, 2.32], 0xff4d6d);
  put(PRIM.cyl, [0, 6.6, 0], [1.92, 0.5, 1.92], 0xff4d6d);
  put(PRIM.cone, [0, 10.0, 0], [2.3, 2.6, 2.3], 0xa8203a);
  put(PRIM.sphereLo, [0, 11.4, 0], 0.3, 0xffd21f);
  put(PRIM.box, [2.35, 1.0, 0], [0.4, 2.0, 1.2], 0x8a5a33);
  put(PRIM.sphereLo, [2.15, 5.2, 0], [0.3, 0.55, 0.45], 0x38b6ff);
  put(PRIM.sphereLo, [1.9, 7.6, 0.0], [0.25, 0.45, 0.35], 0x38b6ff);
  // sails: separate spinning mesh, hub in front of the cap
  const sails = new PartBuilder();
  for (let k = 0; k < 4; k++) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (k * Math.PI) / 2);
    const local = (v) => new THREE.Vector3(...v).applyQuaternion(q).toArray();
    sails.add(PRIM.box, { pos: local([0, 2.6, 0]), quat: q, scale: [0.12, 5.2, 0.16], color: 0x8a5a33 });
    sails.add(PRIM.box, { pos: local([0.05, 3.0, 0.55]), quat: q, scale: [0.08, 4.0, 0.95], color: k % 2 ? CREAM : 0xffd21f });
  }
  sails.add(PRIM.sphere, { pos: [0.1, 0, 0], scale: 0.45, color: 0xff4d6d });
  const g = sails.build();
  g.deleteAttribute('aAnim');
  const mesh = new THREE.Mesh(g, makeToonMaterial({ vertexColors: true, rim: 0.3 }));
  mesh.name = 'windmill-sails';
  const pivot = new THREE.Group();
  pivot.name = 'windmill';
  pivot.position.set(x + fx * 2.3, y + 8.8, z + fz * 2.3);
  pivot.rotation.y = -Math.atan2(fz, fx);
  pivot.add(mesh);
  return { pivot, sails: mesh };
}

// ---------------------------------------------------------------------------------------
const FALL_VERT = /* glsl */ `
varying vec2 vUv;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FALL_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uA, uB, uFoam;
varying vec2 vUv;
#include <fog_pars_fragment>
float hash(float x) { return fract(sin(x * 91.7) * 4375.85); }
void main() {
  float col = floor(vUv.x * 9.0);
  float speed = 1.4 + hash(col) * 0.8;
  float f = fract(vUv.y * 3.0 + uTime * speed + hash(col + 3.0));
  vec3 c = mix(uA, uB, step(0.55, f));
  c = mix(c, uFoam, step(0.9, f));
  // foam at the edges and at the bottom splash
  float edge = step(0.9, abs(vUv.x - 0.5) * 2.0);
  c = mix(c, uFoam, max(edge, step(vUv.y, 0.1)));
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

function findWaterfall(track, placer) {
  const st = track.scenery?.stream;
  if (!st?.points || st.points.length < 2) return null;
  const P = st.points;
  let total = 0;
  const segs = [];
  for (let k = 0; k < P.length - 1; k++) {
    const l = Math.hypot(P[k + 1].x - P[k].x, P[k + 1].z - P[k].z);
    segs.push(l);
    total += l;
  }
  let best = null;
  let acc = 0;
  for (let k = 0; k < P.length - 1; k++) {
    for (let t = 0; t < 1; t += 0.05) {
      const x = P[k].x + (P[k + 1].x - P[k].x) * t;
      const z = P[k].z + (P[k + 1].z - P[k].z) * t;
      const f = (acc + segs[k] * t) / total;
      if (f > 0.65) continue;
      const cl = placer.trackClearance(x, z);
      const score = -Math.abs(cl - 55);
      if (cl > 30 && (!best || score > best.score)) {
        const dx = (P[k + 1].x - P[k].x) / segs[k];
        const dz = (P[k + 1].z - P[k].z) / segs[k];
        best = { x, z, f, dx, dz, score };
      }
    }
    acc += segs[k];
  }
  if (best) best.y = streamWaterY(st, best.f);
  return best;
}

function addWaterfall(pb, wf, heightAt) {
  const H = 13;
  const { x, z, y, dx, dz } = wf;
  const put = rig(pb, x, y, z, dx, dz); // local +x = downstream
  const rocks = [0xa99fc4, 0x9a8f86, 0xb7a58f, 0x8f97b8];
  // cliff: big chunky boulders around a notch where the water pours out
  const blocks = [
    [-4.5, 5, -7, 7, 8, 5.5], [-4.5, 5, 7, 7, 8, 5.5], [-7.5, 9, 0, 6, 9, 8], [-3.5, 1.5, -10, 5, 4, 4],
    [-3.5, 1.5, 10, 5, 4, 4], [-6, 13, -5, 4, 3.5, 4], [-6, 13, 5, 4, 3.5, 4], [-2.5, 0, -4.8, 2.4, 2, 2], [-2.5, 0, 4.8, 2.4, 2, 2],
  ];
  blocks.forEach(([lx, ly, lz, sx, sy, sz], k) => put(PRIM.sphere, [lx, ly, lz], [sx, sy, sz], rocks[k % rocks.length], [0, 0, 0, 0], [0, k * 0.7, 0]));
  // grassy caps on top of the cliff
  put(PRIM.sphere, [-6.5, 15.3, -4], [4, 1.4, 4], 0x5fcf3a);
  put(PRIM.sphere, [-6.5, 15.3, 4], [4, 1.4, 4], 0x7ed957);
  put(PRIM.sphere, [-8.5, 17.0, 0], [5, 1.8, 6], 0x5fcf3a);
  // bubbling foam puffs in the pool
  const r = prng(31);
  for (let k = 0; k < 9; k++) {
    const a = r() * Math.PI - Math.PI / 2;
    const d = 0.6 + r() * 2.2;
    put(PRIM.sphereLo, [0.6 + Math.cos(a) * d, 0.1, Math.sin(a) * d * 1.4], 0.45 + r() * 0.5, CREAM, [r() * 6, 0.25, 0, 0]);
  }
  // water sheet: curved ribbon from the lip down to the pool
  const W = 5.2;
  const g = new THREE.PlaneGeometry(W, H, 1, 10);
  const p = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const v = new THREE.Vector3();
  const fx = dx;
  const fz = dz;
  const rx = -fz;
  const rz = fx;
  for (let i = 0; i < p.count; i++) {
    const lz = p.getX(i); // across
    const t = uv.getY(i); // 0 bottom .. 1 top
    const lx = -1.2 + (1 - t) * (1 - t) * 1.6 - 0.2; // lip juts out, curves into the pool
    const ly = t * H;
    v.set(x + fx * lx + rx * lz, y + ly - 0.2, z + fz * lx + rz * lz);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  const mat = new THREE.ShaderMaterial({
    vertexShader: FALL_VERT,
    fragmentShader: FALL_FRAG,
    fog: true,
    side: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { uTime: { value: 0 }, uA: { value: new THREE.Color('#2fc3e8') }, uB: { value: new THREE.Color('#8ff0ff') }, uFoam: { value: new THREE.Color('#ffffff') } },
    ]),
  });
  mat.uniforms.uTime = worldTime;
  const sheet = new THREE.Mesh(g, mat);
  sheet.name = 'waterfall';
  // spray: points looping up and out of the pool (animated on the GPU)
  const N = 70;
  const pos = new Float32Array(N * 3);
  const seed = new Float32Array(N * 3);
  for (let k = 0; k < N; k++) {
    pos.set([x + fx * 0.4, y + 0.2, z + fz * 0.4], k * 3);
    seed.set([r() * Math.PI * 2, r(), r()], k * 3);
  }
  const pg = new THREE.BufferGeometry();
  pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  pg.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  const pm = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: worldTime, uDir: { value: new THREE.Vector2(fx, fz) } },
    vertexShader: /* glsl */ `
      attribute vec3 aSeed;
      uniform float uTime;
      uniform vec2 uDir;
      varying float vA;
      void main() {
        float t = fract(uTime * (0.45 + aSeed.y * 0.3) + aSeed.z);
        float ang = aSeed.x;
        vec2 out2 = vec2(cos(ang), sin(ang)) * (1.0 + aSeed.y * 2.5) * t + uDir * t * 1.5;
        vec3 p = position + vec3(out2.x, (3.2 + aSeed.z * 2.0) * t - 5.0 * t * t, out2.y);
        vA = 1.0 - t;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (9.0 + aSeed.y * 10.0) * (1.0 - t * 0.5) * (60.0 / max(1.0, -mv.z));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vA;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        if (dot(c, c) > 0.25) discard;
        gl_FragColor = vec4(1.0, 1.0, 1.0, vA * 0.9);
      }`,
  });
  const spray = new THREE.Points(pg, pm);
  spray.frustumCulled = false;
  spray.name = 'waterfall-spray';
  void heightAt;
  return { sheet, spray };
}

// ---------------------------------------------------------------------------------------
// very low spheres for the far critter (~84 triangles in all)
const FAR_BODY = new THREE.SphereGeometry(1, 5, 3);
const FAR_HEAD = new THREE.SphereGeometry(1, 6, 4);
const FAR_EAR = new THREE.SphereGeometry(1, 4, 2);

function critterGeometry(far = false) {
  // big-head cartoon critter, facing +x. anim[0] = tint flag, anim[2] = wave (arms)
  // far: the ~10 px version instance-lod.js swaps in past ~45 m (no eyes / snout, low spheres)
  const pb = new PartBuilder();
  const T = [1, 0, 0, 0];
  const N = [0, 0, 0, 0];
  const ARM = [1, 0, 1, 0];
  pb.add(far ? FAR_BODY : PRIM.sphereLo, { pos: [0, 0.32, 0], scale: [0.27, 0.34, 0.26], color: 0xffffff, anim: T });
  pb.add(far ? FAR_HEAD : PRIM.sphereMid, { pos: [0.02, 0.86, 0], scale: [0.3, 0.29, 0.31], color: 0xffffff, anim: T, shade: (x, y) => (y < 0.7 ? 0.8 : 1) });
  for (const s of [-1, 1]) {
    pb.add(far ? FAR_EAR : PRIM.tiny, { pos: [-0.02, 1.13, s * 0.2], scale: [0.08, 0.11, 0.09], color: 0xffffff, anim: T });
    if (!far) pb.add(PRIM.tiny, { pos: [0.27, 0.92, s * 0.11], scale: 0.055, color: INKC, anim: N });
    pb.add(far ? PRIM.stem : PRIM.cylLo, { pos: [0.05, 0.98, s * 0.3], quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(s * 0.5, 0, 0)), scale: [0.055, 0.42, 0.055], color: 0xffffff, anim: ARM });
  }
  if (!far) pb.add(PRIM.tiny, { pos: [0.26, 0.8, 0], scale: [0.1, 0.08, 0.13], color: 0xfff1d6, anim: N });
  const g = pb.build();
  const an = g.getAttribute('aAnim');
  const tint = new Float32Array(an.count);
  const wave = new Float32Array(an.count);
  for (let i = 0; i < an.count; i++) {
    tint[i] = an.getX(i);
    wave[i] = an.getZ(i);
  }
  g.deleteAttribute('aAnim');
  g.setAttribute('aTint', new THREE.BufferAttribute(tint, 1));
  g.setAttribute('aWave', new THREE.BufferAttribute(wave, 1));
  return g;
}

const CROWD_PARS = 'attribute float aTint;\nattribute float aWave;\nuniform float uWorldTime;\nuniform float uHype;\n';
const CROWD_CHUNK = /* glsl */ `
  {
  #ifdef USE_INSTANCING
    vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
  #else
    vec2 ip = vec2(0.0);
  #endif
    float ph = fract(sin(dot(ip, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831;
    float sp = 4.0 + fract(ph * 3.7) * 3.5;
    transformed.y += abs(sin(uWorldTime * sp + ph)) * 0.16 * uHype;
    transformed.z += aWave * sin(uWorldTime * 11.0 + ph) * 0.12 * sign(position.z) * uHype;
  }
`;
const CROWD_COLOR = /* glsl */ `
  #if defined( USE_INSTANCING_COLOR ) && defined( USE_COLOR )
    vColor.xyz = color.xyz * mix(vec3(1.0), instanceColor.xyz, aTint);
  #endif
`;
const FUR = ['#f2b04a', '#8a5a33', '#c9c3bb', '#ffffff', '#ff8c1a', '#6f6a86', '#e9762b', '#f3c67a', '#ff4d6d', '#38b6ff', '#a66cff', '#3ddc84', '#ffd21f', '#5cc84a'];

export function buildCrowd(seats, { outline = 0.03, seed = 77, keep = 0.7 } = {}) {
  if (!seats.length) return null;
  const r = prng(seed);
  const list = seats.filter(() => r() < keep);
  const uniforms = { uWorldTime: worldTime, uHype: worldHype };
  const mat = makeAnimatedToon({ vertexColors: true, rim: 0.35, key: 'crowd', pars: CROWD_PARS, chunk: CROWD_CHUNK, colorChunk: CROWD_COLOR, uniforms, name: 'crowd' });
  const mesh = new THREE.InstancedMesh(critterGeometry(), mat, list.length);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const c = new THREE.Color();
  list.forEach((st, k) => {
    q.setFromAxisAngle(UP, -Math.atan2(st.fz, st.fx) + (r() - 0.5) * 0.5);
    const sc = 0.95 + r() * 0.3;
    m4.compose(new THREE.Vector3(st.x + (r() - 0.5) * 0.15, st.y, st.z), q, new THREE.Vector3(sc, sc, sc));
    mesh.setMatrixAt(k, m4);
    mesh.setColorAt(k, c.set(FUR[Math.floor(r() * FUR.length)]));
  });
  mesh.name = 'crowd';
  mesh.userData.lodFar = { geometry: critterGeometry(true), distance: 38 };
  mesh.computeBoundingSphere();
  let hull = null;
  const setOutline = (t) => {
    if (hull) mesh.remove(hull);
    hull = addAnimatedOutline(mesh, { thickness: t, pars: CROWD_PARS, chunk: CROWD_CHUNK, uniforms, key: 'crowd' });
  };
  setOutline(outline);
  return { mesh, setOutline, count: list.length };
}

// ---------------------------------------------------------------------------------------
function flowerPatchGeometry() {
  const pb = new PartBuilder();
  const r = prng(4);
  const petal = new THREE.CircleGeometry(0.17, 6).rotateX(-Math.PI / 2);
  const centre = new THREE.CircleGeometry(0.07, 5).rotateX(-Math.PI / 2);
  const tuft = new THREE.ConeGeometry(0.1, 0.42, 3);
  for (const g of [petal, centre, tuft]) g.deleteAttribute('uv');
  const cols = ['#ff4d6d', '#ffd21f', '#ffffff', '#a66cff', '#38b6ff', '#ff8c1a', '#ff9ad5'];
  for (let k = 0; k < 7; k++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 1.3;
    const x = Math.cos(a) * d;
    const z = Math.sin(a) * d;
    const h = 0.22 + r() * 0.2;
    pb.add(PRIM.stem, { pos: [x, h / 2, z], scale: [0.03, h, 0.03], color: 0x2f8f3a });
    pb.add(petal, { pos: [x, h, z], rot: [(r() - 0.5) * 0.4, r() * 3, (r() - 0.5) * 0.4], color: cols[Math.floor(r() * cols.length)] });
    pb.add(centre, { pos: [x, h + 0.015, z], color: k % 3 ? 0xffd21f : 0xffffff });
  }
  for (let k = 0; k < 5; k++) {
    const a = r() * Math.PI * 2;
    const d = Math.sqrt(r()) * 1.4;
    pb.add(tuft, { pos: [Math.cos(a) * d, 0.18, Math.sin(a) * d], rot: [(r() - 0.5) * 0.3, r() * 3, (r() - 0.5) * 0.3], color: k % 2 ? 0x3e9e2a : 0x7ed957 });
  }
  const g = pb.build();
  g.deleteAttribute('aAnim');
  return g;
}

export function buildFlowers(track, heightAt, placer, quality = 'medium') {
  const want = quality === 'low' ? 120 : quality === 'medium' ? 220 : 320;
  const r = prng(2025);
  const spots = [];
  for (let tries = 0; tries < want * 6 && spots.length < want; tries++) {
    const s = r() * track.length;
    const side = r() < 0.5 ? -1 : 1;
    const extra = 0.8 + r() * r() * 30;
    const c = track.sampleAt(s);
    const wl = c.w + 1.2 + c.r;
    const x = c.x + c.nx * (wl + extra) * side + (r() - 0.5) * 3;
    const z = c.z + c.nz * (wl + extra) * side + (r() - 0.5) * 3;
    if (!placer.clearAt(x, z, 1.4, 0.3)) continue;
    spots.push([x, heightAt(x, z), z, r() * Math.PI * 2, 0.8 + r() * 0.6]);
  }
  const mesh = new THREE.InstancedMesh(flowerPatchGeometry(), makeToonMaterial({ vertexColors: true, rim: 0 }), Math.max(1, spots.length));
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  spots.forEach(([x, y, z, a, s], k) => {
    q.setFromAxisAngle(UP, a);
    m4.compose(new THREE.Vector3(x, y - 0.03, z), q, new THREE.Vector3(s, s, s));
    mesh.setMatrixAt(k, m4);
  });
  mesh.count = spots.length;
  mesh.name = 'flowers';
  mesh.userData.lodMaxDistance = 110; // ~2 px patches past this: instance-lod.js drops them
  mesh.computeBoundingSphere();
  return mesh;
}

// ---------------------------------------------------------------------------------------
/**
 * Build all lively props. Returns {group, update(time, snap), setQuality(level), stats}.
 * `seats` = grandstand seat spots (gantry.buildStand), `placer` from placement.js.
 */
export function buildLakeProps(track, heightAt, placer, { quality = 'medium', seats = [], naturalHeight } = {}) {
  const group = new THREE.Group();
  group.name = 'props';
  const pb = new PartBuilder();
  const r = prng(1337);

  // inflatable arches over the track
  const archColors = [[0xff4d6d, 0xffd21f], [0x38b6ff, CREAM], [0xa66cff, 0x3ddc84], [0xff8c1a, CREAM]];
  let arches = 0;
  for (const u of [0.19, 0.42, 0.6, 0.83]) {
    const s = u * track.length;
    let ok = true;
    for (let d = -20; d <= 20; d += 4) if (track.bridge[track.sampleAt(s + d).i]) ok = false;
    if (ok && addArch(pb, track, s, archColors[arches % archColors.length], placer)) arches++;
  }

  // flags + bunting along the main straight, balloon bunches at the start gantry
  addFlagsAndBunting(pb, track, placer, heightAt);
  {
    const c = track.sampleAt(0);
    const span = c.w + 1.2 + 0.9;
    for (const side of [-1, 1]) balloonCluster(pb, c.x + c.nx * (span + 1.2) * side - c.tx * 1.2, c.y, c.z + c.nz * (span + 1.2) * side - c.tz * 1.2, 11 + side);
  }

  // hot-air balloons drifting around the valley
  const b = track.scenery?.bounds || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const hab = [[0xff4d6d, CREAM, 0xffd21f], [0x38b6ff, 0xffd21f, CREAM], [0xa66cff, 0x3ddc84, 0xffd21f], [0xff8c1a, CREAM, 0xff4d6d], [0x3ddc84, 0xffd21f, 0x38b6ff]];
  for (let k = 0; k < hab.length; k++) {
    const a = (k / hab.length) * Math.PI * 2 + 0.6;
    const d = 230 + r() * 180;
    const x = cx + Math.cos(a) * d * 1.1;
    const z = cz + Math.sin(a) * d;
    hotAirBalloon(pb, x, Math.max(heightAt(x, z), 0) + 55 + r() * 55, z, 7 + r() * 4, hab[k], r() * 6);
  }

  // windmill on the hill
  let windmill = null;
  const wspot = findWindmillSpot(track, heightAt, placer, naturalHeight || heightAt);
  if (wspot) {
    windmill = addWindmill(pb, wspot);
    placer.reserve(wspot.x, wspot.z, 9);
    group.add(windmill.pivot);
  }

  // waterfall where the stream comes out of the hills
  let waterfall = null;
  const wf = findWaterfall(track, placer);
  if (wf) {
    waterfall = addWaterfall(pb, wf, heightAt);
    group.add(waterfall.sheet, waterfall.spray);
    placer.reserve(wf.x, wf.z, 16);
    placer.reserve(wf.x + wf.dx * 25, wf.z + wf.dz * 25, 14); // keep the view open
  }

  // cheering animals in little groups along the track
  const kinds = [bear, deer, bunny, fox, duck, bear, bunny, deer, fox, bunny, bear, duck];
  let groups = 0;
  let animals = 0;
  for (let k = 0; k < 16 && groups < 12; k++) {
    const s = ((k + 0.35) / 16) * track.length;
    if (Math.abs(s) < 120 || s > track.length - 110) continue; // the straight has the grandstand
    for (const side of k % 2 ? [1, -1] : [-1, 1]) {
      const sp = placer.beside(s, side, 3.2, 2.5);
      if (!sp) continue;
      const kind = kinds[groups % kinds.length];
      const n = 3 + Math.floor(r() * 3);
      for (let j = 0; j < n; j++) {
        const along = (j - (n - 1) / 2) * 1.7;
        const back = (j % 2) * 1.2 + r() * 0.4;
        const x = sp.x + sp.tx * along - sp.fx * back;
        const z = sp.z + sp.tz * along - sp.fz * back;
        const y = heightAt(x, z);
        const turn = (r() - 0.5) * 0.6;
        const fx = sp.fx * Math.cos(turn) - sp.fz * Math.sin(turn);
        const fz = sp.fx * Math.sin(turn) + sp.fz * Math.cos(turn);
        const put = rig(pb, x, y, z, fx, fz);
        const ph = r() * 6.28;
        if (kind === bear) bear(put, ph, ['#8a5a33', '#c8743a', '#6f6a86', '#f2e6d0'][Math.floor(r() * 4)]);
        else if (kind === bunny) bunny(put, ph, ['#ffffff', '#c9c3bb', '#f3c67a'][Math.floor(r() * 3)]);
        else kind(put, ph);
        animals++;
      }
      placer.reserve(sp.x, sp.z, 6);
      groups++;
      break;
    }
  }
  // ducks swimming near the lake shore
  const lake = track.scenery?.lake;
  if (lake) {
    for (let k = 0; k < 9; k++) {
      const a = -0.9 + k * 0.22 + r() * 0.1;
      const e = 0.82 + r() * 0.08;
      const x = lake.cx + Math.cos(a + Math.PI) * lake.rx * e;
      const z = lake.cz + Math.sin(a + Math.PI) * lake.rz * e;
      const put = rig(pb, x, lake.y - 0.12, z, Math.cos(a * 3), Math.sin(a * 3));
      duck(put, r() * 6, true);
      animals++;
    }
  }

  // the life mesh: one draw (+1 outline)
  const uniforms = { uWorldTime: worldTime, uHype: worldHype };
  const lifeMat = makeAnimatedToon({ vertexColors: true, rim: 0.35, key: 'life', pars: LIFE_PARS, chunk: LIFE_CHUNK, uniforms, name: 'props' });
  const life = new THREE.Mesh(pb.build(), lifeMat);
  life.name = 'props-life';
  group.add(life);

  const crowd = buildCrowd(seats, { outline: quality === 'high' ? 0.03 : 0, keep: quality === 'low' ? 0.4 : 0.7 });
  if (crowd) group.add(crowd.mesh);

  const flowers = buildFlowers(track, heightAt, placer, quality);
  group.add(flowers);

  let lifeHull = null;
  const setOutlines = (level) => {
    const on = level !== 'low';
    if (lifeHull) life.remove(lifeHull);
    lifeHull = on ? addAnimatedOutline(life, { thickness: 0.06, pars: LIFE_PARS, chunk: LIFE_CHUNK, uniforms, key: 'life' }) : null;
    if (windmill) {
      if (on) addOutline(windmill.sails, { thickness: 0.07, color: INK });
      else for (const ch of [...windmill.sails.children]) if (ch.userData.isOutline) windmill.sails.remove(ch);
    }
    crowd?.setOutline(level === 'high' ? 0.03 : 0);
  };
  setOutlines(quality);

  return {
    group,
    update(time) {
      if (windmill) windmill.sails.rotation.x = -time * 0.9;
    },
    setQuality(level) {
      setOutlines(level);
    },
    stats: () => ({ arches, animals, crowd: crowd?.count || 0, flowers: flowers.count, windmill: !!windmill, waterfall: !!waterfall }),
  };
}
