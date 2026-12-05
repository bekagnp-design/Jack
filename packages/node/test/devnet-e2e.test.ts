// Multi-process devnet end-to-end: 4 validator processes + 1 RPC node process on localhost,
// real WebSocket p2p, real disk storage. Users register / post / vote / transfer over JSON-RPC;
// one validator is SIGKILLed, the chain keeps going with 3 of 4, the validator is restarted and
// catches up from its own disk + block sync; every node agrees on every block hash.
import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addressFromPubKey,
  attestationSigningBytes,
  createRpcClient,
  hashDomain,
  httpTransport,
  keygen,
  makeTx,
  sign,
  signTx,
  STE,
  toHex,
  toJson,
  utf8Encode,
  wsTransport,
  type KeyPair,
  type RpcClient,
  type Tx,
  type TxBody,
} from '@ste/core';
import { generateDevnet, type DevnetLayout, type DevnetNode } from '../src/devnet.js';
import { readKeyFile } from '../src/keys.js';
import { sleep, tempDir } from './helpers.js';

const CLI = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const PKG = fileURLToPath(new URL('..', import.meta.url));
const EPOCH = 20;

async function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

/** a base port with `count` consecutive free ports */
async function freeRange(count: number): Promise<number> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const base = 20_000 + Math.floor(Math.random() * 30_000);
    let ok = true;
    for (let i = 0; i < count && ok; i++) ok = await portFree(base + i);
    if (ok) return base;
  }
  throw new Error('no free port range');
}

interface Running {
  node: DevnetNode;
  proc: ChildProcess;
  log: string[];
}

function startProc(node: DevnetNode): Running {
  const proc = spawn(process.execPath, ['--conditions=@ste/source', '--import', 'tsx', CLI, 'start', '--home', node.home], {
    cwd: PKG,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log: string[] = [];
  const keep = (c: Buffer) => {
    log.push(c.toString());
    if (log.length > 400) log.splice(0, 200);
  };
  proc.stdout?.on('data', keep);
  proc.stderr?.on('data', keep);
  return { node, proc, log };
}

async function until<T>(what: string, fn: () => Promise<T | undefined | false>, timeoutMs: number, logs?: () => string): Promise<T> {
  const end = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v !== undefined && v !== false) return v;
    } catch (e) {
      last = e;
    }
    await sleep(200);
  }
  throw new Error(`timeout waiting for ${what} (${String(last)})\n${logs ? logs() : ''}`);
}

