// OWNER: core-chain agent. Pure, deterministic reward math (bigint + integer only).
//
// Proof of Taste (docs/SYSTEM.md, CHANGE 5 Dec 2026): every block mints a subsidy into the
// current epoch's pot; at epoch end the pot is split 45% scrollers / 40% creators /
// 15% validators and each share is paid pro rata to points. Shares without points and all
// integer-division remainders roll over into the next epoch (nothing lost, nothing extra minted).
import { ValidationError } from '../errors.js';
import { epochEndHeight, epochStartHeight } from '../genesis/params.js';
import type {
  Address,
  Amount,
  ChainParams,
  Epoch,
  EpochResult,
  EpochRewardInput,
  Hash,
  Height,
  Post,
  PotShare,
  RankedPost,
  RewardEntry,
  RewardKind,
} from '../types.js';

// ---------------------------------------------------------------------------
// integer helpers
// ---------------------------------------------------------------------------

/** Exact floor division of non-negative safe integers. */
export function idiv(a: number, b: number): number {
  return (a - (a % b)) / b;
}

/** floor(sqrt(n)) for bigint n >= 0 (Newton iteration). */
export function isqrt(n: bigint): bigint {
  if (n < 0n) throw new RangeError('isqrt of negative');
  if (n < 2n) return n;
  let x = 1n << BigInt((n.toString(2).length >> 1) + 1);
  for (;;) {
    const y = (x + n / x) >> 1n;
    if (y >= x) return x;
    x = y;
  }
}

function assertCount(n: number, field: string): void {
  if (!Number.isSafeInteger(n) || n < 0) throw new ValidationError(field, 'must be a non-negative safe integer');
}

// ---------------------------------------------------------------------------
// ranking
// ---------------------------------------------------------------------------

const K = 1_000_000_000n;

/**
 * Wilson score lower bound with z = 1.96, in parts per million, integer floor.
 * LB = (l + z^2/2 - z*sqrt(l*d/n + z^2/4)) / (n + z^2), computed scaled by 10^4 with bigint
 * fixed point (K = 10^9) and an integer sqrt. likes = dislikes = 0 -> 0.
 */
