// KartCoin data layer: teams, CoinGecko mapping, cache / dedupe / rate limit, honest fallback to
// the bundled sample file, charts, formatters. Network and localStorage are mocked.
//
// This file also holds the deterministic generator of public/data/memes-sample.json (SAMPLE
// values, not real prices). Regenerate with:  node tests/kc-market.test.js --write-sample
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { COINS } from '../src/sim/liveries.js';
import { TEAMS, teamByTicker, teamByCgId } from '../src/kc/teams.js';
import {
  fetchMarkets, fetchChart, formatPrice, formatUsd, formatPct, mapCoin, configureMarket,
  resetMarketState, sourceLabel, SOLANA_KNOWN, MARKETS_CACHE_KEY, CACHE_TTL_MS,
} from '../src/kc/market.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SAMPLE_PATH = resolve(HERE, '../public/data/memes-sample.json');

// ------------------------------------------------------------------ sample generator

/** [cgId, symbol, name, price, mcap] (sample values, roughly plausible, NOT real). */
const SAMPLE_SPEC = [
  ['dogecoin', 'DOGE', 'Dogecoin', 0.1834, 27.4e9],
  ['shiba-inu', 'SHIB', 'Shiba Inu', 0.00001187, 6.99e9],
  ['pepe', 'PEPE', 'Pepe', 0.00000712, 2.99e9],
  ['bonk', 'BONK', 'Bonk', 0.00001268, 1.04e9],
  ['pudgy-penguins', 'PENGU', 'Pudgy Penguins', 0.01521, 956e6],
  ['floki', 'FLOKI', 'FLOKI', 0.0000718, 690e6],
  ['dogwifcoin', 'WIF', 'dogwifhat', 0.612, 611e6],
  ['spx6900', 'SPX', 'SPX6900', 0.612, 570e6],
  ['fartcoin', 'FARTCOIN', 'Fartcoin', 0.3412, 341e6],
  ['based-brett', 'BRETT', 'Brett', 0.0312, 309e6],
  ['dogs-2', 'DOGS', 'Dogs', 0.0000542, 280e6],
  ['toshi', 'TOSHI', 'Toshi', 0.000521, 220e6],
  ['dog-go-to-the-moon-rune', 'DOG', 'Dog (Bitcoin)', 0.00218, 218e6],
  ['mog-coin', 'MOG', 'Mog Coin', 0.000000512, 200e6],
  ['notcoin', 'NOT', 'Notcoin', 0.001734, 173e6],
  ['popcat', 'POPCAT', 'Popcat', 0.1716, 168e6],
  ['turbo', 'TURBO', 'Turbo', 0.002315, 160e6],
  ['baby-doge-coin', 'BABYDOGE', 'Baby Doge Coin', 0.000000000921, 153e6],
  ['cat-in-a-dogs-world', 'MEW', 'cat in a dogs world', 0.001612, 143e6],
  ['peanut-the-squirrel', 'PNUT', 'Peanut the Squirrel', 0.1312, 131e6],
  ['memecoin-2', 'MEME', 'Memecoin', 0.00212, 120e6],
  ['book-of-meme', 'BOME', 'BOOK OF MEME', 0.001312, 90.4e6],
  ['first-neiro-on-ethereum', 'NEIRO', 'Neiro', 0.000214, 90e6],
  ['gigachad-2', 'GIGA', 'Gigachad', 0.00924, 88.6e6],
  ['moo-deng', 'MOODENG', 'Moo Deng', 0.0815, 80.7e6],
  ['degen-base', 'DEGEN', 'Degen', 0.00241, 75e6],
  ['goatseus-maximus', 'GOAT', 'Goatseus Maximus', 0.0612, 61.2e6],
  ['ski-mask-dog', 'SKI', 'Ski Mask Dog', 0.0512, 50.9e6],
  ['just-a-chill-guy', 'CHILLGUY', 'Just a chill guy', 0.0412, 41.2e6],
  ['sundog', 'SUNDOG', 'SUNDOG', 0.0412, 41.1e6],
  ['ponke', 'PONKE', 'Ponke', 0.0712, 39.6e6],
  ['simon-s-cat', 'CAT', "Simon's Cat", 0.00000512, 34e6],
  ['milady-meme-coin', 'LADYS', 'Milady Meme Coin', 0.0000000412, 30e6],
  ['fwog', 'FWOG', 'FWOG', 0.0291, 28.3e6],
  ['wen-4', 'WEN', 'Wen', 0.0000312, 22.7e6],
  ['coq-inu', 'COQ', 'Coq Inu', 0.000000312, 21.6e6],
  ['retardio', 'RETARDIO', 'RETARDIO', 0.0218, 21.5e6],
  ['apu-apustaja', 'APU', 'Apu Apustaja', 0.0000612, 20.8e6],
  ['slerf', 'SLERF', 'Slerf', 0.0412, 20.6e6],
  ['myro', 'MYRO', 'Myro', 0.0124, 12.4e6],
];

