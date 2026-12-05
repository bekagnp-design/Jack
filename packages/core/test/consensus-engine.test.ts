// Unit tests of the Tendermint-style engine, driven message by message with hand-signed
// proposals/votes and a fake timer, against the dev-ledger block format.
import { describe, expect, it } from 'vitest';
import {
  addressFromPubKey,
  blockHash,
  createEngine,
  devKey,
  devLedgerAdapter,
  makeDuplicateVoteEvidence,
  mergeParams,
  proposalSigningBytes,
  proposerFor,
  proposerSchedule,
  quorumPower,
  sign,
  testParams,
  toHex,
  verifyCommit,
  verifyEvidence,
  voteSigningBytes,
  weightedProposerFor,
  type Block,
  type ChainState,
  type Commit,
  type ConsensusMessage,
  type EngineConfig,
  type Evidence,
  type Hash,
  type KeyPair,
  type Proposal,
  type ValidatorInfo,
  type Vote,
  type VoteType,
} from '@ste/core';

const CHAIN = 'ste-test-1';
const T0 = 1_800_000_000_000;

function mkValidators(n: number, tag = 'eng'): { keys: KeyPair[]; vals: ValidatorInfo[] } {
  const keys = Array.from({ length: n }, (_, i) => devKey(`${tag}/v${i}`));
  const vals = keys.map((k, i) => ({ address: addressFromPubKey(k.pubKey), pubKey: toHex(k.pubKey), power: 1, name: `v${i}` }));
  return { keys, vals };
}

function genesisState(vals: ValidatorInfo[]): ChainState {
  const g = devLedgerAdapter.buildGenesis({
    chainId: CHAIN,
    genesisTimeMs: T0,
    params: mergeParams(testParams(), {}),
    validators: vals,
    registrars: [],
    moderationOracles: [],
    governance: { members: [vals[0]!.pubKey], threshold: 1 },
    allocationAddresses: {
      team: vals[0]!.address,
      validators_ecosystem: vals[0]!.address,
      liquidity: vals[0]!.address,
      treasury_community: vals[0]!.address,
      partners_airdrops: vals[0]!.address,
    },
  });
  return devLedgerAdapter.createState(g);
}

class FakeTimers {
  now = T0;
  private items: { at: number; cb: () => void; id: number; dead: boolean }[] = [];
  private next = 0;
  readonly scheduled: number[] = [];
  setTimeout = (cb: () => void, ms: number): unknown => {
    const id = this.next++;
    this.scheduled.push(ms);
    this.items.push({ at: this.now + ms, cb, id, dead: false });
    return id;
  };
  clearTimeout = (h: unknown): void => {
    for (const it of this.items) if (it.id === h) it.dead = true;
  };
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const due = this.items.filter((i) => !i.dead && i.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      due.dead = true;
      this.now = due.at;
      due.cb();
    }
    this.now = end;
  }
}

