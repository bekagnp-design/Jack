import { describe, expect, it } from 'vitest';
import {
  EncodingError,
  blockHash,
  decode,
  devKey,
  encode,
  formatSte,
  fromHex,
  makeTx,
  merkleRoot,
  parseAmount,
  parseSte,
  signTx,
  addressFromPubKey,
  toHex,
  toJson,
  txId,
  verifySignedTx,
  STE,
  type BlockHeader,
  type TransferTx,
} from '@ste/core';

describe('canonical encoding', () => {
  it('round-trips all value kinds', () => {
    const v = {
      n: null,
      t: true,
      f: false,
      zero: 0,
      big: Number.MAX_SAFE_INTEGER,
      neg: -5,
      b0: 0n,
      b1: 2n ** 100n,
      bn: -(2n ** 70n),
      s: 'გამარჯობა',
      bytes: new Uint8Array([1, 2, 3]),
      arr: [1, 'a', [2n]],
      obj: { z: 1, a: { y: 2 } },
    };
    expect(decode(encode(v))).toEqual(v);
  });

  it('key order does not matter; undefined fields are absent', () => {
    expect(toHex(encode({ a: 1, b: 2 }))).toBe(toHex(encode({ b: 2, a: 1 })));
    expect(toHex(encode({ a: 1, m: undefined }))).toBe(toHex(encode({ a: 1 })));
  });

  it('known vector', () => {
    // obj(2) "a"->uint 1, "b"->str "x"
    expect(toHex(encode({ b: 'x', a: 1 }))).toBe('0a0201610301016207' + '0178');
    expect(toHex(encode(300))).toBe('03ac02');
    expect(toHex(encode(1000000000n))).toBe('05043b9aca00');
  });

  it('rejects unsupported values', () => {
    for (const bad of [1.5, NaN, Infinity, 2 ** 53, undefined, () => 1, Symbol('x'), new Map(), new Date(0), [undefined]]) {
      expect(() => encode(bad), String(bad)).toThrow(EncodingError);
    }
    expect(() => encode(JSON.parse('{"__proto__": 1}'))).toThrow(EncodingError);
  });

  it('rejects non-canonical input', () => {
    const cases = [
      '0a020162030101610302', // unsorted keys
      '0a02016103010161030', // truncated
      '0a0201610301016103 02'.replace(' ', ''), // duplicate key
      '038000', // non-minimal varint
      '0400', // negative zero
      '050100', // non-minimal bigint
      '0600', // negative zero bigint
      '0301ff', // trailing bytes ... (0x03 0x01) + extra
      'ff', // unknown tag
      '0702c328', // invalid utf8
      '09ffffffff0f', // huge array count
      '0a01095f5f70726f746f5f5f00', // __proto__ key
    ];
    for (const hex of cases) expect(() => decode(fromHex(hex)), hex).toThrow();
  });

  it('decoded objects have a normal prototype', () => {
    const o = decode(encode({ a: 1 })) as Record<string, unknown>;
    expect(Object.getPrototypeOf(o)).toBe(Object.prototype);
  });
});

describe('ids and signatures', () => {
  const alice = devKey('alice');
  const bob = devKey('bob');
  const tx: TransferTx = makeTx(
    { type: 'transfer', to: addressFromPubKey(bob.pubKey), amount: 5n * STE },
    { chainId: 'ste-test-1', from: addressFromPubKey(alice.pubKey), nonce: 0, fee: STE / 100n, expiry: 100 },
  );

  it('signTx / verifySignedTx', () => {
    const stx = signTx(tx, alice.privKey);
    expect(stx.pubKey).toBe(toHex(alice.pubKey));
    expect(verifySignedTx(stx)).toBe(true);
    expect(verifySignedTx({ ...stx, tx: { ...tx, amount: 6n * STE } })).toBe(false);
    // signer must be tx.from
    expect(verifySignedTx(signTx(tx, bob.privKey))).toBe(false);
    expect(verifySignedTx({ ...stx, sig: 'xx' })).toBe(false);
  });

  it('txId is stable, 32 bytes, independent of signature, sensitive to content', () => {
    expect(txId(tx)).toMatch(/^[0-9a-f]{64}$/);
    expect(txId(tx)).toBe(txId({ ...tx }));
    expect(txId(tx)).not.toBe(txId({ ...tx, nonce: 1 }));
  });

  it('blockHash covers every header field', () => {
    const h: BlockHeader = {
      version: 1,
      chainId: 'c',
      height: 1,
      round: 0,
      timeMs: 1,
      prevHash: '00'.repeat(32),
      proposer: addressFromPubKey(alice.pubKey),
      txRoot: merkleRoot([]),
      stateRoot: '11'.repeat(32),
      validatorsHash: '22'.repeat(32),
      lastCommitHash: merkleRoot([]),
      evidenceRoot: merkleRoot([]),
    };
    const base = blockHash(h);
    for (const k of Object.keys(h) as (keyof BlockHeader)[]) {
      const changed = { ...h, [k]: typeof h[k] === 'number' ? (h[k] as number) + 1 : (h[k] as string).replace(/^./, 'f') };
      expect(blockHash(changed), k).not.toBe(base);
    }
  });

  it('merkleRoot: order-sensitive, odd counts, rejects bad leaves', () => {
    const a = '01'.repeat(32);
    const b = '02'.repeat(32);
    const c = '03'.repeat(32);
    expect(merkleRoot([a, b])).not.toBe(merkleRoot([b, a]));
    expect(merkleRoot([a, b, c])).toMatch(/^[0-9a-f]{64}$/);
    expect(merkleRoot([a])).not.toBe(a);
    expect(merkleRoot([])).not.toBe(merkleRoot([a]));
    expect(() => merkleRoot(['zz'])).toThrow();
  });
});

describe('json wire helpers', () => {
  it('toJson converts bigint/bytes, drops undefined, rejects Map', () => {
    expect(toJson({ a: 1n, b: new Uint8Array([255]), c: undefined, d: [2n] })).toEqual({ a: '1', b: 'ff', d: ['2'] });
    expect(() => toJson(new Map())).toThrow();
  });

  it('amount parsing is strict', () => {
    expect(parseAmount('0')).toBe(0n);
    expect(parseAmount('1000000000')).toBe(STE);
    for (const bad of ['', '01', '-1', '1.0', ' 1', '1e9', 1, null, '9'.repeat(31)]) expect(() => parseAmount(bad)).toThrow();
  });

  it('STE formatting / parsing', () => {
    expect(formatSte(1_500_000_000n)).toBe('1.5');
    expect(formatSte(0n)).toBe('0');
    expect(formatSte(1n)).toBe('0.000000001');
    expect(parseSte('12.5')).toBe(12_500_000_000n);
    expect(parseSte('0.000000001')).toBe(1n);
    for (const bad of ['', '.5', '1.', '1.0000000001', '-1', 'abc', '01']) expect(() => parseSte(bad)).toThrow();
  });
});
