// Chain client plumbing: local JSON-RPC handler (validation, feed), HTTP JSON-RPC client, signed HTTP
// requests (replay / skew / tamper), tx signing on device, reward views.
import { RPC_ERRORS, RpcCallError, STE, defaultParams, keygen, makeTx, signTx, type EpochResult } from '@ste/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { createHttpRpc, validateRpcUrl } from '@/lib/chain/httpRpc';
import { createLocalRpc } from '@/lib/chain/localRpc';
import { chainClientForSource } from '@/lib/chain/rpcClient';
import type { ChainClient } from '@/lib/chain/types';
import { TxSender } from '@/lib/chain/txSender';
import { createDemoNetwork, type DemoNetwork } from '@/lib/demo/network';
import { pointsTable, summarizeDay, vestingSchedule } from '@/lib/rewards';
import { signedHeaders } from '@/lib/server/http';
import { verifySignedRequest } from '@/lib/server/mock';

const flush = () => new Promise((r) => setTimeout(r, 0));

async function rpcError(p: Promise<unknown>): Promise<RpcCallError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof RpcCallError) return e;
    throw e;
  }
  throw new Error('expected an RpcCallError');
}

// The app prefers core's createRpcClient + createRpcHandler (in-process transport); the local handler is the
// fallback. Both must behave the same, including submitting TS-form (bigint) txs.
const CLIENTS: [string, (s: DemoNetwork['sim']) => ChainClient][] = [
  ['app fallback', (s) => createLocalRpc(s)],
  ['core rpc', (s) => chainClientForSource(s)],
];

