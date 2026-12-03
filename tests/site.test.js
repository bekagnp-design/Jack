// KartCoin site (index.html): pure helpers, routes, i18n and the "no three.js" rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  escapeHtml, filterCoins, searchCoins, sortCoins, marketTotals, sparkPoints, downsample, chartGeometry,
  nearestIndex, seriesChange, msToUtcMidnight, formatCountdown, leagueDay, placeOf, fullStandings, playUrl,
  pctLabel, trend, groupInt, cleanName, FILTERS, clockTime,
} from '../src/site/logic.js';
import { parseHash, hrefFor, tabFor } from '../src/site/router.js';
import { STR, LANGS, t, pickLang, loadLang, saveLang, trackKey } from '../src/site/i18n.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const COINS = [
  { id: 'dogecoin', symbol: 'doge', name: 'Dogecoin', price: 0.18, mcap: 27e9, volume: 5e9, ch24h: 2, rank: 8, solana: false },
  { id: 'bonk', symbol: 'bonk', name: 'Bonk', price: 0.00001268, mcap: 1e9, volume: 2e8, ch24h: -2.6, rank: 57, solana: true },
  { id: 'dogwifcoin', symbol: 'wif', name: 'dogwifhat', price: 0.61, mcap: 6.1e8, volume: 1e8, ch24h: -5, rank: 78, solana: true },
  { id: 'spx6900', symbol: 'spx', name: 'SPX6900', price: 0.61, mcap: 5.7e8, volume: null, ch24h: 2.6, rank: 82, solana: false },
  { id: 'mystery', symbol: 'mys', name: 'Mystery', price: null, mcap: null, volume: null, ch24h: null, rank: null, solana: false },
];
const TEAM_IDS = new Set(['dogecoin', 'bonk', 'dogwifcoin']);
const isTeam = (c) => TEAM_IDS.has(c.id);

