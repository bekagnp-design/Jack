// Regression tests for the chain-security review (Dec 2026): moderation pre-emption by reports,
// single-holder moderation capture, oracle key abuse (epoch-end flag, re-flag, rotation),
// early-spotter gaming.
import { describe, expect, it } from 'vitest';
import {
  STE,
  applyTx,
  cloneState,
  getAccountView,
  supplyInvariant,
  toHex,
  txId,
  type ChainState,
  type SignedTx,
  type TxContext,
} from '@ste/core';
import { TestChain, registerAll, user } from './state-helpers.js';

function tryTx(c: TestChain, stx: SignedTx) {
  const ctx: TxContext = { height: c.height + 1, timeMs: c.timeMs + 1000, proposer: c.proposer() };
  return applyTx(cloneState(c.state), stx, ctx);
}
function rewardsOf(state: ChainState, addr: string) {
  return state.epochResults[0]!.rewards.filter((r) => r.address === addr);
}
const sum = (l: { amount: bigint }[]) => l.reduce((s, e) => s + e.amount, 0n);
/** available + vesting */
function holdings(state: ChainState, addr: string): bigint {
  const a = getAccountView(state, addr);
  return a.balance + sum(a.vesting);
}

describe('reports cannot shield a post from the AI oracle', () => {
  it('an oracle flag escalates an open report case and hides the post; fresh reporters can reopen after "kept"', () => {
    const c = new TestChain();
    const [author, r1, r2, r3, fan, r4, r5, r6] = ['author', 'r1', 'r2', 'r3', 'fan', 'r4', 'r5', 'r6'].map(user);
    registerAll(c, [author!, r1!, r2!, r3!, fan!, r4!, r5!, r6!]);
    const p = c.postTx(author!, 'scam-content');
    const postId = txId(p.tx);
    c.block([p, ...[r1!, r2!, r3!].map((u) => c.tx(u, { type: 'report', postId, reason: 'other' }))]);
    const caseId = c.state.posts.get(postId)!.caseId!;
    expect(c.state.cases.get(caseId)!.openedBy).toBe('reports');
    expect(c.state.posts.get(postId)!.status).toBe('visible');

    const res = c.block([c.tx(c.oracle, { type: 'moderation_flag', postId, reason: 'scam', score: 99 })]);
    expect(res.receipts[0]!.events.map((e) => e.type)).toEqual(['case_escalated', 'post_status']);
    const kase = c.state.cases.get(caseId)!;
    expect(kase).toMatchObject({ openedBy: 'oracle', aiScore: 99, reason: 'scam', status: 'open' });
    expect(c.state.posts.get(postId)!.status).toBe('hidden');
    // a second flag while the oracle case is open is CASE_EXISTS (the server oracle may retry later)
    const again = c.tx(c.oracle, { type: 'moderation_flag', postId, reason: 'scam', score: 99 });
    expect(tryTx(c, again).error?.code).toBe('CASE_EXISTS');
    c.unqueue(again);
    expect(tryTx(c, c.tx(fan!, { type: 'vote', postId, dir: 1 })).error?.code).toBe('POST_HIDDEN');

    // nobody votes: the case closes "kept", the post is visible again, reports reset
    while (c.state.cases.get(caseId)!.status === 'open') c.block();
    expect(c.state.cases.get(caseId)!.status).toBe('kept');
    expect(c.state.posts.get(postId)!.status).toBe('visible');
    expect(c.state.posts.get(postId)!.reportCount).toBe(0);
    // the oracle cannot simply hide it again after the community kept it
    const reflag = c.tx(c.oracle, { type: 'moderation_flag', postId, reason: 'scam', score: 99 });
    expect(tryTx(c, reflag).error?.code).toBe('CASE_CLOSED');
    c.unqueue(reflag);
    // earlier reporters cannot report twice; 3 FRESH reporters open a new case
    const dup = c.tx(r1!, { type: 'report', postId, reason: 'other' });
    expect(tryTx(c, dup).error?.code).toBe('ALREADY_REPORTED');
    c.unqueue(dup);
    const res2 = c.block([r4!, r5!, r6!].map((u) => c.tx(u, { type: 'report', postId, reason: 'scam' })));
    expect(res2.receipts[2]!.events.some((e) => e.type === 'case_opened')).toBe(true);
    const newCase = c.state.posts.get(postId)!.caseId!;
    expect(newCase).not.toBe(caseId);
    // ...which the oracle may escalate again
    c.block([c.tx(c.oracle, { type: 'moderation_flag', postId, reason: 'scam', score: 97 })]);
    expect(c.state.posts.get(postId)!.status).toBe('hidden');
  });

  it('oracle flags are rate limited per epoch', () => {
    const c = new TestChain({ params: { limits: { oracleFlagsPerEpoch: 2 } } });
    const users = ['a', 'b', 'd'].map(user);
    registerAll(c, users);
    const posts = users.map((u, i) => c.postTx(u, `p${i}`));
    c.block(posts);
    const ids = posts.map((p) => txId(p.tx));
    c.block(ids.slice(0, 2).map((postId) => c.tx(c.oracle, { type: 'moderation_flag', postId, reason: 'spam', score: 90 })));
    const third = c.tx(c.oracle, { type: 'moderation_flag', postId: ids[2]!, reason: 'spam', score: 90 });
    expect(tryTx(c, third).error?.code).toBe('RATE_LIMITED');
  });
});