/** One engine under test (validator `me`) plus helpers that sign messages as the other validators. */
function harness(opts: { n?: number; me?: number; validate?: (b: Block) => boolean; driftMs?: number } = {}) {
  const n = opts.n ?? 4;
  const { keys, vals } = mkValidators(n);
  const sorted = [...vals].sort((a, b) => (a.address < b.address ? -1 : 1));
  const keyOf = (addr: string): KeyPair => keys[vals.findIndex((v) => v.address === addr)]!;
  const meAddr = sorted[opts.me ?? 0]!.address;
  const state = genesisState(vals);
  const timers = new FakeTimers();
  const out: ConsensusMessage[] = [];
  const commits: { block: Block; commit: Commit }[] = [];
  const evidence: Evidence[] = [];
  const config: EngineConfig = {
    chainId: CHAIN,
    validators: vals,
    privKey: keyOf(meAddr).privKey,
    height: 1,
    lastCommit: null,
    lastBlockTimeMs: T0,
    maxClockDriftMs: opts.driftMs ?? 10_000,
    app: {
      validatorsAt: () => vals,
      createProposalBlock: (_h, round, timeMs, lastCommit, ev) =>
        devLedgerAdapter.buildBlock(state, { candidates: [], proposer: meAddr, round, timeMs, lastCommit, evidence: ev }).block,
      validateProposalBlock: (b) => {
        if (opts.validate && !opts.validate(b)) return { ok: false, reason: 'test says no' };
        const r = devLedgerAdapter.applyBlock(state, b);
        return r.ok ? { ok: true } : { ok: false, reason: r.error };
      },
    },
    onBroadcast: (m) => out.push(m),
    onCommit: (block, commit) => commits.push({ block, commit }),
    onEvidence: (e) => evidence.push(e),
    timers,
    now: () => timers.now,
  };
  const engine = createEngine(config);

  function blockFor(round: number, timeMs = timers.now): Block {
    const proposer = weightedProposerFor(1, round, vals).address;
    return devLedgerAdapter.buildBlock(state, { candidates: [], proposer, round, timeMs, lastCommit: null, evidence: [] }).block;
  }
  function proposal(block: Block, round: number, polRound = -1): ConsensusMessage {
    const proposer = weightedProposerFor(1, round, vals).address;
    const hash = blockHash(block.header);
    const sig = toHex(sign(proposalSigningBytes({ chainId: CHAIN, height: 1, round, polRound, blockHash: hash }), keyOf(proposer).privKey));
    const p: Proposal = { height: 1, round, polRound, block, proposer, sig };
    return { kind: 'proposal', proposal: p };
  }
  function vote(addr: string, type: VoteType, round: number, hash: Hash | null, height = 1): Vote {
    const sig = toHex(sign(voteSigningBytes({ chainId: CHAIN, type, height, round, blockHash: hash }), keyOf(addr).privKey));
    return { type, height, round, blockHash: hash, validator: addr, sig };
  }
  const others = sorted.filter((v) => v.address !== meAddr).map((v) => v.address);
  const myVotes = (type: VoteType, round: number): Vote[] =>
    out.flatMap((m) => (m.kind === 'vote' && m.vote.type === type && m.vote.round === round ? [m.vote] : []));
  return { engine, vals, sorted, keys, meAddr, others, timers, out, commits, evidence, state, blockFor, proposal, vote, myVotes, keyOf };
}

describe('validator-set helpers', () => {
  it('weighted proposer equals the address round robin for equal powers', () => {
    const { vals } = mkValidators(5, 'wrr');
    for (let h = 1; h < 12; h++) for (let r = 0; r < 7; r++) expect(weightedProposerFor(h, r, vals).address).toBe(proposerFor(h, r, vals).address);
  });

  it('weighted proposer gives each validator `power` slots per cycle, interleaved', () => {
    const { vals } = mkValidators(3, 'wrr2');
    const weighted = vals.map((v, i) => ({ ...v, power: i + 1 })); // 1,2,3
    const s = proposerSchedule(weighted);
    expect(s.length).toBe(6);
    for (const v of weighted) expect(s.filter((x) => x.address === v.address).length).toBe(v.power);
    // smooth: the heaviest validator never proposes 3 times in a row
    const heavy = weighted[2]!.address;
    for (let i = 0; i + 2 < s.length * 2; i++) {
      const run = [0, 1, 2].every((k) => s[(i + k) % s.length]!.address === heavy);
      expect(run).toBe(false);
    }
    expect(() => proposerSchedule([{ ...weighted[0]!, power: 0 }])).toThrow();
    expect(() => proposerSchedule([])).toThrow();
  });
});

