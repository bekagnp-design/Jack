// Crypto City Night canvas textures (all procedural, <= 1024 px):
//   wetAsphaltTexture  dark violet asphalt with glossy puddle patches + yellow lane lines
//   cityKerbTexture    hot-pink / cyan kerb stripes
//   pavementTexture    sidewalk / plaza tiles (greyscale-ish, tinted by vertex colour)
//   signAtlas()        neon signs: 12 text signs (512x128 cells) + 16 icons (128x128 cells)
//   tapeTexture()      LED ticker-tape text (parody coins only)
import * as THREE from 'three';
import { makeCanvas, canvasTexture } from '../../textures.js';
import { prng } from '../../noise.js';
import { themePalette } from '../../../toon.js';

const P = themePalette('city');
const FONT = '"Arial Black", "Impact", "Helvetica Neue", Arial, sans-serif';

export function wetAsphaltTexture(aniso = 4) {
  const W = 256;
  const H = 512;
  // painted in 256 x 512 units onto 1024 x 1024 (crisp markings across the road)
  const c = makeCanvas(W * 4, H * 2);
  const ctx = c.getContext('2d');
  ctx.scale(4, 2);
  const r = prng(4242);
  ctx.fillStyle = P.road;
  ctx.fillRect(0, 0, W, H);
  // glossy wet patches (lighter violet-blue), wrapped vertically
  for (let i = 0; i < 22; i++) {
    const x = 20 + r() * (W - 40);
    const y = r() * H;
    const rx = 10 + r() * 36;
    const ry = rx * (1.5 + r() * 2);
    for (const oy of [-H, 0, H]) {
      const g = ctx.createRadialGradient(x, y + oy, 1, x, y + oy, Math.max(rx, ry));
      g.addColorStop(0, 'rgba(84,74,150,0.55)');
      g.addColorStop(0.6, 'rgba(70,60,130,0.3)');
      g.addColorStop(1, 'rgba(58,52,102,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(x, y + oy, rx, ry, (r() - 0.5) * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // speckle
  // a little soft grit (the old dense 1-px speckle shimmered into noise at chase distance)
  for (let i = 0; i < 220; i++) {
    ctx.fillStyle = r() < 0.5 ? 'rgba(10,6,24,0.22)' : 'rgba(120,110,180,0.14)';
    ctx.beginPath();
    ctx.ellipse(r() * W, r() * H, 0.8 + r() * 1.2, 1.2 + r() * 1.6, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // edge lines (cream), dashed yellow centre line
  ctx.fillStyle = '#e9e2ff';
  ctx.fillRect(7, 0, 6, H);
  ctx.fillRect(W - 13, 0, 6, H);
  ctx.fillStyle = P.roadLine;
  for (let y = 0; y < H; y += 128) ctx.fillRect(W / 2 - 4, y + 10, 8, 70);
  // faint lane dashes at the quarter points (two lanes each way look busier, more "city")
  ctx.fillStyle = 'rgba(233,226,255,0.55)';
  for (const x of [W * 0.27, W * 0.73]) for (let y = 0; y < H; y += 128) ctx.fillRect(x - 2, y + 74, 4, 36);
  return canvasTexture(c, { aniso });
}

export function cityKerbTexture(aniso = 4) {
  const c = makeCanvas(64, 128);
  const ctx = c.getContext('2d');
  ctx.fillStyle = P.kerbA;
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = P.kerbB;
  ctx.fillRect(0, 64, 64, 64);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(0, 0, 64, 6);
  ctx.fillRect(0, 64, 64, 6);
  return canvasTexture(c, { aniso });
}

/** Light tiles with dark grout; tinted per vertex. `big` = plaza slabs. */
export function pavementTexture(aniso = 4, { big = false, seed = 7 } = {}) {
  const S = 256;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const r = prng(seed);
  ctx.fillStyle = '#8a86a6';
  ctx.fillRect(0, 0, S, S);
  const n = big ? 4 : 8;
  const t = S / n;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      const v = 180 + Math.floor(r() * 50);
      ctx.fillStyle = `rgb(${v - 10},${v - 14},${v})`;
      ctx.fillRect(i * t + 2, j * t + 2, t - 4, t - 4);
      if (r() < 0.25) {
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(i * t + 4, j * t + 4, t * 0.5, 3);
      }
    }
  }
  return canvasTexture(c, { aniso });
}

// ---------------------------------------------------------------------------------------
// Neon sign atlas
export const SIGN_TEXTS = [
  { id: 'HODL', text: 'HODL!', color: P.neonPink },
  { id: 'GM', text: 'GM', color: P.neonGold },
  { id: 'WAGMI', text: 'WAGMI', color: P.neonCyan },
  { id: 'MOON', text: 'MOON!', color: '#b48cff' },
  { id: 'LAMBO', text: 'LAMBO', color: P.neonLime },
  { id: 'BURN', text: 'BURN!', color: '#ff6a2b' },
  { id: 'PEPU', text: 'PEPU', color: '#5cff6a' },
  { id: 'DOGO', text: 'DOGO', color: P.neonGold },
  { id: 'MOONCAT', text: 'MCAT', color: P.neonPink },
  { id: 'PUMP', text: 'PUMP!', color: P.neonCyan },
  { id: 'HODLR', text: 'PAWS', color: '#8cf4ff' },
  { id: 'FROGZ', text: 'FROGZ', color: P.neonLime },
];
export const SIGN_ICONS = ['rocket', 'moon', 'diamond', 'flame', 'frog', 'dog', 'cat', 'coin', 'arrow', 'heart', 'bolt', 'star', 'chart', 'lambo', 'paw', 'smile'];

function neonStroke(ctx, color, draw, width = 7) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  // outer glow passes, then the bright tube with a white-hot core
  ctx.shadowColor = color;
  for (const [w, a, blur] of [[width * 3.2, 0.18, 26], [width * 1.8, 0.35, 14]]) {
    ctx.globalAlpha = a;
    ctx.lineWidth = w;
    ctx.shadowBlur = blur;
    draw();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 10;
  ctx.lineWidth = width;
  draw();
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = width * 0.35;
  draw();
  ctx.stroke();
  ctx.restore();
}

// Readable neon lettering (ROUND3.md 7.3): solid letters in the tube colour with a white-hot
// core line and an ink stroke, over a soft glow. Letters fill ~70% of the cell height and
// are condensed (never shrunk) to fit.
function neonText(ctx, text, cx, cy, maxW, size, color) {
  ctx.save();
  const s = Math.round(size * 1.18);
  ctx.font = `900 ${s}px ${FONT}`;
  const w = ctx.measureText(text).width + 20;
  const sx = Math.min(1, maxW / w);
  ctx.translate(cx, cy + s * 0.36);
  ctx.scale(sx, 1);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = 26;
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
  ctx.lineWidth = 12;
  ctx.strokeStyle = '#1b1030';
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = color;
  ctx.fillText(text, 0, 0);
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.strokeText(text, 0, -1);
  ctx.restore();
}

function drawIcon(ctx, kind, x, y, s) {
  // (x, y) centre, s = half size
  const pink = P.neonPink;
  const cyan = P.neonCyan;
  const gold = P.neonGold;
  const lime = P.neonLime;
  const circ = (cx, cy, r) => () => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  };
  const path = (pts, close = true) => () => {
    ctx.beginPath();
    pts.forEach(([px, py], k) => (k ? ctx.lineTo(x + px * s, y + py * s) : ctx.moveTo(x + px * s, y + py * s)));
    if (close) ctx.closePath();
  };
  switch (kind) {
    case 'rocket':
      neonStroke(ctx, cyan, path([[0, -0.85], [0.28, -0.35], [0.28, 0.35], [-0.28, 0.35], [-0.28, -0.35]]));
      neonStroke(ctx, pink, path([[-0.28, 0.1], [-0.55, 0.5], [-0.28, 0.4]], false));
      neonStroke(ctx, pink, path([[0.28, 0.1], [0.55, 0.5], [0.28, 0.4]], false));
      neonStroke(ctx, gold, path([[-0.16, 0.48], [0, 0.85], [0.16, 0.48]], false));
      neonStroke(ctx, cyan, circ(x, y - s * 0.2, s * 0.11));
      break;
    case 'moon':
      neonStroke(ctx, gold, () => {
        ctx.beginPath();
        ctx.arc(x, y, s * 0.7, 0.6, Math.PI * 2 - 0.6);
        ctx.arc(x + s * 0.32, y, s * 0.5, Math.PI * 2 - 1.0, 1.0, true);
        ctx.closePath();
      });
      break;
    case 'diamond':
      neonStroke(ctx, cyan, path([[-0.7, -0.25], [-0.35, -0.65], [0.35, -0.65], [0.7, -0.25], [0, 0.75]]));
      neonStroke(ctx, cyan, path([[-0.7, -0.25], [0.7, -0.25]], false), 4);
      break;
    case 'flame':
      neonStroke(ctx, '#ff6a2b', () => {
        ctx.beginPath();
        ctx.moveTo(x, y - s * 0.85);
        ctx.bezierCurveTo(x + s * 0.7, y - s * 0.2, x + s * 0.6, y + s * 0.75, x, y + s * 0.75);
        ctx.bezierCurveTo(x - s * 0.6, y + s * 0.75, x - s * 0.7, y - s * 0.1, x - s * 0.15, y - s * 0.35);
        ctx.bezierCurveTo(x - s * 0.1, y - s * 0.1, x, y - s * 0.5, x, y - s * 0.85);
      });
      neonStroke(ctx, gold, circ(x, y + s * 0.35, s * 0.22), 5);
      break;
    case 'frog':
      neonStroke(ctx, lime, () => {
        ctx.beginPath();
        ctx.ellipse(x, y + s * 0.15, s * 0.75, s * 0.5, 0, 0, Math.PI * 2);
      });
      neonStroke(ctx, lime, circ(x - s * 0.38, y - s * 0.42, s * 0.24));
      neonStroke(ctx, lime, circ(x + s * 0.38, y - s * 0.42, s * 0.24));
      neonStroke(ctx, pink, () => {
        ctx.beginPath();
        ctx.arc(x, y + s * 0.1, s * 0.38, 0.3, Math.PI - 0.3);
      });
      break;
    case 'dog':
      neonStroke(ctx, gold, path([[-0.6, -0.1], [-0.55, -0.8], [-0.2, -0.45], [0.2, -0.45], [0.55, -0.8], [0.6, -0.1], [0.4, 0.5], [0, 0.7], [-0.4, 0.5]]));
      neonStroke(ctx, gold, circ(x - s * 0.22, y - s * 0.08, s * 0.06), 5);
      neonStroke(ctx, gold, circ(x + s * 0.22, y - s * 0.08, s * 0.06), 5);
      neonStroke(ctx, pink, circ(x, y + s * 0.25, s * 0.1), 5);
      break;
    case 'cat':
      neonStroke(ctx, pink, path([[-0.65, 0.0], [-0.6, -0.8], [-0.2, -0.45], [0.2, -0.45], [0.6, -0.8], [0.65, 0.0], [0.45, 0.55], [-0.45, 0.55]]));
      neonStroke(ctx, cyan, path([[-0.95, 0.15], [-0.4, 0.2]], false), 4);
      neonStroke(ctx, cyan, path([[0.95, 0.15], [0.4, 0.2]], false), 4);
      break;
    case 'coin':
      neonStroke(ctx, gold, circ(x, y, s * 0.75));
      neonStroke(ctx, gold, circ(x, y, s * 0.5), 4);
      neonStroke(ctx, gold, path([[0, -0.3], [0, 0.3]], false), 6);
      break;
    case 'arrow':
      neonStroke(ctx, '#2bff88', path([[-0.75, 0.6], [-0.25, 0.05], [0.05, 0.3], [0.65, -0.45]], false));
      neonStroke(ctx, '#2bff88', path([[0.25, -0.5], [0.7, -0.5], [0.7, -0.05]], false));
      break;
    case 'heart':
      neonStroke(ctx, pink, () => {
        ctx.beginPath();
        ctx.moveTo(x, y + s * 0.7);
        ctx.bezierCurveTo(x - s * 1.1, y - s * 0.05, x - s * 0.45, y - s * 0.95, x, y - s * 0.35);
        ctx.bezierCurveTo(x + s * 0.45, y - s * 0.95, x + s * 1.1, y - s * 0.05, x, y + s * 0.7);
      });
      break;
    case 'bolt':
      neonStroke(ctx, gold, path([[0.15, -0.85], [-0.45, 0.1], [0, 0.1], [-0.15, 0.85], [0.45, -0.15], [0, -0.15]]));
      break;
    case 'star':
      neonStroke(ctx, cyan, () => {
        ctx.beginPath();
        for (let k = 0; k < 10; k++) {
          const a = -Math.PI / 2 + (k * Math.PI) / 5;
          const rr = k % 2 ? s * 0.32 : s * 0.8;
          const px = x + Math.cos(a) * rr;
          const py = y + Math.sin(a) * rr;
          k ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
        }
        ctx.closePath();
      });
      break;
    case 'chart':
      for (let k = 0; k < 4; k++) {
        const up = k !== 1;
        const bx = -0.6 + k * 0.4;
        const h0 = [0.2, 0.0, 0.1, -0.3][k];
        neonStroke(ctx, up ? '#2bff88' : '#ff3864', path([[bx - 0.1, 0.5 - h0 * 0.2], [bx + 0.1, 0.5 - h0 * 0.2], [bx + 0.1, -0.1 - h0], [bx - 0.1, -0.1 - h0]]), 4);
      }
      break;
    case 'lambo':
      neonStroke(ctx, lime, path([[-0.85, 0.25], [-0.75, -0.05], [-0.2, -0.3], [0.4, -0.28], [0.85, 0.05], [0.85, 0.25]]));
      neonStroke(ctx, lime, circ(x - s * 0.45, y + s * 0.3, s * 0.17), 5);
      neonStroke(ctx, lime, circ(x + s * 0.5, y + s * 0.3, s * 0.17), 5);
      break;
    case 'paw':
      neonStroke(ctx, pink, () => {
        ctx.beginPath();
        ctx.ellipse(x, y + s * 0.3, s * 0.38, s * 0.3, 0, 0, Math.PI * 2);
      });
      for (const [px, py] of [[-0.5, -0.15], [-0.18, -0.5], [0.18, -0.5], [0.5, -0.15]]) neonStroke(ctx, pink, circ(x + px * s, y + py * s, s * 0.13), 5);
      break;
    default:
      neonStroke(ctx, gold, circ(x, y, s * 0.7));
      neonStroke(ctx, gold, circ(x - s * 0.25, y - s * 0.15, s * 0.06), 5);
      neonStroke(ctx, gold, circ(x + s * 0.25, y - s * 0.15, s * 0.06), 5);
      neonStroke(ctx, gold, () => {
        ctx.beginPath();
        ctx.arc(x, y + s * 0.05, s * 0.38, 0.4, Math.PI - 0.4);
      });
  }
}

let _signAtlas = null;
/** {texture, text(id) -> {u0,u1,v0,v1,aspect}, icon(kind) -> {...}} (flipY texture space). */
export function signAtlas() {
  if (_signAtlas) return _signAtlas;
  const S = 1024;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, S, S);
  const rects = {};
  const put = (id, x, y, w, h) => {
    rects[id] = { u0: x / S, u1: (x + w) / S, v0: 1 - (y + h) / S, v1: 1 - y / S, aspect: w / h };
  };
  SIGN_TEXTS.forEach((t, k) => {
    const x = (k % 2) * 512;
    const y = Math.floor(k / 2) * 128;
    neonText(ctx, t.text, x + 256, y + 66, 470, 84, t.color);
    put(t.id, x + 2, y + 2, 508, 124);
  });
  SIGN_ICONS.forEach((kind, k) => {
    const x = (k % 8) * 128;
    const y = 768 + Math.floor(k / 8) * 128;
    drawIcon(ctx, kind, x + 64, y + 64, 50);
    put(`icon:${kind}`, x + 2, y + 2, 124, 124);
  });
  const texture = canvasTexture(c, { repeat: false, aniso: 4 });
  _signAtlas = { texture, rects, text: (id) => rects[id] || rects.HODL, icon: (k) => rects[`icon:${k}`] || rects['icon:coin'], canvas: c };
  return _signAtlas;
}

let _tape = null;
/** Ticker tape text (wraps horizontally). u = 1 per 16 tape-heights. */
export function tapeTexture() {
  if (_tape) return _tape;
  const W = 1024;
  const H = 64;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const items = [
    ['PEPU', '+420%', true], ['DOGO', '+69%', true], ['MOONCAT', '-12%', false], ['BURNZ', '+88%', true],
    ['GM', '', true], ['HODLR', '+7%', true], ['FROGZ', '-3%', false], ['LAMBRO', '+1337%', true], ['WAGMI', '', true],
  ];
  ctx.font = `900 40px ${FONT}`;
  ctx.textBaseline = 'middle';
  let x = 8;
  for (const [name, pct, up] of items) {
    ctx.fillStyle = '#ffd76a';
    ctx.fillText(name, x, H / 2 + 2);
    x += ctx.measureText(name).width + 10;
    if (pct) {
      ctx.fillStyle = up ? '#2bff88' : '#ff3864';
      const tri = up ? [[0, 12], [10, -10], [20, 12]] : [[0, -10], [10, 12], [20, -10]];
      ctx.beginPath();
      tri.forEach(([px, py], k) => (k ? ctx.lineTo(x + px, H / 2 + py) : ctx.moveTo(x + px, H / 2 + py)));
      ctx.fill();
      x += 26;
      ctx.fillText(pct, x, H / 2 + 2);
      x += ctx.measureText(pct).width;
    }
    x += 34;
    if (x > W - 40) break;
  }
  const texture = canvasTexture(c, { repeat: true, aniso: 4 });
  texture.wrapT = THREE.ClampToEdgeWrapping;
  _tape = { texture, canvas: c };
  return _tape;
}
