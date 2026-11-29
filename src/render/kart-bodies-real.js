// REALISTIC kart bodies (REALISM.md section 4.2): four procedural race-kart variants built from
// lofted plastic panels, tubular chassis, an engine (or a battery pack + motor), real tyres on
// magnesium-look rims, a bucket seat and a proper 3-spoke steering wheel. Render-only, all art
// is procedural and original; decals reuse the invented parody tickers of the livery atlas.
//
// CONTRACT
//   REAL_BODIES = [{id:'open'}, {id:'rental'}, {id:'sprint'}, {id:'electric'}]
//   REAL_BODY_OF    cartoon body id -> real body id        REAL_BODY_CANON  real id -> cartoon id
//   REAL_WHEELS     {front:{x,z,r,w}, rear:{x,z,r,w}} the sim-matching wheel layout (m)
//   makeKartBodyReal(bodyId, {color, coin, number, quality, ticker, lite}) -> THREE.Group
//     nose +x, y up, +z right, origin at the ground contact centre. Wheels are NOT part of it
//     (makeWheelsReal builds them). 3 draw calls (paint+decals / metal / plastic), 2 when lite.
//     userData: {bodyId, layout:{seat,steer}, wheelAnchors[4] FL FR RL RR, wheelRadius{front,rear},
//       seat, steeringWheel (rotation.x = steering angle), steeringRig, liveryAnchors{left,right,front},
//       exhaust, engineKind, atlas, setBrake(0..1), lift(wheels, lift), tris, dispose()}
//   makeWheelsReal(bodyId, {lite, color}) -> {pivots[4] (FL FR RL RR, spin rotation.z, steer
//     rotation.y), dispose()}
//   realLayout(bodyId) layout without building anything; disposeRealCaches() frees shared
//   materials and geometry caches.
//
// Shared helpers for characters-real.js: mergeReal, loftX, latheX, REAL_MATS, realCanvas, rc.
import * as THREE from 'three';
import { xf, tube, roundBox, cyl, sphere, paintLiveryAtlas, ATLAS, liveryPalette } from './kart-bodies.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { bakeVertexAO } from './toon.js';

export const REAL_BODIES = [{ id: 'open' }, { id: 'rental' }, { id: 'sprint' }, { id: 'electric' }];
export const REAL_BODY_IDS = REAL_BODIES.map((b) => b.id);
export const REAL_BODY_OF = {
  rocket: 'open', banana: 'open', classic: 'rental', bathtub: 'rental',
  chair: 'sprint', cart: 'sprint', sofa: 'electric', barrel: 'electric',
};
export const REAL_BODY_CANON = { open: 'rocket', rental: 'classic', sprint: 'chair', electric: 'sofa' };
export const REAL_BODY_NAMES = { open: 'Open-wheel racer', rental: 'Rental kart', sprint: 'Sprint chassis', electric: 'Electric kart' };

/** Wheel layout matching the sim (wheelbase 1.05 m, same x and track as the cartoon set). */
export const REAL_WHEELS = {
  front: { x: 0.55, z: 0.585, r: 0.125, w: 0.115 },
  rear: { x: -0.5, z: 0.62, r: 0.14, w: 0.18 },
};
const EXHAUST = { x: -0.95, y: 0.34, z: 0.3 };

// ---------------------------------------------------------------------------------------
// small utilities
const _cc = new Map();
/** cached THREE.Color from a hex / Color */
export function rc(x) {
  if (x && x.isColor) return x;
  let c = _cc.get(x);
  if (!c) {
    c = new THREE.Color(x);
    _cc.set(x, c);
  }
  return c;
}

export function realCanvas(w, h) {
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  return null;
}

const WHITE_UV = [(ATLAS.white[0] + ATLAS.white[2] / 2) / ATLAS.W, 1 - (ATLAS.white[1] + ATLAS.white[3] / 2) / ATLAS.H];

/**
 * Merge parts [{g, c, decal?, tag?}] into ONE indexed geometry {position, normal, uv, color}.
 * c: colour (hex / Color) or fn(x, y, z, nx, ny, nz) -> colour. Decal parts keep their uv and are
 * white. `ranges[tag] = [firstVertex, count]` records tagged parts. Sources are disposed.
 */
export function mergeReal(parts, whiteUv = WHITE_UV) {
  let nv = 0;
  let ni = 0;
  for (const p of parts) {
    nv += p.g.attributes.position.count;
    ni += p.g.index ? p.g.index.count : p.g.attributes.position.count;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const col = new Float32Array(nv * 3);
  const uv = new Float32Array(nv * 2);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const ranges = {};
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    const g = p.g;
    if (!g.attributes.normal) g.computeVertexNormals();
    const pa = g.attributes.position;
    const na = g.attributes.normal;
    const ua = g.attributes.uv;
    const fn = typeof p.c === 'function' ? p.c : null;
    const keep = p.c === 'vertex' ? g.attributes.color : null;
    const fixed = fn || keep || p.decal ? null : rc(p.c ?? '#ff00ff');
    if (p.tag) ranges[p.tag] = [vo, pa.count];
    for (let i = 0; i < pa.count; i++) {
      const o = vo + i;
      const x = pa.getX(i);
      const y = pa.getY(i);
      const z = pa.getZ(i);
      pos[o * 3] = x;
      pos[o * 3 + 1] = y;
      pos[o * 3 + 2] = z;
      nor[o * 3] = na.getX(i);
      nor[o * 3 + 1] = na.getY(i);
      nor[o * 3 + 2] = na.getZ(i);
      let c = fixed;
      if (keep) c = KEEP.setRGB(keep.getX(i), keep.getY(i), keep.getZ(i));
      else if (p.decal) c = WHITE;
      else if (fn) c = rc(fn(x, y, z, na.getX(i), na.getY(i), na.getZ(i)));
      col[o * 3] = c.r;
      col[o * 3 + 1] = c.g;
      col[o * 3 + 2] = c.b;
      if (p.decal && ua) {
        uv[o * 2] = ua.getX(i);
        uv[o * 2 + 1] = ua.getY(i);
      } else {
        uv[o * 2] = whiteUv[0];
        uv[o * 2 + 1] = whiteUv[1];
      }
    }
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) idx[io + i] = g.index.getX(i) + vo;
      io += g.index.count;
    } else {
      for (let i = 0; i < pa.count; i++) idx[io + i] = vo + i;
      io += pa.count;
    }
    vo += pa.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  out.userData.ranges = ranges;
  return out;
}
const WHITE = new THREE.Color(1, 1, 1);
const KEEP = new THREE.Color();

/**
 * Loft along +x through super-elliptic sections [{x, yc, hw, hh, zc?}] (hw = half width in z,
 * hh = half height in y). n = 2 ellipse, > 2 boxier. Smooth normals, closed caps.
 */
