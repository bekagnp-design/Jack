// OWNER: node agent. JSON-RPC client + transports (isomorphic: only global fetch / WebSocket /
// timers are used, looked up at call time, so the module loads in Node, browsers and React Native).
import { toJson, type Jsonify } from '../encoding/json.js';
import { isPlainObject } from '../validate/index.js';
import type { Address } from '../types.js';
import type { RpcHandler } from './handler.js';
import type { ChainNotification, JsonRpcNotification, RpcMethod, RpcParams, RpcResultJson, SubscriptionTopic } from './types.js';

export interface RpcTransport {
  request(body: unknown): Promise<unknown>;
  /** present on WS / in-process transports */
  onNotification?(cb: (n: JsonRpcNotification) => void): () => void;
  close?(): void;
}

export class RpcCallError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcCallError';
    this.code = code;
    this.data = data;
  }
}

export interface RpcClient {
  /** typed call; result in wire form (bigint fields are decimal strings). Throws RpcCallError. */
  call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>>;
  /** needs a WS / in-process transport; returns unsubscribe */
  subscribe(
    topic: SubscriptionTopic,
    cb: (n: Jsonify<ChainNotification>) => void,
    filter?: { address?: Address },
  ): Promise<() => Promise<void>>;
  close(): void;
}

/** client-side transport/protocol failure (not a JSON-RPC error from the server) */
export const CLIENT_ERROR = -32099;

// ---- globals (typed locally: core compiles without DOM / Node types) ---------------------------

interface MinimalWebSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onmessage: ((ev: { data: unknown }) => void) | null;
}

interface FetchResponse {
  status: number;
  text(): Promise<string>;
}

interface Globals {
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(h: unknown): void;
  queueMicrotask?(cb: () => void): void;
  fetch?(url: string, init: Record<string, unknown>): Promise<FetchResponse>;
  WebSocket?: new (url: string) => MinimalWebSocket;
  AbortController?: new () => { signal: unknown; abort(): void };
}

const g = globalThis as unknown as Globals;

function later(cb: () => void): void {
  if (g.queueMicrotask) g.queueMicrotask(cb);
  else void Promise.resolve().then(cb);
}

function isNotification(m: unknown): m is JsonRpcNotification {
  return (
    isPlainObject(m) &&
    m.method === 'ste_subscription' &&
    isPlainObject(m.params) &&
    typeof (m.params as Record<string, unknown>).subscription === 'string'
  );
}

// ---- client ----------------------------------------------------------------------------------

export function createRpcClient(transport: RpcTransport): RpcClient {
  let nextId = 1;
  const listeners = new Map<string, (n: Jsonify<ChainNotification>) => void>();
  let offTransport: (() => void) | null = null;

  async function call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>> {
    const id = nextId++;
    // params may hold TS forms (a SignedTx with bigint amounts / Uint8Array): send the wire form
    const res = await transport.request({ jsonrpc: '2.0', id, method, params: toJson(params ?? {}) as RpcParams<M> });
    if (!isPlainObject(res) || res.jsonrpc !== '2.0') throw new RpcCallError(CLIENT_ERROR, 'malformed response');
    if (isPlainObject(res.error)) {
      const e = res.error;
      throw new RpcCallError(typeof e.code === 'number' ? e.code : CLIENT_ERROR, typeof e.message === 'string' ? e.message : 'error', e.data);
    }
    if (!('result' in res)) throw new RpcCallError(CLIENT_ERROR, 'response has no result');
    return res.result as RpcResultJson<M>;
  }

  return {
    call,
    async subscribe(topic, cb, filter) {
      if (!transport.onNotification) throw new RpcCallError(CLIENT_ERROR, 'subscriptions need a WebSocket or in-process transport');
      offTransport ??= transport.onNotification((n) => {
        const l = listeners.get(n.params.subscription);
        if (l) l(n.params.result);
      });
      const params = filter?.address !== undefined ? { topic, address: filter.address } : { topic };
      const id = (await call('ste_subscribe', params)) as string;
      listeners.set(id, cb);
      return async () => {
        if (!listeners.delete(id)) return;
        try {
          await call('ste_unsubscribe', { subscription: id });
        } catch {
          /* connection may be gone */
        }
      };
    },
    close() {
      listeners.clear();
      offTransport?.();
      offTransport = null;
      transport.close?.();
    },
  };
}

// ---- HTTP ------------------------------------------------------------------------------------

