// End-to-end: 4 validators run the REAL consensus engine and the REAL state machine in the
// simulator for several epochs. Users register through the dev registrar, post, vote, report,
// get flagged by the dev oracle, vote in moderation cases, earn Proof of Taste rewards
// (45 / 40 / 15 split of the mined pot), wait for vesting and transfer STE (fee burned).
// After every committed block: supply invariant, minted == schedule. At the end: every
// validator holds the same state, a follower replaying the blocks gets the same root, and a
// second run with the same seed produces the same chain.
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DOMAIN,
  STE,
  addressFromPubKey,
  applyBlock,
  blockHash,
  blockSubsidy,
  createSimulator,
  createState,
  devKey,
  hashDomain,
  mintedThrough,
  previewEpochRewards,
  stateRoot,
  supplyInvariant,
  toHex,
  txId,
  utf8Encode,
  verifyCommit,
  type ChainState,
  type EpochResult,
  type Hash,
  type KeyPair,
  type SignedTx,
  type Simulator,
  type TxBody,
} from '@ste/core';

const L = 20; // blocks per epoch
const EPOCHS = 6;

interface Person {
  name: string;
  keys: KeyPair;
  address: string;
}

function person(seed: string, name: string): Person {
  const keys = devKey(`${seed}/user/${name}`);
  return { name, keys, address: addressFromPubKey(keys.pubKey) };
}

function postBody(tag: string): TxBody {
  const contentHash = hashDomain('STE/test/media', utf8Encode(tag));
  return { type: 'post', contentHash, mediaRef: `srv:${contentHash}`, mediaType: 'image', category: 'general', size: 12_345 };
}

interface ScenarioResult {
  sim: Simulator;
  epochResults: EpochResult[];
  blocksChecked: number;
  people: Record<string, Person>;
  flaggedPostEpoch2: Hash;
  removedPost: Hash;
  burnedByTransfers: bigint;
}

