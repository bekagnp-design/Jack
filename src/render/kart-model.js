// Kart + driver model factory. Owned by the RENDER (kart art) builder.
//
// CONTRACT: makeKart({color, coin, number}, opts?) -> THREE.Group
//   - nose points to +x, y up, +z = kart's right side, origin at ground contact centre;
//     ~1.9 m long, ~1.35 m wide (CIK-style sprint kart, real proportions)
//   - group.userData.wheels: THREE.Object3D[4] (FL, FR, RL, RR) for spin (rotation.z)
//   - group.userData.frontWheels: THREE.Object3D[2] for steering (rotation.y)
//   - group.userData.driver: THREE.Object3D (lean on corners, pivot at the hips)
//   - group.userData.head: THREE.Object3D (helmet; tilt/look, pivot at the neck)
//   - group.userData.body: THREE.Object3D (sprung chassis: roll rotation.x, pitch rotation.z)
//   - group.userData.steeringWheel: THREE.Object3D (rotation.x = steering wheel angle)
//   - group.userData.update(kart, dt): animates all of the above from a snapshot kart
//     ({speed, steer, yawRate, slip, spinTicks...}); same as updateKart(group, kart, dt)
//   - group.userData.dispose(): frees the per-kart geometries/materials/textures
//
// Draw calls per kart: body (1) + stickers (1) + 4 wheels as ONE InstancedMesh (1) + driver
// (1) + helmet (1) + steering wheel/forearms (1) + blob shadow (1, opts.shadow) = 6-7.
// About 3.3k triangles per kart. All art procedural: the coin-logo stickers, number plates
// and ticker strips are painted on a canvas atlas per livery (drawCoinLogo is exported so
// banners/UI can reuse it).

import * as THREE from 'three';
import { coinById, BOT_PROFILES, DEFAULT_PLAYER_LIVERY } from '../sim/liveries.js';

/** The 8 race liveries (player default + 7 bots), all distinct colour/coin combos. */
export const KART_LIVERIES = [DEFAULT_PLAYER_LIVERY, ...BOT_PROFILES.map((b) => b.livery)];

/** Exhaust tip in kart-local coordinates (x fwd, y up, z right). Used by fx.js. */
export const EXHAUST_OFFSET = { x: -0.93, y: 0.34, z: 0.3 };
/** Rear tyre contact points (kart-local) for skid marks / tyre smoke. */
export const REAR_WHEEL_OFFSETS = [
  { x: -0.5, y: 0, z: -0.57 },
  { x: -0.5, y: 0, z: 0.57 },
];
export const FRONT_WHEEL_OFFSETS = [
  { x: 0.55, y: 0, z: -0.5 },
  { x: 0.55, y: 0, z: 0.5 },
];

const MAX_STEER_ANGLE = 0.4; // road-wheel angle at full steer (rad)
const STEERING_WHEEL_RATIO = 1.5; // steering-wheel rotation per road-wheel rotation
const FRONT_R = 0.13;
const REAR_R = 0.14;

// ---------------------------------------------------------------------------------------
// Colour keys (per-vertex palette index). Per-kart colours are filled from the livery.
const K = {
  PAINT: 0, PAINT_DK: 1, COIN: 2, ACCENT: 3, FRAME: 4, PLASTIC: 5, RUBBER: 6, METAL: 7,
  SEAT: 8, ENGINE: 9, EXHAUST: 10, SUIT: 11, SUIT2: 12, GLOVE: 13, HELMET: 14, VISOR: 15,
  WHITE: 16, BOOT: 17, HUB: 18, CHROME: 19,
};
const FIXED = {
  [K.FRAME]: 0x30343a, [K.PLASTIC]: 0x141518, [K.RUBBER]: 0x1b1b1d, [K.METAL]: 0xa9aeb6,
  [K.SEAT]: 0x1e2026, [K.ENGINE]: 0x6b7079, [K.EXHAUST]: 0x8c7660, [K.GLOVE]: 0x222326,
  [K.VISOR]: 0x101722, [K.WHITE]: 0xf2f2f0, [K.BOOT]: 0x1a1a1a, [K.CHROME]: 0xd8dce2,
};

function paletteFor(livery) {
  const coin = coinById(livery.coin);
  const paint = new THREE.Color(livery.color);
  const hsl = {};
  paint.getHSL(hsl);
  const dark = paint.clone().multiplyScalar(0.45);
  const coinC = new THREE.Color(coin.color);
  const acc = new THREE.Color(coin.accent);
  // helmet base contrasts with the paint: white for dark paints, near-black for light ones
  const helmet = hsl.l > 0.75 ? new THREE.Color(0x24262c) : new THREE.Color(0xf4f4f2);
  // suit: livery colour; side panels in the coin colour unless that is too close to paint
  const suit2 = coinC.clone();
  if (Math.abs(coinC.r - paint.r) + Math.abs(coinC.g - paint.g) + Math.abs(coinC.b - paint.b) < 0.35) {
    suit2.copy(hsl.l > 0.6 ? new THREE.Color(0x1d1f24) : new THREE.Color(0xf2f2f0));
  }
  const pal = [];
  pal[K.PAINT] = paint;
  pal[K.PAINT_DK] = dark;
  pal[K.COIN] = coinC;
  pal[K.ACCENT] = acc;
  pal[K.SUIT] = paint.clone().multiplyScalar(0.9);
  pal[K.SUIT2] = suit2;
  pal[K.HELMET] = helmet;
  pal[K.HUB] = paint;
  for (const k in FIXED) pal[k] = new THREE.Color(FIXED[k]);
  return pal;
}

// ---------------------------------------------------------------------------------------
// Geometry helpers
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _one = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

function xf(g, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) {
  _e.set(rot[0], rot[1], rot[2]);
  _q.setFromEuler(_e);
  _m.compose(_v.set(pos[0], pos[1], pos[2]), _q, new THREE.Vector3(scale[0], scale[1], scale[2]));
  g.applyMatrix4(_m);
  return g;
}

