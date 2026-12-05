// JSON-RPC 2.0 over HTTP to a real node (docs/API.md). New blocks are detected by polling
// ste_chainInfo (no WebSocket needed, works behind any proxy). Responses are untrusted:
// size-capped, shape-checked, and only ever rendered as text.
import type { RpcMethod, RpcParams, RpcResultJson } from '@ste/core';
import { ApiError, Listeners, type ApiStatus, type ExplorerApi, type HeadInfo } from './types.js';

export interface HttpApiOptions {
  fetch?: typeof fetch;
  /** poll interval for the head (default 2000 ms) */
  pollMs?: number;
  /** per-request timeout (default 10 s) */
  timeoutMs?: number;
  /** max response size in characters (default 4 MiB) */
  maxResponseChars?: number;
  /** start polling immediately (default true) */
  autoStart?: boolean;
}

export function createHttpApi(url: string, opts: HttpApiOptions = {}): ExplorerApi & { pollOnce(): Promise<void> } {
  const doFetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
  const pollMs = opts.pollMs ?? 2000;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxChars = opts.maxResponseChars ?? 4 * 1024 * 1024;
  const heads = new Listeners<HeadInfo>();
  const statuses = new Listeners<ApiStatus>();
  let st: ApiStatus = { state: 'connecting' };
  let nextId = 1;
  let lastHeight = -1;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;

  function setStatus(s: ApiStatus): void {
    const changed = JSON.stringify(s) !== JSON.stringify(st);
    st = s;
    if (changed) statuses.emit(s);
  }

  async function call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>> {
    const id = nextId++;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    let text: string;
    try {
      const res = await doFetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        ...(ctrl ? { signal: ctrl.signal } : {}),
        credentials: 'omit',
        mode: 'cors',
      });
      const len = Number(res.headers.get('content-length') ?? '0');
      if (Number.isFinite(len) && len > maxChars) throw new ApiError(-32603, 'response too large');
      text = await res.text();
      if (!res.ok && text.length === 0) throw new ApiError(-32603, `HTTP ${res.status}`);
    } catch (e) {
      if (e instanceof ApiError) throw e;
      throw new ApiError(-32603, e instanceof Error && e.name === 'AbortError' ? 'timeout' : 'network error');
    } finally {
      if (t) clearTimeout(t);
    }
    if (text.length > maxChars) throw new ApiError(-32603, 'response too large');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ApiError(-32700, 'invalid JSON from node');
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new ApiError(-32600, 'invalid JSON-RPC response');
    const r = body as { jsonrpc?: unknown; id?: unknown; result?: unknown; error?: unknown };
    if (r.jsonrpc !== '2.0' || r.id !== id) throw new ApiError(-32600, 'invalid JSON-RPC response');
    if (r.error !== undefined) {
      const err = r.error as { code?: unknown; message?: unknown };
      const code = typeof err.code === 'number' && Number.isSafeInteger(err.code) ? err.code : -32603;
      const msg = typeof err.message === 'string' ? err.message.slice(0, 300) : 'error';
      throw new ApiError(code, msg);
    }
    if (!('result' in r)) throw new ApiError(-32600, 'invalid JSON-RPC response');
    return r.result as RpcResultJson<M>;
  }

  async function pollOnce(): Promise<void> {
    try {
      const info = await call('ste_chainInfo', {});
      if (typeof info?.height !== 'number' || !Number.isSafeInteger(info.height)) throw new ApiError(-32600, 'bad chainInfo');
      setStatus({ state: 'live' });
      if (info.height !== lastHeight) {
        lastHeight = info.height;
        heads.emit({ height: info.height, timeMs: info.lastBlockTimeMs });
      }
    } catch (e) {
      setStatus({ state: 'error', message: e instanceof Error ? e.message : 'error' });
    }
  }

  function loop(): void {
    if (closed) return;
    void pollOnce().finally(() => {
      if (!closed) timer = setTimeout(loop, pollMs);
    });
  }
  if (opts.autoStart !== false) loop();

  let label = url;
  try {
    label = new URL(url).host;
  } catch {
    // keep raw
  }

  return {
    mode: 'rpc',
    label,
    call,
    pollOnce,
    onHead: (cb) => heads.add(cb),
    onStatus: (cb) => statuses.add(cb),
    status: () => st,
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      heads.clear();
      statuses.clear();
    },
  };
}
