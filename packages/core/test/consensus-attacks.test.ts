// Regression tests for consensus attacks found in review (Dec 2026). Each test drives real
// engines + the real state machine; the byzantine validator is scripted by the test.
import { describe, expect, it } from 'vitest';
import {
  CONSENSUS_LIMITS,
  MAX_TOTAL_VOTING_POWER,
  STE,
  applyBlock,
  blockBodyMismatch,
  blockHash,
  buildBlock,
  buildGenesis,
  checkEvidence,
  createEngine,
  hashDomain,
  makeDuplicateVoteEvidence,
  mergeParams,
  proposerSchedule,
  testParams,
  utf8Encode,
  weightedProposerFor,
  type Block,
  type Commit,
  type ConsensusMessage,
  type MessageVerdict,
} from '@ste/core';
import { CHAIN, FakeTimers, T0, genesisState, mkValidators, network, signProposal, signVote } from './consensus-harness.js';
import { TestChain, validatorInfo } from './state-helpers.js';

describe('same-height evidence must not halt the chain', () => {
  function run(equivocate: boolean) {
    const reasons = new Set<string>();
    const net = network({
      n: 4,
      scripted: [1],
      tag: 'halt',
      log: (_i, m, d) => {
        if (m === 'invalid block') reasons.add(String(d?.reason));
      },
    });
    const byz = net.sorted[1]!.address;
    expect(weightedProposerFor(1, 0, net.vals).address).toBe(byz); // silent round-0 proposer
    if (equivocate) {
      const fake = hashDomain('STE/test/fake', utf8Encode('x'));
      net.inject({ kind: 'vote', vote: signVote(net.keyOf, byz, 'prevote', 1, 0, null) });
      net.inject({ kind: 'vote', vote: signVote(net.keyOf, byz, 'prevote', 1, 0, fake) });
    }
    net.start();
    net.timers.advance(120_000);
    return { net, reasons, byz };
  }

  it('control: a silent round-0 proposer only delays height 1', () => {
    const { net } = run(false);
    for (const n of net.nodes) expect(n.commits.length).toBeGreaterThan(5);
  });

  it('a silent round-0 proposer that double-prevotes does not stop the chain; the evidence lands on chain later', () => {
    const { net, reasons, byz } = run(true);
    expect([...reasons]).toEqual([]);
    for (const n of net.nodes) {
      expect(n.evidence.length).toBe(1);
      expect(n.commits.length).toBeGreaterThan(5);
      expect(n.applyErrors).toEqual([]);
      // the evidence of height 1 is included in a block of height >= 2
      expect(n.state.evidence.map((e) => e.voteA.validator)).toEqual([byz]);
    }
    const withEv = net.nodes[0]!.commits.find((c) => c.block.evidence.length > 0)!;
    expect(withEv.block.header.height).toBeGreaterThan(withEv.block.evidence[0]!.voteA.height);
  });

  it('the state machine rejects evidence of the block height itself (same rule as the engine)', () => {
    const { vals, sorted, keyOf } = mkValidators(4, 'evh');
    const st = genesisState(vals);
    const v = sorted[2]!.address;
    const ev = makeDuplicateVoteEvidence(signVote(keyOf, v, 'prevote', 1, 0, null), signVote(keyOf, v, 'prevote', 1, 0, 'ab'.repeat(32)));
    expect(checkEvidence(st, ev, 1, new Set())).toMatch(/height/);
    expect(checkEvidence(st, ev, 2, new Set())).toBeNull();
    const b = buildBlock(st, { candidates: [], proposer: sorted[1]!.address, round: 0, timeMs: T0 + 1, lastCommit: null, evidence: [ev] }).block;
    expect(b.evidence).toEqual([]);
  });
});

