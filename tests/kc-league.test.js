// KartCoin league client (src/kc/league.js) against an injected fake rpc: argument mapping,
// client-side validation, server error codes, offline/timeout handling (never throws), caching,
// player identity in a fake localStorage.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createLeague, sanitizeName, normalizeTeam, makeUuid, isUuid, defaultName,
  LEAGUE_TEAMS, PLAYER_KEY, LIMITS,
} from '../src/kc/league.js';

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    map: m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

/** fake rpc: handlers[fn](args) -> {data, error} | Promise | throws; records calls */
function fakeRpc(handlers = {}) {
  const calls = [];
  const rpc = async (fn, args, signal) => {
    calls.push({ fn, args, signal });
    const h = handlers[fn];
    if (!h) return { data: null, error: { message: `no handler for ${fn}` } };
    return h(args, signal);
  };
  return { rpc, calls };
}

const ID = '3fa2c0de-1234-4abc-8def-0123456789ab';
const goodResult = { team: 'doge', score: 1234.4, place: 2, finishMs: 52000.7, hash: 'abc:123', mode: 'daily' };

test('constants match the migration allow-list and bounds', () => {
  assert.equal(LEAGUE_TEAMS.length, 20);
  assert.equal(new Set(LEAGUE_TEAMS).size, 20);
  for (const t of ['DOGE', 'SHIB', 'PEPE', 'BONK', 'WIF', 'FLOKI', 'BRETT', 'POPCAT', 'MOG', 'MEW',
    'TURBO', 'FWOG', 'NEIRO', 'PNUT', 'MOODENG', 'PENGU', 'GOAT', 'NOT', 'DOGS', 'FART']) assert.ok(LEAGUE_TEAMS.includes(t), t);
  assert.equal(LIMITS.scoreMax, 2000);
  assert.equal(LIMITS.nameMax, 20);
  assert.equal(LIMITS.topMax, 50);
  assert.equal(PLAYER_KEY, 'kc.player');
});

test('sanitizeName: whitespace collapsed, invisible chars dropped, 20 code points', () => {
  assert.equal(sanitizeName('  Test\tGio\u200b\u202e\n  X '), 'Test Gio X');
  assert.equal(sanitizeName('\u0007\u200b \n'), '');
  assert.equal(sanitizeName(null), '');
  assert.equal(sanitizeName(42), '42');
  const long = 'ნიკა-ძალიან-გრძელი-სახელი-რომელიც';
  assert.equal(Array.from(sanitizeName(long)).length, 20);
  assert.equal(sanitizeName(long), 'ნიკა-ძალიან-გრძელი-ს');
  // emoji count as one character each (like Postgres char_length)
  assert.equal(Array.from(sanitizeName('🏎️'.repeat(30))).length <= 20, true);
  assert.equal(sanitizeName('a'.repeat(19) + ' b'), 'a'.repeat(19)); // trailing space trimmed after cut
});

test('normalizeTeam / uuid helpers', () => {
  assert.equal(normalizeTeam(' pepe '), 'PEPE');
  assert.equal(normalizeTeam('BTC'), null);
  assert.equal(normalizeTeam(undefined), null);
  assert.ok(isUuid(makeUuid()));
  // fallback without randomUUID / without crypto at all
  const noRandomUUID = { getRandomValues: (b) => { for (let i = 0; i < b.length; i++) b[i] = i * 17; return b; } };
  const u1 = makeUuid(noRandomUUID);
  assert.ok(isUuid(u1), u1);
  assert.equal(u1[14], '4');
  let k = 0;
  const u2 = makeUuid(null, () => (k++ % 10) / 10);
  assert.ok(isUuid(u2), u2);
  const throwing = { randomUUID() { throw new Error('insecure context'); }, getRandomValues() { throw new Error('nope'); } };
  assert.ok(isUuid(makeUuid(throwing)));
  assert.equal(defaultName(ID), 'Racer-3FA2');
});

