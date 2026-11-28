// The 20 driver heroes (one original cartoon animal/object per meme coin). See ART.md
// section 5 for the design brief of each. Everything is procedural: merged, vertex-coloured
// toon geometry sharing ONE material (toon.js cache), inverted-hull outlines from toon.js.
//
// CONTRACT
//   CHARACTERS: Hero[20]   {id, ticker, name, species, colors:{main, second, accent, eye},
//                           prop, personality, taunt}
//   CHARACTER_IDS, DEFAULT_CHARACTER ('frogo' alias -> 'pepe'), characterById(id)
//   EXPRESSIONS = ['happy', 'angry', 'shocked', 'dizzy', 'smug']
//   makeCharacter(id, {outline=true, thickness=0.025, withWheel=false,
//                      wheel={center:[0.38,0.29,0], radius:0.155, tilt:-0.65}}?) -> THREE.Group
//     - seated pose, origin at the seat contact point (hips), faces +x, ~0.8-0.95 m tall
//       when seated, head ~45% of the height. The hero itself drives: both mitts hold the
//       steering wheel described by `wheel` (hips-relative; defaults match kart-model.js
//       STEER_C - HIP, STEER_R, STEER_TILT). The kart owns the wheel mesh; `withWheel`
//       adds a small one for showrooms.
//     - .setExpression(name, hold=0)   hold > 0: return to 'happy' after `hold` seconds
//       (callers should hold >= 0.6 s, ART.md section 4); unknown names -> 'happy'
//     - .cheer(on)                     arms up + bounce (finish / podium)
//     - .update(dt, {steer=-1..1, accel=0..1, hit=bool (edge), boost=bool,
//                    finish=bool (cheer while true), overtake=bool (edge),
//                    wheelAngle? (rad, default steer*0.6 like kart-model)})
//       idle engine bob, blinking, steering lean (roll 0.12 rad, head look 0.25 rad, lagging
//       head = secondary motion), squash + spring overshoot on hit (-> dizzy with circling
//       stars for 1.6 s), cheering, POPCAT mouth pops, MOG shades drop on overtakes.
//     - userData: {id, hero, head (neck pivot), body (body mesh), armL, armR (hand anchors,
//       Object3D in the lean rig, updated every frame), arms (InstancedMesh, 2 arms),
//       stars, rig, triangles, drawCalls, expression(), dispose()}
//   Draw calls per hero: body + outline, head + outline, arms (1 instanced) + outline = 6
//   (+1 for MOG's shades, +2 for the stars only while dizzy). <= 2500 triangles each.
//   Expression changes swap the head geometry between lazily built merged variants (face
//   decals carry a zero outline normal, so they never get ink hulls).
//   Gameplay-neutral: heroes never change physics (fairness). Render-only: Math.random /
//   Math.sin are fine here (never import this from src/sim).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeToonMaterial, addOutline, ensureOutlineNormals, bakeVertexAO } from './toon.js';

/** @typedef {{id:string,ticker:string,name:string,species:string,colors:{main:string,second:string,accent:string,eye:string},prop:string,personality:string,taunt:string}} Hero */

/** @type {Hero[]} */
export const CHARACTERS = [
  { id: 'doge', ticker: 'DOGE', name: 'Biscuit', species: 'shiba', colors: { main: '#f2b04a', second: '#fff1d6', accent: '#ff6b3d', eye: '#2a1a10' }, prop: 'none', personality: 'Endlessly delighted; treats every crash as making a new friend.', taunt: 'Much fast. Very lead. Wow!' },
  { id: 'shib', ticker: 'SHIB', name: 'Kenji', species: 'shiba', colors: { main: '#e9762b', second: '#fff4e6', accent: '#e23b3b', eye: '#1e120c' }, prop: 'headband', personality: 'Disciplined little warrior who bows before overtaking you.', taunt: 'My racing line is sharper than your blade!' },
  { id: 'pepe', ticker: 'PEPE', name: 'Lippo', species: 'frog', colors: { main: '#5cc84a', second: '#f6e27a', accent: '#ff6f91', eye: '#1b1030' }, prop: 'big-lips', personality: 'Smooth-talking pond crooner, blows kisses at the rear-view mirror.', taunt: 'Mwah! See you at the finish... from behind.' },
  { id: 'bonk', ticker: 'BONK', name: 'Bonko', species: 'dog', colors: { main: '#f0a338', second: '#fff0d0', accent: '#c4823f', eye: '#24160c' }, prop: 'bat', personality: 'Loud, bouncy slugger who swings first and asks never.', taunt: 'BONK! Go to slow lane!' },
  { id: 'wif', ticker: 'WIF', name: 'Wiffy', species: 'dog', colors: { main: '#e8b36a', second: '#fff3df', accent: '#ff8fc0', eye: '#24160c' }, prop: 'beanie', personality: 'Unbothered cosy pup; the hat stays on no matter what.', taunt: 'Hat stays on. Lead stays mine.' },
  { id: 'floki', ticker: 'FLOKI', name: 'Bjorn Barkson', species: 'dog', colors: { main: '#d98a3a', second: '#fff0d8', accent: '#9aa3b5', eye: '#1e120c' }, prop: 'viking-helmet', personality: 'Booming raider pup who sings sea shanties on straights.', taunt: 'To the great hall, via the inside line!' },
  { id: 'brett', ticker: 'BRETT', name: 'Blu', species: 'blob-frog', colors: { main: '#3b7bf0', second: '#9ec5ff', accent: '#ff9f1c', eye: '#0f1a3a' }, prop: 'hoodie', personality: 'Laid-back blue blob, drives one-handed, never in a hurry.', taunt: 'Chill, bro. You will catch me... eventually.' },
  { id: 'popcat', ticker: 'POPCAT', name: 'Popper', species: 'cat', colors: { main: '#f3c67a', second: '#fff6e8', accent: '#ff4d6d', eye: '#1b1030' }, prop: 'pop-mouth', personality: 'Hyper cat whose mouth pops open to a giant O on every bump.', taunt: 'POP! POP! POP!' },
  { id: 'mog', ticker: 'MOG', name: 'Mogsy', species: 'cat', colors: { main: '#c9c3bb', second: '#f2eee8', accent: '#111111', eye: '#61f3ff' }, prop: 'pixel-shades', personality: 'Too cool to blink; pixel shades drop down when it overtakes.', taunt: 'Deal with it.' },
  { id: 'mew', ticker: 'MEW', name: 'Mewlet', species: 'cat', colors: { main: '#fbfaf7', second: '#ffd1dc', accent: '#7cc7ff', eye: '#2a2a40' }, prop: 'none', personality: 'Tiny, polite, secretly ruthless. Barely reaches the wheel.', taunt: 'mew.' },
  { id: 'turbo', ticker: 'TURBO', name: 'Turbo Tad', species: 'toad', colors: { main: '#7fae3a', second: '#e9d68a', accent: '#ff3b3b', eye: '#1b1030' }, prop: 'goggles', personality: 'Gym-bro toad who flexes at every checkpoint.', taunt: 'Leg day pays off!' },
  { id: 'fwog', ticker: 'FWOG', name: 'Fwoggy', species: 'frog', colors: { main: '#8fd46a', second: '#e8f7c8', accent: '#ffb3c7', eye: '#1b1030' }, prop: 'none', personality: 'Tiny derpy frog, eyes pointing two ways, somehow always on the racing line.', taunt: 'wat.' },
  { id: 'neiro', ticker: 'NEIRO', name: 'Mochi', species: 'shiba-pup', colors: { main: '#f4c27a', second: '#fffaf0', accent: '#ff8fab', eye: '#2a1a10' }, prop: 'fluff', personality: 'Fluffy pup, all cheeks, wags so hard the kart wobbles.', taunt: 'Smol but speedy!' },
  { id: 'pnut', ticker: 'PNUT', name: 'Nutty', species: 'squirrel', colors: { main: '#c8743a', second: '#f6dcc0', accent: '#e8c07a', eye: '#1e120c' }, prop: 'peanut', personality: 'Twitchy, protective of its peanut, chatters non-stop.', taunt: 'Hands off my peanut!' },
  { id: 'moodeng', ticker: 'MOODENG', name: 'Boing', species: 'pygmy-hippo', colors: { main: '#8f7f9a', second: '#f2b8c6', accent: '#ffd21f', eye: '#1b1030' }, prop: 'none', personality: 'Chubby baby hippo, sassy and bitey, bounces in the seat.', taunt: 'Splash zone, coming through!' },
  { id: 'pengu', ticker: 'PENGU', name: 'Waddles', species: 'penguin', colors: { main: '#26324a', second: '#ffffff', accent: '#ff9f1c', eye: '#111111' }, prop: 'scarf', personality: 'Round, cheerful slider who flaps its flippers on jumps.', taunt: 'Slide left, slide right, slide past you!' },
  { id: 'goat', ticker: 'GOAT', name: 'Sir Gruff', species: 'goat', colors: { main: '#f1eee6', second: '#c9b79a', accent: '#ffc83d', eye: '#3a2a10' }, prop: 'tiny-crown', personality: 'Self-declared greatest of all time, tiny crown always crooked.', taunt: 'Greatest. Of. All. Track.' },
  { id: 'not', ticker: 'NOT', name: 'Coinboy', species: 'coin', colors: { main: '#ffc83d', second: '#fff1a8', accent: '#3a8bff', eye: '#1b1030' }, prop: 'arms-legs', personality: 'A grinning gold coin with noodle arms; tap-tap-taps the wheel.', taunt: 'Not even close!' },
  { id: 'dogs', ticker: 'DOGS', name: 'Sketch', species: 'dog', colors: { main: '#ffffff', second: '#1b1b1f', accent: '#38b6ff', eye: '#1b1b1f' }, prop: 'ink-patch', personality: 'Hand-drawn doodle dog, wobbly ink lines, loyal to the pack.', taunt: 'Woof. Drawn to win.' },
  { id: 'fart', ticker: 'FART', name: 'Puff', species: 'gas-cloud', colors: { main: '#9be15d', second: '#d8f7a8', accent: '#6a3dff', eye: '#1b1030' }, prop: 'none', personality: 'Friendly green cloud buddy, giggles, leaves a harmless trail.', taunt: 'Smell ya later!' },
];

