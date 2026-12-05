// OWNER: consensus agent. Virtual-time primitives for the simulator: a seeded integer PRNG and
// a deterministic event queue ordered by (time, insertion sequence). No floats, no clock.
import { DOMAIN } from '../constants.js';
import { utf8Encode } from '../bytes.js';
import { domainBytes, sha256 } from '../crypto/index.js';

/** xoshiro128** seeded from SHA-256(label). Integer-only; same seed -> same sequence. */
export class Prng {
  private s0: number;
  private s1: number;
  private s2: number;
  private s3: number;

  constructor(seed: string) {
    const h = sha256(domainBytes(`${DOMAIN.genesis}/sim-prng`, utf8Encode(seed)));
    const w = (i: number): number => ((h[i] as number) | ((h[i + 1] as number) << 8) | ((h[i + 2] as number) << 16) | ((h[i + 3] as number) << 24)) >>> 0;
    this.s0 = w(0);
    this.s1 = w(4);
    this.s2 = w(8);
    this.s3 = w(12);
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) this.s0 = 1;
  }

  /** next unsigned 32-bit integer */
  nextU32(): number {
    const result = Math.imul(rotl(Math.imul(this.s1, 5), 7), 9) >>> 0;
    const t = this.s1 << 9;
    this.s2 ^= this.s0;
    this.s3 ^= this.s1;
    this.s1 ^= this.s2;
    this.s0 ^= this.s3;
    this.s2 ^= t;
    this.s3 = rotl(this.s3, 11);
    return result;
  }

  /** integer in [0, n) for 1 <= n <= 2^32 (tiny modulo bias is irrelevant for simulation) */
  int(n: number): number {
    if (!Number.isSafeInteger(n) || n < 1) throw new Error('Prng.int: n must be a positive integer');
    return this.nextU32() % n;
  }

  /** integer in [min, max] */
  range(min: number, max: number): number {
    if (max <= min) return min;
    return min + this.int(max - min + 1);
  }

  /** true with probability percent/100 (percent integer 0..100) */
  chance(percent: number): boolean {
    if (percent <= 0) return false;
    if (percent >= 100) return true;
    return this.int(100) < percent;
  }
}

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

interface QueuedEvent {
  time: number;
  seq: number;
  id: number;
  fn: () => void;
}

/** Min-heap of events by (time, seq). Cancelled events are skipped lazily. Assumes < 2^53 pushes. */
export class EventQueue {
  private heap: QueuedEvent[] = [];
  private seq = 0;
  /** ids pushed and neither popped nor cancelled */
  private live = new Set<number>();

  get size(): number {
    return this.live.size;
  }

  push(time: number, fn: () => void): number {
    const id = this.seq++;
    const ev: QueuedEvent = { time, seq: id, id, fn };
    this.heap.push(ev);
    this.live.add(id);
    this.up(this.heap.length - 1);
    return id;
  }

  cancel(id: number): void {
    this.live.delete(id);
  }

  /** time of the next live event, or null */
  peekTime(): number | null {
    this.dropCancelled();
    const top = this.heap[0];
    return top ? top.time : null;
  }

  pop(): QueuedEvent | null {
    this.dropCancelled();
    const top = this.heap[0];
    if (!top) return null;
    this.removeTop();
    this.live.delete(top.id);
    return top;
  }

  private dropCancelled(): void {
    while (this.heap.length > 0) {
      const top = this.heap[0] as QueuedEvent;
      if (this.live.has(top.id)) return;
      this.removeTop();
    }
  }

  private removeTop(): void {
    const last = this.heap.pop() as QueuedEvent;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      this.down(0);
    }
  }

  private less(a: QueuedEvent, b: QueuedEvent): boolean {
    return a.time < b.time || (a.time === b.time && a.seq < b.seq);
  }

  private up(i: number): void {
    const h = this.heap;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(h[i] as QueuedEvent, h[p] as QueuedEvent)) break;
      [h[i], h[p]] = [h[p] as QueuedEvent, h[i] as QueuedEvent];
      i = p;
    }
  }

  private down(i: number): void {
    const h = this.heap;
    const n = h.length;
    for (;;) {
      const l = 2 * i + 1;
      const r = l + 1;
      let m = i;
      if (l < n && this.less(h[l] as QueuedEvent, h[m] as QueuedEvent)) m = l;
      if (r < n && this.less(h[r] as QueuedEvent, h[m] as QueuedEvent)) m = r;
      if (m === i) return;
      [h[i], h[m]] = [h[m] as QueuedEvent, h[i] as QueuedEvent];
      i = m;
    }
  }
}
