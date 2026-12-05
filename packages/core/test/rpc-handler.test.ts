// JSON-RPC handler + client over the simulator (demo-mode wiring): every method, param validation,
// error codes, batches, subscriptions with filters and the 'mix' feed exposure rule.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  FEED_FRESH_VOTES,
  RPC_ERRORS,
  RpcCallError,
  STE,
  addressFromPubKey,
  createRpcClient,
  createRpcHandler,
  createSimulator,
  devKey,
  hashDomain,
  inProcessTransport,
  mixOrder,
  toHex,
  toJson,
  utf8Encode,
  type ChainNotification,
  type Jsonify,
  type KeyPair,
  type Post,
  type RpcClient,
  type Simulator,
  type TxBody,
} from '@ste/core';

function postBody(tag: string, category: 'general' | 'humor' = 'general'): TxBody {
  const contentHash = hashDomain('STE/test/media', utf8Encode(tag));
  return { type: 'post', contentHash, mediaRef: `srv:${contentHash}`, mediaType: 'image', category, size: 1000 };
}

interface World {
  sim: Simulator;
  client: RpcClient;
  users: KeyPair[];
  postIds: string[];
}

function register(sim: Simulator, keys: KeyPair, i: number): void {
  const phoneHash = hashDomain('STE/test/phone', utf8Encode(`rpc-phone-${i}`));
  const res = sim.submitTx(sim.dev.buildAndSign({ type: 'register', attestation: sim.dev.attestRegistration(toHex(keys.pubKey), phoneHash) }, keys));
  expect(res.accepted).toBe(true);
}

let world: World;

beforeAll(() => {
  const sim = createSimulator({ seed: 'rpc-test', params: { epochLengthBlocks: 40 } });
  const users = [0, 1, 2, 3, 4].map((i) => devKey(`rpc-test/user/${i}`));
  users.forEach((k, i) => register(sim, k, i));
  sim.advanceBlocks(2);
  const postIds: string[] = [];
  // 6 posts by users 0..2, then votes so a few posts have many votes
  for (let i = 0; i < 6; i++) {
    const author = users[i % 3] as KeyPair;
    const stx = sim.dev.buildAndSign(postBody(`post-${i}`, i % 2 ? 'humor' : 'general'), author);
    const r = sim.submitTx(stx);
    expect(r.accepted).toBe(true);
    if (r.accepted) postIds.push(r.txId);
  }
  sim.advanceBlocks(2);
  // users 3,4 like post 0; user 3 dislikes post 1
  for (const [voter, post, dir] of [
    [3, 0, 1],
    [4, 0, 1],
    [3, 1, -1],
  ] as const) {
    expect(sim.submitTx(sim.dev.buildAndSign({ type: 'vote', postId: postIds[post] as string, dir }, users[voter] as KeyPair)).accepted).toBe(true);
  }
  sim.advanceBlocks(2);
  const client = createRpcClient(inProcessTransport(createRpcHandler(sim)));
  world = { sim, client, users, postIds };
});

