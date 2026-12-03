// "Crazy Kart" trackside dressing (CARTOON mode only): the busy, sunny, toy-like trackside of
// a classic arcade kart racer, built procedurally for every theme.
//
//   buildCrazyKart(track, heightAt, opts) -> {
//     group,               // THREE.Group 'crazy-kart', userData.cartoonOnly = true
//     update(time),        // no per-frame CPU work today (all animation runs on the GPU)
//     setQuality(level),   // outlines on medium/high, horizon clouds off on low
//     stats() -> {cones, stacks, flags, tubeMen, coins, crowd, balloons, kerbs, clouds}
//   }
//   opts: { theme: 'lake'|'moon'|'city', quality, placer? (placement.js; a fresh one is made
//           when missing), curvS? (road.js smoothCurvature), kerbMap? (lake straight kerbs),
//           reserve?: [{x, z, r}] extra keep-out circles (moon domes / pads) }
//
// What it adds (all merged / instanced, no external assets):
//   life mesh (1 draw + 1 outline)  traffic-cone pyramids on corner apexes, hay bales /
//       hazard barrels stacked behind the outside tyre walls, tall waving flags all round the
//       lap, balloon bunches along the straights, chequered flags on the start gantry, wacky
//       waving tube men at the start, candy bleachers with awnings, the coin sticks
//   coins (1 instanced + 1 outline) giant spinning KartCoin "K" coins on sticks around the lap
//       and one on top of the start gantry
//   crowd (1 instanced, props.js)   cheering critter blobs on the bleachers (medium / high)
//   kerbs (lake, 1 draw)            red / white kerbs along the straights too
//   cloud bank (lake, 1 draw)       big cumulus heaps on the horizon in front of the mountains
//
// REALISTIC mode never shows any of it: world/realism.js detaches the group (see
// cartoonOnly) before converting materials, so the realistic preset renders as before.
// Budget (draw calls): low = life + coins + kerbs (3, no outlines, no crowd, no cloud bank,
// fewer flags / coins / stacks); medium = +crowd, cloud bank, life/coin outlines (~8); high =
// + crowd outline. Measured: +3..+8 draws, +12..+27k triangles before instance-lod culling. Render-only module (Math.random is not used: the
// layout is seeded, so every player sees the same trackside).
import * as THREE from 'three';
import { KERB_WIDTH } from '../../sim/track.js';
import { makeToonMaterial } from '../toon.js';
import { prng } from './noise.js';
import { createPlacer } from './placement.js';
import { smoothCurvature, stripGeometry, mergeGeos } from './road.js';
import { PartBuilder, PRIM, worldTime, worldHype, LIFE_CHUNK, LIFE_PARS, makeAnimatedToon, addAnimatedOutline } from './toonfx.js';
import { buildCrowd } from './props.js';

const UP = new THREE.Vector3(0, 1, 0);
const CREAM = 0xfffaf0;
const INKC = 0x1b1030;

/** Per-theme trackside kit (colours + what stands behind the tyre walls). */
export const KART_KITS = {
  lake: {
    flags: ['#ff3b3b', '#ffd21f', '#38b6ff', '#3ddc84', '#ff8c1a', '#a66cff'],
    stack: 'bale',
    cone: ['#ff7a1a', '#fffaf0'],
    tube: [['#ff3b3b', '#ffd21f'], ['#38b6ff', '#fffaf0'], ['#3ddc84', '#ffd21f'], ['#a66cff', '#ff8c1a']],
    pole: CREAM,
  },
  moon: {
    flags: ['#61f3ff', '#ff8c1a', '#ff4dd2', '#ffd21f', '#a66cff', '#3ddc84'],
    stack: 'barrel',
    barrel: ['#ffd21f', '#2b2d44'],
    cone: ['#ff8c1a', '#fffaf0'],
    tube: [['#61f3ff', '#ff4dd2'], ['#ffd21f', '#a66cff'], ['#3ddc84', '#fffaf0'], ['#ff8c1a', '#61f3ff']],
    pole: '#e8e8f4',
  },
  city: {
    flags: ['#ff2fb4', '#22e6ff', '#b6ff2b', '#ffc83d', '#ff8c1a', '#a66cff'],
    stack: 'barrel',
    barrel: ['#ff7a1a', '#fffaf0'],
    cone: ['#ff7a1a', '#fffaf0'],
    tube: [['#ff2fb4', '#ffc83d'], ['#22e6ff', '#fffaf0'], ['#b6ff2b', '#ff2fb4'], ['#ffc83d', '#22e6ff']],
    pole: '#d8d4ee',
  },
};

