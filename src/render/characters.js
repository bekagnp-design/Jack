// The 20 driver heroes (one original cartoon animal/object per meme coin). Round 3 rebuild:
// every hero is sculpted from smooth warped spheres / lathes with vertex-colour fur markings,
// glossy cartoon eyes (sclera, iris gradient, pupil, two highlights, lids, lash line), brows,
// animated mouths and one or two signature accessories (ART.md section 5, ROUND3.md 7.1).
// Everything is procedural and original: no logos, no mascot art, no real people.
//
// CONTRACT
//   CHARACTERS: Hero[20]   {id, ticker, name, species, colors:{main, second, accent, eye},
//                           prop, personality, taunt, cues:string[]}
//   CHARACTER_IDS, DEFAULT_CHARACTER ('frogo' alias -> 'pepe'), characterById(id)
//   EXPRESSIONS = ['happy', 'angry', 'shocked', 'dizzy', 'smug', 'focused', 'cheer']
//   makeCharacter(id, {outline=true, thickness=0.025, withWheel=false, detail='full'|'lite',
//                      wheel={center:[0.38,0.29,0], radius:0.155, tilt:-0.65}}?) -> THREE.Group
//     - seated pose, origin at the seat contact point (hips), faces +x, ~0.8-0.95 m tall
//       when seated, head ~45-50% of the height. Both mitts hold the steering wheel described
//       by `wheel` (hips-relative). The kart owns the wheel mesh; `withWheel` adds one.
//     - .setExpression(name, hold=0)   hold > 0: back to 'happy' after `hold` seconds
//     - .cheer(on)                     arms up + bounce + 'cheer' face (finish / podium)
//     - .skillPose(t=0.8)              hero-specific skill pose for t seconds (POPCAT O mouth,
//                                      MOG shades drop, PEPE tongue face ...)
//     - .update(dt, {steer, accel, hit (edge), boost, finish, overtake (edge), wheelAngle?})
//     - userData: {id, hero, head (neck pivot), body, armL, armR, arms, stars, rig, shades,
//       triangles, drawCalls, expression(), maxTriangles(), dispose()}
//   Draw calls per hero: body + outline, head + outline, arms (instanced) + outline = 6
//   (+1 MOG shades, +1 dizzy stars only while dizzy). Full detail <= ~3000 triangles.
//   makeHeroLite(id, {wheel}) -> shared, cached light geometry for bot karts (kart-model.js):
//     {bodyGeo (hips frame, torso + legs + tail + static arms gripping the wheel at rest),
//      neckY, head(expr, blink, pop) -> geometry (cached), hero}
//   disposeHeroCaches()
// Gameplay-neutral: heroes never change physics. Render-only: Math.random is fine here.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { makeToonMaterial, addOutline, ensureOutlineNormals, bakeVertexAO } from './toon.js';

/** @typedef {{id:string,ticker:string,name:string,species:string,colors:{main:string,second:string,accent:string,eye:string},prop:string,personality:string,taunt:string,cues:string[]}} Hero */

/** @type {Hero[]} */
export const CHARACTERS = [
  { id: 'doge', ticker: 'DOGE', name: 'Biscuit', species: 'shiba', colors: { main: '#f0a83e', second: '#fff1d6', accent: '#ff6b3d', eye: '#2a1a10' }, prop: 'none', personality: 'Endlessly delighted; treats every crash as making a new friend.', taunt: 'Much fast. Very lead. Wow!', cues: ['golden shiba coat', 'cream cheek mask', 'raised cream brow dots', 'side-eye glance', 'curled tail', 'coin collar tag'] },
  { id: 'shib', ticker: 'SHIB', name: 'Kenji', species: 'shiba', colors: { main: '#e8692a', second: '#fff4e6', accent: '#e23b3b', eye: '#1e120c' }, prop: 'headband', personality: 'Disciplined little warrior who bows before overtaking you.', taunt: 'My racing line is sharper than your blade!', cues: ['red-orange shiba', 'sharp cheek tufts', 'red headband with long tails', 'determined brows', 'red belt'] },
  { id: 'pepe', ticker: 'PEPE', name: 'Lippo', species: 'frog', colors: { main: '#5cc84a', second: '#f6e27a', accent: '#ff6f91', eye: '#1b1030' }, prop: 'big-lips', personality: 'Smooth-talking pond crooner, blows kisses at the rear-view mirror.', taunt: 'Mwah! See you at the finish... from behind.', cues: ['wide lime frog head', 'big glossy pink lips', 'relaxed eyelids', 'cream belly', 'pink bow tie'] },
  { id: 'bonk', ticker: 'BONK', name: 'Bonko', species: 'dog', colors: { main: '#ff9a2a', second: '#fff0d0', accent: '#c4823f', eye: '#24160c' }, prop: 'bat', personality: 'Loud, bouncy slugger who swings first and asks never.', taunt: 'BONK! Go to slow lane!', cues: ['orange dog', 'tongue out grin', 'wooden bat on the shoulder', 'bandage on one ear'] },
  { id: 'wif', ticker: 'WIF', name: 'Wiffy', species: 'dog', colors: { main: '#d9964d', second: '#fff6e6', accent: '#ff8fc0', eye: '#24160c' }, prop: 'beanie', personality: 'Unbothered cosy pup; the hat stays on no matter what.', taunt: 'Hat stays on. Lead stays mine.', cues: ['tan pup', 'pink ribbed knit beanie pulled low', 'calm half-lidded eyes'] },
  { id: 'floki', ticker: 'FLOKI', name: 'Bjorn Barkson', species: 'dog', colors: { main: '#d98a3a', second: '#fff0d8', accent: '#8fb3d9', eye: '#1e120c' }, prop: 'viking-helmet', personality: 'Booming raider pup who sings sea shanties on straights.', taunt: 'To the great hall, via the inside line!', cues: ['horned steel helmet', 'braided fur beard', 'round shield on the back', 'leather boots'] },
  { id: 'brett', ticker: 'BRETT', name: 'Blu', species: 'blob-frog', colors: { main: '#4a8cf5', second: '#a9cdff', accent: '#ff9f1c', eye: '#0f1a3a' }, prop: 'hoodie', personality: 'Laid-back blue blob, drives one-handed, never in a hurry.', taunt: 'Chill, bro. You will catch me... eventually.', cues: ['blue blob-frog', 'blue hoodie with the hood up', 'relaxed half smile', 'chunky orange sneakers'] },
  { id: 'popcat', ticker: 'POPCAT', name: 'Popper', species: 'cat', colors: { main: '#f3c67a', second: '#fff6e8', accent: '#ff4d6d', eye: '#1b1030' }, prop: 'pop-mouth', personality: 'Hyper cat whose mouth pops open to a giant O on every bump.', taunt: 'POP! POP! POP!', cues: ['cream cat', 'mouth pops into a huge round O', 'pink collar with a bell'] },
  { id: 'mog', ticker: 'MOG', name: 'Mogsy', species: 'cat', colors: { main: '#9aa6b8', second: '#dfe6f0', accent: '#111111', eye: '#61f3ff' }, prop: 'pixel-shades', personality: 'Too cool to blink; pixel shades drop down when it overtakes.', taunt: 'Deal with it.', cues: ['grey tabby cat', 'deadpan smirk', '8-bit pixel shades', 'gold chain'] },
  { id: 'mew', ticker: 'MEW', name: 'Mewlet', species: 'cat', colors: { main: '#fbfaf7', second: '#ffc2d4', accent: '#7cc7ff', eye: '#3a6ea8' }, prop: 'none', personality: 'Tiny, polite, secretly ruthless. Barely reaches the wheel.', taunt: 'mew.', cues: ['tiny white kitten', 'pink ears and nose', 'huge blue eyes', 'booster cushion', 'blue bow'] },
  { id: 'turbo', ticker: 'TURBO', name: 'Turbo Tad', species: 'toad', colors: { main: '#7fae3a', second: '#e9d68a', accent: '#ff3b3b', eye: '#1b1030' }, prop: 'goggles', personality: 'Gym-bro toad who flexes at every checkpoint.', taunt: 'Leg day pays off!', cues: ['muscular warty toad', 'racing goggles on the forehead', 'red sweatband', 'red tank top', 'huge arms'] },
  { id: 'fwog', ticker: 'FWOG', name: 'Fwoggy', species: 'frog', colors: { main: '#9ad977', second: '#eaf8cf', accent: '#ffb3c7', eye: '#1b1030' }, prop: 'none', personality: 'Tiny derpy frog, eyes pointing two ways, somehow always on the racing line.', taunt: 'wat.', cues: ['small pale-green frog', 'eyes pointing two ways', 'tiny smile with tongue tip', 'pink blush'] },
  { id: 'neiro', ticker: 'NEIRO', name: 'Mochi', species: 'shiba-pup', colors: { main: '#ffd08a', second: '#fffdf8', accent: '#ff8fab', eye: '#2a1a10' }, prop: 'fluff', personality: 'Fluffy pup, all cheeks, wags so hard the kart wobbles.', taunt: 'Smol but speedy!', cues: ['fluffy cream shiba pup', 'huge round cheeks', 'fluff tufts', 'pink collar with heart tag'] },
  { id: 'pnut', ticker: 'PNUT', name: 'Nutty', species: 'squirrel', colors: { main: '#c8743a', second: '#f6dcc0', accent: '#e8c07a', eye: '#1e120c' }, prop: 'peanut', personality: 'Twitchy, protective of its peanut, chatters non-stop.', taunt: 'Hands off my peanut!', cues: ['russet squirrel', 'giant tail arc behind the seat', 'peanut hugged to the chest', 'buck teeth', 'ear tufts'] },
  { id: 'moodeng', ticker: 'MOODENG', name: 'Boing', species: 'pygmy-hippo', colors: { main: '#9a86b4', second: '#f2b8c6', accent: '#ffd21f', eye: '#1b1030' }, prop: 'none', personality: 'Chubby baby hippo, sassy and bitey, bounces in the seat.', taunt: 'Splash zone, coming through!', cues: ['round baby pygmy hippo', 'wet glossy grey-violet skin', 'pink cheeks', 'open-mouth sass', 'yellow swim ring'] },
  { id: 'pengu', ticker: 'PENGU', name: 'Waddles', species: 'penguin', colors: { main: '#26324a', second: '#ffffff', accent: '#ff9f1c', eye: '#111111' }, prop: 'scarf', personality: 'Round, cheerful slider who flaps its flippers on jumps.', taunt: 'Slide left, slide right, slide past you!', cues: ['round navy penguin', 'white face and belly', 'orange beak and feet', 'striped scarf'] },
  { id: 'goat', ticker: 'GOAT', name: 'Sir Gruff', species: 'goat', colors: { main: '#f1eee6', second: '#c9b79a', accent: '#ffc83d', eye: '#3a2a10' }, prop: 'tiny-crown', personality: 'Self-declared greatest of all time, tiny crown always crooked.', taunt: 'Greatest. Of. All. Track.', cues: ['white goat', 'curled golden horns', 'tiny crooked crown', 'goatee', 'royal red cape'] },
  { id: 'not', ticker: 'NOT', name: 'Coinboy', species: 'coin', colors: { main: '#ffc83d', second: '#fff1a8', accent: '#3a8bff', eye: '#1b1030' }, prop: 'arms-legs', personality: 'A grinning gold coin with noodle arms; tap-tap-taps the wheel.', taunt: 'Not even close!', cues: ['gold coin body', 'embossed face', 'blue edge ring', 'noodle arms and legs', 'blue sneakers'] },
  { id: 'dogs', ticker: 'DOGS', name: 'Sketch', species: 'dog', colors: { main: '#ffffff', second: '#1b1b1f', accent: '#38b6ff', eye: '#1b1b1f' }, prop: 'ink-patch', personality: 'Hand-drawn doodle dog, wobbly ink lines, loyal to the pack.', taunt: 'Woof. Drawn to win.', cues: ['white doodle dog', 'thick wobbly ink lines', 'one black ear and eye patch', 'blue collar'] },
  { id: 'fart', ticker: 'FART', name: 'Puff', species: 'gas-cloud', colors: { main: '#b5e84f', second: '#d8f7a8', accent: '#6a3dff', eye: '#1b1030' }, prop: 'none', personality: 'Friendly green cloud buddy, giggles, leaves a harmless trail.', taunt: 'Smell ya later!', cues: ['green puffy cloud', 'swirl cheeks', 'trailing puffs', 'giggly face'] },
];

export const CHARACTER_IDS = CHARACTERS.map((c) => c.id);
const ALIASES = { frogo: 'pepe' };
export const DEFAULT_CHARACTER = 'frogo';

export function characterById(id) {
  const key = ALIASES[id] || id;
  return CHARACTERS.find((c) => c.id === key) || CHARACTERS.find((c) => c.id === 'pepe');
}

export const EXPRESSIONS = ['happy', 'angry', 'shocked', 'dizzy', 'smug', 'focused', 'cheer'];

// ---------------------------------------------------------------------------------------
// Kit: every part becomes non-indexed {position, normal, color} so all parts of a hero merge
// into one geometry (one draw call, one shared vertex-coloured toon material).
const PI = Math.PI;
const X = new THREE.Vector3(1, 0, 0);
const INK = '#1b1030';
const MOUTH = '#4a1028';
const TONGUE = '#ff7a9a';
const WHITE = '#fffaf0';
const PURE = '#ffffff';

const FULL_SEG = 0.7;
const LITE_SEG = 0.45;
const BIGW = () => (SEG >= FULL_SEG ? 16 : 6);
const BIGH = () => (SEG >= FULL_SEG ? 12 : 4);
let SEG = 1; // detail factor of the build in progress (builds are synchronous)
const sg = (n, min = 5) => Math.max(min, Math.round(n * SEG));

const _cc = new Map();
function C(x) {
  if (x && x.isColor) return x;
  let c = _cc.get(x);
  if (!c) { c = new THREE.Color(x); _cc.set(x, c); }
  return c;
}
function shade(hex, f) {
  const c = C(hex).clone();
  if (f >= 1) c.lerp(new THREE.Color(1, 1, 1), Math.min(1, f - 1));
  else c.multiplyScalar(f);
  return c;
}
const mix = (a, b, t) => C(a).clone().lerp(C(b), Math.max(0, Math.min(1, t)));
const sm = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};


/**
 * Clips a smooth mesh by planes f(x,y,z) = 0 and bakes a flat colour per piece: razor-sharp
 * two-tone boundaries (cheek masks) without muddy vertex-colour blending, for ~2 extra
 * triangles per crossed triangle. pick(bits) gets one boolean per plane (f >= 0 side).
 */
function clipSplit(geo, fns, pick) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const P = g.getAttribute('position');
  const N = g.getAttribute('normal');
  let polys = [];
  for (let i = 0; i < P.count; i += 3) {
    const vs = [];
    for (let j = 0; j < 3; j++) vs.push({ p: [P.getX(i + j), P.getY(i + j), P.getZ(i + j)], n: [N.getX(i + j), N.getY(i + j), N.getZ(i + j)] });
    polys.push({ vs, bits: [] });
  }
  const lerpV = (a, b, t) => ({ p: a.p.map((x, k) => x + (b.p[k] - x) * t), n: a.n.map((x, k) => x + (b.n[k] - x) * t) });
  for (const fn of fns) {
    const next = [];
    for (const poly of polys) {
      const d = poly.vs.map((v) => fn(v.p[0], v.p[1], v.p[2]));
      for (const side of [true, false]) {
        const out = [];
        const m = poly.vs.length;
        for (let k = 0; k < m; k++) {
          const a = poly.vs[k];
          const b = poly.vs[(k + 1) % m];
          const da = d[k];
          const db = d[(k + 1) % m];
          const ina = side ? da >= 0 : da < 0;
          const inb = side ? db >= 0 : db < 0;
          if (ina) out.push(a);
          if (ina !== inb) out.push(lerpV(a, b, da / (da - db)));
        }
        if (out.length >= 3) next.push({ vs: out, bits: [...poly.bits, side] });
      }
    }
    polys = next;
  }
  const pos = [];
  const nor = [];
  const col = [];
  for (const poly of polys) {
    const c = C(pick(poly.bits));
    for (let k = 1; k < poly.vs.length - 1; k++) {
      for (const v of [poly.vs[0], poly.vs[k], poly.vs[k + 1]]) {
        pos.push(...v.p);
        const l = Math.hypot(...v.n) || 1;
        nor.push(v.n[0] / l, v.n[1] / l, v.n[2] / l);
        col.push(c.r, c.g, c.b);
      }
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

function prep(geo, col, flat = false) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && !(col === null && k === 'color')) g.deleteAttribute(k);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (col === null) return g; // colours were baked by clipSplit
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const n = pos.count;
  const arr = new Float32Array(n * 3);
  if (typeof col === 'function' && flat) {
    // flat toon steps: one colour per triangle, evaluated at its centroid (crisp colour edges)
    for (let i = 0; i + 2 < n; i += 3) {
      const cx = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3;
      const cy = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3;
      const cz = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      const c = C(col(cx, cy, cz, nor.getX(i), nor.getY(i), nor.getZ(i)));
      for (let k = 0; k < 3; k++) { arr[(i + k) * 3] = c.r; arr[(i + k) * 3 + 1] = c.g; arr[(i + k) * 3 + 2] = c.b; }
    }
  } else if (typeof col === 'function') {
    for (let i = 0; i < n; i++) {
      const c = C(col(pos.getX(i), pos.getY(i), pos.getZ(i), nor.getX(i), nor.getY(i), nor.getZ(i)));
      arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
    }
  } else {
    const c = C(col);
    for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  }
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

let WOBBLE = 0; // hand-drawn outline wobble of the build in progress (DOGS)
/** modulate the outline hull thickness by a smooth function of position: a wobbly pen line, never a crack */
function wobbleOutline(g, amp) {
  const pos = g.getAttribute('position');
  const on = g.getAttribute('outlineNormal');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const w = 1 + amp * (0.55 * Math.sin(x * 61 + z * 37 + y * 23) + 0.45 * Math.sin(y * 83 - x * 29 + z * 47 + 1.3));
    on.setXYZ(i, on.getX(i) * w, on.getY(i) * w, on.getZ(i) * w);
  }
}

class Builder {
  constructor() { this.main = []; this.decals = []; this.wobble = WOBBLE; }
  /** add in the builder frame: p position, r euler, s scale */
  add(geo, color, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1], decal = false, flat = false } = {}) {
    const g = prep(geo, color, flat);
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
      if (this.wobble > 0) { wobbleOutline(m, this.wobble); const ca = m.getAttribute('color'); for (let i = 0; i < ca.array.length; i++) ca.array[i] *= 1.16; }
      out.push(m);
    }
    if (this.decals.length) {
      const d = merge(this.decals);
      d.setAttribute('outlineNormal', new THREE.BufferAttribute(new Float32Array(d.getAttribute('position').count * 3), 3));
      out.push(d);
    }
    this.main = [];
    this.decals = [];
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