test('escapeHtml escapes markup and quotes', () => {
  assert.equal(escapeHtml(`<img src=x onerror="a('b')">&`), '&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(12), '12');
});

test('market filters: all / solana / teams / gainers / losers', () => {
  assert.deepEqual(FILTERS, ['all', 'solana', 'teams', 'gainers', 'losers']);
  assert.equal(filterCoins(COINS, 'all').length, 5);
  assert.deepEqual(filterCoins(COINS, 'solana').map((c) => c.id), ['bonk', 'dogwifcoin']);
  assert.deepEqual(filterCoins(COINS, 'teams', isTeam).map((c) => c.id), ['dogecoin', 'bonk', 'dogwifcoin']);
  assert.deepEqual(filterCoins(COINS, 'gainers').map((c) => c.id), ['spx6900', 'dogecoin']);
  assert.deepEqual(filterCoins(COINS, 'losers').map((c) => c.id), ['dogwifcoin', 'bonk']);
  assert.deepEqual(filterCoins(null, 'all'), []);
  // input is not mutated
  assert.equal(COINS[0].id, 'dogecoin');
});

test('search matches symbol / name / id, exact symbol first, "$" ignored', () => {
  assert.deepEqual(searchCoins(COINS, '').length, 5);
  assert.deepEqual(searchCoins(COINS, 'BONK').map((c) => c.id), ['bonk']);
  assert.deepEqual(searchCoins(COINS, '$wif').map((c) => c.id), ['dogwifcoin']);
  assert.deepEqual(searchCoins(COINS, 'dog').map((c) => c.id), ['dogecoin', 'dogwifcoin']);
  assert.deepEqual(searchCoins(COINS, 'doge').map((c) => c.id)[0], 'dogecoin');
  assert.deepEqual(searchCoins(COINS, 'zzz'), []);
});

test('sorting by rank / price / 24h, missing values last', () => {
  assert.deepEqual(sortCoins(COINS, 'rank').map((c) => c.rank), [8, 57, 78, 82, null]);
  assert.deepEqual(sortCoins(COINS, 'rank', -1).map((c) => c.rank), [82, 78, 57, 8, null]);
  assert.deepEqual(sortCoins(COINS, 'price').map((c) => c.id).slice(0, 2).sort(), ['dogwifcoin', 'spx6900']);
  assert.equal(sortCoins(COINS, 'price').at(-1).id, 'mystery');
  assert.deepEqual(sortCoins(COINS, 'ch24h').map((c) => c.ch24h), [2.6, 2, -2.6, -5, null]);
  assert.deepEqual(sortCoins(COINS, 'ch24h', 1).map((c) => c.ch24h), [-5, -2.6, 2, 2.6, null]);
  assert.deepEqual(sortCoins(COINS, 'bogus').map((c) => c.rank)[0], 8);
});

test('market totals: sum of mcap / volume and mcap-weighted 24h change', () => {
  const tot = marketTotals([
    { mcap: 110, volume: 5, ch24h: 10 }, // was 100
    { mcap: 90, volume: 7, ch24h: -10 }, // was 100
    { mcap: null, volume: null, ch24h: 50 },
  ]);
  assert.equal(tot.mcap, 200);
  assert.equal(tot.volume, 12);
  assert.equal(tot.count, 2);
  assert.ok(Math.abs(tot.ch24h - 0) < 1e-9);
  assert.equal(marketTotals([]).ch24h, null);
});

test('sparkline points fit the box', () => {
  assert.equal(sparkPoints([1], 64, 28), '');
  const pts = sparkPoints([1, 3, 2], 64, 28, 2).split(' ').map((p) => p.split(',').map(Number));
  assert.equal(pts.length, 3);
  assert.deepEqual(pts[0], [0, 26]);
  assert.deepEqual(pts[1], [32, 2]);
  assert.equal(pts[2][0], 64);
  // flat series does not divide by zero
  assert.ok(!sparkPoints([5, 5, 5]).includes('NaN'));
});

test('chart geometry, downsample and nearest index', () => {
  assert.equal(chartGeometry([[0, 1]]), null);
  const g = chartGeometry([[0, 1], [10, 3], [20, 2]], 360, 200, 10, 10);
  assert.equal(g.xs[0], 0);
  assert.equal(g.xs[2], 360);
  assert.equal(g.ys[1], 10); // max at the top padding
  assert.equal(g.ys[0], 190); // min at the bottom padding
  assert.equal(g.maxI, 1);
  assert.equal(g.minI, 0);
  assert.ok(g.line.startsWith('M0 190L180 10'));
  assert.ok(g.area.endsWith('L360 200L0 200Z'));
  const many = Array.from({ length: 1000 }, (_, i) => [i, i]);
  const d = downsample(many, 100);
  assert.equal(d.length, 100);
  assert.deepEqual(d[0], [0, 0]);
  assert.deepEqual(d[99], [999, 999]);
  assert.equal(nearestIndex([0, 10, 20, 30], 14), 1);
  assert.equal(nearestIndex([0, 10, 20, 30], 16), 2);
  assert.equal(nearestIndex([0, 10, 20, 30], -5), 0);
  assert.equal(nearestIndex([0, 10, 20, 30], 99), 3);
  assert.equal(nearestIndex([], 3), -1);
  assert.equal(seriesChange(100, 110).toFixed(6), (10).toFixed(6));
  assert.equal(seriesChange(0, 1), null);
});

test('daily countdown to UTC midnight and league day', () => {
  const now = Date.UTC(2026, 11, 3, 18, 17, 50);
  assert.equal(msToUtcMidnight(now), (5 * 3600 + 42 * 60 + 10) * 1000);
  assert.equal(formatCountdown(msToUtcMidnight(now)), '05:42:10');
  assert.equal(formatCountdown(-5), '00:00:00');
  assert.equal(msToUtcMidnight(Date.UTC(2026, 11, 3)), 86400000);
  assert.equal(leagueDay(Date.UTC(2026, 11, 1, 5)), 1);
  assert.equal(leagueDay(Date.UTC(2026, 11, 3, 23, 59)), 3);
  assert.equal(clockTime(0), '');
  assert.match(clockTime(Date.now()), /^\d\d:\d\d$/);
});

test('league helpers: place and full standings never invent points', () => {
  const rows = [{ team: 'PEPE', points: 50, players: 2, races: 3 }, { team: 'DOGE', points: '20', players: 1, races: 1 }];
  assert.equal(placeOf(rows, 'DOGE'), 2);
  assert.equal(placeOf(rows, 'WIF'), 0);
  assert.equal(placeOf(null, 'WIF'), 0);
  const full = fullStandings(rows, ['DOGE', 'PEPE', 'WIF', 'BONK']);
  assert.deepEqual(full.map((r) => r.team), ['PEPE', 'DOGE', 'WIF', 'BONK']);
  assert.equal(full[1].points, 20);
  assert.deepEqual(full[2], { team: 'WIF', points: 0, players: 0, races: 0 });
});

test('play link is a quick daily race for the team, back to the site', () => {
  assert.equal(playUrl('PEPE'), 'race.html?quick=1&daily=1&team=PEPE&from=site');
  assert.equal(playUrl('$wif', { daily: false }), 'race.html?quick=1&team=WIF&from=site');
  assert.equal(playUrl('<x>"'), 'race.html?quick=1&daily=1&team=X&from=site');
  assert.equal(playUrl(''), 'race.html?quick=1&daily=1&from=site');
});

test('number labels', () => {
  assert.equal(pctLabel(3.214), '▲ 3.21%');
  assert.equal(pctLabel(-12.34), '▼ 12.3%');
  assert.equal(pctLabel(0.001), '0.00%');
  assert.equal(pctLabel(null), '—');
  assert.equal(pctLabel(2500), '▲ 2500%');
  assert.equal(trend(1), 'up');
  assert.equal(trend(-1), 'dn');
  assert.equal(trend(0), 'flat');
  assert.equal(trend(undefined), 'flat');
  assert.equal(groupInt(1240), '1\u202f240');
  assert.equal(groupInt(18420.6), '18\u202f421');
  assert.equal(groupInt(-1000000), '-1\u202f000\u202f000');
  assert.equal(groupInt('x'), '—');
  assert.equal(cleanName('  gio   <b>kart</b>  '), 'gio bkart/b');
  assert.equal(cleanName('a'.repeat(40)).length, 20);
});

test('hash routes', () => {
  assert.deepEqual(parseHash(''), { name: 'home' });
  assert.deepEqual(parseHash('#/'), { name: 'home' });
  assert.deepEqual(parseHash('#/markets'), { name: 'markets' });
  assert.deepEqual(parseHash('#/coin/pepe'), { name: 'coin', id: 'pepe' });
  assert.deepEqual(parseHash('#/coin/Dog-Wif%20Coin'), { name: 'coin', id: 'dog-wifcoin' });
  assert.deepEqual(parseHash('#/coin/'), { name: 'markets' });
  assert.deepEqual(parseHash('#/league?x=1'), { name: 'league' });
  assert.deepEqual(parseHash('#/ME'), { name: 'me' });
  assert.deepEqual(parseHash('#/nope'), { name: 'home' });
  assert.equal(hrefFor('coin', 'first-neiro-on-ethereum'), '#/coin/first-neiro-on-ethereum');
  assert.equal(hrefFor('home'), '#/');
  assert.equal(hrefFor('league'), '#/league');
  assert.equal(tabFor({ name: 'coin', id: 'x' }), 'markets');
  assert.equal(tabFor({ name: 'me' }), 'me');
  for (const h of ['#/', '#/markets', '#/league', '#/me', '#/coin/bonk']) {
    const r = parseHash(h);
    assert.deepEqual(parseHash(hrefFor(r.name, r.id)), r);
  }
});

test('i18n: Georgian default, same keys in ka and en, substitution', () => {
  assert.deepEqual(LANGS, ['ka', 'en']);
  assert.deepEqual(Object.keys(STR.ka).sort(), Object.keys(STR.en).sort());
  for (const l of LANGS) for (const [k, v] of Object.entries(STR[l])) assert.ok(typeof v === 'string' && v.length > 0, `${l}.${k}`);
  assert.equal(pickLang(undefined), 'ka');
  assert.equal(pickLang('ru'), 'ka');
  assert.equal(pickLang('en'), 'en');
  assert.equal(t('en', 'daily_title', { n: 3 }), 'Meme Cup · day 3');
  assert.equal(t('ka', 'daily_title', { n: 3 }), 'Meme Cup · დღე 3');
  assert.equal(t('xx', 'nav_home'), STR.ka.nav_home);
  assert.equal(t('en', 'no_such_key'), 'no_such_key');
  assert.match(t('ka', 'nfa'), /ფინანსური რჩევა/);
  assert.match(t('en', 'nfa'), /investment advice/i);
  const mem = new Map();
  const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) };
  assert.equal(loadLang(storage), 'ka');
  assert.equal(saveLang('en', storage), 'en');
  assert.equal(loadLang(storage), 'en');
  assert.equal(loadLang(null), 'ka');
  assert.equal(trackKey('moon'), 'track_moon');
  assert.equal(trackKey({ id: 'city' }), 'track_city');
  assert.equal(trackKey('???'), 'track_lake');
});

