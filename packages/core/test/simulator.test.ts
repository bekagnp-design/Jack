// Multi-validator simulations on virtual time: liveness, safety, recovery, determinism, soak.
// They run on the dev ledger (always available) so they test consensus, not A1's rules; a
// smaller block at the end runs on the real state machine once it is implemented.
import { describe, expect, it } from 'vitest';
import {
  NotImplementedError,
  STE,
  addressFromPubKey,
  blockHash,
  createSimulator,
  devKey,
  hashDomain,
  toHex,
  utf8Encode,
  verifyCommit,
  verifyEvidence,
  type Simulator,
  type SimulatorEvent,
  type SimulatorOptions,
} from '@ste/core';

const dev = (o: SimulatorOptions = {}): Simulator => createSimulator({ adapter: 'dev-ledger', ...o });

/** every height committed by >= 2 nodes has one block hash; every stored commit verifies */
function assertSafe(sim: Simulator): void {
  expect(sim.safetyViolations()).toEqual([]);
  const nodes = sim.nodes();
  for (let h = 1; h <= sim.getHeight(); h++) {
    const hashes = new Set(nodes.map((nd) => sim.nodeBlockHash(nd.index, h)).filter((x) => x !== undefined));
    expect(hashes.size, `height ${h}`).toBeLessThanOrEqual(1);
    const block = sim.getBlock(h)!;
    const commit = sim.getCommit(h)!;
    expect(commit.blockHash).toBe(blockHash(block.header));
    expect(verifyCommit(sim.chainId, commit, sim.genesis.validators, { height: h, blockHash: commit.blockHash })).toBe(true);
    if (h > 1) expect(block.header.prevHash).toBe(sim.getCommit(h - 1)!.blockHash);
  }
}

/** let lagging nodes catch up, then every node must hold the same state root and tip */
function assertConverged(sim: Simulator): void {
  sim.tick(5_000);
  const nodes = sim.nodes();
  const top = Math.max(...nodes.map((nd) => nd.height));
  sim.tick(5_000);
  const after = sim.nodes();
  const minH = Math.min(...after.map((nd) => nd.height));
  expect(minH).toBeGreaterThanOrEqual(top);
  // compare roots at a common height via each node's committed block hash
  for (const nd of after) expect(sim.nodeBlockHash(nd.index, minH)).toBe(sim.nodeBlockHash(0, minH));
  const atTip = after.filter((nd) => nd.height === minH);
  expect(new Set(atTip.map((nd) => nd.stateRoot)).size).toBe(1);
}

describe('simulator: liveness', () => {
  it('4 honest validators commit with one block per ~blockTime and rotate proposers', () => {
    const sim = dev();
    sim.advanceBlocks(20);
    expect(sim.getHeight()).toBe(20);
    const proposers = new Set<string>();
    for (let h = 1; h <= 20; h++) proposers.add(sim.getBlock(h)!.header.proposer);
    expect(proposers.size).toBe(4);
    const elapsed = sim.now() - sim.genesis.genesisTimeMs;
    expect(elapsed).toBeLessThan(20 * 1500); // blockTime 1000 + latency
    assertSafe(sim);
    assertConverged(sim);
  });

  it('4 validators with 1 silent (byzantine mute) keep committing', () => {
    const sim = dev({ silent: [2] });
    sim.advanceBlocks(30);
    assertSafe(sim);
    // the silent validator's proposer turns time out and move to round 1
    const rounds = Array.from({ length: 30 }, (_, i) => sim.getBlock(i + 1)!.header.round);
    expect(rounds.some((r) => r > 0)).toBe(true);
    const silentAddr = sim.nodes()[2]!.address;
    for (let h = 1; h <= 30; h++) {
      expect(sim.getBlock(h)!.header.proposer).not.toBe(silentAddr);
      // nobody ever received a precommit from the silent validator, so no certificate in a block has one
      const lc = sim.getBlock(h)!.lastCommit;
      if (h > 1) expect(lc!.sigs.some((s) => s.validator === silentAddr)).toBe(false);
    }
  });

  it('4 validators with 1 offline keep committing; the node catches up when it returns', () => {
    const sim = dev({ offline: [3] });
    sim.advanceBlocks(15);
    expect(sim.nodes()[3]!.height).toBe(0);
    sim.setOnline(3, true);
    sim.advanceBlocks(5);
    assertSafe(sim);
    assertConverged(sim);
    expect(sim.nodes()[3]!.height).toBeGreaterThanOrEqual(20);
  });

  it('2 of 4 offline: no progress (no quorum), resumes when one comes back', () => {
    const sim = dev();
    sim.advanceBlocks(3);
    sim.setOnline(2, false);
    sim.setOnline(3, false);
    const h = sim.getHeight();
    sim.tick(30_000);
    expect(sim.getHeight()).toBeLessThanOrEqual(h + 1); // at most a height already in flight
    expect(() => sim.advanceBlocks(1, 10_000)).toThrow(/liveness/);
    sim.setOnline(2, true);
    sim.advanceBlocks(5);
    assertSafe(sim);
  });
});