/** Cylinder from a to b (open ended). */
function tube(a, b, r, seg = 5, r2 = r) {
  const A = new THREE.Vector3(a[0], a[1], a[2]);
  const B = new THREE.Vector3(b[0], b[1], b[2]);
  const d = B.clone().sub(A);
  const len = d.length();
  const g = new THREE.CylinderGeometry(r2, r, len, seg, 1, true);
  _q.setFromUnitVectors(UP, d.normalize());
  _m.compose(A.add(B).multiplyScalar(0.5), _q, _one);
  g.applyMatrix4(_m);
  return g;
}

/** Polyline of tubes through points. */
function bentTube(points, r, seg = 5) {
  const out = [];
  for (let i = 0; i < points.length - 1; i++) out.push(tube(points[i], points[i + 1], r, seg));
  return out;
}

function box(w, h, d, pos, rot) {
  return xf(new THREE.BoxGeometry(w, h, d), pos, rot);
}

function roundedShape(pts, rad) {
  // pts: polygon corners [[x,y],...] counter-clockwise; corners rounded by rad
  const s = new THREE.Shape();
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i + n - 1) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const d1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const d2 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
    const r = Math.min(rad, d1 / 2, d2 / 2);
    const a = [p1[0] + ((p0[0] - p1[0]) / d1) * r, p1[1] + ((p0[1] - p1[1]) / d1) * r];
    const b = [p1[0] + ((p2[0] - p1[0]) / d2) * r, p1[1] + ((p2[1] - p1[1]) / d2) * r];
    if (i === 0) s.moveTo(a[0], a[1]);
    else s.lineTo(a[0], a[1]);
    s.quadraticCurveTo(p1[0], p1[1], b[0], b[1]);
  }
  s.closePath();
  return s;
}

function extrude(shape, depth, bevel = 0.015) {
  return new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    curveSegments: 2,
  });
}

/**
 * Merge parts [{g, k}] into one indexed geometry (position + normal [+ uv]) and a per-vertex
 * colour-key array. Source geometries are disposed.
 */
