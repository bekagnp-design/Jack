import { describe, expect, it, vi } from 'vitest';
import { createHttpApi } from '../src/api/rpc.js';
import { ApiError, type ApiStatus, type HeadInfo } from '../src/api/types.js';

type Handler = (body: any) => { status?: number; text: string; headers?: Record<string, string> };

function fakeFetch(handler: Handler) {
  const calls: any[] = [];
  const f = vi.fn(async (_url: string, init: any) => {
    const body = JSON.parse(init.body);
    calls.push({ url: _url, init, body });
    const r = handler(body);
    return {
      ok: (r.status ?? 200) < 400,
      status: r.status ?? 200,
      headers: { get: (k: string) => r.headers?.[k.toLowerCase()] ?? null },
      text: async () => r.text,
    } as unknown as Response;
  });
  return { f: f as unknown as typeof fetch, calls };
}

const ok = (id: number, result: unknown) => JSON.stringify({ jsonrpc: '2.0', id, result });

describe('HTTP JSON-RPC api', () => {
  it('sends JSON-RPC 2.0 with named params and returns the result', async () => {
    const { f, calls } = fakeFetch((b) => ({ text: ok(b.id, { height: 7, lastBlockTimeMs: 1 }) }));
    const api = createHttpApi('http://127.0.0.1:8000/rpc', { fetch: f, autoStart: false });
    const r = await api.call('ste_chainInfo', {});
    expect(r.height).toBe(7);
    expect(calls[0].body).toMatchObject({ jsonrpc: '2.0', method: 'ste_chainInfo', params: {} });
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.credentials).toBe('omit');
    expect(api.mode).toBe('rpc');
    expect(api.label).toBe('127.0.0.1:8000');
    api.close();
  });

  it('maps JSON-RPC errors and rejects malformed responses', async () => {
    const cases: [Handler, number, RegExp][] = [
      [(b) => ({ text: JSON.stringify({ jsonrpc: '2.0', id: b.id, error: { code: -32602, message: 'bad height' } }) }), -32602, /bad height/],
      [() => ({ text: 'not json' }), -32700, /invalid JSON/],
      [(b) => ({ text: JSON.stringify({ jsonrpc: '2.0', id: b.id + 1, result: 1 }) }), -32600, /invalid/],
      [(b) => ({ text: JSON.stringify({ jsonrpc: '1.0', id: b.id, result: 1 }) }), -32600, /invalid/],
      [(b) => ({ text: JSON.stringify({ jsonrpc: '2.0', id: b.id }) }), -32600, /invalid/],
      [() => ({ text: JSON.stringify([1, 2]) }), -32600, /invalid/],
      [() => ({ text: '', status: 502 }), -32603, /HTTP 502/],
      [(b) => ({ text: ok(b.id, 'x'.repeat(5000)) }), -32603, /too large/],
      [(b) => ({ text: ok(b.id, 1), headers: { 'content-length': '999999999' } }), -32603, /too large/],
      [(b) => ({ text: JSON.stringify({ jsonrpc: '2.0', id: b.id, error: { code: 'x', message: 'm'.repeat(1000) } }) }), -32603, /^m{300}$/],
    ];
    for (const [handler, code, msg] of cases) {
      const { f } = fakeFetch(handler);
      const api = createHttpApi('http://n/rpc', { fetch: f, autoStart: false, maxResponseChars: 2000 });
      const err = await api.call('ste_getBlock', { height: 1 }).catch((e) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err.code).toBe(code);
      expect(err.message).toMatch(msg);
      api.close();
    }
  });

  it('turns network failures and timeouts into ApiError', async () => {
    const failing = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const api = createHttpApi('http://n/rpc', { fetch: failing, autoStart: false });
    await expect(api.call('ste_chainInfo', {})).rejects.toMatchObject({ code: -32603, message: 'network error' });
    const hanging = ((_u: string, init: any) =>
      new Promise((_r, rej) => {
        init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      })) as unknown as typeof fetch;
    const api2 = createHttpApi('http://n/rpc', { fetch: hanging, autoStart: false, timeoutMs: 20 });
    await expect(api2.call('ste_chainInfo', {})).rejects.toMatchObject({ message: 'timeout' });
  });

  it('polls the head and reports status', async () => {
    let height = 5;
    let fail = false;
    const { f } = fakeFetch((b) => (fail ? { text: 'oops' } : { text: ok(b.id, { height, lastBlockTimeMs: height * 1000 }) }));
    const api = createHttpApi('http://n/rpc', { fetch: f, autoStart: false });
    const heads: HeadInfo[] = [];
    const statuses: ApiStatus[] = [];
    api.onHead((h) => heads.push(h));
    api.onStatus((s) => statuses.push(s));
    await api.pollOnce();
    await api.pollOnce(); // same height: no new head event
    height = 6;
    await api.pollOnce();
    expect(heads).toEqual([
      { height: 5, timeMs: 5000 },
      { height: 6, timeMs: 6000 },
    ]);
    fail = true;
    await api.pollOnce();
    expect(api.status().state).toBe('error');
    expect(statuses.map((s) => s.state)).toEqual(['live', 'error']);
    api.close();
  });
});
