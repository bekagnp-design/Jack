// Item visuals + effects. Owned by the RENDER (kart art / fx) builder.
//
// CONTRACT:
//   createFx(scene, opts?) -> {
//     sync(snapshot, alpha, prevSnapshot?, dt?)  // once per rendered frame
//     event(e)                                   // sim events (every tick's events)
//     dispose()
//     setQuality(level), group
//   }
//   opts: { track?: Track (ground heights for items), quality?: 'low'|'medium'|'high',
//           autoEvents?: boolean (default true) }
//
// Reads snapshots only. Interpolates karts/items between the previous and current
// snapshot (the previous one is remembered by tick if prevSnapshot is not passed).
// Events: call event(e) for every tick's events (main.js forwards them). Until event() is
// called once, sync() consumes snapshot.events itself (autoEvents) so effects work even if
// nobody forwards events; after the first event() call it stops, to avoid doubles.
//
// Everything is pooled and drawn with a handful of draw calls:
//   item boxes (2 instanced) | rockets (1 instanced) | flames (1 instanced, rockets + turbo)
//   oil slicks (1 instanced) | bombs (1 instanced) | shields (1 instanced)
//   explosions (2 instanced: fireball + ground shockwave) | skid marks (1 ribbon buffer)
//   particles (2 Points: alpha-blended smoke/dust/confetti + additive fire/sparks)
// Render-side only: Math.random/Math.sin are fine here (never in src/sim).

import * as THREE from 'three';
import { EXHAUST_OFFSET, REAR_WHEEL_OFFSETS } from './kart-model.js';
import { coinById } from '../sim/liveries.js';

const DT = 1 / 60;
const MAX_BOXES = 32;
const MAX_ROCKETS = 12;
const MAX_OIL = 16;
const MAX_BOMBS = 12;
const MAX_KARTS = 8;
const MAX_BLASTS = 6;
const OIL_RADIUS = 1.7;
const BOMB_BLAST_RADIUS = 4;

function lerp(a, b, t) {
  return a + (b - a) * t;
}
function lerpAngle(a, b, t) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
const rnd = Math.random;
const rs = (s) => (rnd() * 2 - 1) * s;

function makeCanvas(w, h) {
  if (typeof document !== 'undefined' && document.createElement) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  return null;
}
function canvasTex(cv) {
  if (!cv) return null;
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// ---------------------------------------------------------------------------------------
// Procedural textures

function boxFaceTexture() {
  const cv = makeCanvas(128, 128);
  if (!cv) return null;
  const c = cv.getContext('2d');
  // faint glassy fill + rainbow neon frame
  const g = c.createLinearGradient(0, 0, 128, 128);
  g.addColorStop(0, 'rgba(255,255,255,0.28)');
  g.addColorStop(1, 'rgba(160,220,255,0.12)');
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  const fr = c.createLinearGradient(0, 0, 128, 0);
  ['#ff4d6d', '#ffb020', '#ffe94d', '#4dff88', '#3ad7ff', '#a66bff'].forEach((col, i, a) => fr.addColorStop(i / (a.length - 1), col));
  c.strokeStyle = fr;
  c.lineWidth = 12;
  c.strokeRect(6, 6, 116, 116);
  c.strokeStyle = 'rgba(255,255,255,0.9)';
  c.lineWidth = 2;
  c.strokeRect(13, 13, 102, 102);
  // shine streak
  c.fillStyle = 'rgba(255,255,255,0.35)';
  c.beginPath();
  c.moveTo(20, 20);
  c.lineTo(54, 20);
  c.lineTo(20, 54);
  c.fill();
  return canvasTex(cv);
}

function coinTexture() {
  // whole canvas gold (cylinder side samples the corner), "?" coin face in the middle
  const cv = makeCanvas(128, 128);
  if (!cv) return null;
  const c = cv.getContext('2d');
  c.fillStyle = '#c8901a';
  c.fillRect(0, 0, 128, 128);
  const g = c.createRadialGradient(46, 40, 6, 64, 64, 62);
  g.addColorStop(0, '#fff6c0');
  g.addColorStop(0.35, '#ffd23f');
  g.addColorStop(1, '#b07a10');
  c.fillStyle = g;
  c.beginPath();
  c.arc(64, 64, 60, 0, Math.PI * 2);
  c.fill();
  c.strokeStyle = '#8a5a08';
  c.lineWidth = 5;
  c.beginPath();
  c.arc(64, 64, 50, 0, Math.PI * 2);
  c.stroke();
  c.font = 'bold 76px Arial, Helvetica, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineWidth = 8;
  c.strokeStyle = '#7a4a00';
  c.strokeText('?', 64, 68);
  c.fillStyle = '#ffffff';
  c.fillText('?', 64, 68);
  return canvasTex(cv);
}

function oilTexture() {
  const cv = makeCanvas(256, 256);
  if (!cv) return null;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, 256, 256);
  // irregular blob = several overlapping dark ellipses
  const blobs = [[128, 128, 92, 80], [80, 110, 52, 44], [176, 150, 56, 48], [140, 70, 44, 36], [100, 182, 46, 34], [196, 96, 30, 26], [54, 160, 24, 20]];
  c.fillStyle = 'rgba(8,8,10,0.92)';
  for (const [x, y, rx, ry] of blobs) {
    c.beginPath();
    c.ellipse(x, y, rx, ry, (x * 0.03) % 3, 0, Math.PI * 2);
    c.fill();
  }
  // oily rainbow sheen
  c.globalCompositeOperation = 'source-atop';
  const sheen = c.createLinearGradient(40, 40, 220, 220);
  ['rgba(120,40,200,0)', 'rgba(60,120,255,0.3)', 'rgba(40,220,160,0.22)', 'rgba(255,220,60,0.25)', 'rgba(255,60,140,0.22)', 'rgba(120,40,200,0)'].forEach((col, i, a) =>
    sheen.addColorStop(i / (a.length - 1), col),
  );
  c.fillStyle = sheen;
  c.globalAlpha = 0.55;
  c.fillRect(0, 0, 256, 256);
  c.globalAlpha = 1;
  c.fillStyle = 'rgba(255,255,255,0.18)';
  c.beginPath();
  c.ellipse(104, 96, 26, 10, -0.6, 0, Math.PI * 2);
  c.fill();
  c.globalCompositeOperation = 'source-over';
  const t = canvasTex(cv);
  return t;
}

