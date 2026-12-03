// KartCoin market data: meme-coin prices from the CoinGecko public API, with a small
// localStorage cache, in-flight de-duplication, a rate limit friendly to the free API and an
// honest fallback to the bundled SAMPLE file (public/data/memes-sample.json, clearly labelled,
// values not real). Nothing here throws to the UI: every public function resolves.
// No three.js, no heavy imports: this module is part of the light site bundle.

import { TEAMS, teamByCgId } from './teams.js';

export const CG_API = 'https://api.coingecko.com/api/v3';
export const MARKETS_CACHE_KEY = 'kc.markets.v1';
export const CACHE_TTL_MS = 120_000; // fresh cache is served without a request
const MIN_GAP_MS = 60_000; // at most one network attempt per 60 s (unless force)
const STALE_MAX_MS = 24 * 3600_000; // stale real data beats sample data for up to a day
const TRY_KEY = 'kc.markets.v1.try';
const SOLANA_KEY = 'kc.solana.v1';
const SOLANA_TTL_MS = 24 * 3600_000;
const SOLANA_RETRY_MS = 10 * 60_000;
const CHART_PREFIX = 'kc.chart.v1:';
const CHART_TTL_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

const PCT = 'price_change_percentage=1h%2C24h%2C7d';
const MARKETS_URL = `${CG_API}/coins/markets?vs_currency=usd&category=meme-token&order=market_cap_desc&per_page=100&page=1&sparkline=true&${PCT}`;
const SOLANA_URL = `${CG_API}/coins/markets?vs_currency=usd&category=solana-meme-coins&order=market_cap_desc&per_page=250&page=1&sparkline=false`;

/**
 * Known Solana meme coins (CoinGecko ids), used when the solana-meme-coins category request
 * fails, and merged with it when it works (the category list can miss a coin).
 */
export const SOLANA_KNOWN = Object.freeze([
  'bonk', 'dogwifcoin', 'popcat', 'cat-in-a-dogs-world', 'fwog', 'peanut-the-squirrel', 'moo-deng',
  'goatseus-maximus', 'fartcoin', 'pudgy-penguins', 'book-of-meme', 'slerf', 'myro', 'gigachad-2',
  'ponke', 'just-a-chill-guy', 'wen-4', 'retardio', 'michicoin', 'act-i-the-ai-prophecy',
]);

/** Human labels for every `source` value this module returns. */
export const SOURCE_LABELS = Object.freeze({
  ka: {
    live: 'ცოცხალი მონაცემები · CoinGecko',
    cache: 'შენახული მონაცემები · CoinGecko',
    spark: '7-დღიანი მინი-გრაფიკიდან · CoinGecko',
    sample: 'სანიმუშო მონაცემები · არა რეალური ფასები',
  },
  en: {
    live: 'Live data · CoinGecko',
    cache: 'Cached data · CoinGecko',
    spark: 'From the 7-day sparkline · CoinGecko',
    sample: 'Sample data · not real prices',
  },
});

export const DISCLAIMER = Object.freeze({
  ka: 'არ არის ფინანსური რჩევა',
  en: 'Not investment advice',
});

/** Label for a data source ('live' | 'cache' | 'spark' | 'sample'), Georgian by default. */
export function sourceLabel(source, lang = 'ka') {
  const t = SOURCE_LABELS[lang] || SOURCE_LABELS.ka;
  return t[source] || t.sample;
}

// ---------------------------------------------------------------- options / state

function defaultSampleUrl() {
  let base = '/';
  try {
    base = import.meta.env?.BASE_URL || '/';
  } catch {
    base = '/';
  }
  return String(base).replace(/\/?$/, '/') + 'data/memes-sample.json';
}

const DEFAULTS = { timeoutMs: 8000, now: () => Date.now(), sampleUrl: defaultSampleUrl() };
const opts = { ...DEFAULTS };

function freshState() {
  return {
    inflight: null, // markets request promise
    mem: null, // last good markets {coins, updatedAt} (used when localStorage is unavailable)
    lastTry: 0,
    sample: null, // promise of parsed sample
    sol: null, // {at, ids[]} when localStorage is unavailable
    solInflight: null,
    solFailAt: -Infinity,
    charts: new Map(), // key -> {at, points}
    chartInflight: new Map(),
    chartTry: new Map(),
  };
}
let state = freshState();

/** Test / embedding hook: override {timeoutMs, now, sampleUrl}. */
export function configureMarket(o = {}) {
  for (const k of Object.keys(DEFAULTS)) if (o[k] !== undefined) opts[k] = o[k];
}

