// REALISTIC mode materials (REALISM.md section 3.2 / 3.3). Render only: Math.* and time are fine
// here, nothing in this file touches the sim.
//
// toon.js is not touched: instead of a factory switch, `kit.convert(root)` swaps the toon
// materials of an already built scene graph for PBR-ish MeshStandardMaterials (cached per source
// material, restored by `kit.restore(root)`), hides the inverted-hull outlines and, for the
// well-known world meshes (asphalt, kerbs, verge, terrain, ...), adds procedural textures.
//
//   createRealKit({theme, quality, anisotropy, onProgress}) -> kit (sync; textures stream in)
//   createRealMaterials(opts) -> Promise<kit>         (spec API: resolves when textures are done)
//   heightToNormal(canvas, strength) -> THREE.CanvasTexture   (3x3 Sobel, tileable)
//   kit = { tex, ready:Promise, convert(root,{kind}), restore(root), setEnvMap(tex), setNormalMaps(on),
//           setGrade({sat,gain}), update(dt), stats(), dispose() }
import * as THREE from 'three';
import { makeCanvas } from './world/textures.js';
import { hash2, prng } from './world/noise.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// ---------------------------------------------------------------------------------------
// helpers

const nextFrame = () =>
  new Promise((res) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => res());
    else setTimeout(res, 0);
  });
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Run a generator, yielding to the browser every ~8 ms of work. */
async function runSliced(gen, budgetMs = 8) {
  let t0 = now();
  for (;;) {
    const r = gen.next();
    if (r.done) return r.value;
    if (now() - t0 > budgetMs) {
      await nextFrame();
      t0 = now();
    }
  }
}

