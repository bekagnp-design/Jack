// OWNER: core-chain agent. Pure, deterministic reward math (bigint + integer only).
import { NotImplementedError } from '../errors.js';
import type { Amount, ChainParams, Epoch, EpochResult, EpochRewardInput, Post, RankedPost } from '../types.js';

/**
 * Wilson score lower bound with z = 1.96, in parts per million, integer floor.
 * Computed with bigint fixed-point and integer sqrt (no floats). likes = dislikes = 0 -> 0.
 */
export function wilsonLowerBoundPpm(_likes: number, _dislikes: number): number {
  throw new NotImplementedError('wilsonLowerBoundPpm');
}

/**
 * Rank eligible posts (status 'visible' at epoch end, likes+dislikes >= minVotesToRank).
 * Order: scorePpm desc, then (likes - dislikes) desc, then height asc, then postId asc.
 * Returns ALL eligible posts with 1-based ranks.
 */
export function rankPosts(_posts: readonly Post[], _params: ChainParams): RankedPost[] {
  throw new NotImplementedError('rankPosts');
}

/**
 * Daily emission cap for `epoch`: year = floor(epoch / epochsPerYear);
 * cap = (year1EmissionBudget >> year) / epochsPerYear (bigint floor). Pool limit applied by caller.
 */
export function emissionCapForEpoch(_epoch: Epoch, _params: ChainParams): Amount {
  throw new NotImplementedError('emissionCapForEpoch');
}

/**
 * The epoch payout. Rules (docs/SYSTEM.md, docs/ARCHITECTURE.md "Reward rules"):
 * - only posts with status 'visible' at epoch end earn anything (author AND their voters)
 * - each counted vote: rewards.vote to the voter
 * - early spotter: liked AND seq < spotterWindow; post rank 1 / <=10 / <=topN -> top1/top10/top100 (highest only)
 * - correct dislike: disliked a post with rank > bottomCutoffRank
 *   (bottomCutoffRank = rankedCount - floor(rankedCount * bottomPercent / 100))
 * - creator: creatorPerLike * likes; plus creatorTop1 (rank 1) or creatorTop10 (rank <= 10)
 * - seniority weight: account age (endHeight - joinedHeight) < youngAccountEpochs*L -> amount * youngWeightPercent / 100
 * - cap = min(emissionCapForEpoch, rewardsPool); if nominal > cap every entry is scaled
 *   amount * cap / nominal (floor); dust stays in the pool
 * - vesting: age < vestIfYoungerThanEpochs*L -> unlockHeight = endHeight + rewardVestEpochs*L, else null
 * - zero-amount entries are dropped; entries sorted (address, kind, postId)
 */
export function computeEpochRewards(_input: EpochRewardInput): EpochResult {
  throw new NotImplementedError('computeEpochRewards');
}

