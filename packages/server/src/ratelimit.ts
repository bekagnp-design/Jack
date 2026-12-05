// Fixed-window rate limiter keyed by string (phone hash, IP, address, ...). Memory-bounded and
// clock-injectable so tests can run without waiting. One process only (a multi-instance deployment
// needs a shared store such as Redis behind the same interface).
import { rateLimited } from './errors.js';

export interface RateLimitResult {
  ok: boolean;
  /** hits left in the current window after this one */
  remaining: number;
  /** seconds until the window resets */
  retryAfterSec: number;
}

export interface RateLimiterOptions {
  /** max distinct keys kept (default 100k); expired keys are pruned first */
  maxKeys?: number;
  /**
   * what to do when the table is full of LIVE windows:
   *  - 'evict-oldest' (default): forget the oldest window (fine for coarse traffic shaping)
   *  - 'refuse': fail closed, refuse every NEW key until a window expires. Use this for security
   *    limits (OTP, passkeys): evicting would let an attacker reset its own counter by flooding keys.
   */
  onFull?: 'evict-oldest' | 'refuse';
  now?: () => number;
}

/**
 * Rate-limit key for a client address. IPv6 clients get a whole /64 (one subscriber usually owns
 * at least a /64, so per-address keys would be free to rotate); IPv4 and IPv4-mapped IPv6 use the
 * address itself.
 */
export function clientKey(ip: string): string {
  let a = ip.trim().toLowerCase();
  if (a.startsWith('[') && a.endsWith(']')) a = a.slice(1, -1);
  const zone = a.indexOf('%');
  if (zone >= 0) a = a.slice(0, zone);
  if (!a.includes(':')) return a;
  const mapped = /^(?:0{0,4}:){0,5}(?:ffff:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(a);
  if (mapped !== null) return mapped[1]!;
  // expand "::" and take the first 4 hextets
  const [head, tail] = a.includes('::') ? (a.split('::', 2) as [string, string]) : [a, null];
  const h = head === '' ? [] : head.split(':');
  const t = tail === null || tail === '' ? [] : tail.split(':');
  const fill = tail === null ? [] : new Array<string>(Math.max(0, 8 - h.length - t.length)).fill('0');
  const groups = [...h, ...fill, ...t];
  if (groups.length < 4) return a;
  return `${groups
    .slice(0, 4)
    .map((g) => (g.replace(/^0+/, '') || '0'))
    .join(':')}::/64`;
}

interface Window {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private readonly windows = new Map<string, Window>();
  private readonly maxKeys: number;
  private readonly onFull: 'evict-oldest' | 'refuse';
  private readonly now: () => number;

  constructor(opts: RateLimiterOptions = {}) {
    this.maxKeys = opts.maxKeys ?? 100_000;
    this.onFull = opts.onFull ?? 'evict-oldest';
    this.now = opts.now ?? Date.now;
  }

  /** Count one hit for `key` against `limit` per `windowMs`. A refused hit is not counted. */
  hit(key: string, limit: number, windowMs: number): RateLimitResult {
    const now = this.now();
    let w = this.windows.get(key);
    if (w === undefined || w.resetAt <= now) {
      if (w !== undefined) this.windows.delete(key);
      if (!this.ensureRoom(now)) return { ok: false, remaining: 0, retryAfterSec: this.secondsUntilRoom(now) };
      w = { count: 0, resetAt: now + windowMs };
      this.windows.set(key, w);
    }
    const retryAfterSec = Math.max(1, Math.ceil((w.resetAt - now) / 1000));
    if (w.count >= limit) return { ok: false, remaining: 0, retryAfterSec };
    w.count += 1;
    return { ok: true, remaining: limit - w.count, retryAfterSec };
  }

  /** hit() that throws ApiError RATE_LIMITED (429 + Retry-After) when over the limit. */
  enforce(key: string, limit: number, windowMs: number): void {
    const r = this.hit(key, limit, windowMs);
    if (!r.ok) throw rateLimited(r.retryAfterSec);
  }

  /** Peek without counting. */
  check(key: string, limit: number): boolean {
    const w = this.windows.get(key);
    if (w === undefined || w.resetAt <= this.now()) return true;
    return w.count < limit;
  }

  reset(key: string): void {
    this.windows.delete(key);
  }

  get size(): number {
    return this.windows.size;
  }

  /** make room for one new key; false = full of live windows and this limiter fails closed */
  private ensureRoom(now: number): boolean {
    if (this.windows.size < this.maxKeys) return true;
    // only EXPIRED windows are pruned first
    for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
    if (this.windows.size < this.maxKeys) return true;
    if (this.onFull === 'refuse') return false;
    // traffic-shaping limiter: drop the oldest live windows (Map keeps insertion order)
    const it = this.windows.keys();
    while (this.windows.size >= this.maxKeys) {
      const next = it.next();
      if (next.done === true) break;
      this.windows.delete(next.value);
    }
    return true;
  }

  private secondsUntilRoom(now: number): number {
    let soonest = Number.POSITIVE_INFINITY;
    for (const w of this.windows.values()) if (w.resetAt < soonest) soonest = w.resetAt;
    return Number.isFinite(soonest) ? Math.max(1, Math.ceil((soonest - now) / 1000)) : 60;
  }
}

/** Bounded map with per-entry expiry (OTP requests, tokens, challenges, replay cache). */
export class ExpiringMap<V> {
  private readonly entries = new Map<string, { value: V; expiresAt: number }>();
  constructor(
    private readonly maxEntries: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** false when full of unexpired entries (caller should refuse, never silently evict secrets) */
  set(key: string, value: V, ttlMs: number): boolean {
    const now = this.now();
    if (!this.entries.has(key) && this.entries.size >= this.maxEntries) {
      this.prune();
      if (this.entries.size >= this.maxEntries) return false;
    }
    this.entries.set(key, { value, expiresAt: now + ttlMs });
    return true;
  }

  get(key: string): V | undefined {
    const e = this.entries.get(key);
    if (e === undefined) return undefined;
    if (e.expiresAt <= this.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return e.value;
  }

  /** get + delete (single-use secrets) */
  take(key: string): V | undefined {
    const v = this.get(key);
    this.entries.delete(key);
    return v;
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  prune(): void {
    const now = this.now();
    for (const [k, e] of this.entries) if (e.expiresAt <= now) this.entries.delete(k);
  }

  get size(): number {
    return this.entries.size;
  }
}