export function loftX(secs, { radial = 14, n = 2.6, cap = true } = {}) {
  const pos = [];
  const idx = [];
  const e = 2 / n;
  const cs = [];
  const sn = [];
  for (let j = 0; j < radial; j++) {
    const a = (j / radial) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    cs.push(Math.sign(c) * Math.pow(Math.abs(c), e));
    sn.push(Math.sign(s) * Math.pow(Math.abs(s), e));
  }
  for (const s of secs) for (let j = 0; j < radial; j++) pos.push(s.x, (s.yc || 0) + s.hh * sn[j], (s.zc || 0) + s.hw * cs[j]);
  const R = secs.length;
  for (let i = 0; i < R - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = (i + 1) * radial + j;
      const c = i * radial + ((j + 1) % radial);
      const d = (i + 1) * radial + ((j + 1) % radial);
      idx.push(a, b, c, b, d, c);
    }
  }
  if (cap) {
    for (const [ri, flip] of [[0, true], [R - 1, false]]) {
      const s = secs[ri];
      const ci = pos.length / 3;
      pos.push(s.x, s.yc || 0, s.zc || 0);
      for (let j = 0; j < radial; j++) {
        const a = ri * radial + j;
        const b = ri * radial + ((j + 1) % radial);
        if (flip) idx.push(ci, a, b);
        else idx.push(ci, b, a);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Lathe around +x: profile [[x, r], ...]. */
export function latheX(profile, seg = 12) {
  const pts = profile.map(([x, r]) => new THREE.Vector2(Math.max(r, 0.0008), x));
  const g = new THREE.LatheGeometry(pts, seg);
  g.rotateZ(-Math.PI / 2);
  return g;
}

const tubeS = (a, b, r, seg = 6, r2 = r) => tube(a, b, r, seg, r2);
const dot = (g, r, p, ws = 8, hs = 6) => xf(sphere(r, ws, hs), p);

// ---------------------------------------------------------------------------------------
// shared materials (module level, never disposed per kart)
let MATS = null;
export const REAL_MATS = () => {
  if (MATS) return MATS;
  MATS = {
    metal: new THREE.MeshStandardMaterial({ name: 'realMetal', vertexColors: true, metalness: 0.8, roughness: 0.38 }),
    plastic: new THREE.MeshStandardMaterial({ name: 'realPlastic', vertexColors: true, metalness: 0.05, roughness: 0.52 }),
    lite: new THREE.MeshStandardMaterial({ name: 'realLite', vertexColors: true, metalness: 0.35, roughness: 0.5 }),
    tyre: new THREE.MeshStandardMaterial({ name: 'realTyre', vertexColors: true, metalness: 0, roughness: 0.93 }),
    rim: new THREE.MeshStandardMaterial({ name: 'realRim', vertexColors: true, metalness: 0.85, roughness: 0.3 }),
    fabric: new THREE.MeshStandardMaterial({ name: 'realFabric', vertexColors: true, metalness: 0, roughness: 0.72 }),
    visor: new THREE.MeshPhysicalMaterial({
      name: 'realVisor', color: 0x10131c, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.88,
      clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.6,
    }),
  };
  return MATS;
};
let cacheGeos = [];
export function disposeRealCaches() {
  if (MATS) for (const m of Object.values(MATS)) m.dispose();
  MATS = null;
  for (const g of cacheGeos) g.dispose();
  cacheGeos = [];
  wheelGeoCache.clear();
}

function paintMaterial(atlas) {
  const m = new THREE.MeshPhysicalMaterial({
    name: 'realPaint', vertexColors: true, map: atlas || null, metalness: 0.1, roughness: 0.34,
    clearcoat: 1, clearcoatRoughness: 0.07, alphaTest: atlas ? 0.5 : 0,
  });
  return m;
}

// ---------------------------------------------------------------------------------------
// layouts
const LAYOUT = {
  open: { seat: [-0.1, 0.19], steer: { x: 0.28, y: 0.63, tilt: -0.85, r: 0.13 } },
  rental: { seat: [-0.1, 0.19], steer: { x: 0.26, y: 0.62, tilt: -0.9, r: 0.125 } },
  sprint: { seat: [-0.12, 0.17], steer: { x: 0.27, y: 0.6, tilt: -0.85, r: 0.13 } },
  electric: { seat: [-0.06, 0.2], steer: { x: 0.28, y: 0.64, tilt: -0.85, r: 0.13 } },
};
export function realLayout(bodyId) {
  return LAYOUT[bodyId] || LAYOUT.open;
}

const PAL = {
  carbon: '#15161a', plastic: '#202227', rubber: '#1b1b1e', steel: '#6c717b', alu: '#b6bcc6', mag: '#8d929c',
  chain: '#3a3c42', red: '#d4352b', orange: '#ff7a1a', seat: '#16171b', seat2: '#2a2c33', glass: '#10131c',
  white: '#f4f1ea',
};

// decal quad mapped to an atlas rect (same convention as kart-bodies decalPart)
function decalQuad(rect, w, h, pos, face, rx = 0, rz = 0) {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv;
  const [x, y, rw, rh] = typeof rect === 'string' ? ATLAS[rect] : rect;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, (x + uv.getX(i) * rw) / ATLAS.W, 1 - (y + rh) / ATLAS.H + (uv.getY(i) * rh) / ATLAS.H);
  }
  if (face === 'left') g.rotateY(Math.PI);
  else if (face === 'front') g.rotateY(Math.PI / 2);
  else if (face === 'back') g.rotateY(-Math.PI / 2);
  else if (face === 'up') g.rotateX(-Math.PI / 2).rotateY(-Math.PI / 2);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  g.translate(pos[0], pos[1], pos[2]);
  return { g, decal: true };
}

// ---------------------------------------------------------------------------------------
// body builders. P = {paint[], metal[], plastic[], k (quality factor), pal, decals[]}
function build(P) {
  const { k } = P;
  const ra = (n) => Math.max(5, Math.round(n * k));
  const add = (list, g, c, tag) => list.push({ g, c, tag });
  P.p = (g, c) => add(P.paint, g, c);
  P.m = (g, c) => add(P.metal, g, c);
  P.pl = (g, c, tag) => add(P.plastic, g, c, tag);
  P.ra = ra;
}

function chassis(P, { wide = 0.22, front = 0.72 } = {}) {
  const { pal } = P;
  const ch = pal.chassis;
  for (const s of [-1, 1]) {
    // main rails, front hoop, rear rail
    P.p(tubeS([-0.6, 0.1, s * wide], [0.3, 0.1, s * (wide + 0.01)], 0.017, P.ra(8)), ch);
    P.p(tubeS([0.3, 0.1, s * (wide + 0.01)], [front, 0.12, s * 0.15], 0.017, P.ra(8)), ch);
    P.p(tubeS([-0.6, 0.1, s * wide], [-0.56, 0.18, s * 0.3], 0.015, P.ra(6)), ch);
    // upper side tube (seat rail) and hoop at the front
    P.p(tubeS([-0.34, 0.22, s * 0.26], [0.2, 0.2, s * 0.3], 0.013, P.ra(6)), ch);
    P.p(tubeS([0.2, 0.2, s * 0.3], [0.3, 0.1, s * (wide + 0.01)], 0.013, P.ra(6)), ch);
    // front stub axle + king pin + hub
    P.m(tubeS([REAL_WHEELS.front.x, REAL_WHEELS.front.r, s * 0.26], [REAL_WHEELS.front.x, REAL_WHEELS.front.r, s * (REAL_WHEELS.front.z - 0.055)], 0.013, 6), PAL.steel);
    P.m(tubeS([REAL_WHEELS.front.x, REAL_WHEELS.front.r - 0.04, s * (REAL_WHEELS.front.z - 0.085)], [REAL_WHEELS.front.x, REAL_WHEELS.front.r + 0.06, s * (REAL_WHEELS.front.z - 0.085)], 0.011, 6), PAL.alu);
    // steering track rod
    P.m(tubeS([0.64, 0.12, s * 0.2], [0.62, 0.12, s * (REAL_WHEELS.front.z - 0.1)], 0.008, 5), PAL.steel);
    // rear axle bearing hangers
    P.m(xf(roundBox(0.07, 0.07, 0.04, 0.012, 1), [REAL_WHEELS.rear.x, 0.16, s * 0.28]), PAL.alu);
  }
  P.p(tubeS([-0.6, 0.1, -wide], [-0.6, 0.1, wide], 0.017, P.ra(8)), ch);
  P.p(tubeS([0.0, 0.1, -wide], [0.0, 0.1, wide], 0.015, P.ra(8)), ch);
  P.p(tubeS([front, 0.12, -0.15], [front, 0.12, 0.15], 0.016, P.ra(8)), ch);
  // floor tray, rear axle
  P.pl(xf(roundBox(0.98, 0.014, 0.5, 0.006, 1), [0.2, 0.092, 0]), PAL.carbon);
  P.m(tubeS([REAL_WHEELS.rear.x, REAL_WHEELS.rear.r, -(REAL_WHEELS.rear.z - 0.07)], [REAL_WHEELS.rear.x, REAL_WHEELS.rear.r, REAL_WHEELS.rear.z - 0.07], 0.025, P.ra(10)), PAL.alu);
  // pedals + master cylinder
  P.pl(xf(roundBox(0.012, 0.075, 0.07, 0.006, 1), [0.64, 0.17, -0.07], [0, 0, 0.5]), PAL.alu);
  P.pl(xf(roundBox(0.012, 0.075, 0.07, 0.006, 1), [0.64, 0.17, 0.07], [0, 0, 0.5]), PAL.alu);
  P.m(tubeS([0.56, 0.12, -0.07], [0.64, 0.17, -0.07], 0.007, 5), PAL.steel);
  P.m(tubeS([0.56, 0.12, 0.07], [0.64, 0.17, 0.07], 0.007, 5), PAL.steel);
}

function seat(P, [sx, sy], { shell = PAL.seat, trim = PAL.seat2 } = {}) {
  // bucket: pan, back with side wings, headrest ridge, seat stay
  P.pl(xf(roundBox(0.36, 0.035, 0.4, 0.015, 2), [sx + 0.03, sy - 0.04, 0]), shell);
  P.pl(xf(roundBox(0.05, 0.44, 0.44, 0.02, 2), [sx - 0.2, sy + 0.2, 0], [0, 0, 0.2]), shell);
  for (const s of [-1, 1]) {
    P.pl(xf(roundBox(0.2, 0.3, 0.04, 0.02, 2), [sx - 0.12, sy + 0.14, s * 0.215], [0, 0, 0.12]), trim);
    P.pl(xf(roundBox(0.18, 0.1, 0.03, 0.012, 1), [sx + 0.08, sy - 0.0, s * 0.2]), trim);
  }
  P.pl(xf(roundBox(0.05, 0.1, 0.34, 0.02, 2), [sx - 0.24, sy + 0.4, 0], [0, 0, 0.16]), trim);
  // stay + struts to the chassis
  P.m(tubeS([sx - 0.27, sy + 0.34, 0], [-0.58, 0.14, 0], 0.011, 6), PAL.steel);
  for (const s of [-1, 1]) P.m(tubeS([sx - 0.2, sy + 0.2, s * 0.2], [-0.5, 0.14, s * 0.2], 0.009, 5), PAL.steel);
}

function steering(P, st) {
  // column from the wheel centre to the steering arm (in the body, wheel itself is built apart)
  const d = [Math.cos(st.tilt), Math.sin(st.tilt)];
  const base = [st.x + d[0] * (st.y - 0.14) / -d[1], 0.14];
  P.m(tubeS([st.x + d[0] * 0.03, st.y + d[1] * 0.03, 0], [base[0], base[1], 0], 0.014, 6), PAL.alu);
  P.m(tubeS([base[0], base[1], 0], [0.62, 0.12, 0], 0.011, 5), PAL.steel);
  // column support bracket
  P.m(xf(roundBox(0.04, 0.1, 0.08, 0.01, 1), [st.x + d[0] * 0.3, st.y + d[1] * 0.3, 0], [0, 0, st.tilt]), PAL.alu);
}

function engine(P, { filter = false } = {}) {
  // right-hand engine: crankcase, finned cylinder, head, carb + air filter, clutch, chain
  const z = 0.31;
  P.m(xf(roundBox(0.2, 0.15, 0.16, 0.025, 2), [-0.4, 0.19, z]), PAL.mag);
  const cx = -0.35;
  const fins = P.k < 0.6 ? 3 : 5;
  for (let i = 0; i < fins; i++) P.m(xf(cyl(0.066, 0.066, 0.007, P.ra(14)), [cx, 0.28 + i * 0.014, z], [0, 0, -0.18]), PAL.alu);
  P.m(xf(cyl(0.05, 0.052, 0.07, P.ra(12)), [cx - 0.005, 0.27, z], [0, 0, -0.18]), PAL.steel);
  P.m(xf(sphere(0.052, P.ra(10), P.ra(6)), [cx - 0.015, 0.355, z], [0, 0, 0], [1, 0.6, 1]), PAL.alu);
  // carburettor and intake
  P.m(xf(cyl(0.02, 0.02, 0.1, 8), [-0.24, 0.27, z], [0, 0, Math.PI / 2]), PAL.alu);
  if (filter) {
    P.pl(xf(cyl(0.055, 0.055, 0.07, P.ra(12)), [-0.17, 0.27, z]), PAL.rubber);
    P.pl(xf(cyl(0.05, 0.05, 0.008, P.ra(10)), [-0.17, 0.27, z + 0.04], [Math.PI / 2, 0, 0]), PAL.carbon);
  } else {
    P.pl(xf(cyl(0.032, 0.045, 0.1, P.ra(10)), [-0.19, 0.27, z], [0, 0, Math.PI / 2]), PAL.carbon);
  }
  // clutch drum + chain to the axle sprocket
  P.m(xf(cyl(0.04, 0.04, 0.03, P.ra(10)), [-0.48, 0.2, z + 0.1], [Math.PI / 2, 0, 0]), PAL.alu);
  P.m(xf(cyl(0.06, 0.06, 0.012, P.ra(14)), [REAL_WHEELS.rear.x, REAL_WHEELS.rear.r, z + 0.12], [Math.PI / 2, 0, 0]), PAL.alu);
  P.pl(tubeS([-0.48, 0.24, z + 0.12], [REAL_WHEELS.rear.x, REAL_WHEELS.rear.r + 0.06, z + 0.12], 0.007, 5), PAL.chain);
  P.pl(tubeS([-0.48, 0.16, z + 0.12], [REAL_WHEELS.rear.x, REAL_WHEELS.rear.r - 0.06, z + 0.12], 0.007, 5), PAL.chain);
  // exhaust: header, expansion chamber, silencer ending at the exhaust anchor
  const E = EXHAUST;
  P.m(tubeS([cx - 0.04, 0.3, z - 0.05], [-0.5, 0.34, z - 0.02], 0.015, 6), PAL.steel);
  P.m(tubeS([-0.5, 0.34, z - 0.02], [-0.6, 0.34, E.z], 0.015, 6), PAL.steel);
  const ch = latheX([[-0.6, 0.015], [-0.66, 0.045], [-0.74, 0.056], [-0.8, 0.034], [-0.82, 0.02]], P.ra(12));
  P.m(xf(ch, [0, E.y, E.z]), PAL.alu);
  P.m(xf(cyl(0.032, 0.032, 0.14, P.ra(10)), [E.x + 0.07, E.y, E.z], [0, 0, Math.PI / 2]), PAL.steel);
  P.m(xf(new THREE.CircleGeometry(0.026, 10), [E.x - 0.002, E.y, E.z], [0, -Math.PI / 2, 0]), '#0a0a0c');
  P.m(xf(new THREE.TorusGeometry(0.031, 0.004, 5, 12), [E.x, E.y, E.z], [0, Math.PI / 2, 0]), '#5a4a6a');
}

function brakeRear(P) {
  const R = REAL_WHEELS.rear;
  P.m(xf(cyl(0.09, 0.09, 0.008, P.ra(18)), [R.x, R.r, -0.2], [Math.PI / 2, 0, 0]), PAL.steel);
  P.m(xf(roundBox(0.06, 0.04, 0.03, 0.008, 1), [R.x + 0.02, R.r + 0.085, -0.2]), PAL.red);
  P.m(tubeS([R.x + 0.02, R.r + 0.085, -0.2], [0.0, 0.12, -0.2], 0.005, 4), PAL.steel);
}

function rearBumper(P, x = -0.8, half = 0.42, y = 0.2) {
  P.m(tubeS([x, y, -half], [x, y, half], 0.014, P.ra(8)), PAL.steel);
  for (const s of [-1, 1]) {
    P.m(tubeS([x, y, s * half], [x + 0.18, y - 0.02, s * (half - 0.04)], 0.013, 6), PAL.steel);
    P.m(tubeS([x + 0.18, y - 0.02, s * (half - 0.04)], [-0.56, 0.12, s * 0.28], 0.013, 6), PAL.steel);
  }
}

function brakeLight(P) {
  // tag 'brake': tiny lens in the plastic mesh (vertex colour driven)
  P.pl(xf(roundBox(0.012, 0.04, 0.08, 0.005, 1), [-0.855, 0.3, 0]), '#8a1010', 'brake');
}

const FACE_PAD = 0.004;
// centre of a panel's forward face (panel centre, lean angle th about z, thickness t)
const onPanel = (cx, cy, th, t) => [cx + Math.cos(th) * (t / 2 + 0.004), cy + Math.sin(th) * (t / 2 + 0.004), 0];

const BUILDERS = {
  open(P) {
    const { pal } = P;
    const lay = LAYOUT.open;
    chassis(P);
    seat(P, lay.seat);
    steering(P, lay.steer);
    engine(P);
    brakeRear(P);
    rearBumper(P);
    // nose cone (low, wide, curved plastic) + front fairing panel + front bumper tube
    P.p(loftX([
      { x: 0.46, yc: 0.17, hw: 0.34, hh: 0.05 }, { x: 0.62, yc: 0.165, hw: 0.31, hh: 0.052 },
      { x: 0.8, yc: 0.16, hw: 0.25, hh: 0.045 }, { x: 0.92, yc: 0.155, hw: 0.18, hh: 0.034 }, { x: 0.97, yc: 0.152, hw: 0.12, hh: 0.02 },
    ], { radial: P.ra(14), n: 3 }), pal.paint);
    P.p(xf(roundBox(0.035, 0.27, 0.5, 0.02, 2), [0.8, 0.31, 0], [0, 0, 0.42]), pal.paint);
    P.pl(xf(roundBox(0.06, 0.02, 0.56, 0.01, 1), [0.9, 0.18, 0]), PAL.carbon);
    P.m(tubeS([0.9, 0.2, -0.3], [0.9, 0.2, 0.3], 0.013, P.ra(8)), PAL.steel);
    for (const s of [-1, 1]) P.m(tubeS([0.9, 0.2, s * 0.3], [0.62, 0.13, s * 0.16], 0.012, 6), PAL.steel);
    // side pods + pod fins
    for (const s of [-1, 1]) {
      P.p(loftX([
        { x: -0.32, yc: 0.2, zc: s * 0.43, hw: 0.04, hh: 0.065 }, { x: -0.12, yc: 0.21, zc: s * 0.43, hw: 0.062, hh: 0.085 },
        { x: 0.18, yc: 0.21, zc: s * 0.43, hw: 0.07, hh: 0.09 }, { x: 0.4, yc: 0.19, zc: s * 0.43, hw: 0.05, hh: 0.07 }, { x: 0.48, yc: 0.18, zc: s * 0.43, hw: 0.03, hh: 0.05 },
      ], { radial: P.ra(12), n: 3 }), pal.paint);
      P.p(xf(roundBox(0.5, 0.012, 0.09, 0.005, 1), [0.1, 0.285, s * 0.43]), pal.trim);
      P.pl(xf(roundBox(0.3, 0.02, 0.05, 0.008, 1), [0.04, 0.125, s * 0.43]), PAL.carbon);
    }
    // rear bumper plastic + rear number panel
    P.p(loftX([
      { x: -0.8, yc: 0.205, hw: 0.45, hh: 0.032 }, { x: -0.86, yc: 0.205, hw: 0.46, hh: 0.03 }, { x: -0.88, yc: 0.205, hw: 0.42, hh: 0.02 },
    ], { radial: P.ra(10), n: 3 }), pal.paint);
    P.p(xf(roundBox(0.025, 0.2, 0.34, 0.012, 1), [-0.84, 0.33, 0], [0, 0, 0.05]), pal.paintLt);
    brakeLight(P);
    return {
      decals: [
        ['num', 0.2, 0.2, onPanel(0.8, 0.31, 0.42, 0.035), 'front', 0, 0.42],
        ['logo', 0.13, 0.13, [0.68, 0.2195, 0], 'up'],
        ['ticker', 0.5, 0.125, [0.04, 0.21, 0.43 + 0.07 + FACE_PAD], 'right'],
        ['ticker', 0.5, 0.125, [0.04, 0.21, -(0.43 + 0.07 + FACE_PAD)], 'left'],
        ['num', 0.11, 0.11, [0.33, 0.21, 0.43 + 0.052 + FACE_PAD], 'right'],
        ['num', 0.11, 0.11, [0.33, 0.21, -(0.43 + 0.052 + FACE_PAD)], 'left'],
        ['num', 0.2, 0.2, [-0.858, 0.33, 0], 'back'],
      ],
      anchors: { left: [0.04, 0.21, -0.5], right: [0.04, 0.21, 0.5], front: [0.82, 0.31, 0] },
    };
  },

  rental(P) {
    const { pal } = P;
    const lay = LAYOUT.rental;
    chassis(P, { wide: 0.23 });
    seat(P, lay.seat, { shell: '#1b1c20', trim: '#2c2e35' });
    steering(P, lay.steer);
    engine(P, { filter: true });
    brakeRear(P);
    // rounded rubber bumper ring all round
    const pts = [];
    const hx = [-0.84, 0.92];
    const hz = 0.52;
    const rr = 0.16;
    const seg = P.ra(8);
    const corner = (cx, cz, a0) => {
      for (let i = 0; i <= seg; i++) {
        const a = a0 + (i / seg) * (Math.PI / 2);
        pts.push(new THREE.Vector3(cx + Math.cos(a) * rr, 0.185, cz + Math.sin(a) * rr));
      }
    };
    // build the loop clockwise seen from above: front right, rear right, rear left, front left
    corner(hx[1] - rr, hz - rr, 0);
    corner(hx[0] + rr, hz - rr, Math.PI / 2);
    corner(hx[0] + rr, -hz + rr, Math.PI);
    corner(hx[1] - rr, -hz + rr, Math.PI * 1.5);
    const curve = new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5);
    const tg = new THREE.TubeGeometry(curve, P.ra(64), 0.036, P.ra(8), true);
    P.pl(tg, PAL.rubber);
    // bumper stays to the chassis
    for (const [bx, bz, tx, tz] of [[0.9, 0.0, 0.7, 0.0], [0.76, 0.46, 0.4, 0.26], [0.76, -0.46, 0.4, -0.26], [-0.84, 0.0, -0.6, 0.0], [-0.7, 0.5, -0.58, 0.3], [-0.7, -0.5, -0.58, -0.3]]) {
      P.m(tubeS([bx, 0.185, bz], [tx, 0.12, tz], 0.01, 5), PAL.steel);
    }
    // simple moulded plastic shell: nose, seat surround, rear deck, mud-guard pods
    P.p(loftX([
      { x: 0.5, yc: 0.2, hw: 0.36, hh: 0.075 }, { x: 0.68, yc: 0.2, hw: 0.33, hh: 0.08 }, { x: 0.84, yc: 0.19, hw: 0.28, hh: 0.065 },
      { x: 0.9, yc: 0.185, hw: 0.2, hh: 0.045 },
    ], { radial: P.ra(14), n: 3 }), pal.paint);
    P.p(xf(roundBox(0.035, 0.28, 0.46, 0.022, 2), [0.74, 0.33, 0], [0, 0, 0.38]), pal.paint);
    for (const s of [-1, 1]) {
      P.p(loftX([
        { x: -0.34, yc: 0.2, zc: s * 0.43, hw: 0.03, hh: 0.055 }, { x: -0.1, yc: 0.2, zc: s * 0.43, hw: 0.055, hh: 0.07 },
        { x: 0.2, yc: 0.2, zc: s * 0.43, hw: 0.06, hh: 0.075 }, { x: 0.42, yc: 0.19, zc: s * 0.43, hw: 0.04, hh: 0.06 },
      ], { radial: P.ra(10), n: 3 }), pal.paintDk);
    }
    P.p(xf(roundBox(0.1, 0.05, 0.62, 0.02, 1), [-0.72, 0.25, 0]), pal.paint);
    P.p(xf(roundBox(0.025, 0.18, 0.32, 0.012, 1), [-0.78, 0.33, 0], [0, 0, 0.05]), pal.paintLt);
    brakeLight(P);
    return {
      decals: [
        ['num', 0.2, 0.2, onPanel(0.74, 0.33, 0.38, 0.035), 'front', 0, 0.38],
        ['logo', 0.12, 0.12, [0.66, 0.2765, 0], 'up'],
        ['ticker', 0.46, 0.115, [0.06, 0.21, 0.43 + 0.06 + FACE_PAD], 'right'],
        ['ticker', 0.46, 0.115, [0.06, 0.21, -(0.43 + 0.06 + FACE_PAD)], 'left'],
        ['num', 0.2, 0.2, [-0.797, 0.33, 0], 'back'],
      ],
      anchors: { left: [0.06, 0.21, -0.5], right: [0.06, 0.21, 0.5], front: [0.76, 0.33, 0] },
    };
  },

  sprint(P) {
    const { pal } = P;
    const lay = LAYOUT.sprint;
    chassis(P, { wide: 0.2, front: 0.76 });
    seat(P, lay.seat, { shell: '#121317', trim: '#202228' });
    steering(P, lay.steer);
    engine(P);
    brakeRear(P);
    rearBumper(P, -0.78, 0.4, 0.19);
    // low and thin: narrow nose, slim pods, floor wings and a big front brake caliper pair
    P.p(loftX([
      { x: 0.5, yc: 0.15, hw: 0.28, hh: 0.032 }, { x: 0.72, yc: 0.145, hw: 0.2, hh: 0.032 }, { x: 0.93, yc: 0.14, hw: 0.11, hh: 0.026 },
      { x: 1.0, yc: 0.138, hw: 0.06, hh: 0.016 },
    ], { radial: P.ra(12), n: 3.2 }), pal.paint);
    P.p(xf(roundBox(0.03, 0.2, 0.38, 0.015, 2), [0.78, 0.26, 0], [0, 0, 0.5]), pal.paint);
    P.pl(xf(roundBox(0.1, 0.012, 0.62, 0.006, 1), [0.84, 0.1, 0]), PAL.carbon);
    for (const s of [-1, 1]) {
      P.p(loftX([
        { x: -0.26, yc: 0.19, zc: s * 0.41, hw: 0.025, hh: 0.045 }, { x: 0.0, yc: 0.2, zc: s * 0.41, hw: 0.04, hh: 0.058 },
        { x: 0.34, yc: 0.19, zc: s * 0.41, hw: 0.04, hh: 0.055 }, { x: 0.46, yc: 0.18, zc: s * 0.41, hw: 0.02, hh: 0.035 },
      ], { radial: P.ra(10), n: 3 }), pal.paint);
      P.p(xf(roundBox(0.4, 0.01, 0.11, 0.005, 1), [0.05, 0.255, s * 0.41]), pal.trim);
      // big front calipers (discs are part of the front wheels)
      P.m(xf(roundBox(0.075, 0.055, 0.02, 0.01, 1), [REAL_WHEELS.front.x + 0.03, REAL_WHEELS.front.r + 0.06, s * (REAL_WHEELS.front.z - 0.115)]), PAL.red);
    }
    P.p(xf(roundBox(0.02, 0.09, 0.5, 0.01, 1), [-0.8, 0.33, 0]), pal.paintLt);
    brakeLight(P);
    return {
      decals: [
        ['num', 0.17, 0.17, onPanel(0.78, 0.26, 0.5, 0.03), 'front', 0, 0.5],
        ['ticker', 0.4, 0.1, [0.05, 0.2, 0.41 + 0.058 + FACE_PAD], 'right'],
        ['ticker', 0.4, 0.1, [0.05, 0.2, -(0.41 + 0.058 + FACE_PAD)], 'left'],
        ['num', 0.16, 0.16, [-0.814, 0.33, 0], 'back'],
      ],
      anchors: { left: [0.05, 0.2, -0.47], right: [0.05, 0.2, 0.47], front: [0.8, 0.26, 0] },
    };
  },

  electric(P) {
    const { pal } = P;
    const lay = LAYOUT.electric;
    chassis(P, { wide: 0.22 });
    seat(P, lay.seat);
    steering(P, lay.steer);
    brakeRear(P);
    rearBumper(P, -0.84, 0.42, 0.22);
    // battery pack behind the seat, motor on the right of the axle, orange cabling
    P.pl(xf(roundBox(0.36, 0.15, 0.46, 0.025, 2), [-0.5, 0.29, 0]), '#23262c');
    P.p(xf(roundBox(0.3, 0.016, 0.4, 0.008, 1), [-0.5, 0.372, 0]), pal.paint);
    P.pl(xf(roundBox(0.012, 0.03, 0.4, 0.005, 1), [-0.68, 0.34, 0]), PAL.orange);
    for (let i = 0; i < 4; i++) P.pl(xf(roundBox(0.012, 0.02, 0.36, 0.004, 1), [-0.3 + 0 * i - 0.19, 0.33 - i * 0.03 + 0.03, 0], [0, 0, 0]), '#101114');
    for (const s of [-1, 1]) P.m(tubeS([-0.34, 0.22, s * 0.2], [-0.5, 0.2, s * 0.2], 0.01, 5), PAL.steel);
    P.m(xf(cyl(0.075, 0.075, 0.17, P.ra(14)), [-0.4, 0.2, 0.32], [Math.PI / 2, 0, 0]), PAL.alu);
    P.m(xf(cyl(0.06, 0.06, 0.02, P.ra(12)), [-0.4, 0.2, 0.41], [Math.PI / 2, 0, 0]), PAL.steel);
    P.pl(xf(roundBox(0.12, 0.07, 0.1, 0.012, 1), [-0.3, 0.19, 0.3]), '#2f333b');
    P.m(xf(cyl(0.06, 0.06, 0.012, P.ra(14)), [REAL_WHEELS.rear.x, REAL_WHEELS.rear.r, 0.4], [Math.PI / 2, 0, 0]), PAL.alu);
    P.pl(tubeS([-0.4, 0.24, 0.41], [REAL_WHEELS.rear.x, REAL_WHEELS.rear.r + 0.06, 0.4], 0.007, 5), PAL.chain);
    P.pl(tubeS([-0.4, 0.16, 0.41], [REAL_WHEELS.rear.x, REAL_WHEELS.rear.r - 0.06, 0.4], 0.007, 5), PAL.chain);
    const cab = (pts, r = 0.011) => {
      for (let i = 0; i < pts.length - 1; i++) P.pl(tubeS(pts[i], pts[i + 1], r, 6), PAL.orange);
    };
    cab([[-0.4, 0.2, 0.25], [-0.36, 0.3, 0.2], [-0.5, 0.36, 0.22]]);
    cab([[-0.3, 0.19, 0.3], [-0.32, 0.26, 0.26], [-0.36, 0.3, 0.2]], 0.009);
    // slim nose + side panels + front plate
    P.p(loftX([
      { x: 0.46, yc: 0.17, hw: 0.32, hh: 0.05 }, { x: 0.64, yc: 0.165, hw: 0.29, hh: 0.052 }, { x: 0.82, yc: 0.16, hw: 0.22, hh: 0.044 },
      { x: 0.93, yc: 0.155, hw: 0.14, hh: 0.03 },
    ], { radial: P.ra(14), n: 3 }), pal.paint);
    P.p(xf(roundBox(0.03, 0.24, 0.46, 0.02, 2), [0.76, 0.3, 0], [0, 0, 0.42]), pal.paint);
    for (const s of [-1, 1]) {
      P.p(loftX([
        { x: -0.3, yc: 0.2, zc: s * 0.42, hw: 0.03, hh: 0.06 }, { x: -0.05, yc: 0.2, zc: s * 0.42, hw: 0.058, hh: 0.08 },
        { x: 0.25, yc: 0.2, zc: s * 0.42, hw: 0.058, hh: 0.08 }, { x: 0.44, yc: 0.19, zc: s * 0.42, hw: 0.03, hh: 0.055 },
      ], { radial: P.ra(12), n: 3 }), pal.paint);
      P.pl(xf(roundBox(0.46, 0.012, 0.012, 0.004, 1), [0.04, 0.206, s * (0.42 + 0.059)]), PAL.orange);
    }
    brakeLight(P);
    return {
      decals: [
        ['num', 0.2, 0.2, onPanel(0.76, 0.3, 0.42, 0.03), 'front', 0, 0.42],
        ['logo', 0.12, 0.12, [0.66, 0.2155, 0], 'up'],
        ['ticker', 0.46, 0.115, [0.0, 0.2, 0.42 + 0.08 + FACE_PAD], 'right'],
        ['ticker', 0.46, 0.115, [0.0, 0.2, -(0.42 + 0.08 + FACE_PAD)], 'left'],
        ['num', 0.18, 0.12, [-0.684, 0.29, 0], 'back'],
      ],
      anchors: { left: [0.0, 0.2, -0.5], right: [0.0, 0.2, 0.5], front: [0.78, 0.3, 0] },
      engineKind: 'electric',
    };
  },
};