export const CHARACTER_IDS = CHARACTERS.map((c) => c.id);
const ALIASES = { frogo: 'pepe' };
export const DEFAULT_CHARACTER = 'frogo';

export function characterById(id) {
  const key = ALIASES[id] || id;
  return CHARACTERS.find((c) => c.id === key) || CHARACTERS.find((c) => c.id === 'pepe');
}

export const EXPRESSIONS = ['happy', 'angry', 'shocked', 'dizzy', 'smug'];

// Per-hero look parameters (data driven, shared builders below).
//   kind: head/body family; size: overall scale; ears; acc: accessories; arm: thickness
const LOOKS = {
  doge: { kind: 'dog', ears: 'pointy', brows: 'dots', tail: 'curl', mouthW: 1.15 },
  shib: { kind: 'dog', ears: 'tall', head: [0.97, 0.95, 0.94], acc: ['headband'], tail: 'curl' },
  pepe: { kind: 'frog', mouth: 'lips', blush: true },
  bonk: { kind: 'dog', ears: 'short', head: [1.05, 0.92, 1.12], acc: ['bat'], mouthW: 1.35, browW: 1.4, body: 1.08 },
  wif: { kind: 'dog', ears: 'floppy', acc: ['beanie'], tail: 'stub' },
  floki: { kind: 'dog', ears: 'none', acc: ['viking', 'beard'], size: 1.04, tail: 'curl', body: 1.1 },
  brett: { kind: 'frog', sleepy: true, acc: ['hood'], top: 'hoodie' },
  popcat: { kind: 'cat', pop: true, tail: 'cat' },
  mog: { kind: 'cat', shades: true, noBlink: true, happyMouth: 'smug', tail: 'cat' },
  mew: { kind: 'cat', size: 0.8, cushion: true, blush: true, tail: 'cat', arm: 0.8 },
  turbo: { kind: 'frog', toad: true, acc: ['goggles'], top: 'tank', arm: 1.75, mouthW: 1.25, body: 1.1 },
  fwog: { kind: 'frog', size: 0.82, look: [[0.3, -0.3], [-0.25, 0.32]], tongueOut: true, arm: 0.85 },
  neiro: { kind: 'dog', ears: 'pointy', size: 0.86, fluff: true, blush: true, tail: 'curl' },
  pnut: { kind: 'squirrel', acc: ['peanut'], tail: 'squirrel', teeth: 'buck', mouthW: 0.8 },
  moodeng: { kind: 'hippo', blush: true, teeth: 'tusks', mouthW: 1.5, tail: 'stub', body: 1.12 },
  pengu: { kind: 'penguin', mouth: 'beak', acc: ['scarf'] },
  goat: { kind: 'goat', acc: ['crown', 'goatee'], tail: 'stub', mouthW: 0.85 },
  not: { kind: 'coin', arm: 0.5 },
  dogs: { kind: 'dog', ears: 'floppy', patch: true, muzzle: '#ffffff', outlineMul: 1.5, ink: true, tail: 'stub' },
  fart: { kind: 'cloud', arm: 1.25, mouthW: 1.1 },
};

// ---------------------------------------------------------------------------------------
// Geometry helpers: every part is converted to non-indexed {position, normal, color} so all
// parts of a hero merge into one geometry (one draw call, one shared material).
const PI = Math.PI;
const X = new THREE.Vector3(1, 0, 0);
const DARK = '#2a1626';
const MOUTH = '#5a1630';
const TONGUE = '#ff7a9a';
const WHITE = '#fffaf0';

function shade(hex, f) {
  const c = new THREE.Color(hex);
  if (f >= 1) c.lerp(new THREE.Color(1, 1, 1), Math.min(1, f - 1));
  else c.multiplyScalar(f);
  return c;
}

function prep(geo, color) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  const n = g.getAttribute('position').count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _s = new THREE.Vector3();

/** Ellipsoid surface anchor: point + outward normal at (azimuth around y from +x, elevation). */
function anchor(c, r, az, el) {
  const dx = Math.cos(el) * Math.cos(az);
  const dy = Math.sin(el);
  const dz = Math.cos(el) * Math.sin(az);
  return {
    c, r, az, el,
    p: new THREE.Vector3(c[0] + r[0] * dx, c[1] + r[1] * dy, c[2] + r[2] * dz),
    n: new THREE.Vector3(dx / r[0], dy / r[1], dz / r[2]).normalize(),
  };
}
const shiftAnchor = (a, daz, del) => anchor(a.c, a.r, a.az + daz, a.el + del);

class Builder {
  constructor() { this.main = []; this.decals = []; }
  /** add in the builder frame: p position, r euler, s scale */
  add(geo, color, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1], decal = false } = {}) {
    const g = prep(geo, color);
    _q.setFromEuler(_e.set(r[0], r[1], r[2]));
    _m.compose(_v.set(p[0], p[1], p[2]), _q, _s.set(s[0], s[1], s[2]));
    g.applyMatrix4(_m);
    (decal ? this.decals : this.main).push(g);
    return g;
  }
  /** add in a surface frame (local +x = surface normal, y ~ up, z ~ side) */
  face(geo, color, a, { out = 0, roll = 0, off = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1], decal = true } = {}) {
    const g = prep(geo, color);
    _q.setFromUnitVectors(X, a.n).multiply(_q2.setFromAxisAngle(X, roll));
    _m.compose(_v.copy(a.p).addScaledVector(a.n, out), _q, _s.set(1, 1, 1));
    _m2.makeTranslation(off[0], off[1], off[2]);
    _m.multiply(_m2);
    _q.setFromEuler(_e.set(r[0], r[1], r[2]));
    _m2.compose(_v.set(0, 0, 0), _q, _s.set(s[0], s[1], s[2]));
    _m.multiply(_m2);
    g.applyMatrix4(_m);
    (decal ? this.decals : this.main).push(g);
    return g;
  }
  /** merged geometry; main parts get averaged outline normals, decals a zero one */
  build({ ao = null } = {}) {
    const out = [];
    if (this.main.length) {
      const m = merge(this.main);
      if (ao) bakeVertexAO(m, ao);
      ensureOutlineNormals(m);
      out.push(m);
    }
    if (this.decals.length) {
      const d = merge(this.decals);
      d.setAttribute('outlineNormal', new THREE.BufferAttribute(new Float32Array(d.getAttribute('position').count * 3), 3));
      out.push(d);
    }
    if (!out.length) return null;
    return out.length === 1 ? out[0] : merge(out);
  }
}

function merge(list) {
  if (list.length === 1) return list[0];
  const g = mergeGeometries(list, false);
  if (!g) throw new Error('characters: geometry merge failed');
  for (const x of list) x.dispose();
  return g;
}

const sphere = (w = 10, h = 7) => new THREE.SphereGeometry(1, w, h);
/** spherical cap facing +x (flatten with s[0]); phi range picks a wedge (half lids, mouths) */
const dome = (r, seg = 10, rings = 3, phiStart = 0, phiLen = 2 * PI) =>
  new THREE.SphereGeometry(r, seg, rings, phiStart, phiLen, 0, PI / 2).rotateZ(-PI / 2);
const TOP = [-PI / 2, PI]; // upper half wedge of a dome
const BOTTOM = [PI / 2, PI]; // lower half wedge
function tube(points, radius, segs = 12, radial = 4) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), segs, radius, radial, false);
}
/** arc in the face plane (y up, z side): angle -PI/2 = bottom */
function arcPts(r, a0, a1, cy = 0, cz = 0, x = 0, n = 8) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push(new THREE.Vector3(x, cy + r * Math.sin(a), cz + r * Math.cos(a)));
  }
  return pts;
}
function cone(r, h, radial = 6) { return new THREE.ConeGeometry(r, h, radial, 1); }
function capsule(r, len, radial = 5, caps = 1) { return new THREE.CapsuleGeometry(r, len, caps, radial); }
function star(outer, inner, depth) {
  const sh = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = PI / 2 + (i * PI) / 5;
    const rr = i % 2 ? inner : outer;
    if (i) sh.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else sh.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, -depth / 2);
  return g;
}
const tris = (g) => (g ? (g.index ? g.index.count : g.getAttribute('position').count) / 3 : 0);