function mergeParts(parts, withUv = false) {
  let nv = 0;
  let ni = 0;
  for (const p of parts) {
    nv += p.g.attributes.position.count;
    ni += p.g.index ? p.g.index.count : p.g.attributes.position.count;
  }
  const pos = new Float32Array(nv * 3);
  const nor = new Float32Array(nv * 3);
  const uv = withUv ? new Float32Array(nv * 2) : null;
  const keys = new Uint8Array(nv);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    const g = p.g;
    const pa = g.attributes.position;
    if (!g.attributes.normal) g.computeVertexNormals();
    const na = g.attributes.normal;
    for (let i = 0; i < pa.count; i++) {
      pos[(vo + i) * 3] = pa.getX(i);
      pos[(vo + i) * 3 + 1] = pa.getY(i);
      pos[(vo + i) * 3 + 2] = pa.getZ(i);
      nor[(vo + i) * 3] = na.getX(i);
      nor[(vo + i) * 3 + 1] = na.getY(i);
      nor[(vo + i) * 3 + 2] = na.getZ(i);
      keys[vo + i] = p.k ?? 0;
      if (uv) {
        const ua = g.attributes.uv;
        uv[(vo + i) * 2] = ua ? ua.getX(i) : 0;
        uv[(vo + i) * 2 + 1] = ua ? ua.getY(i) : 0;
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
  if (uv) out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return { geometry: out, keys };
}

/** Clone a template with per-vertex colours from the palette. */
function colorize(tpl, pal) {
  const g = tpl.geometry.clone();
  const n = tpl.keys.length;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const c = pal[tpl.keys[i]] || pal[K.PAINT];
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// ---------------------------------------------------------------------------------------
// Layout constants (kart-local metres)
const STEER_C = [0.13, 0.44, 0]; // steering wheel centre
const STEER_TILT = -0.65; // rig rotation.z: local +x = along the column, forward-down
const STEER_R = 0.155;
const HIP = [-0.25, 0.15, 0];
const NECK = [-0.29, 0.7, 0];
const ELBOW_L = [-0.06, 0.4, -0.24];
const ELBOW_R = [-0.06, 0.4, 0.24];

function buildBodyTemplate() {
  const P = [];
  const add = (g, k) => {
    if (Array.isArray(g)) for (const x of g) P.push({ g: x, k });
    else P.push({ g, k });
  };
  const fr = 0.017; // frame tube radius (5-sided tubes below)
  // --- chassis frame (two main rails, nose rails, cross members, nerf bars) ---
  for (const s of [-1, 1]) {
    add(bentTube([[-0.66, 0.07, 0.24 * s], [0.5, 0.06, 0.24 * s], [0.72, 0.07, 0.15 * s], [0.82, 0.09, 0.1 * s]], fr), K.FRAME);
    // side (nerf) bars carrying the pods
    add(tube([-0.22, 0.06, 0.24 * s], [-0.22, 0.07, 0.47 * s], fr * 0.9), K.FRAME);
    add(tube([0.28, 0.06, 0.24 * s], [0.28, 0.07, 0.47 * s], fr * 0.9), K.FRAME);
    // front spindle arms + kingpin
    add(tube([0.55, 0.065, 0.2 * s], [0.55, 0.1, 0.43 * s], 0.014), K.FRAME);
    add(tube([0.55, 0.06, 0.43 * s], [0.55, 0.16, 0.43 * s], 0.018), K.METAL);
    // tie rods
    add(tube([0.62, 0.09, 0.02 * s], [0.61, 0.11, 0.41 * s], 0.008, 4), K.METAL);
    // seat struts
    add(tube([-0.45, 0.07, 0.22 * s], [-0.47, 0.36, 0.17 * s], 0.01, 4), K.METAL);
    // rear bumper struts
    add(tube([-0.66, 0.07, 0.24 * s], [-0.86, 0.12, 0.3 * s], fr), K.FRAME);
  }
  add(tube([-0.6, 0.07, -0.24], [-0.6, 0.07, 0.24], fr), K.FRAME);
  add(tube([0.5, 0.06, -0.24], [0.5, 0.06, 0.24], fr), K.FRAME);
  add(tube([0.05, 0.06, -0.24], [0.05, 0.06, 0.24], fr), K.FRAME);
  // rear axle + bearing hangers + brake disc + sprocket
  add(tube([-0.5, 0.14, -0.62], [-0.5, 0.14, 0.62], 0.024, 8), K.METAL);
  add(xf(new THREE.CylinderGeometry(0.095, 0.095, 0.012, 10), [-0.5, 0.14, -0.2], [Math.PI / 2, 0, 0]), K.CHROME);
  add(xf(new THREE.CylinderGeometry(0.075, 0.075, 0.01, 8), [-0.5, 0.14, 0.4], [Math.PI / 2, 0, 0]), K.FRAME);
  add(box(0.05, 0.1, 0.05, [-0.5, 0.11, -0.24]), K.ENGINE);
  add(box(0.05, 0.1, 0.05, [-0.5, 0.11, 0.24]), K.ENGINE);
  // floor tray
  add(box(0.75, 0.012, 0.42, [0.15, 0.05, 0]), K.PLASTIC);
  // --- steering column ---
  add(tube([0.62, 0.09, 0], [STEER_C[0] + 0.03, STEER_C[1] - 0.025, 0], 0.012), K.METAL);
  // --- side pods (livery paint) ---
  const pod = roundedShape([[-0.33, 0.045], [0.37, 0.045], [0.37, 0.13], [0.15, 0.175], [-0.24, 0.245], [-0.33, 0.235]], 0.04);
  for (const s of [-1, 1]) {
    const g = extrude(pod, 0.2, 0.016);
    g.translate(0, 0, s > 0 ? 0.47 : -0.67);
    add(g, K.PAINT);
  }
  // --- nose fairing (wide lower nose + central spine) ---
  const nose = roundedShape([[0.66, -0.5], [0.95, -0.44], [0.99, 0], [0.95, 0.44], [0.66, 0.5], [0.7, 0]], 0.06);
  const ng = extrude(nose, 0.09, 0.02);
  ng.rotateX(-Math.PI / 2);
  ng.translate(0, 0.055, 0);
  add(ng, K.PAINT);
  const spine = roundedShape([[0.56, -0.15], [0.9, -0.12], [0.93, 0.12], [0.56, 0.15]], 0.05);
  const sg = extrude(spine, 0.08, 0);
  sg.rotateX(-Math.PI / 2);
  sg.translate(0, 0.16, 0);
  add(sg, K.PAINT_DK);
  // --- front panel (number board in front of the shins) ---
  add(box(0.03, 0.22, 0.36, [0.44, 0.29, 0], [0, 0, 0.3]), K.PAINT);
  add(tube([0.5, 0.18, -0.12], [0.62, 0.08, -0.14], 0.009, 4), K.METAL);
  add(tube([0.5, 0.18, 0.12], [0.62, 0.08, 0.14], 0.009, 4), K.METAL);
  // --- rear plastic bumper ---
  const rb = roundedShape([[-0.96, -0.66], [-0.82, -0.66], [-0.8, 0.66], [-0.96, 0.66]], 0.05);
  const rbg = extrude(rb, 0.13, 0);
  rbg.rotateX(-Math.PI / 2);
  rbg.translate(0, 0.07, 0);
  add(rbg, K.PLASTIC);
  add(box(0.02, 0.07, 1.1, [-0.97, 0.15, 0]), K.PAINT_DK);
  // --- seat (bucket) ---
  add(box(0.36, 0.04, 0.34, [-0.25, 0.1, 0], [0, 0, 0.12]), K.SEAT);
  add(box(0.04, 0.4, 0.36, [-0.44, 0.3, 0], [0, 0, 0.3]), K.SEAT);
  for (const s of [-1, 1]) add(box(0.3, 0.2, 0.025, [-0.33, 0.22, 0.19 * s], [0, 0, 0.25]), K.SEAT);
  // --- engine (right of the seat) ---
  add(box(0.22, 0.17, 0.17, [-0.28, 0.19, 0.38]), K.ENGINE);
  add(xf(new THREE.CylinderGeometry(0.06, 0.07, 0.12, 8), [-0.28, 0.33, 0.38]), K.ENGINE);
  for (let i = 0; i < 3; i++) add(box(0.16, 0.012, 0.16, [-0.28, 0.3 + i * 0.03, 0.38]), K.METAL);
  add(xf(new THREE.CylinderGeometry(0.03, 0.03, 0.04, 8), [-0.28, 0.42, 0.38]), K.PLASTIC); // spark plug cap
  add(xf(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 7), [-0.15, 0.22, 0.3], [0, 0, Math.PI / 2]), K.PLASTIC); // airbox
  add(box(0.32, 0.07, 0.02, [-0.42, 0.14, 0.44], [0, 0, -0.1]), K.PLASTIC); // chain guard
  // exhaust: header loops out of the cylinder and back to the silencer
  add(bentTube([[-0.2, 0.3, 0.42], [-0.12, 0.3, 0.5], [-0.25, 0.32, 0.5], [-0.52, 0.34, 0.36]], 0.024, 6), K.EXHAUST);
  add(xf(new THREE.CylinderGeometry(0.052, 0.052, 0.3, 8), [-0.7, 0.34, 0.3], [0, 0, Math.PI / 2]), K.CHROME);
  add(xf(new THREE.CylinderGeometry(0.03, 0.045, 0.06, 6, 1, true), [-0.88, 0.34, 0.3], [0, 0, Math.PI / 2]), K.EXHAUST);
  // fuel tank (between the legs, under the steering column)
  add(xf(new THREE.CylinderGeometry(0.07, 0.08, 0.16, 7), [0.36, 0.12, 0], [0, 0, 0]), K.WHITE);
  // --- legs + boots (static, on the body) ---
  for (const s of [-1, 1]) {
    add(tube([-0.2, 0.17, 0.1 * s], [0.18, 0.3, 0.13 * s], 0.062, 7), K.SUIT);
    add(tube([0.18, 0.3, 0.13 * s], [0.52, 0.16, 0.1 * s], 0.048, 7), K.SUIT);
    add(xf(new THREE.SphereGeometry(0.06, 6, 4), [0.18, 0.3, 0.13 * s]), K.SUIT);
    add(box(0.12, 0.09, 0.075, [0.56, 0.14, 0.1 * s], [0, 0, 0.5]), K.BOOT);
  }
  return mergeParts(P);
}

function buildDriverTemplate() {
  // local to the driver pivot (at HIP)
  const P = [];
  const add = (g, k) => P.push({ g, k });
  const L = (p) => [p[0] - HIP[0], p[1] - HIP[1], p[2] - HIP[2]];
  // torso: capsule, wider at the shoulders, leaning back
  const torso = new THREE.CapsuleGeometry(0.13, 0.26, 2, 9);
  xf(torso, L([-0.28, 0.42, 0]), [0, 0, 0.25], [0.85, 1, 1.28]);
  add(torso, K.SUIT);
  // suit side stripes (coin colour bands on the flanks)
  for (const s of [-1, 1]) add(xf(new THREE.BoxGeometry(0.06, 0.3, 0.02), L([-0.27, 0.42, 0.162 * s]), [0, 0, 0.25]), K.SUIT2);
  // collar + neck
  add(xf(new THREE.CylinderGeometry(0.075, 0.09, 0.05, 10), L([-0.31, 0.62, 0]), [0, 0, 0.2]), K.SUIT2);
  add(tube(L([-0.31, 0.6, 0]), L([NECK[0], NECK[1] + 0.03, 0]), 0.045, 8), K.PLASTIC); // balaclava
  // upper arms + shoulders
  for (const [s, el] of [[-1, ELBOW_L], [1, ELBOW_R]]) {
    const sh = [-0.32, 0.575, 0.19 * s];
    add(xf(new THREE.SphereGeometry(0.058, 8, 6), L(sh)), K.SUIT);
    add(tube(L(sh), L(el), 0.046, 7), K.SUIT);
    add(xf(new THREE.SphereGeometry(0.044, 7, 5), L(el)), K.SUIT2);
  }
  return mergeParts(P);
}

function buildHelmetTemplate() {
  // local to the head pivot (at NECK); helmet centre 0.13 m above it
  const P = [];
  const add = (g, k) => P.push({ g, k });
  const c = [0.015, 0.13, 0];
  const S = [1.1, 1, 0.96];
  const r = 0.135;
  add(xf(new THREE.SphereGeometry(r, 14, 10), c, [0, 0, 0], S), K.HELMET);
  // centre stripe (paint) over the top from the visor to the back, flanked by coin pinstripes
  const stripe = (phi0, len, th0, thl, rr, k) =>
    add(xf(new THREE.SphereGeometry(rr, len > 0.1 ? 3 : 1, 7, phi0, len, th0, thl), c, [0, 0, 0], S), k);
  stripe(-0.26, 0.52, 0, 2.3, r * 1.012, K.PAINT); // back half
  stripe(Math.PI - 0.26, 0.52, 0, 1.12, r * 1.012, K.PAINT); // front, stops above visor
  for (const o of [-0.36, 0.3]) {
    stripe(o, 0.06, 0.05, 2.2, r * 1.016, K.COIN);
    stripe(Math.PI + o, 0.06, 0.05, 1.05, r * 1.016, K.COIN);
  }
  // visor (front, dark smoked) + chin vent
  add(xf(new THREE.SphereGeometry(r * 1.02, 12, 4, Math.PI - 0.95, 1.9, 1.2, 0.55), c, [0, 0, 0], S), K.VISOR);
  add(box(0.03, 0.03, 0.08, [c[0] + 0.14, c[1] - 0.075, 0], [0, 0, -0.5]), K.PLASTIC);
  return mergeParts(P);
}

function buildSteeringTemplate(rigInv) {
  // rig-local: axis = +x (forward-down along the column), wheel in the local y-z plane
  const P = [];
  const add = (g, k) => P.push({ g, k });
  const rim = new THREE.TorusGeometry(STEER_R, 0.016, 5, 20);
  rim.rotateY(Math.PI / 2);
  add(rim, K.PLASTIC);
  add(xf(new THREE.CylinderGeometry(0.04, 0.045, 0.04, 10), [0.01, 0, 0], [0, 0, Math.PI / 2]), K.HUB);
  for (const a of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
    add(xf(new THREE.BoxGeometry(0.012, STEER_R, 0.025), [0.005, (Math.cos(a) * STEER_R) / 2, (Math.sin(a) * STEER_R) / 2], [a, 0, 0]), K.FRAME);
  }
  // gloves at quarter-to-three + forearms to the (static) elbows
  for (const [s, el] of [[-1, ELBOW_L], [1, ELBOW_R]]) {
    const hand = [0, 0.02, STEER_R * s];
    add(xf(new THREE.SphereGeometry(0.038, 7, 5), hand, [0, 0, 0], [1, 1.2, 1]), K.GLOVE);
    const e = new THREE.Vector3(el[0], el[1], el[2]).applyMatrix4(rigInv);
    add(tube(hand, [e.x, e.y, e.z], 0.04, 7, 0.034), K.SUIT);
  }
  return mergeParts(P);
}

function buildWheelGeometry() {
  // unit wheel: radius 1, width 1, axle along z; scaled per wheel (r, r, w)
  const prof = [
    [0.6, -0.44], [0.86, -0.5], [1.0, -0.36], [1.0, 0.36], [0.86, 0.5], [0.6, 0.44],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const tyre = new THREE.LatheGeometry(prof, 14);
  tyre.rotateX(Math.PI / 2);
  const P = [{ g: tyre, k: K.RUBBER }];
  const rim = new THREE.CylinderGeometry(0.62, 0.62, 0.84, 14, 1, true);
  rim.rotateX(Math.PI / 2);
  P.push({ g: rim, k: K.METAL });
  for (const s of [-1, 1]) {
    // rim face disc + hub + 5 spokes (spokes make the spin readable)
    const face = new THREE.CircleGeometry(0.62, 14);
    if (s < 0) face.rotateY(Math.PI);
    face.translate(0, 0, 0.3 * s);
    P.push({ g: face, k: K.METAL });
    P.push({ g: xf(new THREE.CylinderGeometry(0.18, 0.22, 0.16, 6, 1, true), [0, 0, 0.34 * s], [Math.PI / 2, 0, 0]), k: K.FRAME });
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      P.push({ g: xf(new THREE.BoxGeometry(0.42, 0.13, 0.08), [Math.cos(a) * 0.38, Math.sin(a) * 0.38, 0.33 * s], [0, 0, a]), k: K.FRAME });
    }
  }
  return mergeParts(P);
}

// ---------------------------------------------------------------------------------------
// Sticker atlas (per livery): 512 x 256 canvas
//   logo (0,0,256,256) | number plate (256,0,128,128) | shadow blob (384,0,128,128)
//   ticker strip (256,128,256,64) | "BURN & EARN" strip (256,192,256,64)
const ATLAS_W = 512;
const ATLAS_H = 256;
const R_LOGO = [0, 0, 256, 256];
const R_NUM = [256, 0, 128, 128];
const R_SHADOW = [384, 0, 128, 128];
const R_TICKER = [256, 128, 256, 64];
const R_BRAND = [256, 192, 256, 64];

function makeCanvas(w, h) {
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  return null; // headless (node tests): stickers are skipped
}

function rrect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Paint an original parody coin logo (round sticker) centred at (cx, cy), radius r.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} coinId  liveries.js coin id
 */
export function drawCoinLogo(ctx, coinId, cx, cy, r) {
  const coin = coinById(coinId);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(r / 100, r / 100); // draw in a 200x200 box centred on 0,0
  // coin body: accent rim, coloured face, darker inner ring, light sheen
  ctx.fillStyle = coin.accent;
  ctx.beginPath();
  ctx.arc(0, 0, 100, 0, Math.PI * 2);
  ctx.fill();
  const grad = ctx.createRadialGradient(-30, -35, 10, 0, 0, 92);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.18, coin.color);
  grad.addColorStop(1, shade(coin.color, -0.35));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 90, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = shade(coin.color, -0.5);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 80, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  GLYPHS[coin.glyph]?.(ctx, coin);
  // ticker along the bottom
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = coin.accent;
  ctx.lineWidth = 6;
  ctx.font = 'bold 30px Arial, Helvetica, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeText(coin.ticker, 0, 62);
  ctx.fillText(coin.ticker, 0, 62);
  ctx.restore();
}

