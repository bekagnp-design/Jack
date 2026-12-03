// KartCoin league client (SITE.md "Shared modules" + "Backend"). Talks to the Supabase project
// "burn-earn" ONLY through the RPCs of supabase/migrations/*_kartcoin_league*.sql:
//   kc_submit, kc_team_standings, kc_top_players  (the table itself is closed to clients).
//
// Rules: never throws to the UI. Reads that fail return { rows: [], source: 'offline' };
// submitResult returns { ok: false, error } with a server code (bad_team, bad_score, bad_place,
// bad_finish, bad_mode, bad_hash, bad_name, bad_player, rate_limited, daily_limit) or a client
// code ('offline', 'timeout'). supabase-js is imported lazily on the first call, so the site's
// first load does not pay for it. League days are UTC dates (the server decides the day).
//
// Honest limit (v1): the server trusts the client inside the validated bounds; replay
// verification comes later (the replay hash is stored for it).

import { SUPABASE_URL, SUPABASE_KEY, netConfigured } from '../net/config.js';

/** The 20 team tickers the server accepts (same list as the migration's allow-list). */
export const LEAGUE_TEAMS = Object.freeze([
  'DOGE', 'SHIB', 'PEPE', 'BONK', 'WIF', 'FLOKI', 'BRETT', 'POPCAT', 'MOG', 'MEW',
  'TURBO', 'FWOG', 'NEIRO', 'PNUT', 'MOODENG', 'PENGU', 'GOAT', 'NOT', 'DOGS', 'FART',
]);
export const LEAGUE_MODES = Object.freeze(['quick', 'daily', 'race']);
export const LIMITS = Object.freeze({
  scoreMax: 2000, placeMin: 1, placeMax: 8, finishMinMs: 15000, finishMaxMs: 600000,
  nameMax: 20, hashMax: 128, topMax: 50, topDefault: 20, minGapMs: 20000, perDay: 80,
});
export const PLAYER_KEY = 'kc.player';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HASH_RE = /^[A-Za-z0-9_:.+/=-]+$/;
// whitespace of any kind -> one space; then invisible / control / bidi characters are dropped
// (mirrors kc_private.kc_submit so what the player sees is what the board shows)
const SPACE_RE = /[\s\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;
// eslint-disable-next-line no-control-regex
// + U+034F (grapheme joiner), U+17B4/17B5 (Khmer inherent vowels), U+FFFC, tag characters
const INVISIBLE_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u115f\u1160\u17b4\u17b5\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufffc\u{E0000}-\u{E007F}]/gu;
// a name needs at least one visible letter or digit (the server checks [[:alnum:]] the same way)
const VISIBLE_RE = /[\p{L}\p{N}]/u;

export const isUuid = (s) => typeof s === 'string' && UUID_RE.test(s);

/** Normalise a ticker ('doge ' -> 'DOGE'); null when it is not one of the 20 teams. */
export function normalizeTeam(t) {
  if (typeof t !== 'string') return null;
  const u = t.trim().toUpperCase();
  return LEAGUE_TEAMS.includes(u) ? u : null;
}

/** Clean a display name like the server does; '' when nothing printable is left. */
export function sanitizeName(name) {
  if (name == null) return '';
  let s = String(name).replace(SPACE_RE, ' ').replace(INVISIBLE_RE, '');
  s = s.replace(/ {2,}/g, ' ').trim();
  // Postgres counts characters (code points), not UTF-16 units
  s = Array.from(s).slice(0, LIMITS.nameMax).join('').trim();
  return VISIBLE_RE.test(s) ? s : '';
}

/** RFC 4122 v4 uuid: crypto.randomUUID, else getRandomValues, else Math.random. */
export function makeUuid(cryptoImpl = globalThis.crypto, rand = Math.random) {
  try {
    if (cryptoImpl && typeof cryptoImpl.randomUUID === 'function') {
      const u = cryptoImpl.randomUUID();
      if (isUuid(u)) return u.toLowerCase();
    }
  } catch { /* fall through */ }
  const b = new Uint8Array(16);
  let filled = false;
  try {
    if (cryptoImpl && typeof cryptoImpl.getRandomValues === 'function') {
      cryptoImpl.getRandomValues(b);
      filled = true;
    }
  } catch { /* fall through */ }
  if (!filled) for (let i = 0; i < 16; i++) b[i] = Math.floor(rand() * 256) & 255;
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Default name for a new player: "Racer-" + 4 hex digits of the id ("Racer-3FA2"). */
export const defaultName = (id) => `Racer-${String(id || '').replace(/-/g, '').slice(0, 4).toUpperCase() || '0000'}`;

const intOr = (v, d) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d);
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const normPeriod = (p) => (p === 'week' ? 'week' : 'day');

function defaultStorage() {
  try {
    const s = globalThis.localStorage;
    if (s && typeof s.getItem === 'function') return s;
  } catch { /* private mode / no DOM */ }
  return null;
}