/** Tileable value noise lookup (period px, py lattice cells). */
function tnoise(x, y, px, py, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const x0 = ((ix % px) + px) % px;
  const x1 = (x0 + 1) % px;
  const y0 = ((iy % py) + py) % py;
  const y1 = (y0 + 1) % py;
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

/** Tileable fbm in [0,1] over a w*h pixel tile; `cells` = lattice cells across the tile at octave 0. */
function tfbm(px, py, w, h, cells, oct, seed) {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let f = cells;
  for (let o = 0; o < oct; o++) {
    sum += tnoise((px / w) * f, (py / h) * f, f, f, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return sum / norm;
}

/** Height field (Float32Array w*h, 0..1) -> tileable tangent-space normal map canvas data. */
function normalFromHeights(hf, w, h, strength) {
  const cv = makeCanvas(w, h);
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(w, h);
  const d = img.data;
  const at = (x, y) => hf[((y + h) % h) * w + ((x + w) % w)];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
      const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
      let nx = -gx * strength;
      let ny = -gy * strength;
      const il = 1 / Math.hypot(nx, ny, 1);
      nx *= il;
      ny *= il;
      const o = (y * w + x) * 4;
      d[o] = (nx * 0.5 + 0.5) * 255;
      d[o + 1] = (ny * 0.5 + 0.5) * 255;
      d[o + 2] = (il * 0.5 + 0.5) * 255;
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

function texFrom(canvas, { srgb = true, aniso = 4, repeat = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Public helper: normal map texture from the luminance of a canvas (3x3 Sobel). */
export function heightToNormal(canvas, strength = 2) {
  const w = canvas.width;
  const h = canvas.height;
  const src = canvas.getContext('2d').getImageData(0, 0, w, h).data;
  const hf = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) hf[i] = (src[i * 4] * 0.3 + src[i * 4 + 1] * 0.59 + src[i * 4 + 2] * 0.11) / 255;
  return texFrom(normalFromHeights(hf, w, h, strength), { srgb: false });
}

// ---------------------------------------------------------------------------------------
// texture generators (generators yield between row bands; they return {albedo, normal?, rough?})

const TIER = {
  low: { asphalt: 512, asphaltN: 0, grass: 256, kerb: 256, rubber: 128, env: 64, aniso: 4 },
  medium: { asphalt: 1024, asphaltN: 512, grass: 512, kerb: 256, rubber: 128, env: 128, aniso: 8 },
  high: { asphalt: 1024, asphaltN: 512, grass: 512, kerb: 256, rubber: 128, env: 128, aniso: 8 },
};
export const realTier = (q) => TIER[q] || TIER.medium;

/**
 * Asphalt, u across the road (0..1), v along (tile = 12 m). Aggregate speckle, a darker rubbered
 * racing line left of centre, tyre marks, cracks, patches, worn edge lines and baked contact
 * darkening along both edges (stands in for road-edge AO).
 */
function* genAsphalt(S, { lines = true, seed = 7, tint = [1, 1, 1] } = {}) {
  const cv = makeCanvas(S, S);
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const hf = new Float32Array(S * S);
  const rf = new Float32Array(S * S);
  const rnd = prng(seed);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const fine = hash2(x, y, seed);
      const agg = tfbm(x, y, S, S, S / 6, 2, seed + 3); // 6 px aggregate
      const mid = tfbm(x, y, S, S, 14, 3, seed + 9);
      const big = tfbm(x, y, S, S, 3, 2, seed + 21);
      let g = 0.27 + (fine - 0.5) * 0.075 + (agg - 0.5) * 0.11 + (mid - 0.5) * 0.07 + (big - 0.5) * 0.05;
      // rubbered racing line (two wheel tracks around u 0.42) + lighter outside edges
      const line = Math.exp(-(((u - 0.4) / 0.11) ** 2)) * 0.8 + Math.exp(-(((u - 0.62) / 0.05) ** 2)) * 0.35;
      g *= 1 - 0.2 * line;
      // edge contact shadow / dirt
      const e = Math.min(u, 1 - u);
      g *= 0.7 + 0.3 * Math.min(1, e / 0.07);
      const o = (y * S + x) * 4;
      d[o] = Math.min(255, g * 255 * tint[0] * 1.02);
      d[o + 1] = Math.min(255, g * 255 * tint[1]);
      d[o + 2] = Math.min(255, g * 255 * tint[2] * 1.04);
      d[o + 3] = 255;
      hf[y * S + x] = fine * 0.55 + agg * 0.45;
      rf[y * S + x] = 0.9 - 0.3 * line + (fine - 0.5) * 0.1;
    }
    if ((y & 15) === 15) yield;
  }
  ctx.putImageData(img, 0, 0);
  // cracks (wrapped polylines), patches and tyre streaks painted on top
  const wrapDraw = (fn) => {
    for (const oy of [-S, 0, S]) {
      ctx.save();
      ctx.translate(0, oy);
      fn();
      ctx.restore();
    }
  };
  ctx.lineCap = 'round';
  for (let k = 0; k < 10; k++) {
    const x0 = rnd() * S;
    const y0 = rnd() * S;
    wrapDraw(() => {
      ctx.strokeStyle = `rgba(8,8,10,${0.16 + rnd() * 0.16})`;
      ctx.lineWidth = 0.8 + (S / 512) * rnd() * 1.2;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      let px = x0;
      let py = y0;
      for (let j = 0; j < 7; j++) {
        px += (rnd() - 0.5) * S * 0.05;
        py += rnd() * S * 0.06;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    });
  }
  for (let k = 0; k < 3; k++) {
    const x0 = (0.1 + rnd() * 0.8) * S;
    const y0 = rnd() * S;
    wrapDraw(() => {
      ctx.fillStyle = `rgba(14,14,16,${0.18 + rnd() * 0.1})`;
      ctx.fillRect(x0, y0, S * (0.05 + rnd() * 0.12), S * (0.04 + rnd() * 0.08));
    });
  }
  for (let k = 0; k < 8; k++) {
    const ux = (0.3 + rnd() * 0.4) * S;
    wrapDraw(() => {
      ctx.fillStyle = `rgba(6,6,8,${0.06 + rnd() * 0.08})`;
      ctx.fillRect(ux, rnd() * S, 1 + rnd() * 3, S * (0.15 + rnd() * 0.3));
    });
  }
  yield;
  if (lines) {
    // worn painted edge lines + dashed centre line
    ctx.fillStyle = 'rgba(214,212,200,0.82)';
    const lw = Math.max(2, Math.round(S * 0.012));
    ctx.fillRect(Math.round(S * 0.035), 0, lw, S);
    ctx.fillRect(Math.round(S * 0.965) - lw, 0, lw, S);
    ctx.fillStyle = 'rgba(214,212,200,0.7)';
    for (let k = 0; k < 3; k++) ctx.fillRect(Math.round(S * 0.5) - lw / 2, k * (S / 3) + S * 0.03, lw, S * 0.14);
    // wear: knock the lines back with noise
    const im = ctx.getImageData(0, 0, S, S);
    const dd = im.data;
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        if (x > S * 0.04 && x < S * 0.45 && x < S * 0.96) continue;
        if (x > S * 0.55 && x < S * 0.96) continue;
        const n = hash2(x >> 1, y >> 1, seed + 77);
        if (n > 0.8) {
          const o = (y * S + x) * 4;
          const f = 0.45 + (n - 0.8) * 1.5;
          dd[o] *= f;
          dd[o + 1] *= f;
          dd[o + 2] *= f;
        }
      }
      if ((y & 31) === 31) yield;
    }
    ctx.putImageData(im, 0, 0);
  }
  yield;
  return { canvas: cv, heights: hf, rough: rf };
}

/** Fine grass / ground detail, neutral around 0.85 so vertex colours decide the hue. */
function* genGround(S, { seed = 11, hue = [0.92, 1.0, 0.82], blades = true, base = 0.8 } = {}) {
  const cv = makeCanvas(S, S);
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const hf = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const fine = hash2(x, y, seed);
      const a = tfbm(x, y, S, S, S / 5, 2, seed + 1);
      const b = tfbm(x, y, S, S, 6, 3, seed + 5);
      let g = base + (fine - 0.5) * 0.16 + (a - 0.5) * 0.26 + (b - 0.5) * 0.2;
      g = Math.max(0.25, Math.min(1.1, g));
      const o = (y * S + x) * 4;
      d[o] = Math.min(255, g * 255 * hue[0]);
      d[o + 1] = Math.min(255, g * 255 * hue[1]);
      d[o + 2] = Math.min(255, g * 255 * hue[2]);
      d[o + 3] = 255;
      hf[y * S + x] = a * 0.7 + fine * 0.3;
    }
    if ((y & 15) === 15) yield;
  }
  ctx.putImageData(img, 0, 0);
  if (blades) {
    const rnd = prng(seed + 99);
    const n = Math.round((S * S) / 90);
    for (let i = 0; i < n; i++) {
      const x = rnd() * S;
      const y = rnd() * S;
      const g = 0.55 + rnd() * 0.5;
      ctx.strokeStyle = `rgba(${g * 190 * hue[0]},${g * 235 * hue[1]},${g * 150 * hue[2]},0.5)`;
      ctx.lineWidth = 0.7;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rnd() - 0.5) * 3, y - 2 - rnd() * 5);
      ctx.stroke();
      if (i % 4000 === 3999) yield;
    }
  }
  yield;
  return { canvas: cv, heights: hf };
}

