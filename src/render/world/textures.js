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
 * Violet-grey (ART palette road #5d5a6b) with soft painted blotches, a few chunky light
 * pebbles, cream edge lines and a dashed centre line.
 */
export function asphaltTexture(aniso) {
  const W = 256;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const rand = prng(1234);
  ctx.fillStyle = '#5d5a6b';
  ctx.fillRect(0, 0, W, H);
  // big soft painted blotches (two tones), wrapped so the tile repeats
  for (let i = 0; i < 26; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 14 + rand() * 34;
    const light = rand() < 0.5;
    for (const ox of [-W, 0, W]) for (const oy of [-H, 0, H]) {
      ctx.beginPath();
      ctx.ellipse(x + ox, y + oy, r, r * (0.5 + rand() * 0.4), rand() * 3, 0, Math.PI * 2);
      ctx.fillStyle = light ? 'rgba(122,118,142,0.12)' : 'rgba(64,60,80,0.12)';
      ctx.fill();
    }
  }
  // chunky cartoon pebbles
  for (let i = 0; i < 170; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 0.8 + rand() * 1.6;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = rand() < 0.6 ? 'rgba(150,146,172,0.55)' : 'rgba(48,44,62,0.5)';
    ctx.fill();
  }
  // darker racing groove
  const groove = ctx.createLinearGradient(0, 0, W, 0);
  groove.addColorStop(0.0, 'rgba(0,0,0,0)');
  groove.addColorStop(0.3, 'rgba(40,34,60,0.14)');
  groove.addColorStop(0.5, 'rgba(40,34,60,0.04)');
  groove.addColorStop(0.7, 'rgba(40,34,60,0.14)');
  groove.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = groove;
  ctx.fillRect(0, 0, W, H);
  // cream edge lines with an ink rim
  ctx.fillStyle = '#2a2140';
  ctx.fillRect(2, 0, 9, H);
  ctx.fillRect(W - 11, 0, 9, H);
  ctx.fillStyle = '#fff6d8';
  ctx.fillRect(3, 0, 7, H);
  ctx.fillRect(W - 10, 0, 7, H);
  // dashed centre line (2 dashes per 12 m tile)
  ctx.fillStyle = 'rgba(255,246,216,0.85)';
  for (const y0 of [20, 148]) ctx.fillRect(W / 2 - 3, y0, 6, 70);
  return canvasTexture(c, { aniso });
}

/** Bright red/white kerb stripes along v (ART kerbA/kerbB), ink seams, raised-edge shading. */
export function kerbTexture(aniso) {
  const c = makeCanvas(64, 64);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ff3b3b';
  ctx.fillRect(0, 0, 64, 32);
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0, 32, 64, 32);
  ctx.fillStyle = 'rgba(27,16,48,0.55)';
  ctx.fillRect(0, 0, 64, 2);
  ctx.fillRect(0, 31, 64, 2);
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
  const W = 256;
  const c = makeCanvas(W, W);
  const ctx = c.getContext('2d');
  const rand = prng(99);
  ctx.fillStyle = '#f1f8e6';
  ctx.fillRect(0, 0, W, W);
  for (let i = 0; i < 40; i++) {
    const x = rand() * W;
    const y = rand() * W;
    const r = 14 + rand() * 30;
    const light = rand() < 0.55;
    for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) {
      ctx.beginPath();
      ctx.ellipse(x + ox, y + oy, r, r * 0.6, rand() * 3, 0, Math.PI * 2);
      ctx.fillStyle = light ? 'rgba(255,255,240,0.22)' : 'rgba(150,190,120,0.16)';
      ctx.fill();
    }
  }
  ctx.lineCap = 'round';
  for (let i = 0; i < 520; i++) {
    const x = 4 + rand() * (W - 8);
    const y = 6 + rand() * (W - 12);
    const l = 3 + rand() * 4;
    ctx.strokeStyle = rand() < 0.65 ? 'rgba(70,130,40,0.45)' : 'rgba(255,255,235,0.6)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x - l * 0.5, y - l);
    ctx.lineTo(x, y);
    ctx.lineTo(x + l * 0.5, y - l);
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