describe('verifyCommit / verifyEvidence', () => {
  const { keys, vals } = mkValidators(4, 'vc');
  const hash = 'ab'.repeat(32);
  const pre = (i: number, h = 5, r = 1, bh: string | null = hash) =>
    toHex(sign(voteSigningBytes({ chainId: CHAIN, type: 'precommit', height: h, round: r, blockHash: bh }), keys[i]!.privKey));
  const commitOf = (idx: number[]): Commit => ({
    height: 5,
    round: 1,
    blockHash: hash,
    sigs: idx.map((i) => ({ validator: vals[i]!.address, sig: pre(i) })).sort((a, b) => (a.validator < b.validator ? -1 : 1)),
  });

  it('accepts a quorum of valid precommits', () => {
    expect(quorumPower(vals)).toBe(3);
    expect(verifyCommit(CHAIN, commitOf([0, 1, 2]), vals, { height: 5, blockHash: hash })).toBe(true);
    expect(verifyCommit(CHAIN, commitOf([0, 1, 2, 3]), vals, { height: 5, blockHash: hash })).toBe(true);
  });

  it('rejects too little power, wrong target, bad/duplicate/unsorted/foreign sigs, garbage', () => {
    const exp = { height: 5, blockHash: hash };
    expect(verifyCommit(CHAIN, commitOf([0, 1]), vals, exp)).toBe(false);
    expect(verifyCommit(CHAIN, commitOf([0, 1, 2]), vals, { height: 6, blockHash: hash })).toBe(false);
    expect(verifyCommit(CHAIN, commitOf([0, 1, 2]), vals, { height: 5, blockHash: 'cd'.repeat(32) })).toBe(false);
    expect(verifyCommit('other-chain', commitOf([0, 1, 2]), vals, exp)).toBe(false);
    const c = commitOf([0, 1, 2]);
    expect(verifyCommit(CHAIN, { ...c, sigs: [...c.sigs].reverse() }, vals, exp)).toBe(false);
    expect(verifyCommit(CHAIN, { ...c, sigs: [c.sigs[0]!, c.sigs[0]!, c.sigs[1]!] }, vals, exp)).toBe(false);
    const forged = { ...c, sigs: c.sigs.map((s, i) => (i === 0 ? { ...s, sig: pre(3) } : s)) };
    expect(verifyCommit(CHAIN, forged, vals, exp)).toBe(false);
    expect(verifyCommit(CHAIN, commitOf([0, 1, 2]), vals.slice(0, 2), exp)).toBe(false);
    for (const junk of [null, 1, 'x', {}, { height: 5, blockHash: hash, round: -1, sigs: [] }, { ...c, sigs: [null] }]) {
      expect(verifyCommit(CHAIN, junk as unknown as Commit, vals, exp)).toBe(false);
    }
  });

  it('duplicate-vote evidence: canonical, verified, rejects non-conflicts', () => {
    const v = (bh: string | null): Vote => ({ type: 'prevote', height: 3, round: 0, blockHash: bh, validator: vals[1]!.address, sig: toHex(sign(voteSigningBytes({ chainId: CHAIN, type: 'prevote', height: 3, round: 0, blockHash: bh }), keys[1]!.privKey)) });
    const a = v(hash);
    const b = v(null);
    const ev1 = makeDuplicateVoteEvidence(a, b);
    const ev2 = makeDuplicateVoteEvidence(b, a);
    expect(ev1).toEqual(ev2);
    expect(verifyEvidence(CHAIN, ev1, vals)).toBe(true);
    expect(verifyEvidence(CHAIN, { kind: 'duplicate_vote', voteA: ev1.voteB, voteB: ev1.voteA }, vals)).toBe(false); // order
    expect(verifyEvidence(CHAIN, makeDuplicateVoteEvidence(a, a), vals)).toBe(false); // same hash
    expect(verifyEvidence(CHAIN, ev1, vals.filter((x) => x.address !== vals[1]!.address))).toBe(false); // not a member
    expect(verifyEvidence(CHAIN, makeDuplicateVoteEvidence(a, { ...b, sig: a.sig }), vals)).toBe(false); // bad sig
    expect(verifyEvidence(CHAIN, makeDuplicateVoteEvidence(a, { ...b, round: 1 }), vals)).toBe(false);
    expect(verifyEvidence(CHAIN, null as unknown as Evidence, vals)).toBe(false);
  });
});

describe('engine: single validator', () => {
  it('commits blocks on its own and chains the commit certificate into the next block', () => {
    const { keys, vals } = mkValidators(1, 'solo');
    let state = genesisState(vals);
    const timers = new FakeTimers();
    const commits: { block: Block; commit: Commit }[] = [];
    const engine = createEngine({
      chainId: CHAIN,
      validators: vals,
      privKey: keys[0]!.privKey,
      height: 1,
      lastCommit: null,
      lastBlockTimeMs: T0,
      app: {
        validatorsAt: () => vals,
        createProposalBlock: (_h, round, timeMs, lastCommit, evidence) =>
          devLedgerAdapter.buildBlock(state, { candidates: [], proposer: vals[0]!.address, round, timeMs, lastCommit, evidence }).block,
        validateProposalBlock: (b) => {
          const r = devLedgerAdapter.applyBlock(state, b);
          return r.ok ? { ok: true } : { ok: false, reason: r.error };
        },
      },
      onBroadcast: () => {},
      onCommit: (block, commit) => {
        const r = devLedgerAdapter.applyBlock(state, block);
        if (!r.ok) throw new Error(r.error);
        state = r.state;
        commits.push({ block, commit });
      },
      timers,
      now: () => timers.now,
      timeouts: { commitMs: 1000 },
    });
    engine.start();
    timers.advance(10_500);
    expect(commits.length).toBeGreaterThanOrEqual(10);
    commits.forEach((c, i) => {
      expect(c.block.header.height).toBe(i + 1);
      expect(c.commit.blockHash).toBe(blockHash(c.block.header));
      expect(verifyCommit(CHAIN, c.commit, vals, { height: i + 1, blockHash: c.commit.blockHash })).toBe(true);
      if (i > 0) expect(c.block.lastCommit).toEqual(commits[i - 1]!.commit);
      else expect(c.block.lastCommit).toBeNull();
    });
    // either waiting out the commit timeout of the last height or already in the next one
    expect([commits.length, commits.length + 1]).toContain(engine.status().height);
  });
});