function hash32(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sig = (v, n) => Number(v.toPrecision(n));
const r2 = (v) => Math.round(v * 100) / 100;

export function generateSample() {
  const solana = new Set(SOLANA_KNOWN);
  let lastRank = 0;
  const coins = SAMPLE_SPEC.map(([id, symbol, name, price, mcap]) => {
    const rnd = mulberry32(hash32(id));
    const gauss = () => {
      const u = Math.max(rnd(), 1e-12);
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd());
    };
    const small = Math.min(1, Math.max(0, Math.log10(27.4e9 / mcap) / 3));
    const sigma = 0.003 + 0.008 * small; // hourly volatility
    const drift = gauss() * 0.0004 * (1 + small);
    const w = [0];
    for (let i = 1; i < 168; i++) {
      let step = drift + sigma * gauss();
      if (rnd() < 0.015) step += (rnd() - 0.4) * sigma * 7; // occasional pump / dump candle
      w.push(w[i - 1] + step);
    }
    const end = w[167];
    const spark = w.map((x, i) => (i === 167 ? price : sig(price * Math.exp(x - end), 5)));
    const ch = (k) => r2((price / spark[167 - k] - 1) * 100);
    const rank = Math.max(lastRank + 1, Math.round(8 * Math.pow(27.4e9 / mcap, 0.6)));
    lastRank = rank;
    return {
      id, symbol, name, image: '', price, mcap,
      volume: sig(mcap * (0.03 + 0.17 * rnd()), 3),
      ch1h: ch(1), ch24h: ch(24), ch7d: ch(167),
      spark, rank, solana: solana.has(id),
    };
  });
  return {
    note:
      'SAMPLE DATA - not real prices. Shown only when live CoinGecko data cannot be loaded. '
      + 'Values are invented (roughly plausible) and generated deterministically by '
      + 'tests/kc-market.test.js (node tests/kc-market.test.js --write-sample). '
      + 'სანიმუშო მონაცემები - არა რეალური ფასები. Not investment advice.',
    source: 'sample',
    generatedAt: '2026-12-03T00:00:00Z',
    coins,
  };
}

if (process.argv.includes('--write-sample')) {
  writeFileSync(SAMPLE_PATH, JSON.stringify(generateSample()) + '\n');
  console.log('wrote', SAMPLE_PATH);
}

// ------------------------------------------------------------------ mocks

class MemStorage {
  constructor() { this.m = new Map(); }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

const SAMPLE_TEXT = () => readFileSync(SAMPLE_PATH, 'utf8');
const json = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });

let calls;
let route; // (url) -> response | Promise | throws
let clock;
const realFetch = globalThis.fetch;
const realLs = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

function installFetch() {
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    if (String(url).endsWith('data/memes-sample.json')) return json(JSON.parse(SAMPLE_TEXT()));
    return route(String(url), init);
  };
}

const kindOf = (u) =>
  u.includes('category=solana-meme-coins') ? 'sol'
    : u.includes('category=meme-token') ? 'markets'
      : u.includes('ids=') ? 'ids'
        : u.includes('/market_chart') ? 'chart'
          : u.endsWith('memes-sample.json') ? 'sample' : 'other';
const count = (k) => calls.filter((u) => kindOf(u) === k).length;

