// Attack scenarios against the state machine: every one must be rejected with the right code
// and must never change balances, supply or the state root.
import { describe, expect, it } from 'vitest';
import {
  addressFromPubKey,
  applyBlock,
  blockHash,
  buildBlock,
  checkTx,
  commitHash,
  fromHex,
  getAccountView,
  signTx,
  stateRoot,
  STE,
  toHex,
  TOTAL_SUPPLY,
  txId,
  txRootOf,
  type Block,
  type SignedTx,
  type Tx,
} from '@ste/core';
import { registerAll, TestChain, user } from './state-helpers.js';

function code(chain: TestChain, stx: SignedTx): string {
  const r = checkTx(chain.state, stx);
  if (stx && typeof stx === 'object' && stx.tx) chain.unqueue(stx);
  return r.ok ? 'OK' : r.code;
}

/** A chain where `rich` (validator 0's key) holds mined STE. */
function funded() {
  const c = new TestChain({ params: { mining: { blockSubsidy: 1_000n * STE, halvingIntervalBlocks: 100_000 } } });
  c.advanceToEpochEnd();
  const rich = c.validatorKeys[0]!;
  return { c, rich, richAddr: addressFromPubKey(rich.pubKey) };
}

/** Re-sign a block's header fields after tampering, as a malicious proposer would. */
function reseal(c: TestChain, b: Block): Block {
  return { ...b, header: { ...b.header, txRoot: txRootOf(b.txs), lastCommitHash: commitHash(b.lastCommit) } };
}