describe('engine: Tendermint rules (validator `me`, others signed by the test)', () => {
  it('prevotes a valid fresh proposal, locks on a polka, precommits, and commits on >2/3 precommits', () => {
    const t = harness();
    t.engine.start();
    const b0 = t.blockFor(0);
    const h0 = blockHash(b0.header);
    t.engine.handleMessage(t.proposal(b0, 0));
    expect(t.myVotes('prevote', 0).map((v) => v.blockHash)).toEqual([h0]);
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(t.others[0]!, 'prevote', 0, h0) });
    expect(t.myVotes('precommit', 0)).toEqual([]);
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(t.others[1]!, 'prevote', 0, h0) });
    expect(t.myVotes('precommit', 0).map((v) => v.blockHash)).toEqual([h0]);
    const st = t.engine.status();
    expect(st.lockedRound).toBe(0);
    expect(st.lockedBlockHash).toBe(h0);
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(t.others[0]!, 'precommit', 0, h0) });
    expect(t.commits.length).toBe(0);
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(t.others[1]!, 'precommit', 0, h0) });
    expect(t.commits.length).toBe(1);
    expect(t.commits[0]!.commit.sigs.length).toBe(3);
    expect(verifyCommit(CHAIN, t.commits[0]!.commit, t.vals, { height: 1, blockHash: h0 })).toBe(true);
  });

  it('stays locked against a new fresh proposal, unlocks only on a later POL, then commits it', () => {
    const t = harness();
    t.engine.start();
    // round 0: lock on B0
    const b0 = t.blockFor(0);
    const h0 = blockHash(b0.header);
    t.engine.handleMessage(t.proposal(b0, 0));
    for (const o of t.others.slice(0, 2)) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'prevote', 0, h0) });
    expect(t.engine.status().lockedBlockHash).toBe(h0);
    // nobody else precommits B0: nil precommits -> timeout -> round 1
    for (const o of t.others.slice(0, 2)) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'precommit', 0, null) });
    t.timers.advance(5_000);
    expect(t.engine.status().round).toBeGreaterThanOrEqual(1);
    expect(t.engine.status().round).toBe(1);
    // round 1: a different fresh proposal -> must prevote nil (locked on B0)
    t.timers.advance(10);
    const b1 = t.blockFor(1);
    const h1 = blockHash(b1.header);
    expect(h1).not.toBe(h0);
    t.engine.handleMessage(t.proposal(b1, 1));
    expect(t.myVotes('prevote', 1).map((v) => v.blockHash)).toEqual([null]);
    // f+1 validators already in round 2 -> skip
    for (const o of t.others.slice(0, 2)) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'prevote', 2, null) });
    expect(t.engine.status().round).toBe(2);
    // round 2: B1 re-proposed with POL round 1, but only 2 prevotes -> no prevote for it yet
    t.engine.handleMessage(t.proposal(b1, 2, 1));
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(t.others[0]!, 'prevote', 1, h1) });
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(t.others[1]!, 'prevote', 1, h1) });
    expect(t.myVotes('prevote', 2)).toEqual([]);
    // third prevote completes the POL (round 1 > lockedRound 0) -> unlock: prevote B1
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(t.others[2]!, 'prevote', 1, h1) });
    expect(t.myVotes('prevote', 2).map((v) => v.blockHash)).toEqual([h1]);
    for (const o of t.others) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'precommit', 2, h1) });
    expect(t.commits.map((c) => blockHash(c.block.header))).toEqual([h1]);
    expect(t.commits[0]!.commit.round).toBe(2);
  });

  it('a POL older than the lock does not unlock', () => {
    const t = harness();
    t.engine.start();
    const [o0, o1, o2] = t.others as [string, string, string];
    const b0 = t.blockFor(0);
    const h0 = blockHash(b0.header);
    // round 0: B0 gets a polka among the others, but we never saw the proposal -> no lock
    for (const o of [o0, o1, o2]) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'prevote', 0, h0) });
    expect(t.engine.status().lockedRound).toBe(-1);
    // f+1 precommits of round 1 -> skip to round 1
    for (const o of [o0, o1]) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'precommit', 1, null) });
    expect(t.engine.status().round).toBe(1);
    // round 1: fresh B1, polka -> lock on B1 at round 1
    const b1 = t.blockFor(1);
    const h1 = blockHash(b1.header);
    t.engine.handleMessage(t.proposal(b1, 1));
    for (const o of [o0, o1]) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'prevote', 1, h1) });
    expect(t.engine.status().lockedRound).toBe(1);
    expect(t.engine.status().lockedBlockHash).toBe(h1);
    // skip to round 2; B0 re-proposed with its (older) POL from round 0 -> prevote nil
    for (const o of [o0, o2]) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'precommit', 2, null) });
    expect(t.engine.status().round).toBe(2);
    t.engine.handleMessage(t.proposal(b0, 2, 0));
    expect(t.myVotes('prevote', 2).map((v) => v.blockHash)).toEqual([null]);
    expect(t.engine.status().lockedBlockHash).toBe(h1);
    // the locked block itself, re-proposed in round 3 with POL 1, is prevoted
    for (const o of [o0, o2]) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'precommit', 3, null) });
    expect(t.engine.status().round).toBe(3);
    t.engine.handleMessage(t.proposal(b1, 3, 1));
    expect(t.myVotes('prevote', 3).map((v) => v.blockHash)).toEqual([h1]);
  });

  it('re-proposes its valid block (with POL round) when it becomes proposer', () => {
    // `me` = sorted index 3 is the proposer of (h=1, r=2)
    const t = harness({ me: 3 });
    t.engine.start();
    const [o0, o1] = t.others as [string, string, string];
    const b0 = t.blockFor(0);
    const h0 = blockHash(b0.header);
    t.engine.handleMessage(t.proposal(b0, 0));
    for (const o of [o0, o1]) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'prevote', 0, h0) });
    expect(t.engine.status().validBlockHash).toBe(h0);
    for (const o of [o0, o1]) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'precommit', 2, null) });
    expect(t.engine.status().round).toBe(2);
    const props = t.out.flatMap((m) => (m.kind === 'proposal' ? [m.proposal] : []));
    expect(props.length).toBe(1);
    expect(props[0]!.round).toBe(2);
    expect(props[0]!.polRound).toBe(0);
    expect(blockHash(props[0]!.block.header)).toBe(h0);
  });

  it('prevotes nil for an invalid block, a block from the future, or after the propose timeout', () => {
    const bad = harness({ validate: () => false });
    bad.engine.start();
    bad.engine.handleMessage(bad.proposal(bad.blockFor(0), 0));
    expect(bad.myVotes('prevote', 0).map((v) => v.blockHash)).toEqual([null]);

    const future = harness();
    future.engine.start();
    future.engine.handleMessage(future.proposal(future.blockFor(0, T0 + 60_000), 0));
    expect(future.myVotes('prevote', 0).map((v) => v.blockHash)).toEqual([null]);

    const slow = harness();
    slow.engine.start();
    slow.timers.advance(2_999);
    expect(slow.myVotes('prevote', 0)).toEqual([]);
    slow.timers.advance(1);
    expect(slow.myVotes('prevote', 0).map((v) => v.blockHash)).toEqual([null]);
  });

  it('timeouts grow linearly with the round', () => {
    const t = harness();
    t.engine.start();
    // nobody else talks; precommit timeouts never start without 2/3 precommits, so drive rounds by f+1 skip
    for (let r = 1; r <= 3; r++) for (const o of t.others.slice(0, 2)) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'prevote', r, null) });
    expect(t.engine.status().round).toBe(3);
    // propose timeouts scheduled for rounds 0..3: 3000 + r*500
    expect(t.timers.scheduled.filter((x) => x >= 3000)).toEqual([3000, 3500, 4000, 4500]);
  });

  it('ignores bad signatures, non-members, wrong proposers, far-future rounds and junk', () => {
    const t = harness();
    t.engine.start();
    const b0 = t.blockFor(0);
    const h0 = blockHash(b0.header);
    // proposal signed by the wrong validator
    const wrong = t.proposal(b0, 0) as Extract<ConsensusMessage, { kind: 'proposal' }>;
    t.engine.handleMessage({ kind: 'proposal', proposal: { ...wrong.proposal, sig: toHex(sign(new Uint8Array([1]), t.keyOf(t.meAddr).privKey)) } });
    expect(t.myVotes('prevote', 0)).toEqual([]);
    t.engine.handleMessage({ kind: 'proposal', proposal: { ...wrong.proposal, proposer: t.others[2]! } });
    expect(t.myVotes('prevote', 0)).toEqual([]);
    t.engine.handleMessage(t.proposal(b0, 0));
    expect(t.myVotes('prevote', 0).map((v) => v.blockHash)).toEqual([h0]);
    // forged prevotes do not make a polka
    const v1 = t.vote(t.others[0]!, 'prevote', 0, h0);
    t.engine.handleMessage({ kind: 'vote', vote: { ...v1, validator: t.others[1]! } });
    const stranger = devKey('stranger');
    const sv: Vote = {
      type: 'prevote',
      height: 1,
      round: 0,
      blockHash: h0,
      validator: addressFromPubKey(stranger.pubKey),
      sig: toHex(sign(voteSigningBytes({ chainId: CHAIN, type: 'prevote', height: 1, round: 0, blockHash: h0 }), stranger.privKey)),
    };
    t.engine.handleMessage({ kind: 'vote', vote: sv });
    t.engine.handleMessage({ kind: 'vote', vote: v1 });
    expect(t.engine.status().lockedRound).toBe(-1);
    // far-future rounds are ignored (no skip to round 1000)
    for (const o of t.others) t.engine.handleMessage({ kind: 'vote', vote: t.vote(o, 'prevote', 1000, null) });
    expect(t.engine.status().round).toBe(0);
    // junk never throws
    for (const junk of [null, 42, {}, { kind: 'vote' }, { kind: 'proposal', proposal: { height: 1, round: 0 } }, { kind: 'commit', block: {}, commit: {} }]) {
      expect(() => t.engine.handleMessage(junk as unknown as ConsensusMessage)).not.toThrow();
    }
    expect(t.evidence).toEqual([]);
  });

  it('detects equivocation once and reports canonical, verifiable evidence; counts the equivocator per block', () => {
    const t = harness();
    t.engine.start();
    const b0 = t.blockFor(0);
    const h0 = blockHash(b0.header);
    t.engine.handleMessage(t.proposal(b0, 0));
    const bad = t.others[0]!;
    const a = t.vote(bad, 'prevote', 0, null);
    const b = t.vote(bad, 'prevote', 0, h0);
    t.engine.handleMessage({ kind: 'vote', vote: a });
    t.engine.handleMessage({ kind: 'vote', vote: b });
    t.engine.handleMessage({ kind: 'vote', vote: b });
    expect(t.evidence.length).toBe(1);
    expect(t.evidence[0]).toEqual(makeDuplicateVoteEvidence(a, b));
    expect(verifyEvidence(CHAIN, t.evidence[0]!, t.vals)).toBe(true);
    expect(t.engine.status().pendingEvidence).toBe(1);
    // a third conflicting vote is neither stored nor double-reported
    const fake = 'ef'.repeat(32);
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(bad, 'prevote', 0, fake) });
    expect(t.evidence.length).toBe(2); // (null, fake) is a new pair -> new evidence
    expect(t.engine.status().lockedRound).toBe(-1); // me + bad = 2 < quorum
    // the equivocator's h0 vote counts toward h0 (safe: two same-round quorums would need > 1/3 equivocators)
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(t.others[1]!, 'prevote', 0, h0) });
    expect(t.engine.status().lockedBlockHash).toBe(h0);
  });

  it('never signs two different votes for the same height/round/type', () => {
    const t = harness();
    t.engine.start();
    t.timers.advance(3_000); // prevote nil on timeout
    const b0 = t.blockFor(0);
    t.engine.handleMessage(t.proposal(b0, 0)); // late valid proposal
    expect(t.myVotes('prevote', 0).length).toBe(1);
  });

  it('catches up from a commit message and buffers future heights', () => {
    const t = harness();
    t.engine.start();
    const b0 = t.blockFor(0);
    const h0 = blockHash(b0.header);
    const sigs = t.others
      .map((o) => ({ validator: o, sig: t.vote(o, 'precommit', 0, h0).sig }))
      .sort((x, y) => (x.validator < y.validator ? -1 : 1));
    const commit: Commit = { height: 1, round: 0, blockHash: h0, sigs };
    // a commit with too few sigs is ignored
    t.engine.handleMessage({ kind: 'commit', block: b0, commit: { ...commit, sigs: sigs.slice(0, 2) } });
    expect(t.commits.length).toBe(0);
    // a commit for a different block is ignored
    const other = t.blockFor(0, t.timers.now + 5);
    t.engine.handleMessage({ kind: 'commit', block: other, commit });
    expect(t.commits.length).toBe(0);
    // future-height message is buffered, not processed
    t.engine.handleMessage({ kind: 'vote', vote: t.vote(t.others[0]!, 'prevote', 0, null, 2) });
    expect(t.engine.status().height).toBe(1);
    t.engine.handleMessage({ kind: 'commit', block: b0, commit });
    expect(t.commits.length).toBe(1);
    expect(t.engine.status().height).toBe(2);
    expect(t.engine.status().round).toBe(0);
  });

  it('rejects a block whose lastCommit is not a valid certificate (height 2)', () => {
    // run a 1-validator engine to height 2 with a tampered app that proposes a forged lastCommit
    const { keys, vals } = mkValidators(1, 'lc');
    let state = genesisState(vals);
    const timers = new FakeTimers();
    let forge = false;
    const commits: Commit[] = [];
    const engine = createEngine({
      chainId: CHAIN,
      validators: vals,
      privKey: keys[0]!.privKey,
      height: 1,
      lastCommit: null,
      lastBlockTimeMs: T0,
      app: {
        validatorsAt: () => vals,
        createProposalBlock: (_h, round, timeMs, lastCommit, evidence) => {
          const lc = forge && lastCommit ? { ...lastCommit, sigs: lastCommit.sigs.map((s) => ({ ...s, sig: '00'.repeat(64) })) } : lastCommit;
          return devLedgerAdapter.buildBlock(state, { candidates: [], proposer: vals[0]!.address, round, timeMs, lastCommit: lc, evidence }).block;
        },
        validateProposalBlock: (b) => {
          const r = devLedgerAdapter.applyBlock(state, b);
          return r.ok ? { ok: true } : { ok: false, reason: r.error };
        },
      },
      onBroadcast: () => {},
      onCommit: (block, commit) => {
        const r = devLedgerAdapter.applyBlock(state, block);
        if (!r.ok) throw new Error(r.error);
        state = r.state;
        commits.push(commit);
        forge = true;
      },
      timers,
      now: () => timers.now,
      timeouts: { commitMs: 100 },
    });
    engine.start();
    timers.advance(20_000);
    expect(commits.length).toBe(1); // height 2 never commits: every proposal carries a forged certificate
    expect(engine.status().height).toBe(2);
    expect(engine.status().round).toBeGreaterThan(1);
  });

  it('constructor validates its inputs', () => {
    const t = harness();
    const base: EngineConfig = {
      chainId: CHAIN,
      validators: t.vals,
      height: 1,
      lastCommit: null,
      app: { validatorsAt: () => t.vals, createProposalBlock: () => t.blockFor(0), validateProposalBlock: () => ({ ok: true }) },
      onBroadcast: () => {},
      onCommit: () => {},
      timers: t.timers,
      now: () => t.timers.now,
    };
    expect(() => createEngine(base)).not.toThrow(); // observer (no privKey)
    expect(() => createEngine({ ...base, height: 0 })).toThrow();
    expect(() => createEngine({ ...base, validators: [] })).toThrow();
    expect(() => createEngine({ ...base, height: 2 })).toThrow(); // needs lastCommit
    const fake: Commit = { height: 1, round: 0, blockHash: 'ab'.repeat(32), sigs: [] };
    expect(() => createEngine({ ...base, lastCommit: fake })).toThrow(); // height 1 has none
  });
});
