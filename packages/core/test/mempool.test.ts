import { describe, expect, it } from 'vitest';
import {
  Mempool,
  addressFromPubKey,
  devKey,
  signTx,
  txId,
  type CheckTxResult,
  type KeyPair,
  type SignedTx,
  type Tx,
} from '@ste/core';

const CHAIN = 'ste-test-1';
const alice = devKey('mp/alice');
const bob = devKey('mp/bob');
const carol = devKey('mp/carol');

function transfer(k: KeyPair, nonce: number, amount = 1n): SignedTx {
  const tx: Tx = {
    type: 'transfer',
    chainId: CHAIN,
    from: addressFromPubKey(k.pubKey),
    nonce,
    fee: 10n,
    expiry: 100,
    to: addressFromPubKey(carol.pubKey),
    amount,
  };
  return signTx(tx, k.privKey);
}

/** a fake ledger: account nonces, and a set of "poisoned" tx ids */
function ledger(nonces: Record<string, number> = {}) {
  const bad = new Set<string>();
  const check = (stx: SignedTx, pending: number | undefined): CheckTxResult => {
    const id = txId(stx.tx);
    if (bad.has(id)) return { ok: false, txId: id, code: 'EXPIRED', message: 'expired' };
    const expected = pending ?? nonces[stx.tx.from] ?? 0;
    if (stx.tx.nonce !== expected) return { ok: false, txId: id, code: 'BAD_NONCE', message: `expected ${expected}` };
    return { ok: true, txId: id };
  };
  return { nonces, bad, check };
}

describe('Mempool', () => {
  it('accepts consecutive nonces per sender and reaps in arrival order', () => {
    const mp = new Mempool();
    const l = ledger();
    const a0 = transfer(alice, 0);
    const b0 = transfer(bob, 0);
    const a1 = transfer(alice, 1);
    expect(mp.add(a0, l.check)).toEqual({ accepted: true, txId: txId(a0.tx) });
    expect(mp.add(b0, l.check).accepted).toBe(true);
    expect(mp.pendingNonce(addressFromPubKey(alice.pubKey))).toBe(1);
    expect(mp.add(a1, l.check).accepted).toBe(true);
    expect(mp.add(transfer(alice, 3), l.check)).toMatchObject({ accepted: false, code: 'BAD_NONCE' });
    expect(mp.size).toBe(3);
    expect(mp.reap(10)).toEqual([a0, b0, a1]);
    expect(mp.reap(2)).toEqual([a0, b0]);
    expect(mp.has(txId(b0.tx))).toBe(true);
  });

  it('rejects duplicates, enforces global and per-sender caps', () => {
    const mp = new Mempool({ maxTxs: 3, maxPerSender: 2 });
    const l = ledger();
    expect(mp.add(transfer(alice, 0), l.check).accepted).toBe(true);
    expect(mp.add(transfer(alice, 0), l.check)).toMatchObject({ accepted: false, code: 'DUPLICATE_TX' });
    expect(mp.add(transfer(alice, 1), l.check).accepted).toBe(true);
    expect(mp.add(transfer(alice, 2), l.check)).toMatchObject({ accepted: false, code: 'MEMPOOL_FULL' });
    expect(mp.add(transfer(bob, 0), l.check).accepted).toBe(true);
    expect(mp.add(transfer(carol, 0), l.check)).toMatchObject({ accepted: false, code: 'MEMPOOL_FULL' });
    expect(() => new Mempool({ maxTxs: 0 })).toThrow();
    expect(() => new Mempool({ maxPerSender: 1.5 })).toThrow();
  });

  it('never throws on a throwing checker or an unencodable tx', () => {
    const mp = new Mempool();
    const boom = () => {
      throw new Error('boom');
    };
    expect(mp.add(transfer(alice, 0), boom)).toMatchObject({ accepted: false, code: 'MALFORMED' });
    const weird = { tx: { ...transfer(alice, 0).tx, amount: 1.5 }, pubKey: '', sig: '' } as unknown as SignedTx;
    expect(mp.add(weird, ledger().check)).toMatchObject({ accepted: false, code: 'MALFORMED', txId: null });
    expect(mp.size).toBe(0);
  });

  it('removeIncluded + recheck after a commit: included gone, broken nonce chains dropped', () => {
    const mp = new Mempool();
    const l = ledger();
    const a0 = transfer(alice, 0);
    const a1 = transfer(alice, 1);
    const a2 = transfer(alice, 2);
    const b0 = transfer(bob, 0);
    const b1 = transfer(bob, 1);
    for (const t of [a0, b0, a1, b1, a2]) expect(mp.add(t, l.check).accepted).toBe(true);
    // block includes a0 and b0
    mp.removeIncluded([a0, b0]);
    l.nonces[a0.tx.from] = 1;
    l.nonces[b0.tx.from] = 1;
    // a1 expired meanwhile -> a2 can no longer follow
    l.bad.add(txId(a1.tx));
    const dropped = mp.recheck(l.check);
    expect(dropped.map((d) => d.code)).toEqual(['EXPIRED', 'BAD_NONCE']);
    expect(dropped.map((d) => d.txId)).toEqual([txId(a1.tx), txId(a2.tx)]);
    expect(mp.reap(10)).toEqual([b1]);
    expect(mp.pendingNonce(a0.tx.from)).toBeUndefined();
    expect(mp.pendingNonce(b0.tx.from)).toBe(2);
    mp.clear();
    expect(mp.size).toBe(0);
  });
});
