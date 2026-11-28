// In-process transport hub with a VIRTUAL clock (headless tests, bots-vs-bots soak runs).
// Same interface as transport.js. Nothing is delivered until hub.advance(ms) runs the clock.
//
//   const hub = createMemoryHub({ latencyMs: 60, jitterMs: 30, loss: 0.2, seed: 7 });
//   const t = hub.transport();          // one per client
//   await t.join('ROOMAA', { id: 'aaaaaa', joinedAt: 1, v: true });
//   hub.advance(1000 / 60);             // deliver whatever is due
//
// Presence changes are delivered reliably (after the latency); broadcasts can be lost.

import { BaseTransport } from './transport.js';
import { envelope } from './protocol.js';

function mulberry(seed) {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {{latencyMs?:number, jitterMs?:number, loss?:number, seed?:number, maxPerSec?:number}} [opts]
 */
export function createMemoryHub(opts = {}) {
  const latency = opts.latencyMs ?? 0;
  const jitter = opts.jitterMs ?? 0;
  const rand = mulberry(opts.seed ?? 1);
  let clock = 0;
  let seq = 0;
  /** @type {{at:number, n:number, fn:Function}[]} */
  const queue = [];
  const rooms = new Map(); // code -> Set<MemoryTransport>
  const hub = {
    loss: opts.loss ?? 0,
    now: () => clock,
    /** Run the virtual clock forward, delivering due messages in time order. */
    advance(ms) {
      const end = clock + ms;
      for (;;) {
        let bi = -1;
        for (let i = 0; i < queue.length; i++) {
          const q = queue[i];
          if (q.at <= end && (bi < 0 || q.at < queue[bi].at || (q.at === queue[bi].at && q.n < queue[bi].n))) bi = i;
        }
        if (bi < 0) break;
        const q = queue.splice(bi, 1)[0];
        clock = Math.max(clock, q.at);
        q.fn();
      }
      clock = end;
    },
    pending: () => queue.length,
    transport(topts = {}) {
      return new MemoryTransport(hub, { now: hub.now, maxPerSec: opts.maxPerSec, ...topts });
    },
    _schedule(fn, reliable = false) {
      if (!reliable && hub.loss > 0 && rand() < hub.loss) return;
      queue.push({ at: clock + latency + (jitter ? rand() * jitter : 0), n: seq++, fn });
    },
    _members(code) {
      if (!rooms.has(code)) rooms.set(code, new Set());
      return rooms.get(code);
    },
  };
  return hub;
}

export class MemoryTransport extends BaseTransport {
  constructor(hub, opts) {
    super(opts);
    this.kind = 'memory';
    this.hub = hub;
    this.room = null;
    this.list = [];
  }

  async join(roomCode, me) {
    if (this.room) throw new Error('already joined');
    this.me = { ...me };
    this.room = roomCode;
    this.joined = true;
    this.hub._members(roomCode).add(this);
    this._setStatus('online');
    this._publish();
  }

  /** Everyone (me included) gets the new member list. */
  _publish() {
    const set = this.hub._members(this.room);
    const list = [...set].map((t) => ({ ...t.me })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const t of set) {
      if (t === this) {
        t.list = list;
        t._emit('presence', list.map((m) => ({ ...m })));
      } else {
        this.hub._schedule(() => {
          if (!t.joined) return;
          t.list = list;
          t._emit('presence', list.map((m) => ({ ...m })));
        }, true);
      }
    }
  }

  send(type, payload) {
    if (!this.joined || !this._admit()) return false;
    const raw = JSON.parse(JSON.stringify(envelope(type, this.me.id, payload)));
    for (const t of this.hub._members(this.room)) {
      if (t === this) continue;
      this.hub._schedule(() => t.joined && t._deliver(raw));
    }
    return true;
  }

  presence() {
    return this.list.map((m) => ({ ...m }));
  }

  track(patch) {
    if (!this.me) return;
    Object.assign(this.me, patch);
    if (this.joined) this._publish();
  }

  /** Drop out without a goodbye (crash) or with one: both leave the member list. */
  async leave() {
    if (!this.joined) return;
    this.joined = false;
    this.hub._members(this.room).delete(this);
    const set = this.hub._members(this.room);
    const first = [...set][0];
    if (first) first._publish();
    this._setStatus('closed');
  }
}
