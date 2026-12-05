import { describe, expect, it } from 'vitest';
import {
  addressFromPubKey,
  applyBlock,
  applyTx,
  blockSubsidy,
  buildBlock,
  caseIdOf,
  checkTx,
  cloneState,
  createState,
  getAccountView,
  mintedThrough,
  previewEpochRewards,
  STE,
  stateRoot,
  supplyInvariant,
  toHex,
  txId,
  validatorsHash,
  type SignedTx,
} from '@ste/core';
import { contentHash, registerAll, TestChain, user, validatorInfo } from './state-helpers.js';

const IMMEDIATE = { seniority: { vestIfYoungerThanEpochs: 0, youngAccountEpochs: 0 } };

function codeOf(chain: TestChain, stx: SignedTx): string {
  const r = checkTx(chain.state, stx);
  chain.unqueue(stx);
  return r.ok ? 'OK' : r.code;
}

describe('genesis state', () => {
  it('starts empty: nothing minted, nothing allocated (Proof of Taste)', () => {
    const c = new TestChain();
    expect(c.state.height).toBe(0);
    expect(c.state.totalSupply).toBe(0n);
    expect(c.state.rewardsPool).toBe(0n);
    expect(c.state.accounts.size).toBe(0);
    expect(c.state.lastBlockHash).toBe(c.state.genesisHash);
    expect(supplyInvariant(c.state)).toEqual({ ok: true, total: 0n });
  });

  it('every block mints its subsidy into the pot', () => {
    const c = new TestChain();
    c.block();
    c.block();
    expect(c.state.totalSupply).toBe(2n * blockSubsidy(1, c.params));
    expect(c.state.rewardsPool).toBe(c.state.totalSupply);
    expect(c.state.totalSupply).toBe(mintedThrough(2, c.params));
  });

  it('cloneState is deep: mutating the clone leaves the original root unchanged', () => {
    const c = new TestChain({ params: IMMEDIATE });
    const a = user('alice');
    registerAll(c, [a]);
    c.block([c.postTx(a, 'p1')]);
    const root = stateRoot(c.state);
    const copy = cloneState(c.state);
    copy.accounts.get(a.address)!.reputation = 99;
    copy.posts.values().next().value!.likes = 7;
    copy.postVotes.values().next().value!.push({ voter: a.address, dir: 1, height: 1, seq: 0 });
    copy.validatorPoints.set('x', 1);
    expect(stateRoot(c.state)).toBe(root);
  });
});

describe('register', () => {
  it('registers once per phone, sets joinedHeight, no welcome bonus', () => {
    const c = new TestChain();
    const a = user('alice');
    const r = c.block([c.registerTx(a)]);
    const acc = getAccountView(c.state, a.address);
    expect(acc.registered).toBe(true);
    expect(acc.joinedHeight).toBe(1);
    expect(acc.balance).toBe(0n);
    expect(acc.vesting).toEqual([]);
    expect(acc.nonce).toBe(1);
    expect(acc.pubKey).toBe(a.pubKey);
    expect(r.receipts[0]!.events).toEqual([{ type: 'registered', address: a.address, welcomeBonus: 0n, unlockHeight: 1 + 7 * 10 }]);
  });

  it('rejects bad attestations', () => {
    const c = new TestChain();
    const a = user('alice');
    const b = user('bob');
    c.block();
    // attestation for another key
    expect(codeOf(c, c.tx(a, { type: 'register', attestation: c.attest(b) }, { nonce: 0 }))).toBe('BAD_ATTESTATION');
    // tampered phoneHash
    const att = { ...c.attest(a), phoneHash: contentHash('x') };
    expect(codeOf(c, c.tx(a, { type: 'register', attestation: att }, { nonce: 0 }))).toBe('BAD_ATTESTATION');
    // unknown registrar (self-signed)
    const fake = { ...c.attest(a), registrar: a.pubKey };
    expect(codeOf(c, c.tx(a, { type: 'register', attestation: fake }, { nonce: 0 }))).toBe('BAD_ATTESTATION');
    // wrong chain in attestation
    expect(codeOf(c, c.tx(a, { type: 'register', attestation: { ...c.attest(a), chainId: 'other' } }, { nonce: 0 }))).toBe('BAD_ATTESTATION');
  });

  it('attestations expire after attestationTtlBlocks and cannot be from the future', () => {
    const c = new TestChain();
    const a = user('alice');
    const att = c.attest(a, 'alice', 0);
    c.advanceTo(c.params.attestationTtlBlocks);
    expect(codeOf(c, c.tx(a, { type: 'register', attestation: att }, { nonce: 0 }))).toBe('ATTESTATION_EXPIRED');
    const future = c.attest(a, 'alice', c.height + 5);
    expect(codeOf(c, c.tx(a, { type: 'register', attestation: future }, { nonce: 0 }))).toBe('ATTESTATION_EXPIRED');
  });

  it('cannot register twice', () => {
    const c = new TestChain();
    const a = user('alice');
    registerAll(c, [a]);
    expect(codeOf(c, c.registerTx(a, 'alice-2'))).toBe('ALREADY_REGISTERED');
  });
});

