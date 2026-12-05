import { describe, expect, it } from 'vitest';
import { fmtAgo, fmtDuration, fmtInt, fmtPct, fmtPpm, fmtSte, fmtSteCompact, fmtTime, groupDigits, pctNumber, short, toBig } from '../src/format.js';

const STE = 1_000_000_000n;

describe('format', () => {
  it('parses wire amounts strictly', () => {
    expect(toBig('123')).toBe(123n);
    expect(toBig(5n)).toBe(5n);
    expect(toBig(7)).toBe(7n);
    expect(toBig('01')).toBeNull();
    expect(toBig('1e9')).toBeNull();
    expect(toBig('12.5')).toBeNull();
    expect(toBig(1.5)).toBeNull();
    expect(toBig(null)).toBeNull();
    expect(toBig('9'.repeat(60))).toBeNull();
  });

  it('groups digits', () => {
    expect(groupDigits('1234567')).toBe('1,234,567');
    expect(groupDigits('-1000')).toBe('-1,000');
    expect(groupDigits('999')).toBe('999');
  });

  it('formats STE with bigint math, rounding down', () => {
    expect(fmtSte(0n)).toBe('0');
    expect(fmtSte(1_500_000_000n)).toBe('1.5');
    expect(fmtSte('1234567891234567890')).toBe('1,234,567,891.23');
    expect(fmtSte(1_999_999_999n, 2)).toBe('1.99');
    expect(fmtSte(1n * STE, 2, true)).toBe('1.00');
    expect(fmtSte(1n, 2)).toBe('<0.01');
    expect(fmtSte(3_168_808_781n, 9)).toBe('3.168808781');
    expect(fmtSte(-2n * STE)).toBe('-2');
    expect(fmtSte('garbage')).toBe('–');
    expect(fmtSte(undefined)).toBe('–');
  });

  it('formats compact STE', () => {
    expect(fmtSteCompact(1_000_000_000n * STE)).toBe('1B');
    expect(fmtSteCompact(342_231_348n * STE)).toBe('342.2M');
    expect(fmtSteCompact(12_500n * STE)).toBe('12.5K');
    expect(fmtSteCompact(950_250_000_000n)).toBe('950.25');
  });

  it('formats percents', () => {
    expect(fmtPct(1n, 4n)).toBe('25.00%');
    expect(fmtPct(1n, 3n, 4)).toBe('33.3333%');
    expect(fmtPct(5n, 0n)).toBe('0%');
    expect(pctNumber(1n, 2n)).toBe(50);
    expect(pctNumber(3n, 2n)).toBe(100);
    expect(pctNumber('x', 2n)).toBe(0);
  });

  it('formats misc', () => {
    expect(fmtInt(1234567)).toBe('1,234,567');
    expect(fmtInt(Number.NaN)).toBe('–');
    expect(short('abcdefghijklmnopqrstuvwxyz', 4, 4)).toBe('abcd…wxyz');
    expect(short('abc')).toBe('abc');
    expect(fmtPpm(612_345)).toBe('61.23%');
    expect(fmtTime(0)).toBe('1970-01-01 00:00:00 UTC');
    expect(fmtTime(Number.NaN)).toBe('–');
  });

  it('formats relative time in both languages', () => {
    expect(fmtAgo(1000, 1500, 'en')).toBe('just now');
    expect(fmtAgo(0, 12_000, 'en')).toBe('12s ago');
    expect(fmtAgo(0, 12_000, 'ka')).toBe('12 წმ წინ');
    expect(fmtAgo(0, 3 * 3600_000, 'en')).toBe('3h ago');
    expect(fmtAgo(0, 2 * 86_400_000, 'ka')).toBe('2 დღე წინ');
    expect(fmtDuration(2000, 'en')).toBe('2s');
    expect(fmtDuration(86_400_000, 'en')).toBe('24h');
    expect(fmtDuration(10 * 86_400_000, 'ka')).toBe('10 დღე');
  });
});