// ---------------------------------------------------------------------------------------
// shared low-poly parts (unit sized; deleted uv so PartBuilder only reads position/normal)
const CONE = new THREE.ConeGeometry(1, 1, 10, 1);
const CONE_BAND = new THREE.CylinderGeometry(0.62, 0.78, 0.2, 10, 1, true);
const BALE = new THREE.CylinderGeometry(1, 1, 1, 10, 1);
const BAND = new THREE.CylinderGeometry(1.03, 1.03, 1, 10, 1, true); // open ring band (wraps, barrel ribs)
const BARREL = new THREE.CylinderGeometry(1, 1, 1, 9, 1);
const FLAG = (() => {
  // rectangular flag, a few columns so it can ripple (wave grows away from the pole)
  const g = new THREE.PlaneGeometry(1.8, 1.1, 6, 1);
  g.translate(0.9, 0, 0);
  const back = g.clone();
  back.rotateY(Math.PI);
  back.translate(1.8, 0, 0);
  const pos = [...g.getAttribute('position').array, ...back.getAttribute('position').array];
  const nor = [...g.getAttribute('normal').array, ...back.getAttribute('normal').array];
  const ia = g.index.array;
  const ib = back.index.array;
  const off = g.getAttribute('position').count;
  const idx = [...ia, ...Array.from(ib, (v) => v + off)];
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setIndex(idx);
  g.dispose();
  back.dispose();
  return out;
})();
for (const g of [CONE, CONE_BAND, BALE, BAND, BARREL]) g.deleteAttribute('uv');

// local-frame placement (same convention as props.js): +x = facing (fx, fz), +z = right, +y up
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

// ---------------------------------------------------------------------------------------
// pieces
function cone(put, lx, lz, h, cols, tilt = 0) {
  put(PRIM.box, [lx, 0.04, lz], [h * 0.62, 0.08, h * 0.62], cols[0]);
  put(CONE, [lx, 0.08 + h / 2, lz], [h * 0.3, h, h * 0.3], cols[0], [0, 0, 0, 0], [tilt, 0, 0]);
  put(CONE_BAND, [lx, 0.08 + h * 0.5, lz], [h * 0.3, h, h * 0.3], cols[1], [0, 0, 0, 0], [tilt, 0, 0]);
}

/** Cone pyramid (3 + 2 + 1 in a little heap, the classic arcade apex marker). */
function conePile(put, cols, rand) {
  const h = 0.95;
  for (let k = 0; k < 3; k++) cone(put, (rand() - 0.5) * 0.3, (k - 1) * 0.72, h, cols);
  for (let k = 0; k < 2; k++) cone(put, -0.55 + (rand() - 0.5) * 0.2, (k - 0.5) * 0.72, h, cols);
  // one knocked over in front
  put(CONE, [0.75, 0.26, 0.15], [0.26, 0.85, 0.26], cols[0], [0, 0, 0, 0], [0, 0.6, Math.PI / 2]);
  put(CONE_BAND, [0.75, 0.26, 0.15], [0.26, 0.85, 0.26], cols[1], [0, 0, 0, 0], [0, 0.6, Math.PI / 2]);
}

function bale(put, lx, ly, lz, rand) {
  // round hay bale lying on its side (axis along the track), straw yellow with darker wrap rings
  const r = 0.62;
  const len = 1.15;
  const col = new THREE.Color('#f2c14e').offsetHSL((rand() - 0.5) * 0.02, 0, (rand() - 0.5) * 0.06);
  put(BALE, [lx, ly + r, lz], [r, len, r], col, [0, 0, 0, 0], [0, 0, Math.PI / 2]);
  // two red twine wraps
  for (const o of [-0.28, 0.28]) put(BAND, [lx + o * len, ly + r, lz], [r, 0.12, r], '#d8452e', [0, 0, 0, 0], [0, 0, Math.PI / 2]);
}

function barrel(put, lx, ly, lz, cols, rand) {
  const r = 0.42;
  const h = 1.05;
  const tilt = (rand() - 0.5) * 0.06;
  put(BARREL, [lx, ly + h / 2, lz], [r, h, r], cols[0], [0, 0, 0, 0], [tilt, rand() * 3, 0]);
  // a wide stripe in the middle + a thin one near the top (hazard / road-works paint)
  put(BAND, [lx, ly + h * 0.5, lz], [r, h * 0.26, r], cols[1], [0, 0, 0, 0], [tilt, 0, 0]);
  put(BAND, [lx, ly + h * 0.85, lz], [r, h * 0.1, r], cols[1], [0, 0, 0, 0], [tilt, 0, 0]);
}

function flagPole(put, h, col, poleCol, ph, base) {
  put(PRIM.cylLo, [0, h / 2, 0], [0.075, h, 0.075], poleCol);
  put(PRIM.sphereLo, [0, h + 0.08, 0], 0.16, 0xffd21f);
  // the flag ripples more away from the pole (wave), plus a slow flap (sway)
  put(FLAG, [0.06, h - 0.65, 0], 1, col, [ph, 0, 0, 0], [0, 0, 0], {
    animFn: (vx, vy, vz) => {
      const d = Math.min(1, Math.hypot(vx - base.x, vz - base.z) / 1.8);
      return [ph + d * 1.4, 0, 0.22 * d, 0.05 * d];
    },
  });
}

