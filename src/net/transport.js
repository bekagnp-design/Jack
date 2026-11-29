// Room transports (see NETCODE.md "Transport"). One interface, three implementations:
//
//   SupabaseTransport  Supabase Realtime: one channel per room, broadcast + presence.
//                      @supabase/supabase-js is imported dynamically on the first join.
//   LocalTransport     BroadcastChannel: tabs of the same browser (and Node tests) play
//                      together. ?net=local; simulated loss ?netloss=0.2, latency ?netlag=ms.
//   MemoryTransport    src/net/memory.js: in-process hub with a virtual clock (tests).
//
// Interface (all):
//   join(roomCode, me) -> Promise<void>   me = presence meta {id, ...}; resolves when joined
//                                         and the current member list has arrived; rejects
//                                         with a NetError {code, message} (friendly text)
//   send(type, payload) -> boolean        broadcast to everyone else (never echoed to self);
//                                         false when not joined or over the rate cap
//   on(type, fn) -> unsubscribe           fn(payload, fromId, envelope). Reserved types:
//                                         'presence' fn(list) when the member list changes,
//                                         'status' fn({status, error?}) on connection changes
//   presence() -> [{id, ...meta}]         current members incl. me, sorted by id
//   track(patch) -> void                  merge into my presence meta and republish
//   leave() -> Promise<void>
//   status -> 'idle'|'connecting'|'online'|'reconnecting'|'offline'|'closed'
//   stats() -> {sent, received, dropped, sentPerSec, peakPerSec} (1 s windows)
//   kind: 'supabase' | 'local' | 'memory'

import { SUPABASE_KEY, SUPABASE_URL, netAvailable, netConfigured, netParam } from './config.js';
import { envelope, readEnvelope } from './protocol.js';

export { netAvailable, netConfigured };

/** Hard cap on sent messages per second per client (NETCODE.md budget: < 25/s). */
export const DEFAULT_MAX_PER_SEC = 25;

