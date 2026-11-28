// Room transports (see NETCODE.md "Transport"). One interface, two implementations:
//
//   SupabaseTransport  Supabase Realtime: one channel per room, broadcast + presence.
//                      @supabase/supabase-js is imported dynamically, only when configured.
//   LocalTransport     BroadcastChannel: tabs / pages of the same browser context (and Node
//                      tests) play together. Selected with ?net=local. Optional simulated
//                      latency / jitter / loss for netcode testing.
//
// Interface (both):
//   join(roomCode, me) -> Promise<void>   me = presence meta {id, ...}; resolves when joined
//                                         and the current member list has arrived
//   send(type, payload) -> boolean        broadcast to everyone else (never echoed to self);
//                                         false when not joined or over the rate cap
//   on(type, fn) -> unsubscribe           fn(payload, fromId, envelope); type 'presence':
//                                         fn(list) whenever the member list changes
//   presence() -> [{id, ...meta}]         current members incl. me, sorted by id
//   track(patch) -> void                  merge into my presence meta and republish
//   leave() -> Promise<void>
//   stats() -> {sent, received, dropped, sentPerSec}
//   kind: 'supabase' | 'local'

import { SUPABASE_KEY, SUPABASE_URL } from './config.js';
import { envelope, readEnvelope } from './protocol.js';

/** Soft cap on sent messages per second (NETCODE.md budget is < 25/s). */
export const DEFAULT_MAX_PER_SEC = 30;

/** True when a real backend is configured. */
export function netConfigured(url = SUPABASE_URL, key = SUPABASE_KEY) {
  return typeof url === 'string' && url.length > 0 && typeof key === 'string' && key.length > 0;
}

/** Which transport the page asks for: 'local' (?net=local), 'supabase' (configured) or null. */
export function transportKind(search = typeof location !== 'undefined' ? location.search : '', cfg = {}) {
  let net = null;
  try {
    net = new URLSearchParams(search || '').get('net');
  } catch {}
  if (net === 'local' && typeof BroadcastChannel !== 'undefined') return 'local';
  return netConfigured(cfg.url ?? SUPABASE_URL, cfg.key ?? SUPABASE_KEY) ? 'supabase' : null;
}

/** Online play available on this page? (false => show "online coming soon"). */
export function netAvailable(search, cfg) {
  return transportKind(search, cfg) !== null;
}

/**
 * Create the transport this page should use, or null when online play is unavailable.
 * @param {{search?:string, url?:string, key?:string, local?:Object, supabase?:Object}} [opts]
 */
export function createTransport(opts = {}) {
  const kind = transportKind(opts.search, opts);
  if (kind === 'local') return new LocalTransport(opts.local);
  if (kind === 'supabase') return new SupabaseTransport({ url: opts.url ?? SUPABASE_URL, key: opts.key ?? SUPABASE_KEY, ...opts.supabase });
  return null;
}

// ------------------------------------------------------------------ shared base
class BaseTransport {
  constructor({ maxPerSec = DEFAULT_MAX_PER_SEC, now } = {}) {
    this.maxPerSec = maxPerSec;
    this.now = now || (() => Date.now());
    this.handlers = new Map();
    this.me = null;
    this.joined = false;
    this._stats = { sent: 0, received: 0, dropped: 0 };
    this._win = { start: 0, n: 0, last: 0 };
  }

  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type)?.delete(fn);
  }

  _emit(type, ...args) {
    const hs = this.handlers.get(type);
    if (!hs) return;
    for (const fn of [...hs]) {
      try {
        fn(...args);
      } catch (err) {
        console.error('[net] handler', type, err);
      }
    }
  }

  /** Rate cap (1 s windows). Returns false when the message must be dropped. */
  _admit() {
    const t = this.now();
    if (t - this._win.start >= 1000) {
      this._win.last = this._win.n;
      this._win.start = t;
      this._win.n = 0;
    }
    if (this._win.n >= this.maxPerSec) {
      this._stats.dropped++;
      return false;
    }
    this._win.n++;
    this._stats.sent++;
    return true;
  }

  _deliver(raw) {
    const m = readEnvelope(raw);
    if (!m || !this.me || m.f === this.me.id) return;
    if (m.t === 'presence') return; // reserved name
    this._stats.received++;
    this._emit(m.t, m.d, m.f, m);
  }

  stats() {
    return { ...this._stats, sentPerSec: this._win.last };
  }
}