// ---------------------------------------------------------------------------------------
// HEADS (head frame: origin at the neck pivot, face towards +x)
//   returns {base: Builder, face: faceSpec, top: y of the head top, R}
function buildHead(hero, L, sz) {
  const col = hero.colors;
  const B = new Builder();
  const kind = L.kind;
  const R = 0.23 * sz * (kind === 'coin' ? 1.05 : 1);
  const hs = L.head || [1, 1, 1];
  const C = [0, R * 0.92, 0];
  let rad = [1.0 * hs[0], 0.93 * hs[1], 1.06 * hs[2]];
  const face = {
    R, e: 0.3 * R, lid: col.main, browStyle: L.brows || 'line', browColor: DARK, browW: L.browW || 1,
    look: L.look || [[0.12, 0], [0.12, 0]], sleepy: !!L.sleepy, mouth: L.mouth || 'grin', mouthW: L.mouthW || 1,
    teeth: L.teeth || null, tongueOut: !!L.tongueOut, happyMouth: L.happyMouth || null, eyes: null, mouthAt: null,
  };
  let top = C[1] + R * rad[1];
  const ell = (color, p, r, seg = [10, 7], rot = [0, 0, 0], decal = false) => B.add(sphere(seg[0], seg[1]), color, { p, s: r, r: rot, decal });

  if (kind === 'dog' || kind === 'squirrel') {
    ell(col.main, C, [R * rad[0], R * rad[1], R * rad[2]], [12, 9]);
    // cream lower face / cheeks, then the snout + nose
    const muzzle = L.muzzle || col.second;
    ell(muzzle, [C[0] + 0.3 * R, C[1] - 0.32 * R, 0], [0.72 * R, 0.55 * R, 0.86 * R * hs[2]], [10, 6]);
    const S = [C[0] + 0.82 * R, C[1] - 0.27 * R, 0];
    const Sr = kind === 'squirrel' ? [0.3 * R, 0.24 * R, 0.36 * R] : [0.42 * R, 0.3 * R, 0.45 * R];
    ell(muzzle, S, Sr, [9, 6]);
    ell('#2a1a20', [S[0] + Sr[0] * 0.92, S[1] + Sr[1] * 0.55, 0], [0.11 * R, 0.085 * R, 0.14 * R], [6, 4]);
    face.mouthAt = anchor(S, Sr, 0, -0.55);
    face.eyes = [-1, 1].map((s) => anchor(C, [R * rad[0], R * rad[1], R * rad[2]], s * 0.4, 0.2));
    if (kind === 'squirrel') {
      face.e = 0.32 * R;
      for (const s of [-1, 1]) {
        ell(col.second, [C[0] + 0.45 * R, C[1] - 0.3 * R, s * 0.5 * R], [0.36 * R, 0.3 * R, 0.34 * R], [8, 6]);
        B.add(cone(0.22 * R, 0.5 * R, 5), col.main, { p: [C[0] - 0.1 * R, C[1] + 0.85 * R, s * 0.5 * R], r: [s * 0.35, 0, 0] });
        B.add(cone(0.09 * R, 0.35 * R, 4), shade(col.main, 0.7), { p: [C[0] - 0.1 * R, C[1] + 1.18 * R, s * 0.62 * R], r: [s * 0.35, 0, 0] });
      }
      top = C[1] + 1.3 * R;
    }
    const ears = L.ears || 'none';
    for (const s of [-1, 1]) {
      const earCol = L.patch && s > 0 ? col.second : col.main;
      if (ears === 'pointy' || ears === 'tall' || ears === 'short') {
        const h = (ears === 'tall' ? 0.72 : ears === 'short' ? 0.45 : 0.6) * R;
        const p = [C[0] - 0.08 * R, C[1] + 0.72 * R + h * 0.3, s * 0.55 * R];
        B.add(cone(0.3 * R, h, 6), earCol, { p, r: [s * 0.45, 0, 0] });
        B.add(cone(0.17 * R, h * 0.7, 5), L.kind === 'dog' ? col.second : '#ffb3c7', { p: [p[0] + 0.12 * R, p[1] - 0.06 * R, p[2] - s * 0.02 * R], r: [s * 0.45, 0, 0], decal: true });
        top = Math.max(top, p[1] + h * 0.45);
      } else if (ears === 'floppy') {
        ell(earCol, [C[0] - 0.08 * R, C[1] + 0.25 * R, s * 1.0 * R], [0.3 * R, 0.55 * R, 0.13 * R], [8, 6], [s * 0.35, 0, 0]);
      }
    }
    if (L.fluff) {
      for (const s of [-1, 1]) ell(col.second, [C[0] + 0.35 * R, C[1] - 0.38 * R, s * 0.58 * R], [0.42 * R, 0.36 * R, 0.4 * R], [8, 6]);
      for (let i = -1; i <= 1; i++) B.add(cone(0.1 * R, 0.32 * R, 4), col.main, { p: [C[0] + 0.15 * R, C[1] + 1.0 * R, i * 0.14 * R], r: [i * 0.5, 0, -0.3] });
      top = Math.max(top, C[1] + 1.15 * R);
    }
    if (L.patch) { // DOGS: ink eye patch
      B.face(dome(face.e * 1.4, 10, 3), col.second, face.eyes[1], { out: -0.008, s: [0.2, 1, 1] });
      face.lidR = col.second;
    }
    if (L.ink) { // sketchy pen strokes on the cheeks
      for (const s of [-1, 1]) {
        const a = anchor(C, [R * rad[0], R * rad[1], R * rad[2]], s * 0.95, -0.15);
        B.face(tube(arcPts(0.12 * R, PI * 0.6, PI * 1.2, 0, 0, 0.002), 0.012 * R * 5 / 5, 8, 3), col.second, a);
      }
    }
  } else if (kind === 'cat') {
    rad = [0.95, 0.88, 1.1];
    ell(col.main, C, [R * rad[0], R * rad[1], R * rad[2]], [12, 9]);
    for (const s of [-1, 1]) {
      ell(col.second, [C[0] + 0.78 * R, C[1] - 0.3 * R, s * 0.19 * R], [0.2 * R, 0.2 * R, 0.24 * R], [8, 6]);
      const p = [C[0] - 0.05 * R, C[1] + 0.78 * R, s * 0.55 * R];
      B.add(cone(0.36 * R, 0.55 * R, 4), col.main, { p, r: [s * 0.4, PI / 4, 0] });
      B.add(cone(0.2 * R, 0.36 * R, 4), L.kind === 'cat' && hero.id === 'mew' ? col.second : '#ffb3c7', { p: [p[0] + 0.1 * R, p[1] - 0.06 * R, p[2]], r: [s * 0.4, PI / 4, 0], decal: true });
      // whiskers
      for (const k of [0, 1]) {
        B.add(new THREE.BoxGeometry(0.008, 0.008, 0.4 * R), DARK, { p: [C[0] + 0.82 * R, C[1] - (0.26 + k * 0.1) * R, s * 0.48 * R], r: [s * (k ? -0.2 : 0.12), 0, 0], decal: true });
      }
    }
    ell('#ff8fa3', [C[0] + 0.95 * R, C[1] - 0.15 * R, 0], [0.07 * R, 0.06 * R, 0.09 * R], [6, 4]);
    face.mouthAt = anchor([C[0] + 0.72 * R, C[1] - 0.36 * R, 0], [0.3 * R, 0.22 * R, 0.4 * R], 0, -0.15);
    face.eyes = [-1, 1].map((s) => anchor(C, [R * rad[0], R * rad[1], R * rad[2]], s * 0.4, 0.12));
    face.e = 0.31 * R;
    top = C[1] + R * 1.25;
  } else if (kind === 'frog') {
    rad = [1.0, 0.8, 1.2];
    const Cf = [0.02 * R, C[1] - 0.05 * R, 0];
    ell(col.main, Cf, [R * rad[0], R * rad[1], R * rad[2]], [12, 8]);
    ell(col.second, [Cf[0] + 0.32 * R, Cf[1] - 0.36 * R, 0], [0.72 * R, 0.42 * R, 0.95 * R], [10, 5]);
    const eyes = [];
    for (const s of [-1, 1]) {
      const bc = [Cf[0] + 0.22 * R, Cf[1] + 0.6 * R, s * 0.5 * R];
      const br = 0.4 * R;
      ell(col.main, bc, [br, br, br], [9, 6]);
      eyes.push(anchor(bc, [br, br, br], s * 0.22, 0.2));
    }
    face.eyes = eyes;
    face.e = 0.3 * R;
    face.mouthAt = anchor(Cf, [R * rad[0], R * rad[1], R * rad[2]], 0, -0.22);
    face.skull = { c: Cf, r: [R * rad[0], R * rad[1], R * rad[2]] };
    face.mouthW *= face.mouth === 'lips' ? 1.15 : 1.7;
    top = Cf[1] + 1.02 * R;
    if (L.toad) {
      const warts = [[0.6, 0.55], [-0.5, 0.75], [0.9, 0.2], [-0.95, 0.3], [0.2, 0.8]];
      for (const [az, el] of warts) B.face(dome(0.07 * R, 5, 1), shade(col.main, 0.78), anchor(Cf, [R * rad[0], R * rad[1], R * rad[2]], az + PI * 0.25 * Math.sign(az), el * 0.7), { out: -0.002, s: [0.6, 1, 1] });
    }
  } else if (kind === 'hippo') {
    rad = [1.05, 0.9, 1.1];
    ell(col.main, C, [R * rad[0], R * rad[1], R * rad[2]], [12, 9]);
    const M = [C[0] + 0.72 * R, C[1] - 0.32 * R, 0];
    const Mr = [0.52 * R, 0.5 * R, 0.85 * R];
    ell(shade(col.main, 1.12), M, Mr, [10, 6]);
    for (const s of [-1, 1]) {
      ell(shade(col.main, 0.8), [C[0] - 0.2 * R, C[1] + 0.82 * R, s * 0.55 * R], [0.14 * R, 0.16 * R, 0.12 * R], [6, 5]);
      B.face(dome(0.07 * R, 6, 2), '#3a2a40', anchor(M, Mr, s * 0.28, 0.6), { out: -0.002, s: [0.5, 1, 0.8] });
    }
    face.mouthAt = anchor(M, Mr, 0, -0.35);
    face.eyes = [-1, 1].map((s) => anchor(C, [R * rad[0], R * rad[1], R * rad[2]], s * 0.45, 0.4));
    face.e = 0.25 * R;
  } else if (kind === 'penguin') {
    rad = [1.0, 0.95, 1.02];
    ell(col.main, C, [R * rad[0], R * rad[1], R * rad[2]], [12, 9]);
    for (const s of [-1, 1]) B.face(dome(0.42 * R, 10, 3), col.second, anchor(C, [R * rad[0], R * rad[1], R * rad[2]], s * 0.36, 0.02), { out: -0.012, s: [0.3, 1.1, 1] });
    face.eyes = [-1, 1].map((s) => anchor(C, [R * rad[0], R * rad[1], R * rad[2]], s * 0.36, 0.12));
    face.e = 0.28 * R;
    face.lid = col.second;
    face.mouthAt = anchor(C, [R * rad[0], R * rad[1], R * rad[2]], 0, -0.12);
    // feather tuft
    B.add(cone(0.08 * R, 0.3 * R, 4), col.main, { p: [C[0] + 0.1 * R, C[1] + 1.0 * R, 0], r: [0, 0, -0.5] });
  } else if (kind === 'goat') {
    rad = [1.0, 0.95, 0.95];
    ell(col.main, C, [R * rad[0], R * rad[1], R * rad[2]], [12, 9]);
    const S = [C[0] + 0.74 * R, C[1] - 0.35 * R, 0];
    const Sr = [0.5 * R, 0.36 * R, 0.42 * R];
    ell(shade(col.second, 1.3), S, Sr, [9, 6]);
    for (const s of [-1, 1]) {
      B.face(dome(0.06 * R, 6, 2), '#3a2a20', anchor(S, Sr, s * 0.3, 0.3), { out: -0.002, s: [0.5, 0.7, 1] });
      ell(col.main, [C[0] - 0.05 * R, C[1] + 0.2 * R, s * 1.02 * R], [0.2 * R, 0.1 * R, 0.4 * R], [8, 5], [s * -0.35, 0, 0]);
      // curly ram horns
      const O = [C[0] - 0.3 * R, C[1] + 0.62 * R, s * 0.8 * R];
      const pts = [];
      for (let i = 0; i <= 10; i++) {
        const t = i / 10;
        const th = 0.2 + t * 1.7 * PI;
        const rr = 0.36 * R * (1 - 0.45 * t);
        pts.push(new THREE.Vector3(O[0] + rr * Math.cos(th), O[1] + rr * Math.sin(th), O[2] + s * 0.3 * R * t));
      }
      B.add(tube(pts, 0.085 * R, 12, 4), shade(col.second, 0.72), {});
    }
    face.mouthAt = anchor(S, Sr, 0, -0.5);
    face.eyes = [-1, 1].map((s) => anchor(C, [R * rad[0], R * rad[1], R * rad[2]], s * 0.45, 0.2));
    face.e = 0.27 * R;
  } else if (kind === 'coin') {
    const Cc = [0, R * 1.02, 0];
    const th = 0.3 * R;
    B.add(new THREE.CylinderGeometry(R, R, th, 22, 1), col.main, { p: Cc, r: [0, 0, PI / 2] });
    B.add(new THREE.TorusGeometry(R, 0.07 * R, 4, 22), shade(col.main, 0.82), { p: Cc, r: [0, PI / 2, 0] });
    const ring = new THREE.TorusGeometry(0.82 * R, 0.035 * R, 3, 22);
    B.add(ring, col.second, { p: [Cc[0] + th / 2, Cc[1], 0], r: [0, PI / 2, 0], decal: true });
    const fa = { c: [Cc[0] + th / 2 - 0.02 * R, Cc[1], 0], r: [0.02 * R, R, R] };
    face.eyes = [-1, 1].map((s) => anchor(fa.c, fa.r, s * 0.34, 0.22));
    face.mouthAt = anchor(fa.c, fa.r, 0, -0.32);
    face.e = 0.26 * R;
    face.lid = col.second;
    top = Cc[1] + R;
  } else if (kind === 'cloud') {
    const puffs = [
      [0, 0, 0, 0.95, col.main], [-0.2, 0.55, 0.45, 0.55, col.main], [-0.2, 0.55, -0.45, 0.55, col.main],
      [-0.3, 0.05, 0.78, 0.5, col.main], [-0.3, 0.05, -0.78, 0.5, col.main], [-0.45, 0.62, 0, 0.6, col.second],
    ];
    for (const [x, y, z, r, c] of puffs) ell(c, [C[0] + x * R, C[1] + y * R, z * R], [r * R, r * R, r * R], r > 0.9 ? [12, 8] : [9, 6]);
    const fa = [C[0], C[1], 0];
    const fr = [0.95 * R, 0.95 * R, 0.95 * R];
    face.eyes = [-1, 1].map((s) => anchor(fa, fr, s * 0.33, 0.14));
    face.mouthAt = anchor(fa, fr, 0, -0.32);
    face.e = 0.28 * R;
    top = C[1] + 1.22 * R;
  }

  if (L.blush) {
    const fa = face.skull || face.eyes[0];
    const baz = face.skull ? 0.72 : Math.abs(fa.az) + 0.38;
    const bel = face.skull ? -0.12 : fa.el - 0.4;
    for (const s of [-1, 1]) {
      B.face(dome(0.13 * R, 7, 1), hero.id === 'mew' ? '#ffb3c7' : '#ff9bb5', anchor(fa.c, fa.r, s * baz, bel), { out: -0.004, s: [0.25, 0.7, 1] });
    }
  }

  // ---- accessories on the head
  const acc = L.acc || [];
  const hr = [R * rad[0], R * rad[1], R * rad[2]];
  if (acc.includes('headband')) {
    const y = C[1] + 0.42 * R;
    const k = Math.sqrt(1 - 0.42 * 0.42 / (rad[1] * rad[1]));
    B.add(new THREE.TorusGeometry(1, 0.075 * R, 4, 14), col.accent, { p: [C[0], y, 0], r: [PI / 2, 0, 0], s: [hr[0] * k * 1.03, hr[2] * k * 1.03, 1] });
    ell(col.accent, [C[0] - hr[0] * k, y, 0], [0.07 * R, 0.1 * R, 0.1 * R], [6, 4]);
    for (const s of [-1, 1]) B.add(capsule(0.05 * R, 0.42 * R, 4), col.accent, { p: [C[0] - hr[0] * k - 0.18 * R, y - 0.18 * R, s * 0.1 * R], r: [s * 0.45, 0, -0.9], s: [1, 1, 0.45] });
    // white rising-dot emblem replaced by our own: white diamond badge
    B.face(new THREE.OctahedronGeometry(0.09 * R, 0), WHITE, anchor(C, hr, 0, 0.45), { out: 0.07 * R, s: [0.4, 1, 1] });
  }
  if (acc.includes('beanie')) {
    B.add(new THREE.SphereGeometry(1, 12, 4, 0, 2 * PI, 0, PI * 0.5), col.accent, { p: [C[0] - 0.04 * R, C[1] + 0.12 * R, 0], s: [hr[0] * 1.07, hr[1] * 1.02, hr[2] * 1.07] });
    B.add(new THREE.TorusGeometry(1, 0.13 * R, 4, 14), shade(col.accent, 0.82), { p: [C[0] - 0.04 * R, C[1] + 0.14 * R, 0], r: [PI / 2, 0, 0], s: [hr[0] * 1.06, hr[2] * 1.06, 1] });
    ell(shade(col.accent, 1.35), [C[0] - 0.1 * R, C[1] + 0.12 * R + hr[1] * 1.02 + 0.12 * R, 0], [0.26 * R, 0.26 * R, 0.26 * R], [7, 5]);
    top = C[1] + hr[1] + 0.5 * R;
  }
  if (acc.includes('viking')) {
    B.add(new THREE.SphereGeometry(1, 12, 4, 0, 2 * PI, 0, PI * 0.5), col.accent, { p: [C[0] - 0.03 * R, C[1] + 0.1 * R, 0], s: [hr[0] * 1.08, hr[1] * 1.05, hr[2] * 1.08] });
    B.add(new THREE.TorusGeometry(1, 0.1 * R, 3, 14), shade(col.accent, 0.75), { p: [C[0] - 0.03 * R, C[1] + 0.12 * R, 0], r: [PI / 2, 0, 0], s: [hr[0] * 1.08, hr[2] * 1.08, 1] });
    B.add(new THREE.BoxGeometry(0.12 * R, hr[1] * 0.55, 0.12 * R), shade(col.accent, 0.75), { p: [C[0] + hr[0] * 0.85, C[1] + 0.4 * R, 0], r: [0, 0, -0.75] });
    for (const s of [-1, 1]) {
      B.add(cone(0.2 * R, 0.75 * R, 6), '#fff6e0', { p: [C[0] - 0.05 * R, C[1] + 0.7 * R, s * 1.05 * R], r: [s * 1.1, 0, 0] });
      B.add(new THREE.TorusGeometry(0.2 * R, 0.05 * R, 3, 8), shade(col.accent, 0.75), { p: [C[0] - 0.05 * R, C[1] + 0.58 * R, s * 0.92 * R], r: [s * 1.1 + PI / 2, 0, 0] });
    }
    top = C[1] + hr[1] + 0.25 * R;
  }
  if (acc.includes('beard')) {
    B.add(cone(0.24 * R, 0.55 * R, 6), col.second, { p: [C[0] + 0.62 * R, C[1] - 0.82 * R, 0], r: [PI, 0, 0.35] });
    ell(col.accent, [C[0] + 0.72 * R, C[1] - 1.05 * R, 0], [0.07 * R, 0.07 * R, 0.07 * R], [6, 4]);
  }
  if (acc.includes('goatee')) {
    B.add(cone(0.14 * R, 0.5 * R, 5), shade(col.second, 1.1), { p: [C[0] + 0.78 * R, C[1] - 0.85 * R, 0], r: [PI, 0, 0.4] });
  }
  if (acc.includes('hood')) {
    const g = new THREE.SphereGeometry(1, 11, 7, PI + 1.0, 2 * PI - 2.0, 0, PI * 0.8);
    B.add(g, col.accent, { p: [C[0] - 0.08 * R, C[1] + 0.02 * R, 0], s: [hr[0] * 1.18, hr[1] * 1.22, hr[2] * 1.12] });
    top = C[1] + hr[1] * 1.22 + 0.02 * R;
  }
  if (acc.includes('goggles')) {
    const C2 = [0.02 * R, C[1] - 0.05 * R, 0];
    const hr2 = [R, 0.8 * R, 1.2 * R];
    B.add(new THREE.TorusGeometry(1, 0.04 * R, 3, 14), '#2a2a36', { p: [C2[0], C2[1] + 0.48 * R, 0], r: [PI / 2, 0, 0], s: [hr2[0] * 0.92, hr2[2] * 0.92, 1] });
    for (const s of [-1, 1]) {
      const a = anchor(C2, hr2, s * 0.32, 0.62);
      B.face(new THREE.TorusGeometry(0.2 * R, 0.065 * R, 4, 10).rotateY(PI / 2), '#e0e4ec', a, { out: 0.03 * R, decal: false });
      B.face(dome(0.19 * R, 8, 2), '#7fe3ff', a, { out: 0.02 * R, s: [0.6, 1, 1], decal: false });
    }
  }
  if (acc.includes('crown')) {
    const cp = [C[0] - 0.05 * R, C[1] + hr[1] * 0.93, 0.18 * R];
    const cr = [0, 0, 0.35];
    B.add(new THREE.CylinderGeometry(0.3 * R, 0.27 * R, 0.2 * R, 8, 1, true), col.accent, { p: cp, r: cr });
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * 2 * PI;
      const lp = new THREE.Vector3(Math.cos(a) * 0.29 * R, 0.17 * R, Math.sin(a) * 0.29 * R).applyEuler(new THREE.Euler(...cr));
      B.add(cone(0.06 * R, 0.16 * R, 4), col.accent, { p: [cp[0] + lp.x, cp[1] + lp.y, cp[2] + lp.z], r: cr });
    }
    B.face(new THREE.OctahedronGeometry(0.06 * R, 0), '#ff3864', { c: [0, 0, 0], r: [1, 1, 1], p: new THREE.Vector3(cp[0] + 0.28 * R, cp[1] - 0.07 * R, cp[2]), n: new THREE.Vector3(1, -0.35, 0).normalize() }, { out: 0.01 * R });
    top = Math.max(top, cp[1] + 0.3 * R);
  }
  return { base: B, face, top, R };
}

