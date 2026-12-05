import { en } from './en';
import { ka, type MessageKey } from './ka';

export type Lang = 'ka' | 'en';
export type { MessageKey };

const dicts: Record<Lang, Record<MessageKey, string>> = { ka, en };

/** Translate with `{name}` placeholders. Unknown keys return the key (never throws). */
export function translate(lang: Lang, key: MessageKey, vars?: Record<string, string | number>): string {
  const s = dicts[lang][key] ?? dicts.ka[key] ?? key;
  if (!vars) return s;
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export function hasKey(k: string): k is MessageKey {
  return k in ka;
}

/** Error code -> message key (falls back to err.generic). */
export function errorText(lang: Lang, code: string): string {
  const k = 'err.' + code;
  return hasKey(k) ? translate(lang, k) : translate(lang, 'err.generic', { code });
}

export const LANGS: Lang[] = ['ka', 'en'];