describe('simulator: safety', () => {
  it('equivocating validator: no fork, evidence detected, verified and recorded on chain', () => {
    const sim = dev({ byzantine: [1] });
    sim.advanceBlocks(40);
    assertSafe(sim);
    const ev = sim.detectedEvidence();
    expect(ev.length).toBeGreaterThan(0);
    const byzAddr = sim.nodes()[1]!.address;
    for (const e of ev) {
      expect(e.voteA.validator).toBe(byzAddr); // only the byzantine node is ever accused
      expect(verifyEvidence(sim.chainId, e, sim.genesis.validators)).toBe(true);
    }
    const onChain = sim.getState().evidence;
    expect(onChain.length).toBeGreaterThan(0);
    for (const e of onChain) expect(e.voteA.validator).toBe(byzAddr);
    assertConverged(sim);
  });

  it('equivocating proposer bridging a partition: never two different blocks at one height', () => {
    const sim = dev({ byzantine: [3], network: { minDelayMs: 1, maxDelayMs: 120 } });
    sim.advanceBlocks(5);
    sim.setPartition([
      [0, 1, 3],
      [2, 3],
    ]);
    sim.tick(30_000);
    sim.setPartition([
      [0, 3],
      [1, 2, 3],
    ]);
    sim.tick(30_000);
    sim.setPartition([
      [0, 2, 3],
      [1, 3],
    ]);
    sim.tick(30_000);
    assertSafe(sim);
    sim.setPartition(null);
    sim.advanceBlocks(10);
    assertSafe(sim);
    assertConverged(sim);
  });

  it('1 equivocator + 1 offline (beyond f = 1): the chain may halt but never forks', () => {
    // 2 honest online < quorum 3 without the byzantine vote: whatever it does, no conflicting commits
    const sim = dev({ byzantine: [0], offline: [3], network: { minDelayMs: 1, maxDelayMs: 200 } });
    sim.tick(60_000);
    assertSafe(sim);
  });
});

describe('simulator: partitions and recovery', () => {
  it('2-2 partition halts the chain; after healing it recovers and all nodes converge', () => {
    const sim = dev();
    sim.advanceBlocks(5);
    sim.setPartition([
      [0, 1],
      [2, 3],
    ]);
    const h = sim.getHeight();
    sim.tick(60_000);
    expect(sim.getHeight()).toBeLessThanOrEqual(h + 1);
    // rounds advanced on both sides while waiting
    sim.setPartition(null);
    sim.advanceBlocks(10);
    assertSafe(sim);
    assertConverged(sim);
  });

  it('3-1 partition: the majority keeps going, the minority catches up after healing', () => {
    const sim = dev();
    sim.advanceBlocks(3);
    sim.setPartition([[0, 1, 2], [3]]);
    sim.advanceBlocks(15);
    expect(sim.nodes()[3]!.height).toBeLessThan(sim.getHeight() - 10);
    sim.setPartition(null);
    sim.advanceBlocks(3);
    assertSafe(sim);
    assertConverged(sim);
  });

  it('random message drops (20%) + jitter: still live and safe', () => {
    const sim = dev({ network: { minDelayMs: 1, maxDelayMs: 300, dropPercent: 20 }, seed: 'lossy' });
    sim.advanceBlocks(40);
    expect(sim.networkStats().dropped).toBeGreaterThan(0);
    assertSafe(sim);
  });
});