describe.each(CLIENTS)('JSON-RPC in DEMO mode: %s', (_label, mkClient) => {
  let net: DemoNetwork;
  beforeAll(async () => {
    const t0 = 1_900_000_000_000;
    net = createDemoNetwork({ nowMs: t0, prefillBlocks: 62 });
    while (!net.isReady(t0)) {
      net.pump(t0, 50);
      await flush();
    }
    // finish day 0 so it has a final ranking and validators hold mined STE
    while (net.sim.getHeight() < 62) {
      net.sim.advanceBlocks(1);
      await flush();
    }
  }, 120_000);

  it('validates and bounds every param', async () => {
    const rpc = mkClient(net.sim);
    expect(rpc.kind).toBe(_label === 'core rpc' ? 'core' : 'local');
    expect((await rpcError(rpc.call('ste_getAccount', { address: 'ste1nope' }))).code).toBe(RPC_ERRORS.INVALID_PARAMS);
    expect((await rpcError(rpc.call('ste_getPost', { postId: 'ABCD' }))).code).toBe(RPC_ERRORS.INVALID_PARAMS);
    expect((await rpcError(rpc.call('ste_getFeed', { limit: 51 }))).code).toBe(RPC_ERRORS.INVALID_PARAMS);
    expect((await rpcError(rpc.call('ste_getFeed', { limit: 0 }))).code).toBe(RPC_ERRORS.INVALID_PARAMS);
    expect((await rpcError(rpc.call('ste_getBlocks', { limit: 1.5 }))).code).toBe(RPC_ERRORS.INVALID_PARAMS);
    expect((await rpcError(rpc.call('ste_listCases', { status: 'weird' as 'open' }))).code).toBe(RPC_ERRORS.INVALID_PARAMS);
    expect((await rpcError(rpc.call('nope' as 'ste_chainInfo', {}))).code).toBe(RPC_ERRORS.METHOD_NOT_FOUND);
    expect((await rpcError(rpc.call('ste_submitTx', { tx: { junk: true } as never }))).code).toBe(RPC_ERRORS.INVALID_PARAMS);
  });

  it('rejects a tx whose signature does not match (signature verified by the chain)', async () => {
    const rpc = mkClient(net.sim);
    const a = keygen();
    const b = keygen();
    const info = await rpc.call('ste_chainInfo', {});
    const { addressFromPubKey } = await import('@ste/core');
    const tx = makeTx({ type: 'transfer', to: addressFromPubKey(b.pubKey), amount: STE }, { chainId: info.chainId, from: addressFromPubKey(a.pubKey), nonce: 0, fee: BigInt(info.params.transferFee), expiry: info.height + 10 });
    const stx = signTx(tx as never, b.privKey); // signed by the wrong key
    const r = await rpc.call('ste_submitTx', { tx: { ...stx, pubKey: stx.pubKey } });
    expect(r.accepted).toBe(false);
  });

  it('serves the feed: visible posts of the day, top sort, stable cursor paging', async () => {
    const rpc = mkClient(net.sim);
    const info = await rpc.call('ste_chainInfo', {});
    const all = await rpc.call('ste_getFeed', { epoch: 0, sort: 'top', limit: 50 });
    expect(all.posts.length).toBeGreaterThan(5);
    for (const p of all.posts) {
      expect(p.epoch).toBe(0);
      expect(p.status).toBe('visible');
    }
    for (let i = 1; i < all.posts.length; i++) expect(all.posts[i - 1]!.scorePpm).toBeGreaterThanOrEqual(all.posts[i]!.scorePpm);
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let guard = 0; guard < 50; guard++) {
      const page = await rpc.call('ste_getFeed', { epoch: 0, sort: 'top', limit: 3, ...(cursor ? { cursor } : {}) });
      for (const p of page.posts) {
        expect(seen.has(p.id)).toBe(false);
        seen.add(p.id);
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
    expect(seen.size).toBe(all.posts.length);
    // ended day: posts carry their final rank
    expect(all.posts.some((p) => p.finalRank !== null)).toBe(true);
    expect(info.epoch).toBeGreaterThanOrEqual(1);
    // amounts on the wire are decimal strings (bigint safe)
    expect(typeof info.totalSupply).toBe('string');
  });

  it('signs on device with tracked nonces (two transfers in one block)', async () => {
    const rpc = mkClient(net.sim);
    const me = keygen();
    const { addressFromPubKey } = await import('@ste/core');
    expect(net.faucet(addressFromPubKey(me.pubKey), 2n * STE)).toBe(true);
    net.sim.advanceBlocks(1);
    const sender = new TxSender(rpc);
    const to = addressFromPubKey(keygen().pubKey);
    const [r1, r2] = await Promise.all([sender.send({ type: 'transfer', to, amount: STE / 2n }, me), sender.send({ type: 'transfer', to, amount: STE / 4n }, me)]);
    expect(r1.accepted && r2.accepted).toBe(true);
    expect([r1.stx.tx.nonce, r2.stx.tx.nonce]).toEqual([0, 1]);
    net.sim.advanceBlocks(1);
    const acct = await rpc.call('ste_getAccount', { address: addressFromPubKey(me.pubKey) });
    // 2 - 0.5 - 0.25 - 2 fees of 0.01
    expect(BigInt(acct.balance)).toBe(2n * STE - STE / 2n - STE / 4n - 2n * (STE / 100n));
  });
});

describe('HTTP JSON-RPC client (REAL backend)', () => {
  const ok = (body: unknown, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

  it('validates URLs', () => {
    expect(validateRpcUrl('http://127.0.0.1:8000/rpc')).toBe('http://127.0.0.1:8000/rpc');
    expect(validateRpcUrl('javascript:alert(1)')).toBeNull();
    expect(validateRpcUrl('file:///etc/passwd')).toBeNull();
    expect(() => createHttpRpc('ftp://x')).toThrow('INVALID_URL');
  });

  it('returns results and maps errors', async () => {
    const good = createHttpRpc('http://n/rpc', { fetchImpl: ok({ jsonrpc: '2.0', id: 1, result: { height: 5 } }) as typeof fetch });
    expect(await good.call('ste_chainInfo', {})).toEqual({ height: 5 });
    const err = createHttpRpc('http://n/rpc', { fetchImpl: ok({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'address: bad' } }) as typeof fetch });
    const e = await rpcError(err.call('ste_chainInfo', {}));
    expect(e.code).toBe(-32602);
    expect(e.message).toBe('address: bad');
  });

  it('refuses malformed, mismatched or oversized responses and network failures', async () => {
    const mk = (f: unknown, o = {}) => createHttpRpc('http://n/rpc', { fetchImpl: f as typeof fetch, ...o });
    expect((await rpcError(mk(ok('<html>'))!.call('ste_chainInfo', {}))).code).toBe(RPC_ERRORS.PARSE_ERROR);
    expect((await rpcError(mk(ok({ id: 1, result: 1 })).call('ste_chainInfo', {}))).code).toBe(RPC_ERRORS.INVALID_REQUEST);
    expect((await rpcError(mk(ok({ jsonrpc: '2.0', id: 99, result: 1 })).call('ste_chainInfo', {}))).message).toMatch(/id mismatch/);
    expect((await rpcError(mk(ok({ jsonrpc: '2.0', id: 1 })).call('ste_chainInfo', {}))).message).toMatch(/missing result/);
    expect((await rpcError(mk(ok({ jsonrpc: '2.0', id: 1, result: 'x'.repeat(200) }), { maxResponseBytes: 100 }).call('ste_chainInfo', {}))).message).toMatch(/too large/);
    const down = mk(async () => {
      throw new TypeError('fetch failed');
    });
    expect((await rpcError(down.call('ste_chainInfo', {}))).message).toMatch(/^NETWORK/);
  });

  it('sends bigint params as decimal strings', async () => {
    let sent = '';
    const c = createHttpRpc('http://n/rpc', {
      fetchImpl: (async (_u: string, init: { body: string }) => {
        sent = init.body;
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: null }));
      }) as unknown as typeof fetch,
    });
    await c.call('ste_getTx', { txId: 'ab'.repeat(32) });
    expect(JSON.parse(sent)).toMatchObject({ jsonrpc: '2.0', method: 'ste_getTx', params: { txId: 'ab'.repeat(32) } });
  });
});