describe('rpc handler: reads', () => {
  it('ste_chainInfo matches the simulator state', async () => {
    const info = await world.client.call('ste_chainInfo', {});
    const st = world.sim.getState();
    expect(info.chainId).toBe(st.chainId);
    expect(info.height).toBe(st.height);
    expect(info.lastBlockHash).toBe(st.lastBlockHash);
    expect(info.totalSupply).toBe(st.totalSupply.toString());
    expect(BigInt(info.circulating)).toBe(st.totalSupply - st.rewardsPool - st.burned);
    expect(info.validators.length).toBe(4);
    expect(info.nodeVersion).toBe('ste-simulator/0.1.0');
    expect(info.epochStartHeight).toBe(1);
    expect(info.epochEndHeight).toBe(40);
  });

  it('ste_getBlock by height and by hash, ste_getBlocks newest first', async () => {
    const b2 = await world.client.call('ste_getBlock', { height: 2 });
    expect(b2?.header.height).toBe(2);
    const blocks = await world.client.call('ste_getBlocks', { limit: 3 });
    expect(blocks.map((b) => b.height)).toEqual([world.sim.getHeight(), world.sim.getHeight() - 1, world.sim.getHeight() - 2]);
    const byHash = await world.client.call('ste_getBlock', { hash: blocks[0]!.hash });
    expect(byHash?.header.height).toBe(blocks[0]!.height);
    const before = await world.client.call('ste_getBlocks', { beforeHeight: 3 });
    expect(before.map((b) => b.height)).toEqual([2, 1]);
    expect(await world.client.call('ste_getBlock', { height: 10_000 })).toBeNull();
  });

  it('ste_getTx and ste_getAccountTxs', async () => {
    const tx = await world.client.call('ste_getTx', { txId: world.postIds[0]! });
    expect(tx?.stx.tx.type).toBe('post');
    expect(tx?.receipt.ok).toBe(true);
    const addr = addressFromPubKey(world.users[0]!.pubKey);
    const txs = await world.client.call('ste_getAccountTxs', { address: addr });
    expect(txs.length).toBe(3); // register + 2 posts
    expect(txs[0]!.height).toBeGreaterThanOrEqual(txs[txs.length - 1]!.height);
  });

  it('ste_getAccount: registered account, unknown address -> exists:false', async () => {
    const a = await world.client.call('ste_getAccount', { address: addressFromPubKey(world.users[3]!.pubKey) });
    expect(a.exists).toBe(true);
    expect(a.registered).toBe(true);
    expect(a.usage.votes).toBe(2);
    const unknown = await world.client.call('ste_getAccount', { address: addressFromPubKey(devKey('nobody').pubKey) });
    expect(unknown.exists).toBe(false);
    expect(unknown.balance).toBe('0');
    expect(unknown.total).toBe('0');
  });

  it('ste_getPost has the live score', async () => {
    const p = await world.client.call('ste_getPost', { postId: world.postIds[0]! });
    expect(p?.likes).toBe(2);
    expect(p?.scorePpm).toBeGreaterThan(0);
    expect(p?.finalRank).toBeNull();
    expect(await world.client.call('ste_getPost', { postId: '0'.repeat(64) })).toBeNull();
  });

  it('ste_getValidators, ste_getSupply, ste_getMempool, ste_listCases', async () => {
    const v = await world.client.call('ste_getValidators', {});
    expect(v.validators.length).toBe(4);
    expect(v.pending).toBeNull();
    const s = await world.client.call('ste_getSupply', {});
    expect(s.allocations).toEqual([]);
    expect(BigInt(s.totalSupply)).toBe(world.sim.getState().totalSupply);
    const m = await world.client.call('ste_getMempool', {});
    expect(m.size).toBe(0);
    expect(await world.client.call('ste_listCases', {})).toEqual([]);
  });
});