describe('one holder cannot decide moderation alone', () => {
  it('a single capped whale vote does not remove a post with the default quorum and minVoters', () => {
    const c = new TestChain({
      params: {
        moderation: { quorumWeight: 30_000n * STE, voteWeightCap: 10_000n * STE, minVoters: 3, votingPeriodBlocks: 5, reportThreshold: 3 },
        mining: { blockSubsidy: 100_000n * STE, halvingIntervalBlocks: 1000 },
      },
    });
    const [victim, whale, s1, s2, s3] = ['victim', 'whale', 's1', 's2', 's3'].map(user);
    registerAll(c, [victim!, whale!, s1!, s2!, s3!]);
    c.advanceToEpochEnd();
    const v0 = c.validatorKeys[0]!;
    const v0addr = c.state.validators.find((v) => v.pubKey === toHex(v0.pubKey))!.address;
    expect(getAccountView(c.state, v0addr).balance).toBeGreaterThan(20_000n * STE);
    c.block([c.tx(v0, { type: 'transfer', to: whale!.address, amount: 20_000n * STE })]);
    const p = c.postTx(victim!, 'good-post');
    const postId = txId(p.tx);
    c.block([p]);
    c.block([s1!, s2!, s3!].map((u) => c.tx(u, { type: 'report', postId, reason: 'spam' })));
    const caseId = c.state.posts.get(postId)!.caseId!;
    c.block([c.tx(whale!, { type: 'moderation_vote', caseId, choice: 'remove' })]);
    expect(c.state.cases.get(caseId)!.removeWeight).toBe(10_000n * STE); // capped
    while (c.state.cases.get(caseId)!.status === 'open') c.block();
    expect(c.state.cases.get(caseId)!.status).toBe('kept');
    expect(c.state.posts.get(postId)!.status).toBe('visible');
    expect(c.state.accounts.get(victim!.address)!.reputation).toBe(0);
  });

  it('zero-weight voters do not count toward minVoters', () => {
    const c = new TestChain({ params: { moderation: { minVoters: 2 } } });
    const [author, a, b] = ['author', 'a', 'b'].map(user);
    registerAll(c, [author!, a!, b!]);
    const p = c.postTx(author!, 'x');
    const postId = txId(p.tx);
    c.block([p]);
    c.block([c.tx(c.oracle, { type: 'moderation_flag', postId, reason: 'spam', score: 90 })]);
    const caseId = c.state.posts.get(postId)!.caseId!;
    c.block([a!, b!].map((u) => c.tx(u, { type: 'moderation_vote', caseId, choice: 'remove' })));
    while (c.state.cases.get(caseId)!.status === 'open') c.block();
    expect(c.state.cases.get(caseId)!.status).toBe('kept');
  });
});

