// Online play configuration (see NETCODE.md). The Supabase project "burn-earn"
// (ref zdtphgtnzpvwdcizzctt). The key is the PUBLISHABLE key: public by design, it ships in
// the client bundle. Never put a secret / service_role key here.

export const SUPABASE_URL = 'https://zdtphgtnzpvwdcizzctt.supabase.co';
export const SUPABASE_KEY = 'sb_publishable_p9NMHekieYIjvGCwcvzg4g_-aau_5uj';

/** Max humans per room (the grid has 8 slots; bots fill the rest). */
export const ROOM_MAX_PLAYERS = 8;

/**
 * Realtime "events per second" the project may use (Supabase Free plan: 100 per project,
 * counting every message sent by AND delivered to a client). The host picks the send rate
 * of a race from this (race-net.js pickRates), so one room stays inside the plan. Raise it
 * after an upgrade (Pro: 500, Pro without spend cap / Team: 2500).
 */
export const REALTIME_EVENTS_PER_SEC = 100;

/** Share of REALTIME_EVENTS_PER_SEC one room may use (leave room for a second room / lobby). */
export const ROOM_BUDGET_SHARE = 0.8;

/** True when a real backend is configured. */
export function netConfigured(url = SUPABASE_URL, key = SUPABASE_KEY) {
  return typeof url === 'string' && url.length > 0 && typeof key === 'string' && key.length > 0;
}

/** URL flag helper (?net=local, ?netloss=0.2, ?netlag=120). */
export function netParam(name, search = typeof location !== 'undefined' ? location.search : '') {
  try {
    return new URLSearchParams(search || '').get(name);
  } catch {
    return null;
  }
}

/**
 * Online play offered on this page? True when Supabase is configured or ?net=local asks for
 * the BroadcastChannel transport. (It says nothing about reachability: a SupabaseTransport
 * join can still fail with a friendly NetError.)
 */
export function netAvailable(search, cfg = {}) {
  if (netParam('net', search) === 'local' && typeof BroadcastChannel !== 'undefined') return true;
  if (netParam('net', search) === 'off') return false;
  return netConfigured(cfg.url ?? SUPABASE_URL, cfg.key ?? SUPABASE_KEY);
}