test('getPlayer creates, saves and reuses one identity; setPlayer merges', () => {
  const storage = memStorage();
  const lg = createLeague({ rpc: fakeRpc().rpc, storage, crypto: { randomUUID: () => ID } });
  const p = lg.getPlayer();
  assert.deepEqual(p, { id: ID, name: 'Racer-3FA2', team: null });
  assert.deepEqual(JSON.parse(storage.getItem(PLAYER_KEY)), p);
  // same id again even with a different uuid source
  const lg2 = createLeague({ rpc: fakeRpc().rpc, storage, crypto: { randomUUID: () => makeUuid(null) } });
  assert.equal(lg2.getPlayer().id, ID);

  assert.deepEqual(lg.setPlayer({ name: '  გიორგი  ', team: 'pepe' }), { id: ID, name: 'გიორგი', team: 'PEPE' });
  // invalid values keep the old ones; id cannot be changed
  assert.deepEqual(lg.setPlayer({ name: '\u200b', team: 'BTC', id: 'evil' }), { id: ID, name: 'გიორგი', team: 'PEPE' });
  assert.deepEqual(lg.setPlayer({ team: null }), { id: ID, name: 'გიორგი', team: null });
  assert.equal(JSON.parse(storage.getItem(PLAYER_KEY)).name, 'გიორგი');
  // returned objects are copies
  const q = lg.getPlayer();
  q.name = 'x';
  assert.equal(lg.getPlayer().name, 'გიორგი');
});

test('getPlayer repairs a corrupt or foreign entry, survives broken storage', () => {
  const storage = memStorage({ [PLAYER_KEY]: '{not json' });
  const lg = createLeague({ rpc: fakeRpc().rpc, storage, crypto: { randomUUID: () => ID } });
  assert.equal(lg.getPlayer().id, ID);
  storage.setItem(PLAYER_KEY, JSON.stringify({ id: 'not-a-uuid', name: 'Bob' }));
  const other = '11111111-2222-4333-8444-555555555555';
  const lg2 = createLeague({ rpc: fakeRpc().rpc, storage, crypto: { randomUUID: () => other } });
  assert.deepEqual(lg2.getPlayer(), { id: other, name: 'Racer-1111', team: null });
  storage.setItem(PLAYER_KEY, JSON.stringify({ id: ID.toUpperCase(), name: 'Ana\u0007', team: 'nope' }));
  assert.deepEqual(lg2.getPlayer(), { id: ID, name: 'Ana', team: null });

  const broken = { getItem() { throw new Error('SecurityError'); }, setItem() { throw new Error('QuotaExceeded'); } };
  const lg3 = createLeague({ rpc: fakeRpc().rpc, storage: broken, crypto: { randomUUID: () => ID } });
  const a = lg3.getPlayer();
  assert.equal(a.id, ID);
  lg3.setPlayer({ name: 'Mem' });
  assert.equal(lg3.getPlayer().name, 'Mem'); // kept in memory for the session
  const lg4 = createLeague({ rpc: fakeRpc().rpc, storage: null, crypto: { randomUUID: () => ID } });
  assert.equal(lg4.getPlayer().id, ID);
});

test('submitResult maps arguments to kc_submit and returns the server verdict', async () => {
  const f = fakeRpc({ kc_submit: () => ({ data: { ok: true, day: '2026-12-03' }, error: null }) });
  const storage = memStorage();
  const lg = createLeague({ rpc: f.rpc, storage, crypto: { randomUUID: () => ID } });
  lg.setPlayer({ name: 'Gio' });
  const r = await lg.submitResult(goodResult);
  assert.deepEqual(r, { ok: true, day: '2026-12-03' });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].fn, 'kc_submit');
  assert.deepEqual(f.calls[0].args, {
    p_player: ID, p_name: 'Gio', p_team: 'DOGE', p_score: 1234, p_place: 2,
    p_finish_ms: 52001, p_mode: 'daily', p_hash: 'abc:123',
  });
  // explicit name wins and is cleaned; team falls back to the saved team; defaults
  lg.setPlayer({ team: 'wif' });
  await lg.submitResult({ score: 0, place: 8, finishMs: 15000, name: ' Ana\n B ' });
  assert.deepEqual(f.calls[1].args, {
    p_player: ID, p_name: 'Ana B', p_team: 'WIF', p_score: 0, p_place: 8,
    p_finish_ms: 15000, p_mode: 'quick', p_hash: null,
  });
});

