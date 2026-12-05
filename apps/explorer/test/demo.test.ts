// The demo chain the explorer runs in the browser: real simulator + demo population.
// Checks that the activity exercises every feature the explorer shows and that the dispatcher
// answers with the API.md wire shapes.
import { beforeAll, describe, expect, it } from 'vitest';
import { TOTAL_SUPPLY, addressFromPubKey, blockHash, devKey, mintedThrough, supplyInvariant, stateRoot, type Simulator } from '@ste/core';
import { createDemoEngine, createDemoLoop, DEMO_PARAMS, OUTAGE_EVERY, OUTAGE_LENGTH, SPEC_BLOCK_SUBSIDY, type DemoEngine, type DemoToHost, type HostToDemo } from '../src/demo/engine.js';
import { prng } from '../src/demo/driver.js';
import { DispatchError } from '../src/api/dispatch.js';

const GENESIS = 1_800_000_000_000;
const BLOCKS = 95; // 3 epochs of 30 + a bit

let engine: DemoEngine;
let sim: Simulator;
const invariantFailures: string[] = [];

beforeAll(() => {
  engine = createDemoEngine({ seed: 'demo-test', genesisTimeMs: GENESIS, warmupBlocks: BLOCKS });
  sim = engine.sim;
  sim.subscribe((ev) => {
    if (ev.type !== 'block') return;
    const st = sim.getState();
    if (!supplyInvariant(st).ok) invariantFailures.push(`invariant @${st.height}`);
    if (st.totalSupply !== mintedThrough(st.height, st.params)) invariantFailures.push(`mint schedule @${st.height}`);
  });
  engine.fastForward(BLOCKS);
}, 120_000);

const call = (m: string, p: unknown = {}) => engine.call(m, p) as any;

describe('demo chain', () => {
  it('runs the real chain with spec emission and keeps the supply invariant', () => {
    const st = sim.getState();
    expect(st.height).toBe(BLOCKS);
    expect(invariantFailures).toEqual([]);
    expect(st.params.mining.blockSubsidy).toBe(SPEC_BLOCK_SUBSIDY);
    expect(st.params.blockTimeMs).toBe(2000);
    expect(st.params.epochLengthBlocks).toBe(DEMO_PARAMS.epochLengthBlocks);
    expect(st.totalSupply).toBe(SPEC_BLOCK_SUBSIDY * BigInt(BLOCKS));
    expect(st.totalSupply).toBeLessThan(TOTAL_SUPPLY);
    // every validator agrees
    // every validator committed the same blocks (the newest one may still be in flight on some)
    const tipNode = sim.nodes().find((n) => n.height === st.height)!;
    expect(tipNode.stateRoot).toBe(stateRoot(st));
    for (let h = st.height - 5; h < st.height; h++) {
      const hashes = new Set([0, 1, 2, 3].map((i) => sim.nodeBlockHash(i, h)));
      expect(hashes.size).toBe(1);
      expect([...hashes][0]).toBeDefined();
    }
  });

  it('the population uses every feature the explorer shows', () => {
    const st = sim.getState();
    const s = engine.driver.stats;
    for (const type of ['register', 'post', 'vote', 'report', 'transfer']) expect(s.byType[type] ?? 0, type).toBeGreaterThan(0);
    expect([...st.accounts.values()].filter((a) => a.registered).length).toBeGreaterThanOrEqual(8);
    expect(st.posts.size).toBeGreaterThan(20);
    expect(st.cases.size).toBeGreaterThan(0);
    expect(st.burned).toBeGreaterThan(0n); // transfer fees burned
    expect(st.epochResults.length).toBe(3);
    for (const r of st.epochResults) {
      expect(r.split!.scrollers.paid).toBeGreaterThan(0n);
      expect(r.split!.creators.paid).toBeGreaterThan(0n);
      expect(r.split!.validators.paid).toBeGreaterThan(0n);
      expect(r.top.length).toBeGreaterThan(0);
    }
    // most submissions are valid (the driver tracks pending votes/reports)
    expect(s.rejected / s.submitted).toBeLessThan(0.2);
    // vesting is visible for young accounts
    expect([...st.accounts.values()].some((a) => a.vesting.some((v) => v.unlockHeight > st.height))).toBe(true);
  });

  it('is deterministic for a seed', () => {
    const other = createDemoEngine({ seed: 'demo-test', genesisTimeMs: GENESIS, warmupBlocks: 0 });
    other.fastForward(20);
    for (let h = 1; h <= 20; h++) expect(blockHash(other.sim.getBlock(h)!.header)).toBe(blockHash(sim.getBlock(h)!.header));
    const r1 = prng('x');
    const r2 = prng('x');
    expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()]);
  }, 60_000);

  it('simulates a validator outage after warm-up; the chain keeps finalizing with 3 of 4', () => {
    const e = createDemoEngine({ seed: 'outage', genesisTimeMs: GENESIS, warmupBlocks: 0 });
    e.fastForward(OUTAGE_EVERY - OUTAGE_LENGTH + 1);
    e.pump(e.sim.now() + 10);
    expect(e.sim.nodes()[3]!.online).toBe(false);
    const h0 = e.height();
    for (let i = 0; i < 20; i++) e.pump(e.sim.now() + 1000);
    expect(e.height()).toBeGreaterThan(h0 + 3);
    const last = e.sim.getBlock(e.height())!;
    expect(last.lastCommit!.sigs.length).toBe(3);
  }, 60_000);
});

