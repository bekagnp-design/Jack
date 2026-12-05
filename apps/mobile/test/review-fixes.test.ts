// Regressions for the Dec 2026 app review: fail-closed device auth, honest connection state,
// action-specific registration messages, wallet views, seniority weight, reported posts.
import { STE } from '@ste/core';
import { describe, expect, it } from 'vitest';
import { connectionLine, connectionState, connectionTone, displayHost, OFFLINE_AFTER_FAILURES } from '@/lib/connection';
import { mergeQueue } from '@/lib/feedQueue';
import { registrationGate } from '@/lib/gate';
import { en } from '@/lib/i18n/en';
import { hasKey } from '@/lib/i18n';
import { ka } from '@/lib/i18n/ka';
import { seniorityView } from '@/lib/rewards';
import { confirmWithDevice, unlockNeedsAppAuth, type AuthResult } from '@/lib/wallet/authPolicy';
import { balanceText, groupHistory, nextUnlock } from '@/lib/walletView';
import type { TxLookupJson } from '@/lib/chain/types';

const dev = (r: AuthResult | Error, hasLock: boolean | Error) => ({
  authenticate: async () => {
    if (r instanceof Error) throw r;
    return r;
  },
  deviceHasLock: async () => {
    if (hasLock instanceof Error) throw hasLock;
    return hasLock;
  },
});

describe('device auth fails closed', () => {
  it('success passes; cancel / failure stop', async () => {
    expect(await confirmWithDevice(dev({ ok: true, method: 'biometric' }, true), 'p', 'c')).toBe(true);
    expect(await confirmWithDevice(dev({ ok: false, reason: 'cancelled' }, true), 'p', 'c')).toBe(false);
    expect(await confirmWithDevice(dev({ ok: false, reason: 'failed' }, false), 'p', 'c')).toBe(false);
  });
  it('"unavailable" passes only on a device with no lock at all', async () => {
    expect(await confirmWithDevice(dev({ ok: false, reason: 'unavailable' }, false), 'p', 'c')).toBe(true);
    expect(await confirmWithDevice(dev({ ok: false, reason: 'unavailable' }, true), 'p', 'c')).toBe(false);
    // the auth API erroring, or the lock check erroring, is not a pass
    expect(await confirmWithDevice(dev(new Error('boom'), true), 'p', 'c')).toBe(false);
    expect(await confirmWithDevice(dev({ ok: false, reason: 'unavailable' }, new Error('?')), 'p', 'c')).toBe(false);
  });
  it('a plain keystore key needs an app-level prompt before unlocking; biometric keystore asks by itself', () => {
    expect(unlockNeedsAppAuth('keystore', false)).toBe(true);
    expect(unlockNeedsAppAuth('biometric-keystore', false)).toBe(false);
    expect(unlockNeedsAppAuth('keystore', true)).toBe(false);
  });
});

describe('connection state', () => {
  it('REAL mode is never "live" (green) before a chainInfo answer, and goes offline after failed polls', () => {
    expect(connectionState({ mode: 'real', ready: false, hasInfo: false, failures: 0 })).toBe('connecting');
    expect(connectionTone('connecting')).not.toBe('ok');
    expect(connectionState({ mode: 'real', ready: true, hasInfo: true, failures: 0 })).toBe('live');
    expect(connectionTone('live')).toBe('ok');
    expect(connectionState({ mode: 'real', ready: true, hasInfo: true, failures: OFFLINE_AFTER_FAILURES })).toBe('offline');
    expect(connectionTone('offline')).toBe('danger');
    expect(connectionState({ mode: 'real', ready: false, hasInfo: false, failures: OFFLINE_AFTER_FAILURES - 1 })).toBe('connecting');
  });
  it('REAL mode has its own status lines (no "demo network" text)', () => {
    expect(connectionLine('live', 'real')).toBe('welcome.chainLiveReal');
    expect(connectionLine('connecting', 'real')).toBe('welcome.connecting');
    expect(connectionLine('offline', 'real')).toBe('net.offline');
    expect(connectionLine('starting', 'demo')).toBe('welcome.chainStarting');
    expect(ka['welcome.connecting']).not.toMatch(/დემო/);
    expect(en['welcome.connecting']).not.toMatch(/demo/i);
    expect(displayHost('http://node.example:8000/rpc')).toBe('node.example:8000');
    expect(displayHost('not a url')).toBe('not a url');
  });
});