describe('block body is bound to the header before it is cached or decided', () => {
  function single(meIdx: number) {
    const { vals, sorted, keyOf } = mkValidators(4, 'tamper');
    const state = genesisState(vals);
    const timers = new FakeTimers();
    const me = sorted[meIdx]!.address;
    const commits: { block: Block; commit: Commit }[] = [];
    const engine = createEngine({
      chainId: CHAIN,
      validators: vals,
      privKey: keyOf(me).privKey,
      height: 1,
      lastCommit: null,
      lastBlockTimeMs: T0,
      app: {
        validatorsAt: () => vals,
        createProposalBlock: (_h, round, timeMs, lc, ev) => buildBlock(state, { candidates: [], proposer: me, round, timeMs, lastCommit: lc, evidence: ev }).block,
        validateProposalBlock: (b) => {
          const r = applyBlock(state, b);
          return r.ok ? { ok: true } : { ok: false, reason: r.error };
        },
      },
      onBroadcast: () => {},
      onCommit: (block, commit) => commits.push({ block, commit }),
      timers,
      now: () => timers.now,
    });
    const proposer = sorted[1]!.address;
    const honest = buildBlock(state, { candidates: [], proposer, round: 0, timeMs: T0 + 1, lastCommit: null, evidence: [] }).block;
    const hash = blockHash(honest.header);
    // same header (same hash, same signatures), extra validly signed evidence in the body
    const a = signVote(keyOf, sorted[3]!.address, 'prevote', 1, 0, null);
    const b = signVote(keyOf, sorted[3]!.address, 'prevote', 1, 0, 'ab'.repeat(32));
    const tampered: Block = { ...honest, evidence: [makeDuplicateVoteEvidence(a, b)] };
    expect(blockHash(tampered.header)).toBe(hash);
    expect(blockBodyMismatch(tampered)).toBe('evidenceRoot mismatch');
    expect(blockBodyMismatch(honest)).toBeNull();
    const others = sorted.map((v) => v.address).filter((x) => x !== me);
    const commitOf = (): Commit => ({
      height: 1,
      round: 0,
      blockHash: hash,
      sigs: others.map((x) => ({ validator: x, sig: signVote(keyOf, x, 'precommit', 1, 0, hash).sig })).sort((p, q) => (p.validator < q.validator ? -1 : 1)),
    });
    return { engine, timers, state, honest, tampered, hash, commits, others, keyOf, vals, commitOf };
  }

  it('validated proposal + commit message with a tampered body: the validated body is decided', () => {
    const t = single(0);
    t.engine.start();
    expect(t.engine.handleMessage(signProposal(t.keyOf, t.vals, t.honest, 0))).toBe('ok');
    expect(t.engine.status().step).toBe('prevote');
    expect(t.engine.handleMessage({ kind: 'commit', block: t.tampered, commit: t.commitOf() })).toBe('invalid');
    expect(t.commits.length).toBe(0);
    expect(t.engine.handleMessage({ kind: 'commit', block: t.honest, commit: t.commitOf() })).toBe('ok');
    expect(t.commits.length).toBe(1);
    expect(t.commits[0]!.block.evidence).toEqual([]);
    expect(applyBlock(t.state, t.commits[0]!.block).ok).toBe(true);
  });

  it('a tampered proposal relayed first is dropped; the honest proposal and commit still decide', () => {
    const t = single(0);
    t.engine.start();
    expect(t.engine.handleMessage(signProposal(t.keyOf, t.vals, t.tampered, 0))).toBe('invalid');
    expect(t.engine.handleMessage(signProposal(t.keyOf, t.vals, t.honest, 0))).toBe('ok');
    for (const x of t.others) t.engine.handleMessage({ kind: 'vote', vote: signVote(t.keyOf, x, 'prevote', 1, 0, t.hash) });
    for (const x of t.others) t.engine.handleMessage({ kind: 'vote', vote: signVote(t.keyOf, x, 'precommit', 1, 0, t.hash) });
    expect(t.commits.length).toBe(1);
    expect(t.commits[0]!.block.evidence).toEqual([]);
  });

  it('a tampered catch-up block first does not poison the honest one', () => {
    const t = single(0);
    t.engine.start();
    expect(t.engine.handleMessage({ kind: 'commit', block: t.tampered, commit: t.commitOf() })).toBe('invalid');
    expect(t.engine.handleMessage({ kind: 'commit', block: t.honest, commit: t.commitOf() })).toBe('ok');
    expect(t.commits.length).toBe(1);
    expect(t.engine.status().height).toBe(2);
  });

  it('tampered future-height proposals and commits are not buffered', () => {
    const t = single(0);
    t.engine.start();
    // height 2 messages while at height 1: body checked before buffering
    const fake: Block = { ...t.tampered, header: { ...t.tampered.header, height: 2 } };
    const p = signProposal(t.keyOf, t.vals, fake, 0);
    expect(t.engine.handleMessage(p)).toBe('invalid');
    expect(t.engine.status().bufferedMessages).toBe(0);
  });
});

