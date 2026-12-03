// Item visuals + effects (cartoon style, ART.md sections 2 and 9). Owned by the RENDER
// (kart art / fx) builder.
//
// CONTRACT:
//   createFx(scene, opts?) -> {
//     sync(snapshot, alpha, prevSnapshot?, dt?)  // once per rendered frame
//     event(e)                                   // sim events (every tick's events)
//     dispose(), reset()
//     setQuality(level), group, comic            // comic = createComic() handle (comic.js)
//   }
//   opts: { track?: Track (ground heights for items), quality?: 'low'|'medium'|'high',
//           autoEvents?: boolean (default true), playerId?: number (default: the kart
//           with isPlayer in the snapshot, else 0) }
//
// Reads snapshots only. Interpolates karts/items between the previous and current
// snapshot (the previous one is remembered by tick if prevSnapshot is not passed).
// Events: call event(e) for every tick's events (main.js forwards them). Until event() is
// called once, sync() consumes snapshot.events itself (autoEvents) so effects work even if
// nobody forwards events; after the first event() call it stops, to avoid doubles.
// Besides the sim events, fx derives 'overtake' {kartId, place} from snapshot ranks (and
// accepts it through event() too) and dust on landing / surface changes.
//
// Comic wiring (comic.js):  hit by rocket -> POW | bomb_explode -> BOOM + puffs |
//   oil_spin -> REKT | turbo -> TO THE MOON (+ speed lines while the player boosts) |
//   shield_block -> HODL! | countdown GO -> GM | big player bump -> BONK! |
//   overtake -> coin rain (+ ZOOM for the player) | finish -> WAGMI / NGMI + confetti |
//   spinning karts -> dizzy stars | grass/kerb/landing -> cartoon dust puffs |
//   Crazy Kart impact stars (comic.starBurst) on hits, bombs, ball hits, big bumps, pickups.
//
// Everything is pooled and drawn with a handful of draw calls (outlines +1 each, hidden
// on 'low'):
//   gift boxes (body + outline, ribbons, "?" coins: 4 instanced) | rockets (1 + outline)
//   flames (1) | oil puddles (1) + banana peels (1 + outline) | bombs (1 + outline)
//   shields (1) | explosions (2: flash + shockwave) | skid marks (1 ribbon buffer)
//   particles (2 Points: toon smoke/dust/confetti + additive fire/sparks) | comic (<= 8)
// Render-side only: Math.random/Math.sin are fine here (never in src/sim).

import * as THREE from 'three';
import { EXHAUST_OFFSET, REAR_WHEEL_OFFSETS } from './kart-model.js';
import { coinById } from '../sim/liveries.js';
import { PALETTE, INK, makeToonMaterial, addOutline, bakeVertexAO } from './toon.js';
import { createComic } from './comic.js';

const DT = 1 / 60;
const MAX_BOXES = 32;
const MAX_ROCKETS = 12;
const MAX_OIL = 16;
const MAX_BOMBS = 12;
const MAX_KARTS = 8;
const MAX_BLASTS = 6;
const MAX_BALLS = 6;
const MAX_RINGS = 6;
const BALL_R = 0.6;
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
const easeOutBack = (x) => 1 + 3.2 * (x - 1) ** 3 + 2.2 * (x - 1) ** 2;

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

