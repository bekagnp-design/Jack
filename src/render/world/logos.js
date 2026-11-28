// ORIGINAL parody meme-coin logos painted on canvas (no real coin logos).
// drawCoinLogo(ctx, coinOrId, cx, cy, r) paints a round coin badge; bannerAtlas() builds a
// single texture with one 4:1 sponsor banner per row (8 coins + "BURN & EARN").
import { COINS, coinById } from '../../sim/liveries.js';
import { makeCanvas, canvasTexture } from './textures.js';

export const BRAND = { id: 'BURNEARN', ticker: 'BURN & EARN', name: 'Burn & Earn', color: '#14161f', accent: '#ff5a1f', glyph: 'brand' };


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

// Round 3 readability (ROUND3.md 7.3): one short word per board (<= 6 characters), letters
// >= 55% of the board height, an ink stroke >= 6% of the letter height and one approved
// contrast pair per board (ROUND3.md 6.4). No taglines, no small print.
const INK = '#1b1030';
const PAPER = '#fffaf0';
const BOARD_STYLE = {
  PEPU: { bg: '#2fd35a', fg: INK },
  DOGO: { bg: '#ffd23f', fg: INK },
  MOONCAT: { bg: '#3a3cff', fg: '#ffffff' },
  BURNZ: { bg: '#ff9f1c', fg: INK },
  HODLR: { bg: '#61f3ff', fg: INK },
  GMOON: { bg: INK, fg: PAPER },
  FROGZ: { bg: '#ffd23f', fg: INK },
  LAMBRO: { bg: '#c81e3a', fg: '#ffffff' },
  BURNEARN: { bg: INK, fg: '#ffd23f', word: 'BURN!' },
  START: { bg: INK, fg: PAPER, word: 'START', checker: true },
  FINISH: { bg: INK, fg: PAPER, word: 'FINISH', checker: true },
  GO: { bg: '#2fd35a', fg: INK, word: 'GO!' },
};

/** Board word for a coin: its ticker if it fits in 6 characters, else the ticker without "$". */
export function boardWord(coin) {
  const st = BOARD_STYLE[coin.id];
  if (st?.word) return st.word;
  const t = coin.ticker || coin.id;
  return t.length <= 6 ? t : t.replace('$', '').slice(0, 6);
}

/**
 * Big bold word: letters `cap` px tall (cap height), horizontally condensed to fit maxW,
 * ink stroke under the fill (visible stroke = strokeFrac of the letter height).
 */
export function boldWord(ctx, text, cx, cy, maxW, cap, fg, { ink = INK, strokeFrac = 0.08, shadow = true } = {}) {
  const size = Math.round(cap / 0.72);
  ctx.save();
  ctx.font = `900 ${size}px 'Arial Black', 'Segoe UI Black', system-ui, 'Segoe UI', Roboto, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const w = ctx.measureText(text).width + cap * strokeFrac * 2;
  const sx = Math.min(1, maxW / Math.max(1, w));
  ctx.translate(cx, cy + cap / 2);
  ctx.scale(sx, 1);
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  if (shadow) {
    ctx.fillStyle = ink;
    ctx.strokeStyle = ink;
    ctx.lineWidth = cap * strokeFrac * 2;
    ctx.strokeText(text, 0, cap * 0.07);
    ctx.fillText(text, 0, cap * 0.07);
  }
  ctx.strokeStyle = ink;
  ctx.lineWidth = cap * strokeFrac * 2;
  ctx.strokeText(text, 0, 0);
  ctx.fillStyle = fg;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function checkerStrip(ctx, x0, y0, w, h, n) {
  const s = h / n;
  for (let r = 0; r < n; r++)
    for (let x = 0, k = 0; x < w; x += s, k++) {
      ctx.fillStyle = (k + r) % 2 ? INK : PAPER;
      ctx.fillRect(x0 + x, y0 + r * s, Math.min(s, w - x), s);
    }
}

/** Paint one 4:1 board into ctx at (x0, y0) with size W x H. */
export function paintBanner(ctx, coin, y0, W, H, x0 = 0) {
  const st = BOARD_STYLE[coin.id] || { bg: INK, fg: PAPER };
  ctx.save();
  ctx.beginPath();
  ctx.rect(x0, y0, W, H);
  ctx.clip();
  ctx.fillStyle = st.bg;
  ctx.fillRect(x0, y0, W, H);
  const bw = Math.round(H * 0.06); // ink frame
  let tx0 = x0 + bw * 2;
  let tx1 = x0 + W - bw * 2;
  if (st.checker) {
    checkerStrip(ctx, x0, y0, H * 0.5, H, 4);
    checkerStrip(ctx, x0 + W - H * 0.5, y0, H * 0.5, H, 4);
    tx0 = x0 + H * 0.55;
    tx1 = x0 + W - H * 0.55;
  } else if (coin.glyph) {
    // coin badge on the left with an ink ring
    const r = H * 0.4;
    const cx = x0 + bw + H * 0.5;
    const cy = y0 + H / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r + H * 0.045, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    drawCoinLogo(ctx, coin, cx, cy, r);
    tx0 = x0 + bw + H * 0.98;
  }
  // subtle top sheen + bottom shade (flat cartoon, no gradients on the letters)
  ctx.fillStyle = 'rgba(255,255,255,0.10)';
  ctx.fillRect(x0, y0, W, H * 0.18);
  ctx.fillStyle = 'rgba(27,16,48,0.12)';
  ctx.fillRect(x0, y0 + H * 0.84, W, H * 0.16);
  const word = boardWord(coin);
  const cap = H * 0.6;
  boldWord(ctx, word, (tx0 + tx1) / 2, y0 + H / 2, tx1 - tx0, cap, st.fg, { strokeFrac: 0.075 });
  ctx.lineWidth = bw * 2;
  ctx.strokeStyle = INK;
  ctx.strokeRect(x0, y0, W, H);
  ctx.restore();
}

let _atlas = null;
/**
 * Shared board atlas, 1024 x 1024, 2 columns x 8 rows of 512 x 128 cells (>= 512 x 128 per
 * 4 x 1 m board): [...COINS, BRAND, START, FINISH, GO]. Returns {texture, rows, uv(id) ->
 * {u0, u1, v0, v1}} (v0 = bottom, v1 = top in flipY texture space).
 */
export function bannerAtlas(aniso = 4) {
  if (_atlas) return _atlas;
  const list = [...COINS, BRAND, { id: 'START' }, { id: 'FINISH' }, { id: 'GO' }];
  const S = 1024;
  const W = 512;
  const H = 128;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, S, S);
  const rows = {};
  const pad = 1.5;
  list.forEach((coin, k) => {
    const x = (k % 2) * W;
    const y = Math.floor(k / 2) * H;
    paintBanner(ctx, coin, y, W, H, x);
    rows[coin.id] = { u0: (x + pad) / S, u1: (x + W - pad) / S, v0: 1 - (y + H - pad) / S, v1: 1 - (y + pad) / S };
  });
  const texture = canvasTexture(c, { repeat: false, aniso });
  _atlas = { texture, rows, uv: (id) => rows[id] || rows[COINS[0].id], canvas: c };
  return _atlas;
}