/** Painted kerb: u across (0..1), v along: 3 m red + white pair. Chips, scuffs, concrete grain. */
function* genKerb(S, { a = [0.74, 0.1, 0.08], b = [0.86, 0.86, 0.82], seed = 5 } = {}) {
  const cv = makeCanvas(S, S);
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const hf = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    const stripe = y < S / 2 ? a : b;
    for (let x = 0; x < S; x++) {
      const fine = hash2(x, y, seed);
      const n = tfbm(x, y, S, S, 10, 3, seed + 3);
      const edge = Math.min(1, Math.abs(y - S / 2) / 2, Math.min(y, S - y) / 2); // paint edge
      const g = 0.82 + (fine - 0.5) * 0.18 + (n - 0.5) * 0.35;
      const chip = hash2(x >> 2, y >> 2, seed + 40) > 0.965 ? 0.55 : 1;
      const o = (y * S + x) * 4;
      d[o] = Math.min(255, stripe[0] * g * chip * 255 * (0.85 + 0.15 * edge));
      d[o + 1] = Math.min(255, stripe[1] * g * chip * 255 * (0.85 + 0.15 * edge));
      d[o + 2] = Math.min(255, stripe[2] * g * chip * 255 * (0.85 + 0.15 * edge));
      d[o + 3] = 255;
      hf[y * S + x] = fine * 0.4 + n * 0.6;
    }
    if ((y & 15) === 15) yield;
  }
  ctx.putImageData(img, 0, 0);
  const rnd = prng(seed + 2);
  for (let k = 0; k < 14; k++) {
    ctx.fillStyle = `rgba(10,10,10,${0.08 + rnd() * 0.12})`;
    ctx.fillRect(rnd() * S, rnd() * S, S * (0.1 + rnd() * 0.4), 1 + rnd() * 3);
  }
  yield;
  return { canvas: cv, heights: hf };
}

/** Regolith: grey fine dust with pebbles (moon ground detail, neutral around 0.8). */
function* genRegolith(S, seed = 31) {
  return yield* genGround(S, { seed, hue: [1, 0.99, 1.02], blades: false, base: 0.78 });
}

/** Tyre tread (height) for tyre stacks / rubber: straight ribs + sipes. */
function* genRubber(S) {
  const hf = new Float32Array(S * S);
  const cv = makeCanvas(S, S);
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const rib = Math.sin((x / S) * Math.PI * 2 * 6) > -0.2 ? 1 : 0;
      const sipe = (y % (S / 8) < 2 ? 0.6 : 1) * (rib ? 1 : 0.4);
      hf[y * S + x] = sipe;
      const g = (0.07 + hash2(x, y, 3) * 0.03) * (0.6 + 0.4 * sipe);
      const o = (y * S + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = g * 255;
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  yield;
  return { canvas: cv, heights: hf };
}

/** Soft water normal (tileable). */
function* genWater(S) {
  const hf = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      hf[y * S + x] = tfbm(x, y, S, S, 6, 4, 61) * 0.8 + tfbm(x, y, S, S, 16, 2, 62) * 0.2;
    }
    if ((y & 15) === 15) yield;
  }
  return { heights: hf };
}

/** Macro colour variation (25 m tile), greyscale ~ 0.85..1.15 stored 0..1. */
function* genMacro(S = 256) {
  const cv = makeCanvas(S, S);
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const n = tfbm(x, y, S, S, 4, 4, 17);
      const g = Math.max(0, Math.min(1, 0.5 + (n - 0.5) * 1.6));
      const o = (y * S + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = g * 255;
      d[o + 3] = 255;
    }
    if ((y & 31) === 31) yield;
  }
  ctx.putImageData(img, 0, 0);
  return { canvas: cv };
}