describe('a flag at the epoch end cannot erase a post’s earnings', () => {
  function scenario() {
    const c = new TestChain({ params: { moderation: { quorumWeight: STE / 10n }, mining: { blockSubsidy: 100n * STE, halvingIntervalBlocks: 100_000 } } });
    const [victim, friend, a, b, d] = ['victim', 'friend', 'a', 'b', 'd'].map(user);
    registerAll(c, [victim!, friend!, a!, b!, d!]);
    const pv = c.postTx(victim!, 'victim-post');
    const pf = c.postTx(friend!, 'friend-post');
    const vid = txId(pv.tx);
    const fid = txId(pf.tx);
    c.block([pv, pf]);
    c.block([a!, b!, d!].map((u) => c.tx(u, { type: 'vote', postId: vid, dir: 1 })).concat([c.tx(a!, { type: 'vote', postId: fid, dir: 1 })]));
    const L = c.params.epochLengthBlocks;
    c.advanceTo(L - 1);
    c.block([c.tx(c.oracle, { type: 'moderation_flag', postId: vid, reason: 'other', score: 1 })]);
    expect(c.height).toBe(L);
    return { c, victim: victim!, friend: friend!, voters: [a!, b!, d!], vid, fid };
  }

  it('rewards are ranked as if visible, held by the case and paid when it ends "kept"', () => {
    const { c, victim, friend, voters, vid } = scenario();
    const res = c.state.epochResults[0]!;
    const held = res.rewards.filter((e) => e.postId === vid);
    expect(held.some((e) => e.kind === 'creator_top1' && e.address === victim.address)).toBe(true);
    expect(rewardsOf(c.state, friend.address).some((e) => e.kind === 'creator_top1')).toBe(false);
    const caseId = c.state.posts.get(vid)!.caseId!;
    expect(sum(c.state.cases.get(caseId)!.escrow)).toBe(sum(held));
    expect(holdings(c.state, victim.address)).toBe(0n);
    expect(supplyInvariant(c.state).ok).toBe(true);
    while (c.state.cases.get(caseId)!.status === 'open') c.block();
    expect(c.state.cases.get(caseId)!.status).toBe('kept');
    expect(c.state.cases.get(caseId)!.escrow).toEqual([]);
    const victimHeld = sum(held.filter((e) => e.address === victim.address));
    expect(holdings(c.state, victim.address)).toBe(victimHeld);
    expect(holdings(c.state, voters[0]!.address)).toBeGreaterThan(0n);
    expect(supplyInvariant(c.state).ok).toBe(true);
  });

  it('held rewards go back to the pot when the case ends "removed"', () => {
    const { c, victim, voters, vid } = scenario();
    const caseId = c.state.posts.get(vid)!.caseId!;
    const escrow = sum(c.state.cases.get(caseId)!.escrow);
    expect(escrow).toBeGreaterThan(0n);
    // testParams: quorum 10 STE, minVoters 2; the voters earned vote rewards above
    expect(voters.every((u) => holdings(c.state, u.address) > 0n)).toBe(true);
    const poolBefore = c.state.rewardsPool;
    c.block(voters.map((u) => c.tx(u, { type: 'moderation_vote', caseId, choice: 'remove' })));
    const kase = c.state.cases.get(caseId)!;
    expect(kase.removeWeight).toBeGreaterThanOrEqual(c.params.moderation.quorumWeight);
    while (c.state.cases.get(caseId)!.status === 'open') c.block();
    expect(c.state.cases.get(caseId)!.status).toBe('removed');
    expect(c.state.rewardsPool).toBeGreaterThanOrEqual(poolBefore + escrow);
    expect(holdings(c.state, victim.address)).toBe(0n);
    expect(supplyInvariant(c.state).ok).toBe(true);
  });
});

