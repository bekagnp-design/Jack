// ORIGINAL coin emblems on trackside boards (no real coin logos): drawCoinLogo(ctx, coinOrId,
// cx, cy, r) paints the shared emblem badge (src/emblems.js); bannerAtlas() builds a single
// texture with one 4:1 sponsor board per row (20 coins + "BURN & EARN" + start/finish/go).
import { COINS, LEGACY_COIN_ALIAS, coinById } from '../../sim/liveries.js';
import { makeCanvas, canvasTexture } from './textures.js';
import { drawEmblem } from '../../emblems.js';

export const BRAND = { id: 'BURNEARN', ticker: 'BURN & EARN', name: 'Burn & Earn', color: '#14161f', accent: '#ff5a1f', glyph: 'brand' };


function circle(ctx, x, y, r, fill) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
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

/** The brand badge (Burn & Earn flame on ink), same ink-rim language as the coin emblems. */
function drawBrandBadge(ctx, cx, cy, r) {
  circle(ctx, cx, cy, r, '#1b1030');
  circle(ctx, cx, cy, r * 0.89, '#ff5a1f');
  circle(ctx, cx, cy, r * 0.75, '#1b1030');
  circle(ctx, cx, cy, r * 0.71, '#2a2150');
  flame(ctx, cx, cy - r * 0.02, r * 0.6, '#ff5a1f', '#ffd23f');
}

/** Coin emblem badge (symbol only; banners carry the ticker as big board lettering). */
export function drawCoinLogo(ctx, coinOrId, cx, cy, r, { ticker = false } = {}) {
  if (coinOrId === BRAND.id || coinOrId === BRAND) return drawBrandBadge(ctx, cx, cy, r);
  const coin = typeof coinOrId === 'string' ? coinById(coinOrId) : coinOrId;
  drawEmblem(ctx, coin, cx, cy, r, { ticker });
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
  BURNEARN: { bg: INK, fg: '#ffd23f', word: 'BURN!' },
  START: { bg: INK, fg: PAPER, word: 'START', checker: true },
  FINISH: { bg: INK, fg: PAPER, word: 'FINISH', checker: true },
  GO: { bg: '#1fa84a', fg: PAPER, word: 'GO!' },
};

/** Board colours: the coin's face colour, cream lettering with the ink outline (readable on every face). */
function boardStyle(coin) {
  const fixed = BOARD_STYLE[coin.id];
  if (fixed) return fixed;
  return { bg: coin.color || INK, fg: PAPER };
}

/** Board word for a coin: its ticker without "$" (long ones are squeezed to fit the board). */
export function boardWord(coin) {
  const st = BOARD_STYLE[coin.id];
  if (st?.word) return st.word;
  return String(coin.ticker || coin.id).replace('$', '');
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
  const st = boardStyle(coin);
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
    const r = H * 0.43;
    const cx = x0 + bw + H * 0.5;
    const cy = y0 + H / 2;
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
 * Shared board atlas, 1024 x 1536, 2 columns x 12 rows of 512 x 128 cells (>= 512 x 128 per
 * 4 x 1 m board): [...COINS, BRAND, START, FINISH, GO]. Returns {texture, rows, uv(id) ->
 * {u0, u1, v0, v1}} (v0 = bottom, v1 = top in flipY texture space).
 */
export function bannerAtlas(aniso = 4) {
  if (_atlas) return _atlas;
  const list = [...COINS, BRAND, { id: 'START' }, { id: 'FINISH' }, { id: 'GO' }];
  const S = 1024;
  const W = 512;
  const H = 128;
  const SH = Math.ceil(list.length / 2) * H; // 2 columns of 512 x 128 cells
  const c = makeCanvas(S, SH);
  const ctx = c.getContext('2d');
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, S, SH);
  const rows = {};
  const pad = 1.5;
  list.forEach((coin, k) => {
    const x = (k % 2) * W;
    const y = Math.floor(k / 2) * H;
    paintBanner(ctx, coin, y, W, H, x);
    rows[coin.id] = { u0: (x + pad) / S, u1: (x + W - pad) / S, v0: 1 - (y + H - pad) / SH, v1: 1 - (y + pad) / SH };
  });
  for (const [old, hero] of Object.entries(LEGACY_COIN_ALIAS)) rows[old] = rows[hero];
  const texture = canvasTexture(c, { repeat: false, aniso });
  _atlas = { texture, rows, uv: (id) => rows[id] || rows[COINS[0].id], canvas: c };
  return _atlas;
}
