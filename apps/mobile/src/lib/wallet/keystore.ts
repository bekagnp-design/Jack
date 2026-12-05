// Wallet key lifecycle on top of a platform SecretStorage (pure logic, unit tested with memory storage).
// The secret key is created ON THE DEVICE and never leaves it: nothing in this app sends it anywhere.
import { addressFromPubKey, fromHex, generatePrivateKey, getPublicKey, isHex, toHex, type KeyPair } from '@ste/core';

export type Protection =
  /** iOS Keychain / Android Keystore item that needs biometrics/passcode to read */
  | 'biometric-keystore'
  /** OS keystore without per-read auth (device has no biometrics); the app asks for auth before signing */
  | 'keystore'
  /** browser: AES-GCM with a non-extractable WebCrypto key in IndexedDB (TEST ONLY, not hardware-backed) */
  | 'web-crypto'
  /** tests / fallback: process memory only */
  | 'memory';

export interface SecretStorage {
  readonly protection: Protection;
  /** `auth: true` = the value is gated by device authentication where the platform supports it */
  get(key: string, opts?: { auth?: boolean; prompt?: string }): Promise<string | null>;
  set(key: string, value: string, opts?: { auth?: boolean; prompt?: string }): Promise<Protection>;
  remove(key: string): Promise<void>;
}

export const KEY_SECRET = 'ste.wallet.secret.v1';
export const KEY_PUBLIC = 'ste.wallet.public.v1';

export interface WalletPublic {
  v: 1;
  address: string;
  pubKey: string;
  protection: Protection;
  /** user confirmed the recovery phrase quiz */
  backedUp: boolean;
  createdAtMs: number;
}

export function memoryStorage(): SecretStorage & { dump(): Map<string, string> } {
  const m = new Map<string, string>();
  return {
    protection: 'memory',
    async get(k) {
      return m.get(k) ?? null;
    },
    async set(k, v) {
      m.set(k, v);
      return 'memory';
    },
    async remove(k) {
      m.delete(k);
    },
    dump: () => m,
  };
}

function parsePublic(s: string | null): WalletPublic | null {
  if (!s) return null;
  try {
    const o = JSON.parse(s) as Partial<WalletPublic>;
    if (o.v !== 1 || typeof o.address !== 'string' || !isHex(o.pubKey, 32)) return null;
    if (addressFromPubKey(o.pubKey) !== o.address) return null;
    return {
      v: 1,
      address: o.address,
      pubKey: o.pubKey,
      protection: (o.protection ?? 'memory') as Protection,
      backedUp: o.backedUp === true,
      createdAtMs: typeof o.createdAtMs === 'number' ? o.createdAtMs : 0,
    };
  } catch {
    return null;
  }
}

/** Public part (address) — readable without authentication. */
export async function readWalletPublic(storage: SecretStorage): Promise<WalletPublic | null> {
  return parsePublic(await storage.get(KEY_PUBLIC));
}

async function store(storage: SecretStorage, keys: KeyPair, backedUp: boolean, nowMs: number, prompt?: string): Promise<WalletPublic> {
  const pub = toHex(keys.pubKey);
  const address = addressFromPubKey(keys.pubKey);
  const protection = await storage.set(KEY_SECRET, toHex(keys.privKey), { auth: true, ...(prompt ? { prompt } : {}) });
  const meta: WalletPublic = { v: 1, address, pubKey: pub, protection, backedUp, createdAtMs: nowMs };
  await storage.set(KEY_PUBLIC, JSON.stringify(meta));
  return meta;
}

/** New key from the platform CSPRNG (crypto.getRandomValues; expo-crypto on native). */
export async function createWallet(storage: SecretStorage, nowMs: number, prompt?: string): Promise<{ keys: KeyPair; meta: WalletPublic }> {
  if (await readWalletPublic(storage)) throw new Error('WALLET_EXISTS');
  const privKey = generatePrivateKey();
  const keys = { privKey, pubKey: getPublicKey(privKey) };
  const meta = await store(storage, keys, false, nowMs, prompt);
  return { keys, meta };
}

/** Restore from phrase/backup (replaces nothing: fails if a wallet exists). */
export async function importWallet(storage: SecretStorage, keys: KeyPair, nowMs: number, prompt?: string): Promise<WalletPublic> {
  if (await readWalletPublic(storage)) throw new Error('WALLET_EXISTS');
  return store(storage, keys, true, nowMs, prompt);
}

/** Reads the secret (may show the OS biometric prompt). Verifies it matches the stored address. */
export async function unlockWallet(storage: SecretStorage, prompt?: string): Promise<KeyPair> {
  const meta = await readWalletPublic(storage);
  if (!meta) throw new Error('NO_WALLET');
  const hex = await storage.get(KEY_SECRET, { auth: true, ...(prompt ? { prompt } : {}) });
  if (!hex || !isHex(hex, 32)) throw new Error('LOCKED');
  const privKey = fromHex(hex, 32);
  const pubKey = getPublicKey(privKey);
  if (addressFromPubKey(pubKey) !== meta.address) throw new Error('KEY_MISMATCH');
  return { privKey, pubKey };
}

export async function markBackedUp(storage: SecretStorage): Promise<void> {
  const meta = await readWalletPublic(storage);
  if (!meta) return;
  await storage.set(KEY_PUBLIC, JSON.stringify({ ...meta, backedUp: true }));
}

/** Deletes the key from this device. Irreversible without the recovery phrase. */
export async function wipeWallet(storage: SecretStorage): Promise<void> {
  await storage.remove(KEY_SECRET);
  await storage.remove(KEY_PUBLIC);
}
