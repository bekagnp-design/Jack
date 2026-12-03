// KartCoin site: data store. Wraps the shared kc modules (which never throw by contract;
// we still guard) and notifies the screens when anything changes.
import { fetchMarkets, fetchChart } from '../kc/market.js';
import { teamStandings, topPlayers, getPlayer, setPlayer } from '../kc/league.js';
import { teamByTicker, TEAMS } from '../kc/teams.js';

const safe = async (fn, fallback) => {
  try {
    const r = await fn();
    return r ?? fallback;
  } catch {
    return fallback;
  }
};

export function createStore() {
  const listeners = new Set();
  const state = {
    markets: { status: 'idle', coins: [], source: null, updatedAt: null },
    standings: {}, // period -> {status, rows, source}
    players: {}, // `${period}|${team}` -> {status, rows, source}
    charts: {}, // `${id}|${days}` -> {status, points, source}
    player: readPlayer(),
  };
  let pending = 0;
  const emit = () => { for (const fn of listeners) fn(state); };

  function readPlayer() {
    let p = null;
    try { p = getPlayer(); } catch { /* ignore */ }
    const team = teamByTicker(p?.team)?.ticker || TEAMS[2]?.ticker || 'PEPE';
    return { id: p?.id || '', name: p?.name || '', team };
  }

  async function track(promise) {
    pending++;
    emit();
    try { return await promise; } finally { pending--; emit(); }
  }

  return {
    state,
    get busy() { return pending > 0; },
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },

    async loadMarkets({ force = false } = {}) {
      const m = state.markets;
      if (m.status === 'loading') return;
      m.status = m.coins.length ? 'refreshing' : 'loading';
      const r = await track(safe(() => fetchMarkets({ force }), null));
      if (r && Array.isArray(r.coins)) {
        state.markets = { status: 'ok', coins: r.coins, source: r.source || 'sample', updatedAt: r.updatedAt ?? Date.now() };
      } else {
        state.markets = { ...m, status: m.coins.length ? 'ok' : 'error' };
      }
      emit();
    },

    async loadStandings(period = 'day') {
      const cur = state.standings[period];
      if (cur?.status === 'loading') return;
      state.standings[period] = { rows: cur?.rows || [], source: cur?.source || null, status: cur ? 'refreshing' : 'loading' };
      const r = await track(safe(() => teamStandings(period), { rows: [], source: 'offline' }));
      state.standings[period] = { status: 'ok', rows: Array.isArray(r.rows) ? r.rows : [], source: r.source || 'offline' };
      emit();
    },

    async loadPlayers(period = 'day', team = '', limit = 10) {
      const key = `${period}|${team}|${limit}`;
      const cur = state.players[key];
      if (cur?.status === 'loading') return;
      state.players[key] = { rows: cur?.rows || [], source: cur?.source || null, status: cur ? 'refreshing' : 'loading' };
      const opts = { period, limit };
      if (team) opts.team = team;
      const r = await track(safe(() => topPlayers(opts), { rows: [], source: 'offline' }));
      state.players[key] = { status: 'ok', rows: Array.isArray(r.rows) ? r.rows : [], source: r.source || 'offline' };
      emit();
    },
    playersKey: (period = 'day', team = '', limit = 10) => `${period}|${team}|${limit}`,

    async loadChart(id, days) {
      const key = `${id}|${days}`;
      const cur = state.charts[key];
      if (cur && (cur.status === 'loading' || (cur.status === 'ok' && Date.now() - cur.at < 60_000))) return;
      state.charts[key] = { status: 'loading', points: cur?.points || [], source: cur?.source || null };
      emit();
      const r = await safe(() => fetchChart(id, days), { points: [], source: 'error' });
      state.charts[key] = { status: 'ok', points: Array.isArray(r.points) ? r.points : [], source: r.source || 'sample', at: Date.now() };
      emit();
    },

    /** Save through league.setPlayer and show what was actually stored (an empty name keeps
     *  the old one there, so the screen must not show '' either). */
    savePlayer(patch) {
      let saved = false;
      try { setPlayer(patch); saved = true; } catch { /* ignore */ }
      state.player = saved ? readPlayer() : { ...state.player, ...patch };
      emit();
    },

    /** Refresh what is already loaded (markets + standings + player lists). */
    refreshAll({ force = false } = {}) {
      this.loadMarkets({ force });
      for (const p of Object.keys(state.standings)) this.loadStandings(p);
      for (const k of Object.keys(state.players)) {
        const [period, team, limit] = k.split('|');
        this.loadPlayers(period, team, Number(limit) || 10);
      }
    },
  };
}

/** Local race stats saved by the game on this device. */
export function localStats(storage = globalThis.localStorage) {
  const read = (k) => { try { return JSON.parse(storage?.getItem(k) || 'null'); } catch { return null; } };
  const kc = read('kc.stats') || {};
  const be = read('be.stats') || {};
  const races = Number(kc.races) || Number(be.races) || 0;
  const best = Number(kc.best) || Number(kc.bestScore) || 0;
  return { races, best };
}
