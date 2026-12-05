// OWNER: core-chain agent (buildGenesis, validateGenesis). params.ts is scaffold-owned.
//
// Proof of Taste (docs/SYSTEM.md CHANGE 5 Dec 2026): 100% mined, NO premine. Genesis holds zero
// token balances: no allocations, empty rewards pool. Validators, registrars, moderation oracles
// and governance keys are listed but own nothing. STE comes into existence only as block subsidies.
import { MAX_TOTAL_VOTING_POWER, MAX_VALIDATORS, TOTAL_SUPPLY } from '../constants.js';
import { addressFromPubKey } from '../crypto/index.js';
import { ValidationError } from '../errors.js';
import { maxMintable } from '../rewards/index.js';
import type {
  Address,
  AllocationLabel,
  ChainParamsOverrides,
  GenesisConfig,
  GovernanceConfig,
  PubKeyHex,
  ValidatorInfo,
} from '../types.js';
import { validateGenesisShape } from '../validate/index.js';
import { defaultParams, mergeParams } from './params.js';

export * from './params.js';

/**
 * SUPERSEDED by Proof of Taste (no premine): the pre-CHANGE genesis split, kept only for
 * reference/wire compatibility. buildGenesis allocates NOTHING.
 */
export const ALLOCATION_PERCENT: Readonly<Record<AllocationLabel, number>> = {
  rewards_pool: 40,
  team: 15,
  validators_ecosystem: 15,
  liquidity: 10,
  treasury_community: 15,
  partners_airdrops: 5,
};

/** Proof of Taste daily pot split in percent (scrollers / creators / validators). */
export const MINING_SPLIT_PERCENT = { scrollers: 45, creators: 40, validators: 15 } as const;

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
  /** SUPERSEDED (no premine): ignored. Kept optional so older callers still compile. */
  allocationAddresses?: Record<NonPoolAllocationLabel, Address>;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Build a Proof of Taste GenesisConfig: zero balances, no allocations, rewardsPool 0n.
 * Validators are sorted by address (canonical order). Validated before it is returned.
 */
export function buildGenesis(opts: BuildGenesisOptions): GenesisConfig {
  const genesis: GenesisConfig = {
    chainId: opts.chainId,
    genesisTimeMs: opts.genesisTimeMs,
    params: mergeParams(defaultParams(), opts.params ?? {}),
    validators: [...opts.validators].map((v) => ({ ...v })).sort((a, b) => cmp(a.address, b.address)),
    registrars: [...opts.registrars],
    moderationOracles: [...opts.moderationOracles],
    governance: { members: [...opts.governance.members], threshold: opts.governance.threshold },
    allocations: [],
    rewardsPool: 0n,
  };
  validateGenesis(genesis);
  return genesis;
}

function unique(list: readonly string[], field: string): void {
  const seen = new Set<string>();
  for (const x of list) {
    if (seen.has(x)) throw new ValidationError(field, `duplicate ${x}`);
    seen.add(x);
  }
}

/** Semantic validator-set rules shared by genesis and validator_set_change. Throws ValidationError. */
export function validateValidatorSet(validators: readonly ValidatorInfo[], field = 'validators'): void {
  if (validators.length < 1) throw new ValidationError(field, 'at least one validator');
  unique(
    validators.map((v) => v.address),
    `${field}.address`,
  );
  unique(
    validators.map((v) => v.pubKey),
    `${field}.pubKey`,
  );
  for (const [i, v] of validators.entries()) {
    let derived: string;
    try {
      derived = addressFromPubKey(v.pubKey);
    } catch {
      throw new ValidationError(`${field}[${i}].pubKey`, 'invalid public key');
    }
    if (derived !== v.address) throw new ValidationError(`${field}[${i}].address`, 'does not match pubKey');
  }
  // The consensus engine's weighted proposer schedule has one slot per unit of power: a set the
  // state accepts must be schedulable, or activating it halts every engine (and the restart).
  if (validators.length > MAX_VALIDATORS) throw new ValidationError(field, `at most ${MAX_VALIDATORS} validators`);
  let total = 0;
  for (const [i, v] of validators.entries()) {
    if (!Number.isSafeInteger(v.power) || v.power < 1) throw new ValidationError(`${field}[${i}].power`, 'must be a positive integer');
    total += v.power;
  }
  if (total > MAX_TOTAL_VOTING_POWER) throw new ValidationError(field, `total voting power must be <= ${MAX_TOTAL_VOTING_POWER}`);
}

/**
 * Throws ValidationError unless: shape and bounds (validate/ schema), Proof of Taste supply
 * (no allocations, rewardsPool 0n, everything ever mintable <= TOTAL_SUPPLY), valid unique validators
 * bound to their pubkeys, unique registrars/oracles/governance members, 1 <= threshold <= members,
 * pot split sums to 100, sane epoch/case lengths.
 */
export function validateGenesis(genesis: GenesisConfig): void {
  validateGenesisShape(genesis);
  const p = genesis.params;
  if (genesis.allocations.length !== 0) throw new ValidationError('allocations', 'Proof of Taste: no premine allowed');
  if (genesis.rewardsPool !== 0n) throw new ValidationError('rewardsPool', 'Proof of Taste: must be 0 at genesis');
  validateValidatorSet(genesis.validators);
  unique(genesis.registrars, 'registrars');
  unique(genesis.moderationOracles, 'moderationOracles');
  unique(genesis.governance.members, 'governance.members');
  if (genesis.governance.threshold > genesis.governance.members.length) {
    throw new ValidationError('governance.threshold', 'greater than the number of members');
  }
  const m = p.mining;
  if (m.scrollersPercent + m.creatorsPercent + m.validatorsPercent !== 100) {
    throw new ValidationError('params.mining', 'scrollers + creators + validators percent must be 100');
  }
  if (maxMintable(p) > TOTAL_SUPPLY) throw new ValidationError('params.mining', 'would mint more than TOTAL_SUPPLY');
  if (p.moderation.votingPeriodBlocks < 1) throw new ValidationError('params.moderation.votingPeriodBlocks', 'must be >= 1');
  if (p.rewards.topN < 1) throw new ValidationError('params.rewards.topN', 'must be >= 1');
  let power = 0;
  for (const v of genesis.validators) power += v.power;
  if (!Number.isSafeInteger(power)) throw new ValidationError('validators', 'total power overflow');
}