test('submitResult validates before calling the server', async () => {
  const f = fakeRpc({ kc_submit: () => ({ data: { ok: true }, error: null }) });
  const lg = createLeague({ rpc: f.rpc, storage: memStorage(), crypto: { randomUUID: () => ID } });
  const cases = [
    [{ ...goodResult, team: 'BTC' }, 'bad_team'],
    [{ ...goodResult, team: undefined }, 'bad_team'], // no saved team either
    [{ ...goodResult, score: 2001 }, 'bad_score'],
    [{ ...goodResult, score: -1 }, 'bad_score'],
    [{ ...goodResult, score: 'abc' }, 'bad_score'],
    [{ ...goodResult, place: 0 }, 'bad_place'],
    [{ ...goodResult, place: 9 }, 'bad_place'],
    [{ ...goodResult, finishMs: 14999 }, 'bad_finish'],
    [{ ...goodResult, finishMs: 600001 }, 'bad_finish'],
    [{ ...goodResult, finishMs: undefined }, 'bad_finish'],
    [{ ...goodResult, mode: 'ranked' }, 'bad_mode'],
    [{ ...goodResult, hash: 'a b' }, 'bad_hash'],
    [{ ...goodResult, hash: 'x'.repeat(129) }, 'bad_hash'],
  ];
  for (const [input, error] of cases) {
    assert.deepEqual(await lg.submitResult(input), { ok: false, error }, JSON.stringify(input));
  }
  assert.deepEqual(await lg.submitResult(), { ok: false, error: 'bad_team' });
  assert.deepEqual(await lg.submitResult(null), { ok: false, error: 'bad_team' });
  assert.equal(f.calls.length, 0);
  // a nameless player still submits with the default name
  assert.deepEqual(await lg.submitResult({ ...goodResult, name: '\u200b' }), { ok: true });
  assert.equal(f.calls[0].args.p_name, 'Racer-3FA2');
});

test('submitResult passes server refusals through (rate limit has retryAfter)', async () => {
  let reply = { ok: false, error: 'rate_limited', retry_after: 12 };
  const f = fakeRpc({ kc_submit: () => ({ data: reply, error: null }) });
  const lg = createLeague({ rpc: f.rpc, storage: memStorage(), crypto: { randomUUID: () => ID } });
  assert.deepEqual(await lg.submitResult(goodResult), { ok: false, error: 'rate_limited', retryAfter: 12 });
  reply = { ok: false, error: 'daily_limit' };
  assert.deepEqual(await lg.submitResult(goodResult), { ok: false, error: 'daily_limit' });
  reply = { ok: false };
  assert.deepEqual(await lg.submitResult(goodResult), { ok: false, error: 'server' });
  reply = null;
  assert.deepEqual(await lg.submitResult(goodResult), { ok: false, error: 'offline' });
});

test('network failures never throw: offline / timeout', async () => {
  const lg = createLeague({
    rpc: fakeRpc({
      kc_submit: () => { throw new TypeError('Failed to fetch'); },
      kc_team_standings: () => ({ data: null, error: { message: 'FetchError', code: '' } }),
      kc_top_players: () => Promise.reject(new Error('boom')),
    }).rpc,
    storage: memStorage(),
  });
  assert.deepEqual(await lg.submitResult(goodResult), { ok: false, error: 'offline' });
  const s = await lg.teamStandings('day');
  assert.deepEqual(s.rows, []);
  assert.equal(s.source, 'offline');
  const t = await lg.topPlayers({ period: 'week' });
  assert.deepEqual(t.rows, []);
  assert.equal(t.source, 'offline');

  let aborted = false;
  const slow = createLeague({
    timeoutMs: 30,
    storage: memStorage(),
    rpc: (fn, args, signal) => new Promise((resolve) => {
      signal?.addEventListener('abort', () => { aborted = true; });
      setTimeout(() => resolve({ data: { ok: true }, error: null }), 300);
    }),
  });
  const t0 = Date.now();
  assert.deepEqual(await slow.submitResult(goodResult), { ok: false, error: 'timeout' });
  assert.ok(Date.now() - t0 < 250);
  assert.ok(aborted, 'the request is aborted on timeout');
  const st = await slow.teamStandings('week');
  assert.equal(st.source, 'offline');
  assert.equal(st.error, 'timeout');
});

