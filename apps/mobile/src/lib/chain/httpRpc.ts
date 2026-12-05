// Minimal JSON-RPC 2.0 client over HTTP POST (global fetch). Fallback while core's `createRpcClient` /
// `httpTransport` (node agent) are not implemented. Params are sent in wire form (bigint -> string).
import { RPC_ERRORS, RpcCallError, stringifyJson, type RpcMethod, type RpcParams, type RpcResultJson } from '@ste/core';
import type { ChainClient } from './types';

export interface HttpRpcOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** cap on the response body we accept (default 8 MiB) */
  maxResponseBytes?: number;
}

export function validateRpcUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

export function createHttpRpc(url: string, opts: HttpRpcOptions = {}): ChainClient {
  const target = validateRpcUrl(url);
  if (!target) throw new Error('INVALID_URL');
  const f = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const maxBytes = opts.maxResponseBytes ?? 8 * 1024 * 1024;
  let nextId = 1;
  return {
    kind: 'http',
    async call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>> {
      const id = nextId++;
      const body = stringifyJson({ jsonrpc: '2.0', id, method, params: params ?? {} });
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => ctrl?.abort(), timeoutMs);
      let text: string;
      try {
        const res = await f(target, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
          ...(ctrl ? { signal: ctrl.signal } : {}),
        });
        text = await res.text();
        if (!res.ok && !text) throw new RpcCallError(RPC_ERRORS.INTERNAL, `HTTP ${res.status}`);
      } catch (e) {
        if (e instanceof RpcCallError) throw e;
        throw new RpcCallError(RPC_ERRORS.INTERNAL, 'NETWORK: ' + (e instanceof Error ? e.message : String(e)));
      } finally {
        clearTimeout(timer);
      }
      if (text.length > maxBytes) throw new RpcCallError(RPC_ERRORS.INTERNAL, 'response too large');
      let msg: unknown;
      try {
        msg = JSON.parse(text);
      } catch {
        throw new RpcCallError(RPC_ERRORS.PARSE_ERROR, 'invalid JSON response');
      }
      if (typeof msg !== 'object' || msg === null || (msg as { jsonrpc?: unknown }).jsonrpc !== '2.0') {
        throw new RpcCallError(RPC_ERRORS.INVALID_REQUEST, 'not a JSON-RPC 2.0 response');
      }
      const m = msg as { id?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown; data?: unknown } };
      if (m.id !== id) throw new RpcCallError(RPC_ERRORS.INVALID_REQUEST, 'response id mismatch');
      if (m.error) {
        const code = typeof m.error.code === 'number' ? m.error.code : RPC_ERRORS.INTERNAL;
        const message = typeof m.error.message === 'string' ? m.error.message.slice(0, 500) : 'error';
        throw new RpcCallError(code, message, m.error.data);
      }
      if (!('result' in m)) throw new RpcCallError(RPC_ERRORS.INVALID_REQUEST, 'missing result');
      return m.result as RpcResultJson<M>;
    },
  };
}