/** smooth unit sphere; optional warp(v: Vector3) mutates each (welded) vertex */
function ball(w = 16, h = 12, warp = null, minW = 6, minH = 4) {
  let g = new THREE.SphereGeometry(1, sg(w, minW), sg(h, minH));
  if (!warp) return g;
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const m = mergeVertices(g);
  g.dispose();
  g = m;
  const p = g.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    warp(v);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
/** spherical cap facing +x (flatten with s[0]); phi range picks a wedge (half lids, mouths) */
const dome = (r, seg = 12, rings = 3, phiStart = 0, phiLen = 2 * PI, min = 5) =>
  new THREE.SphereGeometry(r, sg(seg, min), Math.max(1, Math.round(rings * Math.min(1, SEG + 0.2))), phiStart, phiLen, 0, PI / 2).rotateZ(-PI / 2);
const TOP = [-PI / 2, PI]; // upper half wedge of a dome
const BOTTOM = [PI / 2, PI]; // lower half wedge
function tube(points, radius, segs = 12, radial = 5, closed = false) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, closed), sg(segs, 3), radius, sg(radial, 3), closed);
}
/** tube with a radius profile r(t) (tapering horns, tails, braids); open ends are capped */
function taper(points, rfn, segs = 14, radial = 7) {
  const curve = new THREE.CatmullRomCurve3(points);
  const S = sg(segs, 4);
  const Rr = sg(radial, 4);
  const frames = curve.computeFrenetFrames(S, false);
  const pos = [];
  const idx = [];
  for (let i = 0; i <= S; i++) {
    const t = i / S;
    const P = curve.getPointAt(t);
    const r = rfn(t);
    for (let j = 0; j < Rr; j++) {
      const a = (j / Rr) * 2 * PI;
      const N = frames.normals[i];
      const B = frames.binormals[i];
      pos.push(P.x + r * (Math.cos(a) * N.x + Math.sin(a) * B.x), P.y + r * (Math.cos(a) * N.y + Math.sin(a) * B.y), P.z + r * (Math.cos(a) * N.z + Math.sin(a) * B.z));
    }
  }
  for (let i = 0; i < S; i++) {
    for (let j = 0; j < Rr; j++) {
      const a = i * Rr + j;
      const b = i * Rr + ((j + 1) % Rr);
      const c = (i + 1) * Rr + j;
      const d = (i + 1) * Rr + ((j + 1) % Rr);
      idx.push(a, b, c, b, d, c);
    }
  }
  // caps
  for (const [ring, tt, flip] of [[0, 0, true], [S, 1, false]]) {
    const P = curve.getPointAt(tt);
    const ci = pos.length / 3;
    pos.push(P.x, P.y, P.z);
    for (let j = 0; j < Rr; j++) {
      const a = ring * Rr + j;
      const b = ring * Rr + ((j + 1) % Rr);
      if (flip) idx.push(ci, b, a); else idx.push(ci, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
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
const V = (x, y, z) => new THREE.Vector3(x, y, z);
/** closed elliptic ring (xz plane, at height y) with a round tube: bands, rims, belts */
function ellRing(rx, rz, r, y = 0, seg = 32, radial = 6) {
  const pts = [];
  const n = sg(seg, 10);
  for (let i = 0; i < n; i++) { const a = (i / n) * 2 * PI; pts.push(V(rx * Math.cos(a), y, rz * Math.sin(a))); }
  return tube(pts, r, n, radial, true);
}
function cone(r, h, radial = 10, hs = 1) { return new THREE.ConeGeometry(r, h, sg(radial, 4), hs); }
function capsule(r, len, radial = 8, caps = 3) { return new THREE.CapsuleGeometry(r, len, Math.max(1, Math.round(caps * SEG)), sg(radial, 4)); }
function rbox(w, h, d, r = 0.2) {
  // rounded box: a superellipsoid-ish warped sphere (soft bevels everywhere)
  return ball(12, 8, (v) => {
    const k = 1 - r;
    v.set(Math.sign(v.x) * Math.pow(Math.abs(v.x), k), Math.sign(v.y) * Math.pow(Math.abs(v.y), k), Math.sign(v.z) * Math.pow(Math.abs(v.z), k));
  }).scale(w / 2, h / 2, d / 2);
}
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
/** rounded triangular ear (tip up, thin along x, front = +x) */
function earGeo(w, h, d = 0.36) {
  return ball(11, 7, (v) => {
    const t = (v.y + 1) / 2; // 0 base .. 1 tip
    const k = Math.pow(1 - t, 0.85) * 0.96 + 0.04;
    v.x *= d * (0.4 + 0.6 * k);
    v.z *= k;
    v.y = t - 0.42;
  }).scale(w, h, w);
}
/** ear colour: inner patch on the front face */
const earPaint = (outer, inner, w, h) => (x, y, z, nx) => {
  const t = y / h + 0.42;
  const k = Math.pow(Math.max(0, 1 - t), 0.85) * 0.96 + 0.04;
  return nx > 0.25 && t > 0.06 && t < 0.86 && Math.abs(z) < w * k * 0.62 ? inner : outer;
};
/** t (0..1) along a curve for a point near it: stripes / tips on tails, horns, scarves (hard colour seams) */
function curveT(curve, n = 48) {
  const pts = curve.getSpacedPoints(n);
  return (x, y, z) => {
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i <= n; i++) {
      const q = pts[i];
      const dd = (q.x - x) ** 2 + (q.y - y) ** 2 + (q.z - z) ** 2;
      if (dd < bd) { bd = dd; best = i; }
    }
    return best / n;
  };
}
/** hard-edged spherical cap patch around the direction (az, el) of a unit sphere (angular radius `ang`) */
function capGeo(az, el, ang, seg = 20, rings = 4) {
  const g = new THREE.SphereGeometry(1, sg(seg, 8), Math.max(2, Math.round(rings * Math.min(1, SEG + 0.2))), 0, 2 * PI, 0, ang);
  const d = V(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d));
  return g;
}
const tris = (g) => (g ? (g.index ? g.index.count : g.getAttribute('position').count) / 3 : 0);

// ---------------------------------------------------------------------------------------
// Per-hero look (data). fam picks the head/body family; everything else tunes it.
const LOOKS = {
  doge: { fam: 'dog', tilt: 0.2, mask: 'shiba', hardMask: true, cheek: 0.26, ears: 'pointy', earH: 0.66, earW: 0.34, brows: 'dots', browCol: '#fffaf0', browScale: 2.3, browRim: true, look: [0.02, -0.4], lid: 0.2, thinRim: true, iris: '#9a5a26', mouth: 'dog', mouthOpen: 0.9, tail: 'curl', collar: '#ff6b3d', tag: 'coin', feet: 'paw' },
  shib: { fam: 'dog', mask: 'shiba', hardMask: true, cheek: 0.15, tufts: true, ears: 'pointy', earH: 0.74, earW: 0.3, skull: [0.98, 0.9, 1.0], brows: 'bold', browCol: '#5a1a08', browThick: 1.5, browRoll: -0.32, browLift: -0.05, lid: 0.24, lidSlant: 0.3, thinRim: true, iris: '#9a4a20', mouth: 'dog', mouthOpen: 0.45, acc: ['headband'], tail: 'curl', belt: '#e23b3b', feet: 'paw' },
  pepe: { fam: 'frog', mouth: 'lips', lid: 0.28, iris: '#8a5a2a', acc: ['bowtie'], feet: 'frog', belly: true, cream: '#eaf5a6', bulge: 1.07, bulgeShade: 1.12, brows: 'line', browCol: '#2c7a2a', mouthEl: -0.1 },
  bonk: { fam: 'dog', mask: 'muzzle', hardMask: true, ears: 'pointy', earH: 0.62, earW: 0.3, bentEar: true, skull: [1.04, 0.9, 1.1], snout: [1.08, 1.12, 1.16], eyePatch: '#9a5420', brows: 'bold', browCol: '#6a3410', browThick: 1.5, browRoll: -0.18, thinRim: true, iris: '#9a5a2a', mouth: 'dog', mouthOpen: 1, tongueOut: true, acc: ['bat', 'bandage'], tail: 'stub', feet: 'paw', size: 1.02 },
  wif: { fam: 'dog', mask: 'shiba', hardMask: true, cheek: 0.14, ears: 'floppy', earBig: 0.9, brows: 'none', lid: 0.3, thinRim: true, iris: '#9a5a2a', mouth: 'dog', mouthOpen: 0.3, acc: ['beanie'], tail: 'curl', collar: '#4cc3ff', collarMul: 1.4, tag: 'bone', feet: 'paw' },
  floki: { fam: 'dog', mask: 'muzzle', hardMask: true, ears: 'none', skull: [1.0, 0.92, 1.06], brows: 'bold', browCol: '#5a2a08', browThick: 1.4, browRoll: -0.2, lid: 0.2, lidSlant: 0.22, thinRim: true, iris: '#9a5a2a', mouth: 'dog', mouthOpen: 0.85, acc: ['viking', 'beard', 'shield'], vest: '#7a4a2a', tail: 'curl', feet: 'boot', size: 1.04, body: 1.1 },
  brett: { fam: 'frog', blob: true, lid: 0.38, iris: '#2a4aa8', eyeScale: 1.2, mouth: 'frog', mouthW: 0.8, mouthThick: 1.6, happyMouth: 'smug', acc: ['hood'], top: 'hoodie', hoodie: '#2556c9', faceCol: '#4aa8ff', mitt: '#4aa8ff', cuffCol: '#eef3ff', hoodCollar: true, feet: 'sneaker', sneaker: '#ff9f1c' },
  popcat: { fam: 'cat', mask: 'cat', iris: '#3a6a3a', mouth: 'cat', mouthThick: 1.4, pop: true, collar: '#ff4d6d', tag: 'bell', tail: 'cat', feet: 'paw', brows: 'bold', browCol: '#a8561c' },
  mog: { fam: 'cat', mask: 'tabby', shades: true, noBlink: true, iris: '#2a9ab0', lid: 0.3, mouth: 'cat', mouthThick: 1.3, happyMouth: 'smug', tail: 'cat', chain: true, feet: 'paw', earH: 0.84, earW: 0.3, chin: true },
  mew: { fam: 'cat', mask: 'kitten', size: 0.82, cushion: true, eyeScale: 1.18, iris: '#4a8ad0', blush: '#ff8fb8', blushR: 0.12, blushK: 1, mouth: 'cat', mouthCol: '#c8527a', mouthThick: 0.85, tail: 'cat', bow: true, arm: 0.98, feet: 'paw', cream: '#fff1e6', mitt: '#f589ad', ruff: true, brows: 'ink', browCol: '#7a6a90', cushionCol: '#ff7eb6' },
  turbo: { fam: 'frog', toad: true, iris: '#7a5a1a', lid: 0.2, mouth: 'frog', mouthW: 1.5, mouthThick: 1.8, grin: true, lowRes: true, acc: ['goggles'], wristbands: true, top: 'tank', arm: 2.0, body: 1.12, feet: 'frog', brows: 'bold', browCol: '#3e5a1a', tone: 1.1, cream: '#efe0a0', wartCol: '#c8782a' },
  fwog: { fam: 'frog', size: 0.84, look: [[-0.12, -0.3], [-0.2, 0.3]], pupil: 1.15, iris: '#3a5a2a', mouth: 'frog', mouthW: 1.0, mouthThick: 1.7, brows: 'none', tongueTip: true, blush: '#ff8fb0', arm: 0.98, body: 1.1, torsoH: 0.92, feet: 'frog', belly: true, tone: 0.88, cream: '#e8f5b0' },
  neiro: { fam: 'dog', mask: 'pup', hardMask: true, cheek: 0.5, fluff: true, ears: 'pointy', earH: 0.62, earW: 0.32, earInner: '#ff9fb8', size: 0.88, headScale: 1.2, iris: '#9a5a2a', eyeScale: 1.1, thinRim: true, blush: '#ff9fb8', blushBig: true, mouth: 'dog', mouthOpen: 0.6, tail: 'curl', collar: '#ff8fab', collarMul: 1.4, tag: 'heart', feet: 'paw' },
  pnut: { fam: 'squirrel', iris: '#8a4a1a', mouth: 'squirrel', acc: ['peanut'], tail: 'squirrel', feet: 'paw' },
  moodeng: { fam: 'hippo', iris: '#3a2a40', blush: '#ff8fae', mouth: 'hippo', tail: 'stub', ring: true, body: 1.26, feet: 'hoof', gloss: true },
  pengu: { fam: 'penguin', iris: '#1b1030', blush: '#ff9bb5', mouth: 'beak', acc: ['scarf'], feet: 'flipper', tail: 'none' },
  goat: { fam: 'goat', iris: '#e8b53a', goatPupil: true, mouth: 'goat', acc: ['crown', 'goatee', 'horns', 'cape'], tail: 'stub', feet: 'hoof' },
  not: { fam: 'coin', iris: '#1b1030', mouth: 'coin', mouthW: 1.35, blush: '#ff9bb5', arm: 0.72, feet: 'sneaker', sneaker: '#3a8bff' },
  dogs: { fam: 'dog', mask: 'none', cream: '#ffffff', tilt: -0.1, ears: 'floppy', earBig: 1.25, skull: [0.95, 0.88, 0.98], snout: [1.3, 1.0, 0.86], patch: true, brows: 'ink', browCol: '#1b1b1f', iris: '#3a2b4a', thinRim: true, mouth: 'dog', mouthOpen: 0.5, outlineMul: 1.25, ink: true, wobble: 0.55, tail: 'stub', collar: '#38b6ff', collarMul: 1.5, tag: 'bone', feet: 'paw' },
  fart: { fam: 'cloud', iris: '#6a3dff', mouth: 'cloud', arm: 0.96, tail: 'puffs', feet: 'none' },
};

// ---------------------------------------------------------------------------------------
// HEADS (head frame: origin at the neck pivot, face towards +x). Each family fills
// ctx.face = {eyes:[anchorL, anchorR], e (eye radius), mouthAt, lid colour, ...}.
function buildHead(hero, L, sz) {
  const col = hero.colors;
  const B = new Builder();
  const R = 0.23 * sz * (L.headScale || 1);
  const C0 = [0, R * 0.95, 0];
  const f = {
    R, e: 0.29 * R * (L.eyeScale || 1), lid: col.main, browStyle: L.brows || 'line', browCol: L.browCol || INK,
    look: L.look || [[0.04, 0.06], [0.04, -0.06]], lidLevel: L.lid || 0, iris: L.iris || col.eye,
    mouth: L.mouth || 'dog', mouthW: L.mouthW || 1, mouthOpen: L.mouthOpen ?? 0.6, tongueOut: !!L.tongueOut,
    happyMouth: L.happyMouth || null, mouthThick: L.mouthThick || 1, mouthCol: L.mouthCol || INK, pupilK: L.pupil || 1, grin: !!L.grin, eyes: null, mouthAt: null, goatPupil: !!L.goatPupil, tongueTip: !!L.tongueTip,
  };
  if (Array.isArray(f.look) && typeof f.look[0] === 'number') f.look = [f.look, f.look];
  const ctx = { B, R, C: C0, hr: null, f, top: C0[1] + R, hero, L, col };
  FAMILY_HEAD[L.fam](ctx);
  // shared extras
  if (L.blush) {
    for (const s of [-1, 1]) {
      const a = f.blushAt ? f.blushAt(s) : shiftAnchor(f.eyes[s < 0 ? 0 : 1], s * 0.3, -0.42);
      B.face(dome((L.blushBig ? 0.24 : (L.blushR || 0.15)) * R, 14, 2), L.blush, a, { out: -0.006 * R, s: [0.18, L.blushK || 0.62, 1] });
    }
  }
  for (const a of L.acc || []) HEAD_ACC[a]?.(ctx);
  return { base: B, face: f, top: ctx.top, R };
}

const FAMILY_HEAD = {
  dog(ctx) {
    const { B, R, C, f, L, col } = ctx;
    const k = L.skull || [1.0, 0.9, 1.06];
    const hr = [R * k[0], R * k[1], R * k[2]];
    ctx.hr = hr;
    const cheek = L.cheek || 0.08;
    const skullW = (v) => {
      const low = sm(0.2, -0.5, v.y) * sm(-0.6, 0.1, v.x);
      v.z *= 1 + cheek * low;
      v.x += 0.06 * low;
      v.y *= 1 - 0.06 * sm(0.3, 1, v.y); // slightly flatter crown
    };
    const mask = L.mask || 'shiba';
    const main = col.main;
    const cream = col.second;
    const hard = !!L.hardMask; // crisp two-tone mask edge (no muddy gradient)
    const e1 = hard ? 0.012 : 0.04;
    const skullCol = (x, y, z) => {
      if (mask === 'none') return main;
      if (mask === 'muzzle') return mix(main, cream, sm(-e1 * 0.75, e1, -y + 0.35 * x - 0.32) * sm(hard ? 0.2 : 0.1, hard ? 0.24 : 0.4, x));
      if (mask === 'pup') return mix(main, cream, sm(-e1, e1 * 1.2, -y + 0.42 * x - 0.02));
      return mix(main, cream, sm(-e1 * 0.75, e1, -y + 0.3 * x - (hard ? 0.27 : 0.12)) * sm(hard ? -0.42 : -0.55, hard ? -0.36 : -0.2, x));
    };
    if (hard && mask !== 'none') {
      // hard two-tone mask: geometry is cut exactly along the mask edge
      const head = ball(22, 15, skullW, BIGW(), BIGH());
      const cut = mask === 'muzzle' ? (x, y) => -y + 0.55 * x - 0.5 : mask === 'pup' ? (x, y) => -y + 0.42 * x - 0.02 : (x, y) => -y + 0.6 * x - 0.5;
      B.add(clipSplit(head, [cut], (b) => (b[0] ? cream : main)), null, { p: C, s: hr });
    } else B.add(ball(22, 15, skullW, BIGW(), BIGH()), skullCol, { p: C, s: hr });
    // snout + nose
    const sn = L.snout || [1, 1, 1];
    const S = [C[0] + (0.8 * k[0] + 0.3 * (sn[0] - 1)) * R, C[1] - 0.3 * R, 0];
    const Sr = [0.4 * R * sn[0], 0.29 * R * sn[1], 0.43 * R * sn[2]];
    const bridge = mask === 'shiba' || mask === 'pup';
    if (hard && bridge) B.add(clipSplit(ball(14, 10), [(x, y) => 0.53 - (y - 0.35 * x)], (b) => (b[0] ? cream : main)), null, { p: S, s: Sr });
    else B.add(ball(14, 10), (x, y) => (bridge ? mix(cream, main, sm(0.42, 0.62, y - 0.35 * x)) : (mask === 'none' ? main : cream)), { p: S, s: Sr });
    const N = [S[0] + Sr[0] * 0.92, S[1] + Sr[1] * 0.58, 0];
    B.add(ball(10, 7), (x, y) => mix('#2a1a24', '#5a4050', sm(0.3, 0.9, y)), { p: N, s: [0.13 * R, 0.1 * R, 0.17 * R] });
    B.add(ball(8, 6), PURE, { p: [N[0] + 0.07 * R, N[1] + 0.06 * R, -0.05 * R], s: [0.04 * R, 0.025 * R, 0.05 * R], decal: true });
    f.mouthAt = anchor(S, Sr, 0, -0.5);
    f.eyes = [-1, 1].map((s) => anchor(C, hr, s * 0.38, 0.17));
    f.lidFlat = true; // low, clean eyelids (no goggle bumps)
    if (L.lidSlant) f.lidSlant = L.lidSlant;
    if (L.thinRim) f.thinRim = true;
    if (L.browScale) f.browScale = L.browScale;
    if (L.browRim) f.browRim = true;
    if (L.browThick) f.browThick = L.browThick;
    if (L.browRoll !== undefined) f.browRoll = L.browRoll;
    if (L.browLift !== undefined) f.browLift = L.browLift;
    // ears
    const ears = L.ears || 'pointy';
    for (const s of [-1, 1]) {
      const earCol = L.patch && s > 0 ? col.second : main;
      if (ears === 'pointy') {
        const h = (L.earH || 0.6) * R;
        const w = (L.earW || 0.27) * R;
        const bent = L.bentEar && s < 0; // BONK: one ear folded over
        const p = [C[0] - 0.06 * R, C[1] + 0.68 * R + h * 0.32, s * 0.56 * R];
        const rot = bent ? [s * 1.05, 0, -0.1] : [s * 0.36, 0, -0.12];
        if (bent) p[2] += s * 0.1 * R;
        B.add(earGeo(w, h, 0.4), earPaint(earCol, L.earInner || (mask === 'none' ? '#ffb3c7' : cream), w, h), { p, r: rot });
        ctx.top = Math.max(ctx.top, p[1] + h * (bent ? 0.1 : 0.45));
      } else if (ears === 'floppy') {
        const big = L.earBig || 1;
        const p = [C[0] - 0.12 * R, C[1] + 0.22 * R, s * 0.98 * R];
        const dark = L.patch && s > 0;
        const ec = dark ? (x, y) => mix('#2a2a34', '#14141a', sm(-0.2, 0.8, y)) : L.patch ? (x, y) => mix('#e4e1f2', '#ffffff', sm(-0.6, 0.5, y)) : earCol;
        B.add(ball(14, 10, (v) => { v.y *= 1 + 0.25 * sm(0, -1, v.y); }), ec, { p, s: [0.3 * R * big, 0.56 * R * big, 0.14 * R * big], r: [s * 0.32, 0, 0.12] });
      }
    }
    if (L.tufts) { // SHIB: three fat rounded cream cheek tufts sweeping back and out
      const zE = hr[2] * (1 + cheek);
      for (const s of [-1, 1]) {
        for (const [dx, dy, len] of [[0.18, -0.26, 0.36], [-0.08, -0.5, 0.34]]) {
          B.add(ball(8, 6), cream, { p: [C[0] + dx * R, C[1] + dy * R, s * (zE * 0.92 + 0.05 * R)], s: [len * R, 0.12 * R, 0.13 * R], r: [0, PI + s * 0.75, 0] });
        }
      }
    }
    if (L.fluff) { // NEIRO: big round cheeks, fur tufts at the cheek edge + head crest
      const puffs = [-1, 1].map((s) => ({ c: [C[0] + 0.32 * R, C[1] - 0.32 * R, s * 0.7 * R], r: [0.46 * R, 0.4 * R, 0.44 * R] }));
      for (const [i, s] of [-1, 1].entries()) {
        const pf = puffs[i];
        B.add(ball(14, 10), cream, { p: pf.c, s: pf.r });
        for (const [dx, dy, ln] of [[0.3, -0.18, 0.4], [0.1, -0.4, 0.44], [-0.12, -0.6, 0.38]]) B.add(cone(0.15 * R, ln * R, 7), cream, { p: [C[0] + dx * R, C[1] + dy * R, s * 1.14 * R], r: [s * (PI / 2 + 0.4), 0, 0] });
      }
      f.blushAt = (s) => anchor(puffs[s < 0 ? 0 : 1].c, puffs[s < 0 ? 0 : 1].r, s * 0.62, 0.42);
      for (let i = -2; i <= 2; i++) B.add(cone(0.15 * R, (0.46 - Math.abs(i) * 0.05) * R, 8), (x, y) => mix(main, cream, sm(0, 0.2 * R, y)), { p: [C[0] + 0.1 * R - Math.abs(i) * 0.04 * R, C[1] + (0.95 - Math.abs(i) * 0.05) * R, i * 0.18 * R], r: [i * 0.45, 0, -0.35 + Math.abs(i) * 0.1] });
      ctx.top = Math.max(ctx.top, C[1] + 1.2 * R);
    }
    if (L.patch || L.eyePatch) { // DOGS ink blob / BONK brown eye patch around the right eye
      const pc = L.eyePatch || col.second;
      const a = shiftAnchor(f.eyes[1], 0.1, 0.12);
      B.face(dome(f.e * 1.55, 18, 2), pc, a, { out: -0.012 * R, s: [0.16, 1.0, 0.9], r: [0.7, 0, 0] });
      B.face(dome(f.e * 1.0, 14, 2), pc, shiftAnchor(f.eyes[1], 0.34, -0.1), { out: -0.011 * R, s: [0.16, 1, 1] });
      B.face(dome(f.e * 0.8, 12, 2), pc, shiftAnchor(f.eyes[1], -0.1, 0.5), { out: -0.011 * R, s: [0.16, 1, 1] });
      f.lidR = pc;
    }
    if (L.ink) { // sketchy pen strokes on the cheeks and forehead
      for (const s of [-1, 1]) {
        B.face(tube(arcPts(0.14 * R, PI * 0.6, PI * 1.25, 0, 0, 0.003, 6), 0.012 * R, 8, 4), INK, anchor(C, hr, s * 1.0, -0.2));
        B.face(tube(arcPts(0.1 * R, PI * 0.15, PI * 0.75, 0, 0, 0.003, 5), 0.011 * R, 6, 4), INK, anchor(C, hr, s * 0.25, 0.75));
        // hatching: three short parallel strokes on the cheek
        for (let i = 0; i < 3; i++) B.face(tube([V(0.003, 0.09 * R, i * 0.07 * R), V(0.003, -0.09 * R, i * 0.07 * R + 0.045 * R)], 0.01 * R, 3, 4), INK, anchor(C, hr, s * 0.82 + s * i * 0.07, -0.42), { roll: 0.2 });
      }
    }
  },

  cat(ctx) {
    const { B, R, C, f, L, col } = ctx;
    const hr = [R * 0.98, R * 0.86, R * 1.12];
    ctx.hr = hr;
    const main = col.main;
    const cream = L.cream || col.second;
    const mask = L.mask;
    const skullW = (v) => {
      const low = sm(0.1, -0.6, v.y);
      v.z *= 1 + 0.2 * low; // fluffy cheeks
      v.y *= 1 - 0.08 * sm(0.4, 1, v.y);
    };
    // flat base colour + a clean cream muzzle mask (hard toon edge, no airbrushed fade)
    const skullCol = (x, y, z) => {
      const u = (y + 0.36) / 0.36;
      const w = z / 0.56;
      const d = 1 - Math.sqrt(u * u + w * w);
      const inMask = sm(-0.05, 0.05, d) * sm(0.2, 0.34, x);
      const chin = sm(-0.64, -0.7, y) * sm(0.0, 0.25, x);
      return mix(main, cream, Math.max(inMask, chin));
    };
    B.add(ball(24, 16, skullW, SEG >= FULL_SEG ? 17 : 6, SEG >= FULL_SEG ? 12 : 4), skullCol, { p: C, s: hr });
    // whisker pads + chin
    for (const s of [-1, 1]) B.add(ball(12, 9), cream, { p: [C[0] + 0.78 * R, C[1] - 0.3 * R, s * 0.17 * R], s: [0.2 * R, 0.18 * R, 0.21 * R] });
    if (L.chin) B.add(ball(10, 8), cream, { p: [C[0] + 0.72 * R, C[1] - 0.56 * R, 0], s: [0.2 * R, 0.15 * R, 0.21 * R] });
    else B.add(ball(10, 8), cream, { p: [C[0] + 0.74 * R, C[1] - 0.46 * R, 0], s: [0.14 * R, 0.1 * R, 0.16 * R] });
    // pink nose (rounded triangle)
    B.add(cone(0.085 * R, 0.1 * R, 3), '#ff8fa3', { p: [C[0] + 0.97 * R, C[1] - 0.17 * R, 0], r: [0, PI / 6, PI], s: [0.8, 1, 1.15] });
    // ears: big triangles with pink inside
    const eh = (L.earH || 0.62) * R;
    const ew = (L.earW || 0.34) * R;
    for (const s of [-1, 1]) {
      const p = [C[0] - 0.04 * R, C[1] + 0.68 * R + eh * 0.25, s * 0.58 * R];
      const rot = [s * 0.42, 0, -0.05];
      B.add(earGeo(ew, eh, 0.36), earPaint(main, mask === 'kitten' ? cream : '#ffb3c7', ew, eh), { p, r: rot });
      ctx.top = Math.max(ctx.top, p[1] + eh * 0.45);
      // whiskers: three thin strokes per side, short and fanning outward/down away from the eyes
      const surfX = (y, z) => hr[0] * Math.sqrt(Math.max(0.04, 1 - (y / hr[1]) ** 2 - (z / hr[2]) ** 2));
      for (let k = 0; k < 3; k++) {
        const y0 = -(0.27 + k * 0.045) * R;
        const y1 = -(0.3 + k * 0.1) * R;
        const z0 = 0.3 * R;
        const z1 = (0.56 + 0.03 * (1 - k)) * R;
        const pa = V(C[0] + surfX(y0, z0) * 0.97 + 0.02 * R, C[1] + y0, s * z0);
        const pb = V(C[0] + surfX(y1, z1) + 0.025 * R, C[1] + y1, s * z1);
        B.add(tube([pa, pa.clone().lerp(pb, 0.5), pb], 0.0036, 3, 3), INK, { decal: true });
      }
    }
    if (mask === 'tabby') {
      // crisp forehead stripes + cheek stripes (decals) instead of marbled vertex colour
      const dk = shade(main, 0.38);
      const sp = (az, el) => V(C[0] + hr[0] * 1.012 * Math.cos(el) * Math.cos(az), C[1] + hr[1] * 1.012 * Math.sin(el), hr[2] * 1.012 * Math.cos(el) * Math.sin(az));
      for (const az of [-0.5, 0, 0.5]) {
        const pts = [0.55, 0.78, 1.0, 1.2].map((el) => sp(az * (1 - (el - 0.55) * 0.5), el));
        B.add(taper(pts, (t) => (az === 0 ? 0.05 : 0.04) * R * (1 - 0.55 * t), 8, 5), dk, { decal: true });
      }
      for (const s of [-1, 1]) for (const k of [0, 1]) {
        const pts = [-0.18 - k * 0.12, -0.2 - k * 0.12, -0.24 - k * 0.12].map((el, i) => sp(s * (0.82 + i * 0.12), el + 0.12));
        B.add(taper(pts, (t) => 0.036 * R * (1 - 0.5 * t), 6, 5), dk, { decal: true });
      }
    }
    f.mouthAt = anchor([C[0] + 0.8 * R, C[1] - 0.34 * R, 0], [0.22 * R, 0.2 * R, 0.4 * R], 0, -0.05);
    f.eyes = [-1, 1].map((s) => anchor(C, hr, s * 0.4, 0.1));
    f.e = 0.31 * R * (L.eyeScale || 1);
  },

  frog(ctx) {
    const { B, R, C, f, L, col } = ctx;
    const hr = L.blob ? [R * 1.0, R * 0.95, R * 1.14] : [R * 1.04, R * 0.74, R * 1.3];
    const Cf = [0.02 * R, C[1] - 0.06 * R, 0];
    ctx.hr = hr;
    const main = L.tone ? shade(col.main, L.tone) : col.main;
    const belly = L.cream || col.second;
    const warp = (v) => { v.y *= 1 + 0.12 * sm(0, -1, v.y); v.x += 0.06 * sm(0, -1, v.y); };
    const wartTint = L.wartCol ? mix(main, L.wartCol, 0.55) : shade(main, 0.74);
    // two-band toon step: the pale throat starts exactly on a latitude ring of the head ball (flat per-triangle colour)
    const lowRes = !!L.lowRes;
    const rows = sg(18, SEG >= FULL_SEG ? (lowRes ? 14 : 16) : 4);
    const kRing = Math.round((rows * Math.acos(-0.36)) / PI);
    const ringY = Math.cos((kRing * PI) / rows) * (1 + 0.12 * sm(0, -1, Math.cos((kRing * PI) / rows)));
    const skin = (x, y, z) => {
      if (L.faceCol) return L.faceCol; // BRETT: one flat face colour (toon, no foggy fade)
      return y < ringY - 0.002 ? belly : main;
    };
    B.add(ball(26, 18, warp, SEG >= FULL_SEG ? (L.blob ? 16 : lowRes ? 16 : 18) : 6, SEG >= FULL_SEG ? (L.blob ? 12 : lowRes ? 14 : 16) : 4), skin, { p: Cf, s: hr, flat: true });
    // eye bulbs on top
    const eyes = [];
    const br = 0.42 * R * (L.bulge || 1);
    const bulgeCol = L.bulgeShade ? shade(main, L.bulgeShade) : main;
    f.lid = bulgeCol; // lids blend into the lighter eye dome
    if (L.blob) { // BRETT: smooth blob face, big eyes set into the front, hood frames it
      f.eyes = [-1, 1].map((s) => anchor(Cf, hr, s * 0.36, 0.3));
      f.e = 0.31 * R * (L.eyeScale || 1);
      f.lid = L.faceCol || main;
      f.mouthAt = anchor(Cf, hr, 0, -0.2);
      f.wide = true;
      f.blushAt = (s) => anchor(Cf, hr, s * 0.62, -0.05);
      ctx.top = Cf[1] + hr[1];
      return;
    }
    for (const s of [-1, 1]) {
      const bc = [Cf[0] + 0.2 * R, Cf[1] + 0.56 * R, s * 0.5 * R];
      B.add(ball(12, 8), bulgeCol, { p: bc, s: [br, br, br] });
      eyes.push(anchor(bc, [br, br, br], s * 0.28, 0.18));
    }
    if (L.toad) { // raised warts
      const warts = [[0.5, 0.5], [-0.45, 0.62], [0.85, 0.2], [-0.9, 0.25], [0.15, 0.85], [1.25, 0.1], [-1.3, 0.05]];
      for (const [az, el] of warts) B.face(dome(0.075 * R, 7, 2), wartTint, anchor(Cf, hr, az + PI * 0.18 * Math.sign(az), el * 0.7), { out: -0.006 * R, s: [0.5, 1, 1], decal: true });
    }
    f.eyes = eyes;
    f.e = 0.32 * R * (L.eyeScale || 1);
    f.mouthAt = anchor(Cf, hr, 0, L.mouthEl ?? -0.18);
    f.wide = true;
    f.blushAt = (s) => anchor(Cf, hr, s * 0.62, -0.02);
    ctx.top = Cf[1] + 0.56 * R + br;
  },

  squirrel(ctx) {
    const { B, R, C, f, col } = ctx;
    const hr = [R * 0.98, R * 0.94, R * 1.0];
    ctx.hr = hr;
    const main = col.main;
    const cream = col.second;
    const ringCol = '#fff1da';
    const warp = (v) => { const low = sm(0.1, -0.6, v.y); v.z *= 1 + 0.26 * low; v.x += 0.08 * low; };
    // flat russet skull: the cream face parts are separate ellipsoids so every colour edge is a crisp geometric seam
    B.add(ball(22, 15, warp, BIGW(), BIGH()), main, { p: C, s: hr });
    for (const s of [-1, 1]) B.add(ball(14, 10), cream, { p: [C[0] + 0.4 * R, C[1] - 0.4 * R, s * 0.5 * R], s: [0.32 * R, 0.28 * R, 0.3 * R] });
    const S = [C[0] + 0.78 * R, C[1] - 0.22 * R, 0];
    const Sr = [0.3 * R, 0.25 * R, 0.34 * R];
    B.add(ball(14, 10), cream, { p: S, s: Sr });
    B.add(ball(10, 8), '#5a2a1a', { p: [S[0] + 0.28 * R, S[1] + 0.1 * R, 0], s: [0.08 * R, 0.065 * R, 0.11 * R] });
    // tufted ears: wide base, cream inner cap, short fur tuft
    for (const s of [-1, 1]) {
      const p = [C[0] - 0.12 * R, C[1] + 0.84 * R, s * 0.58 * R];
      B.add(earGeo(0.31 * R, 0.5 * R, 0.45), earPaint(main, ringCol, 0.31 * R, 0.5 * R), { p, r: [s * 0.3, 0, -0.1] });
      B.add(cone(0.09 * R, 0.2 * R, 6), shade(main, 0.62), { p: [p[0] - 0.02 * R, p[1] + 0.34 * R, p[2] + s * 0.1 * R], r: [s * 0.45, 0, -0.15] });
      ctx.top = Math.max(ctx.top, p[1] + 0.52 * R);
    }
    f.eyes = [-1, 1].map((s) => anchor(C, hr, s * 0.38, 0.16));
    f.e = 0.3 * R;
    // pale eye rings (squirrel cue): smaller, lighter than the muzzle so they never fuse with it
    for (const a of f.eyes) B.face(dome(f.e * 1.22, 14, 2), ringCol, a, { out: -0.017 * R, s: [0.1, 1, 1] });
    f.mouthAt = anchor(S, Sr, 0, -0.62);
  },

  hippo(ctx) {
    const { B, R, C, f, L, col } = ctx;
    const hr = [R * 1.0, R * 0.9, R * 1.08];
    ctx.hr = hr;
    const main = col.main;
    const pink = col.second;
    const pinkDk = '#e596b0';
    B.add(ball(22, 15, null, BIGW(), BIGH()), (x, y) => mix(main, shade(main, 1.1), sm(0.2, 1, y)), { p: C, s: hr });
    const M = [C[0] + 0.62 * R, C[1] - 0.36 * R, 0];
    const Mr = [0.6 * R, 0.52 * R, 0.98 * R];
    const mw = (v) => { v.y *= 1 + 0.12 * sm(0.2, 1, v.y); };
    // wide flat snout: pale pink upper muzzle + deeper pink lower band (hard two-band toon step, geometric seam)
    B.add(ball(18, 12, mw), pink, { p: M, s: Mr });
    B.add(ball(16, 10), pinkDk, { p: [M[0] + 0.05 * R, M[1] - 0.2 * R, 0], s: [0.55 * R, 0.34 * R, 0.9 * R] });
    // nose bridge / brow ridge over the nostrils
    B.add(ball(10, 7), shade(pink, 0.94), { p: [M[0] + 0.12 * R, M[1] + 0.47 * R, 0], s: [0.3 * R, 0.1 * R, 0.62 * R] });
    for (const s of [-1, 1]) {
      // big oval nostrils on top of the muzzle
      B.face(dome(0.17 * R, 12, 2), '#3a2a40', anchor(M, Mr, s * 0.26, 0.68), { out: -0.004 * R, s: [0.3, 0.8, 1] });
      // ears: bigger, set outward so they break the head silhouette, pink inside
      const ep = [C[0] - 0.28 * R, C[1] + 0.8 * R, s * 0.76 * R];
      B.add(ball(12, 9), main, { p: ep, s: [0.17 * R, 0.24 * R, 0.19 * R], r: [s * 0.5, 0, 0] });
      B.add(ball(8, 6), pinkDk, { p: [ep[0] + 0.1 * R, ep[1] - 0.01 * R, ep[2] - s * 0.01 * R], s: [0.06 * R, 0.15 * R, 0.12 * R], r: [s * 0.5, 0, 0], decal: true });
      // small crisp wet speculars (on the skull / muzzle surface)
      B.face(dome(0.05 * R, 8, 1), PURE, anchor(M, Mr, s * 0.55, 0.66), { out: -0.002 * R, s: [0.2, 1, 1.4], roll: -s * 0.3 });
    }
    f.eyes = [-1, 1].map((s) => anchor(C, hr, s * 0.42, 0.38));
    f.e = 0.27 * R;
    f.mouthAt = anchor(M, Mr, 0, -0.38);
    f.blushAt = (s) => anchor(M, Mr, s * 0.74, 0.0);
    f.wide = true;
    void L;
  },

  penguin(ctx) {
    const { B, R, C, f, col } = ctx;
    const hr = [R * 1.0, R * 0.96, R * 1.04];
    ctx.hr = hr;
    const navy = col.main;
    const maskCol = '#fffdf4';
    // navy head (cap + sides + back); the white heart-shaped face mask is made of crisp spherical-cap patches
    B.add(ball(22, 15, null, BIGW(), BIGH()), (x, y) => mix(navy, '#3a4a6c', sm(0.25, 1, y) * 0.55), { p: C, s: hr });
    for (const [az, el, ang, k] of [[-0.3, 0.16, 0.6, 1.004], [0.3, 0.16, 0.6, 1.005], [0, -0.3, 0.74, 1.006]]) {
      B.add(capGeo(az, el, ang, 26, 5), maskCol, { p: C, s: [hr[0] * k, hr[1] * k, hr[2] * k], decal: true });
    }
    f.eyes = [-1, 1].map((s) => anchor(C, hr, s * 0.36, 0.12));
    f.e = 0.27 * R;
    f.lid = maskCol;
    f.mouthAt = anchor(C, hr, 0, -0.12);
    f.blushAt = (s) => anchor(C, hr, s * 0.62, -0.18);
    ctx.top = C[1] + 1.04 * R;
  },

  goat(ctx) {
    const { B, R, C, f, col } = ctx;
    const hr = [R * 0.94, R * 0.96, R * 0.92];
    ctx.hr = hr;
    const main = col.main;
    B.add(ball(22, 15, null, BIGW(), BIGH()), (x, y) => mix(main, shade(main, 0.9), sm(-0.2, -0.9, y)), { p: C, s: hr });
    // long narrow muzzle (a tall oval seen face-on): small dark two-nostril nose up top, smile below, chin bump
    const S = [C[0] + 0.62 * R, C[1] - 0.5 * R, 0];
    const Sr = [0.5 * R, 0.42 * R, 0.27 * R];
    B.add(ball(14, 10), main, { p: S, s: Sr });
    B.add(ball(10, 8), shade(main, 0.94), { p: [S[0] + 0.28 * R, S[1] - 0.36 * R, 0], s: [0.24 * R, 0.14 * R, 0.2 * R] });
    const nose = [S[0] + Sr[0] * 0.9, S[1] + 0.2 * R, 0];
    B.add(ball(10, 8), '#8e4a5c', { p: nose, s: [0.09 * R, 0.075 * R, 0.17 * R] });
    for (const s of [-1, 1]) {
      B.add(ball(6, 5), '#3a1a24', { p: [nose[0] + 0.075 * R, nose[1] + 0.0 * R, s * 0.085 * R], s: [0.03 * R, 0.04 * R, 0.04 * R], decal: true });
      // floppy side ears hanging down and out, tan-pink inside
      B.add(ball(12, 9, (v) => { v.z *= 1 + 0.3 * sm(0, 1, v.z * Math.sign(s)); }), (x, y, z) => (x > 0.4 ? col.second : main), { p: [C[0] - 0.04 * R, C[1] + 0.12 * R, s * 0.98 * R], s: [0.17 * R, 0.1 * R, 0.26 * R], r: [s * 0.8, 0, 0] });
    }
    f.mouthAt = anchor(S, [Sr[0] * 1.07, Sr[1] * 1.07, Sr[2] * 1.07], 0, -0.1);
    f.eyes = [-1, 1].map((s) => anchor(C, hr, s * 0.42, 0.2));
    f.e = 0.27 * R;
  },

  coin(ctx) {
    const { B, R, f, col, L } = ctx;
    const Rc = R * 1.28;
    const Cc = [0, Rc * 0.98, 0];
    ctx.C = Cc;
    const th = 0.46 * Rc;
    // bevelled, chunky coin: lathe around x (profile [x, r])
    const prof = [[-th / 2, 0], [-th / 2, Rc * 0.8], [-th / 2 - 0.012, Rc * 0.84], [-th / 2, Rc * 0.9], [-th * 0.44, Rc * 0.98], [-th * 0.34, Rc], [th * 0.34, Rc], [th * 0.44, Rc * 0.98], [th / 2, Rc * 0.9], [th / 2 + 0.012, Rc * 0.84], [th / 2, Rc * 0.8], [th / 2, 0]];
    const LS = SEG >= FULL_SEG ? 36 : 24;
    const lathe = new THREE.LatheGeometry(prof.map(([x, r]) => new THREE.Vector2(Math.max(0.0005, r), x)), LS);
    lathe.rotateZ(-PI / 2);
    const gold = col.main;
    const goldDk = shade(col.main, 0.78);
    const reed = '#d49a1c';
    B.add(lathe, (x, y, z) => {
      const r = Math.hypot(y, z);
      if (r > Rc * 0.97) { // reeded edge band: alternating stripes in a darker gold
        const k = Math.floor(((Math.atan2(z, y) / (2 * PI) + 1) % 1) * LS + 0.02);
        return k % 2 ? gold : reed;
      }
      if (r > Rc * 0.82 && r < Rc * 0.86) return goldDk; // engraved ring
      if (r > Rc * 0.86) return shade(gold, 1.1);
      return mix(gold, shade(gold, 1.12), sm(-0.3, 0.6, y / Rc));
    }, { p: Cc });
    // concentric blue inset ring + white pinstripe, front and back
    const emboss = '#b77a0a';
    for (const sx of [1, -1]) {
      const xs = Cc[0] + sx * (th / 2 + 0.004);
      B.add(new THREE.RingGeometry(0.68 * Rc, 0.76 * Rc, sg(44, 24)), col.accent, { p: [xs, Cc[1], 0], r: [0, sx * PI / 2, 0], decal: true });
      B.add(new THREE.RingGeometry(0.625 * Rc, 0.65 * Rc, sg(44, 24)), PURE, { p: [xs + sx * 0.002, Cc[1], 0], r: [0, sx * PI / 2, 0], decal: true });
      // bold stamped "N" (plain letter shape, our own): two stems + a diagonal, darker gold
      const H = 0.27 * Rc;
      const W = 0.25 * Rc;
      const t = 0.085 * Rc;
      const yN = Cc[1] + (sx > 0 ? 0.46 : 0.0) * Rc;
      const xN = xs + sx * 0.004;
      B.add(new THREE.BoxGeometry(0.02 * Rc, H, t), emboss, { p: [xN, yN, -sx * (W / 2 - t / 2)], decal: true });
      B.add(new THREE.BoxGeometry(0.02 * Rc, H, t), emboss, { p: [xN, yN, sx * (W / 2 - t / 2)], decal: true });
      const dl = Math.hypot(H * 0.92, W - t);
      B.add(new THREE.BoxGeometry(0.02 * Rc, dl, t * 0.95), emboss, { p: [xN, yN, 0], r: [Math.atan2(W - t, H * 0.92) * sx, 0, 0], decal: true });
    }
    const fa = { c: [Cc[0] + th / 2 - 0.03 * Rc, Cc[1], 0], r: [0.03 * Rc, Rc, Rc] };
    f.eyes = [-1, 1].map((s) => anchor(fa.c, fa.r, s * 0.34, -0.02));
    f.mouthAt = anchor(fa.c, fa.r, 0, -0.4);
    f.e = 0.21 * Rc;
    f.lid = col.second;
    f.blushAt = (s) => anchor(fa.c, fa.r, s * 0.62, -0.22);
    ctx.top = Cc[1] + Rc;
    ctx.coinR = Rc;
    void L;
  },

  cloud(ctx) {
    const { B, R, C, f, col } = ctx;
    const main = col.main;
    const shadowC = '#4aa63a';
    const toonCol = (x, y) => mix(mix(shadowC, main, sm(-0.7, -0.1, y)), col.second, sm(0.15, 0.85, y) * 0.95);
    // a clear scalloped cloud crown: big overlapping blobs of varied size, smooth normals
    const puffs = [
      [0, 0, 0, 1.0],
      [-0.2, 0.74, 0, 0.62], [0.0, 0.6, 0.66, 0.56], [0.0, 0.6, -0.66, 0.56],
      [-0.15, 0.05, 1.0, 0.58], [-0.15, 0.05, -1.0, 0.58], [-0.75, 0.25, 0, 0.75],
      [0.05, -0.62, 0.72, 0.5], [0.05, -0.62, -0.72, 0.5],
    ];
    for (const [x, y, z, r] of puffs) {
      const big = r > 0.9;
      B.add(ball(big ? 22 : 13, big ? 15 : 9, null, big ? BIGW() : 7, big ? BIGH() : 5), toonCol, { p: [C[0] + x * R, C[1] + y * R, z * R], s: [r * R, r * R, r * R] });
    }
    const fa = [C[0], C[1], 0];
    const fr = [R, R, R];
    f.eyes = [-1, 1].map((s) => anchor(fa, fr, s * 0.32, 0.14));
    f.mouthAt = anchor(fa, fr, 0, -0.3);
    f.e = 0.29 * R;
    // swirl cheeks: pink blush disc + a thick, big violet spiral
    for (const s of [-1, 1]) {
      const a = anchor(fa, fr, s * 0.72, -0.2);
      B.face(dome(0.21 * R, 14, 2), '#ff9bb5', a, { out: -0.012 * R, s: [0.12, 1, 0.9] });
      const pts = [];
      for (let j = 0; j <= 16; j++) { const t = j / 16; const ang = t * 3.2 * PI * s; const rr = 0.19 * R * t; pts.push(V(0.012 * R, rr * Math.sin(ang), rr * Math.cos(ang))); }
      B.face(tube(pts, 0.036 * R, 18, 4), col.accent, a, { out: 0.002 * R });
    }
    // a tiny glint on the upper blob
    B.face(dome(0.07 * R, 8, 1), PURE, anchor([C[0] - 0.2 * R, C[1] + 0.74 * R, 0], [0.62 * R, 0.62 * R, 0.62 * R], 0.5, 0.75), { out: -0.004 * R, s: [0.2, 1.3, 0.8] });
    ctx.top = C[1] + 1.36 * R;
  },
};

// ---- head accessories
const HEAD_ACC = {
  headband({ B, R, C, hr, col }) {
    // SHIB: cream hachimaki high on the forehead (brows stay visible below it), gold badge, red knot + two ribbons
    const cream = '#fffaf0';
    const hy = 0.72;
    const y = C[1] + hy * R;
    const k = Math.sqrt(1 - (hy * hy) / ((hr[1] / R) * (hr[1] / R)));
    B.add(ellRing(hr[0] * k * 1.1, hr[2] * k * 1.08, 0.1 * R, 0, 32, 6), (x, yy) => mix(shade(cream, 0.88), cream, sm(-0.08 * R, 0.1 * R, yy)), { p: [C[0], y, 0], r: [0, 0, -0.12], s: [1, 1.3, 1] });
    // gold round badge on the front (plain, no symbol)
    B.add(new THREE.CylinderGeometry(0.27 * R, 0.27 * R, 0.07 * R, sg(20, 8)), (x, yy, z) => (Math.hypot(x, z) > 0.19 * R ? '#d9962a' : '#ffd24a'), { p: [C[0] + hr[0] * k * 1.1 + 0.02 * R, y - 0.02 * R, 0], r: [0, 0, PI / 2 - 0.12] });
    // knot + two long ribbons flaring out sideways behind the head
    const kx = C[0] - hr[0] * k * 1.1;
    const ky = y;
    const red = col.accent;
    B.add(ball(10, 8), red, { p: [kx, ky, 0], s: [0.16 * R, 0.17 * R, 0.17 * R] });
    for (const s of [-1, 1]) {
      const pts = [V(kx, ky, s * 0.06 * R), V(kx - 0.3 * R, ky + 0.02 * R, s * 0.36 * R), V(kx - 0.66 * R, ky + 0.12 * R, s * 0.68 * R), V(kx - 1.0 * R, ky - 0.04 * R, s * 0.9 * R)];
      B.add(taper(pts, (t) => 0.12 * R * (1 - 0.45 * t), 12, 6), (x, yy) => (x < kx - 0.8 * R ? shade(red, 0.78) : red), { s: [1, 1, 1] });
    }
  },
  beanie(ctx) {
    const { B, R, C, hr } = ctx;
    const pinkA = '#ff7fb5';
    const pinkB = '#ffd0e4';
    const segs = SEG >= FULL_SEG ? 20 : 14;
    const ribs = segs / 2;
    const stripe = (x, z, k = 1) => (Math.cos(Math.atan2(z, x) * ribs * k) > 0 ? pinkA : pinkB);
    // one lathed profile: chunky ribbed cuff + slouchy dome, a single closed surface
    const prof = [[0.99, 0], [1.08, 0.07], [1.09, 0.2], [1.0, 0.3], [0.95, 0.4], [0.86, 0.62], [0.68, 0.84], [0.4, 0.99], [0.0, 1.06]].map(([r, y]) => new THREE.Vector2(r, y));
    const cap = new THREE.LatheGeometry(prof, segs);
    const pos = cap.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      const a = Math.atan2(z, x);
      const rib = 1 + 0.045 * Math.cos(a * ribs) * (y > 0.3 ? sm(0.3, 0.45, y) : 0.9 * sm(0.0, 0.1, y) * sm(0.3, 0.2, y));
      pos.setXYZ(i, x * rib, y, z * rib);
    }
    cap.computeVertexNormals();
    const base = [C[0] - 0.07 * R, C[1] + 0.32 * R, 0];
    const sc = [hr[0] * 1.02, R * 1.08, hr[2] * 1.02];
    const tilt = [0, 0, 0.17];
    B.add(cap, (x, y, z) => (y < 0.31 ? mix(stripe(x, z), '#fff0f6', 0.35) : stripe(x, z)), { p: base, s: sc, r: tilt });
    // cream pom-pom on top
    const top = [base[0] - Math.sin(0.17) * sc[1] * 1.0, base[1] + Math.cos(0.17) * sc[1] * 1.03, 0];
    B.add(ball(12, 9), (x, y) => mix('#fff6e6', '#fffdf8', sm(-0.5, 0.8, y)), { p: top, s: [0.33 * R, 0.33 * R, 0.33 * R] });
    ctx.top = top[1] + 0.33 * R;
  },
  viking(ctx) {
    const { B, R, C, hr, col } = ctx;
    const steel = col.accent;
    const steelDk = shade(steel, 0.7);
    const hh = 0.64;
    const kk = Math.sqrt(1 - (hh * hh) / ((hr[1] / R) * (hr[1] / R)));
    const hc = [C[0] - 0.03 * R, C[1] + hh * R, 0];
    const hs = [hr[0] * kk + 0.14 * R, 0.5 * R, hr[2] * kk + 0.13 * R];
    // helmet dome: bright steel, white highlight stripe, centre ridge
    B.add(new THREE.SphereGeometry(1, sg(20, 10), sg(7, 4), 0, 2 * PI, 0, PI * 0.5), (x, y, z) => {
      if (Math.abs(z) < 0.07 && x > -0.2) return steelDk;
      if (y > 0.28 && y < 0.5 && x > 0.05) return PURE; // glossy highlight stripe
      return mix(shade(steel, 0.92), shade(steel, 1.22), sm(0.25, 1, y));
    }, { p: hc, s: hs });
    // chunky gold rim band with rivets
    B.add(ellRing(hs[0], hs[2], 0.11 * R, 0, 24, 5), '#e0a830', { p: [hc[0], hc[1] + 0.02 * R, 0] });
    // fur trim hiding the gap between helmet and head
    const furPts = [];
    const nf = sg(20, 10);
    for (let i = 0; i < nf; i++) {
      const a = (i / nf) * 2 * PI;
      const w = 1 + 0.06 * Math.sin(i * 2.6);
      furPts.push(V(hc[0] + Math.cos(a) * hs[0] * 0.99 * w, hc[1] - 0.1 * R, Math.sin(a) * hs[2] * 0.99 * w));
    }
    B.add(tube(furPts, 0.14 * R, nf, 5, true), (x, y) => mix('#fff0d8', '#e8c9a0', sm(-0.08 * R, -0.2 * R, y - hc[1])), {});
    // gold nose guard
    B.add(rbox(0.09 * R, 0.5 * R, 0.2 * R, 0.4), '#f6bd34', { p: [hc[0] + hs[0] * 1.04, hc[1] - 0.12 * R, 0], r: [0, 0, -0.1] });
    // big curved horns with gold base caps, darker tips
    for (const s of [-1, 1]) {
      const b0 = [hc[0] - 0.02 * R, hc[1] + 0.18 * R, s * hs[2] * 0.9];
      const pts = [V(b0[0], b0[1], b0[2]), V(b0[0], b0[1] + 0.12 * R, b0[2] + s * 0.32 * R), V(b0[0] + 0.05 * R, b0[1] + 0.48 * R, b0[2] + s * 0.5 * R), V(b0[0] + 0.12 * R, b0[1] + 0.82 * R, b0[2] + s * 0.42 * R)];
      B.add(taper(pts, (t) => 0.16 * R * (1 - 0.9 * t) + 0.01 * R, 10, 7), (x, y) => mix('#fff4d0', '#c8a060', sm(0.45, 0.85, Math.abs(y - b0[1]) / R)), {});
      B.add(ball(8, 6), '#e0a830', { p: [b0[0], b0[1] + 0.02 * R, b0[2] + s * 0.03 * R], s: [0.22 * R, 0.2 * R, 0.22 * R] });
    }
    ctx.top = hc[1] + hs[1] + 0.6 * R;
  },
  beard({ B, R, C, col }) {
    // FLOKI: big cream fur tuft plus a thick braid with two gold rings
    const x0 = C[0] + 0.58 * R;
    const y0 = C[1] - 0.66 * R;
    B.add(ball(11, 8), col.second, { p: [x0, y0, 0], s: [0.42 * R, 0.36 * R, 0.55 * R] });
    const bx = x0 + 0.04 * R;
    for (let i = 0; i < 3; i++) B.add(ball(8, 6), i % 2 ? shade(col.second, 0.84) : col.second, { p: [bx - i * 0.02 * R, y0 - (0.28 + i * 0.17) * R, 0], s: [0.17 * R * (1 - i * 0.08), 0.13 * R, 0.17 * R * (1 - i * 0.08)] });
    for (const yy of [0.5]) B.add(new THREE.TorusGeometry(0.14 * R, 0.05 * R, 4, sg(11, 6)), '#f0b830', { p: [bx - 0.03 * R, y0 - (0.2 + yy) * R, 0], r: [PI / 2, 0, 0] });
  },
  hood(ctx) {
    const { B, R, C, hr, L } = ctx;
    const hoodie = L.hoodie;
    const Cf = [0.02 * R - 0.1 * R, C[1] + 0.02 * R, 0];
    const sc = [hr[0] * 1.15, hr[1] * 1.17, hr[2] * 1.12];
    const open = 0.92; // half opening angle at the front
    const thL = PI * 0.74;
    const g = new THREE.SphereGeometry(1, sg(30, 14), sg(14, 8), PI + open, 2 * PI - 2 * open, 0, thL);
    const hc = (x, y) => mix(hoodie, shade(hoodie, 1.18), sm(0.2, 1, y));
    B.add(g, hc, { p: Cf, s: sc, r: [0, 0, -0.08] });
    // dark navy lining: the same shell turned inside-out, so the open hood shows navy instead of the ink hull
    const gi = new THREE.SphereGeometry(1, sg(16, 8), sg(8, 5), PI + open, 2 * PI - 2 * open, 0, thL);
    const ix = gi.index.array;
    for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
    const gn = gi.getAttribute('normal');
    for (let i = 0; i < gn.count; i++) gn.setXYZ(i, -gn.getX(i), -gn.getY(i), -gn.getZ(i));
    B.add(gi, (x, y) => mix('#11245c', '#1c3a86', sm(-0.4, 0.9, y)), { p: Cf, s: [sc[0] * 0.975, sc[1] * 0.975, sc[2] * 0.975], r: [0, 0, -0.08] });
    // thick rim along the face opening (bottom left -> crown -> bottom right)
    const rim = [];
    const n = 18;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const phi = u < 0.5 ? PI + open : PI - open;
      const th = u < 0.5 ? thL * (1 - u * 2) : thL * (u * 2 - 1);
      const x = -Math.cos(phi) * Math.sin(th);
      const z = Math.sin(phi) * Math.sin(th);
      const y = Math.cos(th);
      rim.push(V(x * sc[0], y * sc[1], z * sc[2]));
    }
    rim[n / 2].y += 0.02 * R;
    B.add(tube(rim, 0.08 * R, 24, 6), '#3d6ee6', { p: Cf, r: [0, 0, -0.08] });
    ctx.top = Cf[1] + sc[1] + 0.05 * R;
  },
  goggles({ B, R, C, f }) {
    // TURBO: one chunky solid red goggle rim round each eye bulb + a nose bridge (no inner ring, no strap spike)
    // (rim tube is fatter than the ink outline, or the outline swallows it)
    const Cf = [0.02 * R, C[1] - 0.06 * R, 0];
    const by = Cf[1] + 0.56 * R;
    for (const a of f.eyes) {
      B.face(new THREE.TorusGeometry(f.e * 1.28, 0.11 * R, 6, sg(20, 12)).rotateY(PI / 2), (x, y) => mix('#d62a2a', '#ff6a58', sm(-0.15 * R, 0.25 * R, y)), a, { out: 0.03 * R, decal: false });
    }
    B.add(capsule(0.045 * R, 0.14 * R, 6, 1), '#c92a2a', { p: [Cf[0] + 0.36 * R, by + 0.06 * R, 0], r: [PI / 2, 0, 0] });
  },
  sweatband({ B, R, C, col }) {
    const Cf = [0.02 * R, C[1] - 0.06 * R, 0];
    B.add(ellRing(R * 0.98, R * 1.24, 0.075 * R, 0, 32, 6), (x, y, z) => (Math.abs(y) > 0.05 * R ? WHITE : col.accent), { p: [Cf[0] - 0.02 * R, Cf[1] + 0.3 * R, 0], r: [0, 0, 0.08] });
  },
  crown(ctx) {
    const { B, R, C, hr, col } = ctx;
    const cp = [C[0] - 0.08 * R, C[1] + hr[1] * 0.93, 0.0];
    const cr = [0.2, 0, 0.12]; // ~12 degree crooked tilt
    const gold = col.accent;
    const band = new THREE.CylinderGeometry(0.42 * R, 0.37 * R, 0.3 * R, sg(18, 8), 1, true);
    B.add(band, (x, y) => mix(shade(gold, 0.85), gold, sm(-0.1 * R, 0.1 * R, y)), { p: cp, r: cr });
    const _eul = new THREE.Euler(...cr);
    // three big points; tips are decals so the outline hull does not spike around them
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * 2 * PI + 0.5;
      const lp = V(Math.cos(a) * 0.4 * R, 0.33 * R, Math.sin(a) * 0.4 * R).applyEuler(_eul);
      B.add(cone(0.15 * R, 0.38 * R, 6), gold, { p: [cp[0] + lp.x, cp[1] + lp.y, cp[2] + lp.z], r: cr, decal: true });
      const tp = V(Math.cos(a) * 0.4 * R, 0.54 * R, Math.sin(a) * 0.4 * R).applyEuler(_eul);
      B.add(ball(5, 3, null, 5, 3), shade(gold, 1.25), { p: [cp[0] + tp.x, cp[1] + tp.y, cp[2] + tp.z], s: [0.06 * R, 0.06 * R, 0.06 * R], decal: true });
    }
    const gp = V(0.42 * R, 0, 0).applyEuler(_eul);
    B.add(new THREE.OctahedronGeometry(0.09 * R, 0), '#ff3864', { p: [cp[0] + gp.x, cp[1] + gp.y, cp[2] + gp.z], s: [0.6, 1, 1] });
    ctx.top = Math.max(ctx.top, cp[1] + 0.58 * R);
  },
  horns({ B, R, C, hr, col }) {
    // thick swept-back curls in the vertical plane (mirrored exactly), tips pointing back and down
    for (const s of [-1, 1]) {
      const b = [C[0] - 0.02 * R, C[1] + 0.58 * R, s * 0.62 * R];
      const pts = [
        V(b[0], b[1] - 0.05 * R, b[2] - s * 0.04 * R),
        V(b[0] - 0.04 * R, b[1] + 0.3 * R, b[2] + s * 0.12 * R),
        V(b[0] - 0.24 * R, b[1] + 0.54 * R, b[2] + s * 0.3 * R),
        V(b[0] - 0.55 * R, b[1] + 0.5 * R, b[2] + s * 0.46 * R),
        V(b[0] - 0.78 * R, b[1] + 0.24 * R, b[2] + s * 0.52 * R),
      ];
      const tOf = curveT(new THREE.CatmullRomCurve3(pts), 40);
      B.add(taper(pts, (t) => 0.2 * R * (1 - 0.75 * t) + 0.04 * R, 14, 6), (x, y, z) => {
        const t = tOf(x, y, z);
        const ring = t > 0.1 && t < 0.82 && Math.floor(t * 9) % 2 === 0;
        return ring ? shade(col.accent, 0.84) : mix(col.accent, '#fff0b8', 0.25);
      }, {});
    }
    void hr;
  },
  goatee({ B, R, C, col }) {
    // chunky beard under the chin: rounded teardrop + a tuft at the front (no sharp tips -> clean outline)
    const x0 = C[0] + 0.76 * R;
    const y0 = C[1] - 1.08 * R;
    B.add(ball(10, 8), (x, y) => mix(shade(col.second, 0.88), shade(col.second, 1.1), sm(-0.8, 0.6, y)), { p: [x0, y0, 0], s: [0.2 * R, 0.3 * R, 0.17 * R] });
    B.add(ball(8, 6), shade(col.second, 0.78), { p: [x0 + 0.1 * R, y0 - 0.26 * R, 0], s: [0.1 * R, 0.14 * R, 0.09 * R] });
  },
  bandage({ B, R, C }) {
    // BONK: bold cream plaster cross on the near ear (ink outline from the hull)
    const p = [C[0] + 0.04 * R, C[1] + 0.82 * R, 0.62 * R];
    for (const a of [1.15, -0.42]) B.add(rbox(0.06 * R, 0.42 * R, 0.15 * R, 0.4), '#fff4e0', { p, r: [a, 0, 0] });
    B.add(rbox(0.075 * R, 0.13 * R, 0.13 * R, 0.4), '#e8b890', { p: [p[0] + 0.01 * R, p[1], p[2]], r: [0.36, 0, 0] });
  },
  bat() {}, peanut() {}, shield() {}, cape() {}, bowtie() {}, scarf() {},
};