test('not configured -> offline without loading supabase-js', async () => {
  let loads = 0;
  const lg = createLeague({ url: '', key: '', storage: memStorage(), loadClient: async () => { loads++; return {}; } });
  assert.equal(lg.available(), false);
  assert.deepEqual(await lg.submitResult(goodResult), { ok: false, error: 'offline' });
  assert.equal((await lg.teamStandings()).source, 'offline');
  assert.equal(loads, 0);
});

test('default transport: lazy supabase-js client, created once, rpc + abortSignal', async () => {
  let created = 0;
  const seen = [];
  const fakeLib = {
    createClient(url, key, options) {
      created++;
      assert.equal(url, 'https://example.supabase.co');
      assert.equal(key, 'pk');
      assert.equal(options.auth.persistSession, false);
      return {
        rpc(fn, args) {
          const q = {
            signal: null,
            abortSignal(s) { this.signal = s; return this; },
            then(res, rej) {
              seen.push({ fn, args, signal: this.signal });
              const data = fn === 'kc_team_standings'
                ? [{ team: 'PEPE', points: '4200', players: 3, races: 5 }]
                : { ok: true };
              return Promise.resolve({ data, error: null }).then(res, rej);
            },
          };
          return q;
        },
      };
    },
  };
  let loads = 0;
  const lg = createLeague({
    url: 'https://example.supabase.co', key: 'pk', storage: memStorage(),
    loadClient: async () => { loads++; return fakeLib; },
  });
  assert.equal(loads, 0, 'nothing loaded before the first call');
  const s = await lg.teamStandings('day');
  assert.deepEqual(s, { rows: [{ team: 'PEPE', points: 4200, players: 3, races: 5 }], source: 'live' });
  assert.deepEqual(await lg.submitResult(goodResult), { ok: true });
  assert.equal(created, 1);
  assert.equal(loads, 1);
  assert.ok(seen[0].signal, 'abort signal attached');

  // a failed chunk load is retried on the next call
  let fail = true;
  const lg2 = createLeague({
    url: 'https://example.supabase.co', key: 'pk', storage: memStorage(),
    loadClient: async () => { if (fail) throw new Error('chunk failed'); return fakeLib; },
  });
  assert.equal((await lg2.teamStandings('week')).source, 'offline');
  fail = false;
  assert.equal((await lg2.teamStandings('week')).source, 'live');
});

test('teamStandings: period mapping, row coercion, cache + force, invalidated by submit', async () => {
  let t = 1000;
  const f = fakeRpc({
    kc_team_standings: ({ p_period }) => ({
      data: p_period === 'week'
        ? [{ team: 'DOGE', points: 9000, players: 4, races: 9 }, { team: 'BTC', points: 1, players: 1, races: 1 }]
        : [{ team: 'pepe', points: '120', players: '1', races: '1' }],
      error: null,
    }),
    kc_submit: () => ({ data: { ok: true }, error: null }),
  });
  const lg = createLeague({ rpc: f.rpc, storage: memStorage(), now: () => t, cacheMs: 15000 });
  const d = await lg.teamStandings('day');
  assert.deepEqual(d, { rows: [{ team: 'PEPE', points: 120, players: 1, races: 1 }], source: 'live' });
  const w = await lg.teamStandings('week');
  assert.deepEqual(w.rows, [{ team: 'DOGE', points: 9000, players: 4, races: 9 }]); // unknown team dropped
  await lg.teamStandings('year'); // unknown period -> 'day' (cached)
  assert.deepEqual(f.calls.map((c) => c.args.p_period), ['day', 'week']);

  const c = await lg.teamStandings('day');
  assert.equal(c.source, 'cache');
  c.rows[0].points = -1; // callers cannot corrupt the cache
  assert.equal((await lg.teamStandings('day')).rows[0].points, 120);
  assert.equal(f.calls.length, 2);

  assert.equal((await lg.teamStandings('day', { force: true })).source, 'live');
  assert.equal(f.calls.length, 3);
  t += 16000;
  assert.equal((await lg.teamStandings('day')).source, 'live');
  assert.equal(f.calls.length, 4);
  await lg.submitResult(goodResult);
  assert.equal((await lg.teamStandings('day')).source, 'live', 'a submit clears the cache');

  // concurrent calls share one request
  const g = fakeRpc({ kc_team_standings: async () => { await new Promise((r) => setTimeout(r, 10)); return { data: [], error: null }; } });
  const lg2 = createLeague({ rpc: g.rpc, storage: memStorage() });
  const [a, b] = await Promise.all([lg2.teamStandings('week'), lg2.teamStandings('week')]);
  assert.deepEqual(a, b);
  assert.equal(g.calls.length, 1);

  // non-array data is treated as offline
  const h = createLeague({ rpc: fakeRpc({ kc_team_standings: () => ({ data: { nope: 1 }, error: null }) }).rpc, storage: memStorage() });
  assert.equal((await h.teamStandings()).source, 'offline');
});