function checkerFlag(put, lx, ly, lz, ph) {
  // pole + chequered flag (4 x 3 squares) for the start gantry
  put(PRIM.cylLo, [lx, ly + 1.1, lz], [0.06, 2.2, 0.06], 0x4a2a7a);
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 3; j++) {
      const sq = new THREE.BoxGeometry(0.32, 0.32, 0.04);
      sq.deleteAttribute('uv');
      const along = 0.1 + i * 0.32 + 0.16;
      put(sq, [lx, ly + 2.0 - j * 0.32, lz + along], 1, (i + j) % 2 ? INKC : CREAM, [ph, 0, 0, 0], [0, Math.PI / 2, 0], {
        animFn: () => [ph + i * 0.5, 0, 0.05 * (i + 1), 0],
      });
      sq.dispose();
    }
  }
}

/** A bunch of party balloons tied to a peg just behind the barrier (they bob and drift). */
function balloonBunch(pb, x, y, z, rand, cols) {
  const n = 4 + Math.floor(rand() * 3);
  const ph0 = rand() * 6.28;
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + rand();
    const d = 0.3 + rand() * 0.25;
    const bx = x + Math.cos(a) * d;
    const bz = z + Math.sin(a) * d;
    const by = y + 2.6 + rand() * 0.9;
    const ph = ph0 + k * 0.7;
    const sw = (vy) => [ph, 0, 0, Math.max(0, (vy - y) / (by - y)) * 0.2];
    pb.add(PRIM.sphereLo, { pos: [bx, by, bz], scale: [0.38, 0.46, 0.38], color: cols[Math.floor(rand() * cols.length)], animFn: (vx, vy) => sw(vy) });
    pb.add(PRIM.tiny, { pos: [bx, by - 0.47, bz], scale: [0.06, 0.07, 0.06], color: cols[k % cols.length], animFn: (vx, vy) => sw(vy) });
    const len = Math.hypot(bx - x, by - 0.45 - y, bz - z);
    const dir = new THREE.Vector3(bx - x, by - 0.45 - y, bz - z).normalize();
    pb.add(PRIM.stem, { pos: [(bx + x) / 2, (y + by - 0.45) / 2, (bz + z) / 2], quat: new THREE.Quaternion().setFromUnitVectors(UP, dir), scale: [0.012, len, 0.012], color: CREAM, animFn: (vx, vy) => sw(vy) });
  }
  pb.add(PRIM.cylLo, { pos: [x, y + 0.15, z], scale: [0.1, 0.3, 0.1], color: 0x4a2a7a });
}

/** Wacky waving inflatable tube man: the higher up, the wilder it flails. */
function tubeMan(pb, x, y, z, fx, fz, cols, ph) {
  const S = 1.35; // a big, goofy silhouette that reads from the grid
  const base = rig(pb, x, y, z, fx, fz);
  const put = (geo, [lx, ly, lz], scale, color, anim, rot, extra) => {
    const sc = Array.isArray(scale) ? scale.map((v) => v * S) : scale * S;
    base(geo, [lx * S, ly * S, lz * S], sc, color, anim, rot, extra);
  };
  put(PRIM.box, [0, 0.35, 0], [1.1, 0.7, 1.1], 0x4a2a7a);
  put(PRIM.cyl, [0, 0.78, 0], [0.42, 0.16, 0.42], 0x2a2440);
  const H = 5.2;
  const n = 9;
  const flail = (vx, vy) => {
    const f = Math.max(0, Math.min(1, (vy - y - 0.8 * S) / (H * S)));
    return [ph + f * 1.7, 0, 0.65 * f * f, 0.4 * f];
  };
  for (let k = 0; k < n; k++) {
    const t = k / n;
    const r = 0.46 - t * 0.06;
    put(PRIM.cyl, [0, 0.85 + (k + 0.5) * (H / n), 0], [r, H / n + 0.02, r], cols[k % 3 === 2 ? 1 : 0], [0, 0, 0, 0], [0, 0, 0], { animFn: flail });
  }
  // head: big googly eyes + grin, crazy hair tuft
  const hy = 0.85 + H - 0.55;
  for (const sd of [-1, 1]) {
    put(PRIM.sphereLo, [0.34, hy, sd * 0.17], 0.16, CREAM, [0, 0, 0, 0], [0, 0, 0], { animFn: flail });
    put(PRIM.tiny, [0.48, hy, sd * 0.17], 0.075, INKC, [0, 0, 0, 0], [0, 0, 0], { animFn: flail });
  }
  put(PRIM.box, [0.41, hy - 0.33, 0], [0.06, 0.12, 0.36], INKC, [0, 0, 0, 0], [0, 0, 0], { animFn: flail });
  for (let k = 0; k < 5; k++) put(PRIM.cone, [0, 0.85 + H + 0.2, (k - 2) * 0.14], [0.1, 0.6, 0.1], cols[1], [0, 0, 0, 0], [(k - 2) * 0.35, 0, 0], { animFn: flail });
  // two long noodle arms
  for (const sd of [-1, 1]) {
    for (let k = 0; k < 4; k++) {
      const ay = 0.85 + H * 0.62 + k * 0.1;
      const az = sd * (0.5 + k * 0.42);
      put(PRIM.cyl, [0, ay, az], [0.16, 0.5, 0.16], cols[0], [0, 0, 0, 0], [sd * (1.2 - k * 0.1), 0, 0], {
        animFn: () => [ph + 1 + k * 0.6, 0, 0.6 + k * 0.25, 0.3],
      });
    }
  }
}