describe('simulator: determinism', () => {
  it('same seed and options -> identical chain; different seed -> different chain', () => {
    const opts: SimulatorOptions = { network: { minDelayMs: 1, maxDelayMs: 90, dropPercent: 5 }, byzantine: [2], demoAccounts: 2, seed: 'det' };
    const a = dev(opts);
    const b = dev(opts);
    a.advanceBlocks(25);
    b.advanceBlocks(25);
    for (let h = 1; h <= 25; h++) expect(blockHash(b.getBlock(h)!.header)).toBe(blockHash(a.getBlock(h)!.header));
    expect(b.now()).toBe(a.now());
    expect(b.stateRoot()).toBe(a.stateRoot());
    expect(b.networkStats()).toEqual(a.networkStats());
    const c = dev({ ...opts, seed: 'det-2' });
    c.advanceBlocks(3);
    expect(blockHash(c.getBlock(1)!.header)).not.toBe(blockHash(a.getBlock(1)!.header));
  });

  it('every validator computes the same state root at every height', () => {
    const sim = dev({ demoAccounts: 4, network: { maxDelayMs: 150, dropPercent: 5 } });
    const roots: string[] = [];
    sim.subscribe((ev) => {
      if (ev.type === 'block') roots.push(ev.block.header.stateRoot);
    });
    sim.advanceBlocks(20);
    expect(roots.length).toBe(20);
    expect(roots[19]).toBe(sim.stateRoot()); // header.stateRoot = root of the state after the block
    assertConverged(sim);
    const tip = sim.nodes();
    expect(new Set(tip.map((nd) => nd.stateRoot)).size).toBe(1);
    for (let h = 1; h <= 20; h++) for (const nd of tip) expect(sim.nodeBlockHash(nd.index, h)).toBe(blockHash(sim.getBlock(h)!.header));
  });
});