// ---------------------------------------------------------------------------------------
// FACE variants (expression x blink x pop) in the head frame, all decals
function eye(F, f, a, i, st, hero) {
  const { expr, blink } = st;
  const s = i === 0 ? -1 : 1;
  const R = f.R;
  const e = f.e * (expr === 'shocked' ? 1.14 : 1);
  const out = -0.012 * R;
  const lidCol = (s > 0 && f.lidR) || f.lid;
  const closed = (blink && expr !== 'dizzy' && expr !== 'shocked') || expr === 'cheer';
  // ink rim (reads as an outline at any distance)
  const ES = SEG >= FULL_SEG ? 16 : 10; // eyes stay round on the full model
  F.face(dome(e * (f.thinRim ? 1.035 : 1.08), 16, 1, 0, 2 * PI, ES), INK, a, { out, s: [0.2, 1, 1] });
  if (closed) {
    F.face(dome(e * 1.06, 14, 2, 0, 2 * PI, ES), lidCol, a, { out: out + 0.002, s: [0.5, 1, 1] });
    const happy = expr === 'cheer' || expr === 'happy';
    const pts = happy ? arcPts(e * 0.62, PI * 0.15, PI * 0.85, -0.25 * e, 0, 0.5 * e, 10) : arcPts(e * 0.85, -PI + 0.5, -0.5, 0.45 * e, 0, 0.5 * e, 10);
    F.face(tube(pts, 0.11 * e, 8, 3), INK, a, { out });
    return;
  }
  F.face(dome(e, 16, 2, 0, 2 * PI, ES), (x, y) => mix(f.thinRim ? '#f7f3fb' : '#e8e4f4', WHITE, sm(-0.6 * e, 0.4 * e, y)), a, { out, off: [0.002, 0, 0], s: [0.45, 1, 1] });
  const surf = (rho) => 0.003 + 0.45 * e * Math.sqrt(Math.max(0, 1 - (rho / e) * (rho / e)));
  if (expr === 'dizzy') {
    const pts = [];
    for (let j = 0; j <= 18; j++) {
      const t = j / 18;
      const rho = 0.72 * e * t;
      const ang = t * 4 * PI * s;
      pts.push(V(surf(rho) + 0.004 * R, rho * Math.sin(ang), rho * Math.cos(ang)));
    }
    F.face(tube(pts, 0.08 * e, 14, 3), INK, a, { out });
    return;
  }
  let look = f.look[i];
  if (expr === 'smug') look = [-0.08, 0.4];
  else if (expr === 'angry') look = [-0.05, -s * 0.18];
  else if (expr === 'shocked') look = [0.02, 0];
  else if (expr === 'focused') look = [0, 0];
  const pr = e * (expr === 'shocked' ? 0.38 : expr === 'angry' ? 0.54 : 0.66) * f.pupilK;
  const py = look[0] * e;
  const pz = look[1] * e;
  const px = surf(Math.hypot(py, pz)) - 0.06 * pr;
  const iris = C(f.iris);
  const irisDk = shade(f.iris, 0.45);
  F.face(dome(pr, 12, 2, 0, 2 * PI, ES - 4), (x, y) => mix(iris, irisDk, sm(-0.5 * pr, 0.6 * pr, y)), a, { out, off: [px, py, pz], s: [0.3, 1, 1] });
  if (f.goatPupil) F.face(rbox(0.02 * e, pr * 0.7, pr * 1.7, 0.5), INK, a, { out, off: [px + 0.3 * pr, py, pz] });
  else F.face(dome(pr * 0.56, 10, 1), INK, a, { out, off: [px + 0.3 * pr, py, pz], s: [0.3, 1, 1] });
  // glossy highlights: big soft one up-left, small dot down-right
  const hx = px + 0.5 * pr;
  F.face(dome(0.25 * e, 12, 1), PURE, a, { out, off: [hx, py + 0.4 * pr, pz - 0.34 * pr], s: [0.4, 1.1, 0.9] });
  F.face(dome(0.11 * e, 9, 1), PURE, a, { out, off: [hx, py - 0.38 * pr, pz + 0.38 * pr], s: [0.4, 1, 1] });
  // upper lid: relaxed (per hero), angry slant, smug, focused
  let lidY = null;
  let lidRoll = 0;
  const lvl = f.lidLevel;
  if (expr === 'angry') { lidY = 0.32 * e; lidRoll = -s * 0.45; }
  else if (expr === 'smug') { lidY = 0.05 * e; lidRoll = s * 0.08; }
  else if (expr === 'focused') { lidY = 0.38 * e; lidRoll = -s * 0.12; }
  else if (lvl > 0 && expr !== 'shocked') { lidY = (1 - 2 * lvl) * e * 0.95; if (f.lidSlant) lidRoll = -s * f.lidSlant; }
  if (lidY !== null) {
    F.face(dome(e * 1.18, 14, 2, TOP[0], TOP[1], ES / 2 + 1), lidCol, a, { out, roll: lidRoll, off: [0.003, lidY, 0], s: [f.lidFlat ? 0.28 : 0.62, 1, 1] });
    // lash line along the lid edge
    const w = e * Math.sqrt(Math.max(0.05, 1 - (lidY / e) ** 2));
    const pts = [];
    for (let j = 0; j <= 8; j++) {
      const z = -w + (2 * w * j) / 8;
      pts.push(V(surf(Math.hypot(lidY, z)) + 0.01 * e, lidY, z));
    }
    F.face(tube(pts, 0.075 * e, 6, 3), INK, a, { out, roll: lidRoll });
  }
}

