// Comic effects: onomatopoeia billboards, coin rain, confetti, cartoon dust puffs, dizzy
// stars and turbo speed lines. See ART.md section 9 "Comic FX".
//
// CONTRACT (ART.md section 10; the stub API is kept, everything below is additive)
//   COMIC_WORDS = ['BOOM','POW','REKT','TO THE MOON','HODL!','GM','WAGMI','ZOOM','BONK!','NGMI','POP!','BOING']
//   (round 3: max 2 words on screen, >= 1.05 s life, >= 9% screen height, centre band only)
//   WORD_STYLE[word] = {text, burst}            baked colours per word (hex)
//   createComic(parent, camera?, opts?) -> {
//     burst(text, position {x,y,z}, color?, o?) pop-in squash/stretch + overshoot, wobble,
//                                              rise, fade (~0.9 s). color = text colour.
//                                              o: {burstColor, size=1, life, lift=1.6}
//                                              Unknown text is drawn into one of 2 spare
//                                              atlas cells (LRU).
//     coinRain(position, o?)                   ~24 spinning gold coins arc up and fall, ~1.2 s
//                                              o: {count}
//     confetti(position, o?)                   ~60 paper bits, gravity + flutter, ~2 s
//                                              o: {count, spread, up}
//     dust(position, o?)                       cartoon puffs that pop and shrink (no alpha)
//                                              o: {count=6, color|colors, size=0.5, spread=0.6,
//                                                  rise=1.2, speed=1.5, life=0.6, vx, vz}
//     dizzy(key, position, hold=0.25)          ring of 5 stars circling `position`; call each
//                                              frame while dizzy, it fades when not refreshed
//     starBurst(position, o?)                  Crazy Kart impact stars: ~8 fat stars pop out,
//                                              spin, arc and shrink (~0.6 s); same mesh as dizzy
//                                              o: {count=8, speed=4.5, life=0.6, size=2.6}
//     speedLines(amount 0..1)                  screen-space radial streaks (turbo); eased
//     update(dt), clear(), dispose(), activeCount() -> number, setQuality(level), group
//   }
//   parent: a Scene or any Object3D (fx.js passes its own group). camera is optional:
//   billboards face the camera in the vertex shader, speed lines are drawn in clip space.
//
// Draw calls (each mesh is hidden while it has nothing to draw):
//   words 1 | coins 1 (+1 outline) | confetti 1 | dust 1 | stars 1 (+1 outline) | speed lines 1
// Atlas: one 1024x1024 RGBA mask texture (R burst, G text fill, B ink, A drop shadow);
// colours are applied in the shader so every word can be re-tinted for free.
// Render-side only: Math.random/Math.sin are fine here (never in src/sim).
import * as THREE from 'three';
import { PALETTE, INK, makeToonMaterial, addOutline, setOutlineVisible } from './toon.js';

export const COMIC_WORDS = ['BOOM', 'POW', 'REKT', 'TO THE MOON', 'HODL!', 'GM', 'WAGMI', 'ZOOM', 'BONK!', 'NGMI', 'POP!', 'BOING'];

const FX = PALETTE.fx;
export const WORD_STYLE = {
  BOOM: { text: FX.boom, burst: '#ffd21f' },
  POW: { text: FX.pow, burst: '#ff4d2e' },
  REKT: { text: FX.rekt, burst: '#fffaf0' },
  'TO THE MOON': { text: FX.moon, burst: '#bff6ff' },
  'HODL!': { text: FX.hodl, burst: '#fffaf0' },
  GM: { text: FX.gm, burst: '#fff6c8' },
  WAGMI: { text: '#3ddc84', burst: '#fff27a' },
  ZOOM: { text: '#38b6ff', burst: '#fffaf0' },
  'BONK!': { text: '#ff8c1a', burst: '#a66cff' },
  NGMI: { text: '#a66cff', burst: '#ffd6e0' },
  // round 3 (ROUND3.md 7.3): ball / bat, pops, magnet, traps, bounces, reset
  'POP!': { text: '#ff2fb4', burst: '#fff27a' },
  BOING: { text: '#3ddc84', burst: '#fffaf0' },
  'YOINK!': { text: '#38b6ff', burst: '#fff27a' },
  SPLAT: { text: '#a66cff', burst: '#d8ff7a' },
  RESET: { text: '#ffd21f', burst: '#3a3cff' },
};
const WORD_LIFE = { 'TO THE MOON': 1.3, BOOM: 1.15 };
const MIN_WORD_LIFE = 1.05; // fully readable for >= 0.7 s (fade starts at 72% of the life)
const MAX_ON_SCREEN = 2; // never more than 2 words at once (the oldest yields)
const MIN_WORD_SIZE = 0.9; // the shader clamps the on-screen size (>= 15% of the screen height)

const MAX_WORDS = 16;
const MAX_COINS = 96;
const MAX_CONFETTI = 240;
const MAX_DUST = 160;
const MAX_DIZZY = 8;
const STARS_PER_RING = 5;
const MAX_BURST_STARS = 48; // flying stars of starBurst() (share the dizzy stars' mesh)
const MAX_EFFECTS = 64;

