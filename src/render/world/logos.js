// ORIGINAL parody meme-coin logos painted on canvas (no real coin logos).
// drawCoinLogo(ctx, coinOrId, cx, cy, r) paints a round coin badge; bannerAtlas() builds a
// single texture with one 4:1 sponsor banner per row (8 coins + "BURN & EARN").
import { COINS, coinById } from '../../sim/liveries.js';
import { makeCanvas, canvasTexture } from './textures.js';

export const BRAND = { id: 'BURNEARN', ticker: 'BURN & EARN', name: 'Burn & Earn', color: '#14161f', accent: '#ff5a1f', glyph: 'brand' };

const TAGLINES = {
  PEPU: 'HOP HOP HOORAY',
  DOGO: 'GOOD BOY GAINS',
  MOONCAT: 'NINE LIVES TO THE MOON',
  BURNZ: 'FEEL THE BURN',
  HODLR: 'DIAMOND PAWS ONLY',
  GMOON: 'GM GM GM',
  FROGZ: 'LONG LIVE THE KING',
  LAMBRO: 'WEN LAMBO? NOW.',
  BURNEARN: 'RACE  ·  BURN  ·  EARN',
};

function circle(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function frogFace(ctx, x, y, r, skin, dark) {
  circle(ctx, x - r * 0.42, y - r * 0.38, r * 0.34, skin);
  circle(ctx, x + r * 0.42, y - r * 0.38, r * 0.34, skin);
  ctx.beginPath();
  ctx.ellipse(x, y + r * 0.05, r * 0.82, r * 0.6, 0, 0, Math.PI * 2);
  ctx.fillStyle = skin;
  ctx.fill();
  for (const s of [-1, 1]) {
    circle(ctx, x + s * r * 0.42, y - r * 0.4, r * 0.22, '#fff');
    circle(ctx, x + s * r * 0.38, y - r * 0.38, r * 0.11, '#111');
  }
  ctx.strokeStyle = dark;
  ctx.lineWidth = r * 0.08;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(x, y + r * 0.02, r * 0.5, 0.2 * Math.PI, 0.8 * Math.PI);
  ctx.stroke();
  circle(ctx, x - r * 0.48, y + r * 0.18, r * 0.09, 'rgba(255,120,120,0.6)');
  circle(ctx, x + r * 0.48, y + r * 0.18, r * 0.09, 'rgba(255,120,120,0.6)');
}

function flame(ctx, x, y, r, outer, inner) {
  const f = (s, col) => {
    ctx.beginPath();
    ctx.moveTo(x, y - r * s);
    ctx.bezierCurveTo(x + r * 0.2 * s, y - r * 0.5 * s, x + r * 0.75 * s, y - r * 0.2 * s, x + r * 0.6 * s, y + r * 0.35 * s);
    ctx.bezierCurveTo(x + r * 0.5 * s, y + r * 0.8 * s, x - r * 0.5 * s, y + r * 0.8 * s, x - r * 0.6 * s, y + r * 0.35 * s);
    ctx.bezierCurveTo(x - r * 0.7 * s, y - r * 0.05 * s, x - r * 0.3 * s, y - r * 0.2 * s, x, y - r * s);
    ctx.fillStyle = col;
    ctx.fill();
  };
  f(0.95, outer);
  ctx.save();
  ctx.translate(0, r * 0.22);
  f(0.55, inner);
  ctx.restore();
}

/** Paint the glyph of a coin centred at (x, y) inside radius r. */
export function drawGlyph(ctx, glyph, x, y, r, coin) {
  const c1 = coin.color;
  const c2 = coin.accent;
  ctx.save();
  switch (glyph) {
    case 'frog':
      frogFace(ctx, x, y + r * 0.08, r * 0.9, '#5fd35a', '#1d5e24');
      break;
    case 'frog-crown': {
      frogFace(ctx, x, y + r * 0.2, r * 0.78, '#8fd85a', '#2d5e14');
      ctx.beginPath();
      const cy = y - r * 0.52;
      ctx.moveTo(x - r * 0.5, cy + r * 0.22);
      ctx.lineTo(x - r * 0.55, cy - r * 0.25);
      ctx.lineTo(x - r * 0.25, cy);
      ctx.lineTo(x, cy - r * 0.38);
      ctx.lineTo(x + r * 0.25, cy);
      ctx.lineTo(x + r * 0.55, cy - r * 0.25);
      ctx.lineTo(x + r * 0.5, cy + r * 0.22);
      ctx.closePath();
      ctx.fillStyle = '#f5c842';
      ctx.fill();
      circle(ctx, x, cy - r * 0.02, r * 0.07, '#e8304a');
      break;
    }
    case 'dog': {
      // floppy ears, round head, big nose, tongue
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(x + s * r * 0.62, y - r * 0.05, r * 0.24, r * 0.5, s * 0.35, 0, Math.PI * 2);
        ctx.fillStyle = '#8a5a22';
        ctx.fill();
      }
      circle(ctx, x, y, r * 0.66, '#f4c46a');
      ctx.beginPath();
      ctx.ellipse(x, y + r * 0.25, r * 0.38, r * 0.28, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#fff1d6';
      ctx.fill();
      circle(ctx, x - r * 0.24, y - r * 0.16, r * 0.09, '#111');
      circle(ctx, x + r * 0.24, y - r * 0.16, r * 0.09, '#111');
      ctx.beginPath();
      ctx.ellipse(x, y + r * 0.12, r * 0.14, r * 0.1, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#222';
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(x + r * 0.05, y + r * 0.42, r * 0.09, r * 0.13, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#ff7a8a';
      ctx.fill();
      break;
    }
    case 'cat-moon': {
      // crescent moon with cat ears and a sleepy face
      circle(ctx, x, y, r * 0.72, '#f5e663');
      ctx.globalCompositeOperation = 'destination-out';
      circle(ctx, x + r * 0.36, y - r * 0.18, r * 0.6, '#000');
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#f5e663';
      ctx.beginPath();
      ctx.moveTo(x - r * 0.62, y - r * 0.3);
      ctx.lineTo(x - r * 0.68, y - r * 0.85);
      ctx.lineTo(x - r * 0.3, y - r * 0.6);
      ctx.fill();
      ctx.strokeStyle = '#3a2a6a';
      ctx.lineWidth = r * 0.06;
      ctx.beginPath();
      ctx.arc(x - r * 0.42, y - r * 0.05, r * 0.08, 0, Math.PI);
      ctx.stroke();
      circle(ctx, x + r * 0.55, y - r * 0.55, r * 0.05, '#fff');
      circle(ctx, x + r * 0.7, y + r * 0.1, r * 0.04, '#fff');
      break;
    }
    case 'flame':
      flame(ctx, x, y, r * 0.85, '#ff5a1f', '#ffd23f');
      break;
    case 'diamond-hands': {
      ctx.beginPath();
      ctx.moveTo(x - r * 0.6, y - r * 0.2);
      ctx.lineTo(x - r * 0.3, y - r * 0.55);
      ctx.lineTo(x + r * 0.3, y - r * 0.55);
      ctx.lineTo(x + r * 0.6, y - r * 0.2);
      ctx.lineTo(x, y + r * 0.65);
      ctx.closePath();
      ctx.fillStyle = '#bff3ff';
      ctx.fill();
      ctx.strokeStyle = '#0b3a5c';
      ctx.lineWidth = r * 0.05;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - r * 0.6, y - r * 0.2);
      ctx.lineTo(x + r * 0.6, y - r * 0.2);
      ctx.moveTo(x - r * 0.15, y - r * 0.55);
      ctx.lineTo(x - r * 0.25, y - r * 0.2);
      ctx.lineTo(x, y + r * 0.65);
      ctx.lineTo(x + r * 0.25, y - r * 0.2);
      ctx.lineTo(x + r * 0.15, y - r * 0.55);
      ctx.stroke();
      break;
    }
    case 'moon': {
      circle(ctx, x, y, r * 0.7, '#f2f2f2');
      circle(ctx, x - r * 0.25, y - r * 0.2, r * 0.14, '#d4d4dc');
      circle(ctx, x + r * 0.3, y + r * 0.1, r * 0.1, '#d4d4dc');
      circle(ctx, x - r * 0.05, y + r * 0.35, r * 0.08, '#d4d4dc');
      ctx.fillStyle = '#2a2a3a';
      ctx.font = `900 ${Math.round(r * 0.5)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('gm', x, y + r * 0.02);
      break;
    }
    case 'rocket': {
      ctx.translate(x, y);
      ctx.rotate(-Math.PI / 4);
      flame(ctx, 0, r * 0.62, r * 0.3, '#ff7a1a', '#ffd23f');
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.75);
      ctx.bezierCurveTo(r * 0.3, -r * 0.45, r * 0.28, r * 0.2, r * 0.2, r * 0.42);
      ctx.lineTo(-r * 0.2, r * 0.42);
      ctx.bezierCurveTo(-r * 0.28, r * 0.2, -r * 0.3, -r * 0.45, 0, -r * 0.75);
      ctx.fillStyle = '#f2f2f2';
      ctx.fill();
      for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * r * 0.2, r * 0.1);
        ctx.lineTo(s * r * 0.42, r * 0.5);
        ctx.lineTo(s * r * 0.2, r * 0.42);
        ctx.fillStyle = '#e8304a';
        ctx.fill();
      }
      circle(ctx, 0, -r * 0.2, r * 0.11, '#2fb8e0');
      break;
    }
    case 'brand':
      flame(ctx, x, y, r * 0.85, '#ff5a1f', '#ffd23f');
      ctx.fillStyle = '#14161f';
      ctx.font = `900 ${Math.round(r * 0.55)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('B&E', x, y + r * 0.3);
      break;
    default:
      ctx.fillStyle = c2;
      ctx.font = `900 ${Math.round(r)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText((coin.name || '?')[0], x, y);
  }
  ctx.restore();
  void c1;
}

/** Round coin badge: rim, face in the coin colour and the glyph. */
export function drawCoinLogo(ctx, coinOrId, cx, cy, r) {
  const coin = typeof coinOrId === 'string' ? (coinOrId === BRAND.id ? BRAND : coinById(coinOrId)) : coinOrId;
  circle(ctx, cx, cy, r, coin.accent);
  const g = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.3, r * 0.1, cx, cy, r * 0.9);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.15, coin.color);
  g.addColorStop(1, coin.color);
  circle(ctx, cx, cy, r * 0.86, g);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = r * 0.04;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
  ctx.stroke();
  drawGlyph(ctx, coin.glyph, cx, cy, r * 0.72, coin);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function fitText(ctx, text, maxW, size, weight = 900) {
  let s = size;
  do {
    ctx.font = `${weight} ${s}px system-ui, 'Segoe UI', Roboto, sans-serif`;
    if (ctx.measureText(text).width <= maxW) break;
    s -= 2;
  } while (s > 8);
  return s;
}

/** Paint one 4:1 banner into ctx at (0, y0) with size W x H. */
export function paintBanner(ctx, coin, y0, W, H) {
  const brand = coin.id === BRAND.id;
  const bg = ctx.createLinearGradient(0, y0, 0, y0 + H);
  if (brand) {
    bg.addColorStop(0, '#1d2030');
    bg.addColorStop(1, '#0b0d14');
  } else {
    bg.addColorStop(0, coin.color);
    bg.addColorStop(1, coin.accent);
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, y0, W, H);
  // diagonal speed stripes
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, y0, W, H);
  ctx.clip();
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (let x = -H; x < W; x += 46) {
    ctx.beginPath();
    ctx.moveTo(x, y0 + H);
    ctx.lineTo(x + 18, y0 + H);
    ctx.lineTo(x + 18 + H, y0);
    ctx.lineTo(x + H, y0);
    ctx.fill();
  }
  ctx.restore();
  // white rounded panel for the text
  const px = H * 1.02;
  roundRect(ctx, px, y0 + H * 0.12, W - px - H * 0.12, H * 0.76, H * 0.12);
  ctx.fillStyle = brand ? '#ff5a1f' : 'rgba(255,255,255,0.94)';
  ctx.fill();
  drawCoinLogo(ctx, coin, H * 0.52, y0 + H * 0.5, H * 0.42);
  const text = brand ? 'BURN & EARN' : coin.ticker;
  ctx.fillStyle = brand ? '#fff' : coin.accent === '#f5e663' ? '#3a2a6a' : coin.accent;
  if (coin.id === 'GMOON') ctx.fillStyle = '#2a2a3a';
  const tw = W - px - H * 0.4;
  const size = fitText(ctx, text, tw, Math.round(H * 0.44));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const tx = px + (W - px - H * 0.12) / 2;
  ctx.fillText(text, tx, y0 + H * 0.12 + H * 0.76 * 0.56 + size * 0.1);
  const tag = TAGLINES[coin.id] || coin.name.toUpperCase();
  fitText(ctx, tag, tw, Math.round(H * 0.15), 700);
  ctx.fillStyle = brand ? '#14161f' : '#333';
  ctx.fillText(tag, tx, y0 + H * 0.8);
}

let _atlas = null;
/**
 * Shared banner atlas: rows = [...COINS, BRAND]. Returns {texture, rows, uv(id) -> {v0, v1}}.
 * v0 = bottom edge, v1 = top edge in texture space (flipY default).
 */
export function bannerAtlas(aniso = 4) {
  if (_atlas) return _atlas;
  const list = [...COINS, BRAND];
  const W = 512;
  const H = 128;
  const ROWS = 16; // power-of-two height
  const c = makeCanvas(W, H * ROWS);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#111';
  ctx.fillRect(0, 0, W, H * ROWS);
  const rows = {};
  list.forEach((coin, k) => {
    paintBanner(ctx, coin, k * H, W, H);
    // texture v runs bottom->top with flipY, so row k occupies [1-(k+1)/R, 1-k/R]
    rows[coin.id] = { v0: 1 - (k + 1) / ROWS + 0.5 / (H * ROWS), v1: 1 - k / ROWS - 0.5 / (H * ROWS) };
  });
  const texture = canvasTexture(c, { repeat: false, aniso });
  _atlas = { texture, rows, uv: (id) => rows[id] || rows[COINS[0].id], canvas: c };
  return _atlas;
}
