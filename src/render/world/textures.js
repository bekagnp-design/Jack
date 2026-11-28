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
 * Asphalt: u across the road (0 = left edge, 1 = right edge), v along the lap.
 * Subtle aggregate noise, a darker rubbered racing groove and white edge lines.
 */
export function asphaltTexture(aniso) {
  const W = 256;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const rand = prng(1234);
  ctx.fillStyle = '#4a4c51';
  ctx.fillRect(0, 0, W, H);
  // low-frequency blotches (patch repairs, wear)
  for (let i = 0; i < 40; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 8 + rand() * 30;
    const g = rand() < 0.5 ? 60 : 88;
    const grd = ctx.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, `rgba(${g},${g},${g + 3},0.18)`);
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd;
    for (const ox of [-W, 0, W]) for (const oy of [-H, 0, H]) {
      ctx.save();
      ctx.translate(ox, oy);
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
      ctx.restore();
    }
  }
  speckle(ctx, W, H, 9000, rand, 0.35, 125, 35, 1);
  speckle(ctx, W, H, 600, rand, 0.25, 150, 25, 2);
  // rubbered racing groove: darker band slightly off-centre on both sides
  const groove = ctx.createLinearGradient(0, 0, W, 0);
  groove.addColorStop(0.0, 'rgba(0,0,0,0)');
  groove.addColorStop(0.25, 'rgba(20,20,24,0.18)');
  groove.addColorStop(0.5, 'rgba(20,20,24,0.10)');
  groove.addColorStop(0.75, 'rgba(20,20,24,0.18)');
  groove.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = groove;
  ctx.fillRect(0, 0, W, H);
  // white edge lines (~16 cm on a 12 m road)
  ctx.fillStyle = 'rgba(235,235,230,0.92)';
  ctx.fillRect(4, 0, 4, H);
  ctx.fillRect(W - 8, 0, 4, H);
  // slight dirt at the very edges
  const edge = ctx.createLinearGradient(0, 0, W, 0);
  edge.addColorStop(0, 'rgba(70,60,40,0.35)');
  edge.addColorStop(0.03, 'rgba(70,60,40,0)');
  edge.addColorStop(0.97, 'rgba(70,60,40,0)');
  edge.addColorStop(1, 'rgba(70,60,40,0.35)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, W, H);
  return canvasTexture(c, { aniso });
}

/** Red/white kerb stripes along v, with a raised-edge shading across u. */
export function kerbTexture(aniso) {
  const c = makeCanvas(64, 64);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#d42a2a';
  ctx.fillRect(0, 0, 64, 32);
  ctx.fillStyle = '#f2f2ee';
  ctx.fillRect(0, 32, 64, 32);
  const g = ctx.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.25)');
  g.addColorStop(0.2, 'rgba(0,0,0,0)');
  g.addColorStop(0.8, 'rgba(255,255,255,0.08)');
  g.addColorStop(1, 'rgba(0,0,0,0.3)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const rand = prng(77);
  speckle(ctx, 64, 64, 300, rand, 0.15, 255, 0, 1);
  return canvasTexture(c, { aniso });
}

/** Tileable grass (used by verge and terrain, tinted by vertex colours). */
export function grassTexture(aniso) {
  const W = 256;
  const c = makeCanvas(W, W);
  const ctx = c.getContext('2d');
  const rand = prng(99);
  ctx.fillStyle = '#d8e8c8';
  ctx.fillRect(0, 0, W, W);
  for (let i = 0; i < 70; i++) {
    const x = rand() * W;
    const y = rand() * W;
    const r = 10 + rand() * 40;
    const light = rand() < 0.5;
    const grd = ctx.createRadialGradient(x, y, 0, x, y, r);
    grd.addColorStop(0, light ? 'rgba(255,255,230,0.18)' : 'rgba(60,80,30,0.16)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grd;
    for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) ctx.fillRect(x - r + ox, y - r + oy, r * 2, r * 2);
  }
  // blades
  for (let i = 0; i < 5000; i++) {
    const x = rand() * W;
    const y = rand() * W;
    const l = 2 + rand() * 4;
    const v = rand();
    ctx.strokeStyle = v < 0.5 ? `rgba(40,70,20,${0.25 + rand() * 0.3})` : `rgba(240,255,210,${0.15 + rand() * 0.25})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (rand() - 0.5) * 2, y - l);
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
