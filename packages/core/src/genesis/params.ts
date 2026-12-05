// FROZEN CONTRACT + IMPLEMENTATION (scaffold). Default chain parameters and epoch math.
// Values follow docs/SYSTEM.md. Change values only with a "Contract changes" note.
import { STE } from '../constants.js';
import type { ChainParams, ChainParamsOverrides, Epoch, Height } from '../types.js';

/** Production-like parameters (2 s blocks, 1-day epochs). */
export function defaultParams(): ChainParams {
  return {
    blockTimeMs: 2000,
    epochLengthBlocks: 43_200,
    epochsPerYear: 365,
    transferFee: STE / 100n, // 0.01 STE, burned
    maxTxLifetimeBlocks: 600,
    maxTxBytes: 4096,
    maxBlockTxs: 2000,
    maxMediaBytes: 50 * 1024 * 1024,
    attestationTtlBlocks: 300,
    maxClockDriftMs: 10_000,
    stakingEnabled: false,
    epochResultsKept: 30,
    limits: { votesPerEpoch: 500, postsPerEpoch: 20, reportsPerEpoch: 20, moderationVotesPerEpoch: 100 },
    rewards: {
      vote: 1n * STE,
      spotterTop100: 20n * STE,
      spotterTop10: 200n * STE,
      spotterTop1: 1_000n * STE,
      correctDislike: 5n * STE,
      creatorPerLike: 2n * STE,
      creatorTop10: 500n * STE,
      creatorTop1: 5_000n * STE,
      welcomeBonus: 1_000n * STE,
      spotterWindow: 100,
      bottomPercent: 20,
      topN: 100,
      minVotesToRank: 1,
      year1EmissionBudget: 200_000_000n * STE,
    },
    seniority: {
      vestIfYoungerThanEpochs: 30,
      rewardVestEpochs: 7,
      welcomeVestEpochs: 7,
      youngAccountEpochs: 7,
      youngWeightPercent: 50,
    },
    moderation: {
      votingPeriodBlocks: 43_200,
      reportThreshold: 5,
      quorumWeight: 10_000n * STE,
      voteWeightCap: 10_000n * STE,
      rulesHash: '0'.repeat(64),
    },
  };
}

/** Small epochs for tests, the simulator and the app demo mode (10-block epochs, 5-block cases). */
export function testParams(): ChainParams {
  return mergeParams(defaultParams(), {
    blockTimeMs: 1000,
    epochLengthBlocks: 10,
    epochsPerYear: 4,
    maxTxLifetimeBlocks: 50,
    attestationTtlBlocks: 20,
    moderation: { votingPeriodBlocks: 5, reportThreshold: 3, quorumWeight: 1_000n * STE },
  });
}

/** Deep-merge overrides (one level of nesting) into params. Returns a new object. */
export function mergeParams(base: ChainParams, o: ChainParamsOverrides = {}): ChainParams {
  return {
    ...base,
    ...(o as Partial<ChainParams>),
    limits: { ...base.limits, ...(o.limits ?? {}) },
    rewards: { ...base.rewards, ...(o.rewards ?? {}) },
    seniority: { ...base.seniority, ...(o.seniority ?? {}) },
    moderation: { ...base.moderation, ...(o.moderation ?? {}) },
  };
}

/** Epoch of a block height. Heights 1..L are epoch 0; height 0 (genesis) is epoch 0. */
export function epochOf(height: Height, epochLengthBlocks: number): Epoch {
  if (height <= 0) return 0;
  return Math.floor((height - 1) / epochLengthBlocks);
}

export function epochStartHeight(epoch: Epoch, epochLengthBlocks: number): Height {
  return epoch * epochLengthBlocks + 1;
}

export function epochEndHeight(epoch: Epoch, epochLengthBlocks: number): Height {
  return (epoch + 1) * epochLengthBlocks;
}

/** True if `height` is the last block of its epoch (endEpoch runs after it). */
export function isEpochEnd(height: Height, epochLengthBlocks: number): boolean {
  return height > 0 && height % epochLengthBlocks === 0;
}
