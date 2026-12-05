// Browser-side helpers shared by every demo-video scene (runs inside headless Chromium).
// Everything is a pure function of the frame time: no Math.random, no Date, no real clock.
// Loop rule: a scene is drawn from u = t / duration in [0, 1); anything that moves must be
// periodic in u (integer frequencies, frac(seed + k * u)), so the last frame flows into the first.
/* eslint-disable no-unused-vars */
'use strict';

const W = 720;
const H = 1280;
const TAU = Math.PI * 2;
const SCENES = {};

function scene(id, def) {
  SCENES[id] = def;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRng(seed) {
  const r = mulberry32(seed);
  r.range = (a, b) => a + (b - a) * r();
  r.int = (a, b) => Math.floor(a + (b - a + 1) * r());
  r.pick = (arr) => arr[Math.floor(r() * arr.length)];
  return r;
}

const frac = (x) => x - Math.floor(x);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const smooth = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const easeInOut = (t) => {
  t = clamp(t);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
const easeOut = (t) => 1 - Math.pow(1 - clamp(t), 3);
const easeIn = (t) => Math.pow(clamp(t), 3);
/** 0 -> 1 -> 0 over one loop, smooth at the seam. */
const pingpong = (u) => 0.5 - 0.5 * Math.cos(TAU * u);
/** Sine with an integer number of cycles per loop. */
const osc = (u, k = 1, ph = 0) => Math.sin(TAU * (u * k + ph));

function hex(c) {
  const n = parseInt(c.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function col(c) {
  return typeof c === 'string' ? hex(c) : c;
}
function rgba(c, a = 1) {
  const [r, g, b] = col(c);
  return `rgba(${r | 0},${g | 0},${b | 0},${clamp(a)})`;
}
function mix(c1, c2, t) {
  const a = col(c1);
  const b = col(c2);
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

// --- value noise (deterministic hash), with loop-friendly variants -------------------------
function hash2(x, y, s) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function noise2(x, y, s = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const sx = xf * xf * (3 - 2 * xf);
  const sy = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, s);
  const b = hash2(xi + 1, yi, s);
  const c = hash2(xi, yi + 1, s);
  const d = hash2(xi + 1, yi + 1, s);
  return lerp(lerp(a, b, sx), lerp(c, d, sx), sy);
}
/** Noise sampled on a circle: periodic in u with period 1. Returns 0..1. */
function loopNoise(u, s = 0, r = 1.2, offset = 0) {
  return noise2(Math.cos(TAU * u) * r + 10 + offset, Math.sin(TAU * u) * r + 10, s);
}
function fbm2(x, y, s = 0, oct = 4) {
  let v = 0;
  let a = 0.5;
  let f = 1;
  for (let i = 0; i < oct; i++) {
    v += a * noise2(x * f, y * f, s + i * 17);
    f *= 2;
    a *= 0.5;
  }
  return v / (1 - Math.pow(0.5, oct));
}

// --- drawing helpers ------------------------------------------------------------------------
function stopsOf(g, stops) {
  for (const [o, c, a] of stops) g.addColorStop(o, rgba(c, a === undefined ? 1 : a));
  return g;
}
function vgrad(ctx, y0, y1, stops, x0 = 0, x1 = W) {
  ctx.fillStyle = stopsOf(ctx.createLinearGradient(0, y0, 0, y1), stops);
  ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
}
function linGrad(ctx, x0, y0, x1, y1, stops) {
  return stopsOf(ctx.createLinearGradient(x0, y0, x1, y1), stops);
}
function radGrad(ctx, x, y, r0, r1, stops) {
  return stopsOf(ctx.createRadialGradient(x, y, r0, x, y, r1), stops);
}
/** Soft radial light. */
function glow(ctx, x, y, r, c, a = 1, op = 'lighter') {
  if (r <= 0 || a <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = op;
  ctx.fillStyle = radGrad(ctx, x, y, 0, r, [
    [0, c, a],
    [0.3, c, a * 0.4],
    [0.65, c, a * 0.1],
    [1, c, 0],
  ]);
  ctx.fillRect(x - r, y - r, r * 2, r * 2);
  ctx.restore();
}
function circle(ctx, x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(0, r), 0, TAU);
}
function ellipse(ctx, x, y, rx, ry, rot = 0) {
  ctx.beginPath();
  ctx.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot, 0, TAU);
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
/** Ridge silhouette from a height function, filled down to yBottom. */
function ridge(ctx, f, yBottom = H, step = 6, x0 = -10, x1 = W + 10) {
  ctx.beginPath();
  ctx.moveTo(x0, yBottom);
  for (let x = x0; x <= x1; x += step) ctx.lineTo(x, f(x));
  ctx.lineTo(x1, f(x1));
  ctx.lineTo(x1, yBottom);
  ctx.closePath();
}
/** Smooth path through points (Catmull-Rom -> Bezier). */
function smoothPath(ctx, pts, closed = false, move = true) {
  const n = pts.length;
  if (n < 2) return;
  const P = (i) => (closed ? pts[(i + n) % n] : pts[clamp(i, 0, n - 1)]);
  if (move) ctx.moveTo(pts[0][0], pts[0][1]);
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const p0 = P(i - 1);
    const p1 = P(i);
    const p2 = P(i + 1);
    const p3 = P(i + 2);
    ctx.bezierCurveTo(
      p1[0] + (p2[0] - p0[0]) / 6,
      p1[1] + (p2[1] - p0[1]) / 6,
      p2[0] - (p3[0] - p1[0]) / 6,
      p2[1] - (p3[1] - p1[1]) / 6,
      p2[0],
      p2[1],
    );
  }
  if (closed) ctx.closePath();
}
/** Soft blob cloud made of overlapping circles. */
function cloud(ctx, x, y, s, c, a, puffs) {
  ctx.save();
  ctx.fillStyle = rgba(c, a);
  ctx.beginPath();
  for (const [dx, dy, r] of puffs) {
    ctx.moveTo(x + dx * s + r * s, y + dy * s);
    ctx.arc(x + dx * s, y + dy * s, r * s, 0, TAU);
  }
  ctx.fill();
  ctx.restore();
}
function makePuffs(rng, n = 7) {
  const puffs = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1) - 0.5;
    puffs.push([
      t * 2.2 + rng.range(-0.1, 0.1),
      -Math.cos(t * Math.PI) * 0.3 + rng.range(-0.08, 0.08),
      rng.range(0.4, 0.6) * (1 - Math.abs(t) * 0.9),
    ]);
  }
  return puffs;
}
/** Film grain tile that stays still (cheap for the encoder, hides gradient banding). */
let GRAIN = null;
function grain(ctx, a = 0.05) {
  if (!GRAIN) {
    GRAIN = document.createElement('canvas');
    GRAIN.width = 256;
    GRAIN.height = 256;
    const g = GRAIN.getContext('2d');
    const img = g.createImageData(256, 256);
    const r = makeRng(99);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = (r() * 255) | 0;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }
  ctx.save();
  ctx.globalAlpha = a;
  ctx.globalCompositeOperation = 'overlay';
  ctx.fillStyle = ctx.createPattern(GRAIN, 'repeat');
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}
function vignette(ctx, a = 0.45, c = '#000000', inner = 0.3) {
  ctx.save();
  ctx.fillStyle = radGrad(ctx, W / 2, H / 2, H * inner, H * 0.78, [
    [0, c, 0],
    [1, c, a],
  ]);
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}
/** n seeded random records {x,y,z,p,q,s,i} in [0,1) for particle systems. */
function seeds(n, seed) {
  const r = makeRng(seed);
  const list = [];
  for (let i = 0; i < n; i++) list.push({ x: r(), y: r(), z: r(), p: r(), q: r(), s: r(), i });
  return list;
}
/**
 * Soft (blurred) layer: draw(c) paints in full-frame coordinates onto a quarter-resolution canvas,
 * which is then blurred once and composited. One blur per layer instead of one per shape
 * (ctx.filter on every shape is very slow in software canvas). Not reentrant.
 */
let LAYER = null;
function softLayer(ctx, blur, draw, op = 'source-over', alpha = 1) {
  const s = 4;
  if (!LAYER) {
    LAYER = document.createElement('canvas');
    LAYER.width = W / s;
    LAYER.height = H / s;
  }
  const c = LAYER.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.clearRect(0, 0, W / s, H / s);
  c.setTransform(1 / s, 0, 0, 1 / s, 0, 0);
  c.save();
  draw(c);
  c.restore();
  // blur at low resolution (cheap), then upscale with smoothing
  if (!LAYER.blurred) {
    LAYER.blurred = document.createElement('canvas');
    LAYER.blurred.width = W / s;
    LAYER.blurred.height = H / s;
  }
  const b = LAYER.blurred.getContext('2d');
  b.clearRect(0, 0, W / s, H / s);
  b.filter = blur > 0 ? `blur(${blur / s}px)` : 'none';
  b.drawImage(LAYER, 0, 0);
  b.filter = 'none';
  ctx.save();
  ctx.globalCompositeOperation = op;
  ctx.globalAlpha = alpha;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(LAYER.blurred, 0, 0, W, H);
  ctx.restore();
}

/** Draw with a temporary state. */
function withCtx(ctx, fn) {
  ctx.save();
  try {
    fn();
  } finally {
    ctx.restore();
  }
}

let sceneCanvas = null;

/**
 * Called by build.cjs for every frame. opts (from clips.cjs):
 * - offset: fraction of the loop the clip starts at (scene time is rotated, so the loop stays seamless): a clip that
 *   builds something up starts part-way, never on an empty first frame (which is also its poster)
 * - camera: { zoom, pan } a slow handheld-like push-in / drift, periodic over the loop (zoom >= 1, so no edge shows)
 */
function renderFrame(id, t, opts) {
  const def = SCENES[id];
  const o = opts || {};
  const canvas = document.getElementById('c');
  const out = canvas.getContext('2d');
  if (!def.state) def.state = def.setup ? def.setup(makeRng(def.seed || 1)) : {};
  const st = frac(t / def.duration + (o.offset || 0)) * def.duration;
  const cam = o.camera;
  let ctx = out;
  if (cam) {
    if (!sceneCanvas) {
      sceneCanvas = document.createElement('canvas');
      sceneCanvas.width = W;
      sceneCanvas.height = H;
    }
    ctx = sceneCanvas.getContext('2d');
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  def.draw(ctx, st, st / def.duration, def.state);
  ctx.restore();
  if (cam) {
    // camera time is the clip's own (not the rotated scene time), so the move also loops seamlessly
    const u = t / def.duration;
    const s = 1 + (cam.zoom || 0.08) * pingpong(u + (cam.phase || 0));
    const room = (s - 1) / 2; // fraction of the frame that may drift without showing an edge
    const px = room * (cam.pan == null ? 0.8 : cam.pan) * osc(u, 1, 0.25 + (cam.phase || 0));
    const py = room * (cam.pan == null ? 0.8 : cam.pan) * 0.6 * osc(u, 1, (cam.phase || 0));
    out.save();
    out.setTransform(1, 0, 0, 1, 0, 0);
    out.imageSmoothingQuality = 'high';
    out.drawImage(sceneCanvas, 0, 0, W, H, (-(s - 1) / 2 + px) * W, (-(s - 1) / 2 + py) * H, W * s, H * s);
    out.restore();
  }
}