describe('future-height buffer only holds verified messages', () => {
  function observer() {
    const { vals, sorted, keyOf } = mkValidators(4, 'fut');
    const timers = new FakeTimers();
    const engine = createEngine({
      chainId: CHAIN,
      validators: vals,
      height: 1,
      lastCommit: null,
      lastBlockTimeMs: T0,
      app: { validatorsAt: () => vals, createProposalBlock: () => { throw new Error('observer'); }, validateProposalBlock: () => ({ ok: true }) },
      onBroadcast: () => {},
      onCommit: () => {},
      timers,
      now: () => timers.now,
    });
    engine.start();
    return { engine, vals, sorted, keyOf };
  }

  it('unsigned / unverifiable future commits, votes and proposals are dropped', () => {
    const t = observer();
    const h32 = 'ab'.repeat(32);
    const header = { version: 1, chainId: CHAIN, height: 2, round: 0, timeMs: T0 + 5, prevHash: h32, proposer: t.sorted[2]!.address, txRoot: h32, stateRoot: h32, validatorsHash: h32, lastCommitHash: h32, evidenceRoot: h32 };
    const block = { header, txs: [], lastCommit: null, evidence: [] } as unknown as Block;
    const verdicts: MessageVerdict[] = [];
    for (let h = 2; h < 60; h++) {
      const commit: Commit = { height: h, round: 0, blockHash: blockHash({ ...header, height: h }), sigs: [] };
      verdicts.push(t.engine.handleMessage({ kind: 'commit', block: { ...block, header: { ...header, height: h } }, commit }));
    }
    // forged vote signature for a real validator
    const good = signVote(t.keyOf, t.sorted[1]!.address, 'prevote', 2, 0, null);
    verdicts.push(t.engine.handleMessage({ kind: 'vote', vote: { ...good, blockHash: h32 } }));
    // far-future heights are not even looked at
    verdicts.push(t.engine.handleMessage({ kind: 'vote', vote: signVote(t.keyOf, t.sorted[1]!.address, 'prevote', 2 + CONSENSUS_LIMITS.maxFutureHeights, 0, null) }));
    expect(t.engine.status().bufferedMessages).toBe(0);
    expect(verdicts).not.toContain('ok');
    expect(verdicts).toContain('invalid');
    // a correctly signed next-height vote is buffered once (duplicates ignored)
    expect(t.engine.handleMessage({ kind: 'vote', vote: good })).toBe('ok');
    expect(t.engine.handleMessage({ kind: 'vote', vote: good })).toBe('ignored');
    expect(t.engine.status().bufferedMessages).toBe(1);
  });

  it('a validator cannot fill the buffer with conflicting votes for one slot', () => {
    const t = observer();
    const v = t.sorted[1]!.address;
    let ok = 0;
    for (let i = 0; i < 50; i++) {
      if (t.engine.handleMessage({ kind: 'vote', vote: signVote(t.keyOf, v, 'precommit', 2, 0, hashDomain('STE/test/f', utf8Encode(String(i)))) }) === 'ok') ok++;
    }
    expect(ok).toBe(2);
    expect(t.engine.status().bufferedMessages).toBe(2);
  });

  it('bad-signature votes at the current height are reported as invalid (so the host can ban the peer)', () => {
    const t = observer();
    const good = signVote(t.keyOf, t.sorted[1]!.address, 'prevote', 1, 0, null);
    expect(t.engine.handleMessage({ kind: 'vote', vote: { ...good, blockHash: 'cd'.repeat(32) } })).toBe('invalid');
    expect(t.engine.handleMessage({ kind: 'vote', vote: good })).toBe('ok');
    expect(t.engine.handleMessage({ kind: 'vote', vote: good })).toBe('ignored');
    expect(t.engine.handleMessage(null as unknown as ConsensusMessage)).toBe('invalid');
  });
});