function buildFace(F, f, st, hero) {
  const { expr } = st;
  const e0 = f.e;
  for (let i = 0; i < 2; i++) {
    const s = i === 0 ? -1 : 1;
    const a = f.eyes[i];
    eye(F, f, a, i, st, hero);
    // brows
    let lift = 0;
    let roll = s * 0.1;
    if (f.browRoll !== undefined) { roll = -s * -f.browRoll; lift = f.browLift || 0; } // resting brow pose (hero look)
    if (expr === 'angry') { lift = -0.32; roll = -s * 0.5; }
    else if (expr === 'shocked') { lift = 0.5; roll = s * 0.15; }
    else if (expr === 'dizzy') { lift = s > 0 ? 0.35 : -0.1; roll = s > 0 ? 0.35 : -0.25; }
    else if (expr === 'smug') { lift = s > 0 ? 0.42 : -0.12; roll = s > 0 ? s * 0.2 : -s * 0.15; }
    else if (expr === 'focused') { lift = -0.2; roll = -s * 0.3; }
    else if (expr === 'cheer') { lift = 0.35; roll = s * 0.15; }
    if (hero.id === 'popcat' && st.pop) { lift = 0.32; roll = s * 0.14; }
    if (f.browStyle === 'none') continue;
    if (hero.id === 'doge' && expr === 'happy') lift = s > 0 ? 0.32 : 0.12; // one raised brow
    const ba = shiftAnchor(a, 0, (e0 * (1.42 + lift)) / a.r[1]);
    if (f.browStyle === 'dots') {
      const bs = f.browScale || 1;
      const boff = [0, 0, s * (expr === 'angry' ? -0.18 : 0.06) * e0];
      if (f.browRim) F.face(dome(0.25 * e0 * bs * 1.22, 12, 1), INK, ba, { out: -0.02 * f.R, off: boff, roll: roll * 0.5, s: [0.3, 0.72, 1] });
      F.face(dome(0.25 * e0 * bs, 12, 1), f.browCol, ba, { out: -0.004 * f.R, off: boff, roll: roll * 0.5, s: [0.3, 0.72, 1] });
    } else {
      const thick = (f.browStyle === 'bold' ? 0.17 : f.browStyle === 'ink' ? 0.1 : 0.12) * (f.browThick || 1);
      const bend = arcPts(e0 * 1.4, PI / 2 + 0.38, PI / 2 - 0.38, -e0 * 1.32, 0, 0.004, 6);
      F.face(tube(bend, thick * e0, 6, 4), f.browCol, a.el !== undefined ? ba : a, { out: 0.003 * f.R, roll });
    }
  }
  buildMouth(F, f, st, hero);
}