/**
 * Create a league client. Everything is injectable for tests:
 *   rpc(fn, args, signal) -> Promise<{data, error}>   (replaces supabase-js entirely)
 *   loadClient() -> Promise<{createClient}>            (default: import('@supabase/supabase-js'))
 *   url, key, storage (localStorage-like), crypto, timeoutMs, cacheMs, now()
 */
export function createLeague(opts = {}) {
  const url = opts.url ?? SUPABASE_URL;
  const key = opts.key ?? SUPABASE_KEY;
  const timeoutMs = opts.timeoutMs ?? 8000;
  const cacheMs = opts.cacheMs ?? 15000;
  const now = opts.now || (() => Date.now());
  const loadClient = opts.loadClient || (() => import('@supabase/supabase-js'));
  const cryptoImpl = 'crypto' in opts ? opts.crypto : globalThis.crypto;
  const getStorage = () => ('storage' in opts ? opts.storage : defaultStorage());

  let clientPromise = null;
  let memPlayer = null; // used when storage is missing or throws
  const cache = new Map(); // key -> { at, value }
  const inflight = new Map(); // key -> Promise

  // ---------------------------------------------------------------- transport
  function getClient() {
    if (!clientPromise) {
      clientPromise = Promise.resolve()
        .then(loadClient)
        .then(({ createClient }) => createClient(url, key, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        }))
        .catch((e) => {
          clientPromise = null; // allow a later retry (e.g. the chunk failed to load offline)
          throw e;
        });
    }
    return clientPromise;
  }

  async function defaultRpc(fn, args, signal) {
    const client = await getClient();
    let q = client.rpc(fn, args);
    if (q && typeof q.abortSignal === 'function' && signal) q = q.abortSignal(signal);
    return q;
  }
  const rpcImpl = opts.rpc || defaultRpc;
  const configured = opts.rpc ? true : netConfigured(url, key);

  /** -> { data } or { fail: 'offline' | 'timeout', detail } ; never throws */
  async function call(fn, args) {
    if (!configured) return { fail: 'offline', detail: 'not configured' };
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        try { ctrl?.abort(); } catch { /* ignore */ }
        resolve({ fail: 'timeout' });
      }, timeoutMs);
    });
    const work = (async () => {
      try {
        const res = await rpcImpl(fn, args, ctrl?.signal);
        if (!res || res.error) return { fail: 'offline', detail: res?.error?.message || 'no response' };
        return { data: res.data };
      } catch (e) {
        return { fail: 'offline', detail: e?.message || String(e) };
      }
    })();
    try {
      return await Promise.race([work, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------------------------------------------------------- player identity
  function readStored() {
    const s = getStorage();
    if (!s) return memPlayer;
    try {
      const raw = s.getItem(PLAYER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return memPlayer;
    }
  }
  function writeStored(p) {
    memPlayer = p;
    const s = getStorage();
    if (!s) return;
    try { s.setItem(PLAYER_KEY, JSON.stringify(p)); } catch { /* quota / private mode */ }
  }

  /** -> { id, name, team } ; creates and saves a new player on first use. */
  function getPlayer() {
    let stored = null;
    try { stored = readStored(); } catch { stored = null; }
    const valid = stored && typeof stored === 'object' && isUuid(stored.id);
    const id = valid ? String(stored.id).toLowerCase() : makeUuid(cryptoImpl);
    const name = (valid && sanitizeName(stored.name)) || defaultName(id);
    const team = valid ? normalizeTeam(stored.team) : null;
    const p = { id, name, team };
    if (!valid || stored.name !== name || stored.team !== team || stored.id !== id) writeStored(p);
    return { ...p };
  }

  /** Merge { name?, team? } into the saved player (the id never changes). Returns the player. */
  function setPlayer(patch = {}) {
    const p = getPlayer();
    if (patch && typeof patch === 'object') {
      if ('name' in patch) p.name = sanitizeName(patch.name) || p.name;
      if ('team' in patch) p.team = patch.team == null ? null : normalizeTeam(patch.team) ?? p.team;
    }
    writeStored(p);
    return { ...p };
  }

  // ---------------------------------------------------------------- results
  /**
   * submitResult({ team, score, place, finishMs, name?, hash?, mode? }) -> { ok, error?, retryAfter?, day? }
   * name defaults to the saved player's name; the saved player id is always used.
   */
  async function submitResult(input) {
    const r = input && typeof input === 'object' ? input : {};
    try {
      const player = getPlayer();
      const team = normalizeTeam(r.team ?? player.team);
      if (!team) return { ok: false, error: 'bad_team' };
      const score = intOr(r.score, NaN);
      if (!(score >= 0 && score <= LIMITS.scoreMax)) return { ok: false, error: 'bad_score' };
      const place = intOr(r.place, NaN);
      if (!(place >= LIMITS.placeMin && place <= LIMITS.placeMax)) return { ok: false, error: 'bad_place' };
      const finishMs = intOr(r.finishMs, NaN);
      if (!(finishMs >= LIMITS.finishMinMs && finishMs <= LIMITS.finishMaxMs)) return { ok: false, error: 'bad_finish' };
      const mode = r.mode == null ? 'quick' : String(r.mode).trim().toLowerCase();
      if (!LEAGUE_MODES.includes(mode)) return { ok: false, error: 'bad_mode' };
      const hash = r.hash == null || r.hash === '' ? null : String(r.hash).trim();
      if (hash !== null && (hash.length > LIMITS.hashMax || !HASH_RE.test(hash))) return { ok: false, error: 'bad_hash' };
      const name = sanitizeName(r.name ?? player.name) || player.name;

      const res = await call('kc_submit', {
        p_player: player.id, p_name: name, p_team: team, p_score: score, p_place: place,
        p_finish_ms: finishMs, p_mode: mode, p_hash: hash,
      });
      if (res.fail) return { ok: false, error: res.fail };
      const d = res.data && typeof res.data === 'object' ? res.data : null;
      if (!d) return { ok: false, error: 'offline' };
      if (d.ok === true) {
        cache.clear(); // the boards changed
        return d.day ? { ok: true, day: String(d.day) } : { ok: true };
      }
      const out = { ok: false, error: typeof d.error === 'string' ? d.error : 'server' };
      if (Number.isFinite(Number(d.retry_after))) out.retryAfter = Number(d.retry_after);
      return out;
    } catch {
      return { ok: false, error: 'offline' };
    }
  }

  // ---------------------------------------------------------------- boards
  async function cached(cacheKey, force, load) {
    const hit = cache.get(cacheKey);
    if (!force && hit && now() - hit.at < cacheMs) return { rows: hit.rows.map((x) => ({ ...x })), source: 'cache' };
    if (inflight.has(cacheKey)) return inflight.get(cacheKey);
    const p = (async () => {
      try {
        const out = await load();
        if (out.source === 'live') cache.set(cacheKey, { at: now(), rows: out.rows.map((x) => ({ ...x })) });
        return out;
      } catch {
        return { rows: [], source: 'offline' };
      } finally {
        inflight.delete(cacheKey);
      }
    })();
    inflight.set(cacheKey, p);
    return p;
  }

  /** teamStandings('day'|'week', {force}) -> { rows: [{team, points, players, races}], source } */
  function teamStandings(period = 'day', { force = false } = {}) {
    const per = normPeriod(period);
    return cached(`teams:${per}`, force, async () => {
      const res = await call('kc_team_standings', { p_period: per });
      if (res.fail || !Array.isArray(res.data)) return { rows: [], source: 'offline', error: res.fail || 'bad_data' };
      const rows = res.data
        .map((x) => ({ team: normalizeTeam(x?.team), points: num(x?.points), players: num(x?.players), races: num(x?.races) }))
        .filter((x) => x.team);
      return { rows, source: 'live' };
    });
  }

  /** topPlayers({period, team?, limit?, force?}) -> { rows: [{name, team, best, races}], source } */
  function topPlayers({ period = 'day', team = null, limit = LIMITS.topDefault, force = false } = {}) {
    const per = normPeriod(period);
    const t = team == null || team === '' ? null : normalizeTeam(team);
    if (team != null && team !== '' && !t) return Promise.resolve({ rows: [], source: 'live' }); // unknown team: nobody
    const lim = Math.min(LIMITS.topMax, Math.max(1, intOr(limit, LIMITS.topDefault)));
    return cached(`top:${per}:${t || '*'}:${lim}`, force, async () => {
      const res = await call('kc_top_players', { p_period: per, p_team: t, p_limit: lim });
      if (res.fail || !Array.isArray(res.data)) return { rows: [], source: 'offline', error: res.fail || 'bad_data' };
      const rows = res.data
        .map((x) => ({ name: sanitizeName(x?.name) || 'Racer', team: normalizeTeam(x?.team), best: num(x?.best), races: num(x?.races) }))
        .filter((x) => x.team)
        .slice(0, lim);
      return { rows, source: 'live' };
    });
  }

  return {
    submitResult, teamStandings, topPlayers, getPlayer, setPlayer,
    available: () => configured,
    clearCache: () => cache.clear(),
  };
}

// ---------------------------------------------------------------- default instance (the app)
let shared = null;
const league = () => {
  if (!shared) shared = createLeague();
  return shared;
};

export const submitResult = (r) => league().submitResult(r);
export const teamStandings = (period, o) => league().teamStandings(period, o);
export const topPlayers = (o) => league().topPlayers(o);
export const getPlayer = () => league().getPlayer();
export const setPlayer = (patch) => league().setPlayer(patch);
export const leagueAvailable = () => league().available();
