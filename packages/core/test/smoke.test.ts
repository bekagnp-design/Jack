import { describe, expect, it } from 'vitest';
import * as core from '@ste/core';

describe('@ste/core smoke', () => {
  it('exports the frozen constants', () => {
    expect(core.STE).toBe(1_000_000_000n);
    expect(core.TOTAL_SUPPLY).toBe(1_000_000_000n * 1_000_000_000n);
    expect(core.STE_TICKER).toBe('STE');
  });

  it('allocation percents sum to 100', () => {
    const sum = Object.values(core.ALLOCATION_PERCENT).reduce((a, b) => a + b, 0);
    expect(sum).toBe(100);
  });

  it('exports every contract function', () => {
    const names = [
      'keygen', 'sign', 'verify', 'sha256', 'hashDomain', 'addressFromPubKey', 'isValidAddress',
      'encode', 'decode', 'txId', 'blockHash', 'signTx', 'verifySignedTx', 'merkleRoot', 'toJson',
      'createState', 'cloneState', 'applyTx', 'checkTx', 'applyBlock', 'buildBlock', 'endEpoch', 'stateRoot',
      'computeEpochRewards', 'wilsonLowerBoundPpm', 'emissionCapForEpoch', 'rankPosts',
      'buildGenesis', 'validateGenesis', 'defaultParams', 'testParams',
      'parseSignedTx', 'parseBlock', 'parseConsensusMessage',
      'createEngine', 'verifyCommit', 'proposerFor', 'quorumPower',
      'createSimulator', 'createRpcHandler', 'createRpcClient', 'httpTransport', 'wsTransport', 'inProcessTransport',
    ] as const;
    for (const n of names) expect(typeof (core as Record<string, unknown>)[n], n).toBe('function');
  });

  it('quorum and proposer rotation', () => {
    const vs = [0, 1, 2, 3].map((i) => {
      const k = core.devKey(`smoke/v${i}`);
      return { address: core.addressFromPubKey(k.pubKey), pubKey: core.toHex(k.pubKey), power: 1, name: `v${i}` };
    });
    expect(core.quorumPower(vs)).toBe(3);
    expect(core.quorumPower(vs.slice(0, 3))).toBe(3);
    expect(core.quorumPower(vs.slice(0, 1))).toBe(1);
    const sorted = [...vs].sort((a, b) => (a.address < b.address ? -1 : 1));
    expect(core.proposerFor(1, 0, vs).address).toBe(sorted[1]!.address);
    expect(core.proposerFor(1, 3, vs).address).toBe(sorted[0]!.address);
  });

  it('epoch math', () => {
    expect(core.epochOf(0, 10)).toBe(0);
    expect(core.epochOf(1, 10)).toBe(0);
    expect(core.epochOf(10, 10)).toBe(0);
    expect(core.epochOf(11, 10)).toBe(1);
    expect(core.epochStartHeight(1, 10)).toBe(11);
    expect(core.epochEndHeight(1, 10)).toBe(20);
    expect(core.isEpochEnd(20, 10)).toBe(true);
    expect(core.isEpochEnd(0, 10)).toBe(false);
  });

  it('params: defaults follow SYSTEM.md, test params override deeply', () => {
    const d = core.defaultParams();
    expect(d.epochLengthBlocks).toBe(43_200);
    expect(d.rewards.welcomeBonus).toBe(0n); // Proof of Taste: no welcome bonus
    expect(d.mining.blockSubsidy).toBe(7_922_021_953n);
    expect(d.rewards.year1EmissionBudget).toBe(200_000_000n * core.STE);
    expect(d.stakingEnabled).toBe(false);
    const t = core.testParams();
    expect(t.epochLengthBlocks).toBe(10);
    expect(t.moderation.votingPeriodBlocks).toBe(5);
    expect(t.moderation.voteWeightCap).toBe(d.moderation.voteWeightCap);
    expect(core.encode(core.defaultParams())).toEqual(core.encode(d)); // fresh object each call
  });

  it('unimplemented modules throw NotImplementedError (until their owners land)', () => {
    try {
      core.createSimulator();
    } catch (e) {
      expect(e).toBeInstanceOf(core.NotImplementedError);
    }
  });
});