function buildMouth(F, f, st, hero) {
  const a = f.mouthAt;
  const u = 0.3 * f.R;
  const w = f.mouthW;
  const out = -0.006 * f.R;
  let expr = st.expr;
  if (expr === 'happy' && f.happyMouth) expr = f.happyMouth;
  if (st.pop) expr = 'pop';
  const style = f.mouth;
  if (style === 'lips') return lipsMouth(F, a, u, w, out, expr, hero);
  if (style === 'beak') return beakMouth(F, a, u, out, expr, hero);
  const open = (o, wide = 1, tongue = true, teeth = false) => {
    // open D-shaped mouth (dark) with tongue and optional teeth
    F.face(dome(u, 14, 2, BOTTOM[0], BOTTOM[1]), MOUTH, a, { out, s: [0.32, 0.95 * o, 1.2 * w * wide] });
    if (tongue) F.face(dome(0.55 * u, 10, 2), TONGUE, a, { out: out + 0.004, off: [0.12 * u, -0.6 * u * o, 0.05 * u], s: [0.35, 0.55 * o, 0.95 * Math.min(w * wide, 1.5)] });
    if (teeth) for (const z of [-0.42, 0.42]) F.face(cone(0.13 * u, 0.3 * u, 4), WHITE, a, { out: out + 0.004, off: [0.05 * u, -0.12 * u, z * u * w * wide], r: [PI, 0, 0] });
  };
  const line = (pts, r = 0.1) => F.face(tube(pts, r * u * f.mouthThick, 8, 3), f.mouthCol, a, { out });
  if (expr === 'pop') {
    if (hero.id === 'popcat') {
      // POPCAT: the O is sunk into the muzzle (smaller, flatter), with tongue + two little teeth
      const big = 1.75;
      for (const sd of [-1, 1]) F.face(dome(0.62 * u, 14, 2), (x, y) => mix(shade(hero.colors.main, 0.9), hero.colors.main, sm(-0.3 * u, 0.4 * u, y)), a, { out: out - 0.03 * u, off: [0, 0.35 * u, sd * 1.75 * u], s: [0.55, 0.9, 1] });
      const oy = -0.1 * u * big;
      F.face(new THREE.TorusGeometry(0.55 * u * big, 0.085 * u * big, 6, sg(22, 12)).rotateY(PI / 2), shade(hero.colors.accent, 0.8), a, { out: out + 0.012 * u, off: [0, oy, 0], s: [0.8, 1.1, 0.92] });
      F.face(dome(0.56 * u * big, 18, 2, 0, 2 * PI, 14), MOUTH, a, { out: out - 0.012 * u, off: [0, oy, 0], s: [0.3, 1.18, 1] });
      F.face(dome(0.42 * u * big, 12, 2), TONGUE, a, { out: out + 0.004, off: [0.03 * u, oy - 0.3 * u * big, 0], s: [0.3, 0.6, 1.05] });
      for (const z of [-0.2, 0.2]) F.face(cone(0.1 * u * big, 0.24 * u * big, 5), WHITE, a, { out: out + 0.006 * u, off: [0.03 * u, oy + 0.6 * u * big, z * u * big], r: [PI, 0, 0] });
      return;
    }
    const big = 1.3;
    const oy = -0.12 * u * big;
    F.face(new THREE.TorusGeometry(0.55 * u * big, 0.1 * u * big, 6, sg(22, 12)).rotateY(PI / 2), shade(hero.colors.accent, 0.8), a, { out: out + 0.04 * u, off: [0, oy, 0], s: [1, 1.1, 0.92] });
    F.face(dome(0.56 * u * big, 18, 2, 0, 2 * PI, 14), MOUTH, a, { out, off: [0, oy, 0], s: [0.3, 1.18, 1] });
    F.face(dome(0.3 * u * big, 10, 2), TONGUE, a, { out: out + 0.004, off: [0.05 * u, oy - 0.34 * u * big, 0], s: [0.3, 0.5, 1] });
    return;
  }
  const wide = f.wide ? 1.6 : 1;
  if (expr === 'happy' || expr === 'cheer') {
    if (style === 'cat') {
      // closed cat "w" mouth (popcat's default face), little open smile when cheering
      for (const s of [-1, 1]) line(arcPts(0.36 * u, -PI + 0.05, -0.05, 0.05 * u, s * 0.36 * u, 0.02 * u), 0.09);
      if (expr === 'cheer') open(0.7, 0.8);
    } else if (style === 'frog' || style === 'hippo' || style === 'cloud' || style === 'coin') {
      const sw = style === 'frog' ? 1.9 * w : style === 'hippo' ? 1.4 : 1.1;
      if (f.grin && (expr === 'happy' || expr === 'cheer')) {
        // TURBO: wide toothy grin (dark D mouth, white teeth strip, thick rim)
        const Wd = 1.25 * u * w;
        F.face(dome(u * 1.12, 14, 2, BOTTOM[0], BOTTOM[1]), INK, a, { out: out - 0.002 * u, off: [0, 0.07 * u, 0], s: [0.3, 0.8, (Wd / u) * 1.1] });
        F.face(dome(u, 14, 2, BOTTOM[0], BOTTOM[1]), MOUTH, a, { out, off: [0, 0.04 * u, 0], s: [0.32, 0.9, Wd / u] });
        F.face(new THREE.BoxGeometry(0.1 * u, 0.34 * u, 2 * Wd * 0.82), WHITE, a, { out: out + 0.3 * u, off: [0.02 * u, -0.12 * u, 0] });
        F.face(dome(0.5 * u, 10, 2), TONGUE, a, { out: out + 0.27 * u, off: [0.03 * u, -0.56 * u, 0], s: [0.3, 0.4, 1.2] });
      } else if (style === 'hippo' || expr === 'cheer' || style === 'cloud' || style === 'coin') {
        open(style === 'hippo' ? 1.1 : 0.85, sw * 0.75, true, false);
        // MOODENG: two small square lower tusks instead of dog teeth
        if (style === 'hippo') for (const z of [-0.62, 0.62]) F.face(rbox(0.1 * u, 0.24 * u, 0.2 * u, 0.3), WHITE, a, { out: out + 0.004, off: [0.05 * u, -0.8 * u, z * u] });
      } else {
        line(arcPts(sw * u, -PI / 2 - 0.62, -PI / 2 + 0.62, sw * u * 0.92, 0, 0.02 * u, 12), 0.1);
        for (const s of [-1, 1]) line(arcPts(0.16 * u, PI * 0.2, PI * 0.8, sw * u * 0.92 * 0.0 + 0.2 * u, s * sw * u * Math.sin(0.62), 0.02 * u, 4).map((p) => p.setY(p.y - 0.15 * u)), 0.08);
        if (f.tongueTip) F.face(dome(0.48 * u, 12, 2), TONGUE, a, { out: out + 0.02 * u, off: [0.05 * u, -0.2 * u, sw * u * 0.5], s: [0.4, 0.95, 0.9] });
      }
    } else if (style === 'squirrel') {
      open(0.6, 0.8, false);
      for (const z of [-0.11, 0.11]) F.face(rbox(0.04 * u, 0.45 * u, 0.2 * u, 0.4), WHITE, a, { out: out + 0.01 * u, off: [0.02 * u, -0.18 * u, z * u] });
    } else if (style === 'goat') {
      line(arcPts(0.7 * u, -PI / 2 - 0.7, -PI / 2 + 0.7, 0.5 * u, 0, 0.02 * u, 10), 0.16);
    } else {
      open(f.mouthOpen, 1, true);
      if (f.tongueOut) {
        // wide lolling tongue with a darker centre groove
        F.face(capsule(0.42 * u, 0.7 * u, 10, 2), (x, y) => mix(TONGUE, '#e8506e', sm(0, 0.5 * u, -y - 0.1 * u)), a, { out: out + 0.25 * u, off: [0.12 * u, -1.05 * u, 0.1 * u], r: [0.2, 0, 0], s: [0.45, 1, 1.15] });
        F.face(tube([V(0.17 * u, -0.5 * u, 0.1 * u), V(0.2 * u, -1.0 * u, 0.1 * u), V(0.17 * u, -1.5 * u, 0.1 * u)], 0.05 * u, 5, 4), '#c93a5a', a, { out: out + 0.25 * u, r: [0.2, 0, 0] });
      }
      // shiba "w" upper lip line
      for (const s of [-1, 1]) line(arcPts(0.32 * u, -PI + 0.15, -0.3, 0.12 * u, s * 0.36 * u, 0.03 * u, 6), 0.07);
    }
  } else if (expr === 'angry') {
    const ww = (style === 'cat' ? 0.75 : 1) * w * (f.wide ? 1.4 : 1);
    F.face(rbox(0.12 * u, 0.6 * u, 1.8 * u * ww, 0.35), MOUTH, a, { out });
    F.face(rbox(0.12 * u, 0.36 * u, 1.6 * u * ww, 0.35), WHITE, a, { out: out + 0.015 * u, off: [0, 0.04 * u, 0] });
    for (const z of [-0.4, 0, 0.4]) F.face(new THREE.BoxGeometry(0.1 * u, 0.4 * u, 0.05 * u), INK, a, { out: out + 0.03 * u, off: [0, 0.04 * u, z * u * ww] });
  } else if (expr === 'shocked') {
    F.face(dome(0.52 * u, 16, 2), MOUTH, a, { out, off: [0, -0.1 * u, 0], s: [0.3, 1.3, 0.95] });
    F.face(dome(0.28 * u, 10, 2), TONGUE, a, { out: out + 0.004, off: [0.05 * u, -0.45 * u, 0], s: [0.3, 0.5, 1] });
  } else if (expr === 'dizzy') {
    const pts = [];
    for (let j = 0; j <= 10; j++) { const t = j / 10 - 0.5; pts.push(V(0.03 * u, Math.sin(t * 4 * PI) * 0.18 * u, t * 1.9 * u * w * (f.wide ? 1.4 : 1))); }
    line(pts, 0.12);
  } else if (expr === 'smug') {
    line(arcPts(0.8 * u * w * (f.wide ? 1.4 : 1), -PI * 0.62, -0.1, 0.55 * u, 0.15 * u, 0.03 * u, 12), 0.11);
  } else if (expr === 'focused') {
    line([V(0.02 * u, 0, -0.6 * u * w), V(0.02 * u, 0.04 * u, 0), V(0.02 * u, -0.02 * u, 0.6 * u * w)], 0.11);
    if (style === 'squirrel') for (const z of [-0.11, 0.11]) F.face(rbox(0.04 * u, 0.4 * u, 0.2 * u, 0.4), WHITE, a, { out: out + 0.01 * u, off: [0.02 * u, -0.22 * u, z * u] });
  }
}