// ---------------------------------------------------------------------------------------
// FACE variants (expression x blink x pop) in the head frame, all decals
function buildFace(F, f, st, hero) {
  const { expr, blink } = st;
  const e0 = f.e;
  const k = f.R / 0.2;
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1;
    const a = f.eyes[i];
    const e = e0 * (expr === 'shocked' ? 1.18 : 1);
    const out = -0.006 * k;
    F.face(dome(e * 1.12, 10, 2), '#1b1030', a, { out, s: [0.25, 1, 1] });
    const lidCol = (s > 0 && f.lidR) || f.lid;
    if (blink && expr !== 'dizzy' && expr !== 'shocked') {
      F.face(dome(e * 1.1, 10, 2), lidCol, a, { out, s: [0.62, 1, 1] });
      const pts = arcPts(e * 0.78, -PI + 0.45, -0.45, 0.15 * e, 0, 0.6 * e);
      F.face(tube(pts, 0.1 * e, 8, 3), '#1b1030', a, { out });
    } else {
      F.face(dome(e, 12, 3), WHITE, a, { out, off: [0.003, 0, 0], s: [0.45, 1, 1] });
      const surf = (rho) => 0.003 + 0.45 * e * Math.sqrt(Math.max(0, 1 - (rho / e) * (rho / e)));
      if (expr === 'dizzy') {
        const pts = [];
        for (let j = 0; j <= 16; j++) {
          const t = j / 16;
          const rho = 0.72 * e * t;
          const ang = t * 4 * PI * s;
          pts.push(new THREE.Vector3(surf(rho) + 0.004 * k, rho * Math.sin(ang), rho * Math.cos(ang)));
        }
        F.face(tube(pts, 0.085 * e, 14, 3), '#1b1030', a, { out });
      } else {
        let look = f.look[i];
        if (expr === 'smug') look = [-0.05, 0.38];
        else if (expr === 'angry') look = [-0.05, -s * 0.18];
        else if (expr === 'shocked') look = [0, 0];
        const pr = e * (expr === 'shocked' ? 0.32 : expr === 'angry' ? 0.44 : 0.5);
        const py = look[0] * e;
        const pz = look[1] * e;
        const px = surf(Math.hypot(py, pz)) - 0.08 * pr;
        const eyeCol = new THREE.Color(hero.colors.eye);
        F.face(dome(pr, 9, 2), eyeCol, a, { out, off: [px, py, pz], s: [0.35, 1, 1] });
        let hx = px + 0.35 * pr;
        if (eyeCol.getHSL({}).l > 0.35) { F.face(dome(pr * 0.5, 6, 1), '#1b1030', a, { out, off: [hx, py, pz], s: [0.3, 1, 1] }); hx += 0.15 * pr; }
        F.face(dome(0.21 * e, 6, 1), '#ffffff', a, { out, off: [hx + 0.002, py + 0.38 * pr, pz - 0.32 * pr], s: [0.5, 1, 1] });
        F.face(dome(0.1 * e, 4, 1), '#ffffff', a, { out, off: [hx + 0.002, py - 0.35 * pr, pz + 0.35 * pr], s: [0.5, 1, 1] });
        // lids (half dome wedges): sleepy, angry slant, smug half closed
        let lidY = null;
        let lidRoll = 0;
        if (expr === 'angry') { lidY = 0.28 * e; lidRoll = -s * 0.5; }
        else if (expr === 'smug') { lidY = 0.02 * e; lidRoll = s * 0.06; }
        else if (f.sleepy && expr === 'happy') lidY = 0.08 * e;
        if (lidY !== null) {
          F.face(dome(e * 1.08, 8, 2, TOP[0], TOP[1]), lidCol, a, { out, roll: lidRoll, off: [0.001, lidY, 0], s: [0.72, 1, 1] });
        }
      }
    }
    // brows
    let lift = 0;
    let roll = s * 0.12;
    if (expr === 'angry') { lift = -0.3; roll = -s * 0.5; }
    else if (expr === 'shocked') { lift = 0.5; roll = s * 0.18; }
    else if (expr === 'dizzy') { lift = s > 0 ? 0.35 : -0.1; roll = s > 0 ? 0.35 : -0.25; }
    else if (expr === 'smug') { lift = s > 0 ? 0.4 : -0.12; roll = s > 0 ? s * 0.2 : -s * 0.12; }
    const ba = shiftAnchor(a, 0, (e0 * (1.5 + lift)) / a.r[1]);
    if (f.browStyle === 'dots') {
      F.face(dome(0.24 * e0, 7, 1), hero.colors.second, ba, { out: -0.003 * k, off: [0, 0, s * (expr === 'angry' ? -0.15 : 0.12) * e0], s: [0.4, 0.8, 1] });
    } else {
      F.face(capsule(0.12 * e0 * f.browW, 0.85 * e0, 4, 1).rotateX(PI / 2), f.browColor, ba, { out: 0.002 * k, roll });
    }
  }
  buildMouth(F, f, st, hero);
}

