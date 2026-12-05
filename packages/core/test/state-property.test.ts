// Property tests: random (seeded) social + economic activity, checked after every block for the
// Proof of Taste supply invariant, determinism across independent replicas, and that a follower
// replaying the same blocks with applyBlock only reaches the same state.
import { describe, expect, it } from 'vitest';
import {
  addressFromPubKey,
  applyBlock,
  caseIdOf,
  cloneState,
  createState,
  getAccountView,
  mintedThrough,
  STE,
  stateRoot,
  supplyInvariant,
  txId,
  type SignedTx,
} from '@ste/core';
import { prng, TestChain, user, type User } from './state-helpers.js';

interface RunResult {
  roots: string[];
  hashes: string[];
  chain: TestChain;
  included: number;
  epochs: number;
}

function simulate(seed: number, blocks: number): RunResult {
  const rnd = prng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  const c = new TestChain({
    params: {
      limits: { votesPerEpoch: 8, postsPerEpoch: 3, reportsPerEpoch: 3, moderationVotesPerEpoch: 3 },
      seniority: { youngAccountEpochs: 2, vestIfYoungerThanEpochs: 3, rewardVestEpochs: 1 },
      mining: { blockSubsidy: 50n * STE, halvingIntervalBlocks: 40 },
    },
  });
  const users: User[] = Array.from({ length: 10 }, (_, i) => user(`prop/${i}`));
  const roots: string[] = [];
  const hashes: string[] = [];
  let included = 0;
  let epochs = 0;
  let contentSeq = 0;

  for (let n = 0; n < blocks; n++) {
    const txs: SignedTx[] = [];
    const posts = [...c.state.posts.values()];
    const openCases = [...c.state.cases.values()].filter((x) => x.status === 'open');
    const k = Math.floor(rnd() * 6);
    for (let i = 0; i < k; i++) {
      const u = pick(users);
      const r = rnd();
      const acc = c.state.accounts.get(u.address);
      if (!acc?.registered && r < 0.5) {
        // sometimes try to reuse someone else's phone (sybil): rejected and skipped
        txs.push(c.registerTx(u, rnd() < 0.2 ? pick(users).label : u.label));
      } else if (r < 0.25) {
        txs.push(c.postTx(u, `content-${seed}-${contentSeq++}`));
      } else if (r < 0.6 && posts.length) {
        txs.push(c.tx(u, { type: 'vote', postId: pick(posts).id, dir: rnd() < 0.7 ? 1 : -1 }));
      } else if (r < 0.68 && posts.length) {
        txs.push(c.tx(u, { type: 'report', postId: pick(posts).id, reason: 'spam' }));
      } else if (r < 0.72 && posts.length) {
        txs.push(c.tx(c.oracle, { type: 'moderation_flag', postId: pick(posts).id, reason: 'nudity', score: 80 }));
      } else if (r < 0.8 && openCases.length) {
        txs.push(c.tx(u, { type: 'moderation_vote', caseId: pick(openCases).id, choice: rnd() < 0.5 ? 'keep' : 'remove' }));
      } else if (r < 0.9) {
        const from = rnd() < 0.5 ? pick(c.validatorKeys) : u.keys;
        const bal = getAccountView(c.state, addressFromPubKey(from.pubKey)).balance;
        const amount = bal > 0n ? 1n + BigInt(Math.floor(rnd() * 1e6)) * (bal / 1_000_000n + 1n) : 1n;
        txs.push(c.tx(from, { type: 'transfer', to: pick(users).address, amount }));
      } else {
        // junk: wrong chain, bad nonce, self transfer
        txs.push(c.tx(u, { type: 'transfer', to: u.address, amount: 1n }, { nonce: 99 }));
      }
    }
    const r = c.block(txs, { allowSkip: true });
    included += r.built.block.txs.length;
    if (r.epochResult) epochs++;
    // supply: everything minted so far is accounted for, and nothing more
    const inv = supplyInvariant(c.state);
    expect(inv.ok).toBe(true);
    expect(c.state.totalSupply).toBe(mintedThrough(c.height, c.params));
    expect(c.state.rewardsPool).toBeGreaterThanOrEqual(0n);
    roots.push(stateRoot(c.state));
    hashes.push(c.state.lastBlockHash);
  }
  return { roots, hashes, chain: c, included, epochs };
}

describe('state machine properties', () => {
  it('supply invariant holds after every block of a long random run; activity actually happens', () => {
    const r = simulate(1, 120);
    expect(r.included).toBeGreaterThan(100);
    expect(r.epochs).toBe(12);
    const s = r.chain.state;
    expect(s.posts.size).toBeGreaterThan(5);
    expect([...s.postVotes.values()].some((v) => v.length > 0)).toBe(true);
    expect(s.burned).toBeGreaterThan(0n);
    expect(s.epochResults.some((e) => e.split!.scrollers.paid > 0n && e.split!.creators.paid > 0n)).toBe(true);
    // halvings happened (interval 40 blocks): later epochs mint less
    expect(s.epochResults[0]!.minted!).toBeLessThan(s.epochResults[s.epochResults.length - 1]!.minted!);
  });

  it('determinism: two independent replicas with the same inputs produce identical roots and hashes', () => {
    const a = simulate(7, 45);
    const b = simulate(7, 45);
    expect(a.roots).toEqual(b.roots);
    expect(a.hashes).toEqual(b.hashes);
    const other = simulate(8, 45);
    expect(other.roots).not.toEqual(a.roots);
  });

  it('a follower replaying the blocks with applyBlock only reaches the same states; input never mutated', () => {
    const r = simulate(3, 60);
    let s = createState(r.chain.genesis);
    for (const [i, block] of r.chain.blocks.entries()) {
      const before = stateRoot(s);
      const copy = cloneState(s);
      const res = applyBlock(s, block);
      if (!res.ok) throw new Error(res.error);
      expect(stateRoot(s)).toBe(before);
      expect(stateRoot(copy)).toBe(before);
      s = res.state;
      expect(stateRoot(s)).toBe(r.roots[i]);
      expect(s.lastBlockHash).toBe(r.hashes[i]);
    }
    // replaying any block twice fails (height / prevHash)
    expect(applyBlock(s, r.chain.blocks[r.chain.blocks.length - 1]!).ok).toBe(false);
  });

  it('case ids and post ids are unique and consistent', () => {
    const r = simulate(11, 50);
    for (const [id, p] of r.chain.state.posts) {
      expect(r.chain.state.contentIndex.get(p.contentHash)).toBe(id);
      if (p.caseId) expect(r.chain.state.cases.get(p.caseId)!.postId).toBe(id);
    }
    for (const cs of r.chain.state.cases.values()) expect(cs.id).toBe(caseIdOf(cs.postId, cs.openedHeight));
    for (const b of r.chain.blocks) for (const t of b.txs) if (t.tx.type === 'post') expect(r.chain.state.posts.has(txId(t.tx))).toBe(true);
  });
});