function rawCoin(id, symbol, i, extra = {}) {
  return {
    id, symbol: symbol.toLowerCase(), name: symbol, image: `https://img.example/${id}.png`,
    current_price: 1 + i, market_cap: 1e9 - i * 1e6, market_cap_rank: 10 + i, total_volume: 5e7,
    price_change_percentage_1h_in_currency: 0.5, price_change_percentage_24h_in_currency: -2.25,
    price_change_percentage_24h: -2.2, price_change_percentage_7d_in_currency: 12.5,
    sparkline_in_7d: { price: Array.from({ length: 168 }, (_, k) => 1 + i + k / 1000) },
    ...extra,
  };
}

/** Live route: the meme category holds 18 teams + one non-team coin; 2 teams come via ids=. */
function liveRoute({ solIds = ['some-sol-coin'] } = {}) {
  const inCategory = TEAMS.slice(0, 18).map((t, i) => rawCoin(t.cgId, t.ticker, i));
  inCategory.push(rawCoin('some-sol-coin', 'SSC', 30, { market_cap: 5e12 }));
  const late = TEAMS.slice(18).map((t, i) => rawCoin(t.cgId, t.ticker, 40 + i));
  return (u) => {
    const k = kindOf(u);
    if (k === 'markets') return json(inCategory);
    if (k === 'sol') return json(solIds.map((id) => ({ id })));
    if (k === 'ids') return json(late.filter((c) => u.includes(c.id)));
    if (k === 'chart') return json({ prices: [[1000, 1.5], [2000, 1.6], [3000, 1.55]] });
    throw new Error('unexpected ' + u);
  };
}

const failRoute = () => { throw new TypeError('Failed to fetch'); };

beforeEach(() => {
  calls = [];
  clock = 1_800_000_000_000;
  resetMarketState();
  configureMarket({ now: () => clock, sampleUrl: '/Jack/data/memes-sample.json' });
  Object.defineProperty(globalThis, 'localStorage', { value: new MemStorage(), configurable: true, writable: true });
  route = failRoute;
  installFetch();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  if (realLs) Object.defineProperty(globalThis, 'localStorage', realLs);
  else delete globalThis.localStorage;
  resetMarketState();
});

// ------------------------------------------------------------------ teams

test('20 teams mirror the game heroes, with real CoinGecko ids', () => {
  assert.equal(TEAMS.length, 20);
  assert.deepEqual(TEAMS.map((t) => t.ticker), COINS.map((c) => c.ticker));
  for (const [i, t] of TEAMS.entries()) {
    assert.equal(t.hero, COINS[i].glyph);
    assert.equal(t.color, COINS[i].color);
    assert.equal(t.name, COINS[i].name);
    assert.ok(t.emoji && t.emoji.length <= 4, t.ticker);
    assert.match(t.cgId, /^[a-z0-9-]+$/);
    assert.deepEqual(Object.keys(t).sort(), ['cgId', 'color', 'emoji', 'hero', 'name', 'ticker']);
  }
  assert.equal(new Set(TEAMS.map((t) => t.cgId)).size, 20);
  assert.equal(new Set(TEAMS.map((t) => t.emoji)).size, 20);
  const ids = Object.fromEntries(TEAMS.map((t) => [t.ticker, t.cgId]));
  assert.equal(ids.MEW, 'cat-in-a-dogs-world');
  assert.equal(ids.NEIRO, 'first-neiro-on-ethereum');
  assert.equal(ids.DOGS, 'dogs-2');
  assert.equal(ids.FART, 'fartcoin');
  assert.ok(Object.isFrozen(TEAMS) && Object.isFrozen(TEAMS[0]));
});

test('team lookups by ticker and CoinGecko id', () => {
  assert.equal(teamByTicker('PEPE').cgId, 'pepe');
  assert.equal(teamByTicker('$wif').cgId, 'dogwifcoin');
  assert.equal(teamByTicker(' moodeng ').hero, 'moodeng');
  assert.equal(teamByTicker('NOPE'), null);
  assert.equal(teamByTicker(undefined), null);
  assert.equal(teamByCgId('pudgy-penguins').ticker, 'PENGU');
  assert.equal(teamByCgId('bitcoin'), null);
  assert.equal(teamByCgId(null), null);
});

