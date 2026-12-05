// OWNER: core-chain agent (buildGenesis, validateGenesis). params.ts is scaffold-owned.
import { NotImplementedError } from '../errors.js';
import type {
  Address,
  AllocationLabel,
  ChainParamsOverrides,
  GenesisConfig,
  GovernanceConfig,
  PubKeyHex,
  ValidatorInfo,
} from '../types.js';

export * from './params.js';

/** Genesis split in percent of TOTAL_SUPPLY (docs/SYSTEM.md). Sums to 100. */
export const ALLOCATION_PERCENT: Readonly<Record<AllocationLabel, number>> = {
  rewards_pool: 40,
  team: 15,
  validators_ecosystem: 15,
  liquidity: 10,
  treasury_community: 15,
  partners_airdrops: 5,
};

export type NonPoolAllocationLabel = Exclude<AllocationLabel, 'rewards_pool'>;

export interface BuildGenesisOptions {
  chainId: string;
  genesisTimeMs: number;
  /** applied on top of defaultParams() */
  params?: ChainParamsOverrides;
  validators: ValidatorInfo[];
  registrars: PubKeyHex[];
  moderationOracles: PubKeyHex[];
  governance: GovernanceConfig;
  /** recipient account of each non-pool allocation */
  allocationAddresses: Record<NonPoolAllocationLabel, Address>;
}

/**
 * Build a GenesisConfig with the fixed 1B STE split. Team: 1-year cliff (25%) then monthly
 * (30-epoch) unlocks to 4 years, expressed as Vesting entries in heights. Everything else
 * available at genesis. Must satisfy validateGenesis.
 */
export function buildGenesis(_opts: BuildGenesisOptions): GenesisConfig {
  throw new NotImplementedError('buildGenesis');
}

/**
 * Throws ValidationError unless: chainId format, sum(allocations incl. vesting) + rewardsPool
 * == TOTAL_SUPPLY, valid unique validators (1..LIMITS.maxValidators), registrars/oracles/governance
 * pubkeys valid, 1 <= threshold <= members, params sane (all positive, percents 0..100).
 */
export function validateGenesis(_genesis: GenesisConfig): void {
  throw new NotImplementedError('validateGenesis');
}