function buildMouth(F, f, st, hero) {
  const a = f.mouthAt;
  const u = 0.3 * f.R;
  const w = f.mouthW;
  const out = -0.003 * (f.R / 0.2);
  let expr = st.expr;
  if (expr === 'happy' && f.happyMouth) expr = f.happyMouth;
  if (st.pop) expr = 'pop';
  const style = f.mouth;
  const dark = MOUTH;
  if (style === 'lips') {
    const pink = hero.colors.accent;
    if (expr === 'shocked' || expr === 'pop') {
      F.face(new THREE.TorusGeometry(0.55 * u, 0.26 * u, 6, 12).rotateY(PI / 2), pink, a, { out: out + 0.15 * u });
      F.face(dome(0.5 * u, 8, 2), dark, a, { out, s: [0.3, 1, 1] });
    } else if (expr === 'smug') {
      F.face(new THREE.TorusGeometry(0.28 * u, 0.2 * u, 6, 10).rotateY(PI / 2), pink, a, { out: out + 0.15 * u, off: [0, 0, 0.35 * u] });
    } else if (expr === 'angry') {
      for (const y of [0.18, -0.18]) F.face(tube(arcPts(3 * u * w, -PI / 2 - 0.3, -PI / 2 + 0.3, y * u + 3 * u * w, 0, 0.1 * u), 0.2 * u, 8, 5), pink, a, { out });
    } else if (expr === 'dizzy') {
      const pts = [];
      for (let j = 0; j <= 8; j++) { const t = j / 8 - 0.5; pts.push(new THREE.Vector3(0.1 * u, Math.sin(t * 4 * PI) * 0.22 * u, t * 2.2 * u * w)); }
      F.face(tube(pts, 0.24 * u, 12, 5), pink, a, { out });
    } else {
      F.face(tube(arcPts(1.2 * u * w, -PI + 0.55, -0.55, 0.75 * u, 0, 0.1 * u), 0.3 * u, 10, 5), pink, a, { out });
      F.face(tube(arcPts(3 * u * w, -PI / 2 - 0.32, -PI / 2 + 0.32, 3.25 * u * w, 0, 0.1 * u), 0.25 * u, 7, 5), shade(pink, 0.9), a, { out });
      F.face(dome(0.1 * u, 5, 2), '#ffffff', a, { out: out + 0.38 * u, off: [0, -0.62 * u, 0.4 * u] });
    }
    return;
  }
  if (style === 'beak') {
    const or = hero.colors.accent;
    const open = { happy: 0.35, shocked: 0.8, pop: 0.8, angry: 0.05, dizzy: 0.45, smug: 0.0 }[expr] ?? 0.3;
    const tilt = expr === 'angry' ? -0.25 : expr === 'smug' ? 0.15 : 0;
    F.face(cone(0.75 * u, 1.5 * u, 6), or, a, { out: out + 0.55 * u, off: [0, 0.18 * u, 0], r: [0, 0, -PI / 2 + tilt], s: [0.6, 1, 1] });
    F.face(cone(0.58 * u, 1.05 * u, 6), shade(or, 0.85), a, { out: out + 0.4 * u, off: [0, -0.2 * u - open * 0.3 * u, expr === 'dizzy' ? 0.2 * u : 0], r: [0, 0, -PI / 2 - open * 0.6], s: [0.5, 1, 1] });
    if (open > 0.1) F.face(dome(0.45 * u, 8, 2), dark, a, { out, off: [0, -0.15 * u, 0], s: [0.3, 0.6 + open * 0.5, 1] });
    return;
  }
  const cat = style === 'grin' && hero.species === 'cat';
  if (expr === 'happy') {
    if (cat) {
      for (const s of [-1, 1]) F.face(tube(arcPts(0.42 * u, -PI + 0.1, -0.1, 0.1 * u, s * 0.42 * u, 0.02 * u), 0.1 * u, 8, 3), dark, a, { out });
    } else {
      F.face(dome(u, 10, 2, BOTTOM[0], BOTTOM[1]), dark, a, { out, s: [0.32, 0.9, 1.25 * w] });
      if (f.tongueOut) F.face(capsule(0.3 * u, 0.6 * u, 6), TONGUE, a, { out: out + 0.25 * u, off: [0.1 * u, -0.9 * u, 0.15 * u], r: [0.3, 0, 0], s: [0.6, 1, 1.2] });
      else F.face(dome(0.5 * u, 7, 2), TONGUE, a, { out, off: [0.18 * u, -0.5 * u, 0.12 * u], s: [0.4, 0.55, 0.9 * Math.min(w, 1.4)] });
    }
  } else if (expr === 'angry') {
    const ww = (cat ? 0.75 : 1) * w;
    F.face(new THREE.BoxGeometry(0.2 * u, 0.62 * u, 1.75 * u * ww), dark, a, { out });
    F.face(new THREE.BoxGeometry(0.2 * u, 0.4 * u, 1.55 * u * ww), WHITE, a, { out: out + 0.03 * u });
    for (const z of [-0.4, 0.4]) F.face(new THREE.BoxGeometry(0.2 * u, 0.42 * u, 0.06 * u), dark, a, { out: out + 0.05 * u, off: [0, 0, z * u * ww] });
  } else if (expr === 'shocked' || expr === 'pop') {
    const big = expr === 'pop' ? 1.9 : 1;
    F.face(dome(0.55 * u * big, 10, 2), dark, a, { out, off: [0, -0.15 * u * (big - 1), 0], s: [0.3, 1.3, 0.95] });
    F.face(dome(0.3 * u * big, 8, 2), TONGUE, a, { out: out + 0.06 * u, off: [0, -0.45 * u * big, 0], s: [0.3, 0.5, 1] });
  } else if (expr === 'dizzy') {
    const pts = [];
    for (let j = 0; j <= 8; j++) { const t = j / 8 - 0.5; pts.push(new THREE.Vector3(0.03 * u, Math.sin(t * 4 * PI) * 0.18 * u, t * 1.9 * u * w)); }
    F.face(tube(pts, 0.12 * u, 14, 4), dark, a, { out });
  } else if (expr === 'smug') {
    F.face(tube(arcPts(0.85 * u * w, -PI * 0.62, -0.12, 0.55 * u, 0.15 * u, 0.03 * u), 0.12 * u, 10, 4), dark, a, { out });
  }
  if (f.teeth && (expr === 'happy' || expr === 'smug')) {
    if (f.teeth === 'buck') for (const z of [-0.13, 0.13]) F.face(new THREE.BoxGeometry(0.06 * u, 0.42 * u, 0.24 * u), WHITE, a, { out: out + 0.1 * u, off: [0, -0.2 * u, z * u] });
    else for (const z of [-0.75, 0.75]) F.face(cone(0.12 * u, 0.32 * u, 4), WHITE, a, { out: out + 0.08 * u, off: [0, -0.18 * u, z * u * w], r: [PI, 0, 0] });
  }
}