describe('devnet e2e (multi-process)', () => {
  const tmp = tempDir('devnet');
  let layout: DevnetLayout;
  const running = new Map<string, Running>();
  let rpc: RpcClient;
  let registrar: KeyPair;
  const clients = new Map<string, RpcClient>();

  const height = async (c: RpcClient) => (await c.call('ste_chainInfo', {})).height;
  const logsOf = (name: string) => (running.get(name)?.log.join('') ?? '').slice(-4000);
  const allLogs = () => [...running.keys()].map((n) => `--- ${n}\n${logsOf(n)}`).join('\n');

  beforeAll(async () => {
    const p2pBase = await freeRange(5);
    const rpcBase = await freeRange(5);
    layout = generateDevnet({
      dir: join(tmp.dir, 'devnet'),
      chainId: 'ste-e2e-1',
      baseP2pPort: p2pBase + 1,
      rpcNodeP2pPort: p2pBase,
      baseRpcPort: rpcBase + 1,
      rpcNodePort: rpcBase,
      blockTimeMs: 300,
      epochLengthBlocks: EPOCH,
      timeouts: { proposeMs: 1500, prevoteMs: 600, precommitMs: 600, deltaMs: 300, rebroadcastMs: 1000 },
      snapshotInterval: 10,
      logLevel: 'info',
    });
    for (const n of layout.nodes) {
      running.set(n.name, startProc(n));
      clients.set(n.name, createRpcClient(httpTransport(n.rpcUrl, { timeoutMs: 5000 })));
    }
    rpc = clients.get('rpc') as RpcClient;
    registrar = readKeyFile(layout.keys.registrar).keys;
    await until('height 3 on the RPC node', async () => (await height(rpc)) >= 3, 60_000, allLogs);
    // every process must be up and serving RPC before the tests start: on a loaded CI runner a
    // validator can come up seconds after the other three (which already make a quorum)
    for (const n of layout.nodes) {
      await until(`${n.name} serving RPC`, async () => (await height(clients.get(n.name)!)) >= 1, 60_000, () => logsOf(n.name));
    }
  }, 150_000);

  afterAll(async () => {
    for (const r of running.values()) r.proc.kill('SIGTERM');
    await sleep(500);
    for (const r of running.values()) if (r.proc.exitCode === null) r.proc.kill('SIGKILL');
    for (const c of clients.values()) c.close();
    tmp.cleanup();
  });

  async function send(keys: KeyPair, body: TxBody): Promise<string> {
    const from = addressFromPubKey(keys.pubKey);
    const [info, acct, mem] = await Promise.all([rpc.call('ste_chainInfo', {}), rpc.call('ste_getAccount', { address: from }), rpc.call('ste_getMempool', {})]);
    void mem;
    const fee = body.type === 'transfer' ? BigInt(info.params.transferFee) : 0n;
    const tx = makeTx(body, { chainId: layout.chainId, from, nonce: acct.nonce, fee, expiry: info.height + 200 }) as Tx;
    const res = await rpc.call('ste_submitTx', { tx: toJson(signTx(tx, keys.privKey)) as never });
    if (!res.accepted) throw new Error(`rejected ${res.code}: ${res.message}`);
    return res.txId;
  }

  async function included(txId: string): Promise<number> {
    return until(`tx ${txId.slice(0, 8)} included`, async () => (await rpc.call('ste_getTx', { txId }))?.height, 30_000, allLogs);
  }

  const users: KeyPair[] = [keygen(), keygen(), keygen()];
  const postIds: string[] = [];

  it('serves chain info from the RPC node and every validator agrees', async () => {
    const info = await rpc.call('ste_chainInfo', {});
    expect(info.chainId).toBe('ste-e2e-1');
    expect(info.nodeVersion).toBe('ste-node/0.1.0');
    expect(info.validators.length).toBe(4);
    const h = Math.max(1, info.height - 1);
    const hashes = await Promise.all(layout.nodes.map(async (n) => (await clients.get(n.name)!.call('ste_getBlock', { height: h }))?.header.stateRoot));
    expect(new Set(hashes).size).toBe(1);
  });

  it('registers users, posts and votes over RPC; WS subscription sees the txs', async () => {
    const ws = createRpcClient(wsTransport(layout.wsUrl));
    const seen: string[] = [];
    const off = await ws.subscribe('txs', (n) => {
      if (n.topic === 'txs') seen.push(n.tx.txId);
    });
    const reg: string[] = [];
    for (const [i, k] of users.entries()) {
      const info = await rpc.call('ste_chainInfo', {});
      const payload = { chainId: layout.chainId, pubKey: toHex(k.pubKey), phoneHash: hashDomain('STE/test/phone', utf8Encode(`e2e-${i}`)), height: info.height, registrar: toHex(registrar.pubKey) };
      const attestation = { ...payload, sig: toHex(sign(attestationSigningBytes(payload), registrar.privKey)) };
      reg.push(await send(k, { type: 'register', attestation }));
    }
    for (const id of reg) await included(id);
    for (let i = 0; i < 2; i++) {
      const contentHash = hashDomain('STE/test/media', utf8Encode(`e2e-post-${i}`));
      postIds.push(await send(users[i]!, { type: 'post', contentHash, mediaRef: `srv:${contentHash}`, mediaType: 'image', category: 'general', size: 100 }));
    }
    for (const id of postIds) await included(id);
    const v1 = await send(users[2]!, { type: 'vote', postId: postIds[0]!, dir: 1 });
    const v2 = await send(users[1]!, { type: 'vote', postId: postIds[0]!, dir: 1 });
    await included(v1);
    await included(v2);
    const post = await rpc.call('ste_getPost', { postId: postIds[0]! });
    expect(post?.likes).toBe(2);
    const feed = await rpc.call('ste_getFeed', { sort: 'mix', seed: 'e2e', limit: 10 });
    expect(feed.posts.map((p) => p.id).sort()).toEqual([...postIds].sort());
    await until('ws notifications', async () => seen.length >= 7, 10_000);
    for (const id of [...reg, ...postIds, v1, v2]) expect(seen).toContain(id);
    await off();
    ws.close();
  }, 120_000);

  it('pays the epoch: validators earn mined STE (no premine)', async () => {
    await until('epoch 0 result', async () => (await rpc.call('ste_getEpochResult', { epoch: 0 })) ?? undefined, 60_000, allLogs);
    // validators are paid by the precommit signatures they contributed; one that started late may
    // have signed nothing in epoch 0, so check the validators together, not one fixed validator
    const validators = layout.nodes.filter((n) => n.name.startsWith('validator-'));
    const balances = await Promise.all(validators.map(async (n) => BigInt((await rpc.call('ste_getAccount', { address: n.address })).balance)));
    expect(balances.reduce((a, b) => a + b, 0n)).toBeGreaterThan(0n);
    const supply = await rpc.call('ste_getSupply', {});
    expect(supply.allocations).toEqual([]);
  }, 90_000);

  it('keeps finalizing with one validator killed (SIGKILL), then the validator restarts and catches up', async () => {
    const victim = running.get('validator-3')!;
    victim.proc.kill('SIGKILL');
    await new Promise((r) => victim.proc.once('exit', r));
    const h0 = await height(rpc);
    // 3 of 4 validators are a quorum: blocks keep coming, transactions still get in
    // pay from the richest surviving validator (any one of them may have earned little in epoch 0)
    const payers = await Promise.all(
      layout.keys.validators.map(async (file) => {
        const keys = readKeyFile(file).keys;
        const address = addressFromPubKey(keys.pubKey);
        const acct = await rpc.call('ste_getAccount', { address });
        return { keys, address, available: BigInt(acct.balance) };
      }),
    );
    const payer = payers.filter((p) => p.address !== victim.node.address).sort((a, b) => (b.available > a.available ? 1 : b.available < a.available ? -1 : 0))[0]!;
    expect(payer.available).toBeGreaterThan(1n * STE + 10n ** 8n);
    const to = addressFromPubKey(users[0]!.pubKey);
    const tId = await send(payer.keys, { type: 'transfer', to, amount: 1n * STE, memo: 'e2e' });
    await included(tId);
    await until('chain progress without validator-3', async () => (await height(rpc)) >= h0 + 8, 60_000, allLogs);
    const bal = await rpc.call('ste_getAccount', { address: to });
    expect(BigInt(bal.balance)).toBe(1n * STE);

    // restart from its own data directory
    running.set('validator-3', startProc(victim.node));
    const c3 = clients.get('validator-3')!;
    const target = await height(rpc);
    await until('validator-3 caught up', async () => (await height(c3)) >= target, 60_000, () => logsOf('validator-3'));
    const restartLog = logsOf('validator-3');
    expect(restartLog).toMatch(/chain recovered/);
    // same block at the catch-up height on all five nodes
    const hashes = await Promise.all(layout.nodes.map(async (n) => (await clients.get(n.name)!.call('ste_getBlocks', { beforeHeight: target + 1, limit: 1 }))[0]?.hash));
    expect(new Set(hashes).size).toBe(1);
    // and it keeps up afterwards (participates again)
    const h1 = await height(rpc);
    await until('validator-3 follows new blocks', async () => (await height(c3)) >= h1 + 3, 30_000, () => logsOf('validator-3'));
  }, 180_000);

  it('rejects bad requests at the HTTP layer (CORS, body limit, method)', async () => {
    const url = layout.rpcUrl;
    const pre = await fetch(url, { method: 'OPTIONS', headers: { origin: 'http://localhost:8081' } });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-origin')).toBe('*');
    const big = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ x: 'a'.repeat(70_000) }) });
    expect(big.status).toBe(413);
    const get = await fetch(url);
    expect(get.status).toBe(405);
    const health = (await (await fetch(url.replace(/\/rpc$/, '/health'))).json()) as { ok: boolean; height: number };
    expect(health.ok).toBe(true);
    expect(readFileSync(join(layout.dir, 'DEV-ONLY.txt'), 'utf8')).toMatch(/DEV ONLY/);
  });
});
