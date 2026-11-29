// Cosmetic kart bodies (ART.md section 6). Render-only: every body shares the same wheel
// set, axles, hitbox and physics (fairness). Owned by the kart artist.
//
// CONTRACT
//   KART_BODIES: [{id, name, description}] (8)   KART_BODY_IDS, DEFAULT_BODY = 'classic'
//   WHEEL_LAYOUT {front:{x,z,r,w}, rear:{x,z,r,w}}  shared exaggerated wheel set (kart-local;
//                 x = 0.55 / -0.5 keeps the sim wheelbase of 1.05 m)
//   EXHAUST_POINT {x,y,z}                           every body has a pipe/nozzle exactly here
//   makeKartBody(bodyId, {color, coin, number, outline=true, thickness=0.03, extraParts?,
//                         stickers=true}) -> THREE.Group
//     - nose +x, y up, +z right, origin at ground centre, ~2.0 m long x ~1.5 m wide incl.
//       the wheels (wheels are NOT part of the body: kart-model.js builds them)
//     - ONE merged vertex-coloured toon mesh ('shell') that also carries the livery decals
//       (coin sticker, ticker strip, race numbers) through a per-livery canvas atlas, plus
//       one inverted-hull outline: 2 draw calls per body
//     - extraParts(layout) -> parts[] lets the caller merge more geometry into the shell
//       (kart-model merges the placeholder hero torso so it costs no extra draw call)
//     - userData: {bodyId, layout, wheelAnchors[4] FL FR RL RR, wheelRadius{front,rear},
//                  seat, steeringWheel (rig: rotation.z = column tilt), liveryAnchors
//                  {left,right,front}, exhaust, atlas (CanvasTexture|null), dispose()}
//   paintLiveryAtlas({color, coin, number}) -> CanvasTexture|null (null without a DOM)
//   drawCoinLogo(ctx, coinId, cx, cy, r)  original parody sticker; coinId is a liveries.js
//                 coin id (PEPU...) or a hero id/ticker (doge / DOGE...)
//   stickerCoin(coinId) -> {id, ticker, name, color, accent, glyph, hero?}
//   Geometry helpers shared with kart-model.js: xf, tube, roundBox, sphere, capsuleAlong,
//   cyl, mergeParts(parts, palette), resolveColor, FIXED_COLORS, liveryPalette, ATLAS
import * as THREE from 'three';
import { makeToonMaterial, addOutline, ensureOutlineNormals, bakeVertexAO } from './toon.js';
import { COINS, coinById } from '../sim/liveries.js';
import { CHARACTERS } from './characters.js';

export const KART_BODIES = [
  { id: 'classic', name: 'Classic', description: 'Chunky go-kart with a fat front bumper, side pods and a rear wing.' },
  { id: 'rocket', name: 'Rocket', description: 'Stubby cartoon rocket with fins, a bubble screen and twin flame nozzles.' },
  { id: 'bathtub', name: 'Bathtub', description: 'Claw-foot tub with bubbles and a rubber-duck hood ornament.' },
  { id: 'banana', name: 'Banana', description: 'A hollowed-out giant banana, peel flaps as side skirts.' },
  { id: 'barrel', name: 'Coin Barrel', description: 'Wooden barrel stuffed with gold coins, hoops as bumpers.' },
  { id: 'cart', name: 'Shopping Cart', description: 'Wire shopping cart, the hero rides in the basket.' },
  { id: 'sofa', name: 'Sofa', description: 'Puffy couch with cushion bumpers and a reading lamp.' },
  { id: 'chair', name: 'Office Chair', description: 'Executive swivel chair with a desk-fan spoiler.' },
];
export const KART_BODY_IDS = KART_BODIES.map((b) => b.id);
export const DEFAULT_BODY = 'classic';

/** Shared wheel set (kart-local metres). Fronts are smaller, rears fat balloon tyres. */
export const WHEEL_LAYOUT = {
  front: { x: 0.55, z: 0.56, r: 0.2, w: 0.2 },
  rear: { x: -0.5, z: 0.62, r: 0.25, w: 0.28 },
};
/** Exhaust / nozzle tip shared by every body (fx.js spawns flames and smoke here). */
export const EXHAUST_POINT = { x: -0.95, y: 0.34, z: 0.3 };

// ---------------------------------------------------------------------------------------
// Colours
export const FIXED_COLORS = {
  ink: '#1b1030', white: '#fffaf0', pure: '#ffffff', chrome: '#e6ecf7', metal: '#9aa6bf',
  dark: '#3a3150', rubber: '#2e2640', seat: '#4a3a70', wood: '#d9934f', woodDk: '#a8652f',
  gold: '#ffc83d', goldDk: '#e09a1a', porcelain: '#f7fbff', water: '#6fd8ff', foam: '#ffffff',
  banana: '#ffe14d', bananaDk: '#f0bf2a', bananaTip: '#6b4423', glass: '#a8f0ff',
  flame: '#ff8c1a', duck: '#ffd21f', beak: '#ff8c1a', wire: '#d5def0', lamp: '#ffe9a8',
  red: '#ff4d4d', blue: '#38b6ff', black: '#2a2238', pink: '#ff8fc0', heat: '#7a6cff',
};
const _fixed = new Map();
const _tmpC = new THREE.Color();

export function resolveColor(key, pal) {
  if (key && typeof key === 'object' && key.isColor) return key;
  if (pal && pal[key]) return pal[key];
  let c = _fixed.get(key);
  if (!c) {
    const hex = FIXED_COLORS[key] || (typeof key === 'string' && key[0] === '#' ? key : '#ff00ff');
    c = new THREE.Color(hex);
    _fixed.set(key, c);
  }
  return c;
}

/** Per-livery palette: paint, paintDk, paintLt, trim (coin colour, contrasting), trim2. */
export function liveryPalette({ color = '#e8304a', coin = '' } = {}) {
  const paint = new THREE.Color(color);
  const sc = stickerCoin(coin);
  let trim = new THREE.Color(sc.color);
  const dist = Math.abs(trim.r - paint.r) + Math.abs(trim.g - paint.g) + Math.abs(trim.b - paint.b);
  if (dist < 0.45) {
    const hsl = {};
    paint.getHSL(hsl);
    trim = new THREE.Color(hsl.h > 0.08 && hsl.h < 0.2 ? '#38b6ff' : '#ffd21f');
  }
  return {
    paint,
    paintDk: paint.clone().multiplyScalar(0.62),
    paintLt: paint.clone().lerp(new THREE.Color(1, 1, 1), 0.42),
    trim,
    trim2: new THREE.Color(sc.accent),
  };
}

// ---------------------------------------------------------------------------------------
// Geometry helpers
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _v = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

export function xf(g, pos = [0, 0, 0], rot = [0, 0, 0], scale = [1, 1, 1]) {
  _e.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
  _q.setFromEuler(_e);
  _m.compose(_v.set(pos[0], pos[1], pos[2]), _q, _s.set(scale[0], scale[1], scale[2]));
  g.applyMatrix4(_m);
  return g;
}

/** Cylinder from a to b (open ended), radius r at a and r2 at b. */
export function tube(a, b, r, seg = 6, r2 = r) {
  const A = new THREE.Vector3(...a);
  const B = new THREE.Vector3(...b);
  const d = B.clone().sub(A);
  const len = Math.max(1e-4, d.length());
  const g = new THREE.CylinderGeometry(r2, r, len, seg, 1, true);
  _q.setFromUnitVectors(UP, d.normalize());
  _m.compose(A.add(B).multiplyScalar(0.5), _q, _s.set(1, 1, 1));
  g.applyMatrix4(_m);
  return g;
}

