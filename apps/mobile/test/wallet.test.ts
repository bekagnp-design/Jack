import { addressFromPubKey, generatePrivateKey, getPublicKey, toHex } from '@ste/core';
import { describe, expect, it } from 'vitest';
import {
  KEY_PUBLIC,
  KEY_SECRET,
  createWallet,
  importWallet,
  markBackedUp,
  memoryStorage,
  readWalletPublic,
  unlockWallet,
  wipeWallet,
} from '@/lib/wallet/keystore';
import { decryptBackup, encryptBackup, keyToPhrase, normalizePhrase, parseBackup, phraseToKeyPair, quizIndexes } from '@/lib/wallet/recovery';

const fastCost = { N: 1 << 10, r: 8, p: 1 };
const kp = () => {
  const privKey = generatePrivateKey();
  return { privKey, pubKey: getPublicKey(privKey) };
};

describe('recovery phrase', () => {
  it('round-trips a key through 24 words', () => {
    const k = kp();
    const phrase = keyToPhrase(k.privKey);
    expect(phrase.split(' ')).toHaveLength(24);
    const back = phraseToKeyPair(phrase);
    expect(toHex(back.privKey)).toBe(toHex(k.privKey));
    expect(addressFromPubKey(back.pubKey)).toBe(addressFromPubKey(k.pubKey));
  });

  it('normalizes case, spacing and rejects bad checksums / lengths', () => {
    const k = kp();
    const phrase = keyToPhrase(k.privKey);
    expect(normalizePhrase('  ' + phrase.toUpperCase().replace(/ /g, '   ') + '\n')).toBe(phrase);
    const words = phrase.split(' ');
    // swap two words -> checksum fails (overwhelmingly likely; pick distinct words)
    const i = words.findIndex((w, j) => j > 0 && w !== words[0]);
    const swapped = [...words];
    [swapped[0], swapped[i]] = [swapped[i]!, swapped[0]!];
    expect(() => phraseToKeyPair(swapped.join(' '))).toThrow();
    expect(() => phraseToKeyPair(words.slice(0, 12).join(' '))).toThrow();
    expect(() => phraseToKeyPair(words.slice(0, 23).join(' ') + ' notaword')).toThrow();
  });

  it('quiz asks distinct, in-range, sorted word positions', () => {
    let s = 7;
    const rand = (n: number) => (s = (s * 1103515245 + 12345) % 2 ** 31) % n;
    for (let i = 0; i < 50; i++) {
      const q = quizIndexes(3, rand);
      expect(new Set(q).size).toBe(3);
      for (const x of q) expect(x >= 0 && x < 24).toBe(true);
      expect([...q].sort((a, b) => a - b)).toEqual(q);
    }
  });
});

describe('encrypted backup', () => {
  it('decrypts with the right password and binds to the address', async () => {
    const k = kp();
    const b = await encryptBackup(k, 'correct horse battery', fastCost);
    expect(b.address).toBe(addressFromPubKey(k.pubKey));
    expect(JSON.stringify(b)).not.toContain(toHex(k.privKey));
    const back = await decryptBackup(JSON.stringify(b), 'correct horse battery');
    expect(toHex(back.privKey)).toBe(toHex(k.privKey));
  });

  it('rejects wrong passwords, tampering and swapped addresses', async () => {
    const k = kp();
    const b = await encryptBackup(k, 'correct horse battery', fastCost);
    await expect(decryptBackup(b, 'wrong password!!')).rejects.toThrow('WRONG_PASSWORD');
    const ct = b.ct.slice(0, -2) + (b.ct.endsWith('00') ? '01' : '00');
    await expect(decryptBackup({ ...b, ct }, 'correct horse battery')).rejects.toThrow('WRONG_PASSWORD');
    const other = addressFromPubKey(kp().pubKey);
    await expect(decryptBackup({ ...b, address: other }, 'correct horse battery')).rejects.toThrow('WRONG_PASSWORD');
  });

  it('refuses weak passwords and malformed blobs (strict parser, bounded KDF cost)', async () => {
    await expect(encryptBackup(kp(), 'short', fastCost)).rejects.toThrow('WEAK_PASSWORD');
    const b = await encryptBackup(kp(), 'correct horse battery', fastCost);
    expect(() => parseBackup('not json')).toThrow('BAD_BACKUP');
    expect(() => parseBackup('[]')).toThrow('BAD_BACKUP');
    expect(() => parseBackup(JSON.stringify({ ...b, extra: 1 }))).toThrow('BAD_BACKUP');
    expect(() => parseBackup(JSON.stringify({ ...b, N: 1000 }))).toThrow('BAD_BACKUP'); // not a power of 2
    expect(() => parseBackup(JSON.stringify({ ...b, N: 2 ** 30 }))).toThrow('BAD_BACKUP'); // DoS-sized cost
    expect(() => parseBackup(JSON.stringify({ ...b, salt: 'zz' }))).toThrow('BAD_BACKUP');
    expect(() => parseBackup(JSON.stringify({ ...b, kind: 'other' }))).toThrow('BAD_BACKUP');
    expect(parseBackup(JSON.stringify(b)).address).toBe(b.address);
  });
});

describe('keystore', () => {
  it('creates a key on device, stores secret and public parts separately, unlocks it', async () => {
    const s = memoryStorage();
    const { keys, meta } = await createWallet(s, 1000);
    expect(meta.address).toBe(addressFromPubKey(keys.pubKey));
    expect(meta.backedUp).toBe(false);
    expect(meta.protection).toBe('memory');
    expect(s.dump().get(KEY_SECRET)).toBe(toHex(keys.privKey));
    expect(s.dump().get(KEY_PUBLIC)).not.toContain(toHex(keys.privKey));
    const u = await unlockWallet(s);
    expect(toHex(u.privKey)).toBe(toHex(keys.privKey));
    await expect(createWallet(s, 2000)).rejects.toThrow('WALLET_EXISTS');
  });

  it('marks backup, wipes, imports', async () => {
    const s = memoryStorage();
    await createWallet(s, 1);
    await markBackedUp(s);
    expect((await readWalletPublic(s))?.backedUp).toBe(true);
    await wipeWallet(s);
    expect(await readWalletPublic(s)).toBeNull();
    await expect(unlockWallet(s)).rejects.toThrow('NO_WALLET');
    const k = kp();
    const meta = await importWallet(s, k, 5);
    expect(meta.backedUp).toBe(true);
    expect(meta.address).toBe(addressFromPubKey(k.pubKey));
  });

  it('detects a secret that does not match the stored address and ignores corrupt metadata', async () => {
    const s = memoryStorage();
    await createWallet(s, 1);
    s.dump().set(KEY_SECRET, toHex(generatePrivateKey()));
    await expect(unlockWallet(s)).rejects.toThrow('KEY_MISMATCH');
    s.dump().set(KEY_SECRET, 'nothex');
    await expect(unlockWallet(s)).rejects.toThrow('LOCKED');
    const pub = JSON.parse(s.dump().get(KEY_PUBLIC)!) as { address: string };
    s.dump().set(KEY_PUBLIC, JSON.stringify({ ...pub, address: addressFromPubKey(kp().pubKey) }));
    expect(await readWalletPublic(s)).toBeNull();
    s.dump().set(KEY_PUBLIC, '{broken');
    expect(await readWalletPublic(s)).toBeNull();
  });
});