function lipsMouth(F, a, u, w, out, expr, hero) {
  // PEPE "Lippo": big glossy pink lips (our own pillowy design)
  const pink = hero.colors.accent;
  const pinkDk = shade(pink, 0.78);
  const gloss = (y, z, r = 0.12) => F.face(ball(10, 6), PURE, a, { out: out + 0.42 * u, off: [0, y * u, z * u], s: [0.04 * u, r * 0.55 * u, r * u] });
  if (expr === 'shocked' || expr === 'pop') {
    F.face(new THREE.TorusGeometry(0.6 * u, 0.3 * u, 8, sg(20, 10)).rotateY(PI / 2), (x, y) => mix(pinkDk, pink, sm(-0.3 * u, 0.3 * u, y)), a, { out: out + 0.15 * u, off: [0, -0.2 * u, 0] });
    F.face(dome(0.55 * u, 14, 2), MOUTH, a, { out, off: [0, -0.2 * u, 0], s: [0.3, 1, 1] });
    gloss(0.25, -0.3);
  } else if (expr === 'smug') { // kiss pucker
    F.face(new THREE.TorusGeometry(0.3 * u, 0.24 * u, 8, sg(16, 8)).rotateY(PI / 2), pink, a, { out: out + 0.18 * u, off: [0, 0, 0.35 * u], s: [1, 0.85, 1] });
    gloss(0.15, 0.2, 0.08);
  } else if (expr === 'angry') {
    for (const y of [0.14, -0.14]) F.face(capsule(0.17 * u, 1.9 * u * w, 8, 2).rotateX(PI / 2), y > 0 ? pink : pinkDk, a, { out: out + 0.12 * u, off: [0, y * u, 0] });
  } else if (expr === 'dizzy') {
    const pts = [];
    for (let j = 0; j <= 10; j++) { const t = j / 10 - 0.5; pts.push(V(0.1 * u, Math.sin(t * 4 * PI) * 0.22 * u, t * 2.4 * u * w)); }
    F.face(tube(pts, 0.24 * u, 14, 6), pink, a, { out });
  } else {
    // happy / focused / cheer: wide smiling lips, upper lip with a soft cupid dip
    const ww = 1.35 * w;
    const up = [];
    const lo = [];
    for (let j = 0; j <= 14; j++) {
      const t = j / 14 - 0.5;
      const z = t * 2.6 * u * ww;
      const curve = 0.55 * u * (t * t * 4);
      up.push(V(0.1 * u, curve + 0.16 * u - 0.08 * u * Math.exp(-(t * t) * 120), z));
      lo.push(V(0.1 * u, curve - 0.24 * u - 0.12 * u * (1 - t * t * 4), z));
    }
    const seam = lo.map((p0, i) => V(0.1 * u, p0.y + 0.2 * u + (up[i].y - lo[i].y) * 0.0, p0.z));
    F.face(taper(up, (t) => (0.12 + 0.2 * Math.sin(PI * t)) * u, 16, 8), (x, y) => mix(shade(pink, 0.92), pink, sm(0, 0.3 * u, y)), a, { out: out + 0.12 * u });
    F.face(taper(lo, (t) => (0.13 + 0.3 * Math.sin(PI * t)) * u, 16, 8), pinkDk, a, { out: out + 0.12 * u });
    F.face(tube(seam, 0.035 * u, 14, 3), shade(MOUTH, 1.0), a, { out: out + 0.34 * u });
    if (expr === 'cheer') F.face(dome(0.6 * u, 12, 2, BOTTOM[0], BOTTOM[1]), MOUTH, a, { out, off: [0, -0.02 * u, 0], s: [0.3, 0.6, 1.6] });
    gloss(-0.24, -0.4, 0.2);
    gloss(0.24, 0.55, 0.1);
  }
}

function beakMouth(F, a, u, out, expr, hero) {
  const or = hero.colors.accent;
  const open = { happy: 0.45, cheer: 0.8, shocked: 0.9, pop: 0.9, angry: 0.05, dizzy: 0.5, smug: 0.0, focused: 0.1 }[expr] ?? 0.3;
  const tilt = expr === 'angry' ? -0.2 : expr === 'smug' ? 0.15 : 0;
  const k = 1.4; // big, easy-to-read beak
  F.face(cone(0.62 * u * k, 1.3 * u * k, 12), (x, y) => mix(or, shade(or, 1.28), sm(-0.3 * u, 0.4 * u, y)), a, { out: out + 0.72 * u + 0.02, off: [0, 0.2 * u, 0], r: [0, 0, -PI / 2 + tilt], s: [0.62, 1, 1] });
  F.face(cone(0.5 * u * 1.3, 0.95 * u * 1.3, 12), shade(or, 0.82), a, { out: out + 0.55 * u + 0.02, off: [0, -0.15 * u - open * 0.35 * u, expr === 'dizzy' ? 0.2 * u : 0], r: [0, 0, -PI / 2 - open * 0.55], s: [0.5, 1, 1] });
  if (open > 0.1) {
    F.face(dome(0.42 * u, 12, 2), MOUTH, a, { out, off: [0, -0.1 * u, 0], s: [0.3, 0.6 + open * 0.5, 1] });
    F.face(dome(0.2 * u, 8, 1), TONGUE, a, { out: out + 0.003, off: [0.02 * u, -0.22 * u - open * 0.1 * u, 0], s: [0.3, 0.6, 1] });
  }
}