describe('attacks', () => {
  it('replay: an included tx cannot be included again (same or later block)', () => {
    const { c, rich } = funded();
    const t = c.tx(rich, { type: 'transfer', to: user('x').address, amount: 1n * STE });
    c.block([t]);
    expect(code(c, t)).toBe('BAD_NONCE');
    const built = buildBlock(c.state, { candidates: [t], proposer: c.proposer(), round: 0, timeMs: c.timeMs + 1000, lastCommit: c.lastCommit, evidence: [] });
    expect(built.skipped.map((s) => s.code)).toEqual(['BAD_NONCE']);
    // the same tx twice in one block: the second is skipped by the builder and makes a forged block invalid
    const t2 = c.tx(rich, { type: 'transfer', to: user('y').address, amount: 1n * STE });
    const b = buildBlock(c.state, { candidates: [t2, t2], proposer: c.proposer(), round: 0, timeMs: c.timeMs + 1000, lastCommit: c.lastCommit, evidence: [] });
    expect(b.block.txs.length).toBe(1);
    const forged = reseal(c, { ...b.block, txs: [t2, t2] });
    const r = applyBlock(c.state, forged);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('BAD_NONCE');
  });

  it('cross-chain replay and chainId tampering', () => {
    const { c, rich } = funded();
    const other = new TestChain({ chainId: 'ste-other-1' });
    const t = c.tx(rich, { type: 'transfer', to: user('x').address, amount: 1n });
    expect(code(other, t)).toBe('BAD_CHAIN_ID');
    const tampered: SignedTx = { ...t, tx: { ...t.tx, chainId: 'ste-other-1' } };
    expect(code(other, tampered)).toBe('BAD_SIGNATURE');
  });

  it('forgery: wrong sender, tampered body, malleated signature, garbage', () => {
    const { c, rich, richAddr } = funded();
    const thief = user('thief');
    const steal = { ...c.tx(rich, { type: 'transfer', to: thief.address, amount: 10n * STE }) };
    c.unqueue(steal);
    // thief signs a tx claiming to be from the rich account
    const claim = signTx({ ...steal.tx }, thief.keys.privKey);
    expect(code(c, claim)).toBe('SENDER_MISMATCH');
    // thief substitutes his own pubkey but keeps the rich signature
    expect(code(c, { ...steal, pubKey: thief.pubKey })).toBe('SENDER_MISMATCH');
    // tampered amount
    expect(code(c, { ...steal, tx: { ...steal.tx, amount: 11n * STE } as Tx })).toBe('BAD_SIGNATURE');
    // malleated signature: S + L is rejected by strict verification
    const sig = fromHex(steal.sig);
    let s = 0n;
    for (let i = 63; i >= 32; i--) s = (s << 8n) | BigInt(sig[i]!);
    s += 2n ** 252n + 27742317777372353535851937790883648493n;
    const mal = sig.slice();
    for (let i = 32; i < 64; i++) {
      mal[i] = Number(s & 0xffn);
      s >>= 8n;
    }
    expect(code(c, { ...steal, sig: toHex(mal) })).toBe('BAD_SIGNATURE');
    expect(code(c, { ...steal, sig: '00'.repeat(64) })).toBe('BAD_SIGNATURE');
    expect(code(c, { ...steal, sig: 'zz' })).toBe('MALFORMED');
    expect(code(c, { ...steal, admin: true } as unknown as SignedTx)).toBe('MALFORMED');
    expect(code(c, null as unknown as SignedTx)).toBe('MALFORMED');
    expect(code(c, steal)).toBe('OK');
    expect(getAccountView(c.state, thief.address).balance).toBe(0n);
    expect(getAccountView(c.state, richAddr).balance).toBeGreaterThan(0n);
  });

  it('overflow and out-of-range values are malformed, never wrap', () => {
    const { c, rich } = funded();
    const to = user('x').address;
    expect(code(c, c.tx(rich, { type: 'transfer', to, amount: TOTAL_SUPPLY + 1n }))).toBe('MALFORMED');
    expect(code(c, c.tx(rich, { type: 'transfer', to, amount: 2n ** 256n }))).toBe('MALFORMED');
    expect(code(c, c.tx(rich, { type: 'transfer', to, amount: -5n }))).toBe('MALFORMED');
    const ok = c.tx(rich, { type: 'transfer', to, amount: 1n });
    c.unqueue(ok);
    expect(code(c, { ...ok, tx: { ...ok.tx, nonce: Number.MAX_SAFE_INTEGER + 1 } })).toBe('MALFORMED');
    expect(code(c, { ...ok, tx: { ...ok.tx, expiry: 1e300 } })).toBe('MALFORMED');
    expect(code(c, { ...ok, tx: { ...ok.tx, nonce: 0.5 } })).toBe('MALFORMED');
    expect(code(c, c.tx(rich, { type: 'transfer', to, amount: TOTAL_SUPPLY }))).toBe('INSUFFICIENT_FUNDS');
    const a = user('a');
    registerAll(c, [a]);
    const h = 'ab'.repeat(32);
    expect(code(c, c.tx(a, { type: 'post', contentHash: h, mediaRef: `srv:${h}`, mediaType: 'image', category: 'art', size: c.params.maxMediaBytes + 1 }))).toBe(
      'MALFORMED',
    );
  });

  it('sybil: one phone registers one account, ever (also within one block)', () => {
    const c = new TestChain();
    const [a, b, d] = [user('a'), user('b'), user('d')];
    const ta = c.registerTx(a, '+995555000111');
    const built = buildBlock(c.state, {
      candidates: [ta, c.registerTx(b, '+995555000111')],
      proposer: c.proposer(),
      round: 0,
      timeMs: c.timeMs + 1000,
      lastCommit: null,
      evidence: [],
    });
    expect(built.skipped.map((s) => s.code)).toEqual(['PHONE_ALREADY_USED']);
    c.block([ta]);
    expect(code(c, c.registerTx(d, '+995555000111'))).toBe('PHONE_ALREADY_USED');
    expect(c.state.phoneHashes.size).toBe(1);
  });

  it('double vote, self vote and vote rings are rejected', () => {
    const c = new TestChain();
    const [a, b] = [user('a'), user('b')];
    registerAll(c, [a, b]);
    const p = c.postTx(a, 'p');
    c.block([p]);
    const postId = txId(p.tx);
    expect(code(c, c.tx(a, { type: 'vote', postId, dir: 1 }))).toBe('SELF_VOTE');
    const v1 = c.tx(b, { type: 'vote', postId, dir: 1 });
    const v2 = c.tx(b, { type: 'vote', postId, dir: 1 });
    const r = c.block([v1, v2], { allowSkip: true });
    expect(r.built.skipped.map((s) => s.code)).toEqual(['ALREADY_VOTED']);
    expect(c.state.posts.get(postId)!.likes).toBe(1);
  });

  it('rate-limit bypass: extra votes in one block are skipped, limits reset only at a new epoch', () => {
    const c = new TestChain({ params: { limits: { votesPerEpoch: 3 } } });
    const voter = user('voter');
    const authors = [1, 2, 3, 4, 5].map((i) => user(`author${i}`));
    registerAll(c, [voter, ...authors]);
    const posts = authors.map((u, i) => c.postTx(u, `p${i}`));
    c.block(posts);
    const votes = posts.map((p) => c.tx(voter, { type: 'vote', postId: txId(p.tx), dir: 1 }));
    const r = c.block(votes, { allowSkip: true });
    expect(r.built.block.txs.length).toBe(3);
    expect(r.built.skipped.map((s) => s.code)).toEqual(['RATE_LIMITED', 'BAD_NONCE']);
    // a forged block carrying the 4th vote is invalid
    const fourth = c.tx(voter, { type: 'vote', postId: txId(posts[3]!.tx), dir: 1 });
    const b = buildBlock(c.state, { candidates: [], proposer: c.proposer(), round: 0, timeMs: c.timeMs + 1000, lastCommit: c.lastCommit, evidence: [] });
    const res = applyBlock(c.state, reseal(c, { ...b.block, txs: [fourth] }));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe('RATE_LIMITED');
  });

  it('a proposer cannot sneak invalid, expired or excess txs into a block', () => {
    const c = new TestChain({ params: { maxBlockTxs: 2 } });
    const users = [1, 2, 3].map((i) => user(`u${i}`));
    const regs = users.map((u) => c.registerTx(u));
    const b = buildBlock(c.state, { candidates: regs, proposer: c.proposer(), round: 0, timeMs: c.timeMs + 1000, lastCommit: null, evidence: [] });
    expect(b.block.txs.length).toBe(2);
    const tooMany = applyBlock(c.state, reseal(c, { ...b.block, txs: regs }));
    expect(tooMany.ok).toBe(false);
    const expired = c.tx(user('late'), { type: 'register', attestation: c.attest(user('late')) }, { expiry: 0 });
    const r = applyBlock(c.state, reseal(c, { ...b.block, txs: [expired] }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe('EXPIRED');
  });

  it('validator reward theft: commits signed by outsiders or reused for another block are rejected', () => {
    const c = new TestChain();
    const b1 = c.block().built.block;
    const outsider = user('outsider');
    const good = c.commitFor(b1);
    const withOutsider = { ...good, sigs: [...good.sigs, { validator: outsider.address, sig: good.sigs[0]!.sig }].sort((x, y) => (x.validator < y.validator ? -1 : 1)) };
    expect(() =>
      buildBlock(c.state, { candidates: [], proposer: c.proposer(), round: 0, timeMs: c.timeMs + 1000, lastCommit: withOutsider, evidence: [] }),
    ).toThrow(/not a validator/);
    // a commit for a different round has different signing bytes
    expect(() =>
      buildBlock(c.state, { candidates: [], proposer: c.proposer(), round: 0, timeMs: c.timeMs + 1000, lastCommit: { ...good, round: 1 }, evidence: [] }),
    ).toThrow(/invalid/);
    expect(good.blockHash).toBe(blockHash(b1.header));
  });

  it('rejected txs never change the state', () => {
    const { c, rich } = funded();
    const root = stateRoot(c.state);
    const bad = [
      c.tx(rich, { type: 'transfer', to: user('x').address, amount: TOTAL_SUPPLY }),
      c.tx(rich, { type: 'stake', amount: 1n }, { nonce: 0 }),
      c.tx(rich, { type: 'vote', postId: 'ab'.repeat(32), dir: 1 }, { nonce: 0 }),
    ];
    const b = buildBlock(c.state, { candidates: bad, proposer: c.proposer(), round: 0, timeMs: c.timeMs + 1000, lastCommit: c.lastCommit, evidence: [] });
    expect(b.skipped.map((s) => s.code)).toEqual(['INSUFFICIENT_FUNDS', 'STAKING_DISABLED', 'NOT_REGISTERED']);
    expect(stateRoot(c.state)).toBe(root);
  });
});