// ---------------------------------------------------------------------------------------
// BODY (rig frame: origin at the hips, +x forward). Returns {B, neckY, shoulders, arm}
function buildBody(hero, L, sz) {
  const col = hero.colors;
  const B = new Builder();
  const lift = L.cushion ? 0.07 : 0;
  const bm = L.body || 1;
  const ell = (color, p, r, seg = [10, 7], rot = [0, 0, 0], decal = false) => B.add(sphere(seg[0], seg[1]), color, { p: [p[0], p[1] + lift, p[2]], s: r, r: rot, decal });
  const kind = L.kind;
  let torso = L.top === 'hoodie' ? col.accent : col.main;
  const legCol = kind === 'coin' ? '#2a2140' : col.main;
  const footCol = kind === 'penguin' ? col.accent : kind === 'coin' ? col.accent : shade(col.second, 0.95);
  let neckY = 0.4 * sz + lift;
  const arm = { sleeve: torso, mitt: kind === 'dog' || kind === 'cat' ? col.second : kind === 'coin' ? WHITE : kind === 'penguin' ? col.main : shade(col.main, 1.1), thick: L.arm || 1 };
  if (L.top === 'tank') arm.sleeve = col.main;

  if (L.cushion) {
    B.add(sphere(10, 5), col.accent, { p: [0, 0.03, 0], s: [0.24, 0.06, 0.24] });
  }
  if (kind === 'coin') {
    ell(col.main, [0, 0.12 * sz, 0], [0.1, 0.1, 0.11], [8, 6]);
    B.add(new THREE.CylinderGeometry(0.03, 0.03, 0.22, 6, 1), shade(col.main, 0.85), { p: [0, 0.27, 0] });
    neckY = 0.36;
  } else if (kind === 'cloud') {
    ell(col.main, [0, 0.2 * sz, 0], [0.2 * sz, 0.2 * sz, 0.22 * sz], [10, 7]);
    ell(col.second, [0.06, 0.1 * sz, 0.12], [0.13, 0.13, 0.13], [8, 6]);
    ell(col.main, [0.04, 0.1 * sz, -0.13], [0.14, 0.13, 0.14], [8, 6]);
    neckY = 0.36 * sz;
  } else if (kind === 'penguin') {
    ell(col.main, [0, 0.22 * sz, 0], [0.21 * sz, 0.26 * sz, 0.21 * sz], [11, 7]);
    B.face(dome(0.2 * sz, 9, 3), col.second, anchor([0, 0.22 * sz + lift, 0], [0.21 * sz, 0.26 * sz, 0.21 * sz], 0, -0.05), { out: -0.03, s: [0.55, 1.3, 1.05], decal: false });
    neckY = 0.44 * sz;
  } else {
    const tr = [0.155 * sz * bm, 0.22 * sz, 0.165 * sz * bm];
    ell(torso, [0, 0.22 * sz, 0], tr, [11, 7]);
    if (L.top === 'tank') {
      B.add(new THREE.SphereGeometry(1, 12, 6, 0, 2 * PI, PI * 0.4, PI * 0.6), col.accent, { p: [0, 0.22 * sz + lift, 0], s: [tr[0] * 1.06, tr[1] * 1.04, tr[2] * 1.06] });
      for (const s of [-1, 1]) ell(col.main, [0.1 * sz, 0.33 * sz, s * 0.075 * sz], [0.07, 0.07, 0.075], [8, 6]);
    } else {
      B.face(dome(0.12 * sz, 8, 2), L.top === 'hoodie' ? shade(col.accent, 0.85) : col.second, anchor([0, 0.22 * sz + lift, 0], tr, 0, -0.1), { out: -0.012, s: [0.4, 1.25, 1] });
    }
    if (L.top === 'hoodie') for (const s of [-1, 1]) B.add(capsule(0.008, 0.08, 4), WHITE, { p: [0.15 * sz, 0.32 * sz + lift, s * 0.04], r: [0, 0, 0.15] });
    if (L.ink) B.add(tube(arcPts(0.12, -PI * 0.85, -PI * 0.3, 0.3, 0, 0, 6), 0.007, 8, 3), col.second, { p: [0.15 * sz, -0.1, 0], r: [0, 0, 0] });
  }
  // legs (thighs forward, shins down to the pedals) + feet
  const lr = 0.048 * sz * (kind === 'coin' ? 0.4 : 1) * (kind === 'penguin' ? 0.8 : 1);
  for (const s of [-1, 1]) {
    const z = s * 0.085 * sz;
    B.add(capsule(lr, 0.2 * sz, 5), legCol, { p: [0.14 * sz, 0.06 + lift, z], r: [0, 0, PI / 2] });
    B.add(new THREE.CylinderGeometry(lr * 0.9, lr * 0.9, 0.14 * sz, 5, 1, true), legCol, { p: [0.28 * sz, 0.0 + lift, z], r: [0, 0, 0.35] });
    ell(footCol, [0.33 * sz, -0.07 * sz + lift, z], [0.075 * sz, 0.04 * sz, 0.055 * sz], [6, 4]);
  }
  // tails
  const tail = L.tail;
  if (tail === 'curl') {
    B.add(new THREE.TorusGeometry(0.065 * sz, 0.03 * sz, 4, 8, PI * 1.5), col.main, { p: [-0.18 * sz, 0.16 * sz + lift, 0], r: [0, 0, 0.6] });
  } else if (tail === 'cat') {
    const pts = [[-0.12, 0.05], [-0.25, 0.08], [-0.3, 0.22], [-0.24, 0.35]].map(([x, y]) => new THREE.Vector3(x * sz, y * sz + lift, 0.02));
    B.add(tube(pts, 0.025 * sz, 8, 4), col.main, {});
  } else if (tail === 'squirrel') {
    const tp = [[-0.2, 0.12, 0.11], [-0.3, 0.32, 0.14], [-0.28, 0.56, 0.15], [-0.16, 0.76, 0.12]];
    tp.forEach(([x, y, r], i) => ell(i === 3 ? col.second : col.main, [x * sz, y * sz, 0], [r * sz, r * sz, r * 0.85 * sz], [8, 5]));
  } else if (tail === 'stub') {
    ell(col.main, [-0.16 * sz, 0.08 * sz, 0], [0.045, 0.045, 0.045], [6, 4]);
  }
  // body accessories
  const acc = L.acc || [];
  if (acc.includes('bat')) {
    B.add(new THREE.CylinderGeometry(0.04, 0.017, 0.6, 7, 1), col.accent, { p: [-0.13, 0.5 + lift, 0.13], r: [0.55, 0, 0.45] });
    B.add(new THREE.CylinderGeometry(0.019, 0.019, 0.05, 6, 1), '#e23b3b', { p: [-0.02, 0.26 + lift, -0.02], r: [0.55, 0, 0.45] });
  }
  if (acc.includes('peanut')) {
    const pc = col.accent;
    ell(pc, [0.17 * sz, 0.17 * sz, 0], [0.065, 0.07, 0.06], [7, 5]);
    ell(pc, [0.18 * sz, 0.27 * sz, 0], [0.058, 0.062, 0.055], [7, 5]);
    B.add(new THREE.TorusGeometry(0.05, 0.006, 3, 10), shade(pc, 0.75), { p: [0.18 * sz, 0.22 * sz + lift, 0], r: [PI / 2, 0.15, 0], decal: true });
  }
  if (acc.includes('scarf')) {
    B.add(new THREE.TorusGeometry(0.16 * sz, 0.045 * sz, 4, 12), col.accent, { p: [0, neckY - 0.02, 0], r: [PI / 2, 0, 0] });
    B.add(new THREE.BoxGeometry(0.035, 0.18, 0.07), col.accent, { p: [-0.12 * sz, neckY - 0.11, 0.09], r: [0.25, 0, -0.35] });
  }
  return { B, neckY, lift, shoulders: [-1, 1].map((s) => new THREE.Vector3(0.03 * sz, (kind === 'coin' ? 0.22 : 0.36 * sz) + lift, s * (kind === 'penguin' ? 0.2 : 0.15) * sz * (kind === 'coin' ? 0.8 : 1))), arm };
}