// ---------------------------------------------------------------------------------------
// BODY (rig frame: origin at the hips, +x forward). Returns {B, neckY, shoulders, arm}
function buildBody(hero, L, sz) {
  const col = hero.colors;
  const B = new Builder();
  const lift = L.cushion ? 0.07 : 0;
  const bm = L.body || 1;
  const fam = L.fam;
  const ell = (color, p, r, seg = [16, 12], rot = [0, 0, 0], decal = false, warp = null, big = false) => B.add(ball(seg[0], seg[1], warp, big ? BIGW() : 6, big ? BIGH() : 4), color, { p: [p[0], p[1] + lift, p[2]], s: r, r: rot, decal });
  let neckY = 0.4 * sz + lift;
  const main = L.tone ? shade(col.main, L.tone) : col.main;
  const torsoCol = L.top === 'hoodie' ? L.hoodie : L.top === 'tank' ? col.accent : main;
  const creamC = L.cream || col.second;
  const mittCol = L.mitt ? L.mitt : fam === 'dog' || fam === 'cat' || fam === 'squirrel' ? creamC : fam === 'coin' ? WHITE : fam === 'penguin' ? '#3a4a6c' : fam === 'goat' ? '#4a3a48' : fam === 'cloud' ? col.second : shade(main, 1.08);
  const arm = { sleeve: torsoCol, mitt: mittCol, thick: L.arm || 1, cuff: null, wobble: L.wobble || 0 };
  if (L.top === 'tank') arm.sleeve = main;
  if (L.top === 'hoodie') { arm.cuff = L.cuffCol || shade(L.hoodie, 0.82); arm.sleeve = '#2f62d8'; }
  if (L.wristbands) { arm.cuff = col.accent; arm.cuff2 = WHITE; arm.bicep = shade(main, 1.14); }
  if (fam === 'coin') arm.sleeve = '#3a8bff';
  if (fam === 'goat') arm.sleeve = '#d9cfb8';
  if (fam === 'cloud') arm.lumps = true;
  if (fam === 'penguin') arm.flipper = true;

  if (L.cushion) {
    // booster cushion (blue, tufted)
    const cc = L.cushionCol || col.accent;
    B.add(ball(18, 8, (v) => { v.y = Math.sign(v.y) * Math.pow(Math.abs(v.y), 0.7); }), (x, y, z) => mix(cc, shade(cc, 1.2), sm(0, 1, y)), { p: [0, 0.035, 0], s: [0.2, 0.055, 0.21] });
    B.add(ball(6, 5), shade(cc, 0.72), { p: [0, 0.087, 0], s: [0.022, 0.01, 0.022], decal: true });
  }
  const bellyFn = (c1, c2, k = 0.38, e = 0.04) => (x, y, z) => mix(c1, c2, sm(k - e, k + e, x - 0.15 * Math.abs(z)) * sm(0.95, 0.6, y));
  if (fam === 'coin') {
    ell('#3a8bff', [0, 0.14, 0], [0.075, 0.12, 0.1], [12, 9]);
    ell('#2a2140', [0, 0.04, 0], [0.085, 0.045, 0.1], [10, 7]);
    neckY = 0.25;
  } else if (fam === 'cloud') {
    const lt = (x, y) => mix(mix('#4aa63a', main, sm(-0.7, -0.05, y)), col.second, sm(0.5, 0.95, y) * 0.9);
    ell(lt, [0, 0.2 * sz, 0], [0.2 * sz, 0.2 * sz, 0.22 * sz], [16, 12]);
    ell(lt, [0.06, 0.1 * sz, 0.13], [0.13, 0.12, 0.13], [11, 8]);
    ell(lt, [0.06, 0.1 * sz, -0.13], [0.13, 0.12, 0.13], [11, 8]);
    neckY = 0.34 * sz;
  } else if (fam === 'penguin') {
    const pr = [0.25 * sz, 0.28 * sz, 0.25 * sz];
    ell(main, [0, 0.22 * sz, 0], pr, [18, 12], [0, 0, 0], false, null, true);
    // white belly: a crisp cap patch that reaches up under the scarf
    B.add(capGeo(0, 0.12, 1.02, 22, 5), '#fffdf4', { p: [0, 0.22 * sz + lift, 0], s: [pr[0] * 1.022, pr[1] * 1.022, pr[2] * 1.022], decal: true });
    neckY = 0.43 * sz;
  } else {
    const tr = [0.155 * sz * bm, 0.22 * sz * (L.torsoH || 1), 0.165 * sz * bm];
    const eggW = (v) => { v.x *= 1 + 0.12 * sm(0.3, -1, v.y); v.z *= 1 + 0.1 * sm(0.3, -1, v.y); };
    let tc = torsoCol;
    if (!L.top && fam !== 'frog') tc = bellyFn(main, col.second);
    if (fam === 'frog' && !L.top) tc = L.belly ? bellyFn(main, creamC, 0.3, 0.015) : main;
    if (fam === 'hippo') tc = bellyFn(main, shade(main, 1.25), 0.3);
    if (fam === 'squirrel') tc = bellyFn(main, '#f6dcc0', 0.14);
    if (fam === 'goat') tc = bellyFn('#d9cfb8', '#f0e9d6', 0.3);
    if (L.top === 'hoodie') tc = (x, y) => mix(L.hoodie, shade(L.hoodie, 1.12), sm(0.2, 1, y));
    if (L.vest) tc = (x, y, z) => mix(mix(L.vest, shade(L.vest, 1.18), sm(0.2, 1, y)), col.second, sm(0.62, 0.7, x - 0.3 * Math.abs(z) * 0 - Math.abs(z) * 0.9) * sm(0.9, 0.5, y)); // leather vest, cream belly opening
    ell(tc, [0, 0.22 * sz, 0], tr, [18, 12], [0, 0, 0], false, eggW, true);
    if (L.top === 'tank') {
      const tank = '#ff2d3d';
      const th0 = PI * 0.33;
      const H = sg(8, 5);
      const stripeRow = Math.floor(H / 2) - 1;
      B.add(new THREE.SphereGeometry(1, sg(20, 10), H, 0, 2 * PI, th0, PI * 0.67), (x, y, z) => (Math.floor((Math.acos(Math.max(-1, Math.min(1, y))) - th0) / ((PI * 0.67) / H)) === stripeRow ? WHITE : tank), { p: [0, 0.22 * sz + lift, 0], s: [tr[0] * 1.07, tr[1] * 1.05, tr[2] * 1.07], flat: true });
    }
    if (L.top === 'hoodie') {
      // kangaroo pocket + drawstrings
      B.add(rbox(0.04, 0.09, 0.2, 0.4), shade(L.hoodie, 1.3), { p: [0.15 * sz, 0.14 * sz + lift, 0] });
      for (const s of [-1, 1]) B.add(capsule(0.014, 0.09, 6, 2), WHITE, { p: [0.158 * sz, 0.285 * sz + lift, s * 0.038], r: [0, 0, 0.12] });
      for (const s of [-1, 1]) B.add(ball(8, 6), WHITE, { p: [0.168 * sz, 0.225 * sz + lift, s * 0.04], s: [0.02, 0.026, 0.02] });
    }
    if (L.ink) {
      B.add(tube(arcPts(0.12, -PI * 0.85, -PI * 0.3, 0.3, 0, 0, 8), 0.007, 10, 4), INK, { p: [0.15 * sz, -0.1, 0], r: [0, 0, 0] });
      for (const s of [-1, 1]) B.add(tube(arcPts(0.06, PI * 0.1, PI * 0.7, 0, 0, 0, 6), 0.006, 8, 4), INK, { p: [0.02, 0.3 * sz, s * 0.16], r: [s * 1.2, 0, 0] });
    }
  }
  // legs (thighs forward, shins down to the pedals) + feet
  const coinLeg = fam === 'coin';
  const lr = 0.05 * sz * (coinLeg ? 0.42 : 1) * (fam === 'penguin' ? 0.75 : 1) * (fam === 'hippo' ? 1.2 : 1);
  const legCol = coinLeg ? '#f4f1ea' : fam === 'penguin' ? col.accent : L.top === 'hoodie' ? shade(L.hoodie, 0.75) : main;
  const feet = L.feet || 'paw';
  for (const s of [-1, 1]) {
    const z = s * 0.088 * sz;
    const hip = V(0.02, 0.07 + lift, z);
    const knee = V(0.26 * sz, 0.08 + lift, z * 1.1);
    const ankle = V(0.31 * sz, -0.05 + lift, z * 1.1);
    B.add(taper([hip, V((hip.x + knee.x) / 2, 0.085 + lift, z * 1.05), knee, ankle], (t) => lr * (1.1 - 0.25 * t), 6, 7), legCol, {});
    const fp = [0.35 * sz, -0.075 * sz + lift, z * 1.1];
    if (feet === 'sneaker') {
      const sc = L.sneaker || col.accent;
      B.add(rbox(0.17 * sz, 0.08 * sz, 0.1 * sz, 0.35), (x, y) => (y < -0.022 * sz ? WHITE : sc), { p: fp });
      B.add(rbox(0.06 * sz, 0.03 * sz, 0.09 * sz, 0.4), WHITE, { p: [fp[0] - 0.02, fp[1] + 0.04 * sz, fp[2]] });
    } else if (feet === 'flipper') {
      B.add(ball(14, 8), col.accent, { p: fp, s: [0.1 * sz, 0.03 * sz, 0.075 * sz] });
    } else if (feet === 'frog') {
      for (const dz of [-1, 0, 1]) B.add(ball(9, 6, null, 6, 3), shade(main, 1.05), { p: [fp[0] + 0.03 - Math.abs(dz) * 0.015, fp[1] + lift, fp[2] + dz * 0.03], s: [0.06, 0.025, 0.022], r: [0, dz * 0.35, 0] });
    } else if (feet === 'hoof') {
      ell(main, fp, [0.07 * sz, 0.05 * sz, 0.065 * sz], [11, 8]);
      ell('#4a3a48', [fp[0] + 0.01, fp[1] - 0.03 * sz, fp[2]], [0.065 * sz, 0.025 * sz, 0.06 * sz], [10, 5]);
    } else if (feet === 'boot') {
      B.add(rbox(0.17 * sz, 0.1 * sz, 0.11 * sz, 0.35), (x, y) => (y > 0.03 * sz ? '#e8dcc8' : '#7a4a2a'), { p: fp });
    } else if (feet === 'paw') {
      ell(creamC, fp, [0.085 * sz, 0.045 * sz, 0.062 * sz], [10, 7]);
    }
  }
  // tails
  const tail = L.tail;
  if (tail === 'curl') {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const a = PI * 0.95 - t * 1.75 * PI;
      const r = 0.075 * sz * (1 - 0.25 * t);
      pts.push(V(-0.19 * sz + Math.cos(a) * r * 1.1 - 0.02, 0.2 * sz + Math.sin(a) * r + t * 0.04 + lift, 0.02 * t));
    }
    B.add(taper(pts, (t) => 0.042 * sz * (1 - 0.35 * t), 12, 6), (x, y) => (y > 0.22 * sz + lift + 0.03 ? col.second : main), {});
  } else if (tail === 'cat') {
    const pts = [[-0.13, 0.05, 0], [-0.26, 0.08, 0.02], [-0.32, 0.22, 0.03], [-0.27, 0.37, 0.04], [-0.2, 0.42, 0.04]].map(([x, y, zz]) => V(x * sz, y * sz + lift, zz));
    B.add(taper(pts, (t) => 0.03 * sz * (1 - 0.2 * t), 10, 6), (x, y) => (L.mask === 'tabby' && Math.sin(y * 70) > 0.4 ? shade(main, 0.65) : y > 0.38 * sz + lift ? (hero.id === 'popcat' ? col.second : main) : main), {});
  } else if (tail === 'squirrel') {
    // curled bushy tail: two dark stripe rings, cream tip band, tighter curl
    const pts = [[-0.17, 0.08, 0], [-0.3, 0.2, 0], [-0.34, 0.46, 0], [-0.27, 0.7, 0], [-0.12, 0.8, 0], [0.0, 0.7, 0]].map(([x, y, zz]) => V(x * sz, y * sz + lift, zz));
    const tOf = curveT(new THREE.CatmullRomCurve3(pts), 48);
    B.add(taper(pts, (t) => (0.055 + 0.088 * Math.sin(PI * Math.min(1, t * 1.15))) * sz, 18, 9), (x, y, z) => {
      const t = tOf(x, y, z);
      if (t > 0.86) return '#f6dcc0';
      if ((t > 0.3 && t < 0.38) || (t > 0.52 && t < 0.6)) return '#9a5328';
      return main;
    }, {});
  } else if (tail === 'stub') {
    ell(L.ink ? WHITE : main, [-0.17 * sz, 0.09 * sz, 0], [0.05, 0.045, 0.045], [10, 8]);
  } else if (tail === 'puffs') {
    // three big puffs, shrinking and fading, trailing out to the side of the seat
    [[-0.24, 0.15, 0.1, 0.115], [-0.37, 0.24, 0.19, 0.085], [-0.47, 0.34, 0.27, 0.058]].forEach(([x, y, zz, r], i) => {
      const cc = mix(main, '#e9fbcb', i * 0.4);
      ell((xx, yy) => mix(mix('#4aa63a', cc, sm(-0.7, -0.05, yy)), '#ffffff', sm(0.55, 0.95, yy) * 0.35), [x * sz, y * sz, zz], [r, r, r], [14, 10]);
    });
  }
  // collar / tag / chain / bow
  if (L.collar) {
    const cm = L.collarMul || 1;
    B.add(new THREE.TorusGeometry(0.12 * sz, 0.024 * sz * cm, 5, sg(22, 10)), L.collar, { p: [0.005, neckY - 0.035, 0], r: [PI / 2, 0, -0.15] });
    const tp = [0.13 * sz, neckY - 0.075, 0];
    const gold = '#ffc83d';
    if (L.tag === 'coin') {
      // DOGE: a big gold coin hanging on the chest, facing the camera
      const cp = [0.155 * sz, neckY - 0.115, 0.07];
      B.add(new THREE.CylinderGeometry(0.052, 0.052, 0.014, sg(20, 10)), (x, y, z) => (Math.hypot(x, z) > 0.04 ? '#c98a1c' : Math.hypot(x, z) > 0.03 ? '#ffe27a' : gold), { p: cp, r: [0, 0, PI / 2 - 0.12] });
      B.add(tube([V(0.125 * sz, neckY - 0.05, 0.04), V(0.145 * sz, neckY - 0.075, 0.06), V(cp[0], cp[1] + 0.05, cp[2])], 0.005, 4, 4), '#c98a1c');
    } else if (L.tag === 'bell') {
      ell('#ffd21f', [tp[0], tp[1] - lift, tp[2]], [0.028, 0.028, 0.028], [10, 8]);
      ell(INK, [tp[0] + 0.024, tp[1] - 0.008 - lift, tp[2]], [0.004, 0.006, 0.012], [6, 4], [0, 0, 0], true);
    } else if (L.tag === 'heart') {
      // NEIRO: a bigger gold heart hanging lower
      const hp = [0.15 * sz, neckY - 0.11, 0];
      for (const s of [-1, 1]) ell('#ffd21f', [hp[0], hp[1] + 0.012 - lift, hp[2] + s * 0.018], [0.012, 0.028, 0.028], [8, 6]);
      B.add(cone(0.04, 0.05, 4), '#ffd21f', { p: [hp[0], hp[1] - 0.02 + lift, hp[2]], r: [PI, PI / 4, 0], s: [0.4, 1, 1] });
    } else if (L.tag === 'bone') {
      // little white bone tag with an ink-free outline from the hull
      const bp = [0.15 * sz, neckY - 0.1, 0];
      B.add(rbox(0.02, 0.026, 0.085, 0.4), WHITE, { p: bp });
      for (const s of [-1, 1]) for (const dy of [-1, 1]) B.add(ball(7, 5), WHITE, { p: [bp[0], bp[1] + dy * 0.012, s * 0.042], s: [0.014, 0.016, 0.016] });
    }
  }
  if (L.belt) {
    B.add(ellRing(0.168 * sz, 0.178 * sz, 0.036 * sz, 0, 28, 6), L.belt, { p: [0, 0.1 * sz + lift, 0] });
    for (const s of [-1, 1]) B.add(taper([V(-0.17 * sz, 0.1 * sz + lift, s * 0.02), V(-0.21 * sz, 0.03 * sz + lift, s * 0.05), V(-0.2 * sz, -0.04 * sz + lift, s * 0.07)], (t) => 0.022 * sz * (1 - 0.3 * t), 6, 5), L.belt, {});
    // gold buckle on the front
    B.add(rbox(0.03 * sz, 0.085 * sz, 0.1 * sz, 0.4), '#ffc83d', { p: [0.178 * sz, 0.1 * sz + lift, 0] });
    B.add(rbox(0.034 * sz, 0.045 * sz, 0.06 * sz, 0.4), shade(L.belt, 0.8), { p: [0.18 * sz, 0.1 * sz + lift, 0] });
  }
  if (L.vest) { // fur collar on the leather vest
    B.add(new THREE.TorusGeometry(0.15 * sz, 0.045 * sz, 4, sg(18, 9)), col.second, { p: [0.0, neckY - 0.045, 0], r: [PI / 2, 0, -0.1] });
  }
  if (L.hoodCollar) B.add(new THREE.TorusGeometry(0.145 * sz, 0.034 * sz, 4, sg(20, 10)), '#3a68de', { p: [0.005, neckY - 0.04, 0], r: [PI / 2, 0, -0.12] });
  if (L.ruff) B.add(new THREE.TorusGeometry(0.115 * sz, 0.04 * sz, 6, sg(22, 10)), (x, y, z) => mix(main, '#ffffff', 0.4), { p: [0.0, neckY - 0.05, 0], r: [PI / 2, 0, -0.15] });
  if (L.chain) {
    // MOG: thick gold chain collar round the neck + a big round pendant hanging on the chest
    B.add(new THREE.TorusGeometry(0.128 * sz, 0.021, 5, sg(20, 12)), (x, y) => mix('#e0a020', '#ffd84a', sm(-0.02, 0.02, y)), { p: [0.005, neckY - 0.07, 0], r: [PI / 2 + 0.12, 0, -0.1] });
    const pp = [0.166 * sz, neckY - 0.125, 0];
    B.add(new THREE.CylinderGeometry(0.05, 0.05, 0.016, sg(18, 10)), '#e0a020', { p: pp, r: [0, 0, PI / 2 - 0.22] });
    B.add(new THREE.CylinderGeometry(0.038, 0.038, 0.018, sg(16, 8)), '#ffd84a', { p: [pp[0] + 0.004, pp[1] + 0.001, 0], r: [0, 0, PI / 2 - 0.22] });
  }
  if (L.bow) { // MEW: big two-lobe bow at the neck (cyan lobes, magenta knot)
    for (const s of [-1, 1]) {
      B.add(ball(10, 7), (x, y) => mix(col.accent, shade(col.accent, 1.25), sm(0, 1, y)), { p: [0.135 * sz, neckY - 0.045, s * 0.07], s: [0.026, 0.044, 0.064], r: [s * 0.45, 0, 0] });
      B.add(ball(7, 5), shade(col.accent, 0.8), { p: [0.153 * sz, neckY - 0.045, s * 0.07], s: [0.008, 0.026, 0.038], r: [s * 0.45, 0, 0], decal: true });
    }
    ell('#ff5fa8', [0.148 * sz, neckY - 0.045 - lift, 0], [0.03, 0.032, 0.032], [8, 6]);
  }
  // body accessories
  const acc = L.acc || [];
  if (acc.includes('bat')) {
    // BONK: light-wood bat held in a fist, barrel up beside the head (not above it)
    const a0 = V(0.07, 0.24 + lift, 0.2);
    const a1 = V(-0.12, 0.66 + lift, 0.52);
    const at = (t) => a0.clone().lerp(a1, t);
    B.add(taper([at(0), at(0.3), at(0.65), at(1)], (t) => 0.017 + 0.03 * sm(0.3, 0.95, t), 12, 9), (x, y) => (y < 0.34 + lift ? '#5a3320' : mix('#d9a45c', '#f0c488', sm(0.4, 0.75, y))), {});
    B.add(ball(8, 6), '#5a3320', { p: [a0.x - 0.004, a0.y - 0.012, a0.z], s: [0.03, 0.02, 0.03] });
    B.add(ball(12, 8), '#f0c488', { p: [a1.x, a1.y, a1.z], s: [0.047, 0.04, 0.047] });
    B.add(taper([at(0.1), at(0.34)], () => 0.031, 3, 8), '#e23b3b', {}); // fat red grip tape
    B.add(taper([at(0.43), at(0.47)], () => 0.037, 2, 8), WHITE, {});
    // fist around the grip
    B.add(ball(10, 7), creamC, { p: [at(0.2).x + 0.005, at(0.2).y, at(0.2).z], s: [0.056, 0.05, 0.056] });
    B.add(ball(7, 5), creamC, { p: [at(0.28).x + 0.03, at(0.28).y, at(0.28).z + 0.01], s: [0.03, 0.03, 0.03] });
  }
  if (acc.includes('peanut')) {
    // big two-lobe peanut hugged to the chest, in front of the wheel hub
    const pc = col.accent;
    const seam = '#a8742c';
    const px = 0.22 * sz;
    const lobes = [[0.2 * sz, [0.105, 0.12, 0.1]], [0.37 * sz, [0.09, 0.105, 0.09]]];
    for (const [py, r] of lobes) ell((x, y) => mix(shade(pc, 0.94), shade(pc, 1.08), sm(-0.4, 0.8, y)), [px, py, 0], r, [13, 9]);
    ell(seam, [px, 0.285 * sz, 0], [0.088, 0.02, 0.088], [14, 6]); // dark waist seam
    for (const [py, r] of lobes) {
      for (const [az, el] of [[-0.3, 0.3], [0.3, -0.25]]) {
        const dx = Math.cos(el) * Math.cos(az);
        ell(seam, [px + r[0] * dx, py + r[1] * Math.sin(el), r[2] * Math.cos(el) * Math.sin(az)], [0.012, 0.014, 0.014], [6, 4], [0, 0, 0], true);
      }
    }
  }
  if (acc.includes('scarf')) {
    // chunky scarf: 12 high-contrast orange / red stripes, short thick tail blowing sideways
    const TUB = SEG >= FULL_SEG ? 24 : 12;
    const nb = TUB / 2;
    const A1 = col.accent;
    const A2 = '#e23b3b';
    const stripes = (x, y, z) => (Math.floor(((Math.atan2(y, x) / (2 * PI) + 1) % 1) * nb + 0.02) % 2 ? A2 : A1);
    B.add(new THREE.TorusGeometry(0.175 * sz, 0.0625 * sz, 8, TUB), stripes, { p: [0, neckY - 0.03, 0], r: [PI / 2, 0, -0.1] });
    const tl = [V(0.03, neckY - 0.05, 0.14), V(-0.02, neckY - 0.1, 0.23), V(-0.11, neckY - 0.1, 0.3), V(-0.2, neckY - 0.06, 0.34)];
    B.add(taper(tl, (t) => 0.05 * (1 - 0.1 * t), 12, 6), (x, y) => (Math.floor(x * 38 + 20) % 2 ? A1 : A2), {});
  }
  if (acc.includes('bowtie')) {
    // PEPE: deep-red bow tie, two clear wings + knot (differs from the lip pink)
    const red = '#d63a5a';
    for (const s of [-1, 1]) B.add(cone(0.062, 0.115, 8), (x, y) => mix(red, shade(red, 1.25), sm(0, 1, y)), { p: [0.15 * sz, neckY - 0.04, s * 0.075], r: [-s * PI / 2, 0, 0], s: [0.45, 1, 1] });
    ell(shade(red, 0.75), [0.158 * sz, neckY - 0.04 - lift, 0], [0.026, 0.03, 0.03], [8, 6]);
  }
  if (acc.includes('shield')) {
    // round viking shield on the back, big enough to show beside the body: red/yellow quarters, steel rim, gold boss
    const sp = [-0.3 * sz, 0.33 * sz + lift, 0];
    const SR = 0.25;
    B.add(new THREE.CylinderGeometry(SR, SR, 0.04, sg(22, 12)), '#8a5a2a', { p: sp, r: [0, 0, PI / 2 + 0.15] });
    // painted face (decal sectors keep the quarters razor sharp), facing backwards
    const fo = [sp[0] - 0.0215 * Math.cos(0.15), sp[1] - 0.0215 * Math.sin(0.15), 0];
    const faceR = (g) => g.rotateY(-PI / 2);
    for (let q = 0; q < 4; q++) B.add(faceR(new THREE.CircleGeometry(SR * 0.84, 6, (q * PI) / 2, PI / 2)), q % 2 ? '#ffc83d' : '#d6283e', { p: fo, r: [0, 0, 0.15], decal: true });
    B.add(faceR(new THREE.RingGeometry(SR * 0.84, SR * 0.97, sg(22, 10), 1)), '#c9d3e6', { p: [fo[0] - 0.001, fo[1], 0], r: [0, 0, 0.15], decal: true });
    B.add(ball(12, 8), '#ffd24a', { p: [sp[0] - 0.035, sp[1] - 0.005, 0], s: [0.045, 0.075, 0.075] });
  }
  if (acc.includes('cape') && hero.id === 'goat') {
    // royal cape: flat two-tone red, white trim, wraps over both shoulders, gold clasp
    const red = '#d6283e';
    const redDk = '#a81c30';
    const rBot = 0.29 * sz;
    const rTop = 0.175 * sz;
    const hh = 0.38 * sz;
    const len = PI * 1.34;
    const piece = (y0, y1, colr, k = 1, flip = false, dec = false) => {
      const ra = rBot + (rTop - rBot) * y0;
      const rb = rBot + (rTop - rBot) * y1;
      const g = new THREE.CylinderGeometry(rb * k, ra * k, (y1 - y0) * hh, sg(24, 10), 1, true, -PI / 2 - len / 2, len);
      g.translate(0, ((y0 + y1) / 2) * hh - hh / 2, 0);
      if (flip) { const ix = g.index; for (let i = 0; i < ix.count; i += 3) { const t = ix.getX(i + 1); ix.setX(i + 1, ix.getX(i + 2)); ix.setX(i + 2, t); } const n = g.getAttribute('normal'); for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i)); }
      B.add(g, colr, { p: [-0.02, 0.27 * sz + lift, 0], r: [0, 0, -0.12], decal: dec });
    };
    piece(0, 0.14, redDk);
    piece(0.14, 0.86, red);
    piece(0.86, 1, WHITE, 1.012);
    piece(0, 1, '#8c1426', 0.985, true, true); // inner lining so the cape is solid from the front
    B.add(new THREE.TorusGeometry(0.15 * sz, 0.035 * sz, 4, sg(20, 10)), WHITE, { p: [0, neckY - 0.03, 0], r: [PI / 2, 0, -0.1] });
    ell('#ffc83d', [0.152 * sz, neckY - 0.04 - lift, 0], [0.03, 0.03, 0.03], [10, 7]);
  }
  if (acc.includes('cape') && hero.id !== 'goat') {
    const capeCol = hero.id === 'goat' ? '#d6283e' : '#7a4a2a';
    const trim = hero.id === 'goat' ? WHITE : '#e8dcc8';
    const g = new THREE.CylinderGeometry(0.17 * sz, 0.27 * sz, 0.36 * sz, sg(22, 10), 2, true, PI * 0.62, PI * 0.76);
    B.add(g, (x, y) => (y > 0.15 * sz ? trim : capeCol), { p: [-0.02, 0.25 * sz + lift, 0], r: [0, PI, 0.12] });
    B.add(new THREE.TorusGeometry(0.15 * sz, 0.035 * sz, 4, sg(20, 10)), trim, { p: [0, neckY - 0.03, 0], r: [PI / 2, 0, -0.1] });
  }
  if (L.ring) {
    // MOODENG: yellow rubber swim ring around the waist (stripes, our own design)
    const TUB = SEG >= FULL_SEG ? 32 : 16;
    B.add(new THREE.TorusGeometry(0.255 * sz, 0.08 * sz, 8, TUB), (x, y, z) => (Math.floor(((Math.atan2(y, x) / (2 * PI) + 1) % 1) * 8 + 0.02) % 2 ? WHITE : col.accent), { p: [0.01, 0.12 * sz + lift, 0], r: [PI / 2, 0, -0.08] });
  }
  const sh = fam === 'coin' ? 0.62 : fam === 'penguin' ? 0.2 : 0.15;
  const shY = fam === 'coin' ? 0.4 : 0.36 * sz;
  return { B, neckY, lift, shoulders: [-1, 1].map((s) => V(0.03 * sz, shY + lift, s * sh * sz * (fam === 'coin' ? 0.4 : 1))), arm };
}