describe('simulator: transactions, mempool, queries, events', () => {
  it('demo accounts register in the first block; txs are indexed; events fire', () => {
    const sim = dev({ demoAccounts: 3 });
    const events: SimulatorEvent[] = [];
    const notes: string[] = [];
    sim.subscribe((e) => events.push(e));
    sim.onChainEvent((n) => notes.push(n.topic));
    expect(sim.getMempool().length).toBe(3);
    sim.advanceBlocks(2);
    expect(sim.getBlock(1)!.txs.length).toBe(3);
    expect(sim.getMempool().length).toBe(0);
    for (const d of sim.dev.demoAccounts) {
      const acct = sim.getState().accounts.get(d.address)!;
      expect(acct.registered).toBe(true);
      expect(acct.nonce).toBe(1);
      const txs = sim.getAccountTxs(d.address, 10);
      expect(txs.length).toBe(1);
      expect(sim.getTx(txs[0]!.txId)!.height).toBe(1);
    }
    expect(events.filter((e) => e.type === 'tx_included').length).toBe(3);
    expect(events.filter((e) => e.type === 'block').length).toBe(2);
    expect(notes.filter((t) => t === 'blocks').length).toBe(2);
    expect(notes.filter((t) => t === 'txs').length).toBe(3);
    const b1 = sim.getBlock(1)!;
    expect(sim.getBlockByHash(blockHash(b1.header))).toBe(b1);
    expect(sim.nodeInfo!().nodeVersion).toContain('dev-ledger');
  });

  it('consecutive nonces from one sender go through; bad txs are rejected with codes', () => {
    const sim = dev({ demoAccounts: 1 });
    sim.advanceBlocks(1);
    const me = sim.dev.demoAccounts[0]!;
    const body = (i: number) =>
      ({
        type: 'post',
        contentHash: hashDomain('test', utf8Encode(`p${i}`)),
        mediaRef: `srv:${hashDomain('test', utf8Encode(`p${i}`))}`,
        mediaType: 'image',
        category: 'general',
        size: 1000,
      }) as const;
    const posts = [0, 1, 2].map((i) => sim.dev.buildAndSign(body(i), me.keys));
    expect(posts.map((p) => p.tx.nonce)).toEqual([1, 1, 1]); // built before submitting
    expect(sim.submitTx(posts[0]!).accepted).toBe(true);
    const p1 = sim.dev.buildAndSign(body(1), me.keys); // nonce = next after the pending one
    expect(p1.tx.nonce).toBe(2);
    expect(sim.submitTx(p1).accepted).toBe(true);
    const dup = sim.submitTx(posts[0]!);
    expect(dup).toMatchObject({ accepted: false, code: 'DUPLICATE_TX' });
    const wrongNonce = sim.submitTx(posts[2]!); // nonce 1 again
    expect(wrongNonce).toMatchObject({ accepted: false, code: 'BAD_NONCE' });
    const tampered = { ...posts[2]!, sig: posts[0]!.sig };
    expect(sim.submitTx(tampered).accepted).toBe(false);
    const stranger = devKey('stranger');
    const poor = sim.dev.buildAndSign({ type: 'transfer', to: me.address, amount: 5n * STE }, stranger);
    expect(sim.submitTx(poor)).toMatchObject({ accepted: false, code: 'INSUFFICIENT_FUNDS' });
    const notReg = sim.dev.buildAndSign({ type: 'vote', postId: posts[0]!.tx.from, dir: 1 } as never, stranger);
    expect(sim.submitTx(notReg)).toMatchObject({ accepted: false, code: 'NOT_REGISTERED' });
    sim.advanceBlocks(2);
    expect(sim.getState().accounts.get(me.address)!.nonce).toBe(3);
    expect(sim.getAccountTxs(me.address, 10).map((t) => t.stx.tx.nonce)).toEqual([2, 1, 0]);
    expect(sim.getAccountTxs(me.address, 1).length).toBe(1);
    expect(sim.getAccountTxs(me.address, 10, 2).map((t) => t.stx.tx.nonce)).toEqual([0]);
  });

  it('registration via the dev registrar attestation; replayed phone is rejected', () => {
    const sim = dev();
    sim.advanceBlocks(1);
    const alice = devKey('alice');
    const bob = devKey('bob');
    const phone = hashDomain('STE/phone/v1', utf8Encode('+995555000000'));
    const regA = sim.dev.buildAndSign({ type: 'register', attestation: sim.dev.attestRegistration(toHex(alice.pubKey), phone) }, alice);
    expect(sim.submitTx(regA).accepted).toBe(true);
    sim.advanceBlocks(2);
    expect(sim.getState().accounts.get(addressFromPubKey(alice.pubKey))!.registered).toBe(true);
    const regB = sim.dev.buildAndSign({ type: 'register', attestation: sim.dev.attestRegistration(toHex(bob.pubKey), phone) }, bob);
    expect(sim.submitTx(regB)).toMatchObject({ accepted: false, code: 'PHONE_ALREADY_USED' });
    // attestation for someone else's key
    const regC = sim.dev.buildAndSign({ type: 'register', attestation: sim.dev.attestRegistration(toHex(alice.pubKey), hashDomain('x', utf8Encode('2'))) }, bob);
    expect(sim.submitTx(regC)).toMatchObject({ accepted: false, code: 'BAD_ATTESTATION' });
  });

  it('pending txs survive a stalled chain and are included once it resumes', () => {
    const sim = dev({ demoAccounts: 1, offline: [0, 1] });
    const rejected: SimulatorEvent[] = [];
    sim.subscribe((e) => {
      if (e.type === 'tx_rejected') rejected.push(e);
    });
    // chain cannot progress (2 of 4 offline) so the registration stays pending
    sim.tick(10_000);
    expect(sim.getMempool().length).toBe(1);
    sim.setOnline(0, true);
    sim.setOnline(1, true);
    sim.advanceBlocks(2);
    expect(sim.getMempool().length).toBe(0);
    expect(rejected).toEqual([]);
  });

  it('tick / advanceToEpochEnd move virtual time and heights as documented', () => {
    const sim = dev();
    const t0 = sim.now();
    sim.tick(1234);
    expect(sim.now()).toBe(t0 + 1234);
    sim.advanceToEpochEnd();
    expect(sim.getHeight()).toBe(10);
    sim.advanceToEpochEnd();
    expect(sim.getHeight()).toBe(20);
    expect(() => sim.tick(-1)).toThrow();
    sim.advance(10);
    expect(sim.now()).toBeGreaterThan(t0 + 1234);
    // listeners may submit txs but must not drive time
    const errors: unknown[] = [];
    sim.subscribe(() => {
      try {
        sim.tick(1);
      } catch (e) {
        errors.push(e);
      }
    });
    sim.advanceBlocks(1);
    expect(String(errors[0])).toMatch(/re-entrantly/);
  });
});