function shade(hex, amt) {
  const c = new THREE.Color(hex);
  if (amt < 0) c.multiplyScalar(1 + amt);
  else c.lerp(new THREE.Color(1, 1, 1), amt);
  return '#' + c.getHexString();
}

function eye(ctx, x, y, r, look = 0.3) {
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#111';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#111';
  ctx.beginPath();
  ctx.arc(x + r * look, y, r * 0.45, 0, Math.PI * 2);
  ctx.fill();
}

function frogFace(ctx, coin, y0 = 0) {
  ctx.fillStyle = shade(coin.color, 0.25);
  ctx.strokeStyle = coin.accent;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.ellipse(0, y0 + 8, 52, 34, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  eye(ctx, -24, y0 - 22, 16);
  eye(ctx, 24, y0 - 22, 16);
  ctx.strokeStyle = '#7a1f1f';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(-34, y0 + 14);
  ctx.quadraticCurveTo(0, y0 + 34, 34, y0 + 12);
  ctx.stroke();
}

const GLYPHS = {
  frog(ctx, coin) {
    frogFace(ctx, coin, -10);
  },
  'frog-crown'(ctx, coin) {
    frogFace(ctx, coin, 0);
    ctx.fillStyle = '#ffd23f';
    ctx.strokeStyle = '#7a5a10';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-30, -40);
    ctx.lineTo(-34, -70);
    ctx.lineTo(-16, -54);
    ctx.lineTo(0, -76);
    ctx.lineTo(16, -54);
    ctx.lineTo(34, -70);
    ctx.lineTo(30, -40);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  },
  dog(ctx, coin) {
    ctx.fillStyle = shade(coin.color, -0.35);
    ctx.beginPath();
    ctx.moveTo(-44, -30);
    ctx.lineTo(-30, -70);
    ctx.lineTo(-10, -40);
    ctx.moveTo(44, -30);
    ctx.lineTo(30, -70);
    ctx.lineTo(10, -40);
    ctx.fill();
    ctx.fillStyle = '#f6e2b8';
    ctx.beginPath();
    ctx.ellipse(0, -6, 46, 42, 0, 0, Math.PI * 2);
    ctx.fill();
    eye(ctx, -18, -18, 10, 0.2);
    eye(ctx, 18, -18, 10, 0.2);
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.ellipse(0, 6, 12, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#e0506a';
    ctx.beginPath();
    ctx.ellipse(6, 26, 8, 11, 0.2, 0, Math.PI * 2);
    ctx.fill();
  },
  'cat-moon'(ctx, coin) {
    ctx.fillStyle = coin.accent === '#f5e663' ? '#f5e663' : '#ffe680';
    ctx.beginPath();
    ctx.arc(0, -4, 50, 0, Math.PI * 2);
    ctx.arc(20, -16, 42, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
    // cat ears + eyes on the crescent
    ctx.beginPath();
    ctx.moveTo(-44, -28);
    ctx.lineTo(-40, -62);
    ctx.lineTo(-22, -44);
    ctx.fill();
    eye(ctx, -32, -4, 8, -0.2);
    ctx.fillStyle = '#ffffff';
    for (const [x, y] of [[34, -40], [46, 6], [20, 26]]) {
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  },
  flame(ctx) {
    const layer = (s, col) => {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(0, -70 * s);
      ctx.bezierCurveTo(30 * s, -30 * s, 48 * s, 0, 40 * s, 22 * s);
      ctx.bezierCurveTo(30 * s, 46 * s, -30 * s, 46 * s, -40 * s, 22 * s);
      ctx.bezierCurveTo(-48 * s, 0, -8 * s, -20 * s, 0, -70 * s);
      ctx.fill();
    };
    ctx.save();
    ctx.translate(0, -4);
    layer(1, '#c0260c');
    layer(0.72, '#ff8a1a');
    ctx.translate(0, 8);
    layer(0.45, '#ffe46b');
    ctx.restore();
  },
  'diamond-hands'(ctx) {
    ctx.fillStyle = '#bff3ff';
    ctx.strokeStyle = '#0b3a5c';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-36, -40);
    ctx.lineTo(36, -40);
    ctx.lineTo(54, -18);
    ctx.lineTo(0, 40);
    ctx.lineTo(-54, -18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-54, -18);
    ctx.lineTo(54, -18);
    ctx.moveTo(-14, -40);
    ctx.lineTo(-22, -18);
    ctx.lineTo(0, 40);
    ctx.lineTo(22, -18);
    ctx.lineTo(14, -40);
    ctx.stroke();
    // two gripping hands
    ctx.fillStyle = '#f2c79a';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(58 * s, 0, 16, 22, 0.4 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  },
  moon(ctx, coin) {
    ctx.fillStyle = '#f7f2d8';
    ctx.beginPath();
    ctx.arc(0, -8, 52, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d9d0a8';
    for (const [x, y, r] of [[-20, -26, 10], [18, -2, 14], [-8, 20, 7], [26, -32, 6]]) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = coin.accent;
    ctx.font = 'bold 34px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('gm', 0, -6);
  },
  rocket(ctx) {
    ctx.save();
    ctx.rotate(0.6);
    ctx.fillStyle = '#ffb02e';
    ctx.beginPath();
    ctx.moveTo(-12, 34);
    ctx.lineTo(0, 70);
    ctx.lineTo(12, 34);
    ctx.fill();
    ctx.fillStyle = '#f4f4f4';
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(0, -66);
    ctx.bezierCurveTo(26, -40, 22, 10, 16, 34);
    ctx.lineTo(-16, 34);
    ctx.bezierCurveTo(-22, 10, -26, -40, 0, -66);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e8304a';
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(16 * s, 6);
      ctx.lineTo(34 * s, 38);
      ctx.lineTo(14 * s, 34);
      ctx.fill();
      ctx.stroke();
    }
    ctx.fillStyle = '#2fb8e0';
    ctx.beginPath();
    ctx.arc(0, -20, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  },
};

function paintAtlas(livery) {
  const cv = makeCanvas(ATLAS_W, ATLAS_H);
  if (!cv) return null;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const coin = coinById(livery.coin);
  ctx.clearRect(0, 0, ATLAS_W, ATLAS_H);
  // logo sticker with a white die-cut border
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(128, 128, 126, 0, Math.PI * 2);
  ctx.fill();
  drawCoinLogo(ctx, livery.coin, 128, 128, 118);
  // number plate: rounded white board, livery-colour border, black number
  const [nx, ny, nw, nh] = R_NUM;
  ctx.fillStyle = livery.color;
  rrect(ctx, nx + 3, ny + 3, nw - 6, nh - 6, 18);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  rrect(ctx, nx + 12, ny + 12, nw - 24, nh - 24, 12);
  ctx.fill();
  ctx.fillStyle = '#111111';
  const num = String(livery.number ?? 0);
  ctx.font = `bold ${num.length > 2 ? 52 : 72}px Arial, Helvetica, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(num, nx + nw / 2, ny + nh / 2 + 4);
  // blob shadow
  const [sx, sy, sw, sh] = R_SHADOW;
  const g = ctx.createRadialGradient(sx + sw / 2, sy + sh / 2, 4, sx + sw / 2, sy + sh / 2, sw / 2 - 2);
  g.addColorStop(0, 'rgba(0,0,0,0.62)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.38)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(sx, sy, sw, sh);
  // ticker strip: dark board, coin-colour text, small coin dot
  const [tx, ty, tw, th] = R_TICKER;
  ctx.fillStyle = '#121318';
  rrect(ctx, tx + 2, ty + 4, tw - 4, th - 8, 12);
  ctx.fill();
  ctx.fillStyle = coin.color;
  ctx.fillRect(tx + 2, ty + th - 14, tw - 4, 6);
  ctx.font = 'bold 38px Arial, Helvetica, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(coin.ticker, tx + tw / 2 + 18, ty + th / 2 - 2);
  drawCoinLogo(ctx, livery.coin, tx + 34, ty + th / 2 - 2, 22);
  // brand strip
  const [bx, by, bw, bh] = R_BRAND;
  ctx.fillStyle = 'rgba(255,255,255,0.0)';
  ctx.fillRect(bx, by, bw, bh);
  ctx.font = 'italic bold 34px Arial, Helvetica, sans-serif';
  ctx.lineWidth = 6;
  ctx.strokeStyle = '#111';
  ctx.strokeText('BURN & EARN', bx + bw / 2, by + bh / 2);
  ctx.fillStyle = '#ffd23f';
  ctx.fillText('BURN & EARN', bx + bw / 2, by + bh / 2);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Plane of size w x h mapped to atlas rect, transformed by (pos, rot). Faces +z before rot. */
function decal(rect, w, h, pos, rotFn) {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv;
  const [x, y, rw, rh] = rect;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, (x + u * rw) / ATLAS_W, 1 - (y + rh) / ATLAS_H + (v * rh) / ATLAS_H);
  }
  rotFn?.(g);
  g.translate(pos[0], pos[1], pos[2]);
  return g;
}

function buildDecalGeometry() {
  const P = [];
  const add = (g) => P.push({ g, k: 0 });
  const faceLeft = (g) => g.rotateY(Math.PI);
  const faceUp = (g) => g.rotateX(-Math.PI / 2).rotateY(-Math.PI / 2);
  const faceBack = (g) => g.rotateY(-Math.PI / 2);
  const faceFront = (g) => g.rotateY(Math.PI / 2);
  const zr = 0.47 + 0.2 + 0.016 + 0.003; // outer pod face
  // side pods: coin logo + ticker strip, both sides
  add(decal(R_LOGO, 0.17, 0.17, [-0.12, 0.15, zr], null));
  add(decal(R_TICKER, 0.24, 0.06, [0.17, 0.1, zr], null));
  add(decal(R_LOGO, 0.17, 0.17, [-0.12, 0.15, -zr], faceLeft));
  add(decal(R_TICKER, 0.24, 0.06, [0.17, 0.1, -zr], faceLeft));
  // nose: ticker on the spine (readable from the chase cam), numbers on the nose wings
  add(decal(R_TICKER, 0.28, 0.07, [0.75, 0.16 + 0.06 + 0.02 + 0.003, 0], faceUp));
  add(decal(R_NUM, 0.13, 0.13, [0.83, 0.055 + 0.09 + 0.02 + 0.003, -0.31], faceUp));
  add(decal(R_NUM, 0.13, 0.13, [0.83, 0.055 + 0.09 + 0.02 + 0.003, 0.31], faceUp));
  // front number board (tilted 0.3 rad back)
  const fn = decal(R_NUM, 0.19, 0.19, [0, 0, 0], faceFront);
  fn.rotateZ(0.3);
  fn.translate(0.44 + Math.cos(0.3) * 0.018, 0.29 + Math.sin(0.3) * 0.018, 0);
  add(fn);
  // rear: number plate on the seat back + brand strip and logo on the bumper
  const sn = decal(R_NUM, 0.17, 0.17, [0, 0, 0], faceBack);
  sn.rotateZ(0.3);
  sn.translate(-0.44 - Math.cos(0.3) * 0.024, 0.31 - Math.sin(0.3) * 0.024, 0);
  add(sn);
  add(decal(R_BRAND, 0.44, 0.11, [-0.975 - 0.012, 0.15, -0.18], faceBack));
  add(decal(R_LOGO, 0.11, 0.11, [-0.975 - 0.012, 0.15, 0.3], faceBack));
  return mergeParts(P, true).geometry;
}

// ---------------------------------------------------------------------------------------
// Shared resources (built lazily once; never disposed, they are tiny)
let shared = null;
function getShared() {
  if (shared) return shared;
  const rigOuter = new THREE.Object3D();
  rigOuter.position.set(STEER_C[0], STEER_C[1], STEER_C[2]);
  rigOuter.rotation.z = STEER_TILT;
  rigOuter.updateMatrixWorld(true);
  const rigInv = rigOuter.matrixWorld.clone().invert();
  const wheelTpl = buildWheelGeometry();
  const wheelGeo = colorize(wheelTpl, paletteFor(DEFAULT_PLAYER_LIVERY));
  const shadowGeo = decal(R_SHADOW, 2.3, 1.55, [0, 0.015, 0], (g) => g.rotateX(-Math.PI / 2));
  shared = {
    body: buildBodyTemplate(),
    driver: buildDriverTemplate(),
    helmet: buildHelmetTemplate(),
    steering: buildSteeringTemplate(rigInv),
    wheelGeo,
    decalGeo: buildDecalGeometry(),
    shadowGeo,
    paintMat: new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, specular: 0x2a2a2a }),
    matteMat: new THREE.MeshLambertMaterial({ vertexColors: true }),
  };
  return shared;
}

/**
 * @param {{color:string, coin:string, number:number}} livery
 * @param {{shadow?: boolean, quality?: 'low'|'medium'|'high'}} [opts]
 * @returns {THREE.Group}
 */
export function makeKart(livery = DEFAULT_PLAYER_LIVERY, opts = {}) {
  livery = { ...DEFAULT_PLAYER_LIVERY, ...livery };
  const S = getShared();
  const pal = paletteFor(livery);
  const owned = [];
  const own = (x) => (owned.push(x), x);
  const paintMat = opts.quality === 'low' ? S.matteMat : S.paintMat;

  const g = new THREE.Group();
  g.name = 'kart';

  // sprung body (roll/pitch) holds chassis, stickers, driver, steering wheel
  const body = new THREE.Group();
  body.name = 'body';
  body.position.y = 0.12; // roll/pitch axis roughly at the axle/CG height
  g.add(body);
  const bodyInner = new THREE.Group();
  bodyInner.position.y = -0.12;
  body.add(bodyInner);

  const chassis = new THREE.Mesh(own(colorize(S.body, pal)), paintMat);
  chassis.name = 'chassis';
  bodyInner.add(chassis);

  const atlas = paintAtlas(livery);
  let decalMat = null;
  let shadowMat = null;
  if (atlas) {
    own(atlas);
    decalMat = own(
      new THREE.MeshLambertMaterial({ map: atlas, transparent: true, alphaTest: 0.05, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    );
    const decals = new THREE.Mesh(S.decalGeo, decalMat);
    decals.name = 'stickers';
    bodyInner.add(decals);
    if (opts.shadow !== false) {
      shadowMat = own(new THREE.MeshBasicMaterial({ map: atlas, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
      const sh = new THREE.Mesh(S.shadowGeo, shadowMat);
      sh.name = 'shadow';
      sh.renderOrder = -1;
      g.add(sh);
    }
  }

  // driver (pivot at the hips) + helmet (pivot at the neck)
  const driver = new THREE.Group();
  driver.name = 'driver';
  driver.position.set(HIP[0], HIP[1], HIP[2]);
  bodyInner.add(driver);
  const driverMesh = new THREE.Mesh(own(colorize(S.driver, pal)), S.matteMat);
  driverMesh.name = 'driverBody';
  driver.add(driverMesh);
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(NECK[0] - HIP[0], NECK[1] - HIP[1], NECK[2] - HIP[2]);
  driver.add(head);
  const helmet = new THREE.Mesh(own(colorize(S.helmet, pal)), paintMat);
  helmet.name = 'helmet';
  head.add(helmet);

  // steering wheel rig: outer = column tilt, inner = steering-wheel angle (rotation.x)
  const rig = new THREE.Group();
  rig.position.set(STEER_C[0], STEER_C[1], STEER_C[2]);
  rig.rotation.z = STEER_TILT;
  bodyInner.add(rig);
  const steeringWheel = new THREE.Group();
  steeringWheel.name = 'steeringWheel';
  rig.add(steeringWheel);
  steeringWheel.add(new THREE.Mesh(own(colorize(S.steering, pal)), S.matteMat));

  // wheels: 4 pivots (spin rotation.z, steer rotation.y) drawn by one InstancedMesh
  const wheelDefs = [
    ['wheel_FL', 0.55, FRONT_R, -0.5, 0.13],
    ['wheel_FR', 0.55, FRONT_R, 0.5, 0.13],
    ['wheel_RL', -0.5, REAR_R, -0.57, 0.19],
    ['wheel_RR', -0.5, REAR_R, 0.57, 0.19],
  ];
  const wheels = wheelDefs.map(([name, x, r, z, w]) => {
    const p = new THREE.Object3D();
    p.name = name;
    p.position.set(x, r, z);
    p.scale.set(r, r, w);
    p.userData.radius = r;
    g.add(p);
    return p;
  });
  const wheelMesh = new THREE.InstancedMesh(S.wheelGeo, S.matteMat, 4);
  wheelMesh.name = 'wheels';
  wheelMesh.frustumCulled = false;
  const syncWheels = () => {
    for (let i = 0; i < 4; i++) {
      wheels[i].updateMatrix();
      wheelMesh.setMatrixAt(i, wheels[i].matrix);
    }
    wheelMesh.instanceMatrix.needsUpdate = true;
  };
  syncWheels();
  // keep instance matrices in sync with the pivots whatever animates them (runs inside
  // scene.updateMatrixWorld, i.e. before the render list is built)
  const baseUpdate = wheelMesh.updateMatrixWorld.bind(wheelMesh);
  wheelMesh.updateMatrixWorld = (force) => {
    syncWheels();
    baseUpdate(force);
  };
  g.add(wheelMesh);

  const anim = { spinF: 0, spinR: 0, lat: 0, lon: 0, prevSpeed: null, steer: 0, t: 0 };
  g.userData.livery = livery;
  g.userData.wheels = wheels;
  g.userData.frontWheels = [wheels[0], wheels[1]];
  g.userData.rearWheels = [wheels[2], wheels[3]];
  g.userData.driver = driver;
  g.userData.head = head;
  g.userData.body = body;
  g.userData.steeringWheel = steeringWheel;
  g.userData.anim = anim;
  g.userData.update = (kart, dt) => updateKart(g, kart, dt);
  g.userData.dispose = () => {
    for (const x of owned) x.dispose();
    wheelMesh.dispose();
    owned.length = 0;
  };
  return g;
}

/**
 * Animate a kart model from a (snapshot) kart: wheel spin from speed, steering angle,
 * chassis roll/pitch from lateral/longitudinal acceleration, driver lean + head look.
 * Render-side only (uses Math.* freely). dt in seconds (render frame time).
 */
export function updateKart(group, kart, dt = 1 / 60) {
  const ud = group.userData;
  const a = ud.anim;
  if (!a || !kart) return;
  dt = Math.min(Math.max(dt, 0), 0.1);
  const speed = kart.speed ?? Math.hypot(kart.vx || 0, kart.vz || 0);
  const steer = Math.max(-1, Math.min(1, kart.steer || 0));
  // wheel spin (rolling without slip; rears overspin a bit when sliding/boosting)
  const slip = Math.abs(kart.slip || 0);
  const rearExtra = 1 + Math.min(0.6, slip * 1.5) + (kart.boostTicks > 0 ? 0.25 : 0);
  a.spinF = (a.spinF + (speed / FRONT_R) * dt) % (Math.PI * 2);
  a.spinR = (a.spinR + ((speed * rearExtra) / REAR_R) * dt) % (Math.PI * 2);
  ud.wheels[0].rotation.z = ud.wheels[1].rotation.z = -a.spinF;
  ud.wheels[2].rotation.z = ud.wheels[3].rotation.z = -a.spinR;
  // steering: smooth the visual a little (sim steer is already rate-limited)
  const ks = 1 - Math.exp(-dt * 18);
  a.steer += (steer - a.steer) * ks;
  const wheelAngle = -a.steer * MAX_STEER_ANGLE;
  ud.frontWheels[0].rotation.y = ud.frontWheels[1].rotation.y = wheelAngle;
  ud.steeringWheel.rotation.x = a.steer * MAX_STEER_ANGLE * STEERING_WHEEL_RATIO;
  // accelerations: lateral = v * yawRate (positive = to the right), longitudinal = dv/dt
  const latAcc = speed * (kart.yawRate || 0);
  let lonAcc = 0;
  if (a.prevSpeed !== null && dt > 0) lonAcc = (speed - a.prevSpeed) / dt;
  a.prevSpeed = speed;
  const kf = 1 - Math.exp(-dt * 6);
  a.lat += (Math.max(-25, Math.min(25, latAcc)) - a.lat) * kf;
  a.lon += (Math.max(-20, Math.min(20, lonAcc)) - a.lon) * kf;
  // chassis: roll away from the turn, nose up under acceleration, dive on braking
  ud.body.rotation.x = Math.max(-0.05, Math.min(0.05, -a.lat * 0.0035));
  ud.body.rotation.z = Math.max(-0.035, Math.min(0.035, a.lon * 0.0025));
  // driver: thrown to the outside by g-force, head tilts into the turn and looks ahead
  ud.driver.rotation.x = Math.max(-0.14, Math.min(0.14, -a.lat * 0.007));
  ud.driver.rotation.z = Math.max(-0.08, Math.min(0.08, -a.lon * 0.004));
  ud.head.rotation.x = Math.max(-0.2, Math.min(0.2, a.lat * 0.011));
  ud.head.rotation.y = -a.steer * 0.35;
  // spinning out: head wobble
  if (kart.spinTicks > 0) {
    a.t += dt;
    ud.head.rotation.z = Math.sin(a.t * 20) * 0.08;
  } else ud.head.rotation.z *= 0.9;
}

/** Triangle count of a kart group (for budgets/tests). Instanced meshes count per instance. */
export function countTriangles(obj) {
  let n = 0;
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const geo = o.geometry;
    const t = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
    n += t * (o.isInstancedMesh ? o.count : 1);
  });
  return n;
}
