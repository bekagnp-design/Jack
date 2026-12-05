// What the app tells the user about its link to the chain (pure, unit tested).
// DEMO: the in-app chain is "live" once its history is prefilled. REAL: "live" only after a real
// ste_chainInfo answer, "offline" after consecutive failed polls (even if it was live before).
import type { MessageKey } from './i18n';

export type ConnState = 'starting' | 'connecting' | 'live' | 'offline';

/** consecutive failed head polls before the app says it is offline */
export const OFFLINE_AFTER_FAILURES = 2;

export function connectionState(c: { mode: 'demo' | 'real'; ready: boolean; hasInfo: boolean; failures: number }): ConnState {
  if (c.mode === 'demo') return c.ready ? 'live' : 'starting';
  if (c.failures >= OFFLINE_AFTER_FAILURES) return 'offline';
  return c.ready && c.hasInfo ? 'live' : 'connecting';
}

/** status dot tone: green ONLY when live */
export function connectionTone(s: ConnState): 'ok' | 'gold' | 'danger' {
  return s === 'live' ? 'ok' : s === 'offline' ? 'danger' : 'gold';
}

/** welcome-screen status line */
export function connectionLine(s: ConnState, mode: 'demo' | 'real'): MessageKey {
  if (s === 'offline') return 'net.offline';
  if (mode === 'demo') return s === 'live' ? 'welcome.chainLive' : 'welcome.chainStarting';
  return s === 'live' ? 'welcome.chainLiveReal' : 'welcome.connecting';
}

/** host part of a URL for display ("node.example:8000"); the raw string when it is not a URL */
export function displayHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}