describe('simulator: 1000-block soak with random drops', () => {
  it(
    'commits 1000 blocks with 5% drops and jitter, txs flowing, no fork, converged state',
    () => {
      const sim = dev({ demoAccounts: 4, network: { minDelayMs: 1, maxDelayMs: 150, dropPercent: 5 }, seed: 'soak' });
      let posted = 0;
      let k = 0;
      sim.subscribe((ev) => {
        if (ev.type !== 'block' || ev.block.header.height % 7 !== 0) return;
        const who = sim.dev.demoAccounts[k++ % 4]!;
        const ch = hashDomain('soak', utf8Encode(`post-${k}`));
        const res = sim.submitTx(
          sim.dev.buildAndSign({ type: 'post', contentHash: ch, mediaRef: `srv:${ch}`, mediaType: 'text', category: 'other', size: 10 }, who.keys),
        );
        if (res.accepted) posted++;
      });
      sim.advanceBlocks(1000);
      expect(sim.getHeight()).toBeGreaterThanOrEqual(1000);
      expect(sim.networkStats().dropped).toBeGreaterThan(100);
      assertSafe(sim);
      assertConverged(sim);
      let included = 0;
      for (let h = 2; h <= sim.getHeight(); h++) included += sim.getBlock(h)!.txs.length;
      expect(posted).toBeGreaterThan(100);
      expect(included).toBeGreaterThanOrEqual(posted - sim.getMempool().length);
      const nonces = sim.dev.demoAccounts.map((d) => sim.getState().accounts.get(d.address)!.nonce);
      expect(nonces.reduce((a, b) => a + b, 0)).toBe(4 + included);
    },
    240_000,
  );
});

// ---------------------------------------------------------------------------------------
// On the real state machine (A1). Skipped until src/state is implemented.
// ---------------------------------------------------------------------------------------
function coreReady(): boolean {
  try {
    createSimulator({ adapter: 'core', validators: 1 });
    return true;
  } catch (e) {
    if (e instanceof NotImplementedError) return false;
    throw e;
  }
}

describe.skipIf(!coreReady())('simulator on the core state machine', () => {
  it('auto picks core; 4 validators commit, demo accounts register, nodes agree', () => {
    const sim = createSimulator({ demoAccounts: 3 });
    expect(sim.adapterName).toBe('core');
    sim.advanceBlocks(5);
    for (const d of sim.dev.demoAccounts) expect(sim.getState().accounts.get(d.address)?.registered).toBe(true);
    assertSafe(sim);
    assertConverged(sim);
  });

  it('epoch end is reported and an equivocator is recorded as evidence', () => {
    const sim = createSimulator({ byzantine: [1], demoAccounts: 1 });
    const epochs: number[] = [];
    sim.subscribe((e) => {
      if (e.type === 'epoch_ended') epochs.push(e.epoch);
    });
    sim.advanceToEpochEnd();
    sim.advanceToEpochEnd();
    expect(epochs).toEqual([0, 1]);
    expect(sim.getState().evidence.length).toBeGreaterThan(0);
    assertSafe(sim);
  });
});
