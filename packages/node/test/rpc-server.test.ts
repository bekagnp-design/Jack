// HTTP + WebSocket JSON-RPC server over the simulator: CORS, limits, rate limiting, errors,
// subscriptions and client reconnect with stable subscription ids.
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createRpcClient, createRpcHandler, createSimulator, httpTransport, RPC_ERRORS, wsTransport, type Simulator } from '@ste/core';
import { startRpcServer, type RpcServer } from '../src/rpc-server.js';
import { sleep } from './helpers.js';

const servers: RpcServer[] = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close();
});

async function serve(sim: Simulator, extra: Partial<Parameters<typeof startRpcServer>[0]> = {}): Promise<RpcServer> {
  const s = await startRpcServer({ handler: createRpcHandler(sim), host: '127.0.0.1', port: 0, corsOrigins: ['*'], ...extra });
  servers.push(s);
  return s;
}

const post = (port: number, body: string, headers: Record<string, string> = { 'content-type': 'application/json' }) =>
  fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', headers, body });

describe('rpc server', () => {
  it('answers JSON-RPC over HTTP, batches and parse errors', async () => {
    const sim = createSimulator({ seed: 'rpcsrv-1' });
    sim.advanceBlocks(2);
    const s = await serve(sim);
    const client = createRpcClient(httpTransport(`http://127.0.0.1:${s.port}/rpc`));
    expect((await client.call('ste_chainInfo', {})).height).toBe(2);
    const batch = (await (await post(s.port, JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'ste_getSupply' }, { jsonrpc: '2.0', id: 2, method: 'ste_chainInfo' }]))).json()) as unknown[];
    expect(batch.length).toBe(2);
    const bad = (await (await post(s.port, '{nope')).json()) as { error: { code: number } };
    expect(bad.error.code).toBe(RPC_ERRORS.PARSE_ERROR);
    const notif = await post(s.port, JSON.stringify({ jsonrpc: '2.0', method: 'ste_chainInfo' }));
    expect(notif.status).toBe(204);
    const wrongType = await post(s.port, '{}', { 'content-type': 'text/plain' });
    expect(wrongType.status).toBe(415);
    const notFound = await fetch(`http://127.0.0.1:${s.port}/other`);
    expect(notFound.status).toBe(404);
    expect(notFound.headers.get('x-content-type-options')).toBe('nosniff');
  });

  it('enforces the body size limit', async () => {
    const s = await serve(createSimulator({ seed: 'rpcsrv-2' }), { maxBodyBytes: 2048 });
    const r = await post(s.port, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ste_chainInfo', params: { pad: 'x'.repeat(5000) } }));
    expect(r.status).toBe(413);
  });

  it('rate limits per IP with 429 + Retry-After', async () => {
    const s = await serve(createSimulator({ seed: 'rpcsrv-3' }), { ratePerSec: 1, rateBurst: 3 });
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await post(s.port, JSON.stringify({ jsonrpc: '2.0', id: i, method: 'ste_getSupply' }))).status);
    expect(codes.slice(0, 3)).toEqual([200, 200, 200]);
    expect(codes[4]).toBe(429);
    const r = await post(s.port, JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ste_getSupply' }));
    expect(r.headers.get('retry-after')).toMatch(/^\d+$/);
    expect(((await r.json()) as { error: { code: number } }).error.code).toBe(RPC_ERRORS.RATE_LIMITED);
  });

  it('CORS: allowlisted origins only; WS upgrades from other origins are refused', async () => {
    const s = await serve(createSimulator({ seed: 'rpcsrv-4' }), { corsOrigins: ['https://app.example'] });
    const ok = await fetch(`http://127.0.0.1:${s.port}/rpc`, { method: 'OPTIONS', headers: { origin: 'https://app.example' } });
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://app.example');
    const no = await fetch(`http://127.0.0.1:${s.port}/rpc`, { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
    expect(no.headers.get('access-control-allow-origin')).toBeNull();
    const status = await new Promise<number>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws`, { headers: { origin: 'https://evil.example' } });
      ws.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      ws.on('open', () => resolve(101));
      ws.on('error', () => {});
    });
    expect(status).toBe(403);
  });

  it('caps WS connections per IP', async () => {
    const s = await serve(createSimulator({ seed: 'rpcsrv-5' }), { maxWsPerIp: 2 });
    const open = (): Promise<{ ws: WebSocket; ok: boolean }> =>
      new Promise((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws`);
        ws.on('open', () => resolve({ ws, ok: true }));
        ws.on('unexpected-response', () => resolve({ ws, ok: false }));
        ws.on('error', () => {});
      });
    const a = await open();
    const b = await open();
    const c = await open();
    expect([a.ok, b.ok, c.ok]).toEqual([true, true, false]);
    a.ws.close();
    b.ws.close();
  });

  it('WS subscriptions survive a server restart (client reconnects and re-subscribes, same id)', async () => {
    const sim = createSimulator({ seed: 'rpcsrv-6' });
    let s = await serve(sim);
    const port = s.port;
    const client = createRpcClient(wsTransport(`ws://127.0.0.1:${port}/ws`, { minBackoffMs: 50, maxBackoffMs: 200 }));
    const heights: number[] = [];
    await client.subscribe('blocks', (n) => {
      if (n.topic === 'blocks') heights.push(n.block.height);
    });
    sim.advanceBlocks(2);
    await sleep(100);
    expect(heights).toEqual([1, 2]);
    // restart the server on the same port
    await s.close();
    servers.splice(servers.indexOf(s), 1);
    s = await serve(sim, { port });
    await sleep(600); // reconnect + re-subscribe
    sim.advanceBlocks(2);
    await sleep(200);
    expect(heights).toEqual([1, 2, 3, 4]);
    // calls keep working too
    expect((await client.call('ste_chainInfo', {})).height).toBe(4);
    client.close();
  });

  it('WS per-connection message rate limit answers RATE_LIMITED', async () => {
    const s = await serve(createSimulator({ seed: 'rpcsrv-7' }), { wsMsgsPerSec: 1 });
    const ws = new WebSocket(`ws://127.0.0.1:${s.port}/ws`);
    await new Promise((r) => ws.on('open', r));
    const replies: { error?: { code: number } }[] = [];
    ws.on('message', (d) => replies.push(JSON.parse(String(d)) as { error?: { code: number } }));
    for (let i = 0; i < 10; i++) ws.send(JSON.stringify({ jsonrpc: '2.0', id: i, method: 'ste_getSupply' }));
    await sleep(300);
    expect(replies.some((r) => r.error?.code === RPC_ERRORS.RATE_LIMITED)).toBe(true);
    ws.close();
  });
});
