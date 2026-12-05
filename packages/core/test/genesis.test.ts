import { describe, expect, it } from 'vitest';
import {
  buildGenesis,
  createState,
  defaultParams,
  genesisHash,
  maxMintable,
  MINING_SPLIT_PERCENT,
  STE,
  testParams,
  TOTAL_SUPPLY,
  validateGenesis,
  ValidationError,
  type GenesisConfig,
} from '@ste/core';
import { TestChain, user, validatorInfo } from './state-helpers.js';

function base(): GenesisConfig {
  return new TestChain().genesis;
}

function invalid(g: GenesisConfig, re?: RegExp): void {
  expect(() => validateGenesis(g)).toThrow(ValidationError);
  if (re) expect(() => validateGenesis(g)).toThrow(re);
}

describe('buildGenesis (Proof of Taste: no premine)', () => {
  it('has zero balances, no allocations and an empty pool', () => {
    const g = base();
    expect(g.allocations).toEqual([]);
    expect(g.rewardsPool).toBe(0n);
    expect(g.validators.map((v) => v.address)).toEqual([...g.validators.map((v) => v.address)].sort());
    const s = createState(g);
    expect(s.totalSupply).toBe(0n);
    expect(s.genesisHash).toBe(genesisHash(g));
  });

  it('default and test params pass validation; the split is 45/40/15', () => {
    for (const params of [defaultParams(), testParams()]) {
      validateGenesis({ ...base(), params });
      expect(maxMintable(params)).toBeLessThanOrEqual(TOTAL_SUPPLY);
    }
    const m = defaultParams().mining;
    expect([m.scrollersPercent, m.creatorsPercent, m.validatorsPercent]).toEqual([45, 40, 15]);
    expect(MINING_SPLIT_PERCENT).toEqual({ scrollers: 45, creators: 40, validators: 15 });
    expect(defaultParams().rewards.welcomeBonus).toBe(0n);
  });

  it('ignores legacy allocation addresses', () => {
    const t = new TestChain();
    const g = buildGenesis({
      chainId: 'ste-x',
      genesisTimeMs: 1,
      validators: t.genesis.validators,
      registrars: [],
      moderationOracles: [],
      governance: t.genesis.governance,
      allocationAddresses: { team: user('t').address, validators_ecosystem: user('v').address, liquidity: user('l').address, treasury_community: user('c').address, partners_airdrops: user('p').address },
    });
    expect(g.allocations).toEqual([]);
  });
});

describe('validateGenesis', () => {
  it('rejects any premine', () => {
    const g = base();
    invalid({ ...g, rewardsPool: 1n }, /rewardsPool/);
    invalid({ ...g, allocations: [{ label: 'team', address: user('t').address, amount: 1n, vesting: [] }] }, /premine/);
  });

  it('rejects params that could mint more than the cap or mis-split the pot', () => {
    const g = base();
    invalid({ ...g, params: { ...g.params, mining: { ...g.params.mining, blockSubsidy: 1_000_000n * STE } } }, /TOTAL_SUPPLY/);
    invalid({ ...g, params: { ...g.params, mining: { ...g.params.mining, creatorsPercent: 41 } } }, /100/);
    invalid({ ...g, params: { ...g.params, epochLengthBlocks: 0 } });
    invalid({ ...g, params: { ...g.params, moderation: { ...g.params.moderation, rulesHash: 'zz' } } });
    invalid({ ...g, params: { ...g.params, transferFee: -1n } });
  });

  it('rejects bad validator sets, duplicate keys and thresholds', () => {
    const g = base();
    const v = g.validators;
    invalid({ ...g, validators: [] });
    invalid({ ...g, validators: [v[0]!, v[0]!] }, /duplicate/);
    invalid({ ...g, validators: [{ ...v[0]!, address: v[1]!.address }, v[1]!] });
    invalid({ ...g, validators: [{ ...v[0]!, power: 0 }] });
    invalid({ ...g, validators: [{ ...v[0]!, name: 'x'.repeat(65) }] });
    invalid({ ...g, registrars: [g.registrars[0]!, g.registrars[0]!] }, /duplicate/);
    invalid({ ...g, governance: { members: g.governance.members, threshold: 4 } }, /threshold/);
    invalid({ ...g, governance: { members: g.governance.members, threshold: 0 } });
    invalid({ ...g, governance: { members: [], threshold: 1 } });
    invalid({ ...g, chainId: 'UPPER' });
    invalid({ ...g, genesisTimeMs: 1.5 });
    invalid({ ...g, extra: 1 } as GenesisConfig);
    validateGenesis({ ...g, validators: [validatorInfo(new TestChain().validatorKeys[0]!, 'solo')] });
  });
});