// ---------------------------------------------------------------------------------------
// giant spinning KartCoin: gold disc, thick rim, embossed "K" on both faces. One instanced
// mesh; the spin + bob run in the vertex shader (phase hashed from the instance position).
function coinGeometry() {
  const pb = new PartBuilder();
  const disc = new THREE.CylinderGeometry(1, 1, 0.26, 20, 1);
  disc.deleteAttribute('uv');
  const face = new THREE.CylinderGeometry(0.8, 0.8, 0.3, 20, 1);
  face.deleteAttribute('uv');
  const rim = new THREE.TorusGeometry(1, 0.1, 4, 20);
  rim.deleteAttribute('uv');
  const toZ = [Math.PI / 2, 0, 0]; // cylinder axis y -> z (faces look along +-z)
  pb.add(disc, { rot: toZ, color: '#ffc83d' });
  pb.add(face, { rot: toZ, color: '#ffe27a' });
  pb.add(rim, { color: '#d99a1c' });
  // "K": vertical bar + two arms, raised on both faces
  for (const sgn of [-1, 1]) {
    const zf = 0.17 * sgn;
    pb.add(PRIM.box, { pos: [-0.22 * sgn, 0, zf], scale: [0.16, 1.0, 0.08], color: '#c07a10' });
    pb.add(PRIM.box, { pos: [0.08 * sgn, 0.22, zf], rot: [0, 0, -0.75 * sgn], scale: [0.15, 0.62, 0.08], color: '#c07a10' });
    pb.add(PRIM.box, { pos: [0.08 * sgn, -0.22, zf], rot: [0, 0, 0.75 * sgn], scale: [0.15, 0.62, 0.08], color: '#c07a10' });
  }
  disc.dispose();
  face.dispose();
  rim.dispose();
  const g = pb.build();
  g.deleteAttribute('aAnim');
  return g;
}

const COIN_PARS = 'uniform float uWorldTime;\n';
// rotate about the instance's local y (spin) and bob; normals follow the spin
const COIN_PHASE = /* glsl */ `
  #ifdef USE_INSTANCING
    float cph = fract(sin(dot(vec2(instanceMatrix[3][0], instanceMatrix[3][2]), vec2(12.9898, 78.233))) * 43758.5453) * 6.2831;
  #else
    float cph = 0.0;
  #endif
    float ca = uWorldTime * 1.7 + cph;
    mat2 crot = mat2(cos(ca), -sin(ca), sin(ca), cos(ca));
`;
const COIN_CHUNK = /* glsl */ `
  {
    ${COIN_PHASE}
    transformed.xz = crot * transformed.xz;
    transformed.y += sin(uWorldTime * 1.3 + cph) * 0.18;
  }
`;
const COIN_NORMAL = /* glsl */ `
  {
    ${COIN_PHASE}
    objectNormal.xz = crot * objectNormal.xz;
  }
`;

