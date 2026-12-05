// Explorer configuration from the page URL.
//   ?rpc=http://127.0.0.1:8000/rpc   -> read a real node over JSON-RPC (HTTP, polling)
//   (no rpc)                          -> demo mode: the core simulator runs in the browser
//   ?lang=ka|en                       -> UI language (default Georgian, remembered in localStorage)
//   ?seed=abc                         -> demo chain seed (same seed = same demo chain)
import type { Lang } from './i18n.js';

export type Mode = 'demo' | 'rpc';

export interface ExplorerConfig {
  mode: Mode;
  rpcUrl: string | null;
  lang: Lang | null;
  seed: string;
}

export const DEFAULT_SEED = 'ste-explorer';
const SEED_RE = /^[A-Za-z0-9_-]{1,32}$/;

/**
 * Accept only absolute http(s) URLs without credentials, max 512 chars. Returns the normalized URL
 * or null. (The URL comes from the address bar, so it is untrusted: it is only ever used as a
 * fetch target, never rendered as markup.)
 */
export function validateRpcUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim();
  if (v.length === 0 || v.length > 512) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  if (!u.hostname) return null;
  return u.toString();
}

export function parseConfig(search: string): ExplorerConfig {
  const q = new URLSearchParams(search);
  const rpcRaw = q.get('rpc');
  const rpcUrl = validateRpcUrl(rpcRaw);
  const langRaw = q.get('lang');
  const lang: Lang | null = langRaw === 'ka' || langRaw === 'en' ? langRaw : null;
  const seedRaw = q.get('seed');
  const seed = seedRaw && SEED_RE.test(seedRaw) ? seedRaw : DEFAULT_SEED;
  return { mode: rpcUrl ? 'rpc' : 'demo', rpcUrl, lang, seed };
}

/** True if the user asked for an RPC URL but it was rejected (shown as a warning). */
export function rpcRejected(search: string): boolean {
  const q = new URLSearchParams(search);
  return q.has('rpc') && validateRpcUrl(q.get('rpc')) === null;
}