function runScenario(seed: string): ScenarioResult {
  const sim = createSimulator({
    seed,
    validators: 4,
    params: { epochLengthBlocks: L, seniority: { rewardVestEpochs: 2 } },
  });
  const params = sim.genesis.params;
  const epochResults: EpochResult[] = [];
  let blocksChecked = 0;
  let failure: string | null = null;

  // invariant checks after EVERY committed block (listener only reads state)
  sim.subscribe((ev) => {
    if (ev.type !== 'block') return;
    const st = sim.getState();
    const h = ev.block.header.height;
    const inv = supplyInvariant(st);
    if (!inv.ok) failure ??= `supply invariant broken at ${h}`;
    if (st.totalSupply !== mintedThrough(h, params)) failure ??= `minted != schedule at ${h}`;
    if (ev.block.header.stateRoot !== stateRoot(st)) failure ??= `header stateRoot != state at ${h}`;
    if (h > 1 && ev.block.lastCommit === null) failure ??= `missing lastCommit at ${h}`;
    blocksChecked++;
  });
  sim.subscribe((ev) => {
    if (ev.type === 'epoch_ended') {
      const r = sim.getState().epochResults[0];
      if (r && r.epoch === ev.epoch) epochResults.push(r);
    }
  });

  /** submit, require acceptance */
  const submit = (body: TxBody, who: KeyPair): SignedTx => {
    const stx = sim.dev.buildAndSign(body, who);
    const res = sim.submitTx(stx);
    if (!res.accepted) throw new Error(`${body.type} rejected: ${res.code} ${res.message ?? ''}`);
    return stx;
  };
  /** advance block by block until the mempool is empty and every tx in it was included OK */
  const settle = (): void => {
    for (let i = 0; i < 8 && sim.getMempool().length > 0; i++) sim.advanceBlocks(1);
    if (sim.getMempool().length !== 0) throw new Error('mempool did not drain');
  };
  const included = (stx: SignedTx): void => {
    const lk = sim.getTx(txId(stx.tx));
    if (!lk || !lk.receipt.ok) throw new Error(`tx ${stx.tx.type} not included`);
  };

  const names = ['alice', 'bob', 'carol', 'dave', 'erin', 'frank'];
  const people = Object.fromEntries(names.map((n) => [n, person(seed, n)])) as Record<string, Person>;
  const P = (n: string): Person => people[n] as Person;

  // ---- onboarding: phone -> registrar attestation -> register tx (dev registrar key) ---------
  const regs = names.map((n, i) => {
    const phoneHash = hashDomain(DOMAIN.phone, utf8Encode(`+99555500000${i}`));
    return submit({ type: 'register', attestation: sim.dev.attestRegistration(toHex(P(n).keys.pubKey), phoneHash) }, P(n).keys);
  });
  settle();
  regs.forEach(included);
  // the same phone again (new key) is refused already at the mempool
  {
    const mallory = person(seed, 'mallory');
    const reused = hashDomain(DOMAIN.phone, utf8Encode('+995555000000'));
    const stx = sim.dev.buildAndSign({ type: 'register', attestation: sim.dev.attestRegistration(toHex(mallory.keys.pubKey), reused) }, mallory.keys);
    const res = sim.submitTx(stx);
    if (res.accepted || res.code !== 'PHONE_ALREADY_USED') throw new Error('phone reuse was not rejected');
  }

  let flaggedPostEpoch2 = '';
  let removedPost = '';
  let burnedByTransfers = 0n;

  for (let e = 0; e < EPOCHS; e++) {
    expect(sim.getState().epoch).toBe(e);
    // ---- creators post ----
    const authors = ['alice', 'bob', 'carol'];
    const posts = authors.map((a) => submit(postBody(`${seed}/${a}/epoch${e}`), P(a).keys));
    settle();
    posts.forEach(included);
    const [pa, pb, pc] = posts.map((p) => txId(p.tx)) as [Hash, Hash, Hash];
    // ---- scrollers swipe: A loved, B mixed, C disliked ----
    const votes: SignedTx[] = [];
    for (const v of ['bob', 'carol', 'dave', 'erin', 'frank']) votes.push(submit({ type: 'vote', postId: pa, dir: 1 }, P(v).keys));
    for (const [v, dir] of [['alice', 1], ['dave', 1], ['erin', -1], ['frank', 1]] as const) votes.push(submit({ type: 'vote', postId: pb, dir }, P(v).keys));
    for (const [v, dir] of [['alice', -1], ['bob', -1], ['dave', -1], ['erin', 1]] as const) votes.push(submit({ type: 'vote', postId: pc, dir }, P(v).keys));
    settle();
    votes.forEach(included);

    if (e === 1) {
      // three reports reach reportThreshold (3): a community case opens, post stays visible
      const reps = ['dave', 'erin', 'frank'].map((r) => submit({ type: 'report', postId: pc, reason: 'spam' }, P(r).keys));
      settle();
      reps.forEach(included);
      const st = sim.getState();
      expect(st.posts.get(pc)?.status).toBe('visible');
      expect([...st.cases.values()].some((c) => c.postId === pc && c.openedBy === 'reports')).toBe(true);
    }
    if (e === 2) {
      // AI oracle flags C near the epoch end (the 5-block case is still open then): hidden at
      // epoch end, so its earnings are held by the case until the community decides
      while (sim.getHeight() < (e + 1) * L - 4) sim.advanceBlocks(1);
      const res = sim.dev.oracleFlag(pc, 'spam', 95);
      if (!res.accepted) throw new Error(`flag rejected ${res.code}`);
      settle();
      expect(sim.getState().posts.get(pc)?.status).toBe('hidden');
      flaggedPostEpoch2 = pc;
    }
    if (e === 3) {
      // validators were paid immediately (unregistered accounts count as old): they fund users
      const v0 = sim.dev.validatorKeys[0] as KeyPair;
      const v0addr = addressFromPubKey(v0.pubKey);
      const bal = sim.getState().accounts.get(v0addr)?.balance ?? 0n;
      expect(bal).toBeGreaterThan(10n * STE + 2n * params.transferFee);
      const burnedBefore = sim.getState().burned;
      const tx1 = submit({ type: 'transfer', to: P('dave').address, amount: 5n * STE, memo: 'moderation stake' }, v0);
      const tx2 = submit({ type: 'transfer', to: P('erin').address, amount: 5n * STE }, v0);
      settle();
      included(tx1);
      included(tx2);
      burnedByTransfers += sim.getState().burned - burnedBefore;
      expect(burnedByTransfers).toBe(2n * params.transferFee);
      // oracle flags B; dave + erin (>= 10 STE testParams quorum) vote remove -> removed at closesHeight
      const res = sim.dev.oracleFlag(pb, 'nudity', 80);
      if (!res.accepted) throw new Error(`flag rejected ${res.code}`);
      settle();
      const kase = [...sim.getState().cases.values()].find((c) => c.postId === pb && c.status === 'open');
      if (!kase) throw new Error('no open case for B');
      const mv = ['dave', 'erin'].map((n) => submit({ type: 'moderation_vote', caseId: kase.id, choice: 'remove' }, P(n).keys));
      // the author may not vote on her own case
      const own = sim.dev.buildAndSign({ type: 'moderation_vote', caseId: kase.id, choice: 'keep' }, P('bob').keys);
      const ownRes = sim.submitTx(own);
      if (ownRes.accepted || ownRes.code !== 'AUTHOR_CANNOT_VOTE') throw new Error('author voted on own case');
      settle();
      mv.forEach(included);
      while (sim.getHeight() < kase.closesHeight) sim.advanceBlocks(1);
      const st = sim.getState();
      expect(st.cases.get(kase.id)?.status).toBe('removed');
      expect(st.posts.get(pb)?.status).toBe('removed');
      removedPost = pb;
    }
    if (e === 5) {
      // user rewards (young accounts) vested for 2 epochs: by now alice has spendable STE
      const st = sim.getState();
      const alice = st.accounts.get(P('alice').address);
      expect(alice?.balance ?? 0n).toBeGreaterThan(0n);
      const t = submit({ type: 'transfer', to: P('frank').address, amount: 1n * STE }, P('alice').keys);
      const burnedBefore = sim.getState().burned;
      settle();
      included(t);
      burnedByTransfers += sim.getState().burned - burnedBefore;
    }

    // live estimate for the app ("1 point ~ X STE") is consistent before the epoch ends
    const preview = previewEpochRewards(sim.getState());
    expect(preview.epoch).toBe(e);
    expect(preview.paidTotal <= (preview.pot ?? 0n)).toBe(true);

    expect(sim.getHeight()).toBeLessThan((e + 1) * L); // everything happened inside the epoch
    sim.advanceToEpochEnd();
  }
  if (failure) throw new Error(failure);
  return { sim, epochResults, blocksChecked, people, flaggedPostEpoch2, removedPost, burnedByTransfers };
}