/**
 * @param {string} bodyId 'open' | 'rental' | 'sprint' | 'electric' (a cartoon body id is mapped)
 * @param {{color?:string, coin?:string, number?:number, quality?:string, lite?:boolean}} [o]
 */
export function makeKartBodyReal(bodyId = 'open', o = {}) {
  const { color = '#e8304a', coin = '', number = 0, quality = 'medium', lite = false } = o;
  const id = BUILDERS[bodyId] ? bodyId : REAL_BODY_OF[bodyId] || 'open';
  const k = lite ? 0.5 : quality === 'low' ? 0.7 : quality === 'high' ? 1.15 : 1;
  const pal = liveryPalette({ color, coin });
  pal.chassis = pal.paintDk.clone().multiplyScalar(0.8);
  const P = { paint: [], metal: [], plastic: [], k, pal };
  build(P);
  const info = BUILDERS[id](P);
  const layout = LAYOUT[id];
  const atlas = o.atlas === false ? null : paintLiveryAtlas({ color, coin, number });
  if (atlas) for (const d of info.decals) P.paint.push(decalQuad(...d));

  const M = REAL_MATS();
  const g = new THREE.Group();
  g.name = `kartBodyReal_${id}`;
  const geos = [];
  const mk = (parts, mat, name, ao) => {
    if (!parts.length) return null;
    const geo = mergeReal(parts);
    if (ao) bakeVertexAO(geo, ao);
    geos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  };
  let liteWheelGeo = null;
  if (lite) {
    // bots: the steering wheel is baked (static) into the shared trim mesh
    liteWheelGeo = buildSteeringWheel(layout.steer.r, k);
    liteWheelGeo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(layout.steer.x, layout.steer.y, 0), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), layout.steer.tilt), new THREE.Vector3(1, 1, 1)));
    P.plastic.push({ g: liteWheelGeo, c: 'vertex' });
  }
  const paintMat = paintMaterial(atlas);
  const shell = mk(P.paint, paintMat, 'shell', { minY: 0.08, maxY: 0.5, strength: 0.28, downStrength: 0.25 });
  let plasticMesh;
  let metalMesh;
  if (lite) {
    // bots: metal + plastic in ONE mesh (vertex colours carry the difference)
    plasticMesh = metalMesh = mk([...P.metal, ...P.plastic], M.lite, 'trim', { minY: 0.08, maxY: 0.6, strength: 0.3, downStrength: 0.2 });
  } else {
    metalMesh = mk(P.metal, M.metal, 'metal', { minY: 0.08, maxY: 0.6, strength: 0.3, downStrength: 0.2 });
    plasticMesh = mk(P.plastic, M.plastic, 'plastic', { minY: 0.08, maxY: 0.6, strength: 0.3, downStrength: 0.2 });
  }

  // brake light: lens vertices live in the plastic geometry
  const pg = plasticMesh.geometry;
  let brakeRange = null;
  if (lite) {
    // positions of the lens moved with the merge: find by colour tag recorded per part list order
    brakeRange = null; // lite bots do not animate the lens
  } else brakeRange = pg.userData.ranges.brake || null;
  let brakeShown = -1;
  const setBrake = (v) => {
    if (!brakeRange) return;
    const q = Math.round(Math.max(0, Math.min(1, v)) * 4) / 4;
    if (q === brakeShown) return;
    brakeShown = q;
    const col = pg.attributes.color;
    const dk = rc('#5a0c0c');
    const lt = rc('#ff2a1a');
    for (let i = 0; i < brakeRange[1]; i++) {
      col.setXYZ(brakeRange[0] + i, dk.r + (lt.r * 2.2 - dk.r) * q, dk.g + (lt.g * 1.6 - dk.g) * q, dk.b + (lt.b * 1.6 - dk.b) * q);
    }
    col.needsUpdate = true;
  };
  setBrake(0);

  // anchors
  const mkObj = (name, x, y, z, parent = g) => {
    const ob = new THREE.Object3D();
    ob.name = name;
    ob.position.set(x, y, z);
    parent.add(ob);
    return ob;
  };
  const F = REAL_WHEELS.front;
  const R = REAL_WHEELS.rear;
  const wheelAnchors = [
    mkObj('anchor_FL', F.x, F.r, -F.z), mkObj('anchor_FR', F.x, F.r, F.z),
    mkObj('anchor_RL', R.x, R.r, -R.z), mkObj('anchor_RR', R.x, R.r, R.z),
  ];
  const seatObj = mkObj('seat', layout.seat[0], layout.seat[1], 0);
  const steeringRig = mkObj('steeringRig', layout.steer.x, layout.steer.y, 0);
  steeringRig.rotation.z = layout.steer.tilt;
  const steeringWheel = new THREE.Group();
  steeringWheel.name = 'steeringWheel';
  steeringRig.add(steeringWheel);
  if (!lite) {
    const swGeo = buildSteeringWheel(layout.steer.r, k);
    const swMesh = new THREE.Mesh(swGeo, M.plastic);
    swMesh.name = 'steeringWheelMesh';
    swMesh.castShadow = true;
    steeringWheel.add(swMesh);
    geos.push(swGeo);
  }
  const liveryAnchors = {
    left: mkObj('livery_left', ...info.anchors.left),
    right: mkObj('livery_right', ...info.anchors.right),
    front: mkObj('livery_front', ...info.anchors.front),
  };
  const exhaust = mkObj('exhaust', EXHAUST.x, EXHAUST.y, EXHAUST.z);

  // inner rear wheel lift (REALISM 4.1): wheels = the 4 pivots from makeWheelsReal
  const lift = (wheels, value) => {
    const v = Math.max(-1, Math.min(1, value || 0));
    for (let i = 0; i < 2; i++) {
      const w = wheels[2 + i];
      const side = i === 0 ? -1 : 1; // RL left (-z), RR right (+z); kart.lift + = right wheel
      const up = Math.max(0, v * side);
      w.position.y = REAL_WHEELS.rear.r + up * 0.06;
      w.rotation.x = -side * up * 0.08;
    }
  };

  let tris = 0;
  for (const geo of geos) tris += (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
  g.userData = {
    bodyId: id, real: true, color, coin, number, layout, wheelAnchors, wheelRadius: { front: F.r, rear: R.r },
    seat: seatObj, steeringWheel, steeringRig, liveryAnchors, exhaust, atlas, shell, metalMesh, plasticMesh,
    engineKind: info.engineKind || 'combustion', setBrake, lift, tris,
    dispose() {
      for (const geo of geos) geo.dispose();
      paintMat.dispose();
      atlas?.dispose();
    },
  };
  return g;
}

