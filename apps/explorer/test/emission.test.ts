import { describe, expect, it } from 'vitest';
import { BLOCK_SUBSIDY_R0, HALVING_INTERVAL_BLOCKS, STE, TOTAL_SUPPLY, defaultParams, maxMintable, mergeParams, mintedThrough, validateGenesis, buildGenesis, devKey, addressFromPubKey, toHex } from '@ste/core';
import { blocksPerDay, blocksPerYear, emissionEras, emissionParamsFromJson, maxMinted, mintedAt, subsidyAt, yearlySchedule } from '../src/emission.js';
import { SPEC_BLOCK_SUBSIDY, SPEC_HALVING_INTERVAL_BLOCKS } from '../src/demo/engine.js';

const spec = { blockSubsidy: SPEC_BLOCK_SUBSIDY, halvingIntervalBlocks: SPEC_HALVING_INTERVAL_BLOCKS, blockTimeMs: 2000 };

describe('emission math (explorer) agrees with core', () => {
  it('mintedAt == core mintedThrough for the core defaults and the spec params', () => {
    const coreDefault = defaultParams();
    const coreSpec = mergeParams(defaultParams(), { mining: { blockSubsidy: SPEC_BLOCK_SUBSIDY, halvingIntervalBlocks: SPEC_HALVING_INTERVAL_BLOCKS } });
    const ep1 = { blockSubsidy: BLOCK_SUBSIDY_R0, halvingIntervalBlocks: HALVING_INTERVAL_BLOCKS, blockTimeMs: 2000 };
    for (const h of [0, 1, 2, 43_200, 63_115_199, 63_115_200, 63_115_201, 157_788_000, 157_788_001, 1_000_000_000, 5_000_000_000]) {
      expect(mintedAt(h, ep1)).toBe(mintedThrough(h, coreDefault));
      expect(mintedAt(h, spec)).toBe(mintedThrough(h, coreSpec));
    }
    expect(maxMinted(ep1)).toBe(maxMintable(coreDefault));
    expect(maxMinted(spec)).toBe(maxMintable(coreSpec));
  });

  it('spec schedule (SYSTEM.md): R0, half in 10 years, ~99.9% in 100 years, < cap', () => {
    expect(SPEC_BLOCK_SUBSIDY).toBe((500_000_000n * STE) / BigInt(SPEC_HALVING_INTERVAL_BLOCKS));
    expect(blocksPerYear(spec)).toBe(15_778_800);
    expect(blocksPerDay(spec)).toBe(43_200);
    expect(SPEC_HALVING_INTERVAL_BLOCKS).toBe(10 * blocksPerYear(spec));
    const total = maxMinted(spec);
    expect(total).toBeLessThan(TOTAL_SUPPLY);
    expect(total / STE).toBe(999_999_997n);
    const years = yearlySchedule(spec, 100);
    expect(years).toHaveLength(100);
    expect(years[9]!.cumulative).toBe(mintedAt(SPEC_HALVING_INTERVAL_BLOCKS, spec));
    expect(years[9]!.cumulative / STE).toBe(499_999_999n);
    const at100 = years[99]!.cumulative;
    expect(at100 * 1000n / TOTAL_SUPPLY).toBe(999n); // 99.9 %
    // day-1 emission ~ 136,900 STE
    expect((subsidyAt(1, spec) * 43_200n) / STE).toBe(136_892n);
    // eras: subsidy halves exactly, cumulative is monotone
    const eras = emissionEras(spec, 40);
    expect(eras.length).toBe(32);
    for (let i = 1; i < eras.length; i++) {
      expect(eras[i]!.perBlock).toBe(eras[i - 1]!.perBlock >> 1n);
      expect(eras[i]!.cumulative).toBeGreaterThan(eras[i - 1]!.cumulative);
    }
    expect(eras[eras.length - 1]!.cumulative).toBe(total);
    expect(eras[0]!.endYear).toBeCloseTo(10, 6);
  });

  it('a genesis with the spec params is accepted by core validateGenesis (no premine, under the cap)', () => {
    const v = devKey('t/validator/0');
    const g = buildGenesis({
      chainId: 'ste-spec-1',
      genesisTimeMs: 1_800_000_000_000,
      params: mergeParams(defaultParams(), { mining: { blockSubsidy: SPEC_BLOCK_SUBSIDY, halvingIntervalBlocks: SPEC_HALVING_INTERVAL_BLOCKS } }),
      validators: [{ address: addressFromPubKey(v.pubKey), pubKey: toHex(v.pubKey), power: 1, name: 'v0' }],
      registrars: [toHex(devKey('t/registrar').pubKey)],
      moderationOracles: [toHex(devKey('t/oracle').pubKey)],
      governance: { members: [toHex(devKey('t/gov').pubKey)], threshold: 1 },
    });
    expect(() => validateGenesis(g)).not.toThrow();
  });

  it('reads params from JSON safely', () => {
    expect(emissionParamsFromJson({ blockTimeMs: 2000, mining: { blockSubsidy: '3168808781', halvingIntervalBlocks: 157_788_000 } })).toEqual(spec);
    expect(emissionParamsFromJson({ blockTimeMs: 2000, mining: { blockSubsidy: '-1', halvingIntervalBlocks: 1 } })).toBeNull();
    expect(emissionParamsFromJson({ blockTimeMs: 0, mining: { blockSubsidy: '1', halvingIntervalBlocks: 1 } })).toBeNull();
    expect(emissionParamsFromJson({ blockTimeMs: 2000, mining: { blockSubsidy: '1', halvingIntervalBlocks: 0 } })).toBeNull();
    expect(subsidyAt(0, spec)).toBe(0n);
    expect(mintedAt(-5, spec)).toBe(0n);
  });
});