describe('registration gate', () => {
  it('says "not loaded" before the account loaded, and names the action otherwise', () => {
    expect(registrationGate(null, 'post')).toBe('gate.notLoaded');
    expect(registrationGate(undefined, 'vote')).toBe('gate.notLoaded');
    for (const a of ['post', 'report', 'moderate', 'vote'] as const) {
      const k = registrationGate({ registered: false }, a)!;
      expect(k).toBe(`gate.notRegistered.${a}`);
      expect(hasKey(k)).toBe(true);
      expect(ka[k]).not.toBe(ka['feed.notRegistered']);
    }
    expect(registrationGate({ registered: true }, 'post')).toBeNull();
  });
});

describe('wallet views', () => {
  it('balances are "—" until loaded, never a fake 0', () => {
    expect(balanceText(null)).toBe('—');
    expect(balanceText(undefined)).toBe('—');
    expect(balanceText('0')).toBe('0');
    expect(balanceText(3n * STE)).toBe('3');
  });
  it('next vesting unlock: earliest future entry, same-height entries summed', () => {
    const v = [
      { amount: String(2n * STE), unlockHeight: 50 },
      { amount: String(1n * STE), unlockHeight: 300 },
      { amount: String(4n * STE), unlockHeight: 200 },
      { amount: String(5n * STE), unlockHeight: 200 },
    ];
    expect(nextUnlock(v, 100)).toEqual({ amount: 9n * STE, unlockHeight: 200, blocksLeft: 100 });
    expect(nextUnlock(v, 300)).toBeNull();
    expect(nextUnlock(undefined, 1)).toBeNull();
  });
  it('runs of social txs collapse into one row; transfers stay separate', () => {
    const me = 'ste1me';
    const tx = (id: string, body: Record<string, unknown>) => ({ txId: id, height: 1, timeMs: 0, stx: { tx: body } }) as unknown as TxLookupJson;
    const like = (id: string) => tx(id, { type: 'vote', dir: 1, from: me });
    const xfer = (id: string) => tx(id, { type: 'transfer', from: me, to: 'ste1x', amount: '1', fee: '1' });
    const h = groupHistory([like('a'), like('b'), like('c'), xfer('d'), like('e'), tx('f', { type: 'report', from: me })], me);
    expect(h.map((x) => (x.kind === 'group' ? `g${x.count}` : x.x.txId))).toEqual(['g3', 'd', 'e', 'f']);
  });
});

describe('seniority weight shown to new accounts', () => {
  const p = { epochLengthBlocks: 100, seniority: { youngAccountEpochs: 7, youngWeightPercent: 50 } };
  it('50% for the first 7 days, then full weight', () => {
    expect(seniorityView(10, 110, p)).toEqual({ weightPercent: 50, fullFromHeight: 710, blocksLeft: 600 });
    expect(seniorityView(10, 710, p)).toEqual({ weightPercent: 100, fullFromHeight: null, blocksLeft: 0 });
    expect(seniorityView(null, 5, p)).toBeNull();
  });
  it('the rate line explains that it is per full-weight point and moves during the day', () => {
    expect(en['rewards.perPoint']).toMatch(/full-weight/);
    expect(en['rewards.youngWeight']).toContain('{pct}');
    expect(ka['rewards.youngWeight']).toContain('{pct}');
  });
});

describe('reported posts leave the feed', () => {
  it('even the top card is dropped once it is excluded', () => {
    const p = (id: string) => ({ id, author: 'ste1a' });
    const q = [p('top'), p('b')];
    expect(mergeQueue(q, [p('top'), p('b'), p('c')], 'ste1me', new Set(['top'])).map((x) => x.id)).toEqual(['b', 'c']);
  });
});