describe('dispatcher (API.md shapes over the simulator)', () => {
  it('ste_chainInfo', () => {
    const i = call('ste_chainInfo');
    const st = sim.getState();
    expect(i.chainId).toBe('ste-demo-1');
    expect(i.height).toBe(st.height);
    expect(i.totalSupply).toBe(st.totalSupply.toString());
    expect(BigInt(i.circulating)).toBe(st.totalSupply - st.rewardsPool - st.burned);
    expect(i.epochEndHeight - i.epochStartHeight + 1).toBe(30);
    expect(i.validators).toHaveLength(4);
    expect(typeof i.params.mining.blockSubsidy).toBe('string');
  });

  it('blocks, txs, accounts', () => {
    const list = call('ste_getBlocks', { limit: 5 });
    expect(list.map((b: any) => b.height)).toEqual([BLOCKS, BLOCKS - 1, BLOCKS - 2, BLOCKS - 3, BLOCKS - 4]);
    const before = call('ste_getBlocks', { beforeHeight: 3, limit: 10 });
    expect(before.map((b: any) => b.height)).toEqual([2, 1]);
    const b = call('ste_getBlock', { height: list[0].height });
    expect(call('ste_getBlock', { hash: list[0].hash }).header.height).toBe(BLOCKS);
    expect(b.lastCommit.sigs.length).toBeGreaterThanOrEqual(3);
    expect(call('ste_getBlock', { height: 10_000 })).toBeNull();
    // a tx and its sender
    const withTx = [...Array(BLOCKS).keys()].map((i) => sim.getBlock(i + 1)!).find((x) => x.txs.some((t) => t.tx.type === 'transfer'))!;
    expect(withTx).toBeTruthy();
    const stx = withTx.txs.find((t) => t.tx.type === 'transfer')!;
    const txs = call('ste_getAccountTxs', { address: stx.tx.from, limit: 100 });
    expect(txs.length).toBeGreaterThan(0);
    const lk = call('ste_getTx', { txId: txs[0].txId });
    expect(lk.receipt.ok).toBe(true);
    const acc = call('ste_getAccount', { address: stx.tx.from });
    expect(acc.exists).toBe(true);
    expect(BigInt(acc.total)).toBe(BigInt(acc.balance) + BigInt(acc.locked) + BigInt(acc.staked));
    const fresh = call('ste_getAccount', { address: addressFromPubKey(devKey('nobody').pubKey) });
    expect(fresh.exists).toBe(false);
    expect(fresh.balance).toBe('0');
  });

  it('feed, posts, epochs, rewards, cases, validators, supply, mempool', () => {
    const st = sim.getState();
    const prev = st.epoch - 1;
    const top = call('ste_getFeed', { epoch: prev, sort: 'top', limit: 50 });
    expect(top.posts.length).toBeGreaterThan(0);
    for (let i = 1; i < top.posts.length; i++) expect(top.posts[i - 1].scorePpm).toBeGreaterThanOrEqual(top.posts[i].scorePpm);
    expect(top.posts.every((p: any) => p.status === 'visible' && p.epoch === prev)).toBe(true);
    const ranked = top.posts.filter((p: any) => p.finalRank !== null);
    expect(ranked.length).toBeGreaterThan(0);
    const page1 = call('ste_getFeed', { epoch: prev, sort: 'new', limit: 2 });
    expect(page1.posts).toHaveLength(2);
    expect(page1.nextCursor).toBe('o2');
    const page2 = call('ste_getFeed', { epoch: prev, sort: 'new', limit: 2, cursor: page1.nextCursor });
    expect(page2.posts[0].id).not.toBe(page1.posts[0].id);
    const author = top.posts[0].author;
    expect(call('ste_getFeed', { epoch: prev, author }).posts.every((p: any) => p.author === author)).toBe(true);
    expect(call('ste_getPost', { postId: top.posts[0].id }).id).toBe(top.posts[0].id);
    const r = call('ste_getEpochResult', { epoch: prev });
    expect(r.epoch).toBe(prev);
    expect(BigInt(r.pot)).toBe(BigInt(r.paidTotal) + BigInt(r.rollover));
    expect(call('ste_getEpochResult', { epoch: 999 })).toBeNull();
    const rewarded = r.rewards[0].address;
    const hist = call('ste_getRewards', { address: rewarded });
    expect(hist.length).toBeGreaterThan(0);
    expect(hist.every((x: any) => x.entry.address === rewarded)).toBe(true);
    const cases = call('ste_listCases', {});
    expect(cases.length).toBe(st.cases.size > 20 ? 20 : st.cases.size);
    expect(call('ste_getCase', { caseId: cases[0].id }).id).toBe(cases[0].id);
    expect(call('ste_listCases', { status: 'open' }).every((c: any) => c.status === 'open')).toBe(true);
    expect(call('ste_getValidators').validators).toHaveLength(4);
    const sup = call('ste_getSupply');
    expect(sup.allocations).toEqual([]);
    expect(BigInt(sup.circulating) + BigInt(sup.rewardsPool) + BigInt(sup.burned)).toBe(BigInt(sup.totalSupply));
    const mp = call('ste_getMempool', { limit: 5 });
    expect(typeof mp.size).toBe('number');
    expect(mp.txIds.length).toBeLessThanOrEqual(5);
  });

  it('validates params strictly', () => {
    const bad: [string, unknown][] = [
      ['ste_getBlock', {}],
      ['ste_getBlock', { height: 1, hash: 'ab'.repeat(32) }],
      ['ste_getBlock', { height: -1 }],
      ['ste_getBlock', { height: 1.5 }],
      ['ste_getBlocks', { limit: 1000 }],
      ['ste_getTx', { txId: 'XYZ' }],
      ['ste_getAccount', { address: 'ste1bad' }],
      ['ste_getAccount', {}],
      ['ste_getFeed', { sort: 'hot' }],
      ['ste_getFeed', { cursor: 'o-1' }],
      ['ste_getFeed', { category: 'crypto' }],
      ['ste_listCases', { status: 'pending' }],
      ['ste_chainInfo', { extra: 1 }],
      ['ste_chainInfo', [1]],
    ];
    for (const [m, p] of bad) {
      expect(() => call(m, p), `${m} ${JSON.stringify(p)}`).toThrow(DispatchError);
    }
    try {
      call('ste_submitTx', {});
      expect.unreachable();
    } catch (e) {
      expect((e as DispatchError).code).toBe(-32601); // the explorer is read-only
    }
    expect(() => call('__proto__', {})).toThrow(DispatchError);
  });
});