describe('governance can rotate registrar and oracle keys', () => {
  it('keys_change with enough approvals replaces the lists; the old oracle is refused; replays expire', () => {
    const c = new TestChain();
    const [author] = ['author'].map(user);
    registerAll(c, [author!]);
    const p = c.postTx(author!, 'x');
    c.block([p]);
    const newOracle = user('new-oracle');
    const payload = {
      chainId: c.state.chainId,
      kind: 'keys_change' as const,
      registrars: [toHex(c.registrar.pubKey)],
      moderationOracles: [newOracle.pubKey],
      expiresHeight: c.height + 5,
    };
    const g0 = c.governance[0]!;
    const weak = c.tx(g0, { type: 'keys_change', payload, approvals: c.governanceApprovals(payload, [1]) });
    expect(tryTx(c, weak).error?.code).toBe('BAD_GOVERNANCE_APPROVALS');
    c.unqueue(weak);
    const res = c.block([c.tx(g0, { type: 'keys_change', payload, approvals: c.governanceApprovals(payload, [0, 2]) })]);
    expect(res.receipts[0]!.events).toEqual([{ type: 'keys_changed', registrars: 1, moderationOracles: 1 }]);
    expect(c.state.moderationOracles).toEqual([newOracle.pubKey]);
    const old = c.tx(c.oracle, { type: 'moderation_flag', postId: txId(p.tx), reason: 'spam', score: 90 });
    expect(tryTx(c, old).error?.code).toBe('NOT_ORACLE');
    c.unqueue(old);
    // the same approvals cannot be replayed after expiresHeight
    c.advanceTo(payload.expiresHeight);
    const replay = c.tx(g0, { type: 'keys_change', payload, approvals: c.governanceApprovals(payload, [0, 2]) });
    expect(tryTx(c, replay).error?.code).toBe('EXPIRED');
  });
});

describe('early-spotter gaming', () => {
  it('a bot that likes every post earns less than a curator who liked only the winner', () => {
    const c = new TestChain();
    const creators = [0, 1, 2, 3, 4].map((i) => user(`creator${i}`));
    const crowd = [0, 1, 2, 3, 4, 5].map((i) => user(`crowd${i}`));
    const bot = user('bot');
    const curator = user('curator');
    registerAll(c, [...creators, ...crowd, bot, curator]);
    const posts = creators.map((u, i) => c.postTx(u, `p${i}`));
    const ids = posts.map((p) => txId(p.tx));
    c.block(posts);
    c.block([...ids.map((id) => c.tx(bot, { type: 'vote', postId: id, dir: 1 })), c.tx(curator, { type: 'vote', postId: ids[0]!, dir: 1 })]);
    const crowdTxs: SignedTx[] = [];
    for (const u of crowd) {
      crowdTxs.push(c.tx(u, { type: 'vote', postId: ids[0]!, dir: 1 }));
      for (const id of ids.slice(1)) crowdTxs.push(c.tx(u, { type: 'vote', postId: id, dir: -1 }));
    }
    c.block(crowdTxs);
    c.advanceToEpochEnd();
    const res = c.state.epochResults[0]!;
    const worst = res.top[res.top.length - 1]!;
    const botR = rewardsOf(c.state, bot.address);
    const curR = rewardsOf(c.state, curator.address);
    // no spotter reward on a net-disliked, bottom-ranked post
    expect(botR.some((e) => e.postId === worst.postId && e.kind.startsWith('spotter'))).toBe(false);
    expect(sum(botR)).toBeLessThan(sum(curR));
    // the bot's spotter#1 is scaled by its hit rate (1 hit / 5 likes)
    expect(botR.find((e) => e.kind === 'spotter_top1')!.points).toBe(c.params.mining.points.spotterTop1 / 5);
    expect(curR.find((e) => e.kind === 'spotter_top1')!.points).toBe(c.params.mining.points.spotterTop1);
  });
});