// ------------------------------------------------------------------ LocalTransport
/**
 * BroadcastChannel transport. Presence is emulated: 'hello' on join (everyone answers with
 * their meta), a heartbeat every heartbeatMs, members expire after timeoutMs of silence,
 * 'bye' on leave.
 */
export class LocalTransport extends BaseTransport {
  /**
   * @param {{channelFactory?:(name:string)=>BroadcastChannel, heartbeatMs?:number,
   *          timeoutMs?:number, latencyMs?:number, jitterMs?:number, loss?:number,
   *          maxPerSec?:number, now?:()=>number, prefix?:string}} [opts]
   */
  constructor(opts = {}) {
    super(opts);
    this.kind = 'local';
    this.channelFactory = opts.channelFactory || ((name) => new BroadcastChannel(name));
    this.heartbeatMs = opts.heartbeatMs ?? 1000;
    this.timeoutMs = opts.timeoutMs ?? 3500;
    this.latencyMs = opts.latencyMs ?? 0;
    this.jitterMs = opts.jitterMs ?? 0;
    this.loss = opts.loss ?? 0;
    this.prefix = opts.prefix ?? 'be-net-';
    this.members = new Map(); // id -> {meta, seen}
    this.ch = null;
    this._timer = null;
  }

  join(roomCode, me) {
    if (this.ch) return Promise.reject(new Error('already joined'));
    this.me = { ...me };
    this.room = roomCode;
    this.ch = this.channelFactory(this.prefix + roomCode);
    this.ch.onmessage = (ev) => this._later(() => this._onRaw(ev.data));
    this.members.clear();
    this.members.set(this.me.id, { meta: this.me, seen: this.now() });
    this.joined = true;
    this._post({ k: 'p', meta: this.me, hello: true });
    this._timer = setInterval(() => this._beat(), this.heartbeatMs);
    this._timer.unref?.();
    // presence of the others arrives asynchronously; resolve after one round trip
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this._emitPresence();
        resolve();
      }, Math.max(30, 2 * this.latencyMs + this.jitterMs + 10));
      t.unref?.();
    });
  }

  send(type, payload) {
    if (!this.joined || !this._admit()) return false;
    this._post({ k: 'm', env: envelope(type, this.me.id, payload) });
    return true;
  }

  presence() {
    return [...this.members.values()].map((m) => ({ ...m.meta })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  track(patch) {
    if (!this.me) return;
    Object.assign(this.me, patch);
    this.members.set(this.me.id, { meta: this.me, seen: this.now() });
    if (this.joined) this._post({ k: 'p', meta: this.me });
    this._emitPresence();
  }

  async leave() {
    if (!this.ch) return;
    if (this.joined) this._post({ k: 'p', meta: { id: this.me.id }, bye: true });
    this.joined = false;
    clearInterval(this._timer);
    this._timer = null;
    const ch = this.ch;
    this.ch = null;
    // let the bye leave before closing (BroadcastChannel delivers asynchronously)
    await new Promise((r) => setTimeout(r, 5));
    ch.close();
    this.members.clear();
  }

  _post(msg) {
    try {
      this.ch?.postMessage(msg);
    } catch (err) {
      console.warn('[net] local post failed', err);
    }
  }

  _later(fn) {
    if (this.loss > 0 && Math.random() < this.loss) return;
    const d = this.latencyMs + (this.jitterMs ? Math.random() * this.jitterMs : 0);
    if (d <= 0) fn();
    else setTimeout(fn, d).unref?.();
  }

  _onRaw(msg) {
    if (!this.joined || !msg || typeof msg !== 'object') return;
    if (msg.k === 'm') return this._deliver(msg.env);
    if (msg.k !== 'p' || !msg.meta || typeof msg.meta.id !== 'string' || msg.meta.id === this.me.id) return;
    const id = msg.meta.id;
    if (msg.bye) {
      if (this.members.delete(id)) this._emitPresence();
      return;
    }
    const before = this.members.get(id);
    this.members.set(id, { meta: { ...msg.meta }, seen: this.now() });
    if (msg.hello) this._post({ k: 'p', meta: this.me });
    if (!before || JSON.stringify(before.meta) !== JSON.stringify(msg.meta)) this._emitPresence();
  }

  _beat() {
    if (!this.joined) return;
    this._post({ k: 'p', meta: this.me });
    const t = this.now();
    let changed = false;
    for (const [id, m] of this.members) {
      if (id !== this.me.id && t - m.seen > this.timeoutMs) {
        this.members.delete(id);
        changed = true;
      }
    }
    if (changed) this._emitPresence();
  }

  _emitPresence() {
    if (this.joined) this._emit('presence', this.presence());
  }
}

// ------------------------------------------------------------------ SupabaseTransport
/**
 * Supabase Realtime transport: channel `be:<ROOM>` with broadcast (self: false, no acks)
 * and presence keyed by player id. All messages use the single broadcast event 'm' with an
 * envelope payload {t, f, d}, routed by `t` here.
 */
export class SupabaseTransport extends BaseTransport {
  /**
   * @param {{url:string, key:string, loadClient?:()=>Promise<{createClient:Function}>,
   *          joinTimeoutMs?:number, maxPerSec?:number, now?:()=>number}} opts
   */
  constructor(opts) {
    super(opts);
    this.kind = 'supabase';
    this.url = opts.url;
    this.key = opts.key;
    this.loadClient = opts.loadClient || (() => import('@supabase/supabase-js'));
    this.joinTimeoutMs = opts.joinTimeoutMs ?? 10000;
    this.presenceWaitMs = opts.presenceWaitMs ?? 1500;
    this.client = null;
    this.ch = null;
    this._list = [];
  }

  async join(roomCode, me) {
    if (this.ch) throw new Error('already joined');
    if (!netConfigured(this.url, this.key)) throw new Error('online play is not configured');
    this.me = { ...me };
    const { createClient } = await this.loadClient();
    if (!this.client) {
      this.client = createClient(this.url, this.key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        realtime: { params: { eventsPerSecond: this.maxPerSec } },
      });
    }
    const ch = this.client.channel(`be:${roomCode}`, {
      config: { broadcast: { self: false, ack: false }, presence: { key: this.me.id } },
    });
    this.ch = ch;
    ch.on('broadcast', { event: 'm' }, (msg) => this._deliver(msg && msg.payload));
    ch.on('presence', { event: 'sync' }, () => this._syncPresence());
    await new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          reject(new Error('join timed out'));
        }
      }, this.joinTimeoutMs);
      ch.subscribe(async (status, err) => {
        if (status === 'SUBSCRIBED') {
          this.joined = true;
          // (re)track on every (re)subscribe: after a mobile network drop the channel
          // rejoins by itself and our presence must be published again
          try {
            await ch.track(this.me);
          } catch (e) {
            console.warn('[net] track failed', e);
          }
          if (!done) {
            done = true;
            clearTimeout(timer);
            resolve();
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          this.joined = status !== 'CLOSED' && this.joined; // supabase-js retries errors itself
          if (!done) {
            done = true;
            clearTimeout(timer);
            reject(err || new Error(`channel ${status}`));
          }
        }
      });
    }).catch(async (e) => {
      await this._teardown();
      throw e;
    });
    // resolve once the member list is known (rooms settle the join order on it)
    if (Object.keys(ch.presenceState() || {}).length < 2) {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, this.presenceWaitMs);
        const off = this.on('presence', () => {
          clearTimeout(t);
          off();
          resolve();
        });
      });
    }
    this._syncPresence();
  }

  send(type, payload) {
    if (!this.joined || !this.ch || !this._admit()) return false;
    const p = this.ch.send({ type: 'broadcast', event: 'm', payload: envelope(type, this.me.id, payload) });
    p?.catch?.(() => {});
    return true;
  }

  presence() {
    return this._list.map((m) => ({ ...m }));
  }

  track(patch) {
    if (!this.me) return;
    Object.assign(this.me, patch);
    if (this.joined && this.ch) this.ch.track(this.me)?.catch?.(() => {});
  }

  async leave() {
    if (!this.ch) return;
    try {
      await this.ch.untrack();
    } catch {}
    await this._teardown();
  }

  async _teardown() {
    const ch = this.ch;
    this.ch = null;
    this.joined = false;
    this._list = [];
    if (ch && this.client) {
      try {
        await this.client.removeChannel(ch);
      } catch {}
    }
  }

  _syncPresence() {
    if (!this.ch) return;
    const state = this.ch.presenceState() || {};
    this._list = parsePresenceState(state);
    this._emit('presence', this.presence());
  }
}

/**
 * Supabase presenceState() {key: [meta, ...]} -> one meta per member (the newest entry per
 * key wins, e.g. after a reconnect), sorted by id; drops entries without a string id.
 */
export function parsePresenceState(state) {
  const out = [];
  for (const key of Object.keys(state)) {
    const metas = state[key];
    if (!Array.isArray(metas) || metas.length === 0) continue;
    const m = { ...metas[metas.length - 1] };
    delete m.presence_ref;
    if (typeof m.id !== 'string') m.id = key;
    out.push(m);
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