// ---------------------------------------------------------------------------------------
// steering wheel: D-shaped rim (flat bottom), grip bands, 3 spokes, quick-release hub. Axis +x.
function buildSteeringWheel(R, k = 1) {
  const parts = [];
  const seg = Math.max(10, Math.round(22 * k));
  const rad = 0.011;
  const pt = (a) => [0, Math.cos(a) * R, Math.sin(a) * R]; // a measured from +y toward +z
  const flat = 0.78; // bottom is cut by a chord at y = -R*flat
  const aCut = Math.acos(-flat); // cos a > -flat // angle where the circle meets the chord
  for (let i = 0; i < seg; i++) {
    const a0 = -aCut + (i / seg) * (2 * aCut); // sweep the upper arc only
    const a1 = -aCut + ((i + 1) / seg) * (2 * aCut);
    const m = (a0 + a1) / 2;
    const grip = Math.abs(Math.sin(m)) > 0.82 && Math.cos(m) > -0.2;
    parts.push({ g: tube(pt(a0), pt(a1), grip ? rad * 1.35 : rad, 6), c: grip ? '#2a2b31' : '#15161a' });
  }
  const ya = -R * flat;
  const za = Math.sqrt(R * R - ya * ya);
  parts.push({ g: tube([0, ya, -za], [0, ya, za], rad, 6), c: '#15161a' });
  // spokes: left, right, down
  parts.push({ g: tube([0, 0.0, -R * 0.15], [0, R * 0.1, -R * 0.99], 0.008, 5), c: '#9aa0aa' });
  parts.push({ g: tube([0, 0.0, R * 0.15], [0, R * 0.1, R * 0.99], 0.008, 5), c: '#9aa0aa' });
  parts.push({ g: tube([0, -0.01, 0], [0, ya, 0], 0.008, 5), c: '#9aa0aa' });
  // hub + quick release + leather pad
  parts.push({ g: xf(cyl(0.032, 0.032, 0.03, Math.max(8, Math.round(14 * k))), [-0.004, 0, 0], [0, 0, Math.PI / 2]), c: '#c9ced6' });
  parts.push({ g: xf(cyl(0.02, 0.02, 0.014, 10), [-0.026, 0, 0], [0, 0, Math.PI / 2]), c: '#d4352b' });
  parts.push({ g: xf(cyl(0.024, 0.03, 0.028, 10), [0.03, 0, 0], [0, 0, Math.PI / 2]), c: '#2a2b31' });
  return mergeReal(parts);
}