/** Errors a join can end with. `message` is short, friendly English the UI may show as is. */
export class NetError extends Error {
  /** @param {'unavailable'|'unreachable'|'refused'|'offline'|'bad_code'|'full'|'closed'} code */
  constructor(code, message, cause) {
    super(message);
    this.name = 'NetError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

export const NET_ERRORS = Object.freeze({
  unavailable: 'Online play is not available right now.',
  unreachable: 'Cannot reach the race server. Check your connection and try again.',
  refused: 'The race server is busy. Please try again in a minute.',
  offline: 'Connection lost.',
  bad_code: 'That room code does not look right.',
  full: 'This room is full (8 racers).',
  closed: 'The room was closed.',
});
const netError = (code, cause) => new NetError(code, NET_ERRORS[code] || code, cause);

/** Which transport the page asks for: 'local' (?net=local), 'supabase' (configured) or null. */
export function transportKind(search = typeof location !== 'undefined' ? location.search : '', cfg = {}) {
  const net = netParam('net', search);
  if (net === 'local' && typeof BroadcastChannel !== 'undefined') return 'local';
  if (net === 'off') return null;
  return netConfigured(cfg.url ?? SUPABASE_URL, cfg.key ?? SUPABASE_KEY) ? 'supabase' : null;
}

/** Local transport options from the URL: ?netloss=0.2 (0..0.9), ?netlag=120 (ms, jitter = lag/4). */
export function localOptsFromUrl(search) {
  const loss = Number(netParam('netloss', search));
  const lag = Number(netParam('netlag', search));
  const o = {};
  if (Number.isFinite(loss) && loss > 0) o.loss = Math.min(0.9, loss);
  if (Number.isFinite(lag) && lag > 0) {
    o.latencyMs = Math.min(2000, lag);
    o.jitterMs = Math.round(o.latencyMs / 4);
  }
  return o;
}

/**
 * Create the transport this page should use, or null when online play is unavailable.
 * @param {{search?:string, url?:string, key?:string, local?:Object, supabase?:Object}} [opts]
 */
export function createTransport(opts = {}) {
  const search = opts.search ?? (typeof location !== 'undefined' ? location.search : '');
  const kind = transportKind(search, opts);
  if (kind === 'local') return new LocalTransport({ ...localOptsFromUrl(search), ...opts.local });
  if (kind === 'supabase') return new SupabaseTransport({ url: opts.url ?? SUPABASE_URL, key: opts.key ?? SUPABASE_KEY, ...opts.supabase });
  return null;
}

// ------------------------------------------------------------------ shared base
export class BaseTransport {
  constructor({ maxPerSec = DEFAULT_MAX_PER_SEC, now } = {}) {
    this.maxPerSec = maxPerSec;
    this.now = now || (() => Date.now());
    this.handlers = new Map();
    this.me = null;
    this.joined = false;
    this.status = 'idle';
    this._stats = { sent: 0, received: 0, dropped: 0, peakPerSec: 0 };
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

  _setStatus(status, error) {
    if (this.status === status && !error) return;
    this.status = status;
    this._emit('status', error ? { status, error } : { status });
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
    if (this._win.n > this._stats.peakPerSec) this._stats.peakPerSec = this._win.n;
    this._stats.sent++;
    return true;
  }

  _deliver(raw) {
    const m = readEnvelope(raw);
    if (!m || !this.me || m.f === this.me.id) return;
    if (m.t === 'presence' || m.t === 'status') return; // reserved names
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
 * 'bye' on leave. Latency applies to every incoming message; simulated loss only to
 * broadcast messages (like Supabase, whose presence is a synced state that a dropped
 * packet cannot lose: a lossy presence heartbeat made healthy members "leave" mid-race).
 */
export class LocalTransport extends BaseTransport {
  /**
   * @param {{channelFactory?:(name:string)=>BroadcastChannel, heartbeatMs?:number,
   *          timeoutMs?:number, latencyMs?:number, jitterMs?:number, loss?:number,
   *          rand?:()=>number, maxPerSec?:number, now?:()=>number, prefix?:string}} [opts]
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
    this.rand = opts.rand || Math.random;
    this.prefix = opts.prefix ?? 'be-net-';
    this.members = new Map(); // id -> {meta, seen}
    this.ch = null;
    this._timer = null;
  }

  join(roomCode, me) {
    if (this.ch) return Promise.reject(new Error('already joined'));
    this.me = { ...me };
    this.room = roomCode;
    this._setStatus('connecting');
    try {
      this.ch = this.channelFactory(this.prefix + roomCode);
    } catch (e) {
      this._setStatus('offline');
      return Promise.reject(netError('unavailable', e));
    }
    this.ch.onmessage = (ev) => this._later(() => this._onRaw(ev.data), ev.data && ev.data.k === 'm');
    this.members.clear();
    this.members.set(this.me.id, { meta: this.me, seen: this.now() });
    this.joined = true;
    this._post({ k: 'p', meta: this.me, hello: true });
    this._timer = setInterval(() => this._beat(), this.heartbeatMs);
    this._timer.unref?.();
    // presence of the others arrives asynchronously; resolve after one round trip
    return new Promise((resolve) => {
      const t = setTimeout(() => {
        this._setStatus('online');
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
    this._setStatus('closed');
  }

  _post(msg) {
    try {
      this.ch?.postMessage(msg);
    } catch (err) {
      console.warn('[net] local post failed', err);
    }
  }

  _later(fn, lossy = true) {
    if (lossy && this.loss > 0 && this.rand() < this.loss) return;
    const d = this.latencyMs + (this.jitterMs ? this.rand() * this.jitterMs : 0);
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
 *
 * Connection handling: supabase-js reconnects the socket and rejoins channels by itself
 * (status CHANNEL_ERROR / TIMED_OUT -> 'reconnecting', SUBSCRIBED again -> 'online', and
 * presence is tracked again). A channel that ends up CLOSED without leave() is rejoined
 * here with backoff (1, 2, 4, 8, 15 s); after that, or when 'reconnecting' lasts longer
 * than giveUpMs, status becomes 'offline' (the race keeps running locally; puppets hold).
 */
export class SupabaseTransport extends BaseTransport {
  /**
   * @param {{url:string, key:string, loadClient?:()=>Promise<{createClient:Function}>,
   *          joinTimeoutMs?:number, presenceWaitMs?:number, giveUpMs?:number,
   *          backoffMs?:number[], maxPerSec?:number, now?:()=>number}} opts
   */
  constructor(opts) {
    super(opts);
    this.kind = 'supabase';
    this.url = opts.url;
    this.key = opts.key;
    this.loadClient = opts.loadClient || (() => import('@supabase/supabase-js'));
    this.joinTimeoutMs = opts.joinTimeoutMs ?? 10000;
    this.presenceWaitMs = opts.presenceWaitMs ?? 1500;
    this.giveUpMs = opts.giveUpMs ?? 30000;
    this.backoffMs = opts.backoffMs ?? [1000, 2000, 4000, 8000, 15000];
    this.client = null;
    this.ch = null;
    this.room = null;
    this._list = [];
    this._leaving = false;
    this._retry = 0;
    this._timers = new Set();
    this.trackGapMs = opts.trackGapMs ?? 200;
    this._lastTrack = -Infinity;
    this._trackTimer = null;
    this._abortSub = null;
    this._wake = null;
  }

  async join(roomCode, me) {
    if (this.ch) throw new Error('already joined');
    if (!netConfigured(this.url, this.key)) throw netError('unavailable');
    this.me = { ...me };
    this.room = roomCode;
    this._leaving = false;
    this._setStatus('connecting');
    if (!this.client) {
      let createClient;
      try {
        ({ createClient } = await this.loadClient());
      } catch (e) {
        if (this._leaving) throw this._closedError();
        this._setStatus('offline', 'unavailable');
        throw netError('unavailable', e);
      }
      // leave() while the library was loading: do not connect at all
      if (this._leaving) throw this._closedError();
      this.client = createClient(this.url, this.key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        realtime: { params: { eventsPerSecond: this.maxPerSec } },
      });
    }
    if (this._leaving) throw this._closedError();
    try {
      await this._subscribe();
    } catch (e) {
      const left = this._leaving;
      await this._teardown();
      if (left) throw this._closedError();
      this._setStatus('offline', e.code);
      throw e;
    }
    // resolve once the member list is known (rooms settle the join order on it)
    if (Object.keys(this.ch.presenceState() || {}).length < 2) {
      await new Promise((resolve) => {
        const t = this._timeout(resolve, this.presenceWaitMs);
        const off = this.on('presence', () => {
          this._clear(t);
          off();
          this._wake = null;
          resolve();
        });
        // leave() clears every timer: it must still end this wait
        this._wake = () => {
          off();
          resolve();
        };
      });
      this._wake = null;
    }
    if (this._leaving || !this.ch) throw this._closedError();
    this._syncPresence();
  }

  _closedError() {
    return netError('closed');
  }

  /** Create the channel and wait for SUBSCRIBED (first join and manual rejoins). */
  _subscribe() {
    const ch = this.client.channel(`be:${this.room}`, {
      config: { broadcast: { self: false, ack: false }, presence: { key: this.me.id } },
    });
    this.ch = ch;
    ch.on('broadcast', { event: 'm' }, (msg) => this._deliver(msg && msg.payload));
    ch.on('presence', { event: 'sync' }, () => this._syncPresence());
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = this._timeout(() => {
        if (done) return;
        done = true;
        this._abortSub = null;
        reject(netError('unreachable'));
      }, this.joinTimeoutMs);
      // leave() while (re)subscribing: settle now (it clears the timeout above)
      this._abortSub = () => {
        if (done) return;
        done = true;
        reject(this._closedError());
      };
      ch.subscribe(async (status, err) => {
        if (this.ch !== ch) return; // an old channel after a rejoin
        if (status === 'SUBSCRIBED') {
          this.joined = true;
          this._retry = 0;
          this._clear(this._giveUp);
          this._setStatus('online');
          // (re)track on every (re)subscribe: after a mobile network drop the channel
          // rejoins by itself and our presence must be published again
          try {
            await ch.track(this.me);
          } catch (e) {
            console.warn('[net] track failed', e);
          }
          if (!done) {
            done = true;
            this._abortSub = null;
            this._clear(timer);
            if (this._leaving) reject(this._closedError());
            else resolve();
          }
          return;
        }
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          if (!done) {
            done = true;
            this._abortSub = null;
            this._clear(timer);
            reject(netError(isRefusal(err) ? 'refused' : 'unreachable', err));
            return;
          }
          // supabase-js retries by itself; give up after giveUpMs
          this._setStatus('reconnecting');
          if (!this._giveUp) {
            this._giveUp = this._timeout(() => {
              this._giveUp = null;
              if (this.status === 'reconnecting') this._setStatus('offline', 'offline');
            }, this.giveUpMs);
          }
          return;
        }
        if (status === 'CLOSED') {
          this.joined = false;
          if (!done) {
            done = true;
            this._abortSub = null;
            this._clear(timer);
            reject(netError('unreachable'));
            return;
          }
          if (!this._leaving) this._scheduleRejoin();
        }
      });
    });
  }

  _scheduleRejoin() {
    if (this._retry >= this.backoffMs.length) {
      this._setStatus('offline', 'offline');
      return;
    }
    this._setStatus('reconnecting');
    const wait = this.backoffMs[this._retry++];
    this._timeout(async () => {
      if (this._leaving) return;
      const old = this.ch;
      this.ch = null;
      try {
        if (old) await this.client.removeChannel(old);
      } catch {}
      try {
        await this._subscribe();
      } catch {
        if (!this._leaving) this._scheduleRejoin();
      }
    }, wait);
  }

  send(type, payload) {
    if (!this.joined || !this.ch || !this._admit()) return false;
    try {
      const p = this.ch.send({ type: 'broadcast', event: 'm', payload: envelope(type, this.me.id, payload) });
      p?.catch?.(() => {});
    } catch {
      return false;
    }
    return true;
  }

  presence() {
    return this._list.map((m) => ({ ...m }));
  }

  track(patch) {
    if (!this.me) return;
    Object.assign(this.me, patch);
    this._pushTrack();
    // my own entry follows at once (as on LocalTransport); the others see it after the sync
    if (this.joined && this._list.length) this._syncPresence();
  }

  /**
   * Publish my meta, at most once per trackGapMs (the newest meta wins): rapid ready /
   * hero toggling must not burn the project's presence budget (Free: 20 presence msgs/s).
   * (Re)subscribing tracks this.me anyway, so nothing is lost while not joined.
   */
  _pushTrack(force = false) {
    if (!this.joined || !this.ch) return;
    const wait = this._lastTrack + this.trackGapMs - this.now();
    if (wait > 0 && !force) {
      if (!this._trackTimer) {
        this._trackTimer = setTimeout(() => {
          this._trackTimer = null;
          this._pushTrack(true);
        }, wait);
        this._trackTimer.unref?.();
      }
      return;
    }
    this._lastTrack = this.now();
    try {
      this.ch.track(this.me)?.catch?.(() => {});
    } catch {}
  }

  async leave() {
    this._leaving = true;
    for (const t of this._timers) clearTimeout(t);
    this._timers.clear();
    this._giveUp = null;
    clearTimeout(this._trackTimer);
    this._trackTimer = null;
    // a join still in flight ends with NetError 'closed' instead of hanging
    const abort = this._abortSub;
    this._abortSub = null;
    abort?.();
    const wake = this._wake;
    this._wake = null;
    wake?.();
    if (!this.ch) {
      if (this.status !== 'idle' && this.status !== 'closed') this._setStatus('closed');
      return;
    }
    try {
      await this.ch.untrack();
    } catch {}
    await this._teardown();
    this._setStatus('closed');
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

  _timeout(fn, ms) {
    const t = setTimeout(() => {
      this._timers.delete(t);
      fn();
    }, ms);
    this._timers.add(t);
    return t;
  }

  _clear(t) {
    if (!t) return;
    clearTimeout(t);
    this._timers.delete(t);
    if (t === this._giveUp) this._giveUp = null;
  }

  _syncPresence() {
    if (!this.ch) return;
    const state = this.ch.presenceState() || {};
    // members incl. me, like every transport: right after a (re)subscribe the synced state
    // may not hold my own (re)tracked entry yet, and a list without me would make the room
    // and the race elect another host for a moment (and hand the bots over)
    const list = parsePresenceState(state).filter((m) => m.id !== this.me.id);
    list.push({ ...this.me });
    this._list = list.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    this._emit('presence', this.presence());
  }
}

/** A subscribe error caused by the plan's limits (too many connections / channels / events). */
export function isRefusal(err) {
  const text = String((err && (err.message || err.reason)) || err || '');
  return /too[\s_]?many|limit|tenant|quota|capacity/i.test(text);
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
