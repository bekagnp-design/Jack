// Display formatting. Pure functions (unit tested). Amounts are bigint base units (1 STE = 10^9).
import { STE, formatSte, parseAmount } from '@ste/core';

/** Wire amount ("123000000000") or bigint -> bigint. Throws on garbage (strict decimal). */
export function amt(v: string | bigint): bigint {
  return typeof v === 'bigint' ? v : parseAmount(v);
}

function groupThousands(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * Human STE amount: grouped thousands, at most `decimals` fraction digits (trailing zeros cut).
 * 1234567890000n -> "1,234.56789" with decimals 5.
 */
export function fmtSte(v: string | bigint, decimals = 2): string {
  const a = amt(v);
  const neg = a < 0n;
  const s = formatSte(neg ? -a : a, decimals);
  const [w = '0', f] = s.split('.');
  const out = groupThousands(w) + (f ? '.' + f : '');
  if (out === '0' && a !== 0n) {
    const tiny = decimals > 0 ? '0.' + '0'.repeat(decimals - 1) + '1' : '1';
    return (neg ? '>-' : '<') + tiny;
  }
  return (neg ? '-' : '') + out;
}

/** Compact: 1.2K, 3.4M (for pills). */
export function fmtSteCompact(v: string | bigint): string {
  const a = amt(v);
  const whole = a / STE;
  if (whole >= 1_000_000n) return trimDec(Number(a / (STE * 10_000n)) / 100) + 'M';
  if (whole >= 10_000n) return trimDec(Number(a / (STE * 10n)) / 100) + 'K';
  return fmtSte(a, whole >= 100n ? 0 : 2);
}

function trimDec(n: number): string {
  return n.toFixed(n >= 100 ? 0 : 1).replace(/\.0$/, '');
}

/** Short count for the post rail: 999, 1.2K, 12K, 3.4M (never negative, never NaN). */
export function fmtCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  const v = Math.floor(n);
  if (v < 1000) return String(v);
  if (v < 1_000_000) return (v < 10_000 ? (Math.floor(v / 100) / 10).toFixed(1) : String(Math.floor(v / 1000))).replace(/\.0$/, '') + 'K';
  return (v < 10_000_000 ? (Math.floor(v / 100_000) / 10).toFixed(1) : String(Math.floor(v / 1_000_000))).replace(/\.0$/, '') + 'M';
}

/** Integer with thousands separators. */
export function fmtInt(n: number): string {
  if (!Number.isFinite(n)) return '—';
  return groupThousands(Math.trunc(n).toString());
}

/** ste1qxy...k3fz */
export function shortAddr(a: string, head = 8, tail = 4): string {
  if (a.length <= head + tail + 1) return a;
  return a.slice(0, head) + '…' + a.slice(-tail);
}

export function shortHash(h: string, n = 8): string {
  return h.length <= n ? h : h.slice(0, n);
}

/** "1:05:09" / "4:09" countdown from milliseconds (never negative). */
export function fmtCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  return (h > 0 ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

/** Duration in coarse units for vesting ("3 დღე", "12 წთ") — returns [value, unit] for i18n. */
export function coarseDuration(ms: number): { value: number; unit: 'sec' | 'min' | 'hour' | 'day' } {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 90) return { value: s, unit: 'sec' };
  const m = Math.round(s / 60);
  if (m < 90) return { value: m, unit: 'min' };
  const h = Math.round(m / 60);
  if (h < 36) return { value: h, unit: 'hour' };
  return { value: Math.round(h / 24), unit: 'day' };
}

/**
 * Estimated STE per point today: share / weightedPoints * 100 (a full-weight point counts 100).
 * Returns base units per point (bigint), or null when nobody has points yet.
 */
export function stePerPoint(share: string | bigint, weightedPoints: number): bigint | null {
  if (!Number.isSafeInteger(weightedPoints) || weightedPoints <= 0) return null;
  return (amt(share) * 100n) / BigInt(weightedPoints);
}

/** Wilson score (ppm) -> "60.5%" */
export function fmtScore(ppm: number): string {
  return (ppm / 10_000).toFixed(1) + '%';
}

/** E.164 sanity check for the phone screen (server validates again). */
export function normalizePhone(input: string, defaultCountry = '+995'): string | null {
  const raw = input.replace(/[\s\-().]/g, '');
  let p = raw;
  if (/^00\d/.test(p)) p = '+' + p.slice(2);
  if (!p.startsWith('+')) {
    // Georgian mobile numbers: 9 digits starting with 5
    if (/^5\d{8}$/.test(p)) p = defaultCountry + p;
    else return null;
  }
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : null;
}

/**
 * Font size at which the longest word of `text` still fits on one line of `width` px (between `min` and `max`), so
 * a narrow box (a grid thumbnail) does not break a Georgian word in the middle. `em` is the average glyph width
 * relative to the font size (Noto Sans Georgian bold: about 0.7). Words longer than fit at `min` may still break.
 */
export function fitWordFont(text: string, width: number, max: number, min: number, em = 0.7): number {
  if (!(width > 0)) return max;
  const longest = text.split(/\s+/).reduce((m, w) => Math.max(m, [...w].length), 0);
  if (longest === 0) return max;
  const fit = Math.floor((width / (longest * em)) * 2) / 2; // half-pixel steps
  return Math.max(min, Math.min(max, fit));
}