describe('posts and votes', () => {
  it('creates a post with postId = txId, unique contentHash', () => {
    const c = new TestChain();
    const a = user('alice');
    registerAll(c, [a]);
    const ptx = c.postTx(a, 'cat');
    c.block([ptx]);
    const post = c.state.posts.get(txId(ptx.tx))!;
    expect(post).toMatchObject({ author: a.address, epoch: 0, status: 'visible', likes: 0, dislikes: 0, height: 2 });
    expect(codeOf(c, c.postTx(a, 'cat'))).toBe('DUPLICATE_POST');
  });

  it('unregistered accounts cannot post or vote', () => {
    const c = new TestChain();
    const a = user('alice');
    expect(codeOf(c, c.postTx(a, 'x'))).toBe('NOT_REGISTERED');
  });

  it('votes: one per account, not own post, only current epoch, only visible', () => {
    const c = new TestChain();
    const [a, b] = [user('alice'), user('bob')];
    registerAll(c, [a, b]);
    const ptx = c.postTx(a, 'p');
    c.block([ptx]);
    const postId = txId(ptx.tx);
    expect(codeOf(c, c.tx(a, { type: 'vote', postId, dir: 1 }))).toBe('SELF_VOTE');
    expect(codeOf(c, c.tx(b, { type: 'vote', postId: contentHash('nope'), dir: 1 }))).toBe('UNKNOWN_POST');
    c.block([c.tx(b, { type: 'vote', postId, dir: 1 })]);
    expect(c.state.posts.get(postId)!.likes).toBe(1);
    expect(c.state.postVotes.get(postId)).toEqual([{ voter: b.address, dir: 1, height: 3, seq: 0 }]);
    expect(codeOf(c, c.tx(b, { type: 'vote', postId, dir: -1 }))).toBe('ALREADY_VOTED');
    c.advanceToEpochEnd();
    const d = user('dave');
    registerAll(c, [d]);
    expect(codeOf(c, c.tx(d, { type: 'vote', postId, dir: 1 }))).toBe('POST_CLOSED');
  });
});

