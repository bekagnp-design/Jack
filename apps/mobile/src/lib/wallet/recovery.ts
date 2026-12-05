// Recovery of the on-device wallet key. Pure logic (unit tested), no platform APIs.
//
// 1. Recovery phrase: the 32-byte Ed25519 secret key encoded as 24 BIP-39 English words
//    (entropy = the key itself, so the phrase IS the key: write it down offline, never share it).
// 2. Optional encrypted backup: scrypt(password) -> XChaCha20-Poly1305 over the key, bound to the
//    address with associated data. The blob can be stored anywhere (it is useless without the
//    password); the password never leaves the device.
import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { scryptAsync } from '@noble/hashes/scrypt.js';
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { randomBytes } from '@noble/hashes/utils.js';
import { addressFromPubKey, fromHex, getPublicKey, isHex, toHex, utf8Encode, type KeyPair } from '@ste/core';

export const PHRASE_WORDS = 24;

/** 24 words for a 32-byte secret key. */
export function keyToPhrase(privKey: Uint8Array): string {
  if (!(privKey instanceof Uint8Array) || privKey.length !== 32) throw new Error('privKey must be 32 bytes');
  return entropyToMnemonic(privKey, wordlist);
}

/** Normalizes spacing/case; returns null when the phrase is not a valid 24-word phrase (checksum included). */
export function normalizePhrase(input: string): string | null {
  const words = input.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length !== PHRASE_WORDS) return null;
  const phrase = words.join(' ');
  return validateMnemonic(phrase, wordlist) ? phrase : null;
}

export function phraseToKeyPair(input: string): KeyPair {
  const phrase = normalizePhrase(input);
  if (!phrase) throw new Error('INVALID_PHRASE');
  const privKey = mnemonicToEntropy(phrase, wordlist);
  if (privKey.length !== 32) throw new Error('INVALID_PHRASE');
  return { privKey, pubKey: getPublicKey(privKey) };
}

/** Indexes (0-based, sorted) of words the user must re-type to prove they wrote the phrase down. */
export function quizIndexes(count = 3, rand: (n: number) => number = secureIndex): number[] {
  const set = new Set<number>();
  while (set.size < count) set.add(rand(PHRASE_WORDS));
  return [...set].sort((a, b) => a - b);
}

function secureIndex(n: number): number {
  // rejection sampling on one byte for an unbiased index
  const limit = 256 - (256 % n);
  for (;;) {
    const b = randomBytes(1)[0] as number;
    if (b < limit) return b % n;
  }
}

// ---------------------------------------------------------------------------------------------
// Encrypted backup
// ---------------------------------------------------------------------------------------------

export interface EncryptedBackup {
  v: 1;
  kind: 'ste-wallet-backup';
  kdf: 'scrypt';
  N: number;
  r: number;
  p: number;
  /** hex, 16 bytes */
  salt: string;
  /** hex, 24 bytes */
  nonce: string;
  /** hex ciphertext + 16-byte tag */
  ct: string;
  /** address of the key inside (also the associated data) */
  address: string;
}

export const MIN_BACKUP_PASSWORD = 10;
/** scrypt cost: 2^15 x 8 x 1 = 32 MiB, ~0.1-1 s on phones. */
export const BACKUP_SCRYPT = { N: 1 << 15, r: 8, p: 1 } as const;
const MAX_SCRYPT_N = 1 << 20;

function aad(address: string): Uint8Array {
  return utf8Encode('STE/backup/v1|' + address);
}

async function deriveKey(password: string, salt: Uint8Array, N: number, r: number, p: number): Promise<Uint8Array> {
  return scryptAsync(utf8Encode(password.normalize('NFKC')), salt, { N, r, p, dkLen: 32, maxmem: 2 ** 31 });
}

export async function encryptBackup(
  keys: KeyPair,
  password: string,
  cost: { N: number; r: number; p: number } = BACKUP_SCRYPT,
): Promise<EncryptedBackup> {
  if (password.length < MIN_BACKUP_PASSWORD) throw new Error('WEAK_PASSWORD');
  const address = addressFromPubKey(keys.pubKey);
  const salt = randomBytes(16);
  const nonce = randomBytes(24);
  const k = await deriveKey(password, salt, cost.N, cost.r, cost.p);
  try {
    const ct = xchacha20poly1305(k, nonce, aad(address)).encrypt(keys.privKey);
    return { v: 1, kind: 'ste-wallet-backup', kdf: 'scrypt', ...cost, salt: toHex(salt), nonce: toHex(nonce), ct: toHex(ct), address };
  } finally {
    k.fill(0);
  }
}

/** Strict parse of a backup blob (JSON text). Throws 'BAD_BACKUP'. */
export function parseBackup(text: string): EncryptedBackup {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    throw new Error('BAD_BACKUP');
  }
  if (typeof o !== 'object' || o === null || Array.isArray(o)) throw new Error('BAD_BACKUP');
  const b = o as Record<string, unknown>;
  const allowed = new Set(['v', 'kind', 'kdf', 'N', 'r', 'p', 'salt', 'nonce', 'ct', 'address']);
  for (const k of Object.keys(b)) if (!allowed.has(k)) throw new Error('BAD_BACKUP');
  const okInt = (x: unknown, max: number) => Number.isSafeInteger(x) && (x as number) >= 1 && (x as number) <= max;
  if (
    b.v !== 1 ||
    b.kind !== 'ste-wallet-backup' ||
    b.kdf !== 'scrypt' ||
    !okInt(b.N, MAX_SCRYPT_N) ||
    ((b.N as number) & ((b.N as number) - 1)) !== 0 ||
    !okInt(b.r, 32) ||
    !okInt(b.p, 16) ||
    !isHex(b.salt, 16) ||
    !isHex(b.nonce, 24) ||
    !isHex(b.ct, 48) ||
    typeof b.address !== 'string' ||
    b.address.length > 90
  ) {
    throw new Error('BAD_BACKUP');
  }
  return b as unknown as EncryptedBackup;
}

/** Throws 'BAD_BACKUP' (format) or 'WRONG_PASSWORD' (auth tag / address mismatch). */
export async function decryptBackup(backup: EncryptedBackup | string, password: string): Promise<KeyPair> {
  const b = typeof backup === 'string' ? parseBackup(backup) : parseBackup(JSON.stringify(backup));
  const k = await deriveKey(password, fromHex(b.salt), b.N, b.r, b.p);
  let privKey: Uint8Array;
  try {
    privKey = xchacha20poly1305(k, fromHex(b.nonce), aad(b.address)).decrypt(fromHex(b.ct));
  } catch {
    throw new Error('WRONG_PASSWORD');
  } finally {
    k.fill(0);
  }
  if (privKey.length !== 32) throw new Error('BAD_BACKUP');
  const pubKey = getPublicKey(privKey);
  if (addressFromPubKey(pubKey) !== b.address) throw new Error('WRONG_PASSWORD');
  return { privKey, pubKey };
}
