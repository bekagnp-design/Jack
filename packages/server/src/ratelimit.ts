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
  /** max distinct keys kept (default 100k); expired keys are pruned first, then the oldest */
  maxKeys?: number;
  now?: () => number;
}

interface Window {
  count: number;
  resetAt: number;
}

export class RateLimiter {
  private readonly windows = new Map<string, Window>();
  private readonly maxKeys: number;
  private readonly now: () => number;

  constructor(opts: RateLimiterOptions = {}) {
    this.maxKeys = opts.maxKeys ?? 100_000;
    this.now = opts.now ?? Date.now;
  }

  /** Count one hit for `key` against `limit` per `windowMs`. A refused hit is not counted. */
  hit(key: string, limit: number, windowMs: number): RateLimitResult {
    const now = this.now();
    let w = this.windows.get(key);
    if (w === undefined || w.resetAt <= now) {
      if (w !== undefined) this.windows.delete(key);
      w = { count: 0, resetAt: now + windowMs };
      this.ensureRoom(now);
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

  private ensureRoom(now: number): void {
    if (this.windows.size < this.maxKeys) return;
    for (const [k, w] of this.windows) if (w.resetAt <= now) this.windows.delete(k);
    // still full: drop the oldest windows (Map keeps insertion order)
    const it = this.windows.keys();
    while (this.windows.size >= this.maxKeys) {
      const next = it.next();
      if (next.done === true) break;
      this.windows.delete(next.value);
    }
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