// ---------------------------------------------------------------------------------------
// wheels
const wheelGeoCache = new Map();

function tyreGeo(R, w, rimR, { seg, lite, grooves }) {
  const half = [[rimR * 0.97, 0.7], [rimR + 0.01, 0.94], [R - 0.05, 1.0], [R - 0.018, 0.9], [R - 0.005, 0.66], [R, 0.4], [R, 0.0]];
  const pts = [];
  for (const [r, f] of half.slice(0, -1)) pts.push(new THREE.Vector2(r, -f * (w / 2)));
  pts.push(new THREE.Vector2(R, 0));
  for (const [r, f] of [...half.slice(0, -1)].reverse()) pts.push(new THREE.Vector2(r, f * (w / 2)));
  const g = new THREE.LatheGeometry(pts, seg);
  g.rotateX(Math.PI / 2);
  const posn = g.attributes.position;
  const col = new Float32Array(posn.count * 3);
  const base = rc('#1a1a1c');
  const mid = rc('#2c2c30');
  const letter = rc('#55565c');
  for (let i = 0; i < posn.count; i++) {
    const x = posn.getX(i);
    const y = posn.getY(i);
    const z = posn.getZ(i);
    const r = Math.hypot(x, y);
    let c = base;
    const az = Math.abs(z);
    if (r > R - 0.012 && az < w * 0.22) {
      c = mid; // worn crown
      if (grooves && (Math.abs(az - w * 0.1) < 0.006 || Math.abs(az - w * 0.2) < 0.005)) c = rc('#0c0c0d');
    } else if (r < R - 0.03 && r > rimR + 0.014 && az > w * 0.4) {
      // sidewall lettering ring (the white-ish band real tyres carry)
      const t = Math.abs(r - (rimR + R) / 2 + 0.008);
      if (t < 0.007) c = letter;
    }
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  return g;
}

function rimGeo(R, w, rimR, { seg, lite, disc, mag }) {
  const parts = [];
  const bw = w * 0.86;
  const rr = rimR;
  // barrel: lip - drop centre - lip, both sides
  const barrel = [[rr * 0.84, -bw / 2], [rr, -bw / 2 + 0.004], [rr * 1.02, -bw * 0.4], [rr * 0.86, -bw * 0.22], [rr * 0.86, bw * 0.22], [rr * 1.02, bw * 0.4], [rr, bw / 2 - 0.004], [rr * 0.84, bw / 2]];
  const b = new THREE.LatheGeometry(barrel.map(([r, z]) => new THREE.Vector2(r, z)), seg);
  b.rotateX(Math.PI / 2);
  parts.push({ g: b, c: mag });
  // dished face on +z with 5 spokes, hub nut and bolts
  const zf = bw * 0.28;
  const face = new THREE.LatheGeometry([[rr * 0.86, zf - 0.006], [rr * 0.5, zf + 0.012], [0.026, zf + 0.012], [0.0008, zf + 0.012]].map(([r, z]) => new THREE.Vector2(r, z)), seg);
  face.rotateX(Math.PI / 2);
  parts.push({ g: face, c: rc(mag).clone().multiplyScalar(0.55) });
  const spokes = lite ? 3 : 5;
  for (let i = 0; i < spokes; i++) {
    const a = (i / spokes) * Math.PI * 2 + 0.3;
    const sp = roundBox(rr * 0.78, 0.02, 0.012, 0.004, 1);
    xf(sp, [Math.cos(a) * rr * 0.5, Math.sin(a) * rr * 0.5, zf + 0.016], [0, 0, a]);
    parts.push({ g: sp, c: rc(mag).clone().multiplyScalar(1.12) });
  }
  parts.push({ g: xf(cyl(0.02, 0.02, 0.022, lite ? 6 : 10), [0, 0, zf + 0.026], [Math.PI / 2, 0, 0]), c: '#cfd3da' });
  if (disc) {
    // front disc on the inboard side
    parts.push({ g: xf(cyl(rr * 0.82, rr * 0.82, 0.006, seg), [0, 0, -bw * 0.38], [Math.PI / 2, 0, 0]), c: '#5d626b' });
  }
  return mergeReal(parts);
}

/**
 * The 4 wheel pivots (FL FR RL RR). Each pivot holds a tyre mesh + a rim mesh; when `lite` the
 * pivots are bare Object3Ds and `mergedGeo` is ONE tyre+rim geometry (rear size; front pivots carry
 * userData.instScale) for a single InstancedMesh. Geometry is cached and shared by all karts.
 */
export function makeWheelsReal(bodyId = 'open', { lite = false, quality = 'medium' } = {}) {
  const id = BUILDERS[bodyId] ? bodyId : REAL_BODY_OF[bodyId] || 'open';
  const M = REAL_MATS();
  const seg = lite ? 18 : quality === 'low' ? 24 : 32;
  const big = id === 'rental' ? 0.008 : 0;
  const defs = [
    ['wheel_FL', REAL_WHEELS.front, -1, true], ['wheel_FR', REAL_WHEELS.front, 1, true],
    ['wheel_RL', REAL_WHEELS.rear, -1, false], ['wheel_RR', REAL_WHEELS.rear, 1, false],
  ];
  const getGeo = (front) => {
    const key = `${id}|${front ? 'F' : 'R'}|${lite ? 'l' : quality === 'low' ? 'm' : 'h'}`;
    let ent = wheelGeoCache.get(key);
    if (ent) return ent;
    const W = front ? REAL_WHEELS.front : REAL_WHEELS.rear;
    const R = W.r + big;
    const rimR = front ? 0.062 : 0.065;
    const t = tyreGeo(R, W.w + (big ? 0.012 : 0), rimR, { seg, lite, grooves: id === 'rental' });
    const rim = rimGeo(R, W.w, rimR, { seg: Math.max(10, Math.round(seg * 0.75)), lite, disc: id === 'sprint' && front, mag: id === 'electric' ? '#9aa0aa' : id === 'sprint' ? '#d4a24a' : '#8d929c' });
    if (lite) {
      rim.deleteAttribute('uv');
      const merged = mergeGeometries([t, rim], false);
      merged.computeBoundingSphere();
      t.dispose();
      rim.dispose();
      ent = { merged };
      cacheGeos.push(merged);
    } else {
      ent = { tyre: t, rim };
      cacheGeos.push(t, rim);
    }
    wheelGeoCache.set(key, ent);
    return ent;
  };
  const pivots = defs.map(([name, W, side, front]) => {
    const p = new THREE.Object3D();
    p.name = name;
    p.position.set(W.x, W.r, side * W.z);
    p.userData.radius = W.r;
    if (lite) {
      if (front) p.userData.instScale = [REAL_WHEELS.front.r / REAL_WHEELS.rear.r, REAL_WHEELS.front.r / REAL_WHEELS.rear.r, REAL_WHEELS.front.w / REAL_WHEELS.rear.w];
      p.userData.side = side;
    } else {
      const ent = getGeo(front);
      const tm = new THREE.Mesh(ent.tyre, M.tyre);
      tm.name = 'tyre';
      tm.castShadow = true;
      const rm = new THREE.Mesh(ent.rim, M.rim);
      rm.name = 'rim';
      rm.castShadow = true;
      if (side < 0) rm.rotation.y = Math.PI; // dished face outwards
      p.add(tm, rm);
    }
    return p;
  });
  return { pivots, mergedGeo: lite ? getGeo(false).merged : null, dispose() {} };
}
