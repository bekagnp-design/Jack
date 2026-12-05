// Small node-side utilities: logger, token-bucket rate limiter, timers.

export const NODE_VERSION = 'ste-node/0.1.0';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface Logger {
  debug(msg: string, data?: Record<string, unknown>): void;
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
  child(name: string): Logger;
}

function safeData(data: Record<string, unknown> | undefined): string {
  if (!data) return '';
  try {
    return ' ' + JSON.stringify(data, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
  } catch {
    return ' {"unserializable":true}';
  }
}

/** Line logger on stderr: `<iso time> <LEVEL> [name] msg {json}`. Never logs key material (callers must not pass it). */
export function createLogger(name: string, level: LogLevel = 'info', sink: (line: string) => void = (l) => process.stderr.write(l + '\n')): Logger {
  const min = LEVELS[level];
  const at = (lv: LogLevel) => (msg: string, data?: Record<string, unknown>) => {
    if (LEVELS[lv] < min) return;
    sink(`${new Date().toISOString()} ${lv.toUpperCase().padEnd(5)} [${name}] ${msg}${safeData(data)}`);
  };
  return {
    debug: at('debug'),
    info: at('info'),
    warn: at('warn'),
    error: at('error'),
    child: (n) => createLogger(`${name}/${n}`, level, sink),
  };
}

export const silentLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child: () => silentLogger,
};

/** Token bucket: `rate` tokens per second, capacity `burst`. */
export class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(
    private readonly rate: number,
    private readonly burst: number,
    private readonly now: () => number = Date.now,
  ) {
    this.tokens = burst;
    this.last = now();
  }

  take(n = 1): boolean {
    const t = this.now();
    const elapsed = Math.max(0, t - this.last);
    this.last = t;
    this.tokens = Math.min(this.burst, this.tokens + (elapsed * this.rate) / 1000);
    if (this.tokens < n) return false;
    this.tokens -= n;
    return true;
  }

  /** ms until `n` tokens are available (0 if now) */
  waitMs(n = 1): number {
    if (this.tokens >= n) return 0;
    return Math.ceil(((n - this.tokens) * 1000) / this.rate);
  }
}

/** Token buckets per key (e.g. client IP), bounded in number (oldest keys dropped). */
export class KeyedRateLimiter {
  private buckets = new Map<string, TokenBucket>();
  constructor(
    private readonly rate: number,
    private readonly burst: number,
    private readonly maxKeys = 10_000,
    private readonly now: () => number = Date.now,
  ) {}

  take(key: string, n = 1): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      if (this.buckets.size >= this.maxKeys) {
        const oldest = this.buckets.keys().next().value;
        if (oldest !== undefined) this.buckets.delete(oldest);
      }
      b = new TokenBucket(this.rate, this.burst, this.now);
      this.buckets.set(key, b);
    } else {
      // keep recently used keys at the end (LRU)
      this.buckets.delete(key);
      this.buckets.set(key, b);
    }
    return b.take(n);
  }

  retryAfterSec(key: string): number {
    const b = this.buckets.get(key);
    return b ? Math.max(1, Math.ceil(b.waitMs() / 1000)) : 1;
  }
}