/** POST {url} with JSON body (global fetch). */
export function httpTransport(url: string, opts: { timeoutMs?: number } = {}): RpcTransport {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  return {
    async request(body) {
      const fetchFn = g.fetch;
      if (!fetchFn) throw new RpcCallError(CLIENT_ERROR, 'fetch is not available');
      const ctrl = g.AbortController ? new g.AbortController() : null;
      const timer = ctrl ? g.setTimeout(() => ctrl.abort(), timeoutMs) : null;
      try {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
          ...(ctrl ? { signal: ctrl.signal } : {}),
        });
        const text = await res.text();
        try {
          return JSON.parse(text) as unknown;
        } catch {
          throw new RpcCallError(CLIENT_ERROR, `HTTP ${res.status}: non-JSON response`);
        }
      } catch (e) {
        if (e instanceof RpcCallError) throw e;
        throw new RpcCallError(CLIENT_ERROR, `request failed: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        if (timer !== null) g.clearTimeout(timer);
      }
    },
  };
}

// ---- WebSocket -------------------------------------------------------------------------------

export interface WsTransportOptions {
  /** per-request timeout (default 15 s) */
  timeoutMs?: number;
  /** reconnect backoff bounds (default 250 ms .. 10 s) */
  minBackoffMs?: number;
  maxBackoffMs?: number;
  /** WebSocket constructor (default: global WebSocket) */
  WebSocket?: new (url: string) => MinimalWebSocket;
}

/**
 * Global WebSocket; reconnects with backoff and re-subscribes. Subscription ids handed to the
 * caller stay stable across reconnects (the transport maps them to the server's new ids).
 */
export function wsTransport(url: string, opts: WsTransportOptions = {}): RpcTransport {
  const timeoutMs = opts.timeoutMs ?? 15_000;
  const minBackoff = opts.minBackoffMs ?? 250;
  const maxBackoff = opts.maxBackoffMs ?? 10_000;
  const Ctor = opts.WebSocket ?? g.WebSocket;
  if (!Ctor) throw new RpcCallError(CLIENT_ERROR, 'WebSocket is not available');

  let ws: MinimalWebSocket | null = null;
  let open = false;
  let closed = false;
  let backoff = minBackoff;
  let wireId = 1;
  const pending = new Map<number, { resolve(v: unknown): void; reject(e: unknown): void; timer: unknown; rewrite?: (res: unknown) => unknown }>();
  const waitingOpen: { resolve(): void; reject(e: unknown): void }[] = [];
  const notifListeners = new Set<(n: JsonRpcNotification) => void>();
  /** stable client id -> {params, serverId} */
  const subs = new Map<string, { params: unknown; serverId: string | null }>();
  const serverToClient = new Map<string, string>();
  let subCounter = 0;

  function connect(): void {
    if (closed) return;
    const sock = new (Ctor as new (url: string) => MinimalWebSocket)(url);
    ws = sock;
    sock.onopen = () => {
      open = true;
      backoff = minBackoff;
      for (const w of waitingOpen.splice(0)) w.resolve();
      void resubscribe();
    };
    sock.onmessage = (ev) => onMessage(ev.data);
    sock.onerror = () => {
      /* onclose follows */
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      open = false;
      ws = null;
      for (const [id, p] of pending) {
        g.clearTimeout(p.timer);
        p.reject(new RpcCallError(CLIENT_ERROR, 'connection closed'));
        pending.delete(id);
      }
      serverToClient.clear();
      for (const s of subs.values()) s.serverId = null;
      if (closed) return;
      const delay = backoff;
      backoff = Math.min(maxBackoff, backoff * 2);
      g.setTimeout(connect, delay);
    };
  }

  function onMessage(data: unknown): void {
    if (typeof data !== 'string' || data.length > 16 * 1024 * 1024) return;
    let msg: unknown;
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    const items = Array.isArray(msg) ? msg : [msg];
    for (const m of items) {
      if (isNotification(m)) {
        const clientId = serverToClient.get(m.params.subscription);
        if (!clientId) continue;
        const n: JsonRpcNotification = { ...m, params: { ...m.params, subscription: clientId } };
        for (const l of [...notifListeners]) {
          try {
            l(n);
          } catch {
            /* ignore listener errors */
          }
        }
        continue;
      }
      if (!isPlainObject(m) || typeof m.id !== 'number') continue;
      const p = pending.get(m.id);
      if (!p) continue;
      pending.delete(m.id);
      g.clearTimeout(p.timer);
      p.resolve(p.rewrite ? p.rewrite(m) : m);
    }
  }

  function waitOpen(): Promise<void> {
    if (open) return Promise.resolve();
    if (closed) return Promise.reject(new RpcCallError(CLIENT_ERROR, 'transport closed'));
    return new Promise((resolve, reject) => {
      const entry = { resolve, reject };
      waitingOpen.push(entry);
      g.setTimeout(() => {
        const i = waitingOpen.indexOf(entry);
        if (i >= 0) {
          waitingOpen.splice(i, 1);
          reject(new RpcCallError(CLIENT_ERROR, 'not connected'));
        }
      }, timeoutMs);
    });
  }

  /** send one request object with a transport-level id; resolves with the raw response object */
  async function send(req: Record<string, unknown>, rewrite?: (res: unknown) => unknown): Promise<unknown> {
    await waitOpen();
    const id = wireId++;
    return new Promise((resolve, reject) => {
      const timer = g.setTimeout(() => {
        pending.delete(id);
        reject(new RpcCallError(CLIENT_ERROR, 'request timed out'));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer, ...(rewrite ? { rewrite } : {}) });
      try {
        (ws as MinimalWebSocket).send(JSON.stringify({ ...req, id }));
      } catch (e) {
        pending.delete(id);
        g.clearTimeout(timer);
        reject(new RpcCallError(CLIENT_ERROR, `send failed: ${String(e)}`));
      }
    });
  }

  async function resubscribe(): Promise<void> {
    for (const [clientId, s] of subs) {
      try {
        const res = await send({ jsonrpc: '2.0', method: 'ste_subscribe', params: s.params });
        if (isPlainObject(res) && typeof res.result === 'string') {
          s.serverId = res.result;
          serverToClient.set(res.result, clientId);
        }
      } catch {
        /* next reconnect retries */
      }
    }
  }

  async function requestOne(req: unknown): Promise<unknown> {
    if (!isPlainObject(req)) throw new RpcCallError(CLIENT_ERROR, 'request must be an object');
    const callerId = req.id;
    const restoreId = (res: unknown): unknown => (isPlainObject(res) ? { ...res, id: callerId } : res);
    if (req.method === 'ste_subscribe') {
      const res = await send(req);
      if (isPlainObject(res) && typeof res.result === 'string') {
        const clientId = `c${++subCounter}`;
        subs.set(clientId, { params: req.params, serverId: res.result });
        serverToClient.set(res.result, clientId);
        return { ...res, id: callerId, result: clientId };
      }
      return restoreId(res);
    }
    if (req.method === 'ste_unsubscribe' && isPlainObject(req.params) && typeof req.params.subscription === 'string') {
      const clientId = req.params.subscription;
      const s = subs.get(clientId);
      subs.delete(clientId);
      if (!s) return { jsonrpc: '2.0', id: callerId, result: false };
      if (s.serverId === null) return { jsonrpc: '2.0', id: callerId, result: true };
      serverToClient.delete(s.serverId);
      return restoreId(await send({ ...req, params: { subscription: s.serverId } }));
    }
    return restoreId(await send(req));
  }

  connect();

  return {
    async request(body) {
      if (Array.isArray(body)) return Promise.all(body.map((b) => requestOne(b)));
      return requestOne(body);
    },
    onNotification(cb) {
      notifListeners.add(cb);
      return () => {
        notifListeners.delete(cb);
      };
    },
    close() {
      closed = true;
      for (const w of waitingOpen.splice(0)) w.reject(new RpcCallError(CLIENT_ERROR, 'transport closed'));
      ws?.close();
    },
  };
}

// ---- in-process --------------------------------------------------------------------------------

/**
 * Talks to an RpcHandler in the same process (demo mode: simulator + handler). Requests,
 * responses and notifications are passed through JSON text so callers see exactly the wire form;
 * notifications are delivered asynchronously (never inside the chain's own call stack).
 */
export function inProcessTransport(handler: RpcHandler): RpcTransport {
  const listeners = new Set<(n: JsonRpcNotification) => void>();
  let closed = false;
  const session = handler.openSession((n) => {
    if (closed || listeners.size === 0) return;
    const copy = JSON.parse(JSON.stringify(n)) as JsonRpcNotification;
    later(() => {
      for (const l of [...listeners]) {
        try {
          l(copy);
        } catch {
          /* ignore */
        }
      }
    });
  });
  return {
    async request(body) {
      if (closed) throw new RpcCallError(CLIENT_ERROR, 'transport closed');
      const res = await session.handle(JSON.parse(JSON.stringify(body)) as unknown);
      return res === null ? null : (JSON.parse(JSON.stringify(res)) as unknown);
    },
    onNotification(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    close() {
      closed = true;
      listeners.clear();
      session.close();
    },
  };
}