test('topPlayers: arguments, limit clamp, team filter, row coercion', async () => {
  const f = fakeRpc({
    kc_top_players: ({ p_limit }) => ({
      data: [
        { name: 'Gio', team: 'DOGE', best: 1900, races: '3' },
        { name: '\u200b', team: 'pepe', best: '1500', races: 1 },
        { name: 'Ghost', team: 'XYZ', best: 1, races: 1 },
        ...Array.from({ length: 60 }, (_, i) => ({ name: `R${i}`, team: 'WIF', best: 100 - i, races: 1 })),
      ].slice(0, p_limit + 1),
      error: null,
    }),
  });
  const lg = createLeague({ rpc: f.rpc, storage: memStorage(), cacheMs: 0 });
  const r = await lg.topPlayers({ period: 'week', team: 'doge', limit: 3 });
  assert.deepEqual(f.calls[0].args, { p_period: 'week', p_team: 'DOGE', p_limit: 3 });
  assert.equal(r.source, 'live');
  assert.deepEqual(r.rows.slice(0, 2), [
    { name: 'Gio', team: 'DOGE', best: 1900, races: 3 },
    { name: 'Racer', team: 'PEPE', best: 1500, races: 1 },
  ]);
  assert.ok(r.rows.every((x) => x.team !== null));
  assert.ok(r.rows.length <= 3);

  await lg.topPlayers();
  assert.deepEqual(f.calls[1].args, { p_period: 'day', p_team: null, p_limit: 20 });
  const big = await lg.topPlayers({ limit: 500 });
  assert.equal(f.calls[2].args.p_limit, 50);
  assert.ok(big.rows.length <= 50);
  await lg.topPlayers({ limit: 0, team: '' });
  assert.deepEqual(f.calls[3].args, { p_period: 'day', p_team: null, p_limit: 1 });
  await lg.topPlayers({ limit: 'x' });
  assert.equal(f.calls[4].args.p_limit, 20);

  // unknown team: no request, nobody on the board
  const n = f.calls.length;
  assert.deepEqual(await lg.topPlayers({ team: 'BTC' }), { rows: [], source: 'live' });
  assert.equal(f.calls.length, n);
});

test('module default instance exports never throw in Node (no localStorage)', async () => {
  const mod = await import('../src/kc/league.js');
  const p = mod.getPlayer();
  assert.ok(isUuid(p.id));
  assert.match(p.name, /^Racer-[0-9A-F]{4}$/);
  assert.equal(mod.getPlayer().id, p.id, 'stable within the session');
  assert.equal(mod.setPlayer({ team: 'mog' }).team, 'MOG');
  assert.equal(typeof mod.leagueAvailable(), 'boolean');
  assert.deepEqual(await mod.submitResult({ team: 'BTC' }), { ok: false, error: 'bad_team' });
});
