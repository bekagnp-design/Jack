import { describe, expect, it } from 'vitest';
import {
  blockSubsidy,
  computeEpochRewards,
  defaultParams,
  emissionCapForEpoch,
  encode,
  isqrt,
  maxMintable,
  mergeParams,
  mintedThrough,
  rankPosts,
  STE,
  TOTAL_SUPPLY,
  wilsonLowerBoundPpm,
  type ChainParams,
  type EpochRewardInput,
  type Post,
  type PostVote,
} from '@ste/core';
import { prng } from './state-helpers.js';

function wilsonFloat(l: number, d: number): number {
  const n = l + d;
  if (n === 0) return 0;
  const z = 1.96;
  const p = l / n;
  return ((p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n)) * 1e6;
}

const hx = (n: number) => n.toString(16).padStart(64, '0');

function post(i: number, author: string, likes: number, dislikes: number, extra: Partial<Post> = {}): Post {
  return {
    id: hx(i),
    author,
    contentHash: hx(1000 + i),
    mediaRef: `srv:${hx(1000 + i)}`,
    mediaType: 'image',
    category: 'general',
    size: 1,
    height: i,
    timeMs: 0,
    epoch: 0,
    likes,
    dislikes,
    reportCount: 0,
    status: 'visible',
    caseId: null,
    ...extra,
  };
}

function votes(list: [string, 1 | -1][]): PostVote[] {
  return list.map(([voter, dir], seq) => ({ voter, dir, height: 1, seq }));
}

const P: ChainParams = mergeParams(defaultParams(), { epochLengthBlocks: 10, rewards: { bottomPercent: 34 } });

function input(over: Partial<EpochRewardInput> = {}): EpochRewardInput {
  return {
    epoch: 0,
    startHeight: 1,
    endHeight: 10,
    params: P,
    rewardsPool: 1_000n * STE,
    posts: [],
    votes: new Map(),
    joinedHeights: new Map(),
    ...over,
  };
}

describe('wilsonLowerBoundPpm', () => {
  it('matches the floating-point formula within 1 ppm', () => {
    const rnd = prng(7);
    const cases: [number, number][] = [
      [0, 0], [1, 0], [0, 1], [1, 1], [2, 0], [10, 0], [10, 10], [100, 3], [3, 100], [1_000_000, 1], [123_456, 654_321],
    ];
    for (let i = 0; i < 300; i++) cases.push([Math.floor(rnd() * 5000), Math.floor(rnd() * 5000)]);
    for (const [l, d] of cases) {
      const got = wilsonLowerBoundPpm(l, d);
      expect(Number.isSafeInteger(got)).toBe(true);
      expect(Math.abs(got - wilsonFloat(l, d)), `${l}/${d}`).toBeLessThanOrEqual(1);
    }
    expect(wilsonLowerBoundPpm(1, 0)).toBe(206_543);
    expect(wilsonLowerBoundPpm(0, 5)).toBe(0);
  });

  it('is monotonic in likes and anti-monotonic in dislikes', () => {
    for (let l = 0; l < 40; l++) {
      for (let d = 0; d < 40; d++) {
        expect(wilsonLowerBoundPpm(l + 1, d)).toBeGreaterThanOrEqual(wilsonLowerBoundPpm(l, d));
        expect(wilsonLowerBoundPpm(l, d + 1)).toBeLessThanOrEqual(wilsonLowerBoundPpm(l, d));
      }
    }
  });

  it('rejects non-integers and negatives', () => {
    expect(() => wilsonLowerBoundPpm(1.5, 0)).toThrow();
    expect(() => wilsonLowerBoundPpm(-1, 0)).toThrow();
  });

  it('isqrt is exact', () => {
    for (const n of [0n, 1n, 2n, 3n, 4n, 15n, 16n, 17n, 10n ** 40n, 10n ** 40n - 1n, 2n ** 255n]) {
      const r = isqrt(n);
      expect(r * r <= n && (r + 1n) * (r + 1n) > n).toBe(true);
    }
  });
});