// ------------------------------------------------------------------ mapping

test('mapCoin maps CoinGecko /coins/markets fields', () => {
  const c = mapCoin(rawCoin('dogwifcoin', 'WIF', 2), new Set(['dogwifcoin']));
  assert.equal(c.id, 'dogwifcoin');
  assert.equal(c.symbol, 'WIF');
  assert.equal(c.image, 'https://img.example/dogwifcoin.png');
  assert.equal(c.price, 3);
  assert.equal(c.mcap, 1e9 - 2e6);
  assert.equal(c.volume, 5e7);
  assert.equal(c.ch1h, 0.5);
  assert.equal(c.ch24h, -2.25);
  assert.equal(c.ch7d, 12.5);
  assert.equal(c.rank, 12);
  assert.equal(c.spark.length, 168);
  assert.equal(c.solana, true);
  assert.equal(c.team, 'WIF');
  for (const k of ['id', 'symbol', 'name', 'image', 'price', 'mcap', 'volume', 'ch1h', 'ch24h', 'ch7d', 'spark', 'rank', 'solana']) {
    assert.ok(k in c, k);
  }
});

test('mapCoin tolerates missing / null fields and rejects junk', () => {
  const c = mapCoin({ id: 'x', symbol: 'x', current_price: null, price_change_percentage_24h: 4, sparkline_in_7d: { price: [1, null, 'a', 2] } }, new Set());
  assert.equal(c.price, null);
  assert.equal(c.mcap, null);
  assert.equal(c.ch24h, 4); // falls back to the plain 24h field
  assert.equal(c.ch1h, null);
  assert.deepEqual(c.spark, [1, 2]);
  assert.equal(c.rank, null);
  assert.equal(c.solana, false);
  assert.equal(c.team, null);
  assert.equal(c.image, '');
  assert.equal(mapCoin(null), null);
  assert.equal(mapCoin({ symbol: 'no id' }), null);
});

// ------------------------------------------------------------------ fetchMarkets

test('live: meme category + missing teams by id + solana flags, sorted by market cap, cached', async () => {
  route = liveRoute();
  const r = await fetchMarkets();
  assert.equal(r.source, 'live');
  assert.equal(r.updatedAt, clock);
  assert.equal(r.coins.length, 21);
  for (const t of TEAMS) assert.ok(r.coins.some((c) => c.id === t.cgId && c.team === t.ticker), t.ticker);
  assert.equal(r.coins[0].id, 'some-sol-coin'); // biggest market cap first
  assert.equal(r.coins[0].solana, true); // from the live solana category
  assert.equal(r.coins.find((c) => c.id === 'bonk').solana, true); // built-in list
  assert.equal(r.coins.find((c) => c.id === 'dogecoin').solana, false);
  for (let i = 1; i < r.coins.length; i++) assert.ok(r.coins[i - 1].mcap >= r.coins[i].mcap);
  assert.equal(count('markets'), 1);
  assert.equal(count('sol'), 1);
  assert.equal(count('ids'), 1);
  const ids = calls.find((u) => kindOf(u) === 'ids');
  for (const t of TEAMS.slice(18)) assert.ok(ids.includes(t.cgId));
  const markets = calls.find((u) => kindOf(u) === 'markets');
  assert.match(markets, /^https:\/\/api\.coingecko\.com\/api\/v3\/coins\/markets\?/);
  for (const p of ['vs_currency=usd', 'sparkline=true', 'per_page=100', 'price_change_percentage=1h%2C24h%2C7d']) assert.ok(markets.includes(p), p);
  const stored = JSON.parse(localStorage.getItem(MARKETS_CACHE_KEY));
  assert.equal(stored.updatedAt, clock);
  assert.equal(stored.coins.length, 21);
});

test('cache: fresh for 120 s, then refreshed; solana list stays cached', async () => {
  route = liveRoute();
  await fetchMarkets();
  clock += CACHE_TTL_MS - 1000;
  const r2 = await fetchMarkets();
  assert.equal(r2.source, 'cache');
  assert.equal(r2.coins.length, 21);
  assert.equal(r2.coins[0].solana, true);
  assert.equal(count('markets'), 1);
  clock += 2000;
  const r3 = await fetchMarkets();
  assert.equal(r3.source, 'live');
  assert.equal(count('markets'), 2);
  assert.equal(count('sol'), 1); // 24 h cache for the solana id list
});