function sumBy(rs: EpochResult['rewards'], pred: (k: string) => boolean): bigint {
  return rs.filter((r) => pred(r.kind)).reduce((a, r) => a + r.amount, 0n);
}

describe('simulator integration: 4 validators, real state machine, several epochs', () => {
  let r: ScenarioResult;
  let sim: Simulator;
  let params: Simulator['genesis']['params'];
  let st: ChainState;
  const P = (n: string): Person => r.people[n] as Person;
  beforeAll(() => {
    r = runScenario('ste-integration');
    sim = r.sim;
    params = sim.genesis.params;
    st = sim.getState();
  }, 300_000);

  it('commits every epoch with real commit certificates and no fork', () => {
    expect(sim.getHeight()).toBe(EPOCHS * L);
    expect(r.blocksChecked).toBe(EPOCHS * L);
    expect(sim.safetyViolations()).toEqual([]);
    for (let h = 1; h <= sim.getHeight(); h++) {
      const commit = sim.getCommit(h)!;
      expect(commit.blockHash).toBe(blockHash(sim.getBlock(h)!.header));
      expect(verifyCommit(sim.chainId, commit, sim.genesis.validators, { height: h, blockHash: commit.blockHash })).toBe(true);
    }
  });

  it('keeps the supply invariant and the mining schedule (no premine, cap respected)', () => {
    expect(supplyInvariant(st).ok).toBe(true);
    expect(st.totalSupply).toBe(mintedThrough(sim.getHeight(), params));
    expect(st.totalSupply).toBe(BigInt(EPOCHS * L) * blockSubsidy(1, params));
    let held = 0n;
    for (const a of st.accounts.values()) held += a.balance + a.staked + a.vesting.reduce((x, v) => x + v.amount, 0n);
    expect(held + st.rewardsPool + st.burned).toBe(st.totalSupply);
    expect(st.burned).toBe(r.burnedByTransfers);
    expect(r.burnedByTransfers).toBe(3n * params.transferFee);
  });

  it('pays each epoch pot 45 / 40 / 15 pro rata to points; remainders roll over', () => {
    expect(r.epochResults.map((x) => x.epoch)).toEqual([0, 1, 2, 3, 4, 5]);
    let rollover = 0n;
    for (const er of r.epochResults) {
      const minted = BigInt(L) * blockSubsidy(1, params);
      expect(er.minted).toBe(minted);
      expect(er.pot).toBe(rollover + minted);
      const pot = er.pot!;
      const split = er.split!;
      expect(split.scrollers.share).toBe((pot * 45n) / 100n);
      expect(split.creators.share).toBe((pot * 40n) / 100n);
      expect(split.validators.share).toBe((pot * 15n) / 100n);
      for (const s of [split.scrollers, split.creators, split.validators]) {
        expect(s.paid <= s.share).toBe(true);
        expect(s.weightedPoints).toBeGreaterThan(0);
      }
      const isCreator = (k: string) => k.startsWith('creator_');
      expect(sumBy(er.rewards, (k) => k === 'validator')).toBe(split.validators.paid);
      expect(sumBy(er.rewards, isCreator)).toBe(split.creators.paid);
      expect(sumBy(er.rewards, (k) => k !== 'validator' && !isCreator(k))).toBe(split.scrollers.paid);
      expect(er.paidTotal).toBe(er.rewards.reduce((a, x) => a + x.amount, 0n));
      expect(er.rollover).toBe(pot - er.paidTotal);
      // every validator signed (no faults): all four are paid
      expect(new Set(er.rewards.filter((x) => x.kind === 'validator').map((x) => x.address)).size).toBe(4);
      rollover = er.rollover!;
    }
    expect(st.rewardsPool).toBe(rollover); // chain ends exactly at an epoch end
  });

  it('ranks the loved post #1 and applies seniority (50 % weight, vesting) to young accounts', () => {
    const e0 = r.epochResults[0]!;
    expect(e0.rankedCount).toBe(3);
    const top = e0.top[0]!;
    const topPost = st.posts.get(top.postId)!;
    expect(topPost.author).toBe(P('alice').address);
    expect(e0.rewards.some((x) => x.kind === 'creator_top1' && x.address === P('alice').address)).toBe(true);
    // early spotters of #1 (bob, carol, dave, erin, frank liked it)
    expect(e0.rewards.some((x) => x.kind === 'spotter_top1' && x.address === P('dave').address)).toBe(true);
    for (const x of e0.rewards) {
      if (x.kind === 'validator') {
        expect(x.unlockHeight).toBeNull();
        expect(x.weightPercent ?? 100).toBe(100);
      } else {
        expect(x.weightPercent).toBe(50);
        expect(x.unlockHeight).toBe(e0.endHeight + 2 * L);
      }
    }
  });

  it('moderation: a post hidden by an open case at epoch end is held in escrow (paid when kept); removed posts earn nothing', () => {
    const e2 = r.epochResults[2]!;
    expect(e2.rewards.some((x) => x.postId === r.flaggedPostEpoch2)).toBe(true);
    expect(e2.rankedCount).toBe(3);
    const kase = [...st.cases.values()].find((c) => c.postId === r.flaggedPostEpoch2 && c.openedBy === 'oracle')!;
    expect(kase.status).toBe('kept');
    expect(kase.escrow).toEqual([]);
    const e3 = r.epochResults[3]!;
    expect(e3.rewards.some((x) => x.postId === r.removedPost)).toBe(false);
    expect(st.posts.get(r.removedPost)?.status).toBe('removed');
    expect(st.accounts.get(P('bob').address)!.reputation).toBeLessThan(0);
  });

  it('every validator holds the identical state; a follower replay reproduces it', () => {
    sim.tick(5_000);
    const nodes = sim.nodes();
    const tip = sim.getHeight();
    for (const nd of nodes) {
      for (let h = 1; h <= tip; h++) expect(sim.nodeBlockHash(nd.index, h)).toBe(sim.nodeBlockHash(0, h));
    }
    const atTip = nodes.filter((nd) => nd.height === tip);
    expect(atTip.length).toBe(4);
    expect(new Set(atTip.map((nd) => nd.stateRoot))).toEqual(new Set([sim.stateRoot()]));
    for (let i = 0; i < 4; i++) expect(stateRoot(sim.nodeState(i))).toBe(sim.stateRoot());

    let replay = createState(sim.genesis);
    for (let h = 1; h <= tip; h++) {
      const res = applyBlock(replay, sim.getBlock(h)!);
      if (!res.ok) throw new Error(`replay failed at ${h}: ${res.error}`);
      replay = res.state;
    }
    expect(stateRoot(replay)).toBe(sim.stateRoot());
    expect(replay.lastBlockHash).toBe(blockHash(sim.getBlock(tip)!.header));
  });

  it('is deterministic: the same seed and script give the same chain', { timeout: 300_000 }, () => {
    const again = runScenario('ste-integration');
    const H = EPOCHS * L;
    expect(again.sim.getHeight()).toBe(H);
    for (let h = 1; h <= H; h++) expect(blockHash(again.sim.getBlock(h)!.header)).toBe(blockHash(sim.getBlock(h)!.header));
    expect(again.sim.stateRoot()).toBe(sim.getBlock(H)!.header.stateRoot);
    expect(again.epochResults).toEqual(r.epochResults);
    // a different seed gives different keys, hence a different chain
    expect(createSimulator({ seed: 'other', params: { epochLengthBlocks: L } }).genesis.validators[0]!.address).not.toBe(
      sim.genesis.validators[0]!.address,
    );
  });
});