describe('transfers', () => {
  it('moves funds and burns the fee; validators can spend their mined share', () => {
    const c = new TestChain();
    c.advanceToEpochEnd();
    const v0 = c.validatorKeys[0]!;
    const v0addr = addressFromPubKey(v0.pubKey);
    const bal = getAccountView(c.state, v0addr).balance;
    expect(bal).toBeGreaterThan(0n);
    const a = user('alice');
    const amount = bal / 2n;
    const r = c.block([c.tx(v0, { type: 'transfer', to: a.address, amount, memo: 'მადლობა' })]);
    expect(r.receipts[0]!.fee).toBe(c.params.transferFee);
    expect(getAccountView(c.state, a.address).balance).toBe(amount);
    expect(getAccountView(c.state, v0addr).balance).toBe(bal - amount - c.params.transferFee);
    expect(c.state.burned).toBe(c.params.transferFee);
    // unregistered alice can transfer back
    c.block([c.tx(a, { type: 'transfer', to: v0addr, amount: amount - c.params.transferFee })]);
    expect(getAccountView(c.state, a.address).balance).toBe(0n);
    expect(c.state.burned).toBe(2n * c.params.transferFee);
  });

  it('rejects zero, self, insufficient and wrong-fee transfers', () => {
    const c = new TestChain();
    c.advanceToEpochEnd();
    const v0 = c.validatorKeys[0]!;
    const me = addressFromPubKey(v0.pubKey);
    const to = user('x').address;
    expect(codeOf(c, c.tx(v0, { type: 'transfer', to, amount: 0n }, { nonce: 0 }))).toBe('INVALID_AMOUNT');
    expect(codeOf(c, c.tx(v0, { type: 'transfer', to: me, amount: 1n }, { nonce: 0 }))).toBe('SELF_TRANSFER');
    expect(codeOf(c, c.tx(v0, { type: 'transfer', to, amount: 1_000_000n * STE }, { nonce: 0 }))).toBe('INSUFFICIENT_FUNDS');
    expect(codeOf(c, c.tx(v0, { type: 'transfer', to, amount: 1n }, { nonce: 0, fee: 0n }))).toBe('FEE_MISMATCH');
    expect(codeOf(c, c.tx(user('poor'), { type: 'transfer', to, amount: 1n }, { nonce: 0 }))).toBe('INSUFFICIENT_FUNDS');
    // non-transfer txs must have fee 0
    expect(codeOf(c, c.tx(user('y'), { type: 'register', attestation: c.attest(user('y')) }, { nonce: 0, fee: 1n }))).toBe('FEE_MISMATCH');
  });
});

describe('common checks', () => {
  it('nonce, expiry window and size', () => {
    const c = new TestChain();
    const a = user('alice');
    c.block();
    expect(codeOf(c, c.tx(a, { type: 'register', attestation: c.attest(a) }, { nonce: 1 }))).toBe('BAD_NONCE');
    expect(codeOf(c, c.tx(a, { type: 'register', attestation: c.attest(a) }, { nonce: 0, expiry: c.height }))).toBe('EXPIRED');
    expect(
      codeOf(c, c.tx(a, { type: 'register', attestation: c.attest(a) }, { nonce: 0, expiry: c.height + 1 + c.params.maxTxLifetimeBlocks + 1 })),
    ).toBe('EXPIRED');
    expect(codeOf(c, c.tx(a, { type: 'register', attestation: c.attest(a) }, { nonce: 0, expiry: c.height + 1 }))).toBe('OK');
    const big = c.tx(a, { type: 'transfer', to: a.address, amount: 1n, memo: 'x'.repeat(140) }, { nonce: 0 });
    const tiny = new TestChain({ params: { maxTxBytes: 256 } });
    expect(codeOf(tiny, big)).toBe('TOO_LARGE');
  });

  it('checkTx with pendingNonce accepts consecutive nonces', () => {
    const c = new TestChain();
    const a = user('alice');
    registerAll(c, [a]);
    const t1 = c.postTx(a, 'one');
    const t2 = c.postTx(a, 'two');
    expect(checkTx(c.state, t2).ok).toBe(false);
    expect(checkTx(c.state, t2, { pendingNonce: 2 }).ok).toBe(true);
    c.block([t1, t2]);
    expect(c.state.accounts.get(a.address)!.nonce).toBe(3);
  });

  it('applyTx failure leaves the state untouched (atomic)', () => {
    const c = new TestChain();
    const [a, b] = [user('alice'), user('bob')];
    registerAll(c, [a, b]);
    const ptx = c.postTx(a, 'p');
    c.block([ptx]);
    const before = stateRoot(c.state);
    const draft = cloneState(c.state);
    const r = applyTx(draft, c.tx(a, { type: 'vote', postId: txId(ptx.tx), dir: 1 }), { height: c.height + 1, timeMs: 0, proposer: '' });
    expect(r.ok).toBe(false);
    expect(r.error!.code).toBe('SELF_VOTE');
    expect(stateRoot(draft)).toBe(before);
  });
});

describe('rate limits', () => {
  it('posts per epoch are limited and reset at the next epoch', () => {
    const c = new TestChain({ params: { limits: { postsPerEpoch: 2 } } });
    const a = user('alice');
    registerAll(c, [a]);
    c.block([c.postTx(a, '1'), c.postTx(a, '2')]);
    expect(codeOf(c, c.postTx(a, '3'))).toBe('RATE_LIMITED');
    c.advanceToEpochEnd();
    expect(codeOf(c, c.postTx(a, '3'))).toBe('OK');
  });
});