test('cache survives a reload (localStorage), memory state reset', async () => {
  route = liveRoute();
  await fetchMarkets();
  resetMarketState();
  configureMarket({ now: () => clock });
  route = failRoute;
  const r = await fetchMarkets();
  assert.equal(r.source, 'cache');
  assert.equal(r.coins.length, 21);
});

test('concurrent calls share one request', async () => {
  route = liveRoute();
  const [a, b, c] = await Promise.all([fetchMarkets(), fetchMarkets(), fetchMarkets({ force: true })]);
  assert.equal(count('markets'), 1);
  assert.equal(a, b);
  assert.equal(a, c);
  assert.equal(a.source, 'live');
});

test('failure without cache -> bundled sample, labelled', async () => {
  const r = await fetchMarkets();
  assert.equal(r.source, 'sample');
  assert.equal(r.coins.length, 40);
  for (const t of TEAMS) assert.ok(r.coins.some((c) => c.id === t.cgId), t.ticker);
  assert.ok(calls.some((u) => u === '/Jack/data/memes-sample.json'));
  assert.equal(r.updatedAt, Date.parse('2026-12-03T00:00:00Z'));
  assert.equal(r.coins.find((c) => c.id === 'bonk').team, 'BONK');
  assert.equal(localStorage.getItem(MARKETS_CACHE_KEY), null); // sample is never cached as real data
  assert.match(sourceLabel(r.source), /სანიმუშო/);
  assert.match(sourceLabel(r.source, 'en'), /Sample/);
});

test('rate limit: one network attempt per 60 s unless force', async () => {
  await fetchMarkets(); // fails -> sample
  assert.equal(count('markets'), 1);
  clock += 30_000;
  const r = await fetchMarkets();
  assert.equal(r.source, 'sample');
  assert.equal(count('markets'), 1);
  route = liveRoute();
  const forced = await fetchMarkets({ force: true });
  assert.equal(forced.source, 'live');
  assert.equal(count('markets'), 2);
  clock += CACHE_TTL_MS + 1;
  route = failRoute;
  await fetchMarkets(); // stale cache -> one attempt
  assert.equal(count('markets'), 3);
  clock += 59_000;
  const again = await fetchMarkets();
  assert.equal(count('markets'), 3);
  assert.equal(again.source, 'cache'); // stale real data beats sample
});

test('failure with a stale (<24 h) cache -> cache; very old cache -> sample', async () => {
  route = liveRoute();
  await fetchMarkets();
  route = failRoute;
  clock += 10 * 60_000;
  const r = await fetchMarkets();
  assert.equal(r.source, 'cache');
  assert.equal(r.updatedAt, clock - 10 * 60_000);
  clock += 25 * 3600_000;
  const old = await fetchMarkets();
  assert.equal(old.source, 'sample');
});

test('HTTP 429 and malformed bodies fall back', async () => {
  route = () => json({ status: { error_code: 429 } }, 429);
  assert.equal((await fetchMarkets()).source, 'sample');
  route = () => json({ status: { error_code: 429 } });
  assert.equal((await fetchMarkets({ force: true })).source, 'sample');
  route = () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } });
  assert.equal((await fetchMarkets({ force: true })).source, 'sample');
});

test('8 s AbortController timeout (shortened here) -> sample', async () => {
  configureMarket({ timeoutMs: 30 });
  let aborted = 0;
  route = (u, init) =>
    new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => {
        aborted++;
        reject(new DOMException('aborted', 'AbortError'));
      });
    });
  const t0 = Date.now();
  const r = await fetchMarkets();
  assert.equal(r.source, 'sample');
  assert.ok(Date.now() - t0 < 2000);
  assert.ok(aborted >= 1);
});

test('timeout also guards a fetch that ignores the signal', async () => {
  configureMarket({ timeoutMs: 30 });
  route = () => new Promise(() => {});
  const r = await fetchMarkets();
  assert.equal(r.source, 'sample');
});

