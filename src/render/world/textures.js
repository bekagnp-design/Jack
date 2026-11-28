// Procedural canvas textures for the world. Everything is painted in code (no files).
import * as THREE from 'three';
import { prng } from './noise.js';

export function makeCanvas(w, h) {
  if (typeof document !== 'undefined') {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  return new OffscreenCanvas(w, h);
}

export function canvasTexture(canvas, { repeat = true, srgb = true, aniso = 4 } = {}) {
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

/** Speckle noise helper: n dots with random grey offsets. */
function speckle(ctx, w, h, n, rand, alpha, light, dark, size = 1) {
  for (let i = 0; i < n; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const g = rand() < 0.5 ? light : dark;
    ctx.fillStyle = `rgba(${g},${g},${g},${alpha * (0.4 + rand() * 0.6)})`;
    const s = size * (0.5 + rand());
    ctx.fillRect(x, y, s, s);
  }
}

/**
 * Cartoon asphalt: u across the road (0 = left edge, 1 = right edge), v along the lap.
 * Violet-grey (ART palette road #5d5a6b) with large soft painted blotches (no fine grain:
 * it shimmers at chase distance), crisp cream edge lines with an ink rim and a dashed centre
 * line. 1024 px across the road (ROUND3.md 7.3: markings stay crisp), 512 px per 12 m tile.
 */
export function asphaltTexture(aniso) {
  const W = 1024;
  const H = 512;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const rand = prng(1234);
  ctx.fillStyle = '#5f5c6e';
  ctx.fillRect(0, 0, W, H);
  // big soft painted blotches (two tones), wrapped so the tile repeats
  for (let i = 0; i < 34; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 50 + rand() * 120;
    const light = rand() < 0.5;
    const e = 0.35 + rand() * 0.3;
    const rot = rand() * 3;
    for (const ox of [-W, 0, W]) for (const oy of [-H, 0, H]) {
      ctx.beginPath();
      ctx.ellipse(x + ox, y + oy, r, r * e, rot, 0, Math.PI * 2);
      ctx.fillStyle = light ? 'rgba(128,124,148,0.10)' : 'rgba(66,62,84,0.10)';
      ctx.fill();
    }
  }
  // a few soft cartoon pebbles (big enough not to alias into noise)
  for (let i = 0; i < 90; i++) {
    const x = 60 + rand() * (W - 120);
    const y = rand() * H;
    const r = 3 + rand() * 4;
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.4, r, rand() * 3, 0, Math.PI * 2);
    ctx.fillStyle = rand() < 0.6 ? 'rgba(146,142,168,0.28)' : 'rgba(52,48,66,0.25)';
    ctx.fill();
  }
  // darker racing groove (two worn lanes)
  const groove = ctx.createLinearGradient(0, 0, W, 0);
  groove.addColorStop(0.0, 'rgba(0,0,0,0)');
  groove.addColorStop(0.3, 'rgba(40,34,60,0.13)');
  groove.addColorStop(0.5, 'rgba(40,34,60,0.03)');
  groove.addColorStop(0.7, 'rgba(40,34,60,0.13)');
  groove.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = groove;
  ctx.fillRect(0, 0, W, H);
  // cream edge lines with an ink rim (~0.45 m wide on a 14 m road)
  ctx.fillStyle = '#2a2140';
  ctx.fillRect(8, 0, 38, H);
  ctx.fillRect(W - 46, 0, 38, H);
  ctx.fillStyle = '#fff6d8';
  ctx.fillRect(12, 0, 30, H);
  ctx.fillRect(W - 42, 0, 30, H);
  // dashed centre line (2 dashes per 12 m tile, 3 m long, rounded ends)
  ctx.fillStyle = 'rgba(255,246,216,0.92)';
  for (const y0 of [40, 296]) {
    ctx.beginPath();
    ctx.roundRect ? ctx.roundRect(W / 2 - 11, y0, 22, 128, 10) : ctx.rect(W / 2 - 11, y0, 22, 128);
    ctx.fill();
  }
  return canvasTexture(c, { aniso });
}

/** Bright red/white kerb stripes along v (ART kerbA/kerbB), ink seams, raised-edge shading. */
export function kerbTexture(aniso) {
  const c = makeCanvas(128, 128);
  const ctx = c.getContext('2d');
  ctx.scale(2, 2);
  ctx.fillStyle = '#ff3b3b';
  ctx.fillRect(0, 0, 64, 32);
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 32, 64, 32);
  ctx.fillStyle = 'rgba(27,16,48,0.6)';
  ctx.fillRect(0, 0, 64, 1.5);
  ctx.fillRect(0, 31.25, 64, 1.5);
  const g = ctx.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, 'rgba(27,16,48,0.35)');
  g.addColorStop(0.12, 'rgba(0,0,0,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.18)');
  g.addColorStop(0.9, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(27,16,48,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return canvasTexture(c, { aniso });
}

/**
 * Painted cartoon grass (multiplied by the terrain/verge vertex colours, so it stays near
 * white): soft brush dabs plus little V-shaped blade tufts.
 */
export function grassTexture(aniso) {
  const W = 512;
  const c = makeCanvas(W, W);
  const ctx = c.getContext('2d');
  const rand = prng(99);
  ctx.fillStyle = '#f1f8e6';
  ctx.fillRect(0, 0, W, W);
  // big soft brush dabs (mow stripes feel); low contrast so it never reads as noise
  for (let i = 0; i < 46; i++) {
    const x = rand() * W;
    const y = rand() * W;
    const r = 30 + rand() * 70;
    const light = rand() < 0.55;
    const rot = rand() * 3;
    for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) {
      ctx.beginPath();
      ctx.ellipse(x + ox, y + oy, r, r * 0.6, rot, 0, Math.PI * 2);
      ctx.fillStyle = light ? 'rgba(255,255,240,0.16)' : 'rgba(150,190,120,0.12)';
      ctx.fill();
    }
  }
  // sparse chunky blade tufts (3 blades each), soft colours
  ctx.lineCap = 'round';
  for (let i = 0; i < 160; i++) {
    const x = 10 + rand() * (W - 20);
    const y = 14 + rand() * (W - 28);
    const l = 7 + rand() * 6;
    const dark = rand() < 0.7;
    ctx.strokeStyle = dark ? 'rgba(80,140,50,0.32)' : 'rgba(255,255,235,0.4)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(x - l * 0.55, y - l);
    ctx.lineTo(x, y);
    ctx.lineTo(x + l * 0.55, y - l);
    ctx.moveTo(x, y - l * 1.15);
    ctx.lineTo(x, y);
    ctx.stroke();
  }
  return canvasTexture(c, { aniso });
}

/** Crowd texture for the grandstand: rows of colourful dots on dark seats. */
export function crowdTexture() {
  const W = 256;
  const H = 64;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const rand = prng(5);
  ctx.fillStyle = '#2a2f3a';
  ctx.fillRect(0, 0, W, H);
  const cols = ['#e8304a', '#ffd23f', '#3fbf4a', '#2fb8e0', '#ffffff', '#ff7a1a', '#8a5cf6', '#f2c9a0', '#222'];
  for (let row = 0; row < 8; row++) {
    for (let x = 2; x < W; x += 5) {
      if (rand() < 0.18) continue;
      ctx.fillStyle = cols[(rand() * cols.length) | 0];
      ctx.fillRect(x + rand() * 1.5, row * 8 + 2, 3, 3);
      ctx.fillStyle = '#e8c4a0';
      ctx.fillRect(x + 0.5, row * 8, 2, 2);
    }
  }
  return canvasTexture(c, { aniso: 1 });
}