function buildArm(arm, L0, sz) {
  const B = new Builder();
  const r = 0.04 * arm.thick * sz;
  const mr = Math.max(0.05, 0.062 * Math.sqrt(arm.thick)) * Math.max(0.85, sz);
  B.add(capsule(r, Math.max(0.05, L0 - mr - r), 5), arm.sleeve, { p: [(L0 - mr) / 2, 0, 0], r: [0, 0, PI / 2] });
  if (arm.thick > 1.4) B.add(sphere(6, 4), arm.sleeve, { p: [L0 * 0.38, 0.015, 0], s: [0.1, 0.075, 0.075] }); // bicep
  B.add(sphere(7, 5), arm.mitt, { p: [L0, 0, 0], s: [mr, mr * 0.95, mr * 1.05] });
  B.add(sphere(5, 3), arm.mitt, { p: [L0 - 0.01, mr * 0.75, 0], s: [mr * 0.42, mr * 0.42, mr * 0.42] });
  return B.build();
}

function buildStars(y) {
  const B = new Builder();
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * 2 * PI;
    B.add(star(0.045, 0.02, 0.014), '#fff27a', { p: [Math.cos(a) * 0.2, y + Math.sin(a * 2) * 0.015, Math.sin(a) * 0.2], r: [0, -a, 0] });
  }
  return B.build();
}

function buildShades(a, R) {
  // MOG: chunky pixel sunglasses, built from blocks in the face frame (our own design)
  const B = new Builder();
  const b = 0.034 * R / 0.2 * 0.7;
  const rows = [
    '##############',
    '.#####..#####.',
    '.#+###..#+###.',
    '..###....###..',
  ];
  rows.forEach((row, ry) => {
    // one box per run of equal pixels (keeps the triangle count low)
    for (let cx = 0; cx < row.length;) {
      const ch = row[cx];
      let n = 1;
      while (cx + n < row.length && row[cx + n] === ch) n++;
      if (ch !== '.') {
        const mid = cx + (n - 1) / 2 - (row.length - 1) / 2;
        B.face(new THREE.BoxGeometry(b * 0.9, b, b * n), ch === '+' ? '#ffffff' : '#111111', a, { out: 0.036 * R / 0.2 + (ch === '+' ? 0.001 : 0), off: [0, -ry * b, mid * b], decal: false });
      }
      cx += n;
    }
  });
  for (const s of [-1, 1]) B.face(new THREE.BoxGeometry(0.2 * R / 0.2 * 0.8, b * 0.7, b * 0.6), '#111111', a, { out: 0.036 * R / 0.2 - 0.08, off: [0, 0, s * 6.6 * b], decal: false });
  return B.build();
}

// ---------------------------------------------------------------------------------------
const DEFAULT_WHEEL = { center: [0.38, 0.29, 0], radius: 0.155, tilt: -0.65 };

/**
 * Builds a driver hero. See the CONTRACT at the top of this file.
 * @param {string} id hero id (lowercase ticker) or alias
 */