describe('rankPosts', () => {
  it('orders by score, net votes, height, postId; skips hidden and under-voted posts', () => {
    const params = mergeParams(P, { rewards: { minVotesToRank: 2 } });
    const posts = [
      post(5, 'a', 3, 0, { height: 9 }),
      post(4, 'a', 3, 0, { height: 2 }),
      post(3, 'a', 3, 0, { height: 2 }),
      post(2, 'a', 10, 1),
      post(1, 'a', 1, 0), // under minVotesToRank
      post(6, 'a', 50, 0, { status: 'hidden' }),
      post(7, 'a', 50, 0, { status: 'removed' }),
    ];
    const r = rankPosts(posts, params);
    expect(r.map((x) => x.postId)).toEqual([hx(2), hx(3), hx(4), hx(5)]);
    expect(r.map((x) => x.rank)).toEqual([1, 2, 3, 4]);
  });
});

describe('emission (Proof of Taste mining)', () => {
  const d = defaultParams();
  const I = d.mining.halvingIntervalBlocks;

  it('R0 = floor(500M STE / 63,115,200 blocks) halving every 4 years of 2 s blocks', () => {
    expect(d.mining.blockSubsidy).toBe((500_000_000n * STE) / 63_115_200n);
    expect(I).toBe(4 * 365.25 * 43_200);
    expect(blockSubsidy(0, d)).toBe(0n);
    expect(blockSubsidy(1, d)).toBe(7_922_021_953n);
    expect(blockSubsidy(I, d)).toBe(7_922_021_953n);
    expect(blockSubsidy(I + 1, d)).toBe(7_922_021_953n >> 1n);
    expect(blockSubsidy(32 * I + 1, d)).toBe(1n);
    expect(blockSubsidy(33 * I + 1, d)).toBe(0n); // reaches 0 after 33 halvings
  });

  it('total ever minted stays just below the 1B cap; > 99.99999% mined within 100 years', () => {
    const max = maxMintable(d);
    expect(max).toBeLessThanOrEqual(TOTAL_SUPPLY);
    expect(max).toBeGreaterThan(999_999_999n * STE);
    expect(max).toBe(mintedThrough(40 * I, d));
    const in100y = mintedThrough(25 * I, d);
    expect((in100y * 10_000_000n) / max).toBeGreaterThanOrEqual(9_999_999n);
  });

  it('mintedThrough is the running sum of blockSubsidy', () => {
    const small = mergeParams(d, { mining: { halvingIntervalBlocks: 7 } });
    let sum = 0n;
    for (let h = 1; h <= 300; h++) {
      sum += blockSubsidy(h, small);
      expect(mintedThrough(h, small)).toBe(sum);
    }
  });

  it('daily emission of an epoch = sum of its block subsidies', () => {
    expect(emissionCapForEpoch(0, d)).toBe(43_200n * 7_922_021_953n);
    const small = mergeParams(d, { epochLengthBlocks: 10, mining: { halvingIntervalBlocks: 15 } });
    expect(emissionCapForEpoch(1, small)).toBe(5n * small.mining.blockSubsidy + 5n * (small.mining.blockSubsidy >> 1n));
  });
});