describe('moderation', () => {
  function setup(params = {}) {
    const c = new TestChain({ params: { ...IMMEDIATE, ...params } });
    const users = ['author', 'r1', 'r2', 'r3', 'voter'].map(user);
    registerAll(c, users);
    const ptx = c.postTx(users[0]!, 'bad');
    c.block([ptx]);
    return { c, users, postId: txId(ptx.tx) };
  }

  it('oracle flag hides the post and opens a case; only oracles may flag', () => {
    const { c, users, postId } = setup();
    expect(codeOf(c, c.tx(users[1]!, { type: 'moderation_flag', postId, reason: 'spam', score: 90 }))).toBe('NOT_ORACLE');
    const r = c.block([c.tx(c.oracle, { type: 'moderation_flag', postId, reason: 'spam', score: 90 })]);
    const caseId = caseIdOf(postId, c.height);
    expect(c.state.posts.get(postId)!.status).toBe('hidden');
    expect(c.state.cases.get(caseId)).toMatchObject({ openedBy: 'oracle', aiScore: 90, status: 'open', closesHeight: c.height + 5 });
    expect(r.receipts[0]!.events.map((e) => e.type)).toEqual(['case_opened', 'post_status']);
    expect(codeOf(c, c.tx(c.oracle, { type: 'moderation_flag', postId, reason: 'spam', score: 90 }))).toBe('CASE_EXISTS');
    expect(codeOf(c, c.tx(users[1]!, { type: 'vote', postId, dir: 1 }))).toBe('POST_HIDDEN');
    expect(codeOf(c, c.tx(users[0]!, { type: 'moderation_vote', caseId, choice: 'keep' }))).toBe('AUTHOR_CANNOT_VOTE');
    // without votes (no quorum) the post is kept and visible again
    c.advanceTo(c.state.cases.get(caseId)!.closesHeight);
    expect(c.state.cases.get(caseId)).toMatchObject({ status: 'kept', resolvedHeight: c.height });
    expect(c.state.posts.get(postId)!.status).toBe('visible');
    expect(codeOf(c, c.tx(users[1]!, { type: 'moderation_vote', caseId, choice: 'keep' }))).toBe('CASE_CLOSED');
  });

  it('reports open a (non-hiding) case at the threshold', () => {
    const { c, users, postId } = setup();
    const [, r1, r2, r3] = users;
    c.block([c.tx(r1!, { type: 'report', postId, reason: 'scam' }), c.tx(r2!, { type: 'report', postId, reason: 'scam' })]);
    expect(codeOf(c, c.tx(r1!, { type: 'report', postId, reason: 'scam' }))).toBe('ALREADY_REPORTED');
    expect(c.state.posts.get(postId)!.caseId).toBeNull();
    c.block([c.tx(r3!, { type: 'report', postId, reason: 'hate' })]);
    const post = c.state.posts.get(postId)!;
    expect(post.reportCount).toBe(3);
    expect(post.status).toBe('visible');
    expect(c.state.cases.get(post.caseId!)).toMatchObject({ openedBy: 'reports', reason: 'hate', aiScore: null });
    expect(c.state.postReports.get(postId)).toEqual([r1!.address, r2!.address, r3!.address].sort());
  });

  it('a stake-weighted remove vote above quorum removes the post and costs the author reputation; voting locks the weight', () => {
    const { c, users, postId } = setup({
      moderation: { votingPeriodBlocks: 30, minVoters: 1 }, // the multi-voter rule has its own tests
      mining: { blockSubsidy: 1_000n * STE, halvingIntervalBlocks: 100_000 },
    });
    const voter = users[4]!;
    // fund the voter from a validator's mined balance
    c.advanceToEpochEnd();
    const v0 = c.validatorKeys[0]!;
    const fund = getAccountView(c.state, addressFromPubKey(v0.pubKey)).balance / 2n;
    c.block([c.tx(v0, { type: 'transfer', to: voter.address, amount: fund })]);
    expect(fund).toBeGreaterThan(c.params.moderation.quorumWeight);
    c.block([c.tx(c.oracle, { type: 'moderation_flag', postId, reason: 'nudity', score: 99 })]);
    const caseId = caseIdOf(postId, c.height);
    c.block([c.tx(voter, { type: 'moderation_vote', caseId, choice: 'remove' })]);
    const cs = c.state.cases.get(caseId)!;
    expect(cs.removeWeight).toBe(fund);
    // the voted weight is locked until the case closes: cannot be moved to vote again
    const view = getAccountView(c.state, voter.address);
    expect(view.balance).toBe(0n);
    expect(view.vesting).toEqual([{ amount: fund, unlockHeight: cs.closesHeight + 1 }]);
    expect(codeOf(c, c.tx(voter, { type: 'transfer', to: users[1]!.address, amount: 1n }))).toBe('INSUFFICIENT_FUNDS');
    expect(codeOf(c, c.tx(voter, { type: 'moderation_vote', caseId, choice: 'keep' }))).toBe('ALREADY_VOTED');
    c.advanceTo(cs.closesHeight);
    expect(c.state.cases.get(caseId)!.status).toBe('removed');
    expect(c.state.posts.get(postId)!.status).toBe('removed');
    expect(c.state.accounts.get(users[0]!.address)!.reputation).toBe(-10);
    c.block();
    expect(getAccountView(c.state, voter.address).balance).toBe(fund);
  });
});