describe('equivocation flood', () => {
  it('one evidence per slot; another validator’s equivocation still reaches the chain', () => {
    const net = network({ n: 4, scripted: [3], tag: 'flood' });
    const byz = net.sorted[3]!.address;
    net.start();
    for (let i = 0; i < 1500; i++) {
      const h = hashDomain('STE/test/flood', utf8Encode(String(i)));
      net.inject({ kind: 'vote', vote: signVote(net.keyOf, byz, 'prevote', 1, 0, h) });
    }
    net.timers.advance(10);
    const n0 = net.nodes[0]!;
    expect(n0.evidence.length).toBe(1);
    expect(n0.engine.status().pendingEvidence).toBe(1);
    // many rounds of equivocation by the same validator: bounded per validator
    for (let r = 1; r <= 30; r++) {
      net.inject({ kind: 'vote', vote: signVote(net.keyOf, byz, 'precommit', 1, r, null) });
      net.inject({ kind: 'vote', vote: signVote(net.keyOf, byz, 'precommit', 1, r, 'ee'.repeat(32)) });
    }
    net.timers.advance(10);
    expect(n0.engine.status().pendingEvidence).toBeLessThanOrEqual(CONSENSUS_LIMITS.maxPendingEvidencePerValidator);
    const hNow = n0.engine.status().height;
    const victim = net.sorted[2]!.address;
    net.inject({ kind: 'vote', vote: signVote(net.keyOf, victim, 'precommit', hNow, 5, null) });
    net.inject({ kind: 'vote', vote: signVote(net.keyOf, victim, 'precommit', hNow, 5, 'cd'.repeat(32)) });
    net.timers.advance(80_000);
    const st = n0.state;
    const accused = new Set(st.evidence.map((e) => e.voteA.validator));
    expect(st.height).toBeGreaterThan(hNow + 5);
    expect(accused.has(byz)).toBe(true);
    expect(accused.has(victim)).toBe(true);
    // everything that could be included was; nothing is stuck in the pool
    expect(n0.engine.status().pendingEvidence).toBe(0);
    for (const n of net.nodes) expect(n.applyErrors).toEqual([]);
  });
});

describe('validator power bounds shared by state and consensus', () => {
  it('validator_set_change and genesis reject sets the proposer schedule cannot handle', () => {
    const c = new TestChain();
    c.block();
    const newSet = [0, 1, 2, 3].map((i) => ({ ...validatorInfo(c.validatorKeys[i]!, `v${i}`), power: i === 0 ? 200_000 : 1 }));
    expect(() => proposerSchedule(newSet)).toThrow(/too large/);
    const payload = { chainId: c.state.chainId, kind: 'validator_set_change' as const, validators: newSet, effectiveHeight: c.height + 3 };
    const g0 = c.governance[0]!;
    const r = c.block([c.tx(g0, { type: 'validator_set_change', payload, approvals: c.governanceApprovals(payload, [1, 2]) })], { allowSkip: true });
    expect(r.receipts).toEqual([]);
    expect(r.built.skipped.map((x) => x.code)).toEqual(['INVALID_VALIDATOR_SET']);
    expect(c.state.pendingValidators).toBeNull();
    // at the bound it is fine
    const atCap = newSet.map((v, i) => ({ ...v, power: i === 0 ? MAX_TOTAL_VOTING_POWER - 3 : 1 }));
    expect(proposerSchedule(atCap).length).toBe(MAX_TOTAL_VOTING_POWER);
    expect(() =>
      buildGenesis({
        chainId: CHAIN,
        genesisTimeMs: T0,
        params: mergeParams(testParams(), {}),
        validators: newSet,
        registrars: [],
        moderationOracles: [],
        governance: { members: [newSet[0]!.pubKey], threshold: 1 },
      }),
    ).toThrow(/total voting power/);
    void STE;
  });
});