describe('signed HTTP requests (wallet key auth for uploads / reports)', () => {
  const body = new TextEncoder().encode('{"postId":"x"}');
  it('verifies a fresh signature once (replay refused)', () => {
    const k = keygen();
    const now = 1_900_000_000_000;
    const h = signedHeaders(k, 'POST', '/v1/media', body, now);
    const seen = new Map<string, number>();
    expect(verifySignedRequest(h, 'POST', '/v1/media', body, now + 1000, seen).ok).toBe(true);
    expect(verifySignedRequest(h, 'POST', '/v1/media', body, now + 2000, seen).ok).toBe(false);
  });
  it('refuses stale timestamps, other paths/methods/bodies and foreign pubkeys', () => {
    const k = keygen();
    const now = 1_900_000_000_000;
    const h = signedHeaders(k, 'POST', '/v1/media', body, now);
    expect(verifySignedRequest(h, 'POST', '/v1/media', body, now + 6 * 60_000, new Map()).ok).toBe(false);
    expect(verifySignedRequest(h, 'POST', '/v1/other', body, now, new Map()).ok).toBe(false);
    expect(verifySignedRequest(h, 'PUT', '/v1/media', body, now, new Map()).ok).toBe(false);
    expect(verifySignedRequest(h, 'POST', '/v1/media', new TextEncoder().encode('{"postId":"y"}'), now, new Map()).ok).toBe(false);
    const other = signedHeaders(keygen(), 'POST', '/v1/media', body, now);
    expect(verifySignedRequest({ ...h, 'X-STE-PubKey': other['X-STE-PubKey']! }, 'POST', '/v1/media', body, now, new Map()).ok).toBe(false);
    expect(verifySignedRequest({ ...h, 'X-STE-Timestamp': 'soon' }, 'POST', '/v1/media', body, now, new Map()).ok).toBe(false);
  });
});

describe('reward views', () => {
  const params = defaultParams();
  it('builds the points table from chain params (SYSTEM.md values)', () => {
    const t = pointsTable(params);
    const get = (k: string) => t.find((r) => r.key === k)!.points;
    expect(get('rewards.r.vote')).toBe(1);
    expect(get('rewards.r.spot100')).toBe(20);
    expect(get('rewards.r.spot10')).toBe(200);
    expect(get('rewards.r.spot1')).toBe(1000);
    expect(get('rewards.r.dislike')).toBe(5);
    expect(get('rewards.r.like')).toBe(2);
    expect(get('rewards.r.top10')).toBe(500);
    expect(get('rewards.r.top1')).toBe(5000);
    expect(get('rewards.r.validator')).toBe(1);
  });

  it('summarizes the day: pot split 45/40/15, my points and estimate', () => {
    const me = 'ste1me';
    const r = {
      epoch: 3,
      cap: 1000n * STE,
      pot: 1000n * STE,
      split: {
        scrollers: { share: 450n * STE, weightedPoints: 4500 },
        creators: { share: 400n * STE, weightedPoints: 0 },
        validators: { share: 150n * STE, weightedPoints: 300 },
      },
      rewards: [
        { address: me, kind: 'vote', amount: 2n * STE, postId: null, unlockHeight: null, points: 2, weightPercent: 100 },
        { address: me, kind: 'spotter_top100', amount: 20n * STE, postId: null, unlockHeight: 99, points: 20, weightPercent: 100 },
        { address: 'ste1other', kind: 'vote', amount: STE, postId: null, unlockHeight: null, points: 1, weightPercent: 100 },
      ],
    } as unknown as EpochResult;
    const d = summarizeDay(r, params, me);
    expect(d.pot).toBe(1000n * STE);
    expect([d.scrollers.percent, d.creators.percent, d.validators.percent]).toEqual([45, 40, 15]);
    expect(d.scrollers.perPoint).toBe(10n * STE); // 450 STE / 45 full points
    expect(d.creators.perPoint).toBeNull();
    expect(d.my).toEqual({ points: 22, estimate: 22n * STE, entries: 2 });
    expect(summarizeDay(r, params, null).my.points).toBe(0);
  });

  it('lists still-locked vesting in unlock order with an ETA', () => {
    const v = vestingSchedule(
      [
        { amount: '3000000000', unlockHeight: 200 },
        { amount: '1000000000', unlockHeight: 50 },
        { amount: '2000000000', unlockHeight: 120 },
      ],
      100,
      2000,
    );
    expect(v.map((x) => x.unlockHeight)).toEqual([120, 200]);
    expect(v[0]).toEqual({ amount: 2n * STE, unlockHeight: 120, etaMs: 40_000 });
  });
});
