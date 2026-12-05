// Display formatting. Amounts arrive as decimal strings (JSON wire form) or bigint base units
// (1 STE = 10^9). All math is bigint; nothing here is consensus code.
import type { Lang } from './i18n.js';

const BASE = 1_000_000_000n;
const AMOUNT_RE = /^-?(0|[1-9][0-9]{0,40})$/;

/** Parse a wire amount ("123") into bigint; invalid input -> null (never throws). */
export function toBig(v: string | bigint | number | null | undefined): bigint | null {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') return Number.isSafeInteger(v) ? BigInt(v) : null;
  if (typeof v !== 'string' || !AMOUNT_RE.test(v)) return null;
  return BigInt(v);
}

/** 1234567 -> "1,234,567" (thin grouping with commas, works for bigint). */
export function groupDigits(s: string): string {
  const neg = s.startsWith('-');
  const digits = neg ? s.slice(1) : s;
  const out = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return neg ? '-' + out : out;
}

/**
 * Base units -> "1,234.56" (rounded DOWN to `decimals`, trailing zeros trimmed unless `fixed`).
 * Very small non-zero amounts show as "<0.01".
 */
export function fmtSte(v: string | bigint | null | undefined, decimals = 2, fixed = false): string {
  const a = toBig(v ?? null);
  if (a === null) return '–';
  const neg = a < 0n;
  const abs = neg ? -a : a;
  const d = Math.max(0, Math.min(9, decimals));
  const whole = abs / BASE;
  let frac = (abs % BASE).toString().padStart(9, '0').slice(0, d);
  if (!fixed) frac = frac.replace(/0+$/, '');
  if (abs > 0n && whole === 0n && /^0*$/.test(frac) && d < 9) {
    return (neg ? '>-' : '<') + '0.' + '0'.repeat(Math.max(0, d - 1)) + '1';
  }
  return (neg ? '-' : '') + groupDigits(whole.toString()) + (frac ? '.' + frac : '');
}

/** Compact STE: 1.2B, 342.2M, 12.5K, 950.25 */
export function fmtSteCompact(v: string | bigint | null | undefined): string {
  const a = toBig(v ?? null);
  if (a === null) return '–';
  const whole = a / BASE;
  const units: [bigint, string][] = [
    [1_000_000_000n, 'B'],
    [1_000_000n, 'M'],
    [1_000n, 'K'],
  ];
  for (const [u, s] of units) {
    if (whole >= u) {
      const tenths = (a * 10n) / (u * BASE);
      const w = tenths / 10n;
      const f = tenths % 10n;
      return groupDigits(w.toString()) + (f ? '.' + f.toString() : '') + s;
    }
  }
  return fmtSte(a, 2);
}

/** part/total as a percent string with `digits` decimals (bigint math, rounded down). */
export function fmtPct(part: string | bigint, total: string | bigint, digits = 2): string {
  const p = toBig(part);
  const t = toBig(total);
  if (p === null || t === null || t === 0n) return '0%';
  const scale = 10n ** BigInt(digits);
  const v = (p * 100n * scale) / t;
  const w = v / scale;
  const f = (v % scale).toString().padStart(digits, '0');
  return w.toString() + (digits > 0 ? '.' + f : '') + '%';
}

/** Percent of part/total as a number 0..100 for bar widths (display only). */
export function pctNumber(part: string | bigint, total: string | bigint): number {
  const p = toBig(part);
  const t = toBig(total);
  if (p === null || t === null || t <= 0n) return 0;
  const v = Number((p * 10_000n) / t) / 100;
  return Math.max(0, Math.min(100, v));
}

export function fmtInt(n: number): string {
  if (!Number.isFinite(n)) return '–';
  return groupDigits(Math.trunc(n).toString());
}

/** "abcdef12…9f0e" */
export function short(s: string, head = 8, tail = 4): string {
  if (typeof s !== 'string') return '';
  if (s.length <= head + tail + 1) return s;
  return s.slice(0, head) + '…' + s.slice(-tail);
}

/** Address "ste1abcd…wxyz" */
export function shortAddr(a: string): string {
  return short(a, 10, 6);
}

const AGO: Record<Lang, { s: string; m: string; h: string; d: string; now: string; ago: string }> = {
  ka: { s: 'წმ', m: 'წთ', h: 'სთ', d: 'დღე', now: 'ახლახან', ago: 'წინ' },
  en: { s: 's', m: 'm', h: 'h', d: 'd', now: 'just now', ago: 'ago' },
};

/** "12 წმ წინ" / "12s ago" */
export function fmtAgo(timeMs: number, nowMs: number, lang: Lang): string {
  const w = AGO[lang];
  const diff = Math.max(0, Math.floor((nowMs - timeMs) / 1000));
  if (diff < 2) return w.now;
  let v: number;
  let u: string;
  if (diff < 60) [v, u] = [diff, w.s];
  else if (diff < 3600) [v, u] = [Math.floor(diff / 60), w.m];
  else if (diff < 86_400) [v, u] = [Math.floor(diff / 3600), w.h];
  else [v, u] = [Math.floor(diff / 86_400), w.d];
  return lang === 'ka' ? `${v} ${u} ${w.ago}` : `${v}${u} ${w.ago}`;
}

/** UTC timestamp "2026-12-05 11:18:20 UTC" (deterministic, locale-free). */
export function fmtTime(timeMs: number): string {
  if (!Number.isFinite(timeMs)) return '–';
  const d = new Date(timeMs);
  if (Number.isNaN(d.getTime())) return '–';
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

/** Duration in ms -> "3 დღე" / "1.5 h" style, coarse. */
export function fmtDuration(ms: number, lang: Lang): string {
  const w = AGO[lang];
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 120) return lang === 'ka' ? `${s} ${w.s}` : `${s}${w.s}`;
  const m = Math.round(s / 60);
  if (m < 120) return lang === 'ka' ? `${m} ${w.m}` : `${m}${w.m}`;
  const h = Math.round(m / 60);
  if (h < 72) return lang === 'ka' ? `${h} ${w.h}` : `${h}${w.h}`;
  const d = Math.round(h / 24);
  return lang === 'ka' ? `${d} ${w.d}` : `${d}${w.d}`;
}

/** Wilson lower bound ppm -> "61.2%" */
export function fmtPpm(ppm: number): string {
  if (!Number.isFinite(ppm)) return '–';
  return (Math.round(ppm / 100) / 100).toFixed(2) + '%';
}
