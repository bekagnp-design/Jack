import { describe, expect, it } from 'vitest';
import { EventQueue, Prng } from '@ste/core';

describe('Prng', () => {
  it('is deterministic per seed and differs across seeds', () => {
    const a = new Prng('x');
    const b = new Prng('x');
    const c = new Prng('y');
    const sa = Array.from({ length: 50 }, () => a.nextU32());
    const sb = Array.from({ length: 50 }, () => b.nextU32());
    const sc = Array.from({ length: 50 }, () => c.nextU32());
    expect(sa).toEqual(sb);
    expect(sa).not.toEqual(sc);
    for (const v of sa) expect(Number.isInteger(v) && v >= 0 && v < 2 ** 32).toBe(true);
  });

  it('range / chance stay in bounds and are roughly uniform', () => {
    const p = new Prng('dist');
    const counts = [0, 0, 0, 0, 0];
    for (let i = 0; i < 10_000; i++) {
      const v = p.range(10, 14);
      expect(v).toBeGreaterThanOrEqual(10);
      expect(v).toBeLessThanOrEqual(14);
      counts[v - 10]!++;
    }
    for (const c of counts) expect(c).toBeGreaterThan(1700);
    let hits = 0;
    for (let i = 0; i < 10_000; i++) if (p.chance(20)) hits++;
    expect(hits).toBeGreaterThan(1700);
    expect(hits).toBeLessThan(2300);
    expect(p.chance(0)).toBe(false);
    expect(p.chance(100)).toBe(true);
    expect(p.range(5, 5)).toBe(5);
    expect(() => p.int(0)).toThrow();
  });
});

describe('EventQueue', () => {
  it('pops by time, then insertion order; cancel skips', () => {
    const q = new EventQueue();
    const log: string[] = [];
    q.push(20, () => log.push('b'));
    q.push(10, () => log.push('a1'));
    const c = q.push(15, () => log.push('cancelled'));
    q.push(10, () => log.push('a2'));
    q.push(30, () => log.push('c'));
    q.cancel(c);
    expect(q.size).toBe(4);
    expect(q.peekTime()).toBe(10);
    for (let e = q.pop(); e; e = q.pop()) e.fn();
    expect(log).toEqual(['a1', 'a2', 'b', 'c']);
    expect(q.size).toBe(0);
    expect(q.peekTime()).toBeNull();
  });

  it('keeps heap order under many random pushes', () => {
    const q = new EventQueue();
    let x = 7;
    for (let i = 0; i < 2000; i++) {
      x = (x * 1103515245 + 12345) % 2147483648;
      q.push(x % 1000, () => {});
    }
    let last = -1;
    for (let e = q.pop(); e; e = q.pop()) {
      expect(e.time).toBeGreaterThanOrEqual(last);
      last = e.time;
    }
  });
});