function makeCoinMaterial(uniforms) {
  const mat = makeToonMaterial({ vertexColors: true, rim: 0.6, rimColor: '#fff6c8', emissive: '#5a3a00', emissiveIntensity: 0.35, shared: false, name: 'kart-coins' });
  const rimCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    if (typeof rimCompile === 'function') rimCompile.call(mat, shader, r);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `${COIN_PARS}\nvoid main() {`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${COIN_NORMAL}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${COIN_CHUNK}`);
  };
  mat.customProgramCacheKey = () => 'kartCoin_rim';
  return mat;
}

// ---------------------------------------------------------------------------------------
// big low cumulus heaps around the horizon (lake): one merged mesh, not fogged, toon shaded
function buildCloudBank(track, seed = 4242) {
  const sc = track.scenery || {};
  const b = sc.bounds || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const R = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
  const rand = prng(seed);
  const puff = new THREE.SphereGeometry(1, 8, 5);
  puff.deleteAttribute('uv');
  const p = puff.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getY(i) < -0.1) p.setY(i, -0.1 + (p.getY(i) + 0.1) * 0.2);
  puff.computeVertexNormals();
  const pb = new PartBuilder();
  const heaps = 14;
  for (let k = 0; k < heaps; k++) {
    const a = (k / heaps) * Math.PI * 2 + rand() * 0.3;
    // just in front of the mountain ring (>= 860 m out): the heaps hide the peaks' feet
    // (and float above the valley's hills and trees, so they read from the track too)
    const d = Math.max(720, R + 400) + rand() * 130;
    const x = cx + Math.cos(a) * d;
    const z = cz + Math.sin(a) * d;
    const y0 = 70 + rand() * 55;
    const size = 50 + rand() * 40;
    const tx = -Math.sin(a);
    const tz = Math.cos(a);
    const n = 5 + Math.floor(rand() * 3);
    for (let j = 0; j < n; j++) {
      const t = (j / (n - 1)) * 2 - 1;
      const r = size * (0.5 + (1 - Math.abs(t)) * 0.6) * (0.8 + rand() * 0.35);
      const along = t * size * 1.7;
      const up = (1 - Math.abs(t)) * size * 0.45 + rand() * size * 0.15;
      pb.add(puff, {
        pos: [x + tx * along, y0 + up, z + tz * along],
        scale: [r, r * 0.8, r],
        color: 0xffffff,
        shade: (vx, vy) => (vy < y0 + up + r * 0.05 ? 0.86 : 1),
      });
    }
  }
  puff.dispose();
  const geo = pb.build();
  geo.deleteAttribute('aAnim');
  const mat = makeToonMaterial({ color: 0xffffff, vertexColors: true, emissive: '#c4d4ff', emissiveIntensity: 0.5, rim: 0.45, rimColor: '#fff4d8', fog: false, shared: false, name: 'cloud-bank' });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'cloud-bank';
  mesh.userData.noInstanceLod = true;
  mesh.userData.noOutline = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = -5;
  return mesh;
}

// red / white kerbs on the straights too (the theme's road only paints them on corners)
function buildStraightKerbs(track, curvS, kerbMap) {
  if (!kerbMap || typeof stripGeometry !== 'function') return null;
  const n = track.n;
  const flagged = (side, i) => {
    const c = curvS[i];
    const a = Math.abs(c);
    return (a > 1 / 75 && (c > 0 ? 1 : -1) === side) || (a > 1 / 32 && (c > 0 ? -1 : 1) === side);
  };
  // the theme kerbs grow 7 samples around flagged ones: leave a 9-sample gap so they never overlap
  const near = (side, i) => {
    for (let o = -9; o <= 9; o++) if (flagged(side, (i + o + n) % n)) return true;
    return false;
  };
  const L = new Uint8Array(n);
  const R = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (track.bridge[i]) continue;
    L[i] = near(-1, i) ? 0 : 1;
    R[i] = near(1, i) ? 0 : 1;
  }
  const K = 0.62; // narrower than a corner kerb: a painted edge you can still see over
  const kr = stripGeometry(
    track,
    [(i) => [track.pw[i] - 0.04, 0.014, 0], (i) => [track.pw[i] + K * 0.5, 0.06, 0.55], (i) => [track.pw[i] + K, 0.02, 1]],
    { vRepeat: 4, include: (a, b) => R[a] && R[b] },
  );
  const kl = stripGeometry(
    track,
    [(i) => [-track.pw[i] - K, 0.02, 1], (i) => [-track.pw[i] - K * 0.5, 0.06, 0.55], (i) => [-track.pw[i] + 0.04, 0.014, 0]],
    { vRepeat: 4, include: (a, b) => L[a] && L[b] },
  );
  const mat = makeToonMaterial({ map: kerbMap, rim: 0, shared: false, name: 'ck-kerbs' });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -2;
  if (kr.index.count + kl.index.count === 0) {
    kr.dispose();
    kl.dispose();
    return null;
  }
  const m = new THREE.Mesh(mergeGeos([kr, kl]), mat);
  m.name = 'ck-kerbs';
  m.userData.noOutline = true;
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------------------------------
/** Corner list: [{i (apex sample), s, curv (signed), len (samples)}], tightest first. */
export function findCorners(track, curvS, threshold = 1 / 70) {
  const n = track.n;
  const out = [];
  // start the scan on a straight sample so a corner never wraps across the seam
  let start = 0;
  for (let i = 0; i < n; i++) {
    if (Math.abs(curvS[i]) < threshold) {
      start = i;
      break;
    }
  }
  let run = null;
  for (let k = 0; k <= n; k++) {
    const i = (start + k) % n;
    const c = curvS[i];
    const inCorner = Math.abs(c) >= threshold && k < n;
    const sign = c > 0 ? 1 : -1;
    if (inCorner && run && run.sign === sign) {
      run.len++;
      if (Math.abs(c) > Math.abs(run.curv)) {
        run.curv = c;
        run.i = i;
      }
    } else {
      if (run && run.len >= 4) out.push(run);
      run = inCorner ? { i, curv: c, len: 1, sign } : null;
    }
  }
  for (const r of out) r.s = r.i * track.spacing;
  out.sort((a, b) => Math.abs(b.curv) - Math.abs(a.curv));
  return out;
}

export function buildCrazyKart(track, heightAt, opts = {}) {
  const { theme = 'lake', quality = 'medium', curvS = smoothCurvature(track), kerbMap = null } = opts;
  const kit = KART_KITS[theme] || KART_KITS.lake;
  const placer = opts.placer || createPlacer(track, heightAt);
  for (const c of opts.reserve || []) placer.reserve(c.x, c.z, c.r);
  // trackside banner boards (banners.js: wl + 1.6 out, ~6 m wide) keep their space too
  for (const bn of track.banners || []) {
    const i = bn.i;
    const off = (track.pw[i] + KERB_WIDTH + track.pr[i] + 1.6) * bn.side;
    const bx = track.px[i] + track.nx[i] * off;
    const bz = track.pz[i] + track.nz[i] * off;
    for (const e of [-1, 0, 1]) placer.reserve(bx + track.tx[i] * e * 2.4, bz + track.tz[i] * e * 2.4, 1.9);
  }
  const low = quality === 'low';
  const rand = prng(theme === 'moon' ? 515 : theme === 'city' ? 717 : 313);
  const group = new THREE.Group();
  group.name = 'crazy-kart';
  group.userData.cartoonOnly = true;
  const pb = new PartBuilder();
  const counts = { cones: 0, stacks: 0, flags: 0, tubeMen: 0, coins: 0, crowd: 0, balloons: 0, kerbs: false, clouds: false };
  const L = track.length;
  const nearStart = (s) => {
    const w = ((s % L) + L) % L;
    return w < 40 || w > L - 40;
  };
  const groundY = (sp) => Math.max(sp.y, sp.roadY - 0.35);

  // where each kind of prop went (tests + QA close-ups): {x, y, z}
  const spots = { cones: [], stacks: [], flags: [], tubeMen: [], crowd: [], coins: [], balloons: [] };
  const corners = findCorners(track, curvS, theme === 'moon' ? 1 / 130 : 1 / 70);
  const seats = [];

  // --- corners: cone piles on the apex, stacks behind the outside tyre wall, crowd blobs
  let crowdCorners = 0;
  let stackCorners = 0;
  for (const cn of corners) {
    if (nearStart(cn.s)) continue;
    const inside = cn.curv > 0 ? 1 : -1;
    // apex cones (just behind the inside rail, facing the road)
    const sp = placer.beside(cn.s, inside, 1.6, 0.9);
    if (sp) {
      const put = rig(pb, sp.x, groundY(sp), sp.z, sp.fx, sp.fz);
      conePile(put, kit.cone, rand);
      spots.cones.push({ x: sp.x, y: groundY(sp), z: sp.z });
      placer.reserve(sp.x, sp.z, 1.6);
      counts.cones += 6;
    }
    // outside: a row of bales / barrels behind the tyre wall, 2 high in the middle
    if (stackCorners < (low ? 4 : 7)) {
      const n = 5;
      let built = 0;
      for (let k = 0; k < n; k++) {
        const s = cn.s + (k - (n - 1) / 2) * 2.6;
        const o = placer.beside(s, -inside, 1.5, 0.8);
        if (!o) continue;
        const put = rig(pb, o.x, groundY(o), o.z, o.fx, o.fz);
        if (kit.stack === 'bale') {
          bale(put, 0, 0, 0, rand);
          if (k > 0 && k < n - 1 && k % 2) bale(put, -0.1, 1.2, 0.0, rand);
        } else {
          barrel(put, 0, 0, -0.5, kit.barrel, rand);
          barrel(put, 0.1, 0, 0.5, kit.barrel, rand);
          if (k % 2) barrel(put, -0.05, 1.07, 0, kit.barrel, rand);
        }
        built++;
        spots.stacks.push({ x: o.x, y: groundY(o), z: o.z });
      }
      if (built) {
        stackCorners++;
        const mid = track.sampleAt(cn.s);
        const wl = mid.w + KERB_WIDTH + mid.r;
        placer.reserve(mid.x - mid.nx * inside * (wl + 1.5), mid.z - mid.nz * inside * (wl + 1.5), 4);
        counts.stacks += built;
      }
    }
    // crowd blob on the outside of the biggest corners (a little terraced heap of critters)
    if (!low && crowdCorners < 3) {
      const c = placer.beside(cn.s + 6, -inside, 5.0, 3.2) || placer.beside(cn.s - 6, -inside, 5.0, 3.2) || placer.beside(cn.s, inside, 5.0, 3.2);
      if (c) {
        const rows = 3;
        for (let row = 0; row < rows; row++) {
          const per = 7 - row;
          for (let j = 0; j < per; j++) {
            const along = (j - (per - 1) / 2) * 0.95 + (rand() - 0.5) * 0.2;
            const back = row * 0.85;
            const x = c.x + c.tx * along - c.fx * back;
            const z = c.z + c.tz * along - c.fz * back;
            seats.push({ x, y: groundY(c) + [0, 0.4, 0.84][row], z, fx: c.fx, fz: c.fz }); // on the steps
          }
        }
        const put = rig(pb, c.x, groundY(c), c.z, c.fx, c.fz);
        // candy-striped bleacher steps, a little striped awning on posts above the back row
        const steps = [[-0.85, 0.2, 0.4, 6.6], [-1.7, 0.42, 0.84, 5.6]];
        steps.forEach(([lx, ly, h, w], si) => {
          const seg = 4;
          for (let q = 0; q < seg; q++) put(PRIM.box, [lx, ly, (q - (seg - 1) / 2) * (w / seg)], [0.9, h, w / seg], (q + si) % 2 ? '#ffd21f' : '#ff4d6d');
        });
        for (const e of [-1, 1]) put(PRIM.cylLo, [-2.1, 1.9, e * 2.6], [0.06, 3.0, 0.06], CREAM);
        for (let q = 0; q < 6; q++) put(PRIM.box, [-1.55, 3.35 - 0.0, (q - 2.5) * 0.92], [1.6, 0.08, 0.92], q % 2 ? CREAM : '#38b6ff', [0, 0, 0, 0], [0, 0, 0.32]);
        placer.reserve(c.x - c.fx, c.z - c.fz, 4.5);
        spots.crowd.push({ x: c.x, y: groundY(c), z: c.z });
        crowdCorners++;
      }
    }
  }

  // --- flags all round the lap (alternating sides), skipping the start straight dressing
  const flagStep = low ? 64 : 36;
  let fi = 0;
  for (let s = 50; s < L - 50; s += flagStep) {
    const side = fi % 2 ? 1 : -1;
    for (const sd of [side, -side]) {
      const sp = placer.beside(s, sd, 1.7, 0.4);
      if (!sp) continue;
      const y = groundY(sp);
      const put = rig(pb, sp.x, y, sp.z, sp.tx, sp.tz); // local +x = along the track
      flagPole(put, 5.2, kit.flags[fi % kit.flags.length], kit.pole, s * 0.31, { x: sp.x, z: sp.z });
      placer.reserve(sp.x, sp.z, 0.8);
      spots.flags.push({ x: sp.x, y, z: sp.z });
      counts.flags++;
      break;
    }
    fi++;
  }

  // --- balloon bunches along the straights, between the flags
  const balloonStep = low ? 110 : 55;
  let bi = 0;
  for (let s = 68; s < L - 40; s += balloonStep) {
    const sd = bi++ % 2 ? -1 : 1;
    for (const side of [sd, -sd]) {
      const sp = placer.beside(s, side, 0.9, 0.5);
      if (!sp) continue;
      balloonBunch(pb, sp.x, groundY(sp), sp.z, rand, kit.flags);
      placer.reserve(sp.x, sp.z, 0.9);
      spots.balloons.push({ x: sp.x, y: groundY(sp), z: sp.z });
      counts.balloons++;
      break;
    }
  }

  // --- start: chequered flags on the gantry pillars + wacky tube men either side
  const c0 = track.sampleAt(0);
  const span = c0.w + KERB_WIDTH + 0.9;
  for (const sd of [-1, 1]) {
    const px = c0.x + c0.nx * span * sd;
    const pz = c0.z + c0.nz * span * sd;
    const put = rig(pb, px, c0.y + 7.9, pz, c0.nx * sd, c0.nz * sd);
    checkerFlag(put, 0, 0, 0, sd * 1.3);
  }
  // up to 4 tube men near the line, one per side before and after it where there is room
  const tubeWant = [[20, -1], [20, 1], [-28, -1], [-28, 1], [32, -1], [32, 1], [-42, -1], [-42, 1]];
  const tubeSides = new Set();
  for (const [s, sd] of tubeWant) {
    if (counts.tubeMen >= 4) break;
    const key = `${s > 0 ? 'a' : 'b'}${sd}`;
    if (tubeSides.has(key)) continue;
    const sp = placer.beside(s, sd, 2.4, 1.2);
    if (!sp) continue;
    tubeSides.add(key);
    const k = counts.tubeMen;
    tubeMan(pb, sp.x, groundY(sp), sp.z, sp.fx, sp.fz, kit.tube[k % kit.tube.length], k * 1.9);
    placer.reserve(sp.x, sp.z, 1.4);
    spots.tubeMen.push({ x: sp.x, y: groundY(sp), z: sp.z });
    counts.tubeMen++;
  }

  // --- coins: on sticks round the lap + one above the start gantry
  const coinSpots = [{ x: c0.x, y: c0.y + 6.6 + 3.1, z: c0.z, scale: 1.5 }];
  const coinStep = low ? 220 : 130;
  let ci = 0;
  for (let s = 90; s < L - 60; s += coinStep) {
    const sd = ci++ % 2 ? 1 : -1;
    for (const side of [sd, -sd]) {
      const sp = placer.beside(s, side, 3.0, 1.4);
      if (!sp) continue;
      const y = groundY(sp);
      coinSpots.push({ x: sp.x, y: y + 5.4, z: sp.z, scale: 1.15 });
      // the stick and its base go into the life mesh (no extra draw call)
      pb.add(PRIM.cylLo, { pos: [sp.x, y + 2.2, sp.z], scale: [0.09, 4.4, 0.09], color: kit.pole });
      pb.add(PRIM.cyl, { pos: [sp.x, y + 0.12, sp.z], scale: [0.5, 0.24, 0.5], color: 0x4a2a7a });
      placer.reserve(sp.x, sp.z, 1.6);
      break;
    }
  }

  // --- the life mesh (1 draw + 1 outline)
  const uniforms = { uWorldTime: worldTime, uHype: worldHype };
  const lifeMat = makeAnimatedToon({ vertexColors: true, rim: 0.4, key: 'ck-life', pars: LIFE_PARS, chunk: LIFE_CHUNK, uniforms, name: 'crazy-kart' });
  const life = new THREE.Mesh(pb.build(), lifeMat);
  life.name = 'crazy-kart-life';
  group.add(life);

  const coinUniforms = { uWorldTime: worldTime };
  const coinMat = makeCoinMaterial(coinUniforms);
  const coins = new THREE.InstancedMesh(coinGeometry(), coinMat, coinSpots.length);
  const m4 = new THREE.Matrix4();
  const qq = new THREE.Quaternion();
  coinSpots.forEach((c, k) => {
    qq.setFromAxisAngle(UP, k * 0.7);
    m4.compose(new THREE.Vector3(c.x, c.y, c.z), qq, new THREE.Vector3(c.scale, c.scale, c.scale));
    coins.setMatrixAt(k, m4);
  });
  coins.name = 'kart-coins';
  coins.userData.noInstanceLod = true; // few instances, spin in the shader
  coins.computeBoundingSphere();
  group.add(coins);
  counts.coins = coinSpots.length;
  for (const c of coinSpots) spots.coins.push({ x: c.x, y: c.y, z: c.z });
  group.userData.spots = spots;

  // --- crowd blobs (instanced critters from props.js)
  const crowd = seats.length ? buildCrowd(seats, { outline: quality === 'high' ? 0.03 : 0, seed: 99, keep: low ? 0.55 : 0.92 }) : null;
  if (crowd) {
    crowd.mesh.name = 'ck-crowd';
    group.add(crowd.mesh);
    counts.crowd = crowd.count;
  }

  // --- lake extras: straight kerbs + horizon cloud bank
  let kerbs = null;
  if (theme === 'lake' && kerbMap) {
    kerbs = buildStraightKerbs(track, curvS, kerbMap);
    if (kerbs) {
      group.add(kerbs);
      counts.kerbs = true;
    }
  }
  let bank = null;
  if (theme === 'lake') {
    bank = buildCloudBank(track);
    group.add(bank);
    counts.clouds = true;
  }

  // --- outlines (medium / high)
  let lifeHull = null;
  let coinHull = null;
  function setQuality(level) {
    const on = level !== 'low';
    if (lifeHull) life.remove(lifeHull);
    if (coinHull) coins.remove(coinHull);
    lifeHull = on ? addAnimatedOutline(life, { thickness: 0.05, pars: LIFE_PARS, chunk: LIFE_CHUNK, uniforms, key: 'ck-life' }) : null;
    coinHull = on ? addAnimatedOutline(coins, { thickness: 0.07, pars: COIN_PARS, chunk: COIN_CHUNK, uniforms: coinUniforms, key: 'ck-coin' }) : null;
    crowd?.setOutline(level === 'high' ? 0.03 : 0);
    if (bank) bank.visible = on;
  }
  setQuality(quality);

  return {
    group,
    update() {},
    setQuality,
    stats: () => ({ ...counts }),
  };
}