// atlas layout: 2 x 8 cells of 512 x 128 (12 fixed words + 4 dynamic cells)
const ATLAS = 1024;
const CW = 512;
const CH = 128;
const COLS = 2;
const CELLS = 16;
const DYNAMIC_CELLS = [12, 13, 14, 15];
const CELL_ASPECT = CW / CH;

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

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function seeded(seed) {
  let s = seed || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------
// Word atlas (mask channels, composed in the shader)

function createAtlas() {
  const data = new Uint8Array(ATLAS * ATLAS * 4);
  const tex = new THREE.DataTexture(data, ATLAS, ATLAS, THREE.RGBAFormat);
  tex.flipY = false;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.colorSpace = THREE.NoColorSpace; // masks, not colours
  // one layer canvas per channel; null in Node (tests) -> words render as blank quads
  const layers = [0, 1, 2, 3].map(() => makeCanvas(ATLAS, ATLAS));
  const ok = layers.every((c) => c && c.getContext && c.getContext('2d', { willReadFrequently: true }));
  const ctx = ok ? layers.map((c) => c.getContext('2d', { willReadFrequently: true })) : null;

  function cellRect(cell) {
    const x = (cell % COLS) * CW;
    const y = Math.floor(cell / COLS) * CH;
    return { x, y };
  }

  function burstPath(c, cx, cy, rx, ry, rand) {
    const spikes = 16 + Math.floor(rand() * 5);
    c.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const a = (i / (spikes * 2)) * Math.PI * 2 + rand() * 0.06;
      const r = i % 2 === 0 ? 1 - rand() * 0.08 : 0.74 + rand() * 0.08;
      const px = cx + Math.cos(a) * rx * r;
      const py = cy + Math.sin(a) * ry * r;
      if (i === 0) c.moveTo(px, py);
      else c.lineTo(px, py);
    }
    c.closePath();
  }

  function drawCell(cell, text) {
    if (!ctx) return;
    const { x, y } = cellRect(cell);
    const rand = seeded(hashStr(text));
    const cx = x + CW / 2 - 4;
    const cy = y + CH / 2 - 5;
    const rx = CW / 2 - 16;
    const ry = CH / 2 - 10;
    const [cBurst, cFill, cInk, cShadow] = ctx;
    for (const c of ctx) {
      c.save();
      c.clearRect(x, y, CW, CH);
      c.beginPath();
      c.rect(x, y, CW, CH);
      c.clip();
      c.fillStyle = '#fff';
      c.strokeStyle = '#fff';
      c.lineJoin = 'round';
      c.lineCap = 'round';
    }
    // text metrics: fit inside the inner part of the starburst, slightly skewed for energy
    const font = (px) => `900 ${px}px "Arial Black", "Arial Bold", Impact, Arial, sans-serif`;
    let px = 78;
    cFill.font = font(px);
    const w = cFill.measureText(text).width || px * text.length * 0.7;
    px = Math.max(34, Math.min(px, Math.floor((px * rx * 2 * 0.7) / w)));
    const skew = -0.14;
    const tilt = (rand() - 0.5) * 0.08;
    const drawText = (c, dx, dy, mode, lw) => {
      c.save();
      c.translate(cx + dx, cy + dy + px * 0.04);
      c.rotate(tilt);
      c.transform(1, 0, skew, 1, 0, 0);
      c.font = font(px);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      if (mode === 'fill') c.fillText(text, 0, 0);
      else {
        c.lineWidth = lw;
        c.strokeText(text, 0, 0);
        c.fillText(text, 0, 0);
      }
      c.restore();
    };
    // A: drop shadow of burst + text (offset down-right)
    const r1 = seeded(hashStr(text));
    burstPath(cShadow, cx + 7, cy + 9, rx, ry, r1);
    cShadow.fill();
    // R: starburst body
    const r2 = seeded(hashStr(text));
    burstPath(cBurst, cx, cy, rx, ry, r2);
    cBurst.fill();
    // B: thick ink outline of the burst + text stroke + text drop shadow
    const r3 = seeded(hashStr(text));
    burstPath(cInk, cx, cy, rx, ry, r3);
    cInk.lineWidth = 9;
    cInk.stroke();
    drawText(cInk, 5, 6, 'stroke', Math.max(8, px * 0.2));
    drawText(cInk, 0, 0, 'stroke', Math.max(10, px * 0.24));
    // G: text fill (with a small highlight band cut out at the bottom for a cartoon shine)
    drawText(cFill, 0, 0, 'fill');
    for (const c of ctx) c.restore();
    compose(x, y, CW, CH);
  }

  function compose(x, y, w, h) {
    const imgs = ctx.map((c) => c.getImageData(x, y, w, h).data);
    for (let j = 0; j < h; j++) {
      let o = ((y + j) * ATLAS + x) * 4;
      let s = j * w * 4 + 3;
      for (let i = 0; i < w; i++, o += 4, s += 4) {
        data[o] = imgs[0][s];
        data[o + 1] = imgs[1][s];
        data[o + 2] = imgs[2][s];
        data[o + 3] = imgs[3][s];
      }
    }
    tex.needsUpdate = true;
  }

  const cellOf = new Map();
  COMIC_WORDS.forEach((w, i) => {
    cellOf.set(w, i);
    drawCell(i, w);
  });
  let dynCursor = 0;
  const dynText = DYNAMIC_CELLS.map(() => null);
  function cellFor(text) {
    const c = cellOf.get(text);
    if (c != null) return c;
    // LRU-ish: recycle the oldest dynamic cell
    const slot = dynCursor;
    dynCursor = (dynCursor + 1) % DYNAMIC_CELLS.length;
    const cell = DYNAMIC_CELLS[slot];
    if (dynText[slot] != null) cellOf.delete(dynText[slot]);
    dynText[slot] = text;
    cellOf.set(text, cell);
    drawCell(cell, text);
    return cell;
  }
  function rectOf(cell) {
    const { x, y } = cellRect(cell);
    return [x / ATLAS, y / ATLAS, CW / ATLAS, CH / ATLAS];
  }
  return { tex, cellFor, rectOf, hasCanvas: !!ctx };
}