test('never throws: no fetch, no localStorage, throwing storage', async () => {
  delete globalThis.fetch;
  delete globalThis.localStorage;
  const r = await fetchMarkets();
  assert.equal(r.source, 'sample');
  assert.equal(r.coins.length, 20); // team list without prices
  assert.ok(r.coins.every((c) => c.price === null && Array.isArray(c.spark)));
  assert.deepEqual(await fetchChart('pepe', 7), { points: [], source: 'sample', days: 0 });

  resetMarketState();
  configureMarket({ now: () => clock });
  installFetch();
  route = liveRoute();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() { throw new Error('SecurityError'); },
  });
  const live = await fetchMarkets();
  assert.equal(live.source, 'live');
  const again = await fetchMarkets(); // memory cache still works
  assert.equal(again.source, 'cache');

  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, writable: true,
    value: { getItem: () => '{not json', setItem: () => { throw new Error('QuotaExceededError'); }, removeItem() {}, key: () => null, length: 0 },
  });
  resetMarketState();
  configureMarket({ now: () => clock });
  const r3 = await fetchMarkets();
  assert.equal(r3.source, 'live');
});

// ------------------------------------------------------------------ fetchChart

test('fetchChart: live, then cache, deduped', async () => {
  route = liveRoute();
  const [a, b] = await Promise.all([fetchChart('pepe', 30), fetchChart('pepe', 30)]);
  assert.equal(a.source, 'live');
  assert.equal(b, a);
  assert.deepEqual(a.points, [[1000, 1.5], [2000, 1.6], [3000, 1.55]]);
  assert.equal(count('chart'), 1);
  assert.ok(calls.some((u) => u.endsWith('/coins/pepe/market_chart?vs_currency=usd&days=30')));
  const c = await fetchChart('pepe', 30);
  assert.equal(c.source, 'cache');
  assert.equal(count('chart'), 1);
});

test('fetchChart fallback: real sparkline from cached markets, labelled "spark"', async () => {
  route = liveRoute();
  await fetchMarkets();
  route = failRoute;
  const r = await fetchChart('dogecoin', 7);
  assert.equal(r.source, 'spark');
  assert.equal(r.points.length, 168);
  assert.equal(r.points.at(-1)[0], clock);
  for (let i = 1; i < r.points.length; i++) assert.ok(r.points[i][0] > r.points[i - 1][0]);
  const day = await fetchChart('dogecoin', 1);
  assert.equal(day.source, 'spark');
  assert.ok(day.points.length >= 23 && day.points.length <= 25, String(day.points.length));
  const month = await fetchChart('dogecoin', 30);
  assert.equal(month.source, 'spark');
  assert.ok(month.days <= 7); // honest: only 7 days are available
});

test('fetchChart fallback: sample coin -> source "sample"; unknown coin -> empty', async () => {
  const r = await fetchChart('pepe', 7);
  assert.equal(r.source, 'sample');
  assert.equal(r.points.length, 168);
  const sample = JSON.parse(SAMPLE_TEXT());
  assert.equal(r.points.at(-1)[1], sample.coins.find((c) => c.id === 'pepe').price);
  const none = await fetchChart('no-such-coin', 7);
  assert.deepEqual(none, { points: [], source: 'sample', days: 0 });
  assert.deepEqual(await fetchChart('', 7), { points: [], source: 'sample', days: 0 });
});

// ------------------------------------------------------------------ formatters

test('formatPrice: normal, tiny (subscript zeros), invalid', () => {
  assert.equal(formatPrice(61234.567), '$61,234.57');
  assert.equal(formatPrice(2.71), '$2.71');
  assert.equal(formatPrice(1), '$1.00');
  assert.equal(formatPrice(0.3821), '$0.3821');
  assert.equal(formatPrice(0.5), '$0.50');
  assert.equal(formatPrice(0.012345), '$0.01235');
  assert.equal(formatPrice(0.000214), '$0.000214');
  assert.equal(formatPrice(0.00002104), '$0.0₄2104');
  assert.equal(formatPrice(0.00000712), '$0.0₅712');
  assert.equal(formatPrice(0.000000000921), '$0.0₉921');
  assert.equal(formatPrice(1.2e-14), '$0.0₁₃12');
  assert.equal(formatPrice(0.00002104, { subscript: false }), '$0.00002104');
  assert.equal(formatPrice(0.9999999), '$1.00');
  assert.equal(formatPrice(0), '$0.00');
  assert.equal(formatPrice(-0.5), '-$0.50');
  for (const bad of [null, undefined, NaN, Infinity, '1']) assert.equal(formatPrice(bad), '—');
  // at least 4 significant digits for every sub-dollar price
  for (const p of [0.1234, 0.01234, 0.001234, 0.0001234, 0.00001234]) {
    assert.ok(formatPrice(p).replace(/\D/g, '').endsWith('1234'), formatPrice(p));
  }
});