export function makeCharacter(id = DEFAULT_CHARACTER, { outline = true, thickness = 0.025, withWheel = false, wheel = DEFAULT_WHEEL } = {}) {
  const hero = characterById(id);
  const L = LOOKS[hero.id] || LOOKS.pepe;
  const sz = L.size || 1;
  const mat = makeToonMaterial({ vertexColors: true, bands: 4, rim: 0.42 });
  const own = [];
  const thick = thickness * (L.outlineMul || 1);
  const W = { ...DEFAULT_WHEEL, ...wheel };

  const root = new THREE.Group();
  root.name = `hero_${hero.id}`;
  const rig = new THREE.Group();
  rig.name = 'leanRig';
  root.add(rig);

  // body
  const body = buildBody(hero, L, sz);
  const bodyGeo = body.B.build({ ao: { strength: 0.3, downStrength: 0.3 } });
  own.push(bodyGeo);
  const bodyMesh = new THREE.Mesh(bodyGeo, mat);
  bodyMesh.name = 'heroBody';
  rig.add(bodyMesh);

  // head (neck pivot) with expression variants
  const headPivot = new THREE.Group();
  headPivot.name = 'head';
  headPivot.position.set(0, body.neckY, 0);
  rig.add(headPivot);
  const head = buildHead(hero, L, sz);
  const headBase = head.base.build({ ao: { strength: 0.22, downStrength: 0.35 } });
  own.push(headBase);
  const variants = new Map();
  const variantGeo = (st) => {
    const key = `${st.expr}|${st.blink ? 1 : 0}|${st.pop ? 1 : 0}`;
    let g = variants.get(key);
    if (!g) {
      const F = new Builder();
      buildFace(F, head.face, st, hero);
      const fg = F.build();
      g = mergeGeometries([headBase, fg], false);
      fg.dispose();
      g.computeBoundingSphere();
      variants.set(key, g);
    }
    return g;
  };
  const headMesh = new THREE.Mesh(variantGeo({ expr: 'happy', blink: false, pop: false }), mat);
  headMesh.name = 'heroHead';
  headPivot.add(headMesh);

  // arms: one instanced mesh, 2 instances, shoulder -> wheel grip
  const restGrips = gripPoints(W, 0);
  const L0 = (restGrips[0].distanceTo(body.shoulders[0]) + restGrips[1].distanceTo(body.shoulders[1])) / 2;
  const armGeo = buildArm(body.arm, L0, Math.max(0.85, sz));
  own.push(armGeo);
  const arms = new THREE.InstancedMesh(armGeo, mat, 2);
  arms.name = 'heroArms';
  arms.frustumCulled = false;
  rig.add(arms);
  const hands = [new THREE.Object3D(), new THREE.Object3D()];
  hands[0].name = 'handL';
  hands[1].name = 'handR';
  rig.add(hands[0], hands[1]);

  // dizzy stars
  const starGeo = buildStars(head.top + 0.06);
  own.push(starGeo);
  const stars = new THREE.Mesh(starGeo, mat);
  stars.name = 'dizzyStars';
  stars.visible = false;
  headPivot.add(stars);

  // MOG shades
  let shades = null;
  if (L.shades) {
    const ea = head.face.eyes[0];
    const a = anchor(ea.c, ea.r, 0, ea.el + (1.6 * 0.034 * (head.R / 0.2) * 0.7) / ea.r[1]);
    const sg = buildShades(a, head.R);
    own.push(sg);
    shades = new THREE.Mesh(sg, mat);
    shades.name = 'pixelShades';
    shades.userData.noOutline = true;
    headPivot.add(shades);
  }

  // optional showroom steering wheel
  let wheelSpin = null;
  if (withWheel) {
    const WB = new Builder();
    WB.add(new THREE.TorusGeometry(W.radius, 0.017, 5, 18), '#2a2a36', { r: [0, PI / 2, 0] });
    WB.add(new THREE.CylinderGeometry(0.04, 0.045, 0.04, 10), '#e23b3b', { p: [0.01, 0, 0], r: [0, 0, PI / 2] });
    for (const a of [PI / 2, -PI / 2, PI]) WB.add(new THREE.BoxGeometry(0.012, W.radius, 0.025), '#9aa3b5', { p: [0.005, (Math.cos(a) * W.radius) / 2, (Math.sin(a) * W.radius) / 2], r: [a, 0, 0] });
    const wg = WB.build();
    own.push(wg);
    const wr = new THREE.Group();
    wr.position.fromArray(W.center);
    wr.rotation.z = W.tilt;
    wheelSpin = new THREE.Mesh(wg, mat);
    wheelSpin.name = 'showroomWheel';
    wr.add(wheelSpin);
    root.add(wr);
  }

  if (outline) {
    addOutline(bodyMesh, { thickness: thick });
    addOutline(headMesh, { thickness: thick });
    addOutline(arms, { thickness: thick });
    addOutline(stars, { thickness: 0.012 });
    if (wheelSpin) addOutline(wheelSpin, { thickness: 0.015 });
  }
  const headHull = () => headMesh.children.find((c) => c.userData.isOutline);

  // ---------------- animation state
  let expression = 'happy';
  let holdT = 0;
  let t = Math.random() * 10;
  let blinkIn = 1 + Math.random() * 3;
  let blinkT = 0;
  let popT = 0;
  let popIn = 1.5 + Math.random() * 2;
  let sq = 0;
  let sqV = 0;
  let lean = 0;
  let headRoll = 0;
  let headRollV = 0;
  let cheerOn = false;
  let cheer = 0;
  let prevBoost = false;
  let shadesOff = 0;
  let shadesV = 0;
  let curKey = '';

  const applyHead = () => {
    const st = { expr: expression, blink: blinkT > 0 && !L.noBlink && expression !== 'dizzy' && expression !== 'shocked', pop: popT > 0 };
    const key = `${st.expr}|${st.blink ? 1 : 0}|${st.pop ? 1 : 0}`;
    if (key === curKey) return;
    curKey = key;
    const g = variantGeo(st);
    headMesh.geometry = g;
    const h = headHull();
    if (h) h.geometry = g;
  };

  root.setExpression = (name, hold = 0) => {
    const next = EXPRESSIONS.includes(name) ? name : 'happy';
    if (shades && next === 'smug' && expression !== 'smug') { shadesOff = 1; shadesV = 0; }
    expression = next;
    holdT = next !== 'happy' && hold > 0 ? hold : 0;
    applyHead();
    return root;
  };
  root.cheer = (on = true) => { cheerOn = !!on; return root; };

  const _g = [new THREE.Vector3(), new THREE.Vector3()];
  const _inv = new THREE.Quaternion();
  const _dir = new THREE.Vector3();
  const _up = new THREE.Vector3();
  const _mx = new THREE.Matrix4();
  const _qa = new THREE.Quaternion();
  const _sc = new THREE.Vector3();

  const setArms = (wheelAngle) => {
    const grips = gripPoints(W, wheelAngle, _g);
    _inv.copy(rig.quaternion).invert();
    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const sh = body.shoulders[i];
      const target = grips[i].applyQuaternion(_inv);
      if (cheer > 0.001) {
        _up.set(sh.x - 0.05 + Math.sin(t * 11 + i * 2) * 0.08, sh.y + 0.5, sh.z + s * 0.22);
        target.lerp(_up, cheer);
      }
      _dir.subVectors(target, sh);
      const len = _dir.length();
      _dir.multiplyScalar(1 / Math.max(1e-6, len));
      _qa.setFromUnitVectors(X, _dir);
      const k = Math.max(0.75, Math.min(1.3, len / L0));
      _mx.compose(sh, _qa, _sc.set(k, 1, 1));
      arms.setMatrixAt(i, _mx);
      hands[i].position.copy(sh).addScaledVector(_dir, L0 * k);
    }
    arms.instanceMatrix.needsUpdate = true;
  };

  root.update = (dt, { steer = 0, accel = 1, hit = false, boost = false, finish = false, overtake = false, wheelAngle } = {}) => {
    dt = Math.max(0, Math.min(0.1, dt || 0));
    t += dt;
    if (hit) { sq = 1; sqV = 0; root.setExpression('dizzy', 1.6); if (L.pop) popT = 0.35; }
    if (overtake) root.setExpression('smug', 1.4);
    if (L.pop && boost && !prevBoost) popT = 0.35;
    prevBoost = boost;
    // squash spring (ease-out-back like overshoot). Springs are sub-stepped (<= 1/60 s,
    // semi-implicit Euler): one long frame (GC hitch, slow GPU) used to blow them up and
    // the hero's scale ran off to infinity, i.e. the driver vanished from the kart.
    const nSub = Math.max(1, Math.ceil(dt * 60));
    const hs = dt / nSub;
    for (let i = 0; i < nSub; i++) {
      sqV += (-260 * sq - 13 * sqV) * hs;
      sq += sqV * hs;
    }
    sq = Math.max(-1, Math.min(1, sq));
    const cheering = cheerOn || finish;
    cheer += ((cheering ? 1 : 0) - cheer) * Math.min(1, dt * 6);
    const bob = Math.sin(t * (boost ? 24 : 9)) * 0.01 * (0.4 + accel) + cheer * Math.abs(Math.sin(t * 7)) * 0.07;
    root.position.y = bob;
    root.scale.set(1 + 0.16 * sq, 1 - 0.24 * sq, 1 + 0.16 * sq);
    // lean into the turn, head looks into the corner and lags behind (secondary motion)
    lean += (steer - lean) * Math.min(1, dt * 8);
    rig.rotation.x = lean * 0.12;
    rig.rotation.z = boost ? 0.06 : 0;
    for (let i = 0; i < nSub; i++) {
      headRollV += ((lean * 0.08 - headRoll) * 120 - headRollV * 9) * hs;
      headRoll += headRollV * hs;
    }
    headPivot.rotation.set(headRoll, -lean * 0.25, cheer * 0.25);
    if (expression === 'dizzy') {
      headPivot.rotation.x += Math.sin(t * 9) * 0.14;
      headPivot.rotation.z += Math.cos(t * 7) * 0.08;
      stars.visible = true;
      stars.rotation.y += dt * 6;
    } else stars.visible = false;
    // expression timers, blink, pop
    if (holdT > 0) { holdT -= dt; if (holdT <= 0) { holdT = 0; expression = 'happy'; } }
    if (cheering && expression !== 'dizzy') expression = 'happy';
    blinkIn -= dt;
    if (blinkT > 0) blinkT -= dt;
    if (blinkIn <= 0) { blinkT = 0.13; blinkIn = 2 + Math.random() * 3; }
    if (L.pop) {
      if (popT > 0) popT -= dt;
      popIn -= dt;
      if (popIn <= 0) { popT = 0.28; popIn = (cheering ? 0.5 : 1.4) + Math.random() * 2.2; }
    }
    applyHead();
    if (shades) {
      const target = expression === 'shocked' || expression === 'dizzy' ? 1 : 0;
      for (let i = 0; i < nSub; i++) {
        shadesV += ((target - shadesOff) * 90 - shadesV * 8) * hs;
        shadesOff += shadesV * hs;
      }
      shades.position.set(-0.02 * shadesOff, 0.16 * shadesOff, 0);
      shades.rotation.z = 0.5 * shadesOff;
    }
    const wa = wheelAngle !== undefined ? wheelAngle : lean * 0.6;
    if (wheelSpin) wheelSpin.rotation.x = wa;
    setArms(cheer > 0.999 ? 0 : wa);
  };

  root.setExpression('happy');
  setArms(0);
  const variantTris = () => tris(headMesh.geometry);
  const triangles = tris(bodyGeo) + variantTris() + 2 * tris(armGeo) + (shades ? tris(shades.geometry) : 0);
  root.userData = {
    id: hero.id, hero, head: headPivot, body: bodyMesh, armL: hands[0], armR: hands[1], arms, stars, rig,
    shades, triangles, drawCalls: (outline ? 6 : 3) + (shades ? 1 : 0),
    expression: () => expression,
    /** triangle count of the worst head variant built so far (+ body, arms, shades, stars) */
    maxTriangles() {
      let m = 0;
      for (const g of variants.values()) m = Math.max(m, tris(g));
      return tris(bodyGeo) + m + 2 * tris(armGeo) + (shades ? tris(shades.geometry) : 0) + tris(starGeo);
    },
    dispose() {
      for (const x of own) x.dispose();
      for (const g of variants.values()) g.dispose();
      variants.clear();
    },
  };
  return root;
}

/** grip points (hips-relative) at 9 and 3 o'clock of a wheel turned by `angle` */
function gripPoints(W, angle, out = [new THREE.Vector3(), new THREE.Vector3()]) {
  const axis = _v2.set(Math.cos(W.tilt), Math.sin(W.tilt), 0);
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1;
    out[i].set(0, 0, s * W.radius).applyAxisAngle(axis, angle);
    out[i].x += W.center[0] - 0.02;
    out[i].y += W.center[1] + 0.01;
    out[i].z += W.center[2];
  }
  return out;
}