describe('demo message loop (worker protocol)', () => {
  it('warms up, goes live and answers calls (including errors)', async () => {
    const out: DemoToHost[] = [];
    const tasks: (() => void)[] = [];
    let now = GENESIS;
    const handle = createDemoLoop({ post: (m) => out.push(m), now: () => now, schedule: (fn) => void tasks.push(fn) });
    const send = (m: HostToDemo) => handle(m);
    send({ kind: 'call', id: 1, method: 'ste_chainInfo', params: {} }); // queued before init
    send({ kind: 'init', seed: 'loop', genesisTimeMs: GENESIS, warmupBlocks: 6 });
    expect(out.find((m) => m.kind === 'result' && m.id === 1)).toBeTruthy();
    for (let i = 0; i < 20 && tasks.length; i++) {
      now += 1000;
      tasks.shift()!();
    }
    expect(out.some((m) => m.kind === 'warming')).toBe(true);
    expect(out.some((m) => m.kind === 'live')).toBe(true);
    const heads = out.filter((m): m is Extract<DemoToHost, { kind: 'head' }> => m.kind === 'head');
    expect(heads.at(-1)!.height).toBeGreaterThanOrEqual(6);
    send({ kind: 'call', id: 2, method: 'ste_nope', params: {} });
    const err = out.find((m) => m.kind === 'error' && m.id === 2) as Extract<DemoToHost, { kind: 'error' }>;
    expect(err.code).toBe(-32601);
    send({ kind: 'call', id: 3, method: 'ste_getBlock', params: { height: 'x' } });
    expect((out.find((m) => m.kind === 'error' && m.id === 3) as any).code).toBe(-32602);
  }, 60_000);
});