/** Lens dirt: faint smudges and dots, used by the post composite (multiplies bloom). */
export function makeLensDirt(S = 256) {
  const cv = makeCanvas(S, S);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, S, S);
  const rnd = prng(404);
  for (let i = 0; i < 70; i++) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 3 + rnd() * rnd() * S * 0.12;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const a = 0.1 + rnd() * 0.35;
    g.addColorStop(0, `rgba(255,255,255,${a})`);
    g.addColorStop(0.7, `rgba(255,255,255,${a * 0.35})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.minFilter = THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}


// ---------------------------------------------------------------------------------------
// Grandstand people (replace the cartoon critters in realistic mode). Same attribute contract as
// the critter geometry (position, normal, color, aTint = clothing tint, aWave = cheering arms), so
// the animated crowd material keeps working. Faces +x, about 1.7 m tall.
const CLOTHES = ['#2f3f5c', '#6e2b2b', '#cfc9bc', '#2e5a3c', '#b99a5c', '#3a3a3e', '#7a3558', '#2c6384', '#8a8f98', '#a15d2b'];
let humanGeoCache = null;
function humanGeometry(far = false) {
  if (humanGeoCache?.[far ? 1 : 0]) return humanGeoCache[far ? 1 : 0];
  const parts = [];
  const add = (geo, x, y, z, rgb, tint, wave, rx = 0, rz = 0) => {
    geo.rotateX(rx);
    geo.rotateZ(rz);
    geo.translate(x, y, z);
    const n = geo.attributes.position.count;
    const col = new Float32Array(n * 3);
    const tn = new Float32Array(n).fill(tint);
    const wv = new Float32Array(n).fill(wave);
    const c = new THREE.Color(rgb);
    for (let i = 0; i < n; i++) {
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('aTint', new THREE.BufferAttribute(tn, 1));
    geo.setAttribute('aWave', new THREE.BufferAttribute(wv, 1));
    if (geo.index) geo = geo.toNonIndexed();
    geo.deleteAttribute('uv');
    parts.push(geo);
  };
  const seg = far ? 5 : 8;
  add(new THREE.CylinderGeometry(0.11, 0.12, 0.8, seg), 0, 0.4, 0.0, '#26282e', 0, 0); // legs
  add(new THREE.CylinderGeometry(0.19, 0.17, 0.62, seg), 0, 1.1, 0, '#ffffff', 1, 0); // torso (tinted)
  add(new THREE.SphereGeometry(0.115, far ? 5 : 8, far ? 4 : 6), 0.01, 1.58, 0, '#c99a7c', 0, 0); // head
  if (!far) {
    for (const sd of [-1, 1]) add(new THREE.CylinderGeometry(0.05, 0.045, 0.55, 6), 0.0, 1.36, sd * 0.25, '#ffffff', 1, 1, sd * 0.5, 0); // arms
  }
  const g = mergeGeometries(parts, false);
  g.computeBoundingSphere();
  humanGeoCache = humanGeoCache || [];
  humanGeoCache[far ? 1 : 0] = g;
  return g;
}

// ---------------------------------------------------------------------------------------
// per-theme look

export const THEME_LOOK = {
  lake: { sat: 0.62, gain: 0.86, roadRough: 0.88, terrainRough: 0.95, envRoad: 0.35 },
  moon: { sat: 0.5, gain: 1.0, roadRough: 0.9, terrainRough: 0.97, envRoad: 0.3 },
  city: { sat: 0.85, gain: 1.0, roadRough: 0.55, terrainRough: 0.8, envRoad: 0.7 },
};

const SKIP_NAMES = new Set(['sky', 'clouds', 'earth', 'moonSky', 'city-sky', 'water']);

const isOutline = (o) => !!o.userData?.isOutline;

// ---------------------------------------------------------------------------------------
// kit

export function createRealKit({ theme = 'lake', quality = 'medium', anisotropy = 4, onProgress } = {}) {
  const look = THEME_LOOK[theme] || THEME_LOOK.lake;
  let tier = realTier(quality);
  const aniso = Math.min(anisotropy, tier.aniso);
  const tex = {};
  const owned = []; // textures / materials we must dispose
  const grade = { uSat: { value: look.sat }, uGain: { value: look.gain } };
  const macroU = { value: null };
  const windU = { value: 0 };
  let normalMapsOn = quality !== 'low';
  let envMap = null;
  // low tier: scenery (terrain, verge, foliage, props) goes without the PMREM lookups (the single
  // biggest per-pixel cost of a PBR fragment, ~45 percent of the frame on software GL); the
  // hemisphere light carries the ambient there. Road, paint, water, rails keep their reflections.
  let sceneryEnv = quality !== 'low';
  const SCENERY = new Set(['terrain', 'verge', 'foliage', 'other', 'rubber']);
  const envFor = (real) => (envMap && (sceneryEnv || !SCENERY.has(real.userData.realRole)) ? envMap : null);

  const matMap = new Map(); // source toon material -> real material
  const touched = new Map(); // mesh -> original material (or array)
  const rimRestore = []; // [uniform, value]
  const crowds = []; // [{mesh, geometry, lodFar, colors}] swapped for people
  const hiddenMats = new Set(); // outline hull materials switched off (world only)
  const roleMats = { asphalt: [], kerb: [], verge: [], terrain: [], rubber: [], paint: [], other: [], water: [] };
  let waterMat = null;
  let disposed = false;

  const gradeChunk = /* glsl */ `
    #include <color_fragment>
    {
      float rl = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
      diffuseColor.rgb = mix(vec3(rl), diffuseColor.rgb, uSat) * uGain;
    }
  `;

  function prepare(real, src, role) {
    const prevCompile = src.onBeforeCompile && src.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile ? src.onBeforeCompile : null;
    const srcKey = typeof src.customProgramCacheKey === 'function' ? src.customProgramCacheKey() : '';
    const macro = role === 'asphalt' || role === 'terrain' || role === 'verge';
    real.onBeforeCompile = (shader, r) => {
      if (prevCompile) prevCompile.call(real, shader, r);
      shader.uniforms.uSat = grade.uSat;
      shader.uniforms.uGain = grade.uGain;
      shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'uniform float uSat;\nuniform float uGain;\nvoid main() {');
      let frag = gradeChunk;
      if (role === 'armco') frag += '\n diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, 0.18) * vec3(1.25, 1.27, 1.3);\n';
      if (theme === 'lake' && (role === 'terrain' || role === 'verge')) frag += '\n diffuseColor.rgb *= vec3(0.74, 0.84, 0.56);\n';
      if (macro) {
        // macro colour variation (25 m world tile): breaks up repetition of the detail maps
        shader.uniforms.uMacro = macroU;
        shader.vertexShader = shader.vertexShader
          .replace('void main() {', 'varying vec3 vRealWP;\nvoid main() {')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\n vRealWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'uniform sampler2D uMacro;\nvarying vec3 vRealWP;\nvoid main() {');
        frag += `\n diffuseColor.rgb *= 0.78 + 0.44 * texture2D(uMacro, vRealWP.xz / 25.0).r;\n`;
      }
      if (role === 'foliage' && shader.vertexShader.includes('aFoliage')) {
        // realistic canopy: recolour the cartoon palette (lime, teal, autumn orange, blossom pink)
        // into forest greens by luminance, keeping a trace of the instance hue; trunks stay bark
        shader.vertexShader = shader.vertexShader
          .replace('void main() {', 'varying float vRealFol;\nvoid main() {')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\n vRealFol = aFoliage;');
        shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'varying float vRealFol;\nvoid main() {');
        frag += `
          {
            float fl = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
            vec3 forest = mix(vec3(0.010, 0.045, 0.012), vec3(0.075, 0.17, 0.035), smoothstep(0.02, 0.45, fl));
            vec3 bark = vec3(fl) * vec3(0.95, 0.78, 0.6) * 0.9;
            diffuseColor.rgb = mix(bark, mix(forest * 1.6, diffuseColor.rgb * vec3(0.8, 0.9, 0.7), 0.22), step(0.5, vRealFol));
          }
        `;
      }
      shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>', frag);
    };
    real.customProgramCacheKey = () => `real_${role}_${theme}_${srcKey}_${macro ? 'm' : ''}`;
  }

  function roleOf(src, mesh, kind) {
    const nm = (mesh.name || '') + '|' + (src.name || '');
    let role = 'other';
    if (kind === 'kart') role = 'paint';
    else if (/asphalt/.test(nm)) role = 'asphalt';
    else if (/kerbs/.test(nm)) role = 'kerb';
    else if (/verge/.test(nm)) role = 'verge';
    else if (/terrain|ground/.test(nm) && !/decal/.test(nm)) role = 'terrain';
    else if (/tyre-stacks/.test(nm)) role = 'rubber';
    else if (/(^|\|)trees$/.test(nm)) role = 'foliage';
    else if (/rail-fence/.test(nm)) role = 'armco';
    return role;
  }

  function makeReal(src, mesh, kind, role) {
    const nm = (mesh.name || '') + '|' + (src.name || '');
    const real = new THREE.MeshStandardMaterial({
      color: src.color ? src.color.clone() : 0xffffff,
      map: src.map || null,
      vertexColors: !!src.vertexColors,
      transparent: src.transparent,
      opacity: src.opacity,
      side: src.side,
      fog: src.fog !== false,
      alphaTest: src.alphaTest || 0,
      depthWrite: src.depthWrite,
      emissive: src.emissive ? src.emissive.clone() : new THREE.Color(0),
      emissiveIntensity: src.emissiveIntensity ?? 1,
      emissiveMap: src.emissiveMap || null,
      roughness: 0.88,
      metalness: 0,
      polygonOffset: src.polygonOffset,
      polygonOffsetFactor: src.polygonOffsetFactor,
      polygonOffsetUnits: src.polygonOffsetUnits,
    });
    real.name = src.name;
    real.userData.realRole = role;
    real.userData.srcMat = src;
    if (role === 'paint') {
      real.roughness = 0.42;
      real.metalness = 0.18;
      real.envMapIntensity = 1;
    } else if (role === 'asphalt') {
      real.roughness = look.roadRough;
      real.envMapIntensity = look.envRoad;
    } else if (role === 'armco') {
      real.roughness = 0.55;
      real.metalness = 0.35;
      real.envMapIntensity = 0.7;
    } else if (role === 'foliage') {
      real.roughness = 0.85;
      real.envMapIntensity = 0.5;
    } else if (role === 'terrain' || role === 'verge') {
      real.roughness = look.terrainRough;
      real.envMapIntensity = 0.25;
    } else if (role === 'kerb') {
      real.roughness = 0.78;
      real.envMapIntensity = 0.3;
    } else if (role === 'rubber') {
      real.roughness = 0.92;
      real.envMapIntensity = 0.3;
    } else {
      real.roughness = 0.82;
      real.envMapIntensity = 0.45;
      if (/glass|dome/.test(nm)) {
        real.roughness = 0.08;
        real.metalness = 0.0;
        real.envMapIntensity = 1.2;
      }
    }
    real.envMap = envFor(real);
    prepare(real, src, role);
    (roleMats[role] || roleMats.other).push(real);
    applyTextures(real);
    owned.push(real);
    // toon rim light off while realistic (restored in restore())
    const ru = src.userData?.rimUniforms;
    if (ru?.uRimStrength) {
      rimRestore.push([ru.uRimStrength, ru.uRimStrength.value]);
      ru.uRimStrength.value = 0;
    }
    return real;
  }

  /** (Re)attach generated textures to a real material by role. */
  function applyTextures(real) {
    const role = real.userData.realRole;
    const own = theme === 'lake';
    const set = (key, t) => {
      if (real[key] !== t) {
        real[key] = t;
        real.needsUpdate = true;
      }
    };
    if (role === 'asphalt') {
      if (own && tex.asphalt) set('map', tex.asphalt);
      if (tex.asphaltN && normalMapsOn) {
        set('normalMap', tex.asphaltN);
        real.normalScale.set(0.45, 0.45);
      } else if (real.normalMap) set('normalMap', null);
      if (own && tex.asphaltR) set('roughnessMap', tex.asphaltR);
    } else if (role === 'kerb') {
      if (own && tex.kerb) set('map', tex.kerb);
      if (tex.kerbN && normalMapsOn) set('normalMap', tex.kerbN);
      else if (real.normalMap) set('normalMap', null);
    } else if (role === 'verge' || role === 'terrain') {
      const g = theme === 'moon' ? tex.regolith : tex.grass;
      const gn = theme === 'moon' ? tex.regolithN : tex.grassN;
      if (g && (theme !== 'city')) set('map', g);
      if (gn && normalMapsOn) set('normalMap', gn);
      else if (real.normalMap) set('normalMap', null);
    } else if (role === 'rubber') {
      if (tex.rubberN && normalMapsOn) set('normalMap', tex.rubberN);
    }
  }

  function applyAll() {
    for (const list of Object.values(roleMats)) for (const m of list) applyTextures(m);
  }

  // ---- generation (async, sliced) -------------------------------------------------------
  const steps = [];
  const addStep = (name, weight, fn) => steps.push({ name, weight, fn });
  addStep('macro', 1, async () => {
    const r = await runSliced(genMacro(256));
    tex.macro = texFrom(r.canvas, { srgb: false, aniso: 2 });
    macroU.value = tex.macro;
    owned.push(tex.macro);
  });
  if (theme === 'lake') {
    addStep('asphalt', 5, async () => {
      const r = await runSliced(genAsphalt(tier.asphalt, { lines: true, seed: 7 }));
      tex.asphalt = texFrom(r.canvas, { aniso });
      if (tier.asphaltN) {
        const N = tier.asphaltN;
        tex.asphaltN = texFrom(normalFromHeights(downHeights(r.heights, tier.asphalt, N), N, N, 1.3), { srgb: false, aniso });
      }
      tex.asphaltR = roughTexture(r.rough, tier.asphalt);
      owned.push(tex.asphalt, tex.asphaltN, tex.asphaltR);
      applyAll();
    });
    addStep('kerb', 1, async () => {
      const r = await runSliced(genKerb(tier.kerb));
      tex.kerb = texFrom(r.canvas, { aniso });
      tex.kerbN = texFrom(normalFromHeights(r.heights, tier.kerb, tier.kerb, 1.5), { srgb: false, aniso });
      owned.push(tex.kerb, tex.kerbN);
      applyAll();
    });
  } else {
    // moon / city keep their themed albedo; the asphalt still gets real micro relief
    addStep('asphalt', 3, async () => {
      const r = await runSliced(genAsphalt(Math.min(512, tier.asphalt), { lines: false, seed: 7 }));
      if (tier.asphaltN) {
        const S = Math.min(512, tier.asphalt);
        tex.asphaltN = texFrom(normalFromHeights(r.heights, S, S, 2.0), { srgb: false, aniso });
        owned.push(tex.asphaltN);
      }
      applyAll();
    });
  }
  addStep('ground', 2, async () => {
    if (theme === 'moon') {
      const r = await runSliced(genRegolith(tier.grass));
      tex.regolith = texFrom(r.canvas, { aniso });
      tex.regolithN = texFrom(normalFromHeights(r.heights, tier.grass, tier.grass, 2.4), { srgb: false, aniso });
      owned.push(tex.regolith, tex.regolithN);
    } else if (theme === 'lake') {
      const r = await runSliced(genGround(tier.grass, { seed: 11 }));
      tex.grass = texFrom(r.canvas, { aniso });
      tex.grassN = texFrom(normalFromHeights(r.heights, tier.grass, tier.grass, 1.8), { srgb: false, aniso });
      owned.push(tex.grass, tex.grassN);
    }
    applyAll();
  });
  addStep('rubber', 1, async () => {
    const r = await runSliced(genRubber(tier.rubber));
    tex.rubberN = texFrom(normalFromHeights(r.heights, tier.rubber, tier.rubber, 2.5), { srgb: false, aniso: 2 });
    owned.push(tex.rubberN);
    applyAll();
  });
  if (theme === 'lake') {
    addStep('water', 1, async () => {
      const r = await runSliced(genWater(256));
      tex.waterN = texFrom(normalFromHeights(r.heights, 256, 256, 3.0), { srgb: false, aniso: 4 });
      owned.push(tex.waterN);
      if (waterMat) {
        waterMat.normalMap = tex.waterN;
        waterMat.needsUpdate = true;
      }
    });
  }

  function downHeights(hf, S, N) {
    if (S === N) return hf;
    const k = S / N;
    const out = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        let a = 0;
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) a += hf[(y * k + j) * S + x * k + i];
        out[y * N + x] = a / (k * k);
      }
    }
    return out;
  }
  function roughTexture(rf, S) {
    // roughness lives in the green channel; 256 px is enough for the broad racing-line variation
    const R = 256;
    const cv = makeCanvas(R, R);
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(R, R);
    const st = S / R;
    for (let y = 0; y < R; y++) {
      for (let x = 0; x < R; x++) {
        const v = Math.max(0, Math.min(1, rf[Math.floor(y * st) * S + Math.floor(x * st)]));
        const o = (y * R + x) * 4;
        img.data[o] = 255;
        img.data[o + 1] = v * 255;
        img.data[o + 2] = 255;
        img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return texFrom(cv, { srgb: false, aniso: 2 });
  }

  const ready = (async () => {
    const total = steps.reduce((a, s) => a + s.weight, 0);
    let done = 0;
    for (const s of steps) {
      if (disposed) return;
      try {
        await s.fn();
      } catch (err) {
        console.warn('[render] realistic texture step failed:', s.name, err);
      }
      done += s.weight;
      onProgress?.(done / total);
    }
    onProgress?.(1);
  })();

  // ---- scene graph conversion -------------------------------------------------------------
  function convertMat(src, mesh, kind) {
    if (!src || !src.isMeshToonMaterial) return src;
    // one real material per (source material, role): a source shared by two meshes of different
    // roles (tyre stacks and rails share one toon material) gets two PBR variants
    const role = roleOf(src, mesh, kind);
    const key = src.uuid + '|' + role;
    let real = matMap.get(key);
    if (!real) {
      real = makeReal(src, mesh, kind, role);
      matMap.set(key, real);
    }
    return real;
  }

  function convert(root, { kind = 'world' } = {}) {
    if (!root) return;
    const hulls = [];
    root.traverse((o) => {
      if (isOutline(o)) {
        hulls.push(o);
        return;
      }
      if (!o.isMesh && !o.isInstancedMesh && !o.isPoints) return;
      if (SKIP_NAMES.has(o.name) || touched.has(o)) return;
      const m = o.material;
      if (Array.isArray(m)) {
        if (!m.some((x) => x?.isMeshToonMaterial)) return;
        touched.set(o, m);
        o.material = m.map((x) => convertMat(x, o, kind));
      } else if (m?.isMeshToonMaterial) {
        touched.set(o, m);
        o.material = convertMat(m, o, kind);
      }
    });
    if (kind === 'world') {
      root.traverse((o) => {
        if (o.isInstancedMesh && o.name === 'crowd' && o.geometry.getAttribute('aTint') && !crowds.some((c) => c.mesh === o)) {
          const rec = { mesh: o, geometry: o.geometry, lodFar: o.userData.lodFar, colors: o.instanceColor ? o.instanceColor.array.slice() : null };
          crowds.push(rec);
          o.geometry = humanGeometry(false);
          if (rec.lodFar) o.userData.lodFar = { ...rec.lodFar, geometry: humanGeometry(true), distance: rec.lodFar.distance };
          if (o.instanceColor) {
            const c = new THREE.Color();
            const arr = o.instanceColor.array;
            for (let i = 0; i < o.count || i * 3 < arr.length; i++) {
              if (i * 3 + 2 >= arr.length) break;
              c.set(CLOTHES[(hash2(i, 5, 9) * CLOTHES.length) | 0]);
              arr[i * 3] = c.r;
              arr[i * 3 + 1] = c.g;
              arr[i * 3 + 2] = c.b;
            }
            o.instanceColor.needsUpdate = true;
          }
        }
      });
    }
    // world outlines: switch the hull MATERIALS off (the hulls stay in the graph, so instanced
    // trees / instance-lod keep their bookkeeping); karts hide theirs through setOutlines()
    if (kind === 'world') {
      for (const h of hulls) {
        for (const m of Array.isArray(h.material) ? h.material : [h.material]) {
          if (m && m.visible) {
            m.visible = false;
            hiddenMats.add(m);
          }
        }
      }
    }
  }

  function restore(root) {
    for (const [mesh, orig] of touched) {
      if (!root || isUnder(mesh, root)) {
        mesh.material = orig;
        touched.delete(mesh);
      }
    }
    if (!root || root.name?.startsWith('world')) {
      for (const m of hiddenMats) m.visible = true;
      hiddenMats.clear();
      for (const c of crowds) {
        c.mesh.geometry = c.geometry;
        if (c.lodFar) c.mesh.userData.lodFar = c.lodFar;
        if (c.colors && c.mesh.instanceColor) {
          c.mesh.instanceColor.array.set(c.colors);
          c.mesh.instanceColor.needsUpdate = true;
        }
      }
      crowds.length = 0;
    }
    if (!root) {
      for (const [u, v] of rimRestore) u.value = v;
      rimRestore.length = 0;
    }
  }
  function isUnder(o, root) {
    for (let p = o; p; p = p.parent) if (p === root) return true;
    return false;
  }

  /** Lake water: standard material, env reflection + animated normal. Swaps `mesh.material`. */
  function convertWater(mesh) {
    if (!mesh || touched.has(mesh)) return;
    touched.set(mesh, mesh.material);
    const g = mesh.geometry;
    if (!g.attributes.normal && g.attributes.position) {
      // flat water: all normals up (the cartoon shader computed its own lighting)
      const n = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < n.length; i += 3) n[i + 1] = 1;
      g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
    }
    if (!g.attributes.uv && g.attributes.position) {
      // the cartoon water has no UVs; the normal map needs them (derivatives of a constant uv are NaN)
      const pos = g.attributes.position;
      const uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) {
        uv[i * 2] = pos.getX(i) / 14;
        uv[i * 2 + 1] = pos.getZ(i) / 14;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    }
    if (!waterMat) {
      waterMat = new THREE.MeshStandardMaterial({ color: 0x1d5a6e, roughness: 0.08, metalness: 0.0, transparent: true, opacity: 0.93, envMapIntensity: 1.3 });
      waterMat.normalScale.set(0.35, 0.35);
      if (envMap) waterMat.envMap = envMap;
      if (tex.waterN) waterMat.normalMap = tex.waterN;
      waterMat.onBeforeCompile = (shader) => {
        shader.uniforms.uSat = grade.uSat;
        shader.uniforms.uGain = grade.uGain;
      };
      owned.push(waterMat);
    }
    mesh.material = waterMat;
  }

  function setEnvMap(t) {
    envMap = t;
    for (const real of matMap.values()) {
      real.envMap = envFor(real);
      real.needsUpdate = true;
    }
    if (waterMat) {
      waterMat.envMap = t;
      waterMat.needsUpdate = true;
    }
  }
  function setSceneryEnv(on) {
    if (sceneryEnv === !!on) return;
    sceneryEnv = !!on;
    if (envMap) setEnvMap(envMap);
  }
  function setNormalMaps(on) {
    normalMapsOn = !!on;
    applyAll();
    if (waterMat) {
      waterMat.normalMap = on ? tex.waterN || null : null;
      waterMat.needsUpdate = true;
    }
  }
  function setGrade({ sat, gain } = {}) {
    if (sat !== undefined) grade.uSat.value = sat;
    if (gain !== undefined) grade.uGain.value = gain;
  }
  let wt = 0;
  function update(dt) {
    wt += dt;
    windU.value = wt;
    if (waterMat?.normalMap) {
      waterMat.normalMap.offset.set(wt * 0.012, wt * 0.007);
    }
  }

  function dispose() {
    disposed = true;
    restore(null);
    for (const o of owned) o?.dispose?.();
    owned.length = 0;
    matMap.clear();
    for (const k of Object.keys(roleMats)) roleMats[k].length = 0;
  }

  return {
    tex,
    look,
    ready,
    convert,
    convertWater,
    restore,
    setEnvMap,
    setSceneryEnv,
    setNormalMaps,
    setGrade,
    update,
    dispose,
    wind: windU,
    stats: () => ({ materials: matMap.size, textures: Object.keys(tex).length, converted: touched.size }),
  };
}

export async function createRealMaterials(opts) {
  const kit = createRealKit(opts);
  await kit.ready;
  return kit;
}