function ringTexture() {
  const cv = makeCanvas(128, 128);
  if (!cv) return null;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(64, 64, 20, 64, 64, 63);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.7, 'rgba(255,200,120,0.0)');
  g.addColorStop(0.86, 'rgba(255,230,180,1)');
  g.addColorStop(1, 'rgba(255,120,40,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 128, 128);
  return canvasTex(cv);
}

// ---------------------------------------------------------------------------------------
// Geometry builders (vertex-coloured merged parts)

function mergeColored(parts) {
  // parts: [{g, color}] -> one non-indexed geometry with color attribute
  const geos = parts.map(({ g, color }) => {
    const n = g.index ? g.toNonIndexed() : g;
    if (n !== g) g.dispose();
    n.deleteAttribute('uv');
    const c = new THREE.Color(color);
    const col = new Float32Array(n.attributes.position.count * 3);
    for (let i = 0; i < col.length; i += 3) {
      col[i] = c.r;
      col[i + 1] = c.g;
      col[i + 2] = c.b;
    }
    n.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return n;
  });
  let total = 0;
  for (const g of geos) total += g.attributes.position.count;
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  let o = 0;
  for (const g of geos) {
    pos.set(g.attributes.position.array, o * 3);
    nor.set(g.attributes.normal.array, o * 3);
    col.set(g.attributes.color.array, o * 3);
    o += g.attributes.position.count;
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeBoundingSphere();
  return out;
}

function rocketGeometry() {
  // meme rocket, nose +x, ~1 m long: white body, red nose + fins, googly-eye window
  const P = [];
  const body = new THREE.CylinderGeometry(0.17, 0.15, 0.62, 10);
  body.rotateZ(-Math.PI / 2);
  P.push({ g: body, color: 0xf4f4f2 });
  const nose = new THREE.ConeGeometry(0.17, 0.34, 10);
  nose.rotateZ(-Math.PI / 2);
  nose.translate(0.48, 0, 0);
  P.push({ g: nose, color: 0xe8304a });
  const band = new THREE.CylinderGeometry(0.175, 0.175, 0.06, 10, 1, true);
  band.rotateZ(-Math.PI / 2);
  band.translate(0.18, 0, 0);
  P.push({ g: band, color: 0xffd23f });
  const nozzle = new THREE.CylinderGeometry(0.11, 0.14, 0.1, 8, 1, true);
  nozzle.rotateZ(-Math.PI / 2);
  nozzle.translate(-0.36, 0, 0);
  P.push({ g: nozzle, color: 0x3a3d44 });
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.BoxGeometry(0.22, 0.2, 0.025);
    fin.translate(-0.2, 0.22, 0);
    fin.rotateX((i * Math.PI) / 2 + Math.PI / 4);
    P.push({ g: fin, color: 0xe8304a });
  }
  for (const s of [-1, 1]) {
    // googly eyes
    const eye = new THREE.SphereGeometry(0.07, 8, 6);
    eye.scale(1, 1, 0.5);
    eye.translate(0.12, 0.07, 0.15 * s);
    P.push({ g: eye, color: 0xffffff });
    const pupil = new THREE.SphereGeometry(0.035, 6, 4);
    pupil.scale(1, 1, 0.5);
    pupil.translate(0.15, 0.06, 0.18 * s);
    P.push({ g: pupil, color: 0x111111 });
  }
  return mergeColored(P);
}

function bombGeometry() {
  const P = [];
  P.push({ g: new THREE.SphereGeometry(0.36, 14, 10), color: 0x1c1d22 });
  const band = new THREE.TorusGeometry(0.36, 0.025, 4, 18);
  band.rotateX(Math.PI / 2);
  P.push({ g: band, color: 0xe8304a });
  const cap = new THREE.CylinderGeometry(0.1, 0.12, 0.1, 8);
  cap.translate(0, 0.38, 0);
  P.push({ g: cap, color: 0x8a8e96 });
  const fuse = new THREE.CylinderGeometry(0.02, 0.02, 0.18, 4);
  fuse.rotateZ(0.5);
  fuse.translate(-0.04, 0.5, 0);
  P.push({ g: fuse, color: 0xc8a878 });
  // skull-ish meme face: two white eyes
  for (const s of [-1, 1]) {
    const e = new THREE.SphereGeometry(0.06, 6, 4);
    e.scale(0.5, 1, 1);
    e.translate(0.33, 0.06, 0.11 * s);
    P.push({ g: e, color: 0xffffff });
  }
  return mergeColored(P);
}