describe('rpc handler: feed', () => {
  it("sort 'new' pages with a keyset cursor and filters by category/author", async () => {
    const p1 = await world.client.call('ste_getFeed', { sort: 'new', limit: 4 });
    expect(p1.posts.length).toBe(4);
    expect(p1.nextCursor).not.toBeNull();
    const p2 = await world.client.call('ste_getFeed', { sort: 'new', limit: 4, cursor: p1.nextCursor! });
    expect(p2.posts.length).toBe(2);
    expect(p2.nextCursor).toBeNull();
    const ids = [...p1.posts, ...p2.posts].map((p) => p.id);
    expect(new Set(ids).size).toBe(6);
    const humor = await world.client.call('ste_getFeed', { category: 'humor' });
    expect(humor.posts.every((p) => p.category === 'humor')).toBe(true);
    expect(humor.posts.length).toBe(3);
    const author = addressFromPubKey(world.users[1]!.pubKey);
    const mine = await world.client.call('ste_getFeed', { author });
    expect(mine.posts.length).toBe(2);
  });

  it("sort 'top' puts the most-liked post first", async () => {
    const top = await world.client.call('ste_getFeed', { sort: 'top' });
    expect(top.posts[0]!.id).toBe(world.postIds[0]);
  });

  it("sort 'mix' is stable per seed, covers every post once, and pages through the cursor", async () => {
    const a = await world.client.call('ste_getFeed', { sort: 'mix', seed: 'abc', limit: 50 });
    const b = await world.client.call('ste_getFeed', { sort: 'mix', seed: 'abc', limit: 50 });
    expect(a.posts.map((p) => p.id)).toEqual(b.posts.map((p) => p.id));
    expect(new Set(a.posts.map((p) => p.id)).size).toBe(6);
    const page1 = await world.client.call('ste_getFeed', { sort: 'mix', seed: 'abc', limit: 4 });
    const page2 = await world.client.call('ste_getFeed', { sort: 'mix', limit: 4, cursor: page1.nextCursor! });
    expect([...page1.posts, ...page2.posts].map((p) => p.id)).toEqual(a.posts.map((p) => p.id));
    // without a seed the server picks one and returns it inside the cursor
    const r = await world.client.call('ste_getFeed', { sort: 'mix', limit: 2 });
    expect(r.nextCursor).toMatch(/^m:2:[A-Za-z0-9_-]+$/);
  });

  it('mixOrder gives at least half of the first slots to the least-voted posts', () => {
    const posts: Post[] = [];
    for (let i = 0; i < 40; i++) {
      const votes = i < 20 ? 50 + i : 0; // 20 popular old posts, 20 brand-new posts with no votes
      posts.push({
        id: hashDomain('STE/test/p', utf8Encode(String(i))),
        author: 'ste1x',
        contentHash: '0'.repeat(64),
        mediaRef: 'srv:' + '0'.repeat(64),
        mediaType: 'image',
        category: 'general',
        size: 1,
        height: i < 20 ? i + 1 : 100 + i,
        timeMs: 0,
        epoch: 0,
        likes: votes,
        dislikes: 0,
        reportCount: 0,
        status: 'visible',
        caseId: null,
      });
    }
    const ordered = mixOrder(posts, 'seed-1');
    expect(ordered.length).toBe(40);
    expect(new Set(ordered.map((p) => p.id)).size).toBe(40);
    const first20 = ordered.slice(0, 20);
    const fresh = first20.filter((p) => p.likes + p.dislikes < FEED_FRESH_VOTES).length;
    expect(fresh).toBeGreaterThanOrEqual(10);
    // a different seed shuffles the fresh posts differently
    const other = mixOrder(posts, 'seed-2');
    expect(other.map((p) => p.id)).not.toEqual(ordered.map((p) => p.id));
  });
});

