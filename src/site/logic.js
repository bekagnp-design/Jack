// KartCoin site: pure helpers (no DOM, no network). Imported by the screens and by
// tests/site.test.js, so everything here must run in plain Node.

/** HTML-escape any value for safe interpolation into template strings. */
export function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

// ------------------------------------------------------------------ market list
export const FILTERS = Object.freeze(['all', 'solana', 'teams', 'gainers', 'losers']);
export const SORTS = Object.freeze(['rank', 'price', 'ch24h']);

/**
 * Filter chips of the Markets screen.
 * @param {object[]} coins
 * @param {string} filter one of FILTERS
 * @param {(coin:object)=>boolean} isTeam
 */
export function filterCoins(coins, filter = 'all', isTeam = () => false) {
  const list = Array.isArray(coins) ? coins : [];
  switch (filter) {
    case 'solana': return list.filter((c) => c.solana);
    case 'teams': return list.filter((c) => isTeam(c));
    case 'gainers': return list.filter((c) => (num(c.ch24h) ?? 0) > 0).sort((a, b) => b.ch24h - a.ch24h);
    case 'losers': return list.filter((c) => (num(c.ch24h) ?? 0) < 0).sort((a, b) => a.ch24h - b.ch24h);
    default: return list.slice();
  }
}

/** Case-insensitive search on symbol / name / id; leading "$" ignored. */
export function searchCoins(coins, q) {
  const list = Array.isArray(coins) ? coins : [];
  const s = String(q ?? '').trim().replace(/^\$/, '').toLowerCase();
  if (!s) return list.slice();
  const hits = list.filter((c) =>
    String(c.symbol ?? '').toLowerCase().includes(s) ||
    String(c.name ?? '').toLowerCase().includes(s) ||
    String(c.id ?? '').toLowerCase().includes(s));
  // exact symbol matches first, then prefix matches, then the rest (stable by rank)
  const score = (c) => {
    const sym = String(c.symbol ?? '').toLowerCase();
    if (sym === s) return 0;
    if (sym.startsWith(s) || String(c.name ?? '').toLowerCase().startsWith(s)) return 1;
    return 2;
  };
  return hits.map((c, i) => [c, score(c), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2]).map((x) => x[0]);
}

/**
 * Sort by 'rank' (asc by default), 'price' or 'ch24h' (desc by default). dir: 1 asc, -1 desc.
 * Missing values always go last.
 */
export function sortCoins(coins, key = 'rank', dir) {
  const list = Array.isArray(coins) ? coins.slice() : [];
  const k = SORTS.includes(key) ? key : 'rank';
  const d = dir === 1 || dir === -1 ? dir : k === 'rank' ? 1 : -1;
  return list.sort((a, b) => {
    const x = num(a[k]);
    const y = num(b[k]);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (x - y) * d;
  });
}

/**
 * Totals over the loaded list: market cap, 24h volume and the mcap-weighted 24h change
 * (previous mcap reconstructed from each coin's 24h change). Only coins with numbers count.
 */
export function marketTotals(coins) {
  let mcap = 0;
  let prev = 0;
  let volume = 0;
  let n = 0;
  for (const c of Array.isArray(coins) ? coins : []) {
    const m = num(c.mcap);
    if (m !== null && m > 0) {
      mcap += m;
      const ch = num(c.ch24h);
      prev += ch !== null && ch > -100 ? m / (1 + ch / 100) : m;
      n++;
    }
    const v = num(c.volume);
    if (v !== null && v > 0) volume += v;
  }
  const ch24h = prev > 0 ? (mcap / prev - 1) * 100 : null;
  return { mcap, volume, ch24h, count: n };
}

// ------------------------------------------------------------------ SVG geometry
/** Sparkline polyline points ("x,y x,y ...") in a w x h box with `pad` px vertical padding. */
export function sparkPoints(arr, w = 64, h = 28, pad = 2) {
  const v = (Array.isArray(arr) ? arr : []).filter((x) => num(x) !== null);
  if (v.length < 2) return '';
  let mn = Infinity;
  let mx = -Infinity;
  for (const x of v) { if (x < mn) mn = x; if (x > mx) mx = x; }
  const span = mx - mn || 1;
  const r = (n) => Math.round(n * 10) / 10;
  return v.map((x, i) => `${r((i / (v.length - 1)) * w)},${r(h - pad - ((x - mn) / span) * (h - 2 * pad))}`).join(' ');
}