/** Box with rounded (chamfered) edges and smooth normals: chunky cartoon panels. */
export function roundBox(w, h, d, r = 0.05, seg = 3) {
  const g = new THREE.BoxGeometry(w, h, d, seg, seg, seg);
  const p = g.attributes.position;
  const n = g.attributes.normal;
  r = Math.min(r, w / 2, h / 2, d / 2);
  const hx = w / 2 - r;
  const hy = h / 2 - r;
  const hz = d / 2 - r;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const ix = Math.max(-hx, Math.min(hx, x));
    const iy = Math.max(-hy, Math.min(hy, y));
    const iz = Math.max(-hz, Math.min(hz, z));
    let dx = x - ix;
    let dy = y - iy;
    let dz = z - iz;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len;
    dy /= len;
    dz /= len;
    p.setXYZ(i, ix + dx * r, iy + dy * r, iz + dz * r);
    n.setXYZ(i, dx, dy, dz);
  }
  return g;
}

export function sphere(r, ws = 8, hs = 6) {
  return new THREE.SphereGeometry(r, ws, hs);
}

/** Capsule of radius r and straight length len lying along axis 'x' | 'y' | 'z'. */
export function capsuleAlong(r, len, axis = 'z', cap = 2, radial = 6) {
  const g = new THREE.CapsuleGeometry(r, len, cap, radial);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  return g;
}

export function cyl(rt, rb, h, seg = 8, open = false) {
  return new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
}

/** Lathe around the x axis: profile [[x, r], ...] (r = 0 closes an end). */
function latheX(profile, seg = 12) {
  if (profile[0][0] > profile[profile.length - 1][0]) profile = [...profile].reverse();
  const pts = profile.map(([x, r]) => new THREE.Vector2(Math.max(r, 0.0005), x));
  const g = new THREE.LatheGeometry(pts, seg);
  g.rotateZ(-Math.PI / 2); // lathe axis y -> +x (profile y becomes +x)
  return g;
}

/**
 * Sweep an elliptic cross-section along a polyline in the x-y plane.
 * @param {number[][]} pts [[x, y], ...]
 * @param {(t:number) => [number, number]} radius t in 0..1 -> [radius up, radius side]
 */
function sweepXY(pts, radius, radial = 10, steps = 16) {
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3(x, y, 0)));
  const pos = [];
  const idx = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const P = curve.getPointAt(t);
    const T = curve.getTangentAt(t);
    const N = new THREE.Vector3(-T.y, T.x, 0).normalize();
    const [ry, rz] = radius(t);
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      pos.push(P.x + N.x * Math.cos(a) * ry, P.y + N.y * Math.cos(a) * ry, Math.sin(a) * rz);
    }
  }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = i * radial + ((j + 1) % radial);
      const c = (i + 1) * radial + j;
      const d = (i + 1) * radial + ((j + 1) % radial);
      idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * Merge parts [{g, k, decal?}] into one indexed geometry with position, normal, color, uv
 * and outlineNormal. k: palette key | fixed colour name | '#hex' | THREE.Color |
 * (x, y, z) => key. Decal parts keep their uv, are painted pure white and get a zero
 * outline normal (no ink hull around stickers). Source geometries are disposed.
 */