describe('rpc handler: validation and errors', () => {
  const handler = () => createRpcHandler(world.sim);

  it('rejects malformed requests and unknown methods', async () => {
    const h = handler();
    expect(await h.handle({ jsonrpc: '1.0', id: 1, method: 'ste_chainInfo' })).toMatchObject({ error: { code: RPC_ERRORS.INVALID_REQUEST } });
    expect(await h.handle('nope')).toMatchObject({ error: { code: RPC_ERRORS.INVALID_REQUEST } });
    expect(await h.handle({ jsonrpc: '2.0', id: 1, method: 'ste_nope' })).toMatchObject({ error: { code: RPC_ERRORS.METHOD_NOT_FOUND } });
    expect(await h.handle({ jsonrpc: '2.0', id: { x: 1 }, method: 'ste_chainInfo' })).toMatchObject({ error: { code: RPC_ERRORS.INVALID_REQUEST } });
  });

  it('rejects positional params, unknown params and out-of-range values with the field name', async () => {
    const h = handler();
    expect(await h.handle({ jsonrpc: '2.0', id: 1, method: 'ste_getBlock', params: [1] })).toMatchObject({ error: { code: RPC_ERRORS.INVALID_PARAMS } });
    expect(await h.handle({ jsonrpc: '2.0', id: 2, method: 'ste_getBlocks', params: { limit: 101 } })).toMatchObject({
      error: { code: RPC_ERRORS.INVALID_PARAMS, data: { field: 'limit' } },
    });
    expect(await h.handle({ jsonrpc: '2.0', id: 3, method: 'ste_getAccount', params: { address: 'ste1bad' } })).toMatchObject({
      error: { code: RPC_ERRORS.INVALID_PARAMS, data: { field: 'address' } },
    });
    expect(await h.handle({ jsonrpc: '2.0', id: 4, method: 'ste_getAccount', params: { address: addressFromPubKey(devKey('x').pubKey), extra: 1 } })).toMatchObject({
      error: { code: RPC_ERRORS.INVALID_PARAMS, data: { field: 'extra' } },
    });
    expect(await h.handle({ jsonrpc: '2.0', id: 5, method: 'ste_getBlock', params: { height: 1, hash: '0'.repeat(64) } })).toMatchObject({
      error: { code: RPC_ERRORS.INVALID_PARAMS },
    });
    expect(await h.handle({ jsonrpc: '2.0', id: 6, method: 'ste_getFeed', params: { sort: 'top', cursor: 'n:1:' + 'a'.repeat(64) } })).toMatchObject({
      error: { code: RPC_ERRORS.INVALID_PARAMS, data: { field: 'cursor' } },
    });
    expect(await h.handle({ jsonrpc: '2.0', id: 7, method: 'ste_getTx', params: { txId: 'AB'.repeat(32) } })).toMatchObject({
      error: { code: RPC_ERRORS.INVALID_PARAMS, data: { field: 'txId' } },
    });
  });

  it('ste_subscribe over plain HTTP is METHOD_NOT_FOUND', async () => {
    expect(await handler().handle({ jsonrpc: '2.0', id: 1, method: 'ste_subscribe', params: { topic: 'blocks' } })).toMatchObject({
      error: { code: RPC_ERRORS.METHOD_NOT_FOUND },
    });
  });

  it('batches: results in order, notifications omitted, size capped', async () => {
    const h = createRpcHandler(world.sim, { maxBatch: 3 });
    const res = (await h.handle([
      { jsonrpc: '2.0', id: 'a', method: 'ste_getSupply' },
      { jsonrpc: '2.0', method: 'ste_getSupply' },
      { jsonrpc: '2.0', id: 'b', method: 'ste_nope' },
    ])) as { id: string }[];
    expect(res.map((r) => r.id)).toEqual(['a', 'b']);
    expect(await h.handle([])).toMatchObject({ error: { code: RPC_ERRORS.INVALID_REQUEST } });
    const tooMany = Array.from({ length: 4 }, (_, i) => ({ jsonrpc: '2.0', id: i, method: 'ste_getSupply' }));
    expect(await h.handle(tooMany)).toMatchObject({ error: { code: RPC_ERRORS.INVALID_REQUEST } });
    expect(await h.handle({ jsonrpc: '2.0', method: 'ste_getSupply' })).toBeNull();
  });

  it('ste_submitTx: invalid wire tx -> INVALID_PARAMS; state rejection -> accepted:false result', async () => {
    const h = handler();
    expect(await h.handle({ jsonrpc: '2.0', id: 1, method: 'ste_submitTx', params: { tx: { tx: {} } } })).toMatchObject({
      error: { code: RPC_ERRORS.INVALID_PARAMS },
    });
    const keys = devKey('rpc-test/unregistered');
    const stx = world.sim.dev.buildAndSign(postBody('unregistered'), keys);
    const r = (await h.handle({ jsonrpc: '2.0', id: 2, method: 'ste_submitTx', params: { tx: toJson(stx) } })) as { result: { accepted: boolean; code: string } };
    expect(r.result).toMatchObject({ accepted: false, code: 'NOT_REGISTERED' });
    // tampered signature
    const bad = { ...toJson(stx), sig: '00'.repeat(64) };
    const r2 = (await h.handle({ jsonrpc: '2.0', id: 3, method: 'ste_submitTx', params: { tx: bad } })) as { result: { accepted: boolean; code: string } };
    expect(r2.result).toMatchObject({ accepted: false, code: 'BAD_SIGNATURE' });
  });

  it('writes are refused while the source reports syncing', async () => {
    const src = Object.create(world.sim) as Simulator;
    src.nodeInfo = () => ({ nodeVersion: 'x', syncing: true });
    const h = createRpcHandler(src);
    const keys = devKey('rpc-test/syncing');
    const stx = world.sim.dev.buildAndSign(postBody('syncing'), keys);
    expect(await h.handle({ jsonrpc: '2.0', id: 1, method: 'ste_submitTx', params: { tx: toJson(stx) } })).toMatchObject({
      error: { code: RPC_ERRORS.SYNCING },
    });
  });

  it('internal errors do not leak details', async () => {
    const src = Object.create(world.sim) as Simulator;
    src.getTx = () => {
      throw new Error('secret internals at /home/x');
    };
    const res = (await createRpcHandler(src).handle({ jsonrpc: '2.0', id: 1, method: 'ste_getTx', params: { txId: '0'.repeat(64) } })) as {
      error: { code: number; message: string };
    };
    expect(res.error.code).toBe(RPC_ERRORS.INTERNAL);
    expect(res.error.message).toBe('internal error');
  });
});