function buildArm(arm, L0, sz) {
  WOBBLE = arm.wobble || 0;
  const B = new Builder();
  WOBBLE = 0;
  const r = 0.04 * arm.thick * sz;
  const mr = Math.max(0.05, 0.062 * Math.sqrt(arm.thick)) * Math.max(0.85, sz);
  if (arm.flipper) {
    B.add(ball(14, 10), arm.mitt, { p: [L0 * 0.55, 0, 0], s: [L0 * 0.6, 0.035, 0.06] });
    B.add(ball(12, 6), '#e6eeff', { p: [L0 * 0.55, 0.03, 0], s: [L0 * 0.5, 0.012, 0.04], decal: true }); // pale ridge so the flipper reads against the wheel
    B.add(ball(12, 8), arm.mitt, { p: [L0 - 0.02, 0, 0], s: [0.06, 0.05, 0.06] });
    return B.build();
  }
  B.add(capsule(r, Math.max(0.05, L0 - mr - r), 8, 2), arm.sleeve, { p: [(L0 - mr) / 2, 0, 0], r: [0, 0, PI / 2] });
  if (arm.thick > 1.4) {
    const bk = arm.thick / 1.8;
    B.add(ball(9, 7), arm.sleeve, { p: [L0 * 0.36, 0.018, 0], s: [0.11 * bk, 0.08 * bk, 0.08 * bk] }); // bicep
  }
  if (arm.cuff) B.add(capsule(r * 1.35, r * (arm.cuff2 ? 0.8 : 0.5), 6, 1), arm.cuff, { p: [L0 - mr - 0.014, 0, 0], r: [0, 0, PI / 2] });
  if (arm.cuff2) B.add(capsule(r * 1.38, r * 0.16, 5, 1), arm.cuff2, { p: [L0 - mr - 0.014, 0, 0], r: [0, 0, PI / 2] }); // white stripe
  B.add(ball(11, 8), arm.mitt, { p: [L0, 0, 0], s: [mr, mr * 0.92, mr * 1.05] });
  B.add(ball(7, 5), arm.mitt, { p: [L0 - 0.012, mr * 0.72, 0.012], s: [mr * 0.4, mr * 0.42, mr * 0.4] }); // thumb
  if (arm.lumps) for (const z of [-0.5, 0.5]) B.add(ball(9, 7), arm.mitt, { p: [L0 + mr * 0.6, -mr * 0.12, z * mr], s: [mr * 0.58, mr * 0.55, mr * 0.5] }); // cartoon finger lumps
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
  // MOG: chunky 8-bit pixel sunglasses: two dark lenses + a visible bridge, cyan/white glint stripe
  const B = new Builder();
  const b = (0.034 * R) / 0.2 * 0.72;
  const FRAME = '#14141c';
  const LENS = '#1f2540';
  const rows = [
    '##############',
    '.#+###..#+###.',
    '.##*##..##*##.',
    '.#####..#####.',
    '..###....###..',
  ];
  rows.forEach((row, ry) => {
    for (let cx = 0; cx < row.length;) {
      const ch = row[cx];
      let n = 1;
      while (cx + n < row.length && row[cx + n] === ch) n++;
      if (ch !== '.') {
        const mid = cx + (n - 1) / 2 - (row.length - 1) / 2;
        const edge = ry === 0 || cx === 1 || cx + n === row.length - 1 || cx === 8 || cx + n === 6;
        const colr = ch === '+' ? '#ffffff' : ch === '*' ? '#7ff3ff' : ry === 0 ? FRAME : edge && ch === '#' ? FRAME : LENS;
        B.face(new THREE.BoxGeometry(b * 0.9, b, b * n), colr, a, { out: (0.2 * R) + (ch === '+' || ch === '*' ? 0.002 : 0), off: [0, -ry * b, mid * b], decal: false });
      }
      cx += n;
    }
  });
  // small pixel temples
  for (const s of [-1, 1]) B.face(new THREE.BoxGeometry(0.14 * R, b * 0.7, b * 0.6), FRAME, a, { out: 0.2 * R - 0.06, off: [0, 0, s * 7.05 * b], decal: false });
  return B.build();
}

// ---------------------------------------------------------------------------------------
const DEFAULT_WHEEL = { center: [0.38, 0.29, 0], radius: 0.155, tilt: -0.65 };

function heroParts(hero, detail) {
  const L = LOOKS[hero.id] || LOOKS.pepe;
  const sz = L.size || 1;
  SEG = detail === 'lite' ? LITE_SEG : FULL_SEG;
  WOBBLE = L.wobble || 0;
  const body = buildBody(hero, L, sz);
  const head = buildHead(hero, L, sz);
  WOBBLE = 0;
  return { L, sz, body, head };
}

function faceGeo(head, hero, st, detail, headBase) {
  SEG = detail === 'lite' ? LITE_SEG : FULL_SEG;
  const F = new Builder();
  buildFace(F, head.face, st, hero);
  const fg = F.build();
  const g = mergeGeometries([headBase, fg], false);
  fg.dispose();
  g.computeBoundingSphere();
  SEG = 1;
  return g;
}

/**
 * Builds a driver hero. See the CONTRACT at the top of this file.
 * @param {string} id hero id (lowercase ticker) or alias
 */
export function makeCharacter(id = DEFAULT_CHARACTER, { outline = true, thickness = 0.025, withWheel = false, wheel = DEFAULT_WHEEL, detail = 'full' } = {}) {
  const hero = characterById(id);
  const { L, sz, body, head } = heroParts(hero, detail);
  const mat = makeToonMaterial({ vertexColors: true, bands: 4, rim: 0.42 });
  const own = [];
  const thick = thickness * (L.outlineMul || 1);
  const W = { ...DEFAULT_WHEEL, ...wheel };

  const root = new THREE.Group();
  root.name = `hero_${hero.id}`;
  const rig = new THREE.Group();
  rig.name = 'leanRig';
  root.add(rig);

  const bodyGeo = body.B.build({ ao: L.ink ? { strength: 0.15, downStrength: 0.2 } : { strength: 0.3, downStrength: 0.3 } });
  own.push(bodyGeo);
  const bodyMesh = new THREE.Mesh(bodyGeo, mat);
  bodyMesh.name = 'heroBody';
  rig.add(bodyMesh);

  const headPivot = new THREE.Group();
  headPivot.name = 'head';
  headPivot.position.set(0, body.neckY, 0);
  rig.add(headPivot);
  const headBase = head.base.build({ ao: L.ink ? { strength: 0.1, downStrength: 0.2 } : { strength: 0.2, downStrength: 0.35 } });
  own.push(headBase);
  const variants = new Map();
  const variantGeo = (st) => {
    const key = `${st.expr}|${st.blink ? 1 : 0}|${st.pop ? 1 : 0}`;
    let g = variants.get(key);
    if (!g) {
      g = faceGeo(head, hero, st, detail, headBase);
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
  SEG = detail === 'lite' ? LITE_SEG : FULL_SEG;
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

  const starGeo = buildStars(head.top + 0.06);
  own.push(starGeo);
  const stars = new THREE.Mesh(starGeo, mat);
  stars.name = 'dizzyStars';
  stars.visible = false;
  headPivot.add(stars);

  let shades = null;
  if (L.shades) {
    const ea = head.face.eyes[0];
    const a = anchor(ea.c, ea.r, 0, ea.el + (1.8 * 0.034 * (head.R / 0.2) * 0.72) / ea.r[1]);
    const sg2 = buildShades(a, head.R);
    own.push(sg2);
    shades = new THREE.Mesh(sg2, mat);
    shades.name = 'pixelShades';
    shades.userData.noOutline = true;
    headPivot.add(shades);
  }

  let wheelSpin = null;
  if (withWheel) {
    const WB = new Builder();
    WB.add(new THREE.TorusGeometry(W.radius, 0.018, 8, 28), '#2a2a36', { r: [0, PI / 2, 0] });
    WB.add(new THREE.CylinderGeometry(0.04, 0.045, 0.04, 16), '#e23b3b', { p: [0.01, 0, 0], r: [0, 0, PI / 2] });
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
  SEG = 1;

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
  let skillT = 0;

  const applyHead = () => {
    const shown = cheer > 0.5 && expression === 'happy' ? 'cheer' : expression;
    const st = { expr: shown, blink: blinkT > 0 && !L.noBlink && shown !== 'dizzy' && shown !== 'shocked' && shown !== 'cheer', pop: popT > 0 };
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
  root.skillPose = (dur = 0.8) => {
    skillT = dur;
    if (L.pop) popT = dur;
    else root.setExpression(hero.id === 'pepe' ? 'shocked' : 'focused', dur);
    if (shades) { shadesOff = 1; shadesV = 0; }
    return root;
  };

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
    if (hit) { sq = 1; sqV = 0; root.setExpression('dizzy', 1.6); if (L.pop) popT = Math.max(popT, 0.35); }
    if (overtake) root.setExpression('smug', 1.4);
    if (L.pop && boost && !prevBoost) popT = 0.35;
    prevBoost = boost;
    if (skillT > 0) skillT -= dt;
    // springs are sub-stepped (<= 1/60 s, semi-implicit Euler) so long frames stay stable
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
    lean += (steer - lean) * Math.min(1, dt * 8);
    rig.rotation.x = lean * 0.12;
    rig.rotation.z = boost ? 0.06 : 0;
    for (let i = 0; i < nSub; i++) {
      headRollV += ((lean * 0.08 - headRoll) * 120 - headRollV * 9) * hs;
      headRoll += headRollV * hs;
    }
    headPivot.rotation.set(headRoll + (L.tilt || 0) * (1 - cheer), -lean * 0.25, cheer * 0.25);
    if (expression === 'dizzy') {
      headPivot.rotation.x += Math.sin(t * 9) * 0.14;
      headPivot.rotation.z += Math.cos(t * 7) * 0.08;
      stars.visible = true;
      stars.rotation.y += dt * 6;
    } else stars.visible = false;
    if (holdT > 0) { holdT -= dt; if (holdT <= 0) { holdT = 0; expression = 'happy'; } }
    if (cheering && expression !== 'dizzy') expression = 'happy';
    blinkIn -= dt;
    if (blinkT > 0) blinkT -= dt;
    if (blinkIn <= 0) { blinkT = 0.13; blinkIn = 2 + Math.random() * 3; }
    if (L.pop) {
      if (popT > 0) popT -= dt;
      popIn -= dt;
      if (popIn <= 0) { popT = Math.max(popT, 0.28); popIn = (cheering ? 0.5 : 1.4) + Math.random() * 2.2; }
    }
    applyHead();
    if (shades) {
      const target = expression === 'shocked' || expression === 'dizzy' || skillT > 0 ? 1 : 0;
      for (let i = 0; i < nSub; i++) {
        shadesV += ((target - shadesOff) * 90 - shadesV * 8) * hs;
        shadesOff += shadesV * hs;
      }
      // slide down the nose and tip forward so the cyan eyes show above the frames
      shades.position.set(0.035 * shadesOff, -0.115 * shadesOff, 0);
      shades.rotation.z = -0.2 * shadesOff;
    }
    const wa = wheelAngle !== undefined ? wheelAngle : lean * 0.6;
    if (wheelSpin) wheelSpin.rotation.x = wa;
    setArms(cheer > 0.999 ? 0 : wa);
  };

  root.setExpression('happy');
  setArms(0);
  const triangles = tris(bodyGeo) + tris(headMesh.geometry) + 2 * tris(armGeo) + (shades ? tris(shades.geometry) : 0);
  root.userData = {
    id: hero.id, hero, head: headPivot, body: bodyMesh, armL: hands[0], armR: hands[1], arms, stars, rig,
    shades, triangles, drawCalls: (outline ? 6 : 3) + (shades ? 1 : 0), detail,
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

// ---------------------------------------------------------------------------------------
// Light shared hero for bot karts: static torso + arms (gripping the wheel at rest) in ONE
// geometry the kart merges into its shell, and cached head variants (one swapped mesh).
const liteCache = new Map();
export function makeHeroLite(id, { wheel = DEFAULT_WHEEL } = {}) {
  const hero = characterById(id);
  const W = { ...DEFAULT_WHEEL, ...wheel };
  const key = `${hero.id}|${W.center.join(',')}|${W.radius}|${W.tilt}`;
  let entry = liteCache.get(key);
  if (entry) return entry;
  const { L, sz, body, head } = heroParts(hero, 'lite');
  // static arms: two arm copies placed shoulder -> grip
  const grips = gripPoints(W, 0);
  const L0 = (grips[0].distanceTo(body.shoulders[0]) + grips[1].distanceTo(body.shoulders[1])) / 2;
  const armGeo = buildArm(body.arm, L0, Math.max(0.85, sz));
  for (let i = 0; i < 2; i++) {
    const sh = body.shoulders[i];
    const dir = grips[i].clone().sub(sh);
    const len = dir.length();
    dir.normalize();
    const g = armGeo.clone();
    g.deleteAttribute('outlineNormal');
    const k = Math.max(0.75, Math.min(1.3, len / L0));
    g.applyMatrix4(new THREE.Matrix4().compose(sh, new THREE.Quaternion().setFromUnitVectors(X, dir), new THREE.Vector3(k, 1, 1)));
    body.B.main.push(g);
  }
  armGeo.dispose();
  const bodyGeo = body.B.build({ ao: L.ink ? { strength: 0.15, downStrength: 0.2 } : { strength: 0.3, downStrength: 0.3 } });
  let headBase = head.base.build({ ao: L.ink ? { strength: 0.1, downStrength: 0.2 } : { strength: 0.2, downStrength: 0.35 } });
  if (L.shades) { // MOG keeps its pixel shades on the light head too
    const ea = head.face.eyes[0];
    const sh = buildShades(anchor(ea.c, ea.r, 0, ea.el + (1.8 * 0.034 * (head.R / 0.2) * 0.72) / ea.r[1]), head.R);
    const m = mergeGeometries([headBase, sh], false);
    headBase.dispose();
    sh.dispose();
    headBase = m;
  }
  const variants = new Map();
  entry = {
    hero, bodyGeo, neckY: body.neckY, outlineMul: L.outlineMul || 1, shades: !!L.shades, pop: !!L.pop, noBlink: !!L.noBlink,
    head(expr = 'happy', blink = false, pop = false) {
      const k2 = `${expr}|${blink ? 1 : 0}|${pop ? 1 : 0}`;
      let g = variants.get(k2);
      if (!g) {
        g = faceGeo(head, hero, { expr, blink, pop }, 'lite', headBase);
        SEG = 1;
        variants.set(k2, g);
      }
      return g;
    },
    dispose() {
      bodyGeo.dispose();
      headBase.dispose();
      for (const g of variants.values()) g.dispose();
      variants.clear();
    },
  };
  SEG = 1;
  liteCache.set(key, entry);
  return entry;
}

export function disposeHeroCaches() {
  for (const e of liteCache.values()) e.dispose();
  liteCache.clear();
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
