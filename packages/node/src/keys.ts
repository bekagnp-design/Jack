// Key files (Ed25519). Written with mode 0600 into gitignored directories (.devnet/, node homes).
// DEV ONLY in v0.1: the private key is stored unencrypted on disk. Production validators need an
// HSM / remote signer (see docs/RUNBOOK.md).
import { readFileSync, statSync } from 'node:fs';
import { addressFromPubKey, fromHex, getPublicKey, isHex, keygen, toHex, type KeyPair } from '@ste/core';
import { writeFileAtomic } from './storage/files.js';

export interface KeyFile {
  kind: 'ste-ed25519-key';
  v: 1;
  label: string;
  /** always true in v0.1 */
  devOnly: boolean;
  warning: string;
  pubKey: string;
  address: string;
  privKey: string;
}

export const KEY_WARNING = 'DEV ONLY. Unencrypted private key for the Scroll to Earn testnet. Never use for anything of value. Never commit.';

export function keyFileOf(keys: KeyPair, label: string): KeyFile {
  return {
    kind: 'ste-ed25519-key',
    v: 1,
    label,
    devOnly: true,
    warning: KEY_WARNING,
    pubKey: toHex(keys.pubKey),
    address: addressFromPubKey(keys.pubKey),
    privKey: toHex(keys.privKey),
  };
}

export function writeKeyFile(path: string, keys: KeyPair, label: string): KeyFile {
  const kf = keyFileOf(keys, label);
  writeFileAtomic(path, JSON.stringify(kf, null, 2) + '\n', 0o600);
  return kf;
}

export function generateKeyFile(path: string, label: string): KeyFile {
  return writeKeyFile(path, keygen(), label);
}

export interface LoadedKey {
  keys: KeyPair;
  label: string;
  pubKey: string;
  address: string;
  /** true when the file is readable by group/others */
  loosePermissions: boolean;
}

export function readKeyFile(path: string): LoadedKey {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`cannot read key file ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const kf = raw as Partial<KeyFile>;
  if (!kf || kf.kind !== 'ste-ed25519-key' || kf.v !== 1) throw new Error(`${path}: not an ste-ed25519-key file`);
  if (!isHex(kf.privKey, 32)) throw new Error(`${path}: privKey must be 64 hex chars`);
  const privKey = fromHex(kf.privKey, 32);
  const pubKey = getPublicKey(privKey);
  if (kf.pubKey !== undefined && kf.pubKey !== toHex(pubKey)) throw new Error(`${path}: pubKey does not match privKey`);
  const mode = statSync(path).mode & 0o777;
  return {
    keys: { privKey, pubKey },
    label: typeof kf.label === 'string' ? kf.label : '',
    pubKey: toHex(pubKey),
    address: addressFromPubKey(pubKey),
    loosePermissions: (mode & 0o077) !== 0,
  };
}