/** Test hook: forget in-memory state and restore default options (localStorage is untouched). */
export function resetMarketState() {
  Object.assign(opts, DEFAULTS);
  state = freshState();
}

// ---------------------------------------------------------------- storage helpers

function store() {
  try {
    const ls = globalThis.localStorage;
    return ls && typeof ls.getItem === 'function' ? ls : null;
  } catch {
    return null;
  }
}

function readJson(key) {
  const ls = store();
  if (!ls) return null;
  try {
    const s = ls.getItem(key);
    return s ? JSON.parse(s) : null;
  } catch {
    return null;
  }
}

function writeJson(key, value) {
  const ls = store();
  if (!ls) return false;
  const s = JSON.stringify(value);
  try {
    ls.setItem(key, s);
    return true;
  } catch {
    // Quota: drop our chart cache (the bulkiest, least important) and retry once.
    try {
      const drop = [];
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (k && k.startsWith(CHART_PREFIX)) drop.push(k);
      }
      for (const k of drop) ls.removeItem(k);
      ls.setItem(key, s);
      return true;
    } catch {
      return false;
    }
  }
}

// ---------------------------------------------------------------- network

/** GET JSON with an AbortController timeout. Throws on network error, timeout, non-2xx. */
async function getJson(url) {
  const f = globalThis.fetch;
  if (typeof f !== 'function') throw new Error('fetch unavailable');
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try {
        ctrl?.abort();
      } catch {
        /* ignore */
      }
      reject(new Error('timeout'));
    }, opts.timeoutMs);
  });
  try {
    const res = await Promise.race([f(url, ctrl ? { signal: ctrl.signal } : undefined), timeout]);
    if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : '?'}`);
    return await Promise.race([res.json(), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- mapping

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const round6 = (v) => (v === 0 ? 0 : Number(v.toPrecision(6)));

function cleanSpark(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const v of arr) if (typeof v === 'number' && Number.isFinite(v)) out.push(round6(v));
  return out;
}

/**
 * @typedef {Object} Coin
 * @property {string} id        CoinGecko id
 * @property {string} symbol    upper case ticker
 * @property {string} name
 * @property {string} image     logo URL ('' when none: show the team emoji / initials)
 * @property {number|null} price   USD
 * @property {number|null} mcap    USD
 * @property {number|null} volume  USD, 24 h
 * @property {number|null} ch1h    % change
 * @property {number|null} ch24h   % change
 * @property {number|null} ch7d    % change
 * @property {number[]} spark   7-day prices, oldest first (about hourly, 168 points)
 * @property {number|null} rank    market-cap rank
 * @property {boolean} solana
 * @property {string|null} team  team ticker when the coin is one of the 20 KartCoin teams
 */

/** CoinGecko /coins/markets item -> Coin. Returns null for unusable items. */
export function mapCoin(raw, solanaIds = new Set(SOLANA_KNOWN)) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !raw.id) return null;
  const id = raw.id;
  return {
    id,
    symbol: String(raw.symbol || '').toUpperCase(),
    name: String(raw.name || id),
    image: typeof raw.image === 'string' ? raw.image : '',
    price: num(raw.current_price),
    mcap: num(raw.market_cap),
    volume: num(raw.total_volume),
    ch1h: num(raw.price_change_percentage_1h_in_currency),
    ch24h: num(raw.price_change_percentage_24h_in_currency) ?? num(raw.price_change_percentage_24h),
    ch7d: num(raw.price_change_percentage_7d_in_currency),
    spark: cleanSpark(raw.sparkline_in_7d?.price),
    rank: num(raw.market_cap_rank),
    solana: solanaIds.has(id),
    team: teamByCgId(id)?.ticker ?? null,
  };
}

/** Already-mapped coin (sample file / cache) -> Coin with sane types. */
function normCoin(c, solanaIds) {
  if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id) return null;
  return {
    id: c.id,
    symbol: String(c.symbol || '').toUpperCase(),
    name: String(c.name || c.id),
    image: typeof c.image === 'string' ? c.image : '',
    price: num(c.price),
    mcap: num(c.mcap),
    volume: num(c.volume),
    ch1h: num(c.ch1h),
    ch24h: num(c.ch24h),
    ch7d: num(c.ch7d),
    spark: cleanSpark(c.spark),
    rank: num(c.rank),
    solana: c.solana === true || solanaIds.has(c.id),
    team: teamByCgId(c.id)?.ticker ?? null,
  };
}

function byMcapDesc(a, b) {
  if (a.mcap == null && b.mcap == null) return 0;
  if (a.mcap == null) return 1;
  if (b.mcap == null) return -1;
  return b.mcap - a.mcap;
}

function uniqueCoins(list) {
  const seen = new Set();
  const out = [];
  for (const c of list) {
    if (!c || seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
  }
  return out;
}

// ---------------------------------------------------------------- solana flag

function readSolana() {
  const v = readJson(SOLANA_KEY) ?? state.sol;
  return v && Array.isArray(v.ids) && typeof v.at === 'number' ? v : null;
}

/** Set of Solana meme-coin ids. Cached 24 h; never throws (falls back to SOLANA_KNOWN). */
async function solanaIds() {
  const known = new Set(SOLANA_KNOWN);
  const now = opts.now();
  const cached = readSolana();
  const withCached = () => {
    if (cached) for (const id of cached.ids) known.add(String(id));
    return known;
  };
  if (cached && now - cached.at < SOLANA_TTL_MS) return withCached();
  if (now - state.solFailAt < SOLANA_RETRY_MS) return withCached();
  if (!state.solInflight) {
    state.solInflight = (async () => {
      try {
        const raw = await getJson(SOLANA_URL);
        if (!Array.isArray(raw)) throw new Error('bad solana list');
        const ids = raw.map((x) => x && x.id).filter((x) => typeof x === 'string' && x);
        if (!ids.length) throw new Error('empty solana list');
        const v = { at: opts.now(), ids };
        state.sol = v;
        writeJson(SOLANA_KEY, v);
        return ids;
      } catch {
        state.solFailAt = opts.now();
        return null;
      } finally {
        state.solInflight = null;
      }
    })();
  }
  const ids = await state.solInflight;
  if (!ids) return withCached();
  for (const id of ids) known.add(id);
  return known;
}

// ---------------------------------------------------------------- sample

function teamsOnlyCoins() {
  const sol = new Set(SOLANA_KNOWN);
  return TEAMS.map((t) =>
    normCoin({ id: t.cgId, symbol: t.ticker, name: t.name, spark: [], solana: sol.has(t.cgId) }, sol),
  );
}

/** Bundled sample file -> {coins, updatedAt, note}. Never throws. */
function loadSample() {
  if (!state.sample) {
    state.sample = (async () => {
      try {
        const data = await getJson(opts.sampleUrl);
        const sol = new Set(SOLANA_KNOWN);
        const coins = uniqueCoins((Array.isArray(data?.coins) ? data.coins : []).map((c) => normCoin(c, sol)));
        if (!coins.length) throw new Error('empty sample');
        coins.sort(byMcapDesc);
        const at = Date.parse(data.generatedAt);
        return { coins, updatedAt: Number.isFinite(at) ? at : null, note: String(data.note || '') };
      } catch {
        state.sample = null; // allow a later retry
        return { coins: teamsOnlyCoins(), updatedAt: null, note: '' };
      }
    })();
  }
  return state.sample;
}

// ---------------------------------------------------------------- markets

function readMarketsCache() {
  const v = readJson(MARKETS_CACHE_KEY) ?? state.mem;
  if (!v || !Array.isArray(v.coins) || typeof v.updatedAt !== 'number' || !v.coins.length) return null;
  return v;
}

function lastTry() {
  const v = readJson(TRY_KEY);
  return Math.max(state.lastTry, typeof v === 'number' ? v : 0);
}

function markTry(t) {
  state.lastTry = t;
  writeJson(TRY_KEY, t);
}

function cacheResult(v, sol = new Set(SOLANA_KNOWN)) {
  return {
    coins: uniqueCoins(v.coins.map((c) => normCoin(c, sol))),
    source: 'cache',
    updatedAt: v.updatedAt,
  };
}

async function fallback() {
  const cached = readMarketsCache();
  if (cached && opts.now() - cached.updatedAt < STALE_MAX_MS) return cacheResult(cached);
  const s = await loadSample();
  return { coins: s.coins, source: 'sample', updatedAt: s.updatedAt };
}

async function fetchLive() {
  const [raw, sol] = await Promise.all([getJson(MARKETS_URL), solanaIds()]);
  if (!Array.isArray(raw) || !raw.length) throw new Error('bad markets response');
  let coins = uniqueCoins(raw.map((r) => mapCoin(r, sol)));
  if (!coins.length) throw new Error('no usable coins');
  // Every team must be on the site even if CoinGecko's meme category misses it.
  const have = new Set(coins.map((c) => c.id));
  const missing = TEAMS.map((t) => t.cgId).filter((id) => !have.has(id));
  if (missing.length) {
    try {
      const extra = await getJson(
        `${CG_API}/coins/markets?vs_currency=usd&ids=${missing.map(encodeURIComponent).join('%2C')}&sparkline=true&${PCT}`,
      );
      if (Array.isArray(extra)) coins = uniqueCoins(coins.concat(extra.map((r) => mapCoin(r, sol))));
    } catch {
      /* the main list is still good */
    }
  }
  coins.sort(byMcapDesc);
  return { coins, updatedAt: opts.now() };
}

/**
 * Meme-coin market list. Resolves {coins, source: 'live'|'cache'|'sample', updatedAt (ms|null)}.
 * - fresh cache (< 120 s) is returned without a request (unless force)
 * - concurrent calls share one request
 * - at most one network attempt per 60 s unless force
 * - on failure: recent cached real data, else the bundled sample (source 'sample')
 * @param {{force?: boolean}} [o]
 */
export function fetchMarkets({ force = false } = {}) {
  let p;
  try {
    p = loadMarkets(!!force);
  } catch {
    p = Promise.reject(new Error('markets'));
  }
  return p.catch(() => ({ coins: teamsOnlyCoins(), source: 'sample', updatedAt: null }));
}

async function loadMarkets(force) {
  const now = opts.now();
  const cached = readMarketsCache();
  if (!force && cached && now - cached.updatedAt >= 0 && now - cached.updatedAt < CACHE_TTL_MS) {
    return cacheResult(cached);
  }
  if (state.inflight) return state.inflight;
  if (!force && now - lastTry() < MIN_GAP_MS) return fallback();
  markTry(now);
  const p = (async () => {
    try {
      const live = await fetchLive();
      state.mem = live;
      writeJson(MARKETS_CACHE_KEY, live);
      return { coins: live.coins, source: 'live', updatedAt: live.updatedAt };
    } catch {
      return fallback();
    }
  })();
  state.inflight = p;
  p.finally(() => {
    if (state.inflight === p) state.inflight = null;
  }).catch(() => {});
  return p;
}

// ---------------------------------------------------------------- charts

function normDays(days) {
  if (days === 'max') return 'max';
  const d = Math.round(Number(days));
  return Number.isFinite(d) && d >= 1 ? Math.min(d, 3650) : 7;
}

function cleanPoints(arr) {
  if (!Array.isArray(arr)) return [];
  const out = [];
  for (const p of arr) {
    if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) out.push([p[0], p[1]]);
  }
  return out;
}

function readChart(key) {
  const v = readJson(key) ?? state.charts.get(key);
  return v && typeof v.at === 'number' && Array.isArray(v.points) && v.points.length ? v : null;
}

/** Chart points synthesised from the 7-day sparkline of a cached (real) or sample coin. */
async function chartFromSpark(id, days) {
  let coin = null;
  let source = 'spark';
  let end = opts.now();
  const cached = readMarketsCache();
  if (cached) {
    const c = cached.coins.find((x) => x && x.id === id);
    if (c && Array.isArray(c.spark) && c.spark.length > 1) {
      coin = c;
      end = cached.updatedAt;
    }
  }
  if (!coin) {
    const s = await loadSample();
    const c = s.coins.find((x) => x.id === id);
    if (c && c.spark.length > 1) coin = c;
    source = 'sample';
    end = opts.now(); // sample timestamps are illustrative only
  }
  if (!coin) return { points: [], source: 'sample', days: 0 };
  const spark = cleanSpark(coin.spark);
  const n = spark.length;
  const step = (7 * DAY_MS) / n;
  let points = spark.map((v, i) => [Math.round(end - (n - 1 - i) * step), v]);
  if (days !== 'max' && days < 7) points = points.filter(([t]) => t >= end - days * DAY_MS);
  const covered = points.length > 1 ? (points[points.length - 1][0] - points[0][0]) / DAY_MS : 0;
  return { points, source, days: Math.round(covered * 10) / 10 };
}

/**
 * Price history. Resolves {points: [t(ms), priceUsd][], source: 'live'|'cache'|'spark'|'sample', days}.
 * 'spark' = built from the real 7-day sparkline (so at most 7 days, `days` says how many);
 * 'sample' = from the bundled sample data (not real). Never throws.
 * @param {string} id CoinGecko id
 * @param {number|'max'} [days]
 */
export function fetchChart(id, days = 7) {
  let p;
  try {
    p = loadChart(String(id ?? ''), normDays(days));
  } catch {
    p = Promise.reject(new Error('chart'));
  }
  return p.catch(() => ({ points: [], source: 'sample', days: 0 }));
}

async function loadChart(id, days) {
  if (!id) return { points: [], source: 'sample', days: 0 };
  const key = `${CHART_PREFIX}${id}:${days}`;
  const now = opts.now();
  const cached = readChart(key);
  if (cached && now - cached.at >= 0 && now - cached.at < CHART_TTL_MS) {
    return { points: cleanPoints(cached.points), source: 'cache', days };
  }
  const inflight = state.chartInflight.get(key);
  if (inflight) return inflight;
  const fail = () =>
    cached && now - cached.at < STALE_MAX_MS
      ? { points: cleanPoints(cached.points), source: 'cache', days }
      : chartFromSpark(id, days);
  if (now - (state.chartTry.get(key) ?? -Infinity) < MIN_GAP_MS) return fail();
  state.chartTry.set(key, now);
  const p = (async () => {
    try {
      const data = await getJson(
        `${CG_API}/coins/${encodeURIComponent(id)}/market_chart?vs_currency=usd&days=${days}`,
      );
      const points = cleanPoints(data?.prices);
      if (points.length < 2) throw new Error('empty chart');
      const v = { at: opts.now(), points };
      state.charts.set(key, v);
      writeJson(key, v);
      return { points, source: 'live', days };
    } catch {
      return fail();
    }
  })();
  state.chartInflight.set(key, p);
  p.finally(() => state.chartInflight.delete(key)).catch(() => {});
  return p;
}

// ---------------------------------------------------------------- formatters

const SUB = '₀₁₂₃₄₅₆₇₈₉';
const subDigits = (n) => String(n).replace(/\d/g, (d) => SUB[d]);

function groupInt(s) {
  const [i, f] = s.split('.');
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return f !== undefined ? `${g}.${f}` : g;
}

/**
 * USD price for any magnitude.
 * >= 1: 2 decimals with thousands separators ($61,234.56, $2.71);
 * < 1: 4 significant digits ($0.3821, $0.000214); below 0.0001 the leading zeros are
 * written CoinMarketCap-style with a subscript count: 0.00002104 -> $0.0₄2104.
 * @param {number} p
 * @param {{subscript?: boolean, symbol?: string}} [o] subscript:false -> plain zeros
 */
export function formatPrice(p, { subscript = true, symbol = '$' } = {}) {
  if (typeof p !== 'number' || !Number.isFinite(p)) return '—';
  const sign = p < 0 ? '-' : '';
  const a = Math.abs(p);
  if (a === 0) return `${symbol}0.00`;
  if (a >= 1) return `${sign}${symbol}${groupInt(a.toFixed(2))}`;
  const [mant, expStr] = a.toExponential(3).split('e');
  const exp = Number(expStr);
  if (exp >= 0) return `${sign}${symbol}${a.toFixed(2)}`; // rounded up to 1.000
  const zeros = -exp - 1;
  const digits = mant.replace('.', '').replace(/0+$/, '') || '0';
  if (subscript && zeros >= 4) return `${sign}${symbol}0.0${subDigits(zeros)}${digits}`;
  let frac = '0'.repeat(zeros) + digits;
  if (frac.length < 2) frac = frac.padEnd(2, '0');
  return `${sign}${symbol}0.${frac}`;
}

const UNITS = [
  ['', 1],
  ['K', 1e3],
  ['M', 1e6],
  ['B', 1e9],
  ['T', 1e12],
];

/** Compact USD: $61.2B, $820M, $12.4K, $512, $0.50. */
export function formatUsd(v, { symbol = '$' } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  let i = UNITS.length - 1;
  while (i > 0 && a < UNITS[i][1]) i--;
  for (;;) {
    const x = a / UNITS[i][1];
    const dp = i === 0 ? (x < 1 ? 2 : 0) : x >= 100 ? 0 : 1;
    const s = x.toFixed(dp);
    if (Number(s) >= 1000 && i < UNITS.length - 1) {
      i++;
      continue;
    }
    if (Number(s) === 0) return `${symbol}0`;
    return `${sign}${symbol}${s}${UNITS[i][0]}`;
  }
}

/** Signed percent: +3.2%, -1.4%, 0.0%. Default 1 decimal (0 at |x| >= 1000). */
export function formatPct(x, { digits = 1 } = {}) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return '—';
  const dp = Math.abs(x) >= 1000 ? 0 : digits;
  const s = Math.abs(x).toFixed(dp);
  if (Number(s) === 0) return `${(0).toFixed(dp)}%`;
  return `${x > 0 ? '+' : '-'}${s}%`;
}