/** Downsample [t,p][] to at most `max` points (keeps first and last). */
export function downsample(points, max = 240) {
  const p = Array.isArray(points) ? points : [];
  if (p.length <= max) return p.slice();
  const out = [];
  const step = (p.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(p[Math.round(i * step)]);
  return out;
}

/**
 * Area chart geometry for [t, price][] points.
 * -> { line, area, xs, ys, min, max, minI, maxI, first, last } or null when < 2 points.
 */
export function chartGeometry(points, w = 360, h = 180, padTop = 16, padBottom = 14) {
  const p = (Array.isArray(points) ? points : []).filter((q) => Array.isArray(q) && num(q[0]) !== null && num(q[1]) !== null);
  if (p.length < 2) return null;
  const t0 = p[0][0];
  const t1 = p[p.length - 1][0];
  const tspan = t1 - t0 || 1;
  let min = Infinity;
  let max = -Infinity;
  let minI = 0;
  let maxI = 0;
  p.forEach(([, v], i) => {
    if (v < min) { min = v; minI = i; }
    if (v > max) { max = v; maxI = i; }
  });
  const span = max - min || Math.abs(max) || 1;
  const r = (n) => Math.round(n * 100) / 100;
  const xs = p.map(([t]) => r(((t - t0) / tspan) * w));
  const ys = p.map(([, v]) => r(padTop + (1 - (v - min) / span) * (h - padTop - padBottom)));
  const line = xs.map((x, i) => `${i ? 'L' : 'M'}${x} ${ys[i]}`).join('');
  const area = `${line}L${xs[xs.length - 1]} ${h}L${xs[0]} ${h}Z`;
  return { line, area, xs, ys, min, max, minI, maxI, first: p[0][1], last: p[p.length - 1][1], points: p };
}

/** Index of the x closest to `x` (xs ascending). */
export function nearestIndex(xs, x) {
  if (!Array.isArray(xs) || !xs.length) return -1;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid; else hi = mid;
  }
  return Math.abs(xs[lo] - x) <= Math.abs(xs[hi] - x) ? lo : hi;
}

/** Percent change between the first and last value of a series (null if unknown). */
export function seriesChange(first, last) {
  const a = num(first);
  const b = num(last);
  if (a === null || b === null || a === 0) return null;
  return (b / a - 1) * 100;
}

// ------------------------------------------------------------------ time
/** Milliseconds until the next UTC midnight (the daily race resets there). */
export function msToUtcMidnight(now = Date.now()) {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return Math.max(0, next - now);
}

/** "HH:MM:SS" for a duration in ms (clamped at 0). */
export function formatCountdown(ms) {
  const s = Math.max(0, Math.floor((num(ms) ?? 0) / 1000));
  const p = (n) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

/** Day number since the KartCoin league epoch (1 Dec 2026 = day 1), for "Meme Cup · day N". */
export const LEAGUE_EPOCH = Date.UTC(2026, 11, 1);
export function leagueDay(now = Date.now()) {
  return Math.max(1, Math.floor((now - LEAGUE_EPOCH) / 86400000) + 1);
}

/** Local "HH:MM" clock time of a timestamp, or '' for none. */
export function clockTime(ms) {
  const v = num(ms);
  if (v === null || v <= 0) return '';
  const d = new Date(v);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ------------------------------------------------------------------ league
/** 1-based place of `team` in standings rows (sorted by points desc), 0 when absent. */
export function placeOf(rows, team) {
  if (!Array.isArray(rows) || !team) return 0;
  const i = rows.findIndex((r) => r && r.team === team);
  return i < 0 ? 0 : i + 1;
}

/**
 * Standings for every team: server rows first (their order), then the teams without
 * results today with 0 points (alphabetical by the given order). Never invents points.
 */
export function fullStandings(rows, tickers) {
  const out = [];
  const seen = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || seen.has(r.team)) continue;
    seen.add(r.team);
    out.push({ team: r.team, points: num(Number(r.points)) ?? 0, players: num(Number(r.players)) ?? 0, races: num(Number(r.races)) ?? 0 });
  }
  for (const t of Array.isArray(tickers) ? tickers : []) {
    if (!seen.has(t)) out.push({ team: t, points: 0, players: 0, races: 0 });
  }
  return out;
}

// ------------------------------------------------------------------ links
/** Quick race link (race.html next to index.html, so it works under any base path). */
export function playUrl(team, { daily = true } = {}) {
  const q = new URLSearchParams({ quick: '1' });
  if (daily) q.set('daily', '1');
  const t = String(team ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (t) q.set('team', t);
  q.set('from', 'site');
  return `race.html?${q.toString()}`;
}

/** "▲ 3.2%" style label without sign characters (the arrow carries the direction). */
export function pctLabel(x) {
  const v = num(x);
  if (v === null) return '—';
  const a = Math.abs(v);
  const s = a >= 1000 ? a.toFixed(0) : a.toFixed(a < 10 ? 2 : 1);
  if (Number(s) === 0) return `${(0).toFixed(2)}%`;
  return `${v > 0 ? '▲' : '▼'} ${s}%`;
}

/** 'up' | 'dn' | 'flat' for colouring. */
export function trend(x) {
  const v = num(x);
  if (v === null || Math.abs(v) < 0.005) return 'flat';
  return v > 0 ? 'up' : 'dn';
}

/** Integer with thin grouping (1 240 / 18 420), locale independent for stable output. */
export function groupInt(n) {
  const v = num(Number(n));
  if (v === null) return '—';
  const s = String(Math.round(Math.abs(v)));
  return (v < 0 ? '-' : '') + s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

/** Clean a player name for display / saving (<= 20 chars, no control chars). */
export function cleanName(name) {
  return String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
}