describe('rpc client + in-process transport: subscriptions and a full user flow', () => {
  it('submits txs over RPC and receives filtered notifications', async () => {
    const sim = createSimulator({ seed: 'rpc-sub', params: { epochLengthBlocks: 10 } });
    const client = createRpcClient(inProcessTransport(createRpcHandler(sim, { maxSubscriptions: 3 })));
    const alice = devKey('rpc-sub/alice');
    const bob = devKey('rpc-sub/bob');
    const aliceAddr = addressFromPubKey(alice.pubKey);

    const blocks: number[] = [];
    const aliceTxs: string[] = [];
    const allTxs: string[] = [];
    const epochs: number[] = [];
    const posts: Jsonify<ChainNotification>[] = [];
    await client.subscribe('blocks', (n) => n.topic === 'blocks' && blocks.push(n.block.height));
    const offTxs = await client.subscribe('txs', (n) => n.topic === 'txs' && aliceTxs.push(n.tx.txId), { address: aliceAddr });
    await client.subscribe('epochs', (n) => n.topic === 'epochs' && epochs.push(n.result.epoch));
    // 4th subscription exceeds the cap
    await expect(client.subscribe('posts', (n) => posts.push(n))).rejects.toMatchObject({ code: RPC_ERRORS.SUBSCRIPTION_LIMIT });
    await offTxs();
    await client.subscribe('txs', (n) => n.topic === 'txs' && allTxs.push(n.tx.txId));

    for (const [i, k] of [alice, bob].entries()) {
      const stx = sim.dev.buildAndSign({ type: 'register', attestation: sim.dev.attestRegistration(toHex(k.pubKey), hashDomain('STE/test/phone', utf8Encode(`sub-${i}`))) }, k);
      // the client accepts the TS form (bigint amounts) as typed, and the wire form; both are sent as wire JSON
      const r = await client.call('ste_submitTx', i === 0 ? { tx: stx } : { tx: toJson(stx) as never });
      expect(r.accepted).toBe(true);
    }
    const mem = await client.call('ste_getMempool', {});
    expect(mem.size).toBe(2);
    sim.advanceBlocks(2);
    sim.advanceToEpochEnd();
    await new Promise((r) => setTimeout(r, 0));
    expect(blocks.length).toBe(sim.getHeight());
    expect(allTxs.length).toBe(2);
    expect(aliceTxs.length).toBe(0); // unsubscribed before the txs
    expect(epochs).toEqual([0]);
    const acct = await client.call('ste_getAccount', { address: aliceAddr });
    expect(acct.registered).toBe(true);
    // epoch result is visible and validators were paid
    const er = await client.call('ste_getEpochResult', { epoch: 0 });
    expect(er?.epoch).toBe(0);
    const v0 = addressFromPubKey(sim.dev.validatorKeys[0]!.pubKey);
    const rewards = await client.call('ste_getRewards', { address: v0 });
    expect(rewards.some((r) => r.entry.kind === 'validator')).toBe(true);
    expect(BigInt(rewards[0]!.entry.amount)).toBeGreaterThan(0n);
    expect(BigInt(rewards[0]!.entry.amount)).toBeLessThan(1_000_000n * STE);
    client.close();
  });

  it('client throws RpcCallError with the server code', async () => {
    const client = createRpcClient(inProcessTransport(createRpcHandler(world.sim)));
    const err = await client.call('ste_getBlocks', { limit: 0 }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RpcCallError);
    expect((err as RpcCallError).code).toBe(RPC_ERRORS.INVALID_PARAMS);
    client.close();
  });
});