export function wilsonLowerBoundPpm(likes: number, dislikes: number): number {
  assertCount(likes, 'likes');
  assertCount(dislikes, 'dislikes');
  const l = BigInt(likes);
  const d = BigInt(dislikes);
  const n = l + d;
  if (n === 0n) return 0;
  // sqrt(X) * K where X = l*d/n + 0.9604
  const t = isqrt(((l * d * 10_000n + 9_604n * n) * K * K) / (10_000n * n));
  // numerator * 10^4 * K: (10^4 l + 19208) K - 19600 t   (19208 = z^2/2 * 10^4, 19600 = z * 10^4)
  const num = (10_000n * l + 19_208n) * K - 19_600n * t;
  if (num <= 0n) return 0;
  const den = (10_000n * n + 38_416n) * K; // (n + z^2) * 10^4 * K
  const ppm = (num * 1_000_000n) / den;
  return Number(ppm > 1_000_000n ? 1_000_000n : ppm);
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Rank eligible posts (status 'visible' at epoch end, likes+dislikes >= minVotesToRank).
 * Order: scorePpm desc, then (likes - dislikes) desc, then height asc, then postId asc.
 * Returns ALL eligible posts with 1-based ranks.
 */
export function rankPosts(posts: readonly Post[], params: ChainParams): RankedPost[] {
  const eligible = posts
    .filter((p) => p.status === 'visible' && p.likes + p.dislikes >= params.rewards.minVotesToRank)
    .map((p) => ({ p, score: wilsonLowerBoundPpm(p.likes, p.dislikes) }));
  eligible.sort(
    (a, b) =>
      b.score - a.score ||
      b.p.likes - b.p.dislikes - (a.p.likes - a.p.dislikes) ||
      a.p.height - b.p.height ||
      cmpStr(a.p.id, b.p.id),
  );
  return eligible.map(({ p, score }, i) => ({
    postId: p.id,
    author: p.author,
    rank: i + 1,
    scorePpm: score,
    likes: p.likes,
    dislikes: p.dislikes,
  }));
}

// ---------------------------------------------------------------------------
// emission ("mining")
// ---------------------------------------------------------------------------

/** Subsidy minted by block `height` (>= 1): blockSubsidy >> floor((height-1) / halvingIntervalBlocks). */
export function blockSubsidy(height: Height, params: ChainParams): Amount {
  if (!Number.isSafeInteger(height) || height < 1) return 0n;
  const halvings = idiv(height - 1, params.mining.halvingIntervalBlocks);
  if (halvings >= 256) return 0n;
  return params.mining.blockSubsidy >> BigInt(halvings);
}

/** Sum of block subsidies of heights 1..height (closed form over halving periods). */
export function mintedThrough(height: Height, params: ChainParams): Amount {
  if (!Number.isSafeInteger(height) || height < 1) return 0n;
  const interval = params.mining.halvingIntervalBlocks;
  let remaining = height;
  let total = 0n;
  for (let i = 0; remaining > 0 && i < 256; i++) {
    const s = params.mining.blockSubsidy >> BigInt(i);
    if (s === 0n) break;
    const n = remaining < interval ? remaining : interval;
    total += BigInt(n) * s;
    remaining -= n;
  }
  return total;
}

/** Everything that will ever be minted with these params (must be <= TOTAL_SUPPLY). */
export function maxMintable(params: ChainParams): Amount {
  const interval = BigInt(params.mining.halvingIntervalBlocks);
  let total = 0n;
  for (let i = 0; i < 256; i++) {
    const s = params.mining.blockSubsidy >> BigInt(i);
    if (s === 0n) break;
    total += interval * s;
  }
  return total;
}

/**
 * Proof of Taste: the total subsidy minted by the blocks of `epoch` (the "daily emission").
 * (The pre-CHANGE yearly-budget cap is superseded; the name is kept for the contract.)
 */
export function emissionCapForEpoch(epoch: Epoch, params: ChainParams): Amount {
  const L = params.epochLengthBlocks;
  return mintedThrough(epochEndHeight(epoch, L), params) - mintedThrough(epochStartHeight(epoch, L) - 1, params);
}

// ---------------------------------------------------------------------------
// epoch payout
// ---------------------------------------------------------------------------

type Category = 'scrollers' | 'creators' | 'validators';

const CATEGORY_OF: Record<RewardKind, Category> = {
  welcome: 'scrollers', // never produced by computeEpochRewards
  vote: 'scrollers',
  spotter_top100: 'scrollers',
  spotter_top10: 'scrollers',
  spotter_top1: 'scrollers',
  correct_dislike: 'scrollers',
  creator_like: 'creators',
  creator_top10: 'creators',
  creator_top1: 'creators',
  validator: 'validators',
};

interface PointEntry {
  address: Address;
  kind: RewardKind;
  postId: Hash | null;
  points: bigint;
}

/** Canonical reward order: address asc, kind asc, postId asc (null first). */
export function compareRewardEntries(
  a: { address: Address; kind: RewardKind; postId: Hash | null },
  b: { address: Address; kind: RewardKind; postId: Hash | null },
): number {
  return (
    cmpStr(a.address, b.address) ||
    cmpStr(a.kind, b.kind) ||
    (a.postId === b.postId ? 0 : a.postId === null ? -1 : b.postId === null ? 1 : cmpStr(a.postId, b.postId))
  );
}

/**
 * Spotter bonuses only for posts in the top half of the epoch's ranking (and net-liked). With few
 * ranked posts an absolute "top 100" would otherwise reward liking anything (review F4, Dec 2026).
 */
export const SPOTTER_TOP_PERCENT = 50;

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
function toSafeNumber(n: bigint): number {
  return Number(n > MAX_SAFE ? MAX_SAFE : n);
}

/**
 * The epoch payout (Proof of Taste). Pure; all integer/bigint math.
 * - pot = input.rewardsPool (rollover + minted this epoch)
 * - shares: scrollers/creators/validators = floor(pot * percent / 100)
 * - points (only posts 'visible' at epoch end earn, for author AND voters):
 *   scroller: `points.vote` per vote (aggregated per address); early spotter (liked, seq < spotterWindow)
 *   on rank 1 / <=10 / <=topN (highest tier only, per post) - only on posts in the top
 *   SPOTTER_TOP_PERCENT% of the ranking with more likes than dislikes, and each spotter entry is
 *   scaled by the voter's hit rate (spotter hits / likes given this epoch), so "like everything"
 *   earns little; correct dislike on a post ranked in the
 *   bottom `bottomPercent`% (aggregated per address);
 *   creator: creatorPerLike * likes, plus creatorTop1 (rank 1) or creatorTop10 (rank <= 10), per post;
 *   validator: validatorPerSig * included precommit signatures.
 * - seniority: scroller and creator points of accounts younger than youngAccountEpochs count
 *   youngWeightPercent%; rewards of accounts younger than vestIfYoungerThanEpochs vest rewardVestEpochs.
 *   Unregistered recipients (validators) count as old.
 * - amount = floor(share * points * weight / sum(points * weight)); zero entries dropped; a share with
 *   no points pays nothing; every unpaid base unit stays in the pool (rollover).
 */
export function computeEpochRewards(input: EpochRewardInput): EpochResult {
  const { epoch, startHeight, endHeight, params, rewardsPool: pot } = input;
  if (pot < 0n) throw new ValidationError('rewardsPool', 'negative pool');
  const L = params.epochLengthBlocks;
  const pts = params.mining.points;
  const rw = params.rewards;
  const sen = params.seniority;

  const posts = input.posts.filter((p) => p.epoch === epoch).sort((a, b) => cmpStr(a.id, b.id));
  const ranked = rankPosts(posts, params);
  const rankOf = new Map<Hash, number>();
  for (const r of ranked) rankOf.set(r.postId, r.rank);
  const rankedCount = ranked.length;
  const bottomCutoffRank = rankedCount - idiv(rankedCount * rw.bottomPercent, 100);

  const spotterCutoffRank = Math.max(1, idiv(rankedCount * SPOTTER_TOP_PERCENT + 99, 100));

  const acc = new Map<string, PointEntry>();
  // points are multiplied in bigint: params allow up to 1e9 points per action
  const add = (address: Address, kind: RewardKind, postId: Hash | null, perUnit: number | bigint, units = 1): void => {
    const points = BigInt(perUnit) * BigInt(units);
    if (points <= 0n) return;
    const key = `${address}|${kind}|${postId ?? ''}`;
    const e = acc.get(key);
    if (e) e.points += points;
    else acc.set(key, { address, kind, postId, points });
  };

  // likes given per voter this epoch (any post of the epoch) -> spotter hit rate
  const likesGiven = new Map<Address, number>();
  for (const post of posts) for (const v of input.votes.get(post.id) ?? []) if (v.dir === 1) likesGiven.set(v.voter, (likesGiven.get(v.voter) ?? 0) + 1);
  const spotters: { voter: Address; kind: RewardKind; postId: Hash; points: number }[] = [];
  const hits = new Map<Address, number>();

  for (const post of posts) {
    if (post.status !== 'visible') continue;
    const rank = rankOf.get(post.id) ?? null;
    const spotterOk = rank !== null && rank <= spotterCutoffRank && post.likes > post.dislikes;
    for (const v of input.votes.get(post.id) ?? []) {
      add(v.voter, 'vote', null, pts.vote);
      if (v.dir === 1 && v.seq < rw.spotterWindow && spotterOk) {
        let tier: { kind: RewardKind; points: number } | null = null;
        if (rank === 1) tier = { kind: 'spotter_top1', points: pts.spotterTop1 };
        else if (rank <= 10) tier = { kind: 'spotter_top10', points: pts.spotterTop10 };
        else if (rank <= rw.topN) tier = { kind: 'spotter_top100', points: pts.spotterTop100 };
        if (tier) {
          spotters.push({ voter: v.voter, kind: tier.kind, postId: post.id, points: tier.points });
          hits.set(v.voter, (hits.get(v.voter) ?? 0) + 1);
        }
      }
      if (v.dir === -1 && rank !== null && rank > bottomCutoffRank) add(v.voter, 'correct_dislike', null, pts.correctDislike);
    }
    add(post.author, 'creator_like', post.id, pts.creatorPerLike, post.likes);
    if (rank === 1) add(post.author, 'creator_top1', post.id, pts.creatorTop1);
    else if (rank !== null && rank <= 10) add(post.author, 'creator_top10', post.id, pts.creatorTop10);
  }
  // spotter points scaled by hit rate = hits / likes given (integer floor)
  for (const s of spotters) {
    const h = BigInt(hits.get(s.voter) ?? 0);
    const l = BigInt(Math.max(1, likesGiven.get(s.voter) ?? 1));
    add(s.voter, s.kind, s.postId, (BigInt(s.points) * h) / l);
  }
  const vps = [...(input.validatorPoints ?? new Map<Address, number>()).entries()].sort((a, b) => cmpStr(a[0], b[0]));
  for (const [address, sigs] of vps) add(address, 'validator', null, pts.validatorPerSig, sigs);

  // seniority + per-category weighted totals
  const youngBlocks = sen.youngAccountEpochs * L;
  const vestBlocks = sen.vestIfYoungerThanEpochs * L;
  const entries = [...acc.values()].sort(compareRewardEntries).map((e) => {
    const joined = input.joinedHeights.get(e.address);
    const age = joined === undefined ? Number.MAX_SAFE_INTEGER : endHeight - joined;
    const cat = CATEGORY_OF[e.kind];
    const weightPercent = cat !== 'validators' && age < youngBlocks ? sen.youngWeightPercent : 100;
    const unlockHeight = age < vestBlocks ? endHeight + sen.rewardVestEpochs * L : null;
    return { ...e, cat, weightPercent, weighted: e.points * BigInt(weightPercent), unlockHeight };
  });

  const m = params.mining;
  const share: Record<Category, Amount> = {
    scrollers: (pot * BigInt(m.scrollersPercent)) / 100n,
    creators: (pot * BigInt(m.creatorsPercent)) / 100n,
    validators: (pot * BigInt(m.validatorsPercent)) / 100n,
  };
  const totalW: Record<Category, bigint> = { scrollers: 0n, creators: 0n, validators: 0n };
  for (const e of entries) totalW[e.cat] += e.weighted;
  const paid: Record<Category, Amount> = { scrollers: 0n, creators: 0n, validators: 0n };

  const rewards: RewardEntry[] = [];
  for (const e of entries) {
    const tw = totalW[e.cat];
    if (tw === 0n) continue;
    const amount = (share[e.cat] * e.weighted) / tw;
    if (amount === 0n) continue;
    paid[e.cat] += amount;
    rewards.push({
      address: e.address,
      kind: e.kind,
      amount,
      postId: e.postId,
      unlockHeight: e.unlockHeight,
      points: toSafeNumber(e.points),
      weightPercent: e.weightPercent,
    });
  }
  const paidTotal = paid.scrollers + paid.creators + paid.validators;
  if (paidTotal > pot) throw new Error('reward invariant violated: paid more than the pot');
  let nominalTotal = 0n;
  for (const c of ['scrollers', 'creators', 'validators'] as const) if (totalW[c] > 0n) nominalTotal += share[c];
  const shareOf = (c: Category): PotShare => ({ share: share[c], weightedPoints: toSafeNumber(totalW[c]), paid: paid[c] });

  return {
    epoch,
    startHeight,
    endHeight,
    rankedCount,
    top: ranked.slice(0, rw.topN),
    bottomCutoffRank,
    nominalTotal,
    cap: pot,
    paidTotal,
    rewards,
    pot,
    minted: input.minted ?? emissionCapForEpoch(epoch, params),
    rollover: pot - paidTotal,
    split: { scrollers: shareOf('scrollers'), creators: shareOf('creators'), validators: shareOf('validators') },
  };
}