test('formatUsd: compact', () => {
  assert.equal(formatUsd(61.2e9), '$61.2B');
  assert.equal(formatUsd(820e6), '$820M');
  assert.equal(formatUsd(12_400), '$12.4K');
  assert.equal(formatUsd(1.234e9), '$1.2B');
  assert.equal(formatUsd(2.5e12), '$2.5T');
  assert.equal(formatUsd(999.96e6), '$1.0B');
  assert.equal(formatUsd(999.6), '$1.0K');
  assert.equal(formatUsd(512), '$512');
  assert.equal(formatUsd(0.5), '$0.50');
  assert.equal(formatUsd(0), '$0');
  assert.equal(formatUsd(-3.4e6), '-$3.4M');
  assert.equal(formatUsd(null), '—');
});

test('formatPct: signed', () => {
  assert.equal(formatPct(3.21), '+3.2%');
  assert.equal(formatPct(-1.44), '-1.4%');
  assert.equal(formatPct(0), '0.0%');
  assert.equal(formatPct(-0.04), '0.0%');
  assert.equal(formatPct(12.345, { digits: 2 }), '+12.35%');
  assert.equal(formatPct(1234.5), '+1235%');
  assert.equal(formatPct(undefined), '—');
});

// ------------------------------------------------------------------ sample file

test('sample file: labelled, ~40 coins incl. all teams, consistent 168-point sparklines', () => {
  const s = JSON.parse(SAMPLE_TEXT());
  assert.match(s.note, /SAMPLE DATA/);
  assert.match(s.note, /not real/);
  assert.equal(s.source, 'sample');
  assert.equal(s.coins.length, 40);
  assert.equal(new Set(s.coins.map((c) => c.id)).size, 40);
  for (const t of TEAMS) assert.ok(s.coins.some((c) => c.id === t.cgId), t.ticker);
  for (const c of s.coins) {
    assert.equal(c.spark.length, 168, c.id);
    assert.ok(c.spark.every((v) => v > 0), c.id);
    assert.equal(c.spark.at(-1), c.price, c.id);
    assert.ok(Math.abs((c.price / c.spark[0] - 1) * 100 - c.ch7d) < 0.01, c.id);
    assert.ok(Math.abs((c.price / c.spark[143] - 1) * 100 - c.ch24h) < 0.01, c.id);
    assert.ok(c.volume > 0 && c.volume < c.mcap, c.id);
    assert.equal(c.solana, SOLANA_KNOWN.includes(c.id), c.id);
  }
  for (let i = 1; i < s.coins.length; i++) {
    assert.ok(s.coins[i - 1].mcap >= s.coins[i].mcap);
    assert.ok(s.coins[i - 1].rank < s.coins[i].rank);
  }
});

test('sample file is exactly what the deterministic generator produces', () => {
  const file = JSON.parse(SAMPLE_TEXT());
  const gen = JSON.parse(JSON.stringify(generateSample()));
  assert.equal(file.note, gen.note);
  assert.equal(file.coins.length, gen.coins.length);
  for (const [i, c] of gen.coins.entries()) {
    const f = file.coins[i];
    assert.equal(f.id, c.id);
    for (const k of ['price', 'mcap', 'volume', 'rank']) assert.equal(f[k], c[k], `${c.id}.${k}`);
    for (let j = 0; j < 168; j++) assert.ok(Math.abs(f.spark[j] / c.spark[j] - 1) < 1e-3, `${c.id}[${j}]`);
  }
});
