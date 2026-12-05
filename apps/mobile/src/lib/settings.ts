// App settings (not secret). Validated on load so a corrupted value can never select a bad backend.
import { validateRpcUrl } from '@/lib/chain/httpRpc';
import type { Lang } from '@/lib/i18n';

export type BackendMode = 'demo' | 'real';

export interface Settings {
  v: 1;
  lang: Lang;
  backend: BackendMode;
  rpcUrl: string;
  serverUrl: string;
  /** feed videos start muted; the sound button flips this and it is remembered */
  muted: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  v: 1,
  lang: 'ka',
  backend: 'demo',
  rpcUrl: 'http://127.0.0.1:8000/rpc',
  serverUrl: 'http://127.0.0.1:8787',
  muted: true,
};

export function parseSettings(raw: string | null): Settings {
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const o = JSON.parse(raw) as Partial<Settings>;
    return {
      v: 1,
      lang: o.lang === 'en' ? 'en' : 'ka',
      backend: o.backend === 'real' ? 'real' : 'demo',
      rpcUrl: typeof o.rpcUrl === 'string' && validateRpcUrl(o.rpcUrl) ? o.rpcUrl : DEFAULT_SETTINGS.rpcUrl,
      serverUrl: typeof o.serverUrl === 'string' && validateRpcUrl(o.serverUrl) ? o.serverUrl : DEFAULT_SETTINGS.serverUrl,
      muted: o.muted !== false,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}