const WORD_VERT = /* glsl */ `
attribute vec3 aCenter;
attribute vec4 aRect;
attribute vec2 aSize;
attribute vec4 aAnim;   // sx, sy, rotation, alpha
attribute vec3 aTextCol;
attribute vec3 aBurstCol;
varying vec2 vUv;
varying vec3 vText;
varying vec3 vBurst;
varying float vAlpha;
void main() {
  vec4 mv = modelViewMatrix * vec4(aCenter, 1.0);
  // screen-space size: the word is 15%..23% of the screen height tall (and fits the band), whatever its
  // distance (a burst right in front of the camera used to fill the whole screen, blurred)
  float d = max(-mv.z, 0.5);
  float ndcH = aSize.y * projectionMatrix[1][1] / d;
  float ndcW = abs(aSize.x * projectionMatrix[0][0]) / d;
  float k = min(clamp(ndcH, 0.3, 0.46) / max(ndcH, 1e-4), 0.84 / max(ndcW, 1e-4));
  vec2 c = position.xy * aSize * aAnim.xy * k;
  float cr = cos(aAnim.z);
  float sr = sin(aAnim.z);
  vec2 off = vec2(c.x * cr - c.y * sr, c.x * sr + c.y * cr);
  // the whole word stays inside the comic band of the screen (ROUND3 6.1: x 28%..72%,
  // y 18%..64% from the top): never over the HUD boxes (position/lap, map, pedals, buttons)
  vec4 cc = projectionMatrix * mv;
  float w = max(cc.w, 0.001);
  vec2 hw = vec2(abs(aSize.x * projectionMatrix[0][0]), abs(aSize.y * projectionMatrix[1][1])) * 0.5 * k / d;
  vec2 lo = vec2(-0.43, -0.28) + hw;
  vec2 hi = vec2(0.43, 0.64) - hw;
  vec2 ndc = clamp(cc.xy / w, min(lo, vec2(0.0, 0.18)), max(hi, vec2(0.0, 0.18)));
  gl_Position = vec4(ndc * w, cc.z, cc.w) + projectionMatrix * vec4(off * (w / d), 0.0, 0.0);
  vUv = aRect.xy + vec2(position.x + 0.5, 0.5 - position.y) * aRect.zw;
  vText = aTextCol;
  vBurst = aBurstCol;
  vAlpha = aAnim.w;
}`;
const WORD_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec3 uInk;
varying vec2 vUv;
varying vec3 vText;
varying vec3 vBurst;
varying float vAlpha;
void main() {
  vec4 m = texture2D(uAtlas, vUv);
  vec3 col = uInk;
  float a = m.a * 0.55;
  col = mix(col, vBurst, m.r);
  a = max(a, m.r);
  col = mix(col, uInk, m.b);
  a = max(a, m.b);
  col = mix(col, vText, m.g);
  a = max(a, m.g);
  a *= vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}`;

const SPEED_VERT = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
const SPEED_FRAG = /* glsl */ `
uniform float uTime;
uniform float uAmount;
uniform float uAspect;
uniform vec3 uColor;
varying vec2 vP;
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
void main() {
  vec2 p = vec2(vP.x * uAspect, vP.y);
  float r = length(p);
  float u = atan(p.y, p.x) / 6.2831853 + 0.5;
  float N = 96.0;
  float idx = floor(u * N);
  float h = hash(idx);
  float h2 = hash(idx + 31.0);
  float on = step(0.55, h);
  float cell = fract(u * N);
  float w = 0.12 + 0.22 * h2;
  float line = 1.0 - smoothstep(w * 0.5, w * 0.5 + 0.06, abs(cell - 0.5));
  float ph = fract(r * 0.55 - uTime * (1.6 + 1.8 * h) + h2);
  float seg = smoothstep(0.0, 0.08, ph) * (1.0 - smoothstep(0.45, 0.7, ph));
  float edge = smoothstep(0.8 - 0.15 * uAmount, 1.5, r);
  float a = on * line * seg * edge * uAmount;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a * 0.55);
  #include <colorspace_fragment>
}`;

// ---------------------------------------------------------------------------------------
// Geometry

function colorGeometry(g, color) {
  const n = g.index ? g.toNonIndexed() : g;
  if (n !== g) g.dispose();
  const c = new THREE.Color(color);
  const col = new Float32Array(n.attributes.position.count * 3);
  for (let i = 0; i < col.length; i += 3) col.set([c.r, c.g, c.b], i);
  n.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return n;
}
function mergeParts(parts) {
  // parts: [{g, color}]; color null = the geometry already carries a colour attribute
  const geos = parts.map(({ g, color }) => (color == null ? g : colorGeometry(g, color)));
  let total = 0;
  for (const g of geos) total += g.attributes.position.count;
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal', 'color']) {
    const arr = new Float32Array(total * 3);
    let o = 0;
    for (const g of geos) {
      arr.set(g.attributes[name].array, o);
      o += g.attributes[name].array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, 3));
  }
  for (const g of geos) g.dispose();
  out.computeBoundingSphere();
  return out;
}

function coinGeometry() {
  // faces along +-z; gold faces, darker rim, raised lighter centre disc + ink-ish ring
  const disc = new THREE.CylinderGeometry(0.24, 0.24, 0.06, 18).rotateX(Math.PI / 2);
  const g = colorGeometry(disc, FX.coin);
  const nrm = g.attributes.normal;
  const col = g.attributes.color;
  const rim = new THREE.Color(FX.coinRim);
  for (let i = 0; i < nrm.count; i++) if (Math.abs(nrm.getZ(i)) < 0.5) col.setXYZ(i, rim.r, rim.g, rim.b);
  const parts = [
    { g, color: null },
    { g: new THREE.CylinderGeometry(0.15, 0.15, 0.08, 14).rotateX(Math.PI / 2), color: '#ffe58a' },
    { g: new THREE.TorusGeometry(0.19, 0.012, 3, 18).scale(1, 1, 2.6), color: FX.coinRim },
  ];
  return mergeParts(parts);
}

function starGeometry() {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + (i / 10) * Math.PI * 2;
    const r = i % 2 === 0 ? 0.17 : 0.075;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false });
  g.translate(0, 0, -0.025);
  g.deleteAttribute('uv');
  return g;
}

// ---------------------------------------------------------------------------------------

function makePool(max, init) {
  return { max, cursor: 0, items: Array.from({ length: max }, () => ({ t: 0, ttl: 0, ...init() })) };
}
function take(pool) {
  // ring buffer: reuse a dead slot near the cursor, otherwise overwrite the oldest
  const { items, max } = pool;
  for (let k = 0; k < max; k++) {
    const i = (pool.cursor + k) % max;
    if (items[i].ttl <= 0) {
      pool.cursor = (i + 1) % max;
      return items[i];
    }
  }
  const it = items[pool.cursor];
  pool.cursor = (pool.cursor + 1) % max;
  return it;
}

const easeOutBack = (x) => {
  const c1 = 2.2;
  const c3 = c1 + 1;
  return 1 + c3 * (x - 1) ** 3 + c1 * (x - 1) ** 2;
};

/**
 * @param {THREE.Object3D} parent  scene or group to attach to
 * @param {THREE.Camera} [camera]
 * @param {{quality?: 'low'|'medium'|'high'}} [opts]
 */
export function createComic(parent, camera = null, opts = {}) {
  const group = new THREE.Group();
  group.name = 'comic';
  parent.add(group);
  const owned = []; // geometries/materials/textures we created (never shared toon materials)
  const own = (x) => (owned.push(x), x);
  let budget = 1;
  let quality = 'medium';
  let time = 0;
  const effects = []; // {age, life} per call, for activeCount()

  const m4 = new THREE.Matrix4();
  const q4 = new THREE.Quaternion();
  const e4 = new THREE.Euler();
  const v4 = new THREE.Vector3();
  const s4 = new THREE.Vector3();
  const c4 = new THREE.Color();
  const setM = (mesh, i, x, y, z, rx, ry, rz, sx, sy = sx, sz = sx) => {
    e4.set(rx, ry, rz);
    q4.setFromEuler(e4);
    m4.compose(v4.set(x, y, z), q4, s4.set(sx, sy, sz));
    mesh.setMatrixAt(i, m4);
  };

  // ---- words ----
  const atlas = createAtlas();
  own(atlas.tex);
  const quad = new THREE.PlaneGeometry(1, 1);
  const wgeo = own(new THREE.InstancedBufferGeometry());
  wgeo.index = quad.index;
  wgeo.setAttribute('position', quad.attributes.position);
  const wattr = (name, size) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_WORDS * size), size).setUsage(THREE.DynamicDrawUsage);
    wgeo.setAttribute(name, a);
    return a;
  };
  const aCenter = wattr('aCenter', 3);
  const aRect = wattr('aRect', 4);
  const aSize = wattr('aSize', 2);
  const aAnim = wattr('aAnim', 4);
  const aTextCol = wattr('aTextCol', 3);
  const aBurstCol = wattr('aBurstCol', 3);
  wgeo.instanceCount = 0;
  const wmat = own(
    new THREE.ShaderMaterial({
      vertexShader: WORD_VERT,
      fragmentShader: WORD_FRAG,
      uniforms: { uAtlas: { value: atlas.tex }, uInk: { value: new THREE.Color(INK) } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
    }),
  );
  const words = new THREE.Mesh(wgeo, wmat);
  words.name = 'comicWords';
  words.frustumCulled = false;
  words.renderOrder = 20;
  words.visible = false;
  group.add(words);
  const wordList = []; // active bursts

  // ---- coins ----
  const coinMat = makeToonMaterial({ vertexColors: true, rim: 0.5, emissive: '#3a2400', emissiveIntensity: 0.6 });
  const coins = new THREE.InstancedMesh(own(coinGeometry()), coinMat, MAX_COINS);
  coins.name = 'comicCoins';
  coins.frustumCulled = false;
  coins.count = 0;
  coins.visible = false;
  addOutline(coins, { thickness: 0.018 });
  group.add(coins);
  const coinPool = makePool(MAX_COINS, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, ry: 0, tilt: 0, floor: 0 }));

  // ---- confetti ----
  const confMat = own(new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, color: 0xffffff }));
  const confetti = new THREE.InstancedMesh(own(new THREE.PlaneGeometry(0.17, 0.1)), confMat, MAX_CONFETTI);
  confetti.name = 'comicConfetti';
  confetti.frustumCulled = false;
  confetti.count = 0;
  confetti.visible = false;
  confetti.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CONFETTI * 3), 3);
  group.add(confetti);
  const confPool = makePool(MAX_CONFETTI, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, rx: 0, ry: 0, rz: 0, wx: 0, wy: 0, wz: 0, ph: 0, color: new THREE.Color() }));

  // ---- dust puffs ----
  const dustMat = makeToonMaterial({ color: '#ffffff', rim: 0.3 });
  const dust = new THREE.InstancedMesh(own(new THREE.IcosahedronGeometry(0.5, 1)), dustMat, MAX_DUST);
  dust.name = 'comicDust';
  dust.frustumCulled = false;
  dust.count = 0;
  dust.visible = false;
  dust.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_DUST * 3), 3);
  group.add(dust);
  const dustPool = makePool(MAX_DUST, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 0.5, ry: 0, color: new THREE.Color() }));

  // ---- dizzy stars ----
  const starMat = makeToonMaterial({ color: FX.star, emissive: '#6a5200', emissiveIntensity: 0.5, rim: 0.4 });
  const stars = new THREE.InstancedMesh(own(starGeometry()), starMat, MAX_DIZZY * STARS_PER_RING + MAX_BURST_STARS);
  stars.name = 'comicStars';
  stars.frustumCulled = false;
  stars.count = 0;
  stars.visible = false;
  addOutline(stars, { thickness: 0.02 });
  group.add(stars);
  const dizzyRings = new Map(); // key -> {x,y,z, hold, fade, age}
  const burstPool = makePool(MAX_BURST_STARS, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, s: 1, spin: 0, ry: 0 }));

  // ---- speed lines (clip-space overlay) ----
  const speedMat = own(
    new THREE.ShaderMaterial({
      vertexShader: SPEED_VERT,
      fragmentShader: SPEED_FRAG,
      uniforms: { uTime: { value: 0 }, uAmount: { value: 0 }, uAspect: { value: 16 / 9 }, uColor: { value: new THREE.Color(FX.speedLine || '#ffffff') } },
      transparent: true,
      depthWrite: false,
      depthTest: false,
    }),
  );
  const speed = new THREE.Mesh(own(new THREE.PlaneGeometry(2, 2)), speedMat);
  speed.name = 'comicSpeedLines';
  speed.frustumCulled = false;
  speed.renderOrder = 30;
  speed.visible = false;
  speed.onBeforeRender = (renderer, scene, cam) => {
    const c = cam || camera;
    if (c && c.aspect) speedMat.uniforms.uAspect.value = c.aspect;
  };
  group.add(speed);
  let speedTarget = 0;
  let speedAmount = 0;

  function addEffect(life) {
    if (effects.length >= MAX_EFFECTS) effects.shift();
    effects.push({ age: 0, life });
  }
  const P = (p) => ({ x: p?.x ?? 0, y: p?.y ?? 0, z: p?.z ?? 0 });
  const nCount = (v) => Math.max(1, Math.round(v * budget));

  // ---------------- API ----------------
  function burst(text, position, color, o = {}) {
    const word = String(text ?? 'POW').toUpperCase().slice(0, 14);
    const style = WORD_STYLE[word] || { text: '#ffd21f', burst: '#ff4d6d' };
    const cell = atlas.cellFor(word);
    // at most MAX_ON_SCREEN words: the same word again just restarts; otherwise the oldest yields
    for (let i = wordList.length - 1; i >= 0; i--) if (wordList[i].word === word) wordList.splice(i, 1);
    while (wordList.length >= Math.min(MAX_WORDS, MAX_ON_SCREEN)) wordList.shift();
    const p = P(position);
    const life = Math.max(MIN_WORD_LIFE, o.life ?? WORD_LIFE[word] ?? 1.1);
    const size = Math.max(MIN_WORD_SIZE, o.size ?? 1);
    wordList.push({
      x: p.x + rs(0.25),
      y: p.y + (o.lift ?? 1.6),
      z: p.z + rs(0.25),
      word,
      age: 0,
      life,
      h: 1.25 * size * (word.length > 8 ? 1.15 : 1),
      rect: atlas.rectOf(cell),
      text: new THREE.Color(color ?? style.text),
      burst: new THREE.Color(o.burstColor ?? style.burst),
      rot0: rs(0.18),
      wob: 9 + rnd() * 5,
    });
    addEffect(life);
  }

  function coinRain(position, o = {}) {
    const p = P(position);
    const count = nCount(o.count ?? 24);
    for (let i = 0; i < count; i++) {
      const c = take(coinPool);
      const a = rnd() * Math.PI * 2;
      const sp = 1.2 + rnd() * 2.6;
      Object.assign(c, {
        t: 0,
        ttl: 1.0 + rnd() * 0.3,
        x: p.x + rs(0.3), y: p.y + 1.2 + rnd() * 0.4, z: p.z + rs(0.3),
        vx: Math.cos(a) * sp, vy: 5 + rnd() * 3.5, vz: Math.sin(a) * sp,
        spin: (8 + rnd() * 8) * (rnd() < 0.5 ? -1 : 1), ry: rnd() * 6, tilt: rs(0.5),
        floor: p.y + 0.2,
      });
    }
    addEffect(1.3);
  }

  function confettiFn(position, o = {}) {
    const p = P(position);
    const count = nCount(o.count ?? 60);
    const cols = FX.confetti;
    const spread = o.spread ?? 3.5;
    const up = o.up ?? 6;
    for (let i = 0; i < count; i++) {
      const c = take(confPool);
      const a = rnd() * Math.PI * 2;
      const sp = spread * (0.3 + rnd() * 0.7);
      Object.assign(c, {
        t: 0,
        ttl: 1.5 + rnd() * 0.5,
        x: p.x + rs(0.4), y: p.y + 1.5 + rnd() * 0.5, z: p.z + rs(0.4),
        vx: Math.cos(a) * sp, vy: up * (0.6 + rnd() * 0.6), vz: Math.sin(a) * sp,
        rx: rnd() * 6, ry: rnd() * 6, rz: rnd() * 6,
        wx: rs(12), wy: rs(8), wz: rs(12), ph: rnd() * 6,
      });
      c.color.set(cols[i % cols.length]);
    }
    addEffect(2);
  }

  function dustFn(position, o = {}) {
    const p = P(position);
    const count = nCount(o.count ?? 6);
    const colors = o.colors || [o.color || FX.dust];
    const size = o.size ?? 0.5;
    const spread = o.spread ?? 0.6;
    const rise = o.rise ?? 1.2;
    const sp = o.speed ?? 1.5;
    const life = o.life ?? 0.6;
    for (let i = 0; i < count; i++) {
      const d = take(dustPool);
      const a = rnd() * Math.PI * 2;
      const r = rnd();
      Object.assign(d, {
        t: 0,
        ttl: life * (0.75 + rnd() * 0.5),
        x: p.x + Math.cos(a) * spread * r, y: p.y + rnd() * spread * 0.4, z: p.z + Math.sin(a) * spread * r,
        vx: Math.cos(a) * sp * (0.4 + rnd() * 0.6) + (o.vx ?? 0), vy: rise * (0.5 + rnd() * 0.7), vz: Math.sin(a) * sp * (0.4 + rnd() * 0.6) + (o.vz ?? 0),
        s: size * (0.7 + rnd() * 0.6), ry: rnd() * 6,
      });
      d.color.set(colors[i % colors.length]);
    }
    addEffect(life * 1.25);
  }

  function dizzy(key, position, hold = 0.25) {
    let r = dizzyRings.get(key);
    if (!r) {
      if (dizzyRings.size >= MAX_DIZZY) return;
      r = { x: 0, y: 0, z: 0, hold: 0, fade: 0, age: 0, ph: rnd() * 6 };
      dizzyRings.set(key, r);
    }
    const p = P(position);
    r.x = p.x; r.y = p.y; r.z = p.z;
    r.hold = Math.max(r.hold, hold);
  }

  /** Crazy Kart impact: fat yellow stars pop out of `position`, spin, arc and shrink (~0.6 s). */
  function starBurst(position, o = {}) {
    const p = P(position);
    const count = Math.max(3, nCount(o.count ?? 8));
    const sp = o.speed ?? 4.5;
    const life = o.life ?? 0.6;
    const size = o.size ?? 2.6;
    const a0 = rnd() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const st = take(burstPool);
      const a = a0 + (i / count) * Math.PI * 2 + (rnd() - 0.5) * 0.4;
      const up = 0.35 + rnd() * 0.65;
      Object.assign(st, {
        t: 0,
        ttl: life * (0.8 + rnd() * 0.4),
        x: p.x, y: p.y, z: p.z,
        vx: Math.cos(a) * sp * (0.7 + rnd() * 0.5), vy: sp * up, vz: Math.sin(a) * sp * (0.7 + rnd() * 0.5),
        s: size * (0.75 + rnd() * 0.5), spin: (rnd() < 0.5 ? -1 : 1) * (8 + rnd() * 6), ry: rnd() * 6,
      });
    }
    addEffect(life * 1.2);
  }

  function speedLines(amount) {
    speedTarget = Math.min(1, Math.max(0, +amount || 0));
  }

  // ---------------- update ----------------
  function update(dt) {
    dt = Math.min(Math.max(+dt || 0, 0), 0.1);
    time += dt;
    for (let i = effects.length - 1; i >= 0; i--) {
      effects[i].age += dt;
      if (effects[i].age >= effects[i].life) effects.splice(i, 1);
    }
    updateWords(dt);
    updateCoins(dt);
    updateConfetti(dt);
    updateDust(dt);
    updateStars(dt);
    speedAmount += (speedTarget - speedAmount) * Math.min(1, dt * (speedTarget > speedAmount ? 10 : 4));
    if (speedAmount < 0.01 && speedTarget === 0) speedAmount = 0;
    speedMat.uniforms.uAmount.value = speedAmount;
    speedMat.uniforms.uTime.value = time;
    speed.visible = speedAmount > 0.01;
    if (camera && camera.aspect) speedMat.uniforms.uAspect.value = camera.aspect;
  }

  function updateWords(dt) {
    let n = 0;
    for (let i = wordList.length - 1; i >= 0; i--) {
      const w = wordList[i];
      w.age += dt;
      if (w.age >= w.life) wordList.splice(i, 1);
    }
    for (const w of wordList) {
      const k = w.age / w.life;
      // pop-in: stretched tall, then squash wide, then settle with a wobble
      let sx;
      let sy;
      if (k < 0.12) {
        const e = easeOutBack(k / 0.12);
        sx = 0.6 * e + 0.05;
        sy = 1.35 * e + 0.05;
      } else if (k < 0.26) {
        const e = (k - 0.12) / 0.14;
        sx = 0.65 + 0.65 * Math.sin(e * Math.PI * 0.5);
        sy = 1.4 - 0.55 * Math.sin(e * Math.PI * 0.5);
      } else {
        const e = (k - 0.26) / 0.74;
        const wob = Math.sin(w.age * w.wob) * 0.06 * (1 - e);
        sx = 1 + (0.3 - 0.3 * Math.min(1, e * 3)) + wob;
        sy = 1 + (-0.15 + 0.15 * Math.min(1, e * 3)) - wob;
      }
      const fade = k > 0.72 ? 1 - (k - 0.72) / 0.28 : 1;
      const shrink = k > 0.85 ? 1 - (k - 0.85) / 0.15 * 0.35 : 1;
      const rise = w.age * 0.6;
      const rot = w.rot0 + Math.sin(w.age * 7) * 0.05;
      aCenter.setXYZ(n, w.x, w.y + rise, w.z);
      aRect.setXYZW(n, w.rect[0], w.rect[1], w.rect[2], w.rect[3]);
      aSize.setXY(n, w.h * CELL_ASPECT, w.h);
      aAnim.setXYZW(n, sx * shrink, sy * shrink, rot, fade);
      aTextCol.setXYZ(n, w.text.r, w.text.g, w.text.b);
      aBurstCol.setXYZ(n, w.burst.r, w.burst.g, w.burst.b);
      n++;
    }
    wgeo.instanceCount = n;
    words.visible = n > 0;
    if (n) for (const a of [aCenter, aRect, aSize, aAnim, aTextCol, aBurstCol]) a.needsUpdate = true;
  }

  function updateCoins(dt) {
    let n = 0;
    for (const c of coinPool.items) {
      if (c.ttl <= 0) continue;
      c.t += dt;
      if (c.t >= c.ttl) {
        c.ttl = 0;
        continue;
      }
      c.vy -= 14 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      if (c.y < c.floor && c.vy < 0) {
        c.y = c.floor;
        c.vy *= -0.45;
        c.vx *= 0.6;
        c.vz *= 0.6;
      }
      c.ry += c.spin * dt;
      const k = c.t / c.ttl;
      const s = k < 0.1 ? easeOutBack(k / 0.1) : k > 0.8 ? 1 - (k - 0.8) / 0.2 : 1;
      setM(coins, n++, c.x, c.y, c.z, c.tilt, c.ry, 0, Math.max(0.001, s));
    }
    coins.count = n;
    coins.visible = n > 0;
    if (n) coins.instanceMatrix.needsUpdate = true;
  }

  function updateConfetti(dt) {
    let n = 0;
    for (const c of confPool.items) {
      if (c.ttl <= 0) continue;
      c.t += dt;
      if (c.t >= c.ttl) {
        c.ttl = 0;
        continue;
      }
      const drag = Math.max(0, 1 - 2.2 * dt);
      c.vx *= drag;
      c.vz *= drag;
      c.vy = c.vy * drag - 9 * dt;
      if (c.vy < -1.6) c.vy = -1.6; // paper flutters down slowly
      c.ph += dt * 6;
      c.x += (c.vx + Math.sin(c.ph) * 0.6) * dt;
      c.y += c.vy * dt;
      c.z += (c.vz + Math.cos(c.ph * 0.8) * 0.6) * dt;
      c.rx += c.wx * dt;
      c.ry += c.wy * dt;
      c.rz += c.wz * dt;
      const k = c.t / c.ttl;
      const s = k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1;
      setM(confetti, n, c.x, c.y, c.z, c.rx, c.ry, c.rz, Math.max(0.001, s));
      confetti.setColorAt(n, c.color);
      n++;
    }
    confetti.count = n;
    confetti.visible = n > 0;
    if (n) {
      confetti.instanceMatrix.needsUpdate = true;
      confetti.instanceColor.needsUpdate = true;
    }
  }

  function updateDust(dt) {
    let n = 0;
    for (const d of dustPool.items) {
      if (d.ttl <= 0) continue;
      d.t += dt;
      if (d.t >= d.ttl) {
        d.ttl = 0;
        continue;
      }
      const drag = Math.max(0, 1 - 3 * dt);
      d.vx *= drag;
      d.vz *= drag;
      d.vy *= Math.max(0, 1 - 1.5 * dt);
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      const k = d.t / d.ttl;
      // pop (overshoot) then shrink away: cartoon puffs never fade, they deflate
      const s = k < 0.22 ? easeOutBack(k / 0.22) : 1 - ((k - 0.22) / 0.78) ** 1.6;
      const sz = Math.max(0.001, d.s * s);
      setM(dust, n, d.x, d.y, d.z, 0, d.ry, 0, sz * 1.05, sz * 0.9, sz * 1.05);
      dust.setColorAt(n, d.color);
      n++;
    }
    dust.count = n;
    dust.visible = n > 0;
    if (n) {
      dust.instanceMatrix.needsUpdate = true;
      dust.instanceColor.needsUpdate = true;
    }
  }

  function updateStars(dt) {
    let n = 0;
    for (const [key, r] of dizzyRings) {
      r.age += dt;
      r.hold -= dt;
      const target = r.hold > 0 ? 1 : 0;
      r.fade += (target - r.fade) * Math.min(1, dt * (target ? 12 : 6));
      if (target === 0 && r.fade < 0.02) {
        dizzyRings.delete(key);
        continue;
      }
      const s = r.fade < 1 ? easeOutBack(Math.min(1, r.fade)) : 1;
      for (let i = 0; i < STARS_PER_RING; i++) {
        const a = r.ph + r.age * 5 + (i / STARS_PER_RING) * Math.PI * 2;
        const rad = 0.55;
        setM(stars, n++, r.x + Math.cos(a) * rad, r.y + Math.sin(a * 2 + i) * 0.07, r.z + Math.sin(a) * rad, 0, -a + r.age * 4, 0, Math.max(0.001, s));
      }
    }
    for (const st of burstPool.items) {
      if (st.ttl <= 0) continue;
      st.t += dt;
      if (st.t >= st.ttl) {
        st.ttl = 0;
        continue;
      }
      st.vy -= 6 * dt;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      st.z += st.vz * dt;
      st.ry += st.spin * dt;
      const k = st.t / st.ttl;
      // pop in with an overshoot, hold, then shrink away (no alpha: stays crisp and cheap)
      const sc = st.s * (k < 0.2 ? easeOutBack(k / 0.2) : 1 - Math.max(0, (k - 0.55) / 0.45));
      setM(stars, n++, st.x, st.y, st.z, 0, st.ry, 0, Math.max(0.001, sc));
    }
    stars.count = n;
    stars.visible = n > 0;
    if (n) stars.instanceMatrix.needsUpdate = true;
  }

  function clear() {
    wordList.length = 0;
    effects.length = 0;
    for (const p of [coinPool, confPool, dustPool, burstPool]) for (const it of p.items) it.ttl = 0;
    dizzyRings.clear();
    speedTarget = speedAmount = 0;
    update(0);
  }

  function setQuality(level) {
    quality = level;
    budget = level === 'low' ? 0.5 : level === 'high' ? 1.15 : 1;
    setOutlineVisible(group, level !== 'low');
  }
  setQuality(opts.quality || quality);

  function dispose() {
    clear();
    group.parent?.remove(group);
    for (const d of owned) if (!d?.userData?.shared) d?.dispose?.();
    owned.length = 0;
  }

  return {
    burst,
    coinRain,
    confetti: confettiFn,
    dust: dustFn,
    dizzy,
    starBurst,
    speedLines,
    update,
    clear,
    dispose,
    setQuality,
    activeCount() {
      return effects.length + dizzyRings.size;
    },
    stats: () => ({ words: wordList.length, coins: coins.count, confetti: confetti.count, dust: dust.count, stars: stars.count, speed: speedAmount, atlas: atlas.hasCanvas }),
    group,
  };
}
