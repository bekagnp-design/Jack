import { describe, expect, it } from 'vitest';
import {
  addressFromPubKey,
  decodeAddress,
  devKey,
  fromHex,
  hashDomain,
  isValidAddress,
  keygen,
  sha256,
  sign,
  toHex,
  utf8Encode,
  verify,
  verifyHex,
} from '@ste/core';

describe('crypto', () => {
  it('sha256 known vector', () => {
    expect(toHex(sha256(utf8Encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('RFC 8032 test 1 (empty message)', () => {
    const sk = fromHex('9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60');
    const pk = keygen(sk).pubKey;
    expect(toHex(pk)).toBe('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
    const sig = sign(new Uint8Array(0), sk);
    expect(toHex(sig)).toBe(
      'e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b',
    );
    expect(verify(sig, new Uint8Array(0), pk)).toBe(true);
  });

  it('sign/verify, tamper detection, never throws on garbage', () => {
    const k = keygen();
    const msg = utf8Encode('hello');
    const sig = sign(msg, k.privKey);
    expect(verify(sig, msg, k.pubKey)).toBe(true);
    expect(verify(sig, utf8Encode('hellp'), k.pubKey)).toBe(false);
    const bad = sig.slice();
    bad[0] = (bad[0]! ^ 1) & 0xff;
    expect(verify(bad, msg, k.pubKey)).toBe(false);
    expect(verify(new Uint8Array(10), msg, k.pubKey)).toBe(false);
    expect(verify(sig, msg, new Uint8Array(32).fill(0xff))).toBe(false);
    expect(verifyHex('zz', msg, toHex(k.pubKey))).toBe(false);
    expect(verifyHex(toHex(sig), msg, 'ABC')).toBe(false);
  });

  it('keygen without seed is random; with seed deterministic', () => {
    expect(toHex(keygen().privKey)).not.toBe(toHex(keygen().privKey));
    expect(toHex(devKey('a').pubKey)).toBe(toHex(devKey('a').pubKey));
    expect(toHex(devKey('a').pubKey)).not.toBe(toHex(devKey('b').pubKey));
    expect(() => keygen(new Uint8Array(31))).toThrow();
  });

  it('addresses: ste1 bech32m, round trip, strict validation', () => {
    const k = devKey('addr');
    const a = addressFromPubKey(k.pubKey);
    expect(a.startsWith('ste1')).toBe(true);
    expect(addressFromPubKey(toHex(k.pubKey))).toBe(a);
    expect(decodeAddress(a)).toHaveLength(20);
    expect(isValidAddress(a)).toBe(true);
    expect(isValidAddress(a.toUpperCase())).toBe(false);
    expect(isValidAddress(a.slice(0, -1) + (a.endsWith('q') ? 'p' : 'q'))).toBe(false);
    expect(isValidAddress('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')).toBe(false);
    expect(isValidAddress(42)).toBe(false);
    expect(isValidAddress('')).toBe(false);
  });

  it('domain separation changes the hash', () => {
    const d = utf8Encode('x');
    expect(hashDomain('STE/a/v1', d)).not.toBe(hashDomain('STE/b/v1', d));
    expect(hashDomain('STE/a/v1', d)).toHaveLength(64);
  });
});