describe('epoch rewards on chain', () => {
  it('pays scrollers, creators and validators from the pot; pot rolls over', () => {
    const c = new TestChain({ params: IMMEDIATE });
    const [a, b, d] = [user('alice'), user('bob'), user('dave')];
    registerAll(c, [a, b, d]);
    const ptx = c.postTx(a, 'good');
    c.block([ptx]);
    const postId = txId(ptx.tx);
    c.block([c.tx(b, { type: 'vote', postId, dir: 1 }), c.tx(d, { type: 'vote', postId, dir: 1 })]);
    const preview = previewEpochRewards(c.state);
    const potBefore = c.state.rewardsPool;
    const r = c.advanceToEpochEnd();
    const res = r.epochResult!;
    expect(res.epoch).toBe(0);
    expect(potBefore).toBe(mintedThrough(3, c.params));
    expect(res.pot).toBe(mintedThrough(10, c.params));
    expect(preview.pot).toBe(res.pot);
    expect(preview.paidTotal).toBe(res.paidTotal);
    expect(res.top[0]).toMatchObject({ postId, rank: 1, likes: 2 });
    const kinds = res.rewards.map((e) => `${e.kind}:${e.address === a.address ? 'a' : e.address === b.address ? 'b' : e.address === d.address ? 'd' : 'v'}`);
    expect(kinds).toContain('creator_top1:a');
    expect(kinds).toContain('creator_like:a');
    expect(kinds).toContain('spotter_top1:b');
    expect(kinds).toContain('spotter_top1:d');
    expect(kinds.filter((k) => k.startsWith('validator')).length).toBe(4);
    expect(res.rollover).toBe(res.pot! - res.paidTotal);
    expect(c.state.rewardsPool).toBe(res.rollover);
    expect(c.state.epochResults[0]).toBe(res);
    expect(c.state.validatorPoints.size).toBe(0);
    expect(c.state.accounts.get(b.address)!.reputation).toBe(1);
    const balA = getAccountView(c.state, a.address).balance;
    const balB = getAccountView(c.state, b.address).balance;
    expect(balA).toBeGreaterThan(0n);
    expect(balB).toBeGreaterThan(0n);
    expect(getAccountView(c.state, b.address).balance).toBe(getAccountView(c.state, d.address).balance);
  });

  it('with no social activity, the scroller and creator shares roll over to the next epoch', () => {
    const c = new TestChain();
    const r0 = c.advanceToEpochEnd().epochResult!;
    expect(r0.split!.scrollers.paid).toBe(0n);
    expect(r0.split!.creators.paid).toBe(0n);
    expect(r0.split!.validators.paid).toBeGreaterThan(0n);
    expect(r0.rollover).toBeGreaterThanOrEqual((r0.pot! * 85n) / 100n);
    const r1 = c.advanceToEpochEnd().epochResult!;
    expect(r1.pot).toBe(r0.rollover! + r1.minted!);
  });

  it('young accounts: rewards vest and scroller/creator points count 50%', () => {
    const c = new TestChain(); // default seniority: vest < 30 epochs, half weight < 7 epochs
    const [a, b] = [user('alice'), user('bob')];
    registerAll(c, [a, b]);
    const ptx = c.postTx(a, 'x');
    c.block([ptx]);
    c.block([c.tx(b, { type: 'vote', postId: txId(ptx.tx), dir: 1 })]);
    const res = c.advanceToEpochEnd().epochResult!;
    const bVote = res.rewards.find((e) => e.address === b.address && e.kind === 'vote')!;
    expect(bVote.weightPercent).toBe(50);
    expect(bVote.unlockHeight).toBe(10 + 7 * 10);
    const view = getAccountView(c.state, b.address);
    expect(view.balance).toBe(0n);
    expect(view.vesting.length).toBe(1);
    c.advanceTo(80);
    expect(getAccountView(c.state, b.address).balance).toBe(view.vesting[0]!.amount);
  });

  it('validators earn per included precommit signature', () => {
    const c = new TestChain();
    c.signers = [0, 1, 2]; // validator 3 never signs
    const res = c.advanceToEpochEnd().epochResult!;
    const v3 = validatorInfo(c.validatorKeys[3]!, '').address;
    expect(res.rewards.find((e) => e.address === v3)).toBeUndefined();
    const v0 = res.rewards.find((e) => e.address === validatorInfo(c.validatorKeys[0]!, '').address)!;
    expect(v0.kind).toBe('validator');
    // block 1 has no lastCommit; blocks 2..10 carry commits by validator 0 (first commit is signed by all)
    expect(v0.points).toBe(9);
  });
});