const GLOSSY = new Set(['paint', 'paintDk', 'paintLt', 'trim', 'gold', 'banana', 'porcelain', 'duck']);
export function mergeParts(parts, pal = {}, whiteUv = WHITE_UV) {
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
  const onr = new Float32Array(nv * 3);
  const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  let vo = 0;
  let io = 0;
  for (const p of parts) {
    const g = p.g;
    const pa = g.attributes.position;
    if (!g.attributes.normal) g.computeVertexNormals();
    const na = g.attributes.normal;
    const ua = g.attributes.uv;
    const oa = p.decal ? null : ensureOutlineNormals(g);
    const fn = typeof p.k === 'function' ? p.k : null;
    const va = p.k === 'vertex' ? g.attributes.color : null; // keep the part's own vertex colours
    const fixedC = fn || va ? null : resolveColor(p.decal ? 'pure' : p.k, pal);
    const gloss = !p.decal && GLOSSY.has(p.k);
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
      if (va) {
        col[o * 3] = va.getX(i);
        col[o * 3 + 1] = va.getY(i);
        col[o * 3 + 2] = va.getZ(i);
      } else {
        const c = fn ? resolveColor(fn(x, y, z), pal) : fixedC;
        col[o * 3] = c.r;
        col[o * 3 + 1] = c.g;
        col[o * 3 + 2] = c.b;
        // toon paint highlight: a crisp light band on up-facing painted panels
        if (gloss || (fn && GLOSSY.has(fn(x, y, z)))) {
          const ny = na.getY(i);
          const h = Math.max(0, Math.min(1, (ny - 0.8) / 0.08));
          if (h > 0) {
            const k = 0.3 * h;
            col[o * 3] += (1 - col[o * 3]) * k;
            col[o * 3 + 1] += (1 - col[o * 3 + 1]) * k;
            col[o * 3 + 2] += (1 - col[o * 3 + 2]) * k;
          }
        }
      }
      if (p.decal && ua) {
        uv[o * 2] = ua.getX(i);
        uv[o * 2 + 1] = ua.getY(i);
      } else {
        uv[o * 2] = whiteUv[0];
        uv[o * 2 + 1] = whiteUv[1];
      }
      if (oa) {
        onr[o * 3] = oa.getX(i);
        onr[o * 3 + 1] = oa.getY(i);
        onr[o * 3 + 2] = oa.getZ(i);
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
  out.setAttribute('outlineNormal', new THREE.BufferAttribute(onr, 3));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

// ---------------------------------------------------------------------------------------
// Livery atlas (512 x 384 canvas, one per kart)
//   logo (0,0,256,256) | number plate (256,0,128,128) | blob shadow (384,0,128,128)
//   brand strip (256,128,256,56) | white (256,184,256,72)
//   ticker plate (0,256,512,128): big 4:1 plate, letters >= 60% of its height, ink stroke
export const ATLAS = {
  W: 512,
  H: 384,
  logo: [0, 0, 256, 256],
  num: [256, 0, 128, 128],
  shadow: [384, 0, 128, 128],
  brand: [256, 128, 256, 56],
  white: [256, 184, 256, 72],
  ticker: [0, 256, 512, 128],
};
const WHITE_UV = [(ATLAS.white[0] + ATLAS.white[2] / 2) / ATLAS.W, 1 - (ATLAS.white[1] + ATLAS.white[3] / 2) / ATLAS.H];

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

function shade(hex, amt) {
  const c = new THREE.Color(hex);
  if (amt < 0) c.multiplyScalar(1 + amt);
  else c.lerp(new THREE.Color(1, 1, 1), amt);
  return '#' + c.getHexString();
}

const HERO_GLYPH = {
  shiba: 'hero-dog', dog: 'hero-dog', 'shiba-pup': 'hero-dog', frog: 'frog', 'blob-frog': 'frog', toad: 'frog',
  cat: 'hero-cat', squirrel: 'hero-cat', 'pygmy-hippo': 'hero-round', penguin: 'hero-round', goat: 'hero-dog',
  coin: 'hero-coin', 'gas-cloud': 'hero-cloud',
};

/** Resolve a livery coin: liveries.js parody coin, or a hero ticker (DOGE...) / id (doge). */
export function stickerCoin(coinId) {
  if (COINS.some((c) => c.id === coinId)) return coinById(coinId);
  const key = String(coinId || '').toLowerCase().replace(/^\$/, '');
  const hero = CHARACTERS.find((h) => h.id === key || h.ticker.toLowerCase() === key);
  if (hero) {
    return {
      id: hero.ticker, ticker: hero.ticker, name: hero.name, hero,
      color: hero.colors.main, accent: hero.colors.accent === '#111111' ? '#1b1030' : hero.colors.accent,
      glyph: HERO_GLYPH[hero.species] || 'hero-round',
    };
  }
  return coinById(coinId);
}

const FONT = (px, style = '') => `${style} 900 ${px}px "Arial Rounded MT Bold", "Trebuchet MS", system-ui, sans-serif`;

/**
 * Paint an original parody coin sticker (round badge) centred at (cx, cy), radius r.
 * @param {CanvasRenderingContext2D} ctx
 * @param {string} coinId liveries.js coin id or hero id/ticker
 */
export function drawCoinLogo(ctx, coinId, cx, cy, r) {
  const coin = stickerCoin(coinId);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(r / 100, r / 100); // draw in a 200x200 box centred on 0,0
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // thick ink ring, accent rim, coloured face with a cartoon sheen
  ctx.fillStyle = '#1b1030';
  ctx.beginPath();
  ctx.arc(0, 0, 100, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = coin.accent;
  ctx.beginPath();
  ctx.arc(0, 0, 92, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = coin.color;
  ctx.beginPath();
  ctx.arc(0, 0, 80, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.beginPath();
  ctx.ellipse(-30, -42, 30, 14, -0.5, 0, Math.PI * 2);
  ctx.fill();
  GLYPHS[coin.glyph]?.(ctx, coin);
  // ticker along the bottom, our own chunky lettering with an ink outline
  const t = coin.ticker;
  ctx.font = FONT(t.length > 6 ? 24 : 30);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 9;
  ctx.strokeStyle = '#1b1030';
  ctx.strokeText(t, 0, 62);
  ctx.fillStyle = '#fffaf0';
  ctx.fillText(t, 0, 62);
  ctx.restore();
}

function eye(ctx, x, y, r, look = 0.3) {
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#1b1030';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#1b1030';
  ctx.beginPath();
  ctx.arc(x + r * look, y, r * 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(x + r * look - r * 0.18, y - r * 0.2, r * 0.16, 0, Math.PI * 2);
  ctx.fill();
}

function smile(ctx, y, w) {
  ctx.strokeStyle = '#1b1030';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(-w, y);
  ctx.quadraticCurveTo(0, y + w * 0.8, w, y);
  ctx.stroke();
}

function earPair(ctx, fill, kind) {
  ctx.fillStyle = fill;
  ctx.strokeStyle = '#1b1030';
  ctx.lineWidth = 5;
  for (const s of [-1, 1]) {
    ctx.beginPath();
    if (kind === 'round') ctx.arc(34 * s, -46, 14, 0, Math.PI * 2);
    else {
      ctx.moveTo(18 * s, -40);
      ctx.lineTo(42 * s, -76);
      ctx.lineTo(50 * s, -28);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}

function heroFace(ctx, coin, ears) {
  const h = coin.hero;
  const main = h ? h.colors.main : coin.color;
  const second = h ? h.colors.second : '#fff1d6';
  if (ears) earPair(ctx, main, ears);
  ctx.fillStyle = main;
  ctx.strokeStyle = '#1b1030';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.ellipse(0, -4, 50, 44, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = second;
  ctx.beginPath();
  ctx.ellipse(0, 14, 30, 20, 0, 0, Math.PI * 2);
  ctx.fill();
  eye(ctx, -19, -14, 12, 0.2);
  eye(ctx, 19, -14, 12, -0.2);
  ctx.fillStyle = '#1b1030';
  ctx.beginPath();
  ctx.ellipse(0, 6, 8, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  smile(ctx, 16, 14);
}

const GLYPHS = {
  frog(ctx, coin) {
    const main = coin.hero ? coin.hero.colors.main : shade(coin.color, 0.25);
    ctx.fillStyle = main;
    ctx.strokeStyle = '#1b1030';
    ctx.lineWidth = 5;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(26 * s, -28, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(0, 4, 56, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    eye(ctx, -26, -28, 13, 0.1);
    eye(ctx, 26, -28, 13, -0.1);
    ctx.fillStyle = coin.hero ? coin.hero.colors.accent : '#ff6f91';
    ctx.beginPath();
    ctx.ellipse(0, 14, 22, 9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  },
  'frog-crown'(ctx, coin) {
    GLYPHS.frog(ctx, coin);
    ctx.fillStyle = '#ffd23f';
    ctx.strokeStyle = '#1b1030';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-26, -48);
    ctx.lineTo(-30, -74);
    ctx.lineTo(-14, -60);
    ctx.lineTo(0, -80);
    ctx.lineTo(14, -60);
    ctx.lineTo(30, -74);
    ctx.lineTo(26, -48);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  },
  dog(ctx, coin) {
    heroFace(ctx, { ...coin, color: shade(coin.color, 0.1) }, 'pointy');
  },
  'hero-dog'(ctx, coin) {
    heroFace(ctx, coin, 'pointy');
  },
  'hero-cat'(ctx, coin) {
    heroFace(ctx, coin, 'pointy');
    ctx.strokeStyle = '#1b1030';
    ctx.lineWidth = 3;
    for (const s of [-1, 1]) {
      for (const dy of [0, 8]) {
        ctx.beginPath();
        ctx.moveTo(28 * s, 10 + dy);
        ctx.lineTo(56 * s, 4 + dy * 1.6);
        ctx.stroke();
      }
    }
  },
  'hero-round'(ctx, coin) {
    heroFace(ctx, coin, 'round');
  },
  'hero-coin'(ctx, coin) {
    ctx.fillStyle = shade(coin.color, -0.1);
    ctx.strokeStyle = '#1b1030';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, -6, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    eye(ctx, -16, -16, 10, 0);
    eye(ctx, 16, -16, 10, 0);
    smile(ctx, 8, 18);
  },
  'hero-cloud'(ctx, coin) {
    ctx.fillStyle = coin.color;
    ctx.strokeStyle = '#1b1030';
    ctx.lineWidth = 5;
    for (const [x, y, r] of [[-30, 0, 24], [30, 0, 24], [-12, -22, 26], [16, -24, 24], [0, 8, 30]]) {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(0, -4, 30, 0, Math.PI * 2);
    ctx.fill();
    eye(ctx, -14, -10, 9, 0.1);
    eye(ctx, 14, -10, 9, 0.1);
    smile(ctx, 8, 12);
  },
  'cat-moon'(ctx, coin) {
    ctx.fillStyle = coin.accent === '#f5e663' ? '#f5e663' : '#ffe680';
    ctx.beginPath();
    ctx.arc(0, -4, 50, 0, Math.PI * 2);
    ctx.arc(20, -16, 42, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
    ctx.beginPath();
    ctx.moveTo(-44, -28);
    ctx.lineTo(-40, -62);
    ctx.lineTo(-22, -44);
    ctx.fill();
    eye(ctx, -32, -4, 9, -0.2);
    ctx.fillStyle = '#ffffff';
    for (const [x, y] of [[34, -40], [46, 6], [20, 26]]) {
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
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
    ctx.strokeStyle = '#1b1030';
    ctx.lineWidth = 5;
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
    ctx.font = FONT(34);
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
    ctx.strokeStyle = '#1b1030';
    ctx.lineWidth = 5;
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

/** Contrasting ink-or-white for text on a background colour. */
function readableOn(hex) {
  const c = new THREE.Color(hex);
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  return l > 0.55 ? '#1b1030' : '#fffaf0';
}

/** Big ticker plate: plain text in our own chunky lettering, never a logo. */
function drawTickerPlate(ctx, sc, [x, y, w, h]) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.fillStyle = '#1b1030';
  rrect(ctx, x + 2, y + 2, w - 4, h - 4, 30);
  ctx.fill();
  ctx.fillStyle = sc.color;
  rrect(ctx, x + 12, y + 12, w - 24, h - 24, 22);
  ctx.fill();
  // toon sheen band + darker lower lip
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  rrect(ctx, x + 22, y + 18, w - 44, 18, 9);
  ctx.fill();
  ctx.fillStyle = 'rgba(27,16,48,0.18)';
  rrect(ctx, x + 14, y + h - 30, w - 28, 16, 8);
  ctx.fill();
  // bolts
  ctx.fillStyle = '#fffaf0';
  for (const bx of [x + 30, x + w - 30]) {
    ctx.beginPath();
    ctx.arc(bx, y + h / 2, 7, 0, Math.PI * 2);
    ctx.fill();
  }
  const t = String(sc.ticker).slice(0, 7);
  let px = 84; // >= 60 % of the 128 px plate
  ctx.font = FONT(px);
  const maxW = w - 96;
  const mw = ctx.measureText(t).width;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.save();
  ctx.translate(x + w / 2, y + h / 2 + 4);
  if (mw > maxW) ctx.scale(maxW / mw, 1); // squeeze long tickers horizontally, keep the height
  const fill = readableOn(sc.color) === '#1b1030' ? '#fffaf0' : '#fffaf0';
  ctx.lineWidth = 16;
  ctx.strokeStyle = '#1b1030';
  ctx.strokeText(t, 0, 0);
  ctx.fillStyle = fill;
  ctx.fillText(t, 0, 0);
  ctx.restore();
  ctx.restore();
}

/** Per-livery sticker atlas (coin logo, number plate, ticker plate, brand, blob shadow). */
export function paintLiveryAtlas({ color = '#e8304a', coin = '', number = 0 } = {}) {
  const cv = makeCanvas(ATLAS.W, ATLAS.H);
  if (!cv) return null;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  const sc = stickerCoin(coin);
  ctx.clearRect(0, 0, ATLAS.W, ATLAS.H);
  ctx.lineJoin = 'round';
  // logo sticker with a white die-cut border
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(128, 128, 126, 0, Math.PI * 2);
  ctx.fill();
  drawCoinLogo(ctx, coin, 128, 128, 116);
  // number plate: livery border, warm white board, ink number with a bold outline
  const [nx, ny, nw, nh] = ATLAS.num;
  ctx.fillStyle = '#1b1030';
  rrect(ctx, nx + 2, ny + 2, nw - 4, nh - 4, 22);
  ctx.fill();
  ctx.fillStyle = color;
  rrect(ctx, nx + 7, ny + 7, nw - 14, nh - 14, 18);
  ctx.fill();
  ctx.fillStyle = '#fffaf0';
  rrect(ctx, nx + 17, ny + 17, nw - 34, nh - 34, 12);
  ctx.fill();
  const num = String(number ?? 0);
  ctx.font = FONT(num.length > 2 ? 52 : 76);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#1b1030';
  ctx.fillText(num, nx + nw / 2, ny + nh / 2 + 4);
  // blob shadow
  const [sx, sy, sw, sh] = ATLAS.shadow;
  const g = ctx.createRadialGradient(sx + sw / 2, sy + sh / 2, 4, sx + sw / 2, sy + sh / 2, sw / 2 - 2);
  g.addColorStop(0, 'rgba(27,16,48,0.6)');
  g.addColorStop(0.55, 'rgba(27,16,48,0.36)');
  g.addColorStop(1, 'rgba(27,16,48,0)');
  ctx.fillStyle = g;
  ctx.fillRect(sx, sy, sw, sh);
  // ticker plate: ink frame, coin-colour board with a toon sheen, huge outlined letters
  drawTickerPlate(ctx, sc, ATLAS.ticker);
  // brand strip
  const [bx, by, bw, bh] = ATLAS.brand;
  ctx.font = FONT(30, 'italic');
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#1b1030';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeText('BURN & EARN', bx + bw / 2, by + bh / 2);
  ctx.fillStyle = '#ffd21f';
  ctx.fillText('BURN & EARN', bx + bw / 2, by + bh / 2);
  // solid white block: the uv target of every non-sticker vertex (vertex colour x white)
  const [wx, wy, ww, wh] = ATLAS.white;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx, wy, ww, wh);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Sticker plane mapped to an atlas rect. face: 'right'(+z) | 'left' | 'front'(+x) | 'back' | 'up'. */
function decalPart(rect, w, h, pos, face, rx = 0, rz = 0) {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv;
  const [x, y, rw, rh] = typeof rect === 'string' ? ATLAS[rect] : rect;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, (x + u * rw) / ATLAS.W, 1 - (y + rh) / ATLAS.H + (v * rh) / ATLAS.H);
  }
  if (face === 'left') g.rotateY(Math.PI);
  else if (face === 'front') g.rotateY(Math.PI / 2);
  else if (face === 'back') g.rotateY(-Math.PI / 2);
  else if (face === 'up') g.rotateX(-Math.PI / 2).rotateY(-Math.PI / 2);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  g.translate(pos[0], pos[1], pos[2]);
  return { g, k: 'pure', decal: true };
}

// ---------------------------------------------------------------------------------------
// Body builders. Each gets a part collector and returns its layout:
//   seat [x, y] (hero hips), steer {x, y, tilt, r} (steering wheel centre + column tilt),
//   decals [[rect, w, h, pos, face, rx?, rz?], ...]
function sharedBase(P) {
  const F = WHEEL_LAYOUT.front;
  const R = WHEEL_LAYOUT.rear;
  P.add(tube([R.x, R.r, -R.z + 0.1], [R.x, R.r, R.z - 0.1], 0.035, 6), 'metal');
  P.add(tube([F.x, F.r, -F.z + 0.08], [F.x, F.r, F.z - 0.08], 0.03, 6), 'metal');
  P.add(xf(roundBox(1.2, 0.05, 0.56, 0.02, 1), [0.02, 0.11, 0]), 'dark');
}

function exhaustPipe(P, from, r = 0.045) {
  const E = EXHAUST_POINT;
  P.add(tube(from, [E.x + 0.1, E.y, E.z], r, 8), 'chrome');
  // flared chrome tip (wide end backwards), dark mouth and a heat-blued lip ring
  P.add(xf(cyl(r * 1.55, r * 1.1, 0.13, 12, true), [E.x + 0.05, E.y, E.z], [0, 0, Math.PI / 2]), 'chrome');
  P.add(xf(new THREE.CircleGeometry(r * 1.45, 12), [E.x - 0.01, E.y, E.z], [0, -Math.PI / 2, 0]), 'ink');
  P.add(xf(new THREE.TorusGeometry(r * 1.55, r * 0.28, 5, 12), [E.x - 0.012, E.y, E.z], [0, Math.PI / 2, 0]), 'heat');
}

function rearBumper(P, x, y = 0.2, half = 0.36) {
  P.add(xf(capsuleAlong(0.065, half * 2, 'z', 2, 8), [x, y, 0]), 'rubber');
  for (const s of [-1, 1]) P.add(xf(roundBox(0.12, 0.05, 0.05, 0.02, 1), [x + 0.08, y, 0.22 * s]), 'chrome');
}

/** Backing board + big sticker: every ticker/number plate sits on its own panel (never floats). */
const FACE_N = { right: [0, 0, 1], left: [0, 0, -1], front: [1, 0, 0], back: [-1, 0, 0], up: [0, 1, 0] };
function platePart(rect, w, h, pos, face, rx = 0, rz = 0) {
  const t = 0.022;
  let g;
  if (face === 'right' || face === 'left') g = roundBox(w + 0.035, h + 0.035, t, 0.01, 1);
  else if (face === 'up') g = roundBox(h + 0.035, t, w + 0.035, 0.01, 1);
  else g = roundBox(t, h + 0.035, w + 0.035, 0.01, 1);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  const n = new THREE.Vector3(...FACE_N[face]);
  if (rx) n.applyAxisAngle(new THREE.Vector3(1, 0, 0), rx);
  if (rz) n.applyAxisAngle(new THREE.Vector3(0, 0, 1), rz);
  g.translate(pos[0] - n.x * (t / 2 + 0.004), pos[1] - n.y * (t / 2 + 0.004), pos[2] - n.z * (t / 2 + 0.004));
  return [{ g, k: 'ink' }, decalPart(rect, w, h, pos, face, rx, rz)];
}

function steeringColumn(P, st, len = 0.36) {
  const d = [Math.cos(st.tilt), Math.sin(st.tilt)];
  P.add(tube([st.x + d[0] * 0.03, st.y + d[1] * 0.03, 0], [st.x + d[0] * len, st.y + d[1] * len, 0], 0.022, 6), 'dark');
}

function sideDecals(list, rect, w, h, x, y, z, rx = 0) {
  list.push([rect, w, h, [x, y, z], 'right', rx], [rect, w, h, [x, y, -z], 'left', -rx]);
}

const BUILDERS = {
  classic(P) {
    P.add(xf(roundBox(1.5, 0.22, 0.84, 0.09, 2), [-0.03, 0.23, 0]), 'paint');
    P.add(xf(roundBox(0.5, 0.15, 0.62, 0.06, 2), [0.66, 0.22, 0], [0, 0, -0.14]), 'paint');
    P.add(xf(roundBox(0.34, 0.05, 0.44, 0.025, 1), [0.6, 0.31, 0], [0, 0, -0.16]), 'trim');
    P.add(xf(capsuleAlong(0.1, 1.0, 'z'), [0.97, 0.2, 0]), 'trim');
    for (const s of [-1, 1]) {
      P.add(xf(roundBox(0.56, 0.22, 0.2, 0.08, 2), [0.04, 0.25, 0.56 * s]), 'paintDk');
      P.add(xf(roundBox(0.5, 0.05, 0.21, 0.02, 1), [0.04, 0.36, 0.56 * s]), 'trim');
    }
    P.add(xf(capsuleAlong(0.08, 1.0, 'z'), [-0.93, 0.22, 0]), 'dark');
    P.add(xf(roundBox(0.12, 0.36, 0.5, 0.05, 2), [-0.46, 0.44, 0], [0, 0, 0.22]), 'seat');
    P.add(xf(roundBox(0.24, 0.18, 0.22, 0.05, 2), [-0.64, 0.38, 0.22]), 'metal');
    P.add(xf(cyl(0.06, 0.07, 0.1, 6), [-0.64, 0.51, 0.22]), 'dark');
    exhaustPipe(P, [-0.6, 0.36, 0.3]);
    P.add(xf(roundBox(0.22, 0.04, 1.02, 0.02, 1), [-0.86, 0.66, 0], [0, 0, 0.12]), 'trim');
    for (const s of [-1, 1]) {
      P.add(tube([-0.8, 0.3, 0.32 * s], [-0.86, 0.65, 0.34 * s], 0.025, 5), 'dark');
      P.add(xf(roundBox(0.26, 0.16, 0.03, 0.02, 1), [-0.87, 0.6, 0.52 * s]), 'paint');
    }
    const steer = { x: 0.12, y: 0.5, tilt: -0.75, r: 0.15 };
    steeringColumn(P, steer);
    const decals = [];
    sideDecals(decals, 'logo', 0.15, 0.15, -0.87, 0.6, 0.54);
    decals.push(['num', 0.2, 0.2, [0.6, 0.34, 0], 'up', 0, -0.16]);
    decals.push(['ticker', 0.84, 0.18, [-0.857, 0.68, 0], 'up', 0, 0.12]);
    const plates = [];
    sideDecals(plates, 'ticker', 0.46, 0.115, 0.04, 0.26, 0.676);
    // back: the race number (the rear wing right above already shows the ticker to the
    // chase camera; two identical ticker plates stacked read as clutter)
    plates.push(['num', 0.2, 0.2, [-0.915, 0.43, 0], 'back']);
    return { seat: [-0.24, 0.27], steer, decals, plates };
  },

  rocket(P) {
    const cy = 0.37;
    // duplicated rings at colour borders keep the nose cone and the white bands crisp
    const body = latheX([
      [1.1, 0], [1.02, 0.1], [0.88, 0.2], [0.81, 0.24], [0.79, 0.245], [0.62, 0.28], [0.425, 0.305], [0.415, 0.306],
      [0.305, 0.31], [0.295, 0.31], [0.25, 0.32], [-0.4, 0.32], [-0.495, 0.315], [-0.505, 0.315], [-0.595, 0.31],
      [-0.605, 0.31], [-0.7, 0.29], [-0.8, 0.24], [-0.8, 0],
    ], 24);
    body.translate(0, cy, 0);
    P.add(body, (x) => (x > 0.8 ? 'trim' : Math.abs(x - 0.36) < 0.06 || Math.abs(x + 0.55) < 0.05 ? 'pure' : 'paint'));
    for (const s of [-1, 1]) {
      P.add(xf(cyl(0.14, 0.11, 0.2, 8, true), [-0.88, 0.32, 0.3 * s], [0, 0, Math.PI / 2]), 'chrome');
      P.add(xf(new THREE.CircleGeometry(0.11, 8), [-0.84, 0.32, 0.3 * s], [0, -Math.PI / 2, 0]), 'flame');
      P.add(tube([-0.7, 0.33, 0.12 * s], [-0.82, 0.32, 0.3 * s], 0.06, 6), 'paintDk');
      P.add(xf(roundBox(0.34, 0.3, 0.05, 0.02, 1), [-0.6, 0.64, 0.17 * s], [0.62 * s, 0, 0.45]), 'trim');
    }
    P.add(xf(sphere(0.2, 8, 5), [0.42, 0.62, 0], [0, 0, 0], [0.55, 0.55, 1.0]), 'glass');
    P.add(xf(capsuleAlong(0.07, 0.5, 'z'), [1.0, 0.18, 0]), 'dark');
    const steer = { x: 0.16, y: 0.64, tilt: -0.85, r: 0.14 };
    steeringColumn(P, steer, 0.26);
    const decals = [];
    sideDecals(decals, 'num', 0.16, 0.16, 0.62, 0.37, 0.29, 0);
    const plates = [];
    sideDecals(plates, 'ticker', 0.48, 0.12, -0.14, 0.38, 0.338, 0);
    plates.push(['ticker', 0.4, 0.1, [-0.83, 0.5, 0], 'back']);
    return { seat: [-0.12, 0.43], steer, decals, plates };
  },

  bathtub(P) {
    P.add(xf(roundBox(1.5, 0.42, 0.86, 0.17, 3), [0, 0.38, 0]), 'paint');
    P.add(xf(roundBox(1.58, 0.07, 0.93, 0.035, 2), [0, 0.6, 0]), 'porcelain');
    P.add(xf(roundBox(1.4, 0.03, 0.76, 0.015, 1), [0, 0.628, 0]), 'water');
    const bubbles = [[0.42, 0.25, 0.08], [0.5, -0.2, 0.06], [0.3, 0.3, 0.05], [-0.55, -0.25, 0.07], [-0.5, 0.28, 0.06], [0.15, -0.3, 0.05], [-0.25, 0.32, 0.05]];
    for (const [x, z, r] of bubbles) P.add(xf(sphere(r, 6, 4), [x, 0.65, z]), 'foam');
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        P.add(xf(sphere(0.075, 6, 4), [0.56 * sx, 0.17, 0.32 * sz], [0, 0, 0], [1.2, 0.8, 1]), 'gold');
        P.add(xf(cyl(0.03, 0.05, 0.1, 6), [0.56 * sx + 0.05 * sx, 0.11, 0.32 * sz]), 'gold');
      }
    }
    // rubber duck hood ornament
    P.add(xf(sphere(0.1, 8, 6), [0.62, 0.72, 0], [0, 0, 0], [1.25, 0.8, 0.95]), 'duck');
    P.add(xf(sphere(0.065, 8, 6), [0.69, 0.82, 0]), 'duck');
    P.add(xf(cyl(0.0, 0.035, 0.07, 6), [0.765, 0.81, 0], [0, 0, -Math.PI / 2], [1, 1, 1.6]), 'beak');
    for (const s of [-1, 1]) P.add(xf(sphere(0.014, 4, 3), [0.735, 0.84, 0.035 * s]), 'ink');
    // faucet + taps on the back rim
    P.add(tube([-0.7, 0.62, 0], [-0.72, 0.8, 0], 0.03, 6), 'chrome');
    P.add(tube([-0.72, 0.8, 0], [-0.58, 0.8, 0], 0.03, 6), 'chrome');
    P.add(xf(sphere(0.045, 6, 4), [-0.72, 0.68, -0.12]), 'red');
    P.add(xf(sphere(0.045, 6, 4), [-0.72, 0.68, 0.12]), 'blue');
    exhaustPipe(P, [-0.7, 0.3, 0.3], 0.04);
    const steer = { x: 0.24, y: 0.74, tilt: -0.6, r: 0.14 };
    steeringColumn(P, steer, 0.22);
    rearBumper(P, -0.84, 0.22, 0.34);
    const decals = [];
    sideDecals(decals, 'logo', 0.2, 0.2, 0.46, 0.38, 0.437);
    decals.push(['num', 0.16, 0.16, [0.757, 0.38, 0], 'front']);
    const plates = [];
    sideDecals(plates, 'ticker', 0.56, 0.14, -0.12, 0.39, 0.45);
    plates.push(['ticker', 0.5, 0.125, [-0.775, 0.42, 0], 'back']);
    return { seat: [-0.14, 0.4], steer, decals, plates };
  },

  banana(P) {
    const pts = [[-1.0, 0.66], [-0.78, 0.45], [-0.4, 0.31], [0, 0.28], [0.4, 0.31], [0.78, 0.45], [1.0, 0.66]];
    const rad = (t) => {
      const b = Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0, t))), 0.55) * 0.34 + 0.02;
      return [b * 0.62, b];
    };
    P.add(sweepXY(pts, rad, 10, 16), (x) => {
      const ax = Math.abs(x);
      if (ax > 0.9) return 'bananaTip';
      if (Math.abs(ax - 0.5) < 0.05) return 'paint';
      return 'banana';
    });
    for (const sx of [-1, 1]) {
      for (const s of [-1, 1]) {
        P.add(xf(roundBox(0.34, 0.03, 0.26, 0.015, 1), [0.44 * sx, 0.3, 0.38 * s], [1.0 * s, 0.3 * sx * s, 0]), 'bananaDk');
      }
    }
    P.add(xf(roundBox(0.42, 0.07, 0.4, 0.03, 1), [-0.08, 0.47, 0]), 'paint');
    P.add(xf(capsuleAlong(0.07, 0.5, 'z'), [0.92, 0.2, 0]), 'dark');
    exhaustPipe(P, [-0.6, 0.34, 0.15], 0.04);
    const steer = { x: 0.24, y: 0.64, tilt: -0.8, r: 0.14 };
    steeringColumn(P, steer, 0.3);
    // ticker flag on a little mast behind the seat (reads from the chase camera)
    P.add(tube([-0.4, 0.42, 0.24], [-0.47, 1.06, 0.24], 0.018, 6), 'chrome');
    P.add(xf(sphere(0.035, 8, 6), [-0.47, 1.08, 0.24]), 'gold');
    rearBumper(P, -0.88, 0.2, 0.3);
    const decals = [];
    sideDecals(decals, 'logo', 0.15, 0.15, 0.42, 0.3, 0.34);
    decals.push(['num', 0.14, 0.14, [0.55, 0.565, 0], 'up', 0, 0.35]);
    const plates = [];
    sideDecals(plates, 'ticker', 0.4, 0.1, -0.08, 0.29, 0.372);
    plates.push(['ticker', 0.46, 0.115, [-0.485, 0.94, 0.02], 'back']);
    return { seat: [-0.06, 0.43], steer, decals, plates };
  },

  barrel(P) {
    const cy = 0.36;
    const barrel = latheX([[0.72, 0], [0.72, 0.27], [0.5, 0.31], [0, 0.335], [-0.5, 0.31], [-0.72, 0.27], [-0.72, 0]], 28);
    barrel.translate(0, cy, 0);
    P.add(barrel, (x, y, z) => {
      if (Math.abs(x) > 0.715) return 'woodDk';
      const a = Math.atan2(z, y - cy) + Math.PI;
      return Math.floor(a / ((Math.PI * 2) / 14)) % 2 ? 'wood' : 'woodDk';
    });
    for (const x of [-0.66, 0.66]) P.add(xf(new THREE.TorusGeometry(0.285, 0.05, 6, 14), [x, cy, 0], [0, Math.PI / 2, 0]), 'paint');
    for (const x of [-0.38, 0.38]) P.add(xf(new THREE.TorusGeometry(0.33, 0.022, 4, 14), [x, cy, 0], [0, Math.PI / 2, 0]), 'metal');
    P.add(xf(sphere(0.26, 10, 6), [0.25, 0.64, 0], [0, 0, 0], [1.5, 0.38, 0.95]), 'gold');
    const coins = [[0.45, 0.72, 0.1, 0.4], [0.28, 0.76, -0.12, -0.5], [0.08, 0.7, 0.18, 0.9], [0.5, 0.7, -0.16, 1.2], [-0.42, 0.7, 0.14, -0.3], [-0.46, 0.68, -0.18, 0.7]];
    for (const [x, y, z, a] of coins) P.add(xf(cyl(0.07, 0.07, 0.025, 8), [x, y, z], [a, 0, a * 0.7]), (xx, yy) => (yy > y + 0.008 ? 'gold' : 'goldDk'));
    exhaustPipe(P, [-0.7, 0.34, 0.3], 0.04);
    const steer = { x: 0.2, y: 0.74, tilt: -0.7, r: 0.14 };
    steeringColumn(P, steer, 0.22);
    const decals = [];
    decals.push(['num', 0.2, 0.2, [0.725, 0.36, 0], 'front']);
    const plates = [];
    sideDecals(plates, 'ticker', 0.48, 0.12, 0.0, 0.37, 0.348);
    plates.push(['ticker', 0.42, 0.105, [-0.745, 0.37, 0], 'back']);
    return { seat: [-0.16, 0.46], steer, decals, plates };
  },

  cart(P) {
    const B = { x0: -0.55, x1: 0.58, z: 0.32, y: 0.22 };
    const T = { x0: -0.7, x1: 0.78, z: 0.42, y: 0.7 };
    const wr = 0.017;
    const corner = (lvl, ex, ez) => (lvl ? [ex ? T.x1 : T.x0, T.y, ez * T.z] : [ex ? B.x1 : B.x0, B.y, ez * B.z]);
    for (const lvl of [0, 1]) {
      for (const ez of [-1, 1]) P.add(tube(corner(lvl, 0, ez), corner(lvl, 1, ez), wr * (lvl ? 1.6 : 1.2), 5), lvl ? 'paint' : 'wire');
      for (const ex of [0, 1]) P.add(tube(corner(lvl, ex, -1), corner(lvl, ex, 1), wr * (lvl ? 1.6 : 1.2), 5), lvl ? 'paint' : 'wire');
    }
    for (const ex of [0, 1]) for (const ez of [-1, 1]) P.add(tube(corner(0, ex, ez), corner(1, ex, ez), wr, 5), 'wire');
    // side and front grid bars
    for (let i = 1; i < 6; i++) {
      const f = i / 6;
      for (const ez of [-1, 1]) P.add(tube([B.x0 + (B.x1 - B.x0) * f, B.y, ez * B.z], [T.x0 + (T.x1 - T.x0) * f, T.y, ez * T.z], wr * 0.8, 4), 'wire');
    }
    for (let i = 1; i < 4; i++) {
      const f = i / 4;
      P.add(tube([B.x1, B.y, -B.z + 2 * B.z * f], [T.x1, T.y, -T.z + 2 * T.z * f], wr * 0.8, 4), 'wire');
    }
    for (const ez of [-1, 1]) P.add(tube([B.x0, (B.y + T.y) / 2, ez * 0.37], [B.x1 + 0.1, (B.y + T.y) / 2, ez * 0.37], wr * 0.8, 4), 'wire');
    P.add(xf(roundBox(1.12, 0.03, 0.62, 0.012, 1), [0.02, 0.22, 0]), 'wire');
    const slope = Math.atan2(T.z - B.z, T.y - B.y);
    for (const s of [-1, 1]) P.add(xf(roundBox(0.52, 0.22, 0.03, 0.015, 1), [0.06, 0.48, (0.37 + 0.005) * s], [slope * s, 0, 0]), 'paint');
    P.add(xf(roundBox(0.03, 0.16, 0.4, 0.015, 1), [0.71, 0.46, 0], [0, 0, -0.29]), 'paint');
    // handle + kid-seat flap + bumper
    P.add(xf(capsuleAlong(0.045, 0.78, 'z'), [-0.8, 0.84, 0]), 'trim');
    for (const s of [-1, 1]) P.add(tube([T.x0, T.y, s * 0.4], [-0.8, 0.84, s * 0.38], 0.02, 5), 'wire');
    P.add(xf(roundBox(0.04, 0.3, 0.6, 0.02, 1), [-0.6, 0.5, 0], [0, 0, 0.3]), 'trim');
    P.add(xf(capsuleAlong(0.06, 0.6, 'z'), [0.7, 0.2, 0]), 'trim');
    exhaustPipe(P, [-0.5, 0.3, 0.25], 0.04);
    const steer = { x: 0.2, y: 0.56, tilt: -0.9, r: 0.14 };
    steeringColumn(P, steer, 0.34);
    const decals = [];
    decals.push(['num', 0.15, 0.15, [0.73, 0.465, 0], 'front', 0, -0.29]);
    const plates = [];
    sideDecals(plates, 'ticker', 0.46, 0.115, 0.06, 0.48, 0.41, slope);
    plates.push(['ticker', 0.52, 0.13, [-0.65, 0.49, 0], 'back', 0, 0.3]);
    return { seat: [-0.28, 0.3], steer, decals, plates };
  },

  sofa(P) {
    P.add(xf(roundBox(1.3, 0.22, 0.86, 0.08, 3), [0, 0.25, 0]), 'paint');
    for (const s of [-1, 1]) P.add(xf(roundBox(0.62, 0.12, 0.33, 0.055, 2), [0.02, 0.42, 0.17 * s]), 'paintLt');
    P.add(xf(roundBox(0.26, 0.44, 0.86, 0.1, 3), [-0.53, 0.55, 0], [0, 0, 0.12]), 'paint');
    for (const s of [-1, 1]) {
      P.add(xf(roundBox(0.12, 0.28, 0.36, 0.05, 2), [-0.38, 0.6, 0.2 * s], [0, 0, 0.15]), 'paintLt');
      P.add(xf(roundBox(1.08, 0.26, 0.14, 0.06, 2), [0.02, 0.46, 0.39 * s]), 'paint');
      P.add(xf(sphere(0.07, 8, 5), [0.56, 0.5, 0.39 * s], [0, 0, 0], [0.6, 1.1, 1]), 'paintDk');
    }
    P.add(xf(capsuleAlong(0.1, 0.78, 'z'), [0.72, 0.24, 0]), 'paintDk');
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) P.add(xf(cyl(0.035, 0.025, 0.08, 6), [0.55 * sx, 0.12, 0.36 * sz]), 'wood');
    // reading lamp on the back-left corner
    P.add(tube([-0.6, 0.6, -0.34], [-0.62, 0.98, -0.34], 0.018, 5), 'chrome');
    P.add(xf(cyl(0.08, 0.14, 0.15, 8, true), [-0.62, 1.0, -0.34]), 'lamp');
    P.add(xf(sphere(0.05, 6, 4), [-0.62, 0.95, -0.34]), 'pure');
    exhaustPipe(P, [-0.6, 0.25, 0.3], 0.04);
    const steer = { x: 0.26, y: 0.66, tilt: -0.75, r: 0.14 };
    steeringColumn(P, steer, 0.3);
    rearBumper(P, -0.78, 0.22, 0.3);
    const decals = [];
    decals.push(['ticker', 0.6, 0.15, [-0.556, 0.775, 0], 'up', 0, 0.12]);
    const plates = [];
    sideDecals(plates, 'ticker', 0.5, 0.125, 0.0, 0.46, 0.468);
    plates.push(['ticker', 0.6, 0.15, [-0.675, 0.5, 0], 'back', 0, 0.12]);
    return { seat: [-0.12, 0.44], steer, decals, plates };
  },

  chair(P) {
    P.add(xf(roundBox(1.5, 0.1, 0.74, 0.045, 3), [0.03, 0.17, 0]), 'paintDk');
    for (const s of [-1, 1]) P.add(xf(roundBox(0.86, 0.14, 0.03, 0.015, 1), [0.04, 0.18, 0.375 * s]), 'paint');
    P.add(xf(capsuleAlong(0.09, 0.86, 'z'), [0.86, 0.2, 0]), 'trim');
    P.add(xf(capsuleAlong(0.07, 0.86, 'z'), [-0.8, 0.2, 0]), 'dark');
    // star base + casters, gas lift
    const cx = -0.12;
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.3;
      const e = [cx + Math.cos(a) * 0.3, 0.26, Math.sin(a) * 0.3];
      P.add(tube([cx, 0.29, 0], e, 0.028, 5), 'black');
      P.add(xf(sphere(0.04, 6, 4), [e[0], 0.25, e[2]]), 'black');
    }
    P.add(xf(cyl(0.045, 0.045, 0.16, 8), [cx, 0.36, 0]), 'chrome');
    P.add(xf(roundBox(0.56, 0.12, 0.56, 0.055, 2), [cx, 0.46, 0]), 'paint');
    P.add(xf(roundBox(0.12, 0.58, 0.54, 0.06, 3), [-0.45, 0.82, 0], [0, 0, 0.14]), 'paint');
    P.add(xf(roundBox(0.06, 0.4, 0.4, 0.03, 1), [-0.385, 0.82, 0], [0, 0, 0.14]), 'paintLt');
    for (const s of [-1, 1]) {
      P.add(tube([-0.3, 0.5, 0.3 * s], [-0.3, 0.66, 0.3 * s], 0.02, 5), 'chrome');
      P.add(xf(roundBox(0.32, 0.05, 0.08, 0.02, 1), [-0.2, 0.68, 0.3 * s]), 'black');
    }
    // desk-fan spoiler behind the backrest
    P.add(tube([-0.55, 0.6, 0], [-0.7, 0.92, 0], 0.02, 5), 'chrome');
    P.add(xf(new THREE.TorusGeometry(0.17, 0.016, 4, 14), [-0.72, 0.94, 0], [0, Math.PI / 2, 0]), 'wire');
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2;
      P.add(xf(roundBox(0.02, 0.13, 0.07, 0.01, 1), [-0.73, 0.94 + Math.sin(a) * 0.08, Math.cos(a) * 0.08], [a, 0, 0]), 'trim');
    }
    P.add(xf(sphere(0.04, 6, 4), [-0.74, 0.94, 0]), 'paint');
    exhaustPipe(P, [-0.6, 0.24, 0.3], 0.04);
    const steer = { x: 0.24, y: 0.62, tilt: -0.95, r: 0.14 };
    steeringColumn(P, steer, 0.5);
    const decals = [];
    sideDecals(decals, 'logo', 0.12, 0.12, 0.34, 0.18, 0.394);
    decals.push(['num', 0.16, 0.16, [-0.505, 0.7, 0], 'back', 0, 0.14], ['num', 0.16, 0.16, [0.68, 0.225, 0], 'up']);
    const plates = [];
    sideDecals(plates, 'ticker', 0.44, 0.11, -0.12, 0.185, 0.403);
    plates.push(['ticker', 0.48, 0.12, [-0.53, 0.92, 0], 'back', 0, 0.14]);
    return { seat: [-0.1, 0.5], steer, decals, plates };
  },
};

/** Layout (seat/steer/decals) of a body without building it. */
export function bodyLayout(bodyId) {
  const id = BUILDERS[bodyId] ? bodyId : DEFAULT_BODY;
  const P = { parts: [], add() {} };
  return BUILDERS[id](P);
}

/**
 * @param {string} bodyId
 * @param {{color?:string, coin?:string, number?:number, outline?:boolean, thickness?:number,
 *          extraParts?:(layout:object)=>{g:THREE.BufferGeometry,k:any}[], stickers?:boolean}} [o]
 */
export function makeKartBody(bodyId = DEFAULT_BODY, o = {}) {
  const { color = '#e8304a', coin = '', number = 0, outline = true, thickness = 0.03, extraParts = null, stickers = true } = o;
  const id = BUILDERS[bodyId] ? bodyId : DEFAULT_BODY;
  const parts = [];
  const P = { parts, add: (g, k) => parts.push({ g, k }) };
  sharedBase(P);
  const layout = BUILDERS[id](P);
  if (extraParts) for (const p of extraParts(layout) || []) parts.push(p);

  const atlas = stickers ? paintLiveryAtlas({ color, coin, number }) : null;
  if (atlas) {
    for (const d of layout.decals) parts.push(decalPart(...d));
    for (const d of layout.plates || []) parts.push(...platePart(...d));
  }
  const pal = liveryPalette({ color, coin });
  const geo = mergeParts(parts, pal);
  // fake AO: soft darkening low down and under overhangs (keeps colours saturated)
  bakeVertexAO(geo, { minY: 0.05, maxY: 0.9, strength: 0.32, downStrength: 0.3 });

  let mat;
  if (atlas) {
    mat = makeToonMaterial({ map: atlas, vertexColors: true, rim: 0.3, name: `kartBody_${id}` });
    mat.alphaTest = 0.5;
  } else mat = makeToonMaterial({ vertexColors: true, rim: 0.3 });

  const g = new THREE.Group();
  g.name = `kartBody_${id}`;
  const shell = new THREE.Mesh(geo, mat);
  shell.name = 'shell';
  g.add(shell);
  if (outline) addOutline(shell, { thickness });

  const mk = (name, x, y, z) => {
    const ob = new THREE.Object3D();
    ob.name = name;
    ob.position.set(x, y, z);
    g.add(ob);
    return ob;
  };
  const F = WHEEL_LAYOUT.front;
  const R = WHEEL_LAYOUT.rear;
  const wheelAnchors = [
    mk('anchor_FL', F.x, F.r, -F.z), mk('anchor_FR', F.x, F.r, F.z),
    mk('anchor_RL', R.x, R.r, -R.z), mk('anchor_RR', R.x, R.r, R.z),
  ];
  const seat = mk('seat', layout.seat[0], layout.seat[1], 0);
  const steeringWheel = mk('steeringWheel', layout.steer.x, layout.steer.y, 0);
  steeringWheel.rotation.z = layout.steer.tilt;
  const findDecal = (face) => [...(layout.plates || []), ...layout.decals].find((d) => d[4] === face);
  const anchorAt = (name, face, fallback) => {
    const d = findDecal(face);
    return mk(name, ...(d ? d[3] : fallback));
  };
  const liveryAnchors = {
    left: anchorAt('livery_left', 'left', [0, 0.3, -0.45]),
    right: anchorAt('livery_right', 'right', [0, 0.3, 0.45]),
    front: anchorAt('livery_front', 'front', [0.9, 0.3, 0]),
  };
  const exhaust = mk('exhaust', EXHAUST_POINT.x, EXHAUST_POINT.y, EXHAUST_POINT.z);

  g.userData = {
    bodyId: id, color, coin, number, layout, wheelAnchors, wheelRadius: { front: F.r, rear: R.r },
    seat, steeringWheel, liveryAnchors, exhaust, atlas, shell,
    dispose() {
      geo.dispose();
      if (!mat.userData.shared) mat.dispose();
      atlas?.dispose();
    },
  };
  return g;
}
