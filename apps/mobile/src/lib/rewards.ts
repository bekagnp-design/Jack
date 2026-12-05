// Reward views for the app (pure, unit tested): live day estimate from previewEpochRewards, the points table
// from chain params, and vesting schedule.
import type { ChainParams, EpochResult, PointParams, RewardKind } from '@ste/core';
import { stePerPoint } from './format';

export interface ShareView {
  percent: number;
  share: bigint;
  weightedPoints: number;
  /** base units per full-weight point, null when nobody has points yet */
  perPoint: bigint | null;
}

export interface DaySummary {
  pot: bigint;
  scrollers: ShareView;
  creators: ShareView;
  validators: ShareView;
  my: { points: number; estimate: bigint; entries: number };
}

export function summarizeDay(r: EpochResult, params: Pick<ChainParams, 'mining'>, address: string | null): DaySummary {
  const pot = r.pot ?? r.cap;
  const mk = (s: { share: bigint; weightedPoints: number } | undefined, percent: number): ShareView => {
    const share = s?.share ?? (pot * BigInt(percent)) / 100n;
    const weightedPoints = s?.weightedPoints ?? 0;
    return { percent, share, weightedPoints, perPoint: stePerPoint(share, weightedPoints) };
  };
  let points = 0;
  let estimate = 0n;
  let entries = 0;
  if (address) {
    for (const e of r.rewards) {
      if (e.address !== address) continue;
      entries++;
      estimate += e.amount;
      points += e.points ?? 0;
    }
  }
  return {
    pot,
    scrollers: mk(r.split?.scrollers, params.mining.scrollersPercent),
    creators: mk(r.split?.creators, params.mining.creatorsPercent),
    validators: mk(r.split?.validators, params.mining.validatorsPercent),
    my: { points, estimate, entries },
  };
}

export interface PointRow {
  key: string;
  points: number;
  group: 'scrollers' | 'creators' | 'validators';
}

/** The SYSTEM.md points table, from the chain's own params (so the app never disagrees with the chain). */
export function pointsTable(p: { mining: { points: PointParams } }): PointRow[] {
  const x = p.mining.points;
  return [
    { key: 'rewards.r.vote', points: x.vote, group: 'scrollers' },
    { key: 'rewards.r.spot100', points: x.spotterTop100, group: 'scrollers' },
    { key: 'rewards.r.spot10', points: x.spotterTop10, group: 'scrollers' },
    { key: 'rewards.r.spot1', points: x.spotterTop1, group: 'scrollers' },
    { key: 'rewards.r.dislike', points: x.correctDislike, group: 'scrollers' },
    { key: 'rewards.r.like', points: x.creatorPerLike, group: 'creators' },
    { key: 'rewards.r.top10', points: x.creatorTop10, group: 'creators' },
    { key: 'rewards.r.top1', points: x.creatorTop1, group: 'creators' },
    { key: 'rewards.r.validator', points: x.validatorPerSig, group: 'validators' },
  ];
}

export interface VestingRow {
  amount: bigint;
  unlockHeight: number;
  /** estimated ms until unlock */
  etaMs: number;
}

export function vestingSchedule(vesting: { amount: string | bigint; unlockHeight: number }[], height: number, blockTimeMs: number): VestingRow[] {
  return vesting
    .filter((v) => v.unlockHeight > height)
    .map((v) => ({ amount: BigInt(v.amount), unlockHeight: v.unlockHeight, etaMs: (v.unlockHeight - height) * blockTimeMs }))
    .sort((a, b) => a.unlockHeight - b.unlockHeight);
}

export const SCROLLER_KINDS: RewardKind[] = ['vote', 'spotter_top100', 'spotter_top10', 'spotter_top1', 'correct_dislike'];

export interface SeniorityView {
  /** % of the normal weight my scroller/creator points count with right now */
  weightPercent: number;
  /** height from which my points count fully (null when they already do) */
  fullFromHeight: number | null;
  blocksLeft: number;
}

/**
 * New accounts: points count `youngWeightPercent`% for the first `youngAccountEpochs` days (the chain
 * measures age at the end of the day; this is the estimate for today). null = not registered.
 */
export function seniorityView(
  joinedHeight: number | null | undefined,
  height: number,
  p: { epochLengthBlocks: number; seniority: { youngAccountEpochs: number; youngWeightPercent: number } },
): SeniorityView | null {
  if (joinedHeight === null || joinedHeight === undefined) return null;
  const full = joinedHeight + p.seniority.youngAccountEpochs * p.epochLengthBlocks;
  if (height >= full || p.seniority.youngWeightPercent >= 100) return { weightPercent: 100, fullFromHeight: null, blocksLeft: 0 };
  return { weightPercent: p.seniority.youngWeightPercent, fullFromHeight: full, blocksLeft: full - height };
}