describe('blocks', () => {
  it('applyBlock never mutates its input and rejects tampering', () => {
    const c = new TestChain();
    const a = user('alice');
    c.block();
    const before = stateRoot(c.state);
    const built = buildBlock(c.state, {
      candidates: [c.registerTx(a)],
      proposer: c.proposer(),
      round: 0,
      timeMs: c.timeMs + 1000,
      lastCommit: c.lastCommit,
      evidence: [],
    });
    expect(applyBlock(c.state, built.block).ok).toBe(true);
    expect(stateRoot(c.state)).toBe(before);
    const bad = (mut: (b: typeof built.block) => void) => {
      const b = structuredClone(built.block);
      mut(b);
      return applyBlock(c.state, b);
    };
    expect(bad((b) => (b.header.stateRoot = '00'.repeat(32))).ok).toBe(false);
    expect(bad((b) => (b.header.height = 5)).ok).toBe(false);
    expect(bad((b) => (b.header.prevHash = '11'.repeat(32))).ok).toBe(false);
    expect(bad((b) => (b.header.timeMs = c.state.lastBlockTimeMs)).ok).toBe(false);
    expect(bad((b) => (b.header.chainId = 'other')).ok).toBe(false);
    expect(bad((b) => (b.header.proposer = a.address)).ok).toBe(false);
    expect(bad((b) => (b.header.validatorsHash = '22'.repeat(32))).ok).toBe(false);
    expect(bad((b) => b.txs.pop()).ok).toBe(false); // txRoot mismatch
    expect(bad((b) => (b.lastCommit = null)).ok).toBe(false);
    // a block containing an invalid tx is invalid as a whole
    const res = bad((b) => {
      b.txs[0]!.sig = '00'.repeat(64);
      b.header.txRoot = '00'.repeat(32);
    });
    expect(res.ok).toBe(false);
  });

  it('rejects forged, short or misdirected commits', () => {
    const c = new TestChain();
    const b1 = c.block().built.block;
    const make = (commit: typeof c.lastCommit) => () =>
      buildBlock(c.state, { candidates: [], proposer: c.proposer(), round: 0, timeMs: c.timeMs + 1000, lastCommit: commit, evidence: [] });
    expect(make(c.commitFor(b1, [0, 1]))).toThrow(/2\/3/);
    const forged = c.commitFor(b1);
    forged.sigs[0] = { ...forged.sigs[0]!, sig: forged.sigs[1]!.sig };
    expect(make(forged)).toThrow(/invalid/);
    const dup = c.commitFor(b1);
    dup.sigs[1] = dup.sigs[0]!;
    expect(make(dup)).toThrow(/sorted/);
    expect(make({ ...c.commitFor(b1), blockHash: '33'.repeat(32) })).toThrow();
    expect(make(c.commitFor(b1, [0, 1, 2]))).not.toThrow();
  });

  it('validator set change via governance multisig activates at effectiveHeight', () => {
    const c = new TestChain();
    c.block();
    const newSet = [0, 1, 2].map((i) => validatorInfo(c.validatorKeys[i]!, `v${i}`));
    const payload = { chainId: c.state.chainId, kind: 'validator_set_change' as const, validators: newSet, effectiveHeight: c.height + 3 };
    const g0 = c.governance[0]!;
    // one approval is not enough (threshold 2)
    expect(codeOf(c, c.tx(g0, { type: 'validator_set_change', payload, approvals: c.governanceApprovals(payload, [0]) }, { nonce: 0 }))).toBe(
      'BAD_GOVERNANCE_APPROVALS',
    );
    expect(
      codeOf(c, c.tx(g0, { type: 'validator_set_change', payload, approvals: c.governanceApprovals(payload, [0, 0]) }, { nonce: 0 })),
    ).toBe('BAD_GOVERNANCE_APPROVALS');
    expect(codeOf(c, c.tx(user('x'), { type: 'validator_set_change', payload, approvals: [] }, { nonce: 0 }))).toBe('NOT_GOVERNANCE');
    const tooSoon = { ...payload, effectiveHeight: c.height + 2 };
    expect(
      codeOf(c, c.tx(g0, { type: 'validator_set_change', payload: tooSoon, approvals: c.governanceApprovals(tooSoon, [0, 1]) }, { nonce: 0 })),
    ).toBe('INVALID_VALIDATOR_SET');
    const badSet = { ...payload, validators: [{ ...newSet[0]!, address: newSet[1]!.address }] };
    expect(
      codeOf(c, c.tx(g0, { type: 'validator_set_change', payload: badSet, approvals: c.governanceApprovals(badSet, [0, 1]) }, { nonce: 0 })),
    ).toBe('INVALID_VALIDATOR_SET');
    c.block([c.tx(g0, { type: 'validator_set_change', payload, approvals: c.governanceApprovals(payload, [1, 2]) })]);
    expect(c.state.pendingValidators?.effectiveHeight).toBe(payload.effectiveHeight);
    c.block();
    expect(c.state.validators.length).toBe(4);
    c.signers = [0, 1, 2]; // the block at effectiveHeight is committed by the new set
    const r = c.block();
    expect(c.height).toBe(payload.effectiveHeight);
    expect(r.blockEvents[0]).toEqual({ type: 'validator_set_changed', validatorsHash: validatorsHash(newSet) });
    expect(c.state.validators.map((v) => v.name)).toEqual(['v0', 'v1', 'v2']);
    expect(c.state.pendingValidators).toBeNull();
    c.block();
    c.block();
  });

  it('records valid equivocation evidence once and rejects fake evidence', async () => {
    const { sign: s, voteSigningBytes } = await import('@ste/core');
    const c = new TestChain();
    c.block();
    const k = c.validatorKeys[1]!;
    const addr = addressFromPubKey(k.pubKey);
    const vote = (hash: string) => {
      const body = { type: 'prevote' as const, height: 1, round: 0, blockHash: hash, validator: addr };
      return { ...body, sig: toHex(s(voteSigningBytes({ chainId: c.state.chainId, ...body }), k.privKey)) };
    };
    const ev = { kind: 'duplicate_vote' as const, voteA: vote('aa'.repeat(32)), voteB: vote('bb'.repeat(32)) };
    const fake = { ...ev, voteB: { ...ev.voteB, sig: ev.voteA.sig } };
    const r = c.block([], { evidence: [ev, fake, ev] });
    expect(r.built.block.evidence).toEqual([ev]);
    expect(c.state.evidence).toEqual([ev]);
    const again = c.block([], { evidence: [ev] });
    expect(again.built.block.evidence).toEqual([]);
  });
});

describe('createState', () => {
  it('rejects an invalid genesis', () => {
    const c = new TestChain();
    expect(() => createState({ ...c.genesis, rewardsPool: 1n })).toThrow();
  });
});