// ------------------------------------------------------------------ page wiring
function importsOf(file) {
  const src = readFileSync(file, 'utf8');
  const out = [];
  for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g)) {
    out.push(m[1] || m[2] || m[3]);
  }
  return out;
}

test('index.html is the KartCoin site page and loads src/site/main.js', () => {
  const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
  assert.match(html, /<script type="module" src="\/src\/site\/main\.js"><\/script>/);
  assert.match(html, /<html lang="ka">/);
  assert.match(html, /viewport-fit=cover/);
  assert.doesNotMatch(html, /user-scalable=no/); // pinch zoom stays available (accessibility)
  assert.doesNotMatch(html, /src\/main\.js/); // the game lives on race.html
});

test('the site bundle never imports three.js (fast first load)', () => {
  const seen = new Set();
  const bare = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of importsOf(file)) {
      if (spec.startsWith('.')) {
        const next = resolve(dirname(file), spec);
        // the shared kc modules are written by other agents; skip if not present in this checkout
        if (existsSync(next)) walk(next);
        else assert.match(next, /src[\\/]kc[\\/]/, `missing import ${spec} from ${file}`);
      } else bare.add(spec);
    }
  };
  walk(resolve(ROOT, 'src/site/main.js'));
  assert.ok(seen.size >= 8, 'walked the site modules');
  for (const f of seen) assert.doesNotMatch(f, /src[\\/](render|sim[\\/](race|kart|track)\.js|main\.js$)/, `heavy module in site bundle: ${f}`);
  for (const b of bare) assert.ok(b !== 'three' && !b.startsWith('three/'), `site imports ${b}`);
});