function coinTexture() {
  // "?" coin: whole canvas gold (cylinder side samples the corner), ink ring, chunky "?"
  const cv = makeCanvas(128, 128);
  if (!cv) return null;
  const c = cv.getContext('2d');
  c.fillStyle = PALETTE.fx.coinRim;
  c.fillRect(0, 0, 128, 128);
  c.fillStyle = PALETTE.ink;
  c.beginPath();
  c.arc(64, 64, 62, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = PALETTE.fx.coin;
  c.beginPath();
  c.arc(64, 64, 56, 0, Math.PI * 2);
  c.fill();
  // toon highlight crescent + inner ring
  c.fillStyle = '#ffe58a';
  c.beginPath();
  c.arc(64, 64, 46, Math.PI * 0.95, Math.PI * 1.75);
  c.arc(70, 70, 46, Math.PI * 1.75, Math.PI * 0.95, true);
  c.fill();
  c.strokeStyle = PALETTE.fx.coinRim;
  c.lineWidth = 5;
  c.beginPath();
  c.arc(64, 64, 46, 0, Math.PI * 2);
  c.stroke();
  c.font = '900 72px "Arial Black", Arial, sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineJoin = 'round';
  c.lineWidth = 12;
  c.strokeStyle = PALETTE.ink;
  c.strokeText('?', 64, 68);
  c.fillStyle = PALETTE.white;
  c.fillText('?', 64, 68);
  return canvasTex(cv);
}

function oilTexture() {
  // cartoon puddle: glossy violet-black blob with a thick ink outline, toon bands,
  // white highlight swooshes and a few splash droplets
  const cv = makeCanvas(256, 256);
  if (!cv) return null;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, 256, 256);
  const blobs = [[128, 128, 84, 72], [82, 112, 46, 40], [172, 148, 50, 42], [138, 76, 40, 32], [102, 176, 40, 30], [190, 100, 26, 22]];
  const drops = [[40, 70, 11], [222, 186, 9], [212, 58, 7], [52, 204, 8]];
  const shape = (grow) => {
    c.beginPath();
    for (const [x, y, rx, ry] of blobs) {
      c.moveTo(x + rx + grow, y);
      c.ellipse(x, y, rx + grow, ry + grow, 0, 0, Math.PI * 2);
    }
    for (const [x, y, r] of drops) {
      c.moveTo(x + r + grow, y);
      c.arc(x, y, r + grow, 0, Math.PI * 2);
    }
  };
  c.fillStyle = PALETTE.ink;
  shape(6);
  c.fill();
  c.fillStyle = '#2a1f3d';
  shape(0);
  c.fill();
  c.globalCompositeOperation = 'source-atop';
  c.fillStyle = '#463466'; // lighter toon band toward the upper-left
  c.beginPath();
  c.ellipse(108, 104, 70, 52, -0.5, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#6a4f96';
  c.beginPath();
  c.ellipse(96, 92, 38, 24, -0.5, 0, Math.PI * 2);
  c.fill();
  c.globalCompositeOperation = 'source-over';
  c.strokeStyle = 'rgba(255,250,240,0.95)';
  c.lineCap = 'round';
  c.lineWidth = 9;
  c.beginPath();
  c.arc(118, 118, 58, Math.PI * 1.05, Math.PI * 1.4);
  c.stroke();
  c.lineWidth = 6;
  c.beginPath();
  c.arc(170, 150, 30, Math.PI * 1.2, Math.PI * 1.5);
  c.stroke();
  c.fillStyle = 'rgba(255,250,240,0.95)';
  for (const [x, y, r] of [[88, 84, 7], [148, 70, 4], [40, 68, 3]]) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  return canvasTex(cv);
}

function ballTexture() {
  // bouncy ball (ROUND3.md 5.2/7.2): orange with a cream zigzag band, ink seams, a toon
  // highlight. Equirect: u = longitude (6 zigzag teeth), v = latitude.
  const cv = makeCanvas(256, 128);
  if (!cv) return null;
  const c = cv.getContext('2d');
  c.fillStyle = '#ff8a1c';
  c.fillRect(0, 0, 256, 128);
  // darker orange lower hemisphere band (toon two-tone)
  c.fillStyle = '#f06a12';
  c.fillRect(0, 92, 256, 36);
  const zig = (dy) => {
    c.beginPath();
    for (let k = 0; k <= 12; k++) c.lineTo((k / 12) * 256, 64 + dy + (k % 2 ? -14 : 14));
  };
  // cream band between two zigzags, ink rims
  c.beginPath();
  for (let k = 0; k <= 12; k++) c.lineTo((k / 12) * 256, 64 - 13 + (k % 2 ? -14 : 14));
  for (let k = 12; k >= 0; k--) c.lineTo((k / 12) * 256, 64 + 13 + (k % 2 ? -14 : 14));
  c.closePath();
  c.fillStyle = '#fff3d6';
  c.fill();
  c.strokeStyle = '#1b1030';
  c.lineWidth = 5;
  c.lineJoin = 'round';
  zig(-13);
  c.stroke();
  zig(13);
  c.stroke();
  // pole caps
  c.fillStyle = '#ffd23f';
  c.fillRect(0, 0, 256, 10);
  c.fillStyle = '#1b1030';
  c.fillRect(0, 10, 256, 3);
  const t = canvasTex(cv);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

function blobTexture() {
  const cv = makeCanvas(64, 64);
  if (!cv) return null;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(32, 32, 2, 32, 32, 31);
  g.addColorStop(0, 'rgba(27,16,48,0.55)');
  g.addColorStop(0.6, 'rgba(27,16,48,0.3)');
  g.addColorStop(1, 'rgba(27,16,48,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  return canvasTex(cv);
}

function dustRingTexture() {
  // cartoon dust ring: lumpy cream torus with an ink-ish inner edge (normal blending)
  const cv = makeCanvas(128, 128);
  if (!cv) return null;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, 128, 128);
  for (let k = 0; k < 18; k++) {
    const a = (k / 18) * Math.PI * 2;
    const r = 50 + (k % 3) * 2;
    c.beginPath();
    c.arc(64 + Math.cos(a) * r, 64 + Math.sin(a) * r, 8 + (k % 2) * 3, 0, Math.PI * 2);
    c.fillStyle = 'rgba(255,250,240,0.8)';
    c.fill();
  }
  c.globalCompositeOperation = 'destination-out';
  c.beginPath();
  c.arc(64, 64, 46, 0, Math.PI * 2); // a thin lumpy ring, not a flat grey disc on the road
  c.fill();
  c.globalCompositeOperation = 'source-over';
  return canvasTex(cv);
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
  // meme rocket, nose +x, ~1 m long: cream body with red stripes, red nose, blue fins,
  // googly eyes with angry brows and a toothy grin on both sides
  const P = [];
  const body = new THREE.CylinderGeometry(0.19, 0.16, 0.62, 12);
  body.rotateZ(-Math.PI / 2);
  P.push({ g: body, color: PALETTE.white });
  const nose = new THREE.SphereGeometry(0.19, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2);
  nose.scale(1, 1.9, 1);
  nose.rotateZ(-Math.PI / 2);
  nose.translate(0.31, 0, 0);
  P.push({ g: nose, color: '#ff4d6d' });
  for (const x of [-0.05, -0.2]) {
    const band = new THREE.CylinderGeometry(0.188, 0.183, 0.06, 12, 1, true);
    band.rotateZ(-Math.PI / 2);
    band.translate(x, 0, 0);
    P.push({ g: band, color: '#ff4d6d' });
  }
  const nozzle = new THREE.CylinderGeometry(0.12, 0.16, 0.12, 10);
  nozzle.rotateZ(-Math.PI / 2);
  nozzle.translate(-0.37, 0, 0);
  P.push({ g: nozzle, color: '#5d5a6b' });
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.BoxGeometry(0.24, 0.22, 0.04);
    fin.translate(-0.22, 0.25, 0);
    fin.rotateX((i * Math.PI) / 2 + Math.PI / 4);
    P.push({ g: fin, color: '#38b6ff' });
  }
  for (const s of [-1, 1]) {
    const eye = new THREE.SphereGeometry(0.085, 10, 8);
    eye.scale(1, 1.15, 0.55);
    eye.translate(0.16, 0.07, 0.165 * s);
    P.push({ g: eye, color: '#ffffff' });
    const pupil = new THREE.SphereGeometry(0.04, 8, 6);
    pupil.scale(1, 1, 0.5);
    pupil.translate(0.2, 0.06, 0.205 * s);
    P.push({ g: pupil, color: PALETTE.ink });
    const brow = new THREE.BoxGeometry(0.12, 0.025, 0.03);
    brow.rotateZ(-0.45); // angry: low at the front
    brow.translate(0.16, 0.17, 0.165 * s);
    P.push({ g: brow, color: PALETTE.ink });
    const mouth = new THREE.TorusGeometry(0.075, 0.022, 4, 10, Math.PI);
    mouth.rotateZ(Math.PI); // grin: arc opens upward
    mouth.translate(0.12, -0.06, 0.175 * s);
    P.push({ g: mouth, color: '#7a1030' });
    const tooth = new THREE.BoxGeometry(0.05, 0.03, 0.02);
    tooth.translate(0.12, -0.075, 0.19 * s);
    P.push({ g: tooth, color: '#ffffff' });
  }
  const g = mergeColored(P);
  bakeVertexAO(g, { strength: 0.3 });
  return g;
}

const BOMB_R = 0.38;
const FUSE_CURVE = new THREE.CatmullRomCurve3([
  new THREE.Vector3(0, BOMB_R + 0.06, 0),
  new THREE.Vector3(-0.04, BOMB_R + 0.16, 0.03),
  new THREE.Vector3(-0.12, BOMB_R + 0.2, -0.02),
  new THREE.Vector3(-0.16, BOMB_R + 0.3, 0.02),
]);
const FUSE_TIP = FUSE_CURVE.getPoint(1);

function bombGeometry() {
  // round cartoon bomb: violet-black ball, big shine, metal cap, curly fuse, angry face
  const P = [];
  P.push({ g: new THREE.SphereGeometry(BOMB_R, 18, 14), color: '#2c2540' });
  const shine = new THREE.SphereGeometry(0.1, 10, 8);
  shine.scale(1, 0.6, 0.35);
  shine.rotateX(0.6);
  shine.translate(0.12, 0.24, -0.2);
  P.push({ g: shine, color: '#d8d0ff' });
  const shine2 = new THREE.SphereGeometry(0.035, 6, 4);
  shine2.translate(0.2, 0.2, -0.27);
  P.push({ g: shine2, color: '#ffffff' });
  const cap = new THREE.CylinderGeometry(0.11, 0.13, 0.1, 10);
  cap.translate(0, BOMB_R + 0.02, 0);
  P.push({ g: cap, color: '#a7a2bb' });
  P.push({ g: new THREE.TubeGeometry(FUSE_CURVE, 8, 0.024, 5), color: '#d9a066' });
  for (const s of [-1, 1]) {
    const e = new THREE.SphereGeometry(0.075, 8, 6);
    e.scale(0.45, 1.1, 1);
    e.translate(0.34, 0.06, 0.12 * s);
    P.push({ g: e, color: '#ffffff' });
    const pu = new THREE.SphereGeometry(0.035, 6, 4);
    pu.scale(0.5, 1, 1);
    pu.translate(0.375, 0.04, 0.12 * s);
    P.push({ g: pu, color: '#ff3864' });
    const brow = new THREE.BoxGeometry(0.03, 0.025, 0.13);
    brow.rotateX(0.5 * s);
    brow.translate(0.34, 0.17, 0.12 * s);
    P.push({ g: brow, color: '#fffaf0' });
  }
  return mergeColored(P);
}

function peelGeometry() {
  // banana peel lying flat: three droopy petals around a stub, brown tip
  const P = [];
  const stub = new THREE.CylinderGeometry(0.07, 0.11, 0.2, 8);
  stub.translate(0, 0.12, 0);
  P.push({ g: stub, color: '#ffd21f' });
  const tip = new THREE.CylinderGeometry(0.035, 0.05, 0.07, 6);
  tip.translate(0, 0.25, 0);
  P.push({ g: tip, color: '#8a5a33' });
  for (let i = 0; i < 3; i++) {
    const petal = new THREE.SphereGeometry(0.2, 8, 6);
    petal.scale(1.35, 0.22, 0.55);
    petal.rotateZ(-0.35); // droop outward
    petal.translate(0.24, 0.07, 0);
    petal.rotateY((i / 3) * Math.PI * 2 + 0.4);
    P.push({ g: petal, color: i === 1 ? '#ffe14d' : '#ffd21f' });
    const inner = new THREE.SphereGeometry(0.15, 6, 4);
    inner.scale(1.3, 0.12, 0.45);
    inner.rotateZ(-0.35);
    inner.translate(0.24, 0.1, 0);
    inner.rotateY((i / 3) * Math.PI * 2 + 0.4);
    P.push({ g: inner, color: '#fff6c8' });
  }
  const g = mergeColored(P);
  bakeVertexAO(g, { strength: 0.35 });
  return g;
}

const GIFT = 1.0; // gift box edge (m)
function giftRibbonGeometry() {
  // ribbon cross over the top and down the sides + a bow; drawn untinted (gold)
  const P = [];
  const w = 0.2;
  const e = GIFT + 0.03;
  P.push({ g: new THREE.BoxGeometry(w, e, e), color: '#ffd21f' });
  P.push({ g: new THREE.BoxGeometry(e, e, w), color: '#ffd21f' });
  for (const s of [-1, 1]) {
    const loop = new THREE.TorusGeometry(0.15, 0.05, 6, 12);
    loop.scale(1, 0.75, 1);
    loop.rotateZ(0.55 * s);
    loop.translate(0.15 * s, GIFT / 2 + 0.13, 0);
    P.push({ g: loop, color: '#ffd21f' });
    const tail = new THREE.BoxGeometry(0.08, 0.03, 0.22);
    tail.rotateY(0.5 * s);
    tail.translate(0.06 * s, GIFT / 2 + 0.03, 0.14 * s);
    P.push({ g: tail, color: '#ff8c1a' });
  }
  const knot = new THREE.SphereGeometry(0.075, 8, 6);
  knot.translate(0, GIFT / 2 + 0.07, 0);
  P.push({ g: knot, color: '#ff8c1a' });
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
uniform float uLift;
varying vec4 vColor;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  // sit puffs on top of their emit point instead of half-sunk in the road (hard cut line)
  mv.y += aSize * uLift;
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * uScale / max(0.2, -mv.z);
  if (aSize <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`;
const P_FRAG = /* glsl */ `
uniform float uSoft;
uniform float uToon;
varying vec4 vColor;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float d = dot(c, c);
  if (d > 1.0) discard;
  float soft = pow(1.0 - d, uSoft);
  // toon puff: crisp edge + two flat bands (lit upper-left, shaded lower-right)
  float crisp = 1.0 - smoothstep(0.82, 1.0, d);
  float l = dot(c, vec2(-0.7071, -0.7071));
  float band = l > 0.3 && d < 0.55 ? 1.12 : (l < -0.35 ? 0.82 : 1.0);
  float a = mix(soft, crisp, uToon);
  vec3 col = vColor.rgb * mix(1.0, band, uToon);
  gl_FragColor = vec4(col, vColor.a * a);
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
    uniforms: { uScale: { value: 400 }, uLift: { value: additive ? 0 : 0.42 }, uSoft: { value: additive ? 1.6 : 1.2 }, uToon: { value: additive ? 0 : 1 } },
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
    toon: !additive,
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

// REALISTIC mode (REALISM.md 3.8): soft, translucent, greyer, slowly growing smoke instead of
// solid cartoon puffs (small flying grit particles are left alone)
function realSmoke(o) {
  const s0 = o.s0 ?? 0.5;
  if (s0 < 0.15 && o.s1 === undefined) return o;
  const c0 = o.c0 || [1, 1, 1];
  const grey = (c, k) => {
    const l = c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
    return [l + (c[0] - l) * k, l + (c[1] - l) * k, l + (c[2] - l) * k];
  };
  const c1 = o.c1 || c0;
  return {
    ...o,
    s0: s0 * 0.8,
    s1: Math.max(o.s1 ?? s0, s0 * 2.6),
    ttl: (o.ttl || 1) * 1.7,
    c0: grey(c0, 0.35).map((v) => v * 0.82),
    c1: grey(c1, 0.3).map((v) => v * 0.7),
    a: (o.a ?? 1) * 0.38,
    drag: (o.drag ?? 1) * 0.8,
    vy: (o.vy || 0) * 0.7,
  };
}

/** Emit one particle. o: {x,y,z,vx,vy,vz,ttl,s0,s1,c0:[r,g,b],c1,a,drag,grav} (sRGB 0..1). */
function emit(S, o) {
  if (S.real && S.toon) o = realSmoke(o);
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
    // toon puffs stay solid and pop away by shrinking (a slow alpha fade made big
    // see-through grey "soap bubbles"); additive sparks/fire keep the alpha fade
    size[i] = lerp(S.s0[i], S.s1[i], t) * (S.toon && t > 0.7 ? (1 - t) / 0.3 : 1);
    col[i * 4] = lerp(S.c0[i * 3], S.c1[i * 3], t);
    col[i * 4 + 1] = lerp(S.c0[i * 3 + 1], S.c1[i * 3 + 1], t);
    col[i * 4 + 2] = lerp(S.c0[i * 3 + 2], S.c1[i * 3 + 2], t);
    col[i * 4 + 3] = S.a0[i] * Math.min(1, t * 10) * (S.toon ? 1 - t * t * t : 1 - t);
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
  return { mesh, geo, mat, pa, ca, maxSeg, limit: maxSeg, cursor: 0, real: false };
}

function addSkid(K, ax, ay, az, bx, by, bz, half, alpha, alphaPrev) {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const nx = (-dz / len) * half;
  const nz = (dx / len) * half;
  const s = K.cursor;
  K.cursor = (K.cursor + 1) % K.limit;
  const p = K.pa.array;
  const c = K.ca.array;
  const v = s * 4;
  p.set([ax - nx, ay, az - nz, ax + nx, ay, az + nz, bx - nx, by, bz - nz, bx + nx, by, bz + nz], v * 3);
  const r = K.real ? 0.015 : 0.05;
  if (K.real) {
    // real rubber: a touch wider and darker, fading in/out along the stroke
    alpha = Math.min(1, alpha * 1.35);
    alphaPrev = Math.min(1, alphaPrev * 1.35);
  }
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
varying vec3 vVN;
void main() {
  mat4 m = modelMatrix * instanceMatrix;
  vec4 wp = m * vec4(position, 1.0);
  vW = wp.xyz;
  vN = normalize(mat3(m) * normal);
  vVN = normalize(mat3(viewMatrix) * vN);
  vV = normalize(cameraPosition - wp.xyz);
  vAlpha = aAlpha;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;
const SH_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uColor;
uniform vec3 uInk;
varying float vAlpha;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
varying vec3 vVN;
void main() {
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  // toon bubble: faint fill, one hard rim band, a thin ink edge at the silhouette
  float rim = smoothstep(0.58, 0.64, f);
  float edge = smoothstep(0.9, 0.95, f);
  float ripple = step(0.93, fract(vW.y * 1.6 - uTime * 0.9)) * (1.0 - rim) * 0.18;
  vec2 n = normalize(vVN).xy;
  // shine: a big soft-cornered window highlight + a small dot (upper-left), cartoon style
  float s1 = 1.0 - smoothstep(0.13, 0.16, length((n - vec2(-0.38, 0.46)) * vec2(1.0, 1.6)));
  float s2 = 1.0 - smoothstep(0.05, 0.07, length(n - vec2(-0.14, 0.66)));
  float shine = max(s1, s2);
  vec3 col = mix(uColor, vec3(1.0), shine * 0.9 + rim * 0.25);
  col = mix(col, uInk, edge * 0.6);
  float a = (0.12 + rim * 0.5 + ripple + shine * 0.75 + edge * 0.3) * vAlpha;
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
  #include <colorspace_fragment>
}`;

// ---------------------------------------------------------------------------------------

/**
 * @param {THREE.Scene} scene
 * @param {{track?: any, quality?: 'low'|'medium'|'high', autoEvents?: boolean}} [opts]
 */
export function createFx(scene, opts = {}) {
  const track = opts.track || null;
  // off-road dust tint per theme: warm sand (lake), lavender regolith (moon), violet haze (city)
  const themeId = track?.def?.theme || track?.theme || track?.id || 'lake';
  const dustC0 = themeId === 'moon' ? [0.93, 0.92, 1] : themeId === 'city' ? [0.82, 0.74, 1] : [0.97, 0.91, 0.78];
  const dustC1 = themeId === 'moon' ? [0.8, 0.78, 0.92] : themeId === 'city' ? [0.62, 0.52, 0.9] : [0.9, 0.83, 0.68];
  let quality = opts.quality || 'medium';
  let autoEvents = opts.autoEvents !== false;
  let playerId = opts.playerId ?? null;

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
  const outlined = []; // meshes with toon outlines (hidden on 'low')

  // --- comic layer (words, coins, confetti, puffs, stars, speed lines) ---
  const comicBase = createComic(group, null, { quality });
  let realMode = false;
  let fxReady = false; // set once the realistic streak buffers exist
  // realistic mode: no words / coins / dizzy stars / cartoon puffs; puffs become soft smoke, the
  // finish confetti stays, speed lines are replaced by the camera-space streaks below
  const comic = {
    ...comicBase,
    burst: (...a) => (realMode ? undefined : comicBase.burst(...a)),
    coinRain: (...a) => (realMode ? undefined : comicBase.coinRain(...a)),
    dizzy: (...a) => (realMode ? undefined : comicBase.dizzy(...a)),
    starBurst: (...a) => (realMode ? undefined : comicBase.starBurst?.(...a)), // cartoon only
    speedLines: (b) => comicBase.speedLines(realMode ? 0 : b),
    confetti: (p, o = {}) => (realMode && (o.count ?? 0) < 30 ? undefined : comicBase.confetti(p, o)),
    dust: (p, o = {}) => {
      if (!realMode) return comicBase.dust(p, o);
      const pos = p && p.x !== undefined ? p : { x: 0, y: 0, z: 0 };
      const cols = o.colors || [o.color || '#d8d0c0'];
      const cnt = Math.max(1, Math.round((o.count ?? 4) * 0.6 * smoke.budget));
      for (let i = 0; i < cnt; i++) {
        const cc = new THREE.Color(cols[i % cols.length]);
        const sp = o.speed ?? 1.2;
        emit(smoke, {
          x: pos.x + rs(o.spread ?? 0.4), y: (pos.y ?? 0) + 0.1 + rnd() * 0.2, z: pos.z + rs(o.spread ?? 0.4),
          vx: (o.vx ?? 0) + rs(sp), vy: (o.rise ?? 1) * (0.4 + rnd() * 0.6), vz: (o.vz ?? 0) + rs(sp),
          ttl: (o.life ?? 0.6) * (0.8 + rnd() * 0.5), s0: (o.size ?? 0.5) * 0.9, s1: (o.size ?? 0.5) * 2.2,
          c0: [cc.r, cc.g, cc.b], a: 0.8, drag: 1.5,
        });
      }
    },
  };

  // --- item boxes: wobbling gift boxes (tinted per box) + gold ribbon + floating "?" coin ---
  const GIFT_COLORS = ['#ff4d6d', '#38b6ff', '#3ddc84', '#a66cff', '#ff8c1a', '#ff2fb4'].map((c) => new THREE.Color(c));
  const giftGeo = new THREE.BoxGeometry(GIFT, GIFT, GIFT, 1, 1, 1);
  bakeVertexAO(giftGeo, { strength: 0.3 });
  const boxes = instanced(giftGeo, makeToonMaterial({ vertexColors: true, rim: 0.3 }), MAX_BOXES, 'itemBoxes');
  boxes.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BOXES * 3), 3);
  outlined.push(...addOutline(boxes, { thickness: 0.035 }));
  const ribbons = instanced(giftRibbonGeometry(), makeToonMaterial({ vertexColors: true, rim: 0.4 }), MAX_BOXES, 'itemRibbons');
  const coinGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.08, 20);
  {
    // side faces sample the solid-gold corner of the coin texture
    const uv = coinGeo.attributes.uv;
    const side = coinGeo.groups[0];
    for (let i = side.start; i < side.start + side.count; i++) uv.setXY(coinGeo.index.getX(i), 0.03, 0.97);
    coinGeo.clearGroups();
    coinGeo.rotateX(Math.PI / 2);
  }
  const coinTex = keep(coinTexture());
  const coins = instanced(
    coinGeo,
    makeToonMaterial({ map: coinTex, color: coinTex ? 0xffffff : PALETTE.fx.coin, emissive: '#3a2400', emissiveIntensity: 0.5, rim: 0.45 }),
    MAX_BOXES,
    'itemCoins',
  );
  const boxAnim = new Map(); // id -> {active, scale, phase}

  // --- rockets + flames ---
  const rockets = instanced(rocketGeometry(), makeToonMaterial({ vertexColors: true, rim: 0.4 }), MAX_ROCKETS, 'rockets');
  outlined.push(...addOutline(rockets, { thickness: 0.025 }));
  const flames = instanced(
    flameGeometry(),
    new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    MAX_ROCKETS + MAX_KARTS,
    'flames',
  );
  flames.renderOrder = 3;
  const rocketPuff = new Map(); // id -> puff accumulator

  // --- oil puddles (ground decal) + banana peels ---
  const oilTex = keep(oilTexture());
  const oilMat = makeToonMaterial({ map: oilTex, color: oilTex ? 0xffffff : '#2a1f3d', transparent: true, rim: 0, shared: false });
  Object.assign(oilMat, { depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const oils = instanced(new THREE.PlaneGeometry(OIL_RADIUS * 2.2, OIL_RADIUS * 2.2).rotateX(-Math.PI / 2), oilMat, MAX_OIL, 'oilSlicks');
  oils.renderOrder = 1;
  const peels = instanced(peelGeometry(), makeToonMaterial({ vertexColors: true, rim: 0.35 }), MAX_OIL, 'bananaPeels');
  outlined.push(...addOutline(peels, { thickness: 0.03 }));
  const oilBorn = new Map(); // id -> time first seen

  // --- bombs ---
  const bombs = instanced(bombGeometry(), makeToonMaterial({ vertexColors: true, rim: 0.55, rimColor: '#a66cff' }), MAX_BOMBS, 'bombs');
  outlined.push(...addOutline(bombs, { thickness: 0.03 }));

  // --- balls: bouncy orange/cream zigzag ball, rolling + hopping, squash on bounces ---
  const ballTex = keep(ballTexture());
  const balls = instanced(
    new THREE.SphereGeometry(BALL_R, 20, 14),
    makeToonMaterial({ map: ballTex, color: ballTex ? 0xffffff : '#ff8a1c', rim: 0.45, rimColor: '#fff3d6', shared: false }),
    MAX_BALLS,
    'balls',
  );
  outlined.push(...addOutline(balls, { thickness: 0.035 }));
  const blobTex = keep(blobTexture());
  const ballShadows = instanced(
    new THREE.PlaneGeometry(1.5, 1.5).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: blobTex, color: blobTex ? 0xffffff : 0x1b1030, transparent: true, opacity: blobTex ? 1 : 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    MAX_BALLS,
    'ballShadows',
  );
  ballShadows.renderOrder = 1;
  const ballState = new Map(); // id -> {q, dist, x, z, squash, nx, nz, seen, puffT}
  const _bq = new THREE.Quaternion();
  const _bAxis = new THREE.Vector3();
  const _bS = new THREE.Matrix4();
  const _bR = new THREE.Matrix4();

  // --- dust rings on reset landings (and RAM / bounce landings when nobody else draws one) ---
  const dustRingTex = keep(dustRingTexture());
  const ringGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const ringAlpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX_RINGS), 1);
  ringGeo.setAttribute('aAlpha', ringAlpha);
  const dustRingMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: dustRingTex }, uColor: { value: new THREE.Color() } },
    vertexShader: `attribute float aAlpha; varying vec2 vUv; varying float vA;
      void main() { vUv = uv; vA = aAlpha; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D uMap; uniform vec3 uColor; varying vec2 vUv; varying float vA;
      void main() { float a = ${dustRingTex ? 'texture2D(uMap, vUv).a' : 'smoothstep(0.55, 0.75, length(vUv - 0.5) * 2.0) * (1.0 - smoothstep(0.85, 1.0, length(vUv - 0.5) * 2.0))'} * vA;
        if (a < 0.02) discard; gl_FragColor = vec4(uColor, a);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const dustRings = instanced(ringGeo, dustRingMat, MAX_RINGS, 'dustRings');
  dustRings.renderOrder = 2;
  const ringPool = Array.from({ length: MAX_RINGS }, () => ({ t: 1, ttl: 0.5, x: 0, y: 0, z: 0, r: 2 }));
  let ringCursor = 0;
  const dustRGB = new THREE.Color().setRGB(dustC0[0], dustC0[1], dustC0[2]);
  dustRingMat.uniforms.uColor.value.copy(dustRGB).lerp(new THREE.Color('#fffaf0'), 0.4);

  // --- shields: toon bubble with shine ---
  const shieldGeo = new THREE.IcosahedronGeometry(1, 3);
  const shieldAlpha = new THREE.InstancedBufferAttribute(new Float32Array(MAX_KARTS), 1);
  shieldGeo.setAttribute('aAlpha', shieldAlpha);
  const shieldMat = new THREE.ShaderMaterial({
    vertexShader: SH_VERT,
    fragmentShader: SH_FRAG,
    uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color('#61e8ff') }, uInk: { value: new THREE.Color(INK) } },
    transparent: true,
    depthWrite: false,
  });
  const shields = instanced(shieldGeo, shieldMat, MAX_KARTS, 'shields');
  shields.renderOrder = 4;

  // --- explosions: short additive flash + ground shockwave (the cartoon body is comic puffs) ---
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
  const kartFx = []; // per kart: {smokeAcc, dustAcc, exAcc, air, placeT, bonkT, puffT}

  let prevSnap = null;
  let curSnap = null;
  let lastTick = -1;
  let lastNow = 0;
  let time = 0;
  let goSeenAt = -1; // time of the GO (for overtake grace period)
  let boingT = -9; // last BOING word (rate limit)
  const resetSeen = new Set(); // reset_start + reset_lift arrive together: one puff
  const kartPos = []; // interpolated kart poses this frame [{x,y,z,h,k}]

  function setQuality(level) {
    quality = level;
    smoke.budget = fire.budget = level === 'low' ? 0.45 : level === 'high' ? 1.2 : 1;
    if (fxReady) applyRealLimits();
    for (const o of outlined) o.visible = level !== 'low';
    comic.setQuality(level);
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
  const isPlayer = (id) => id != null && id === (playerId ?? 0);
  const player = () => kartPos[playerId ?? 0] || null;
  function nearPlayer(x, z, r = 45) {
    const p = player();
    return !p || (p.x - x) ** 2 + (p.z - z) ** 2 < r * r;
  }
  function kfx(id) {
    return kartFx[id] || (kartFx[id] = { smokeAcc: 0, dustAcc: 0, exAcc: 0, air: false, placeT: -9, bonkT: -9, puffT: -9 });
  }

  function spawnBlast(x, y, z, radius, tint = [1, 0.55, 0.18], ttl = 0.35) {
    const b = blastPool[blastCursor];
    blastCursor = (blastCursor + 1) % MAX_BLASTS;
    Object.assign(b, { t: 0, ttl, x, y, z, r: radius, tint });
  }

  /** Landing dust: expanding ground ring + a circle of puffs rolling outwards. */
  function dustRing(x, y, z, radius = 2.4) {
    if (realMode) {
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 + rs(0.2);
        emit(smoke, { x: x + Math.cos(a) * 0.8, y: y + 0.15, z: z + Math.sin(a) * 0.8, vx: Math.cos(a) * 3.2, vy: 0.5 + rnd() * 0.5, vz: Math.sin(a) * 3.2, ttl: 0.8, s0: 0.3, s1: 0.9, c0: dustC0, a: 0.8, drag: 2 });
      }
      return;
    }
    const r = ringPool[ringCursor];
    ringCursor = (ringCursor + 1) % MAX_RINGS;
    Object.assign(r, { t: 0, ttl: 0.55, x, y, z, r: radius });
    const nP = Math.max(6, n(10));
    for (let i = 0; i < nP; i++) {
      const a = (i / nP) * Math.PI * 2 + rs(0.2);
      comic.dust({ x: x + Math.cos(a) * 0.9, y: y + 0.12, z: z + Math.sin(a) * 0.9 }, { count: 1, colors: [dustTint, '#fffaf0'], size: 0.42, spread: 0.1, rise: 0.35, speed: 0.4, life: 0.55, vx: Math.cos(a) * 4.5, vz: Math.sin(a) * 4.5 });
    }
  }
  const dustTint = '#' + dustRGB.getHexString();

  // big cartoon explosion: flash, ring, fire puffs that pop + deflate, grey smoke puffs, sparks
  const FIRE_PUFFS = ['#fff27a', '#ffd21f', '#ff8c1a', '#ff4d2e'];
  const SMOKE_PUFFS = ['#8c88a3', '#a7a2bb', '#6f6a86'];
  function explosion(x, y, z, radius = BOMB_BLAST_RADIUS) {
    spawnBlast(x, y + 0.6, z, radius * 0.4);
    comic.dust({ x, y: y + 0.3, z }, { count: 9, colors: FIRE_PUFFS, size: radius * 0.42, spread: radius * 0.3, rise: 2.2, speed: radius * 0.9, life: 0.55 });
    comic.dust({ x, y: y + 0.5, z }, { count: 7, colors: SMOKE_PUFFS, size: radius * 0.32, spread: radius * 0.35, rise: 3.2, speed: radius * 0.5, life: 1.1 });
    comic.dust({ x, y, z }, { count: 8, color: PALETTE.fx.dust, size: 0.5, spread: radius * 0.5, rise: 0.6, speed: radius * 1.6, life: 0.6 });
    for (let i = 0; i < n(30); i++) {
      // sparks / debris
      const a = rnd() * Math.PI * 2;
      const sp = 6 + rnd() * 10;
      emit(fire, { x, y: y + 0.5, z, vx: Math.cos(a) * sp, vy: 4 + rnd() * 7, vz: Math.sin(a) * sp, ttl: 0.6 + rnd() * 0.6, s0: 0.26, s1: 0.1, c0: [1, 0.9, 0.4], c1: [1, 0.35, 0.1], a: 1, drag: 0.6, grav: 14 });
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
    // the player's burst stays compact: it is left behind in world space while the kart
    // shoots off, and the lagging chase camera would fly straight through a big one
    const me = isPlayer(k.id);
    for (let i = 0; i < n(big ? 30 : 12); i++) {
      const sp = me ? 2 + rnd() * 3 : 4 + rnd() * 6;
      emit(fire, { x: p.x, y: p.y, z: p.z, vx: -c * sp + rs(1.5) + k.vx, vy: rs(1) + 0.5, vz: -s * sp + rs(1.5) + k.vz, ttl: me ? 0.15 + rnd() * 0.15 : 0.25 + rnd() * 0.3, s0: me ? 0.5 : 0.7, s1: me ? 0.9 : 1.4, c0: [1, 0.85, 0.5], c1: [0.8, 0.15, 0.02], a: 1, drag: 4 });
    }
    if (big) {
      if (!me) spawnBlast(p.x, p.y, p.z, 0.9, [0.6, 0.45, 1]);
      comic.dust(p, { count: 5, colors: ['#ffffff', '#fff27a', '#bff6ff'], size: 0.45, spread: 0.3, rise: 0.8, speed: 2, life: 0.5, vx: -c * 3 + k.vx * 0.5, vz: -s * 3 + k.vz * 0.5 });
    }
  }

  const dustAt = (k, count = 4, size = 0.4, color = PALETTE.fx.dust) => {
    const o = REAR_WHEEL_OFFSETS[rnd() < 0.5 ? 0 : 1];
    const p = local(k, o.x - 0.1, 0.1, o.z);
    comic.dust(p, { count, color, size, spread: 0.4, rise: 1, speed: 1.2, life: 0.55, vx: k.vx * 0.3, vz: k.vz * 0.3 });
  };

  // ---------------- events ----------------
  function handleEvent(e) {
    if (!e) return;
    const k = e.kartId != null ? kartById(e.kartId) : null;
    switch (e.type) {
      case 'countdown':
        if (e.n === 0) {
          goSeenAt = time;
          const p = player();
          if (p) comic.burst('GM', local(p, 6, 0.4, 0), null, { size: 1.2 });
        }
        break;
      case 'item_pickup': {
        const b = curSnap?.boxes?.find((bx) => bx.id === e.boxId);
        const at = b || k;
        if (at) {
          const y = (at.y ?? k?.y ?? 0) + 1.1;
          sparkle(at.x, y, at.z, 22, [[1, 0.85, 0.2], [0.4, 0.9, 1], [1, 0.4, 0.7], [0.5, 1, 0.5]], 5, 0.35);
          if (isPlayer(e.kartId) || nearPlayer(at.x, at.z, 25)) comic.confetti({ x: at.x, y: y - 1.5, z: at.z }, { count: 16, spread: 2.2, up: 4 });
          if (isPlayer(e.kartId)) comic.starBurst?.({ x: at.x, y, z: at.z }, { count: 6, speed: 3.4, size: 1.8, life: 0.5 });
        }
        break;
      }
      case 'rocket_fire':
        if (k) {
          const p = local(k, 0.3, 0.7, 0);
          comic.dust(p, { count: 6, colors: ['#ffffff', '#f3e3c3'], size: 0.5, spread: 0.4, rise: 1.2, speed: 1.6, life: 0.7 });
        }
        break;
      case 'oil_drop':
      case 'bomb_drop': {
        const y = groundY(e.x, e.z, null, k?.y ?? 0);
        const dark = e.type === 'oil_drop';
        for (let i = 0; i < n(12); i++)
          emit(smoke, { x: e.x + rs(0.5), y: y + 0.3, z: e.z + rs(0.5), vx: rs(3), vy: 1 + rnd() * 2, vz: rs(3), ttl: 0.5 + rnd() * 0.3, s0: dark ? 0.35 : 0.5, s1: 0.2, c0: dark ? [0.17, 0.12, 0.24] : [0.95, 0.89, 0.76], a: 0.95, grav: 9, drag: 1 });
        comic.dust({ x: e.x, y, z: e.z }, { count: 3, size: 0.35, spread: 0.5, rise: 0.6, life: 0.4 });
        break;
      }
      case 'turbo':
        if (k) {
          exhaustBurst(k, true);
          if (isPlayer(e.kartId) || nearPlayer(k.x, k.z, 30)) comic.burst('TO THE MOON', k, null, { lift: 2.0, size: isPlayer(e.kartId) ? 1.1 : 0.8 });
        }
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
          comic.burst('HODL!', k);
        }
        break;
      case 'hit':
        if (k) {
          if (e.cause === 'rocket') {
            explosion(k.x, k.y, k.z, 2.6);
            comic.burst('POW', k);
            comic.starBurst?.({ x: k.x, y: k.y + 0.9, z: k.z }, { count: 10, speed: 5.5 });
          } else if (e.cause === 'ball' || e.cause === 'skill') {
            // ball_hit / skills-fx draw their own burst
          } else if (e.cause === 'trap') {
            comic.dust({ x: k.x, y: k.y + 0.3, z: k.z }, { count: 6, colors: ['#d8ff7a', '#a66cff'], size: 0.4, spread: 0.6, rise: 1, life: 0.5 });
            if (isPlayer(e.kartId) || nearPlayer(k.x, k.z, 30)) comic.burst('SPLAT', k, null, { size: 0.95 });
          } else if (e.cause !== 'bomb') {
            sparkle(k.x, k.y + 0.6, k.z, 16, [[1, 0.7, 0.2]], 5, 0.25);
            comic.burst('BONK!', k, null, { size: 0.85 });
            comic.starBurst?.({ x: k.x, y: k.y + 0.9, z: k.z }, { count: 7 });
          }
          comic.dizzy(e.kartId, { x: k.x, y: k.y + 1.55, z: k.z }, 0.6);
        }
        break;
      case 'oil_spin':
        if (k) {
          for (let i = 0; i < n(16); i++)
            emit(smoke, { x: k.x + rs(0.8), y: k.y + 0.2, z: k.z + rs(0.8), vx: rs(2.5), vy: 0.5 + rnd(), vz: rs(2.5), ttl: 0.6 + rnd() * 0.4, s0: 0.5, s1: 1.3, c0: [0.98, 0.97, 1], a: 0.8, drag: 2 });
          comic.burst('REKT', k);
          comic.dizzy(e.kartId, { x: k.x, y: k.y + 1.55, z: k.z }, 0.6);
        }
        break;
      case 'bomb_explode': {
        const it = (curSnap?.items || []).find((i) => i.type === 'bomb' && Math.abs(i.x - e.x) < 0.01 && Math.abs(i.z - e.z) < 0.01);
        const y = groundY(e.x, e.z, it?.trackIndex);
        explosion(e.x, y, e.z, BOMB_BLAST_RADIUS);
        comic.burst('BOOM', { x: e.x, y: y + 0.6, z: e.z }, null, { size: 1.3 });
        comic.starBurst?.({ x: e.x, y: y + 0.8, z: e.z }, { count: 12, speed: 7, size: 3.4 });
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
        if (e.impulse > 5) comic.dust({ x, y: a.y + 0.2, z }, { count: 4, size: 0.4, spread: 0.3, rise: 1, life: 0.45 });
        const who = isPlayer(e.a) ? e.a : isPlayer(e.b) ? e.b : null;
        if (who != null && e.impulse > 7) {
          const f = kfx(who);
          if (time - f.bonkT > 1.5) {
            f.bonkT = time;
            comic.burst('BONK!', { x, y: a.y, z }, null, { size: 0.8 });
            comic.starBurst?.({ x, y: a.y + 0.6, z }, { count: 5, speed: 3.5, size: 1.8, life: 0.45 });
          }
        }
        break;
      }
      case 'overtake':
        if (k && (isPlayer(e.kartId) || nearPlayer(k.x, k.z, 40))) {
          // effects are world-fixed: drop them ~0.3 s ahead so the kart drives through them
          const ahead = local(k, Math.min(12, Math.hypot(k.vx, k.vz) * 0.3), 0, 0);
          comic.coinRain(ahead, { count: isPlayer(e.kartId) ? 24 : 12 });
          if (isPlayer(e.kartId)) comic.burst(e.place === 1 ? 'WAGMI' : 'ZOOM', ahead, null, { size: 0.9 });
        }
        break;
      case 'finish':
        if (k) {
          const me = isPlayer(e.kartId);
          const rank = e.rank ?? k.k?.place ?? 9;
          // karts cross the line at ~30 m/s and the celebration is world-fixed: put it ~0.8 s
          // down the road so the finisher (and the chase/orbit camera) runs into it
          const sp = Math.hypot(k.vx, k.vz);
          const ahead = local(k, Math.min(28, sp * 0.8), 0, 0);
          if (me || rank <= 3) comic.confetti(ahead, { count: me ? 90 : 40, spread: me ? 6 : 3.5, up: me ? 8 : 6 });
          if (me) {
            comic.burst(rank <= 3 ? 'WAGMI' : rank >= 7 ? 'NGMI' : 'GM', local(k, Math.min(34, sp * 1.0), 0.2, -1.5), null, { size: 1.5, life: 2.4, lift: 1.4 });
            if (rank <= 3) comic.coinRain(ahead, { count: 30 });
          }
        }
        break;
      case 'lap':
        // the player's new lap (lap 1 = the start line right after GO: GM covers that)
        if (k && isPlayer(e.kartId) && e.lap >= 2) {
          const laps = curSnap?.laps ?? 3;
          const fin = e.lap >= laps;
          comic.burst(fin ? 'FINAL LAP!' : `LAP ${e.lap}`, local(k, 5, 0.6, 0), null, { burstColor: fin ? '#ff3d6e' : '#3dd6ff', size: fin ? 1.15 : 0.95, life: 1.3 });
          if (fin) comic.confetti(k, { count: 24, spread: 2.5, up: 4 });
        }
        break;
      // ---- round 3 (ROUND3.md 3, 4.5, 5.1) ----
      case 'ball_throw':
        if (k) {
          const dir = e.backward ? -1 : 1;
          const p = local(k, 1.6 * dir, 0.6, 0);
          comic.dust(p, { count: 4, colors: ['#ffffff', '#fff3d6'], size: 0.38, spread: 0.3, rise: 0.6, speed: 1.4, life: 0.4, vx: k.vx * 0.6, vz: k.vz * 0.6 });
          sparkle(p.x, p.y, p.z, 8, [[1, 0.6, 0.15], [1, 0.95, 0.8]], 3, 0.2);
        }
        break;
      case 'ball_bounce': {
        const b = ballState.get(e.item);
        if (b) {
          b.squash = 1;
          b.wall = true;
        }
        const y = groundY(e.x, e.z, null, 0) + 0.6;
        sparkle(e.x, y, e.z, 6, [[1, 0.95, 0.75], [1, 0.6, 0.15]], 3.5, 0.18);
        comic.dust({ x: e.x, y, z: e.z }, { count: 2, colors: ['#fff3d6'], size: 0.32, spread: 0.2, rise: 0.4, life: 0.35 });
        if (nearPlayer(e.x, e.z, 22) && time - boingT > 1.2) {
          boingT = time;
          comic.burst('BOING', { x: e.x, y: y - 0.6, z: e.z }, null, { size: 0.9, lift: 1.4 });
        }
        break;
      }
      case 'ball_hit': {
        const at = k || { x: e.x, y: groundY(e.x, e.z, null, 0), z: e.z };
        sparkle(at.x, at.y + 0.7, at.z, 22, [[1, 0.6, 0.15], [1, 0.95, 0.8], [1, 0.3, 0.4]], 6, 0.26);
        comic.dust({ x: at.x, y: at.y + 0.5, z: at.z }, { count: 5, colors: ['#ff8a1c', '#fff3d6'], size: 0.42, spread: 0.5, rise: 1.2, speed: 2.5, life: 0.5 });
        if (e.kartId == null || isPlayer(e.kartId) || isPlayer(e.by) || nearPlayer(at.x, at.z, 35)) {
          comic.burst('BONK!', at, null, { size: 1.05 });
          comic.starBurst?.({ x: at.x, y: at.y + 0.8, z: at.z }, { count: 8 });
        }
        if (k) comic.dizzy(e.kartId, { x: k.x, y: k.y + 1.55, z: k.z }, 0.6);
        ballState.delete(e.item);
        break;
      }
      case 'item_pop': {
        const y = groundY(e.x, e.z, null, 0);
        comic.dust({ x: e.x, y: y + 0.4, z: e.z }, { count: 6, colors: ['#fffaf0', '#ffd23f'], size: 0.45, spread: 0.5, rise: 1.2, life: 0.45 });
        sparkle(e.x, y + 0.5, e.z, 12, [[1, 0.9, 0.3], [1, 1, 1]], 4, 0.22);
        if (nearPlayer(e.x, e.z, 25)) comic.burst('POP!', { x: e.x, y, z: e.z }, null, { size: 0.9, lift: 1.2 });
        ballState.delete(e.item);
        break;
      }
      case 'reset_start':
      case 'reset_lift': {
        // the kart is plucked off the track: a pop of dust + sparkles at the old spot
        if (e.type === 'reset_start' && resetSeen.has(`${e.kartId}:${curSnap?.tick}`)) break;
        resetSeen.add(`${e.kartId}:${curSnap?.tick}`);
        if (resetSeen.size > 32) resetSeen.clear();
        const fx0 = e.fromX ?? e.x;
        const fz0 = e.fromZ ?? e.z;
        const fy0 = e.fromY ?? e.y ?? groundY(fx0, fz0, null, 0);
        if (fx0 != null && fz0 != null) {
          comic.dust({ x: fx0, y: fy0 + 0.4, z: fz0 }, { count: 7, colors: ['#fffaf0', dustTint], size: 0.5, spread: 0.7, rise: 1.6, speed: 1.6, life: 0.6 });
          sparkle(fx0, fy0 + 0.8, fz0, 14, [[1, 1, 1], [1, 0.9, 0.4]], 4, 0.25);
        }
        wheelState[e.kartId] = null;
        break;
      }
      case 'reset_drop':
        if (e.x != null) sparkle(e.x, (e.y ?? 0) + 0.6, e.z, 10, [[0.6, 0.95, 1], [1, 1, 1]], 2.5, 0.22);
        break;
      case 'reset_land': {
        const y = k ? k.y : groundY(e.x, e.z, null, 0);
        dustRing(e.x ?? k?.x, y, e.z ?? k?.z, 2.6);
        break;
      }
      case 'brake_skid':
        if (k) kfx(e.kartId).skidT = time;
        break;
      case 'hop':
        if (k) dustAt(k, 2, 0.3, PALETTE.fx.dust);
        break;
      case 'skill_land':
        if (k || e.x != null) dustRing(e.x ?? k.x, k ? k.y : groundY(e.x, e.z, null, 0), e.z ?? k.z, 3.2);
        break;
      case 'skill_steal':
        if ((isPlayer(e.kartId) || isPlayer(e.from)) && k) comic.burst('YOINK!', k, null, { size: 1 });
        break;
      case 'skill_use':
        // generic flash when no skills-fx module draws the hero's flavour visual
        if (k && !opts.skillFx) {
          sparkle(k.x, k.y + 0.9, k.z, 18, [[1, 0.85, 0.2], [0.5, 0.95, 1], [1, 0.4, 0.8]], 4.5, 0.3);
          comic.dust({ x: k.x, y: k.y + 0.4, z: k.z }, { count: 4, colors: ['#fffaf0', '#ffd23f'], size: 0.4, spread: 0.6, rise: 1, life: 0.4 });
        }
        break;
      case 'skill_hit':
        if (k && !opts.skillFx) {
          sparkle(k.x, k.y + 0.6, k.z, 14, [[1, 0.7, 0.2]], 5, 0.24);
          if (isPlayer(e.kartId) || isPlayer(e.by)) comic.burst('POW', k, null, { size: 0.95 });
        }
        break;
      case 'surface':
        if (k && (e.surface === 'grass' || e.surface === 'kerb')) {
          const f = kfx(e.kartId);
          if (time - f.puffT > 0.3) {
            f.puffT = time;
            dustAt(k, e.surface === 'grass' ? 5 : 3, e.surface === 'grass' ? 0.45 : 0.32, e.surface === 'grass' ? '#d9c38f' : PALETTE.fx.dust);
          }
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

  // derived events from consecutive snapshots: overtakes (rank improved), landings
  function deriveEvents(snap, prev) {
    if (!prev || !prev.karts) return;
    const racing = snap.phase == null || snap.phase === 'racing';
    const graceOver = goSeenAt < 0 || time - goSeenAt > 2.5;
    for (const k of snap.karts || []) {
      const pk = prev.karts[k.id];
      if (!pk) continue;
      const f = kfx(k.id);
      if (racing && graceOver && !k.finished && k.place != null && pk.place != null && k.place < pk.place && time - f.placeT > 1.2) {
        f.placeT = time;
        handleEvent({ type: 'overtake', kartId: k.id, place: k.place, synthetic: true });
      }
      if (k.onGround === true && pk.onGround === false && (pk.vy ?? 0) < -2) {
        const kp = kartPos[k.id];
        if (kp) comic.dust({ x: kp.x, y: kp.y + 0.05, z: kp.z }, { count: 6, size: 0.45, spread: 0.9, rise: 0.6, speed: 2.5, life: 0.5 });
      }
    }
  }

  // ---------------- per-frame sync ----------------
  function sync(snap, alpha = 1, prev = null, dt = null) {
    if (!snap) return;
    if (snap.tick !== lastTick) {
      const before = curSnap;
      if (snap !== curSnap) {
        prevSnap = curSnap;
        curSnap = snap;
      }
      lastTick = snap.tick;
      if (opts.playerId == null) {
        const pl = (snap.karts || []).find((k) => k.isPlayer);
        playerId = pl ? pl.id : playerId ?? 0;
      }
      updateKartPoses(snap, prevSnap, 1);
      if (autoEvents && snap.events) for (const e of snap.events) handleEvent(e);
      deriveEvents(snap, before && before.tick < snap.tick ? before : null);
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
    comic.update(dt);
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
        a = { active: b.active, scale: b.active ? 1 : 0, phase: b.id * 0.77, pop: 0 };
        boxAnim.set(b.id, a);
      }
      if (a.active && !b.active) {
        // picked up: paper bits + gift "pop"
        sparkle(b.x, (b.y ?? 0) + 1.1, b.z, 14, [[1, 0.85, 0.3], [1, 1, 1]], 4, 0.25);
        comic.dust({ x: b.x, y: (b.y ?? 0) + 0.8, z: b.z }, { count: 4, color: '#fffaf0', size: 0.4, spread: 0.5, rise: 1.2, life: 0.45 });
        a.pop = 1;
      }
      if (!a.active && b.active) a.pop = 0;
      a.active = b.active;
      const target = b.active ? 1 : 0;
      a.scale += (target - a.scale) * Math.min(1, dt * (b.active ? 6 : 14));
      a.pop = Math.max(0, a.pop - dt * 5);
      // squash & stretch wobble + bounce + rocking tilt
      const w = time * 4.2 + a.phase;
      const sq = Math.sin(w);
      const base = a.scale < 0.02 ? 0 : a.scale * (1 + a.pop * 0.35);
      const sy = base * (1 + 0.08 * sq);
      const sxz = base * (1 - 0.045 * sq);
      const bounce = Math.abs(Math.sin(w * 0.5)) * 0.16;
      const y = (b.y ?? 0) + 0.55 + GIFT / 2 * sy + bounce;
      const yaw = time * 0.8 + a.phase;
      const tilt = Math.sin(w * 0.5) * 0.12;
      setM(boxes, i, b.x, y, b.z, tilt, yaw, tilt * 0.6, sxz, sy, sxz);
      setM(ribbons, i, b.x, y, b.z, tilt, yaw, tilt * 0.6, sxz, sy, sxz);
      boxes.setColorAt(i, GIFT_COLORS[((b.id % GIFT_COLORS.length) + GIFT_COLORS.length) % GIFT_COLORS.length]);
      const cs = a.scale < 0.02 ? 0 : a.scale;
      setM(coins, i, b.x, y + (GIFT / 2) * sy + 0.55 + Math.sin(time * 3 + a.phase) * 0.08, b.z, 0, -time * 2.6 + a.phase, 0, cs * 1.2);
      i++;
    }
    boxes.count = ribbons.count = coins.count = i;
    boxes.instanceMatrix.needsUpdate = ribbons.instanceMatrix.needsUpdate = coins.instanceMatrix.needsUpdate = true;
    if (boxes.instanceColor) boxes.instanceColor.needsUpdate = true;
  }

  function syncItems(snap, p, alpha, dt) {
    const prevById = new Map();
    for (const it of p?.items || []) prevById.set(it.id, it);
    let nr = 0;
    let no = 0;
    let nb = 0;
    let nf = 0;
    const seenOil = new Set();
    const seenRocket = new Set();
    const seenBall = new Set();
    let nballs = 0;
    for (const it of snap.items || []) {
      const pi = prevById.get(it.id) || it;
      const x = lerp(pi.x, it.x, alpha);
      const z = lerp(pi.z, it.z, alpha);
      const gy = groundY(x, z, it.trackIndex);
      if (it.type === 'rocket' && nr < MAX_ROCKETS) {
        seenRocket.add(it.id);
        const h = lerpAngle(pi.heading ?? 0, it.heading ?? 0, alpha);
        const y = gy + 0.75 + Math.sin(time * 9 + it.id) * 0.06;
        // cartoon wobble instead of a full barrel roll, so the face stays readable
        setM(rockets, nr++, x, y, z, Math.sin(time * 7 + it.id) * 0.35, -h, Math.sin(time * 5 + it.id) * 0.08, 1.1);
        // exhaust flame + puffy cartoon smoke trail
        const c = Math.cos(h);
        const s = Math.sin(h);
        const tx = x - c * 0.5;
        const tz = z - s * 0.5;
        if (nf < flames.instanceMatrix.count) setM(flames, nf++, tx, y, tz, 0, -h, 0, 0.8 + rnd() * 0.5, 0.3, 0.3);
        let acc = (rocketPuff.get(it.id) || 0) + dt * 22 * smoke.budget;
        while (acc >= 1) {
          acc -= 1;
          comic.dust({ x: tx + rs(0.1), y: y + rs(0.08), z: tz + rs(0.1) }, { count: 1, colors: ['#ffffff', '#fffaf0', '#f3e3c3'], size: 0.32, spread: 0.05, rise: 0.4, speed: 0.4, life: 0.7 });
        }
        rocketPuff.set(it.id, acc);
        for (let j = 0; j < Math.floor(30 * fire.budget * dt + rnd()); j++)
          emit(fire, { x: tx, y, z: tz, vx: -c * 6 + rs(1), vy: rs(1), vz: -s * 6 + rs(1), ttl: 0.12 + rnd() * 0.1, s0: 0.5, s1: 0.2, c0: [1, 0.9, 0.5], c1: [1, 0.3, 0.05], a: 1, drag: 3 });
      } else if (it.type === 'oil' && no < MAX_OIL) {
        seenOil.add(it.id);
        if (!oilBorn.has(it.id)) oilBorn.set(it.id, time);
        const age = time - oilBorn.get(it.id);
        const grow = Math.min(1, age / 0.35);
        const sc = 0.3 + 0.7 * easeOutBack(grow);
        const fade = it.ttl != null && it.ttl < 60 ? Math.max(0.05, it.ttl / 60) : 1;
        const yaw = (it.id * 2.399) % (Math.PI * 2);
        setM(oils, no, x, gy + 0.035, z, 0, yaw, 0, sc * fade, 1, sc * fade);
        // banana peel lying in the puddle, with a little "boing" when it lands
        const boing = grow < 1 ? 1 + Math.sin(grow * Math.PI * 3) * 0.25 * (1 - grow) : 1;
        const pc = Math.cos(yaw);
        const ps = Math.sin(yaw);
        setM(peels, no, x + pc * 0.35, gy + 0.02, z - ps * 0.35, 0, yaw * 1.7, 0, 1.4 * sc * fade, 1.4 * sc * fade * boing, 1.4 * sc * fade);
        no++;
      } else if (it.type === 'ball' && nballs < MAX_BALLS) {
        seenBall.add(it.id);
        let b = ballState.get(it.id);
        if (!b) {
          b = { q: new THREE.Quaternion(), dist: 0, x, z, squash: 0, wall: false, nx: 0, nz: 0 };
          ballState.set(it.id, b);
        }
        const dx = x - b.x;
        const dz = z - b.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.0001 && d < 6) {
          // roll: axis = up x direction of travel, angle = distance / radius
          _bAxis.set(dz / d, 0, -dx / d);
          _bq.setFromAxisAngle(_bAxis, d / BALL_R);
          b.q.premultiply(_bq);
          b.dist += d;
          if (b.wall) {
            // squash axis = the direction the ball came from (wall normal-ish)
            b.nx = dx / d;
            b.nz = dz / d;
            b.wall = false;
          }
        }
        b.x = x;
        b.z = z;
        const gyB = it.y != null ? lerp(pi.y ?? it.y, it.y, alpha) : gy;
        // hop arc: |sin| shaped, 0.5 m high per 6 m travelled; a little squash at each touchdown
        const ph = (b.dist / 6) % 1;
        const hop = Math.abs(Math.sin(Math.PI * ph)) * 0.5;
        const touch = Math.max(0, 1 - hop / 0.1);
        if (touch > 0.9 && (b.lastTouch ?? 0) <= 0.9 && nearPlayer(x, z, 30) && rnd() < 0.5)
          comic.dust({ x, y: gyB + 0.05, z }, { count: 1, colors: ['#fff3d6'], size: 0.25, spread: 0.2, rise: 0.2, life: 0.3 });
        b.lastTouch = touch;
        b.squash = Math.max(0, b.squash - dt * 5);
        const sq = Math.max(b.squash, touch * 0.35);
        const wallSq = b.squash > 0 && (b.nx || b.nz);
        // world-space squash: along the contact normal shrink, across it grow
        const along = 1 - 0.32 * sq;
        const across = 1 + 0.2 * sq;
        let ax = 0, ay = 1, az = 0;
        if (wallSq && b.squash > touch * 0.35) {
          ax = b.nx;
          ay = 0;
          az = b.nz;
        }
        const k1 = along - across;
        _bS.set(
          across + k1 * ax * ax, k1 * ax * ay, k1 * ax * az, 0,
          k1 * ay * ax, across + k1 * ay * ay, k1 * ay * az, 0,
          k1 * az * ax, k1 * az * ay, across + k1 * az * az, 0,
          0, 0, 0, 1,
        );
        _bR.makeRotationFromQuaternion(b.q);
        m4.multiplyMatrices(_bS, _bR);
        const cy = gyB + BALL_R * (ay ? along : 1) + hop;
        m4.setPosition(x, cy, z);
        balls.setMatrixAt(nballs, m4);
        const sh = 1 - hop * 0.6;
        setM(ballShadows, nballs, x, gyB + 0.04, z, 0, 0, 0, sh, 1, sh);
        nballs++;
      } else if (it.type === 'bomb' && nb < MAX_BOMBS) {
        const armed = (it.armTicks ?? 0) <= 0;
        const fuse = it.ttl != null ? it.ttl : 90;
        const beat = Math.max(0, Math.sin(time * (fuse < 40 ? 30 : 14)));
        const pulse = armed ? 1 + 0.1 * beat : 1;
        const bounce = Math.abs(Math.sin(time * 7 + it.id)) * (armed ? 0.05 : 0.14);
        const yaw = -(it.heading ?? 0);
        const by = gy + BOMB_R + bounce;
        // squash on the bounce, puff up on the heartbeat
        setM(bombs, nb++, x, by, z, 0, yaw, 0, pulse * (1 + 0.05 * beat), pulse * (1 - 0.06 * (1 - bounce * 6)), pulse);
        // lit fuse spark at the curl's tip (rotated with the bomb)
        const cy = Math.cos(yaw);
        const sy = Math.sin(yaw);
        const fx = x + (FUSE_TIP.x * cy + FUSE_TIP.z * sy) * pulse;
        const fz = z + (-FUSE_TIP.x * sy + FUSE_TIP.z * cy) * pulse;
        const fy = by + FUSE_TIP.y * pulse;
        for (let j = 0; j < Math.floor(45 * fire.budget * dt + rnd()); j++)
          emit(fire, { x: fx, y: fy, z: fz, vx: rs(2.2), vy: 1 + rnd() * 2, vz: rs(2.2), ttl: 0.2 + rnd() * 0.25, s0: 0.18, s1: 0.05, c0: [1, 0.97, 0.6], c1: [1, 0.45, 0.05], a: 1, drag: 1, grav: 6 });
        if (rnd() < 0.6) emit(fire, { x: fx, y: fy, z: fz, ttl: 0.06, s0: 0.55, c0: [1, 0.85, 0.35], a: 1 });
      }
    }
    for (const id of oilBorn.keys()) if (!seenOil.has(id)) oilBorn.delete(id);
    for (const id of rocketPuff.keys()) if (!seenRocket.has(id)) rocketPuff.delete(id);
    for (const id of ballState.keys()) if (!seenBall.has(id)) ballState.delete(id);
    balls.count = ballShadows.count = nballs;
    balls.visible = ballShadows.visible = nballs > 0;
    balls.instanceMatrix.needsUpdate = ballShadows.instanceMatrix.needsUpdate = true;
    rockets.count = nr;
    oils.count = peels.count = no;
    bombs.count = nb;
    rockets.instanceMatrix.needsUpdate = oils.instanceMatrix.needsUpdate = peels.instanceMatrix.needsUpdate = bombs.instanceMatrix.needsUpdate = true;
    flameCursor = nf;
  }
  let flameCursor = 0;

  function syncKarts(snap, dt) {
    let ns = 0;
    let nf = flameCursor;
    let playerBoost = 0;
    for (const k of snap.karts || []) {
      const kp = kartPos[k.id];
      if (!kp) continue;
      const fx = kfx(k.id);
      const speed = k.speed ?? Math.hypot(k.vx || 0, k.vz || 0);
      const c = Math.cos(kp.h);
      const s = Math.sin(kp.h);
      // shield bubble
      if (k.shieldTicks > 0 && ns < MAX_KARTS) {
        const blink = k.shieldTicks < 60 ? (Math.sin(time * 30) > 0 ? 1 : 0.25) : 1;
        const wob = Math.sin(time * 6 + k.id) * 0.04;
        setM(shields, ns, kp.x + c * 0.05, kp.y + 0.6, kp.z + s * 0.05, 0, -kp.h, 0, 1.3 + wob, 1.05 - wob, 1.12 + wob);
        shieldAlpha.array[ns] = blink;
        ns++;
      }
      // dizzy stars while spinning out
      if (k.spinTicks > 0) comic.dizzy(k.id, { x: kp.x, y: kp.y + 1.55, z: kp.z });
      // turbo flame from the exhaust
      if (k.boostTicks > 0) {
        if (isPlayer(k.id)) playerBoost = 1;
        if (nf < flames.instanceMatrix.count) {
          const p = local(kp, EXHAUST_OFFSET.x - 0.02, EXHAUST_OFFSET.y, EXHAUST_OFFSET.z);
          const len = 0.9 + rnd() * 0.5;
          setM(flames, nf++, p.x, p.y, p.z, rnd() * 6, -kp.h, 0, len, 0.22 + rnd() * 0.05, 0.22);
          fx.exAcc += 70 * fire.budget * dt;
          // the player's trail stays short: a long one reaches the (lagging) chase camera at
          // boost speed and fills the screen with a giant purple puff
          const me = isPlayer(k.id);
          const back = me ? 2.5 : 5;
          const follow = me ? 0.97 : 0.8;
          while (fx.exAcc >= 1) {
            fx.exAcc -= 1;
            emit(fire, { x: p.x, y: p.y, z: p.z, vx: -c * back + rs(0.8) + kp.vx * follow, vy: rs(0.6) + 0.3, vz: -s * back + rs(0.8) + kp.vz * follow, ttl: me ? 0.14 + rnd() * 0.1 : 0.18 + rnd() * 0.15, s0: 0.5, s1: me ? 0.7 : 0.9, c0: [1, 0.8, 0.45], c1: [0.7, 0.1, 0.4], a: 1, drag: 3 });
          }
        }
      }
      // tyre smoke / dust / skid marks from the rear wheels (none while hanging under the
      // reset parachute or before touchdown)
      const slip = Math.abs(k.slip || 0);
      const resetting = (k.resetTicks ?? 0) > 0;
      const airborne = k.onGround === false;
      const onRoad = k.surface === 'road' || k.surface === 'kerb' || k.surface == null;
      // hard pedal braking at speed (or a brake_skid event in the last 0.35 s) and drifts
      // leave rubber too
      const braking = ((k.brake ?? 0) >= 0.5 && speed > 8 && !k.reverse) || time - (fx.skidT ?? -9) < 0.35;
      const drifting = (k.drift ?? 0) !== 0 && speed > 6;
      const sliding = !resetting && !airborne && onRoad && speed > 4 && (slip > 0.12 || k.spinTicks > 0 || braking || drifting);
      const dusty = !resetting && !airborne && !onRoad && k.surface !== 'wall' && speed > 3;
      if (realMode && k.surface === 'kerb' && !airborne && speed > 8 && nearPlayer(kp.x, kp.z, 40)) {
        // kerb grit: a few fast, small, light particles per second scaled by the tier budget
        fx.gritAcc = (fx.gritAcc || 0) + Math.min(30, speed * 0.9) * (quality === 'low' ? 0.4 : quality === 'high' ? 1.6 : 1) * dt;
        while (fx.gritAcc >= 1) {
          fx.gritAcc -= 1;
          const o = REAR_WHEEL_OFFSETS[rnd() < 0.5 ? 0 : 1];
          const p = local(kp, o.x, 0.08, o.z);
          emit(smoke, { x: p.x, y: p.y, z: p.z, vx: kp.vx * 0.2 + rs(1.5), vy: 1 + rnd() * 2, vz: kp.vz * 0.2 + rs(1.5), ttl: 0.45, s0: 0.1, c0: [0.8, 0.78, 0.74], a: 0.9, grav: 9, drag: 0.6 });
        }
      }
      let ws = wheelState[k.id];
      if (!ws) ws = wheelState[k.id] = [{ on: false, x: 0, y: 0, z: 0, a: 0 }, { on: false, x: 0, y: 0, z: 0, a: 0 }];
      const intensity = Math.min(1, Math.max((slip - 0.08) * 3 + (k.spinTicks > 0 ? 0.6 : 0), braking ? 0.55 : 0, drifting ? 0.45 : 0));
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
            if (d2 < 9) addSkid(skids, st.x, st.y + 0.03, st.z, p.x, p.y + 0.03, p.z, realMode ? 0.105 : 0.085, a, st.a);
            st.x = p.x; st.y = p.y; st.z = p.z; st.a = a;
          }
        } else if (st.on) {
          st.on = false;
        }
      }
      if (sliding) {
        // a plain brake skid (no slide) only smokes lightly: the puffs sit right in front of
        // the leaning-in chase camera
        const lightSmoke = braking && slip <= 0.12 && !(k.spinTicks > 0);
        const me = isPlayer(k.id);
        fx.smokeAcc += (lightSmoke ? 4 : 6 + 22 * Math.max(0, intensity)) * smoke.budget * dt;
        while (fx.smokeAcc >= 1) {
          fx.smokeAcc -= 1;
          const o = REAR_WHEEL_OFFSETS[rnd() < 0.5 ? 0 : 1];
          const p = local(kp, o.x - 0.1, 0.12, o.z);
          emit(smoke, { x: p.x, y: p.y, z: p.z, vx: kp.vx * (lightSmoke ? 0.6 : 0.25) + rs(0.8), vy: 0.4 + rnd() * 0.6, vz: kp.vz * (lightSmoke ? 0.6 : 0.25) + rs(0.8), ttl: 0.5 + rnd() * 0.35, s0: lightSmoke || me ? 0.22 : 0.3, s1: lightSmoke ? 0.45 : me ? 0.65 : 0.85, c0: [1, 0.98, 0.94], c1: [0.93, 0.9, 0.98], a: lightSmoke ? 0.6 : 0.85, drag: 1.6, grav: -0.2 });
        }
      } else fx.smokeAcc = 0;
      if (dusty) {
        fx.dustAcc += Math.min(50, speed * 2.2) * smoke.budget * dt;
        while (fx.dustAcc >= 1) {
          fx.dustAcc -= 1;
          const o = REAR_WHEEL_OFFSETS[rnd() < 0.5 ? 0 : 1];
          const p = local(kp, o.x - 0.15, 0.1, o.z);
          emit(smoke, { x: p.x, y: p.y, z: p.z, vx: kp.vx * 0.3 + rs(1), vy: 0.6 + rnd() * 0.8, vz: kp.vz * 0.3 + rs(1), ttl: 0.5 + rnd() * 0.35, s0: 0.4, s1: 1.0, c0: dustC0, c1: dustC1, a: 0.9, drag: 2, grav: 0.3 });
          if (rnd() < 0.3) emit(smoke, { x: p.x, y: p.y, z: p.z, vx: rs(2), vy: 2 + rnd() * 2, vz: rs(2), ttl: 0.5, s0: 0.1, c0: [0.37, 0.81, 0.23], a: 1, grav: 9, drag: 0.5 }); // grass bits
        }
        // an occasional big cartoon puff on top of the particle dust
        if (speed > 8 && time - fx.puffT > 0.45 && nearPlayer(kp.x, kp.z, 35)) {
          fx.puffT = time;
          dustAt(kp, 2, 0.42, '#d9c38f');
        }
      } else fx.dustAcc = 0;
    }
    comic.speedLines(playerBoost);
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
    let nr = 0;
    for (const r of ringPool) {
      if (r.t >= 1) continue;
      r.t += dt / r.ttl;
      if (r.t >= 1) continue;
      const e = 1 - (1 - r.t) ** 3;
      setM(dustRings, nr, r.x, r.y + 0.06, r.z, 0, r.t, 0, r.r * (0.35 + 0.75 * e));
      ringAlpha.array[nr] = (1 - r.t) * (1 - 0.4 * r.t);
      nr++;
    }
    dustRings.count = nr;
    dustRings.visible = nr > 0;
    ringAlpha.needsUpdate = true;
    dustRings.instanceMatrix.needsUpdate = true;
    blasts.instanceMatrix.needsUpdate = rings.instanceMatrix.needsUpdate = true;
    if (blasts.instanceColor) blasts.instanceColor.needsUpdate = true;
    if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
  }

  // ---- realistic speed streaks + slipstream wind (REALISM.md 3.8) ------------------------------
  // one draw call: thin quads in camera space (speed) and around the player's kart (tow)
  const STREAKS = { low: 40, medium: 60, high: 90 };
  const DRAFT_STREAKS = { low: 12, medium: 16, high: 20 };
  let streakN = STREAKS[quality] || 60;
  let draftN = DRAFT_STREAKS[quality] || 16;
  const maxQ = STREAKS.high + DRAFT_STREAKS.high;
  const stGeo = new THREE.BufferGeometry();
  const stPos = new Float32Array(maxQ * 4 * 3);
  const stCol = new Float32Array(maxQ * 4 * 4);
  const stIdx = new Uint16Array(maxQ * 6);
  for (let i = 0; i < maxQ; i++) stIdx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 1, i * 4 + 3, i * 4 + 2], i * 6);
  stGeo.setAttribute('position', new THREE.BufferAttribute(stPos, 3).setUsage(THREE.DynamicDrawUsage));
  stGeo.setAttribute('color', new THREE.BufferAttribute(stCol, 4).setUsage(THREE.DynamicDrawUsage));
  stGeo.setIndex(new THREE.BufferAttribute(stIdx, 1));
  const stMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const streaks = new THREE.Mesh(stGeo, stMat);
  streaks.frustumCulled = false;
  streaks.renderOrder = 5;
  streaks.visible = false;
  streaks.userData.noInstanceLod = true;
  group.add(streaks);
  disposables.push(stGeo, stMat);
  const stSeed = Array.from({ length: maxQ }, (_, i) => ({ a: (((i * 0.61803) % 1) * Math.PI * 2), r: 0.35 + ((i * 0.37) % 1) * 0.65, ph: (i * 0.713) % 1, l: 0.6 + ((i * 0.29) % 1) * 0.8 }));
  const _cp = new THREE.Vector3();
  const _q = new THREE.Vector3();
  let boostSm = 0;
  let streakQ = 0;
  function realFrame({ camera, speed01 = 0, boost01 = 0, dt = 1 / 60, speed = 0 } = {}) {
    if (!realMode || !camera) {
      streaks.visible = false;
      return;
    }
    boostSm += (boost01 - boostSm) * Math.min(1, dt * 6);
    const lvl = Math.max(0, (speed01 - 0.69) / 0.31) + boostSm * 0.6; // active above ~22 m/s and on boost
    const kp = player();
    const draft = kp?.k?.draft ?? 0;
    const wantDraft = draft > 0.3 && kp ? Math.min(1, (draft - 0.3) / 0.5) : 0;
    let q = 0;
    camera.updateMatrixWorld();
    const mw = camera.matrixWorld;
    if (lvl > 0.01) {
      const alpha = Math.min(0.55, lvl * 0.5);
      const tanV = Math.tan((camera.fov * Math.PI) / 360);
      const tanH = tanV * (camera.aspect || 1.78);
      for (let i = 0; i < streakN; i++) {
        const sd = stSeed[i];
        const t = (time * (0.9 + sd.l * 0.6) * (0.6 + speed01) + sd.ph) % 1;
        const z = 3 + t * 15; // metres ahead of the camera: the streak flies past it
        // fixed camera-space x,y (placed by where it would sit on screen 10 m ahead), so the
        // segment between two depths is a radial line on screen; the screen centre stays clear
        const rho = 0.5 + sd.r * 0.9;
        const x = Math.cos(sd.a) * rho * 1.1 * tanH * 10;
        const y = Math.sin(sd.a) * rho * 0.75 * tanV * 10;
        const len = (0.8 + speed01 * 2.4 + boostSm) * (0.5 + sd.l);
        const half = 0.012 * z;
        const a = alpha * Math.sin(t * Math.PI);
        const o = q * 12;
        const c = q * 16;
        const nl = Math.hypot(x, y) || 1;
        const px = (-y / nl) * half;
        const py = (x / nl) * half;
        for (let e = 0; e < 2; e++) {
          const zz = z + e * len;
          for (let sgn = 0; sgn < 2; sgn++) {
            const w = sgn ? 1 : -1;
            _cp.set(x + px * w, y + py * w, -zz).applyMatrix4(mw);
            const idx = o + (e * 2 + sgn) * 3;
            stPos[idx] = _cp.x;
            stPos[idx + 1] = _cp.y;
            stPos[idx + 2] = _cp.z;
            const ci = c + (e * 2 + sgn) * 4;
            stCol[ci] = stCol[ci + 1] = stCol[ci + 2] = 1;
            stCol[ci + 3] = e ? 0 : a;
          }
        }
        q++;
      }
    }
    if (wantDraft > 0 && kp) {
      const cx = Math.cos(kp.h);
      const sx = Math.sin(kp.h);
      for (let i = 0; i < draftN; i++) {
        const sd = stSeed[STREAKS.high - 1 - i];
        const t = (time * 1.4 + sd.ph) % 1;
        const along = 4 - t * 9; // from ahead of the kart to behind it
        const lat = (sd.r - 0.5) * 2.4 + (sd.a > 3.1 ? 0.4 : -0.4);
        const up = 0.25 + sd.l * 0.7;
        const len = 1.3 + sd.l;
        const half = 0.012;
        const a = 0.5 * wantDraft * Math.sin(t * Math.PI);
        const o = q * 12;
        const c = q * 16;
        for (let e = 0; e < 2; e++) {
          const al = along - e * len;
          for (let sgn = 0; sgn < 2; sgn++) {
            const lx = lat + (sgn ? half : -half);
            const wx = kp.x + cx * al - sx * lx;
            const wz = kp.z + sx * al + cx * lx;
            const idx = o + (e * 2 + sgn) * 3;
            stPos[idx] = wx;
            stPos[idx + 1] = kp.y + up;
            stPos[idx + 2] = wz;
            const ci = c + (e * 2 + sgn) * 4;
            stCol[ci] = stCol[ci + 1] = stCol[ci + 2] = 1;
            stCol[ci + 3] = e ? 0 : a;
          }
        }
        q++;
      }
    }
    streakQ = q;
    streaks.visible = q > 0;
    if (q > 0) {
      stGeo.setDrawRange(0, q * 6);
      stGeo.attributes.position.needsUpdate = true;
      stGeo.attributes.color.needsUpdate = true;
    }
  }

  /** 'realistic' | 'cartoon' (REALISM.md section 3): soft smoke, real skids, no comic words. */
  function setMode(m) {
    realMode = m === 'realistic';
    smoke.real = realMode;
    smoke.mat.uniforms.uToon.value = realMode ? 0 : 1;
    smoke.mat.uniforms.uSoft.value = realMode ? 1.7 : 1.2;
    skids.real = realMode;
    applyRealLimits();
    if (!realMode) streaks.visible = false;
  }
  function applyRealLimits() {
    skids.limit = realMode ? ({ low: 256, medium: 512, high: 768 }[quality] || 512) : skids.maxSeg;
    streakN = STREAKS[quality] || 60;
    draftN = DRAFT_STREAKS[quality] || 16;
    if (skids.cursor >= skids.limit) skids.cursor = 0;
  }

  fxReady = true;

  function dispose() {
    comic.dispose();
    scene.remove(group);
    // shared toon materials (userData.shared) live in toon.js caches: never dispose them
    for (const d of disposables) if (!d?.userData?.shared) d?.dispose?.();
    disposables.length = 0;
  }

  /** Clears transient effects (particles, skids, blasts, comic), e.g. on race restart. */
  function reset() {
    for (const S of [smoke, fire]) S.ttl.fill(0);
    skids.pa.array.fill(0);
    skids.pa.needsUpdate = true;
    skids.cursor = 0;
    for (const b of blastPool) b.t = 1;
    boxAnim.clear();
    oilBorn.clear();
    rocketPuff.clear();
    ballState.clear();
    for (const r of ringPool) r.t = 1;
    resetSeen.clear();
    wheelState.length = 0;
    kartFx.length = 0;
    goSeenAt = -1;
    comic.clear();
    prevSnap = curSnap = null;
    lastTick = -1;
  }

  return {
    sync,
    event,
    dispose,
    reset,
    setQuality,
    setMode,
    realFrame,
    group,
    comic,
    stats: () => ({ smoke: smoke.max, fire: fire.max, skids: skids.maxSeg, skidLimit: skids.limit, streaks: streakQ, real: realMode, comic: comic.stats() }),
  };
}

/** Coin colour helper for UI/fx consumers that want a livery tint. */
export function coinTint(coinId) {
  return new THREE.Color(coinById(coinId).color);
}
