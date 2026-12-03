// League submit for the quick race, browser only. src/kc/league.js (backend agent, SITE.md:
// { submitResult, getPlayer }) is loaded lazily so the race starts without supabase-js; when the
// module is absent from the build or the network is down the result is honestly "not saved".

import { tgUserName } from '../ui/telegram.js';

// import.meta.glob: bundles league.js when it exists, resolves to {} (no build error) when not
const LEAGUE = import.meta.glob('../kc/league.js');
const SUBMIT_TIMEOUT_MS = 9000;

let leaguePromise = null;
/** @returns {Promise<{submitResult?:Function, getPlayer?:Function}|null>} */
export function loadLeague() {
  if (!leaguePromise) {
    const load = LEAGUE['../kc/league.js'];
    leaguePromise = load ? load().catch((err) => (console.warn('[quick] league module failed to load', err), null)) : Promise.resolve(null);
  }
  return leaguePromise;
}

/** The player's display name: league profile, else the Telegram first name, else ''. */
export async function playerName() {
  try {
    const lg = await loadLeague();
    const p = lg?.getPlayer?.();
    if (p && typeof p.name === 'string' && p.name.trim()) return p.name.trim().slice(0, 20);
  } catch {}
  return (tgUserName() || '').slice(0, 20);
}

const looksOffline = (err) => /offline|network|fetch|timeout|failed to|abort|unavailable|not configured/i.test(String(err || ''));

/**
 * Submit one race. Never throws.
 * @param {{team:string, score:number, place:number, finishMs:number, hash:string, mode:'daily'|'quick'}} r
 * @returns {Promise<{state:'saved'|'offline'|'error', error?:string}>}
 */
export async function submitQuick(r) {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { state: 'offline' };
    const lg = await loadLeague();
    if (!lg || typeof lg.submitResult !== 'function') return { state: 'offline' };
    const name = await playerName();
    const res = await Promise.race([
      lg.submitResult({ ...r, name }),
      new Promise((resolve) => setTimeout(() => resolve({ ok: false, error: 'timeout' }), SUBMIT_TIMEOUT_MS)),
    ]);
    if (res && res.ok) return { state: 'saved' };
    const error = String(res?.error || 'unknown');
    return looksOffline(error) ? { state: 'offline', error } : { state: 'error', error };
  } catch (err) {
    return { state: 'offline', error: String(err?.message || err) };
  }
}