function flameGeometry() {
  // cone pointing -x (exhaust direction), length 1, colours from white-hot root to dark tip
  const g = new THREE.ConeGeometry(0.5, 1, 10, 3, true);
  g.rotateZ(Math.PI / 2); // tip to -x
  g.translate(-0.5, 0, 0);
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = Math.min(1, Math.max(0, -pos.getX(i))); // 0 root .. 1 tip
    const c0 = [1, 0.95, 0.8];
    const c1 = [1, 0.55, 0.1];
    const c2 = [0.5, 0.05, 0.0];
    const a = t < 0.5 ? c0.map((v, k) => lerp(v, c1[k], t * 2)) : c1.map((v, k) => lerp(v, c2[k], (t - 0.5) * 2));
    col.set(a, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  return g;
}

// ---------------------------------------------------------------------------------------
// Particles: CPU-simulated pool drawn as one Points object (world-sized soft discs)

const P_VERT = /* glsl */ `
attribute vec4 aColor;
attribute float aSize;
uniform float uScale;
varying vec4 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uScale / max(0.2, -mv.z);
  if (aSize <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const P_FRAG = /* glsl */ `
uniform float uSoft;
varying vec4 vColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  float a = pow(1.0 - d, uSoft);
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`;

function createParticles(max, additive) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(max * 3);
  const col = new Float32Array(max * 4);
  const size = new Float32Array(max);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    vertexShader: P_VERT,
    fragmentShader: P_FRAG,
    uniforms: { uScale: { value: 400 }, uSoft: { value: additive ? 1.6 : 1.2 } },
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = additive ? 3 : 2;
  const v2 = new THREE.Vector2();
  points.onBeforeRender = (renderer, scene, camera) => {
    renderer.getDrawingBufferSize(v2);
    mat.uniforms.uScale.value = v2.y * 0.5 * camera.projectionMatrix.elements[5];
  };
  // simulation state
  const S = {
    max,
    points,
    geo,
    mat,
    cursor: 0,
    alive: 0,
    x: new Float32Array(max), y: new Float32Array(max), z: new Float32Array(max),
    vx: new Float32Array(max), vy: new Float32Array(max), vz: new Float32Array(max),
    life: new Float32Array(max), ttl: new Float32Array(max),
    s0: new Float32Array(max), s1: new Float32Array(max),
    c0: new Float32Array(max * 3), c1: new Float32Array(max * 3), a0: new Float32Array(max),
    drag: new Float32Array(max), grav: new Float32Array(max),
    budget: 1, // quality multiplier for emit counts
  };
  return S;
}

/** Emit one particle. o: {x,y,z,vx,vy,vz,ttl,s0,s1,c0:[r,g,b],c1,a,drag,grav} (sRGB 0..1). */
function emit(S, o) {
  const i = S.cursor;
  S.cursor = (S.cursor + 1) % S.max;
  S.x[i] = o.x; S.y[i] = o.y; S.z[i] = o.z;
  S.vx[i] = o.vx || 0; S.vy[i] = o.vy || 0; S.vz[i] = o.vz || 0;
  S.life[i] = 0;
  S.ttl[i] = o.ttl || 1;
  S.s0[i] = o.s0 ?? 0.5;
  S.s1[i] = o.s1 ?? S.s0[i];
  const c0 = o.c0 || [1, 1, 1];
  const c1 = o.c1 || c0;
  S.c0[i * 3] = c0[0]; S.c0[i * 3 + 1] = c0[1]; S.c0[i * 3 + 2] = c0[2];
  S.c1[i * 3] = c1[0]; S.c1[i * 3 + 1] = c1[1]; S.c1[i * 3 + 2] = c1[2];
  S.a0[i] = o.a ?? 1;
  S.drag[i] = o.drag ?? 1;
  S.grav[i] = o.grav ?? 0;
}

function stepParticles(S, dt) {
  const pos = S.geo.attributes.position.array;
  const col = S.geo.attributes.aColor.array;
  const size = S.geo.attributes.aSize.array;
  for (let i = 0; i < S.max; i++) {
    if (S.ttl[i] <= 0) {
      size[i] = 0;
      continue;
    }
    S.life[i] += dt;
    const t = S.life[i] / S.ttl[i];
    if (t >= 1) {
      S.ttl[i] = 0;
      size[i] = 0;
      continue;
    }
    const d = Math.max(0, 1 - S.drag[i] * dt);
    S.vx[i] *= d;
    S.vy[i] = S.vy[i] * d - S.grav[i] * dt;
    S.vz[i] *= d;
    S.x[i] += S.vx[i] * dt;
    S.y[i] += S.vy[i] * dt;
    S.z[i] += S.vz[i] * dt;
    pos[i * 3] = S.x[i];
    pos[i * 3 + 1] = S.y[i];
    pos[i * 3 + 2] = S.z[i];
    size[i] = lerp(S.s0[i], S.s1[i], t);
    col[i * 4] = lerp(S.c0[i * 3], S.c1[i * 3], t);
    col[i * 4 + 1] = lerp(S.c0[i * 3 + 1], S.c1[i * 3 + 1], t);
    col[i * 4 + 2] = lerp(S.c0[i * 3 + 2], S.c1[i * 3 + 2], t);
    col[i * 4 + 3] = S.a0[i] * Math.min(1, t * 10) * (1 - t);
  }
  S.geo.attributes.position.needsUpdate = true;
  S.geo.attributes.aColor.needsUpdate = true;
  S.geo.attributes.aSize.needsUpdate = true;
}

// ---------------------------------------------------------------------------------------
// Skid marks: ring buffer of quads (one draw call), only the written range is uploaded

function createSkids(maxSeg) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(maxSeg * 4 * 3);
  const col = new Float32Array(maxSeg * 4 * 4);
  const idx = new Uint32Array(maxSeg * 6);
  for (let s = 0; s < maxSeg; s++) {
    const v = s * 4;
    idx.set([v, v + 2, v + 1, v + 1, v + 2, v + 3], s * 6);
  }
  const pa = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const ca = new THREE.BufferAttribute(col, 4).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', pa);
  geo.setAttribute('color', ca);
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  const mat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return { mesh, geo, mat, pa, ca, maxSeg, cursor: 0 };
}

function addSkid(K, ax, ay, az, bx, by, bz, half, alpha, alphaPrev) {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const nx = (-dz / len) * half;
  const nz = (dx / len) * half;
  const s = K.cursor;
  K.cursor = (K.cursor + 1) % K.maxSeg;
  const p = K.pa.array;
  const c = K.ca.array;
  const v = s * 4;
  p.set([ax - nx, ay, az - nz, ax + nx, ay, az + nz, bx - nx, by, bz - nz, bx + nx, by, bz + nz], v * 3);
  const r = 0.05;
  c.set([r, r, r, alphaPrev, r, r, r, alphaPrev, r, r, r, alpha, r, r, r, alpha], v * 4);
  K.pa.addUpdateRange(v * 3, 12);
  K.ca.addUpdateRange(v * 4, 16);
  K.pa.needsUpdate = true;
  K.ca.needsUpdate = true;
}

// ---------------------------------------------------------------------------------------
// Shield bubble shader (instanced fresnel + moving bands, additive)

const SH_VERT = /* glsl */ `
attribute float aAlpha;
varying float vAlpha;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
void main() {
  mat4 m = modelMatrix * instanceMatrix;
  vec4 wp = m * vec4(position, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(m) * normal);
  vV = normalize(cameraPosition - wp.xyz);
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const SH_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
varying float vAlpha;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
void main() {
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  f = pow(f, 2.2);
  float bands = 0.5 + 0.5 * sin(vW.y * 9.0 - uTime * 5.0 + vW.x * 2.0);
  float hex = 0.5 + 0.5 * sin(vW.x * 14.0 + uTime) * sin(vW.z * 14.0 - uTime);
  float a = (f * 0.9 + bands * 0.12 + hex * 0.05) * vAlpha;
  gl_FragColor = vec4(uColor * a, a);
}`;

// ---------------------------------------------------------------------------------------

/**
 * @param {THREE.Scene} scene
 * @param {{track?: any, quality?: 'low'|'medium'|'high', autoEvents?: boolean}} [opts]
 */
export function createFx(scene, opts = {}) {
  const track = opts.track || null;
  let quality = opts.quality || 'medium';
  let autoEvents = opts.autoEvents !== false;

  const group = new THREE.Group();
  group.name = 'fx';
  scene.add(group);
  const disposables = [];
  const keep = (x) => (disposables.push(x), x);
  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const e4 = new THREE.Euler();
  const v4 = new THREE.Vector3();
  const s4 = new THREE.Vector3();
  const hide = new THREE.Matrix4().makeScale(0, 0, 0);
  const setM = (mesh, i, x, y, z, rx, ry, rz, sx, sy = sx, sz = sx) => {
    e4.set(rx, ry, rz, 'YXZ'); // yaw last: rx = roll about the object's own x axis
    q4.setFromEuler(e4);
    m4.compose(v4.set(x, y, z), q4, s4.set(sx, sy, sz));
    mesh.setMatrixAt(i, m4);
  };
  const instanced = (geo, mat, n, name) => {
    const m = new THREE.InstancedMesh(keep(geo), keep(mat), n);
    m.name = name;
    m.frustumCulled = false;
    m.count = 0;
    group.add(m);
    disposables.push(m);
    return m;
  };

  // --- item boxes: translucent cube + spinning "?" coin inside ---
  const boxTex = keep(boxFaceTexture());
  const boxes = instanced(
    new THREE.BoxGeometry(1.2, 1.2, 1.2),
    new THREE.MeshBasicMaterial({ map: boxTex, color: boxTex ? 0xffffff : 0x88ccff, transparent: true, opacity: boxTex ? 1 : 0.35, depthWrite: false, side: THREE.DoubleSide }),
    MAX_BOXES,
    'itemBoxes',
  );
  boxes.renderOrder = 2;
  const coinGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.08, 20);
  {
    // side faces sample the solid-gold corner of the coin texture
    const uv = coinGeo.attributes.uv;
    const side = coinGeo.groups[0];
    for (let i = side.start; i < side.start + side.count; i++) uv.setXY(coinGeo.index.getX(i), 0.03, 0.97);
    coinGeo.clearGroups();
    coinGeo.rotateX(Math.PI / 2);
  }
  const coinTex = keep(coinTexture());
  const coins = instanced(coinGeo, new THREE.MeshLambertMaterial({ map: coinTex, color: coinTex ? 0xffffff : 0xffc83d, emissive: 0x3a2400 }), MAX_BOXES, 'itemCoins');
  const boxAnim = new Map(); // id -> {active, scale, popT}

  // --- rockets + flames ---
  const rockets = instanced(rocketGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true }), MAX_ROCKETS, 'rockets');
  const flames = instanced(
    flameGeometry(),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    MAX_ROCKETS + MAX_KARTS,
    'flames',
  );
  flames.renderOrder = 3;

  // --- oil slicks (ground decal) ---
  const oilTex = keep(oilTexture());
  const oils = instanced(
    new THREE.PlaneGeometry(OIL_RADIUS * 2.2, OIL_RADIUS * 2.2).rotateX(-Math.PI / 2),
    new THREE.MeshLambertMaterial({ map: oilTex, color: oilTex ? 0xffffff : 0x101010, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    MAX_OIL,
    'oilSlicks',
  );
  oils.renderOrder = 1;
  const oilBorn = new Map(); // id -> time first seen

  // --- bombs ---
  const bombs = instanced(bombGeometry(), new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 80 }), MAX_BOMBS, 'bombs');

  // --- shields ---
  const shieldGeo = new THREE.IcosahedronGeometry(1, 2);
  const shieldAlpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX_KARTS), 1);
  shieldGeo.setAttribute('aAlpha', shieldAlpha);
  const shieldMat = new THREE.ShaderMaterial({
    vertexShader: SH_VERT,
    fragmentShader: SH_FRAG,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0.35, 0.85, 1.0) } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const shields = instanced(shieldGeo, shieldMat, MAX_KARTS, 'shields');
  shields.renderOrder = 4;

  // --- explosions: fireball (instanceColor fades to black = invisible, additive) + shockwave ---
  const blastMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
  const blasts = instanced(new THREE.IcosahedronGeometry(1, 2), blastMat, MAX_BLASTS, 'blasts');
  blasts.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLASTS * 3), 3);
  const ringTex = keep(ringTexture());
  const rings = instanced(
    new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: ringTex, color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }),
    MAX_BLASTS,
    'shockwaves',
  );
  rings.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLASTS * 3), 3);
  blasts.renderOrder = rings.renderOrder = 3;
  const blastPool = Array.from({ length: MAX_BLASTS }, () => ({ t: 1, ttl: 0, x: 0, y: 0, z: 0, r: 1, tint: [1, 0.6, 0.2] }));
  let blastCursor = 0;

  // --- particles + skids ---
  const smoke = createParticles(900, false);
  const fire = createParticles(700, true);
  group.add(smoke.points, fire.points);
  disposables.push(smoke.geo, smoke.mat, fire.geo, fire.mat);
  const skids = createSkids(1500);
  group.add(skids.mesh);
  disposables.push(skids.geo, skids.mat);
  const wheelState = []; // per kart: [{x,y,z,on,a}, {..}]
  const kartFx = []; // per kart: {smokeAcc, dustAcc, boostT}

  let prevSnap = null;
  let curSnap = null;
  let lastTick = -1;
  let lastNow = 0;
  let time = 0;
  const kartPos = []; // interpolated kart poses this frame [{x,y,z,h,k}]

  function setQuality(level) {
    quality = level;
    smoke.budget = fire.budget = level === 'low' ? 0.45 : level === 'high' ? 1.2 : 1;
  }
  setQuality(quality);

  // ---------------- helpers ----------------
  function groundY(x, z, hintIndex, fallback = 0) {
    if (track && track.py && hintIndex != null && hintIndex >= 0 && hintIndex < track.n) return track.py[hintIndex];
    // nearest interpolated kart height as a fallback
    let best = Infinity;
    let y = fallback;
    for (const k of kartPos) {
      if (!k) continue;
      const d = (k.x - x) ** 2 + (k.z - z) ** 2;
      if (d < best) {
        best = d;
        y = k.y;
      }
    }
    return y;
  }
  function kartById(id) {
    return kartPos[id] || null;
  }
  function local(k, ox, oy, oz) {
    // kart-local (x fwd, y up, z right) -> world
    const c = Math.cos(k.h);
    const s = Math.sin(k.h);
    return { x: k.x + c * ox - s * oz, y: k.y + oy, z: k.z + s * ox + c * oz };
  }
  const n = (v) => Math.max(1, Math.round(v * smoke.budget));

  function spawnBlast(x, y, z, radius, tint = [1, 0.55, 0.18]) {
    const b = blastPool[blastCursor];
    blastCursor = (blastCursor + 1) % MAX_BLASTS;
    Object.assign(b, { t: 0, ttl: 0.55, x, y, z, r: radius, tint });
  }

  function explosion(x, y, z, radius = BOMB_BLAST_RADIUS) {
    spawnBlast(x, y + 0.6, z, radius * 0.45);
    for (let i = 0; i < n(40); i++) {
      const a = rnd() * Math.PI * 2;
      const sp = 3 + rnd() * 7;
      emit(fire, { x: x + rs(0.5), y: y + 0.5 + rnd() * 0.6, z: z + rs(0.5), vx: Math.cos(a) * sp, vy: 2 + rnd() * 5, vz: Math.sin(a) * sp, ttl: 0.4 + rnd() * 0.5, s0: 1.4, s1: 2.6, c0: [1, 0.9, 0.5], c1: [0.9, 0.2, 0.02], a: 1, drag: 3, grav: -1 });
    }
    for (let i = 0; i < n(26); i++) {
      const a = rnd() * Math.PI * 2;
      const sp = 1 + rnd() * 3;
      emit(smoke, { x: x + rs(1), y: y + 0.8, z: z + rs(1), vx: Math.cos(a) * sp, vy: 1.5 + rnd() * 2.5, vz: Math.sin(a) * sp, ttl: 1.4 + rnd() * 1.2, s0: 1.6, s1: 4.2, c0: [0.18, 0.16, 0.15], c1: [0.42, 0.4, 0.38], a: 0.75, drag: 1.2, grav: -0.6 });
    }
    for (let i = 0; i < n(30); i++) {
      // sparks / debris
      const a = rnd() * Math.PI * 2;
      const sp = 6 + rnd() * 10;
      emit(fire, { x, y: y + 0.5, z, vx: Math.cos(a) * sp, vy: 4 + rnd() * 7, vz: Math.sin(a) * sp, ttl: 0.6 + rnd() * 0.6, s0: 0.22, s1: 0.1, c0: [1, 0.85, 0.4], c1: [1, 0.3, 0.05], a: 1, drag: 0.6, grav: 14 });
    }
  }

  function sparkle(x, y, z, count, colors, speed = 4, size = 0.3) {
    for (let i = 0; i < n(count); i++) {
      const a = rnd() * Math.PI * 2;
      const sp = speed * (0.4 + rnd() * 0.8);
      const c = colors[i % colors.length];
      emit(fire, { x, y, z, vx: Math.cos(a) * sp, vy: rnd() * speed, vz: Math.sin(a) * sp, ttl: 0.5 + rnd() * 0.4, s0: size, s1: size * 0.3, c0: c, c1: c, a: 1, drag: 2, grav: 4 });
    }
  }

  function exhaustBurst(k, big) {
    const p = local(k, EXHAUST_OFFSET.x, EXHAUST_OFFSET.y, EXHAUST_OFFSET.z);
    const c = Math.cos(k.h);
    const s = Math.sin(k.h);
    for (let i = 0; i < n(big ? 30 : 12); i++) {
      const sp = 4 + rnd() * 6;
      emit(fire, { x: p.x, y: p.y, z: p.z, vx: -c * sp + rs(1.5) + k.vx, vy: rs(1) + 0.5, vz: -s * sp + rs(1.5) + k.vz, ttl: 0.25 + rnd() * 0.3, s0: 0.7, s1: 1.4, c0: [1, 0.85, 0.5], c1: [0.8, 0.15, 0.02], a: 1, drag: 4 });
    }
    if (big) spawnBlast(p.x, p.y, p.z, 0.9, [0.6, 0.45, 1]);
  }

  // ---------------- events ----------------
  function handleEvent(e) {
    if (!e) return;
    const k = e.kartId != null ? kartById(e.kartId) : null;
    switch (e.type) {
      case 'item_pickup': {
        const b = curSnap?.boxes?.find((bx) => bx.id === e.boxId);
        const at = b || k;
        if (at) sparkle(at.x, (at.y ?? k?.y ?? 0) + 1.1, at.z, 22, [[1, 0.85, 0.2], [0.4, 0.9, 1], [1, 0.4, 0.7], [0.5, 1, 0.5]], 5, 0.35);
        break;
      }
      case 'rocket_fire':
        if (k) {
          const p = local(k, 0.3, 0.7, 0);
          for (let i = 0; i < n(14); i++) emit(smoke, { x: p.x + rs(0.4), y: p.y + rs(0.2), z: p.z + rs(0.4), vx: rs(2), vy: 1 + rnd(), vz: rs(2), ttl: 0.9 + rnd() * 0.5, s0: 0.8, s1: 2.2, c0: [0.85, 0.85, 0.85], c1: [0.6, 0.6, 0.6], a: 0.6, drag: 2 });
        }
        break;
      case 'oil_drop':
      case 'bomb_drop': {
        const y = groundY(e.x, e.z, null, k?.y ?? 0);
        const dark = e.type === 'oil_drop';
        for (let i = 0; i < n(12); i++)
          emit(smoke, { x: e.x + rs(0.5), y: y + 0.3, z: e.z + rs(0.5), vx: rs(3), vy: 1 + rnd() * 2, vz: rs(3), ttl: 0.5 + rnd() * 0.3, s0: dark ? 0.35 : 0.5, s1: 0.2, c0: dark ? [0.05, 0.05, 0.06] : [0.55, 0.5, 0.42], a: 0.9, grav: 9, drag: 1 });
        break;
      }
      case 'turbo':
        if (k) exhaustBurst(k, true);
        break;
      case 'boost':
        if (k) exhaustBurst(k, false);
        break;
      case 'shield_on':
        if (k) sparkle(k.x, k.y + 0.8, k.z, 26, [[0.4, 0.9, 1], [0.8, 1, 1]], 3.5, 0.3);
        break;
      case 'shield_block':
        if (k) {
          spawnBlast(k.x, k.y + 0.8, k.z, 1.6, [0.3, 0.8, 1]);
          sparkle(k.x, k.y + 0.8, k.z, 30, [[0.5, 0.95, 1], [1, 1, 1]], 6, 0.3);
        }
        break;
      case 'hit':
        if (k) {
          if (e.cause === 'rocket') explosion(k.x, k.y, k.z, 2.6);
          else sparkle(k.x, k.y + 0.6, k.z, 16, [[1, 0.7, 0.2]], 5, 0.25);
        }
        break;
      case 'oil_spin':
        if (k) {
          for (let i = 0; i < n(16); i++)
            emit(smoke, { x: k.x + rs(0.8), y: k.y + 0.2, z: k.z + rs(0.8), vx: rs(2.5), vy: 0.5 + rnd(), vz: rs(2.5), ttl: 0.8 + rnd() * 0.5, s0: 0.6, s1: 1.8, c0: [0.75, 0.75, 0.75], a: 0.5, drag: 2 });
        }
        break;
      case 'bomb_explode': {
        const it = (curSnap?.items || []).find((i) => i.type === 'bomb' && Math.abs(i.x - e.x) < 0.01 && Math.abs(i.z - e.z) < 0.01);
        explosion(e.x, groundY(e.x, e.z, it?.trackIndex), e.z, BOMB_BLAST_RADIUS);
        break;
      }
      case 'collide': {
        if ((e.impulse ?? 0) < 2.5) break;
        const a = kartById(e.a);
        const b = e.b >= 0 ? kartById(e.b) : null;
        if (!a) break;
        const x = b ? (a.x + b.x) / 2 : a.x;
        const z = b ? (a.z + b.z) / 2 : a.z;
        sparkle(x, a.y + 0.25, z, Math.min(24, 6 + e.impulse * 2), [[1, 0.85, 0.45], [1, 0.6, 0.2]], 5, 0.14);
        break;
      }
      case 'finish':
        if (k) {
          const cols = [[1, 0.25, 0.35], [1, 0.85, 0.2], [0.3, 0.8, 1], [0.4, 1, 0.5], [0.8, 0.4, 1], [1, 1, 1]];
          for (let i = 0; i < n(50); i++) {
            const c = cols[i % cols.length];
            emit(smoke, { x: k.x + rs(1), y: k.y + 2, z: k.z + rs(1), vx: rs(4) + k.vx * 0.5, vy: 4 + rnd() * 5, vz: rs(4) + k.vz * 0.5, ttl: 1.6 + rnd(), s0: 0.22, s1: 0.18, c0: c, a: 1, drag: 1.5, grav: 5 });
          }
        }
        break;
      case 'surface':
        if (k && e.surface === 'grass') {
          for (let i = 0; i < n(8); i++) emit(smoke, { x: k.x + rs(0.6), y: k.y + 0.2, z: k.z + rs(0.6), vx: rs(2), vy: 1 + rnd(), vz: rs(2), ttl: 0.8, s0: 0.6, s1: 1.6, c0: [0.55, 0.47, 0.33], a: 0.55, drag: 2 });
        }
        break;
      default:
        break;
    }
  }

  function event(e) {
    autoEvents = false;
    handleEvent(e);
  }

  // ---------------- per-frame sync ----------------
  function sync(snap, alpha = 1, prev = null, dt = null) {
    if (!snap) return;
    if (snap.tick !== lastTick) {
      if (snap !== curSnap) {
        prevSnap = curSnap;
        curSnap = snap;
      }
      lastTick = snap.tick;
      if (autoEvents && snap.events) {
        updateKartPoses(snap, prevSnap, 1);
        for (const e of snap.events) handleEvent(e);
      }
    }
    const p = prev || (prevSnap && prevSnap.tick < snap.tick ? prevSnap : snap);
    if (dt == null) {
      const now = typeof performance !== 'undefined' ? performance.now() / 1000 : time + DT;
      dt = lastNow ? now - lastNow : DT;
      lastNow = now;
    }
    dt = Math.min(Math.max(dt, 0), 0.1);
    time += dt;
    alpha = Math.min(1, Math.max(0, alpha));
    updateKartPoses(snap, p, alpha);
    syncBoxes(snap, dt);
    syncItems(snap, p, alpha, dt);
    syncKarts(snap, dt);
    syncBlasts(dt);
    stepParticles(smoke, dt);
    stepParticles(fire, dt);
    shieldMat.uniforms.uTime.value = time;
  }

  function updateKartPoses(snap, p, alpha) {
    kartPos.length = 0;
    for (const k of snap.karts || []) {
      const pk = p?.karts?.[k.id] || k;
      kartPos[k.id] = {
        x: lerp(pk.x, k.x, alpha),
        y: lerp(pk.y ?? 0, k.y ?? 0, alpha),
        z: lerp(pk.z, k.z, alpha),
        h: lerpAngle(pk.heading, k.heading, alpha),
        vx: k.vx || 0,
        vz: k.vz || 0,
        k,
      };
    }
  }

  function syncBoxes(snap, dt) {
    const list = snap.boxes || [];
    let i = 0;
    for (const b of list) {
      if (i >= MAX_BOXES) break;
      let a = boxAnim.get(b.id);
      if (!a) {
        a = { active: b.active, scale: b.active ? 1 : 0, phase: b.id * 0.77 };
        boxAnim.set(b.id, a);
      }
      if (a.active && !b.active) {
        // picked up: burst of glass shards
        sparkle(b.x, (b.y ?? 0) + 1.1, b.z, 14, [[0.6, 0.9, 1], [1, 1, 1]], 4, 0.25);
      }
      a.active = b.active;
      const target = b.active ? 1 : 0;
      a.scale += (target - a.scale) * Math.min(1, dt * (b.active ? 6 : 14));
      const s = a.scale < 0.02 ? 0 : a.scale * (1 + (b.active ? 0.08 * Math.sin(time * 3 + a.phase) : 0));
      const y = (b.y ?? 0) + 1.05 + Math.sin(time * 2 + a.phase) * 0.1;
      setM(boxes, i, b.x, y, b.z, 0.35, time * 1.1 + a.phase, 0.35, s);
      setM(coins, i, b.x, y, b.z, 0, -time * 2.6 + a.phase, 0, s);
      i++;
    }
    boxes.count = coins.count = i;
    boxes.instanceMatrix.needsUpdate = coins.instanceMatrix.needsUpdate = true;
  }

  function syncItems(snap, p, alpha, dt) {
    const prevById = new Map();
    for (const it of p?.items || []) prevById.set(it.id, it);
    let nr = 0;
    let no = 0;
    let nb = 0;
    let nf = 0;
    const seenOil = new Set();
    for (const it of snap.items || []) {
      const pi = prevById.get(it.id) || it;
      const x = lerp(pi.x, it.x, alpha);
      const z = lerp(pi.z, it.z, alpha);
      const gy = groundY(x, z, it.trackIndex);
      if (it.type === 'rocket' && nr < MAX_ROCKETS) {
        const h = lerpAngle(pi.heading ?? 0, it.heading ?? 0, alpha);
        const y = gy + 0.75 + Math.sin(time * 9 + it.id) * 0.05;
        setM(rockets, nr++, x, y, z, time * 6, -h, 0, 1.1);
        // exhaust flame + trail
        const c = Math.cos(h);
        const s = Math.sin(h);
        const tx = x - c * 0.45;
        const tz = z - s * 0.45;
        if (nf < flames.instanceMatrix.count) setM(flames, nf++, tx, y, tz, 0, -h, 0, 0.9 + rnd() * 0.5, 0.28, 0.28);
        const rate = 90 * smoke.budget * dt;
        for (let j = 0; j < Math.floor(rate + rnd()); j++) {
          emit(smoke, { x: tx + rs(0.1), y: y + rs(0.1), z: tz + rs(0.1), vx: rs(0.6), vy: 0.3 + rnd() * 0.4, vz: rs(0.6), ttl: 0.9 + rnd() * 0.6, s0: 0.35, s1: 1.5, c0: [0.92, 0.9, 0.88], c1: [0.7, 0.7, 0.72], a: 0.55, drag: 1.5 });
          emit(fire, { x: tx, y, z: tz, vx: -c * 6 + rs(1), vy: rs(1), vz: -s * 6 + rs(1), ttl: 0.12 + rnd() * 0.1, s0: 0.5, s1: 0.2, c0: [1, 0.9, 0.5], c1: [1, 0.3, 0.05], a: 1, drag: 3 });
        }
      } else if (it.type === 'oil' && no < MAX_OIL) {
        seenOil.add(it.id);
        if (!oilBorn.has(it.id)) oilBorn.set(it.id, time);
        const age = time - oilBorn.get(it.id);
        const grow = Math.min(1, age / 0.35);
        const sc = 0.3 + 0.7 * (1 - (1 - grow) * (1 - grow));
        const fade = it.ttl != null && it.ttl < 60 ? Math.max(0.05, it.ttl / 60) : 1;
        setM(oils, no++, x, gy + 0.035, z, 0, (it.id * 2.399) % (Math.PI * 2), 0, sc * fade, 1, sc * fade);
      } else if (it.type === 'bomb' && nb < MAX_BOMBS) {
        const armed = (it.armTicks ?? 0) <= 0;
        const fuse = it.ttl != null ? it.ttl : 90;
        const pulse = armed ? 1 + 0.08 * Math.max(0, Math.sin(time * (fuse < 40 ? 30 : 14))) : 1;
        const bounce = Math.abs(Math.sin(time * 7 + it.id)) * (armed ? 0.04 : 0.12);
        setM(bombs, nb++, x, gy + 0.36 + bounce, z, 0, -(it.heading ?? 0), 0, pulse);
        // fuse spark (top of the fuse, rotated with the bomb)
        const hh = -(it.heading ?? 0);
        const fx = x + Math.cos(hh) * -0.09;
        const fz = z - Math.sin(hh) * -0.09;
        const fy = gy + 0.36 + bounce + 0.6 * pulse;
        for (let j = 0; j < Math.floor(40 * fire.budget * dt + rnd()); j++)
          emit(fire, { x: fx, y: fy, z: fz, vx: rs(2), vy: 1 + rnd() * 2, vz: rs(2), ttl: 0.2 + rnd() * 0.25, s0: 0.16, s1: 0.05, c0: [1, 0.95, 0.6], c1: [1, 0.4, 0.05], a: 1, drag: 1, grav: 6 });
        if (rnd() < 0.5) emit(fire, { x: fx, y: fy, z: fz, ttl: 0.06, s0: 0.45, c0: [1, 0.8, 0.4], a: 0.9 });
      }
    }
    for (const id of oilBorn.keys()) if (!seenOil.has(id)) oilBorn.delete(id);
    rockets.count = nr;
    oils.count = no;
    bombs.count = nb;
    rockets.instanceMatrix.needsUpdate = oils.instanceMatrix.needsUpdate = bombs.instanceMatrix.needsUpdate = true;
    flameCursor = nf;
  }
  let flameCursor = 0;

  function syncKarts(snap, dt) {
    let ns = 0;
    let nf = flameCursor;
    for (const k of snap.karts || []) {
      const kp = kartPos[k.id];
      if (!kp) continue;
      let fx = kartFx[k.id];
      if (!fx) fx = kartFx[k.id] = { smokeAcc: 0, dustAcc: 0, exAcc: 0 };
      const speed = k.speed ?? Math.hypot(k.vx || 0, k.vz || 0);
      const c = Math.cos(kp.h);
      const s = Math.sin(kp.h);
      // shield bubble
      if (k.shieldTicks > 0 && ns < MAX_KARTS) {
        const blink = k.shieldTicks < 60 ? (Math.sin(time * 30) > 0 ? 1 : 0.25) : 1;
        setM(shields, ns, kp.x + c * 0.05, kp.y + 0.55, kp.z + s * 0.05, 0, time, 0, 1.25, 0.95, 1.05);
        shieldAlpha.array[ns] = 0.9 * blink;
        ns++;
      }
      // turbo flame from the exhaust
      if (k.boostTicks > 0 && nf < flames.instanceMatrix.count) {
        const p = local(kp, EXHAUST_OFFSET.x - 0.02, EXHAUST_OFFSET.y, EXHAUST_OFFSET.z);
        const len = 0.9 + rnd() * 0.5;
        setM(flames, nf++, p.x, p.y, p.z, rnd() * 6, -kp.h, 0, len, 0.22 + rnd() * 0.05, 0.22);
        fx.exAcc += 70 * fire.budget * dt;
        while (fx.exAcc >= 1) {
          fx.exAcc -= 1;
          emit(fire, { x: p.x, y: p.y, z: p.z, vx: -c * 5 + rs(0.8) + kp.vx * 0.8, vy: rs(0.6) + 0.3, vz: -s * 5 + rs(0.8) + kp.vz * 0.8, ttl: 0.18 + rnd() * 0.15, s0: 0.5, s1: 0.9, c0: [1, 0.8, 0.45], c1: [0.7, 0.1, 0.4], a: 1, drag: 3 });
        }
      }
      // tyre smoke / dust / skid marks from the rear wheels
      const slip = Math.abs(k.slip || 0);
      const onRoad = k.surface === 'road' || k.surface === 'kerb' || k.surface == null;
      const sliding = onRoad && speed > 4 && (slip > 0.12 || k.spinTicks > 0);
      const dusty = !onRoad && k.surface !== 'wall' && speed > 3;
      let ws = wheelState[k.id];
      if (!ws) ws = wheelState[k.id] = [{ on: false, x: 0, y: 0, z: 0, a: 0 }, { on: false, x: 0, y: 0, z: 0, a: 0 }];
      const intensity = Math.min(1, (slip - 0.08) * 3 + (k.spinTicks > 0 ? 0.6 : 0));
      for (let w = 0; w < 2; w++) {
        const o = REAR_WHEEL_OFFSETS[w];
        const p = local(kp, o.x, 0, o.z);
        const st = ws[w];
        if (sliding) {
          const a = 0.25 + 0.4 * Math.max(0, intensity);
          if (!st.on) {
            st.on = true;
            st.x = p.x; st.y = p.y; st.z = p.z; st.a = 0;
          }
          const d2 = (p.x - st.x) ** 2 + (p.z - st.z) ** 2;
          if (d2 > 0.09) {
            if (d2 < 9) addSkid(skids, st.x, st.y + 0.03, st.z, p.x, p.y + 0.03, p.z, 0.085, a, st.a);
            st.x = p.x; st.y = p.y; st.z = p.z; st.a = a;
          }
        } else if (st.on) {
          st.on = false;
        }
      }
      if (sliding) {
        fx.smokeAcc += (10 + 30 * Math.max(0, intensity)) * smoke.budget * dt;
        while (fx.smokeAcc >= 1) {
          fx.smokeAcc -= 1;
          const o = REAR_WHEEL_OFFSETS[rnd() < 0.5 ? 0 : 1];
          const p = local(kp, o.x - 0.1, 0.12, o.z);
          emit(smoke, { x: p.x, y: p.y, z: p.z, vx: kp.vx * 0.25 + rs(0.8), vy: 0.4 + rnd() * 0.6, vz: kp.vz * 0.25 + rs(0.8), ttl: 0.8 + rnd() * 0.6, s0: 0.4, s1: 1.7, c0: [0.9, 0.9, 0.9], c1: [0.78, 0.78, 0.8], a: 0.26, drag: 1.6, grav: -0.2 });
        }
      } else fx.smokeAcc = 0;
      if (dusty) {
        fx.dustAcc += Math.min(50, speed * 2.2) * smoke.budget * dt;
        while (fx.dustAcc >= 1) {
          fx.dustAcc -= 1;
          const o = REAR_WHEEL_OFFSETS[rnd() < 0.5 ? 0 : 1];
          const p = local(kp, o.x - 0.15, 0.1, o.z);
          emit(smoke, { x: p.x, y: p.y, z: p.z, vx: kp.vx * 0.3 + rs(1), vy: 0.6 + rnd() * 0.8, vz: kp.vz * 0.3 + rs(1), ttl: 0.9 + rnd() * 0.6, s0: 0.5, s1: 2, c0: [0.58, 0.5, 0.36], c1: [0.66, 0.6, 0.48], a: 0.45, drag: 2, grav: 0.3 });
          if (rnd() < 0.3) emit(smoke, { x: p.x, y: p.y, z: p.z, vx: rs(2), vy: 2 + rnd() * 2, vz: rs(2), ttl: 0.5, s0: 0.08, c0: [0.25, 0.42, 0.15], a: 1, grav: 9, drag: 0.5 }); // grass bits
        }
      } else fx.dustAcc = 0;
    }
    shields.count = ns;
    shieldAlpha.needsUpdate = true;
    shields.instanceMatrix.needsUpdate = true;
    flames.count = nf;
    flames.instanceMatrix.needsUpdate = true;
  }

  const col3 = new THREE.Color();
  function syncBlasts(dt) {
    let nb = 0;
    for (const b of blastPool) {
      if (b.t >= 1) continue;
      b.t += dt / b.ttl;
      if (b.t >= 1) continue;
      const t = b.t;
      const e = 1 - (1 - t) * (1 - t) * (1 - t);
      const f = (1 - t) * (1 - t);
      setM(blasts, nb, b.x, b.y, b.z, t, t * 2, 0, b.r * (0.35 + 0.75 * e));
      blasts.setColorAt(nb, col3.setRGB(b.tint[0] * f * 0.8, b.tint[1] * f * 0.7, b.tint[2] * f * 0.6));
      setM(rings, nb, b.x, b.y - 0.55, b.z, 0, 0, 0, b.r * (0.4 + 1.6 * e));
      rings.setColorAt(nb, col3.setRGB(f, f * 0.8, f * 0.6));
      nb++;
    }
    blasts.count = rings.count = nb;
    blasts.instanceMatrix.needsUpdate = rings.instanceMatrix.needsUpdate = true;
    if (blasts.instanceColor) blasts.instanceColor.needsUpdate = true;
    if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
  }

  function dispose() {
    scene.remove(group);
    for (const d of disposables) d?.dispose?.();
    disposables.length = 0;
  }

  /** Clears transient effects (particles, skids, blasts), e.g. on race restart. */
  function reset() {
    for (const S of [smoke, fire]) S.ttl.fill(0);
    skids.pa.array.fill(0);
    skids.pa.needsUpdate = true;
    skids.cursor = 0;
    for (const b of blastPool) b.t = 1;
    boxAnim.clear();
    oilBorn.clear();
    wheelState.length = 0;
    prevSnap = curSnap = null;
    lastTick = -1;
  }

  return { sync, event, dispose, reset, setQuality, group, stats: () => ({ smoke: smoke.max, fire: fire.max, skids: skids.maxSeg }) };
}

/** Coin colour helper for UI/fx consumers that want a livery tint. */
export function coinTint(coinId) {
  return new THREE.Color(coinById(coinId).color);
}