describe('computeEpochRewards', () => {
  const [A, B, C, V1, V2, V3, X, Y] = ['A', 'B', 'C', 'V1', 'V2', 'V3', 'X', 'Y'].map((s) => `ste1${s.toLowerCase()}`) as string[];
  const scenario = (over: Partial<EpochRewardInput> = {}) =>
    input({
      posts: [post(1, A!, 2, 0), post(2, B!, 1, 1), post(3, C!, 0, 2)],
      votes: new Map([
        [hx(1), votes([[V1!, 1], [V2!, 1]])],
        [hx(2), votes([[V1!, -1], [V3!, 1]])],
        [hx(3), votes([[V2!, -1], [V3!, -1]])],
      ]),
      validatorPoints: new Map([[X!, 5], [Y!, 5]]),
      ...over,
    });

  it('splits the pot 45/40/15 and pays pro rata to points', () => {
    const r = computeEpochRewards(scenario());
    expect(r.rankedCount).toBe(3);
    expect(r.bottomCutoffRank).toBe(2); // 3 - floor(3 * 34 / 100)
    expect(r.top.map((t) => t.postId)).toEqual([hx(1), hx(2), hx(3)]);
    const get = (addr: string, kind: string) => r.rewards.find((e) => e.address === addr && e.kind === kind);
    // scrollers: V1 = 2 votes + spotter#1 (1002), V2 = 2 + 1000 + 5 (1007), V3 = 2 + 5 (7): V3 liked
    // the rank-2 post, which is not net-liked (1 like, 1 dislike) -> no spotter tier for it
    const sShare = 450n * STE;
    const sTotal = 201_600n;
    expect(get(V1!, 'vote')!.amount).toBe((sShare * 200n) / sTotal);
    expect(get(V1!, 'spotter_top1')!.amount).toBe((sShare * 100_000n) / sTotal);
    expect(get(V2!, 'correct_dislike')!.amount).toBe((sShare * 500n) / sTotal);
    expect(get(V3!, 'spotter_top10')).toBeUndefined();
    expect(get(V1!, 'correct_dislike')).toBeUndefined(); // disliked rank 2: not bottom
    // creators: A = 4 + 5000, B = 2 + 500, C = 0 likes + rank 3 <= 10 -> 500
    const cTotal = 600_600n;
    expect(get(A!, 'creator_top1')!.amount).toBe((400n * STE * 500_000n) / cTotal);
    expect(get(C!, 'creator_top10')!.amount).toBe((400n * STE * 50_000n) / cTotal);
    expect(get(C!, 'creator_like')).toBeUndefined();
    // validators: 150 STE split 5:5
    expect(get(X!, 'validator')!.amount).toBe(75n * STE);
    expect(r.split!.validators).toEqual({ share: 150n * STE, weightedPoints: 1000, paid: 150n * STE });
    expect(r.split!.scrollers.weightedPoints).toBe(201_600);
    expect(r.paidTotal).toBe(r.split!.scrollers.paid + r.split!.creators.paid + r.split!.validators.paid);
    expect(r.paidTotal).toBeLessThanOrEqual(r.pot!);
    expect(r.rollover).toBe(r.pot! - r.paidTotal);
    for (const c of ['scrollers', 'creators', 'validators'] as const) {
      const s = r.split![c];
      expect(s.paid).toBeLessThanOrEqual(s.share);
      expect(s.share - s.paid).toBeLessThan(BigInt(r.rewards.length));
    }
    // canonical order
    const keys = r.rewards.map((e) => `${e.address}|${e.kind}|${e.postId ?? ''}`);
    expect(keys).toEqual([...keys].sort());
  });

  it('is deterministic regardless of input order', () => {
    const a = scenario();
    const b = scenario({
      posts: [...a.posts].reverse(),
      votes: new Map([...a.votes.entries()].reverse()),
      validatorPoints: new Map([...a.validatorPoints!.entries()].reverse()),
    });
    expect(encode(computeEpochRewards(b) as never)).toEqual(encode(computeEpochRewards(a) as never));
  });

  it('hidden or removed posts earn nothing for author and voters', () => {
    const base = scenario();
    const r = computeEpochRewards({ ...base, posts: base.posts.map((p) => (p.id === hx(1) ? { ...p, status: 'hidden' as const } : p)) });
    expect(r.rewards.some((e) => e.address === A)).toBe(false);
    expect(r.rewards.some((e) => e.postId === hx(1))).toBe(false);
    expect(r.top.map((t) => t.postId)).toEqual([hx(2), hx(3)]);
  });

  it('seniority: young accounts count 50% and vest; validators keep full weight', () => {
    const r = computeEpochRewards(scenario({ endHeight: 10, joinedHeights: new Map([[V1!, 5], [A!, 5], [X!, 5]]) }));
    const v1 = r.rewards.filter((e) => e.address === V1);
    expect(v1.every((e) => e.weightPercent === 50 && e.unlockHeight === 10 + 7 * 10)).toBe(true);
    const x = r.rewards.find((e) => e.address === X)!;
    expect(x.weightPercent).toBe(100);
    expect(x.unlockHeight).toBe(80); // young accounts' rewards vest even for validators
    const v2 = r.rewards.find((e) => e.address === V2)!;
    expect(v2.weightPercent).toBe(100);
    expect(v2.unlockHeight).toBeNull();
    const old = computeEpochRewards(scenario());
    const v1Old = old.rewards.find((e) => e.address === V1 && e.kind === 'spotter_top1')!.amount;
    expect(r.rewards.find((e) => e.address === V1 && e.kind === 'spotter_top1')!.amount).toBeLessThan(v1Old);
  });

  it('a share without points rolls over; empty epoch pays nothing', () => {
    const r = computeEpochRewards(input({ validatorPoints: new Map([[X!, 3]]) }));
    expect(r.paidTotal).toBe(150n * STE);
    expect(r.rollover).toBe(850n * STE);
    expect(r.nominalTotal).toBe(150n * STE);
    const e = computeEpochRewards(input());
    expect(e.rewards).toEqual([]);
    expect(e.rollover).toBe(1_000n * STE);
    const zero = computeEpochRewards(scenario({ rewardsPool: 0n }));
    expect(zero.rewards).toEqual([]);
    expect(zero.paidTotal).toBe(0n);
  });

  it('spotter window and tiers: only the first spotterWindow likers, top N only', () => {
    const params = mergeParams(P, { rewards: { spotterWindow: 1, topN: 1 } });
    const r = computeEpochRewards(scenario({ params }));
    expect(r.rewards.filter((e) => e.kind.startsWith('spotter')).map((e) => [e.address, e.kind])).toEqual([[V1, 'spotter_top1']]);
    expect(r.top.length).toBe(1);
    const p2 = mergeParams(P, { rewards: { topN: 1 } });
    // rank-2 post made net-liked: rank <= 10 still pays the top-10 tier even if topN is 1
    const liked2 = scenario({ params: p2, posts: [post(1, A!, 2, 0), post(2, B!, 2, 1), post(3, C!, 0, 2)] });
    liked2.votes.set(hx(2), votes([[V1!, -1], [V3!, 1], [X!, 1]]));
    expect(computeEpochRewards(liked2).rewards.some((e) => e.address === V3 && e.kind === 'spotter_top10')).toBe(true);
  });

  it('never pays more than the pot (random property)', () => {
    const rnd = prng(42);
    for (let iter = 0; iter < 60; iter++) {
      const nPosts = Math.floor(rnd() * 30);
      const users = Array.from({ length: 12 }, (_, i) => `ste1u${i}`);
      const posts: Post[] = [];
      const vm = new Map<string, PostVote[]>();
      for (let i = 0; i < nPosts; i++) {
        const author = users[Math.floor(rnd() * users.length)]!;
        const vs: [string, 1 | -1][] = users.filter((u) => u !== author && rnd() < 0.5).map((u) => [u, rnd() < 0.6 ? 1 : -1]);
        const likes = vs.filter((v) => v[1] === 1).length;
        posts.push(post(i + 1, author, likes, vs.length - likes, { status: rnd() < 0.1 ? 'hidden' : 'visible' }));
        vm.set(hx(i + 1), votes(vs));
      }
      const pot = BigInt(Math.floor(rnd() * 1e9)) * 1_000_003n;
      const r = computeEpochRewards(
        input({ rewardsPool: pot, posts, votes: vm, validatorPoints: new Map([[X!, Math.floor(rnd() * 10)]]), joinedHeights: new Map([[users[0]!, 9]]) }),
      );
      expect(r.paidTotal).toBeLessThanOrEqual(pot);
      expect(r.paidTotal).toBe(r.rewards.reduce((s, e) => s + e.amount, 0n));
      expect(r.rewards.every((e) => e.amount > 0n)).toBe(true);
    }
  });
});
