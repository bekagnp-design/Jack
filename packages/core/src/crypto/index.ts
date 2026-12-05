// FROZEN CONTRACT + IMPLEMENTATION (scaffold). Ed25519 (@noble/curves, strict RFC 8032 verify,
// no ZIP-215 so signatures are non-malleable) and SHA-256 (@noble/hashes). Isomorphic.
//
// React Native: crypto.getRandomValues must exist (import 'react-native-get-random-values' first).
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { bech32m } from '@scure/base';
import { ADDRESS_BYTES, ADDRESS_HRP, DOMAIN, PRIVKEY_BYTES, PUBKEY_BYTES, SIGNATURE_BYTES } from '../constants.js';
import { concatBytes, fromHex, isHex, toHex, utf8Encode } from '../bytes.js';
import type { Address, Hash, KeyPair, PubKeyHex } from '../types.js';

/** SHA-256 of raw bytes. */
export function sha256(data: Uint8Array): Uint8Array {
  return nobleSha256(data);
}

/** `utf8(tag) || 0x00 || data` — the only way payloads are prepared for hashing/signing. */
export function domainBytes(tag: string, data: Uint8Array): Uint8Array {
  return concatBytes(utf8Encode(tag), new Uint8Array([0]), data);
}

/** SHA-256 with domain separation, returned as hex. */
export function hashDomain(tag: string, data: Uint8Array): Hash {
  return toHex(sha256(domainBytes(tag, data)));
}

/** 32 cryptographically random bytes (crypto.getRandomValues). */
export function generatePrivateKey(): Uint8Array {
  return ed25519.utils.randomSecretKey();
}

export function getPublicKey(privKey: Uint8Array): Uint8Array {
  if (!(privKey instanceof Uint8Array) || privKey.length !== PRIVKEY_BYTES) throw new Error('privKey must be 32 bytes');
  return ed25519.getPublicKey(privKey);
}

/**
 * New key pair. With `seed` (32 bytes) the result is deterministic — DEV/TEST ONLY
 * (simulator, devnet key generation from a random seed file). Production: no seed.
 */
export function keygen(seed?: Uint8Array): KeyPair {
  let privKey: Uint8Array;
  if (seed === undefined) privKey = generatePrivateKey();
  else {
    if (seed.length !== PRIVKEY_BYTES) throw new Error('seed must be 32 bytes');
    privKey = seed.slice();
  }
  return { privKey, pubKey: getPublicKey(privKey) };
}

/** Deterministic dev key from a label, e.g. devKey('sim/validator/0'). NEVER for real funds. */
export function devKey(label: string): KeyPair {
  return keygen(sha256(domainBytes('STE/devkey/v1', utf8Encode(label))));
}

/** Ed25519 signature (64 bytes) over `msg`. */
export function sign(msg: Uint8Array, privKey: Uint8Array): Uint8Array {
  if (privKey.length !== PRIVKEY_BYTES) throw new Error('privKey must be 32 bytes');
  return ed25519.sign(msg, privKey);
}

/** Strict verify. Never throws: any malformed input returns false. */
export function verify(sig: Uint8Array, msg: Uint8Array, pubKey: Uint8Array): boolean {
  try {
    if (sig.length !== SIGNATURE_BYTES || pubKey.length !== PUBKEY_BYTES) return false;
    return ed25519.verify(sig, msg, pubKey, { zip215: false });
  } catch {
    return false;
  }
}

/** Hex convenience: verify(sigHex, msg, pubKeyHex). Never throws. */
export function verifyHex(sigHex: string, msg: Uint8Array, pubKeyHex: string): boolean {
  if (!isHex(sigHex, SIGNATURE_BYTES) || !isHex(pubKeyHex, PUBKEY_BYTES)) return false;
  return verify(fromHex(sigHex), msg, fromHex(pubKeyHex));
}

/** address = bech32m('ste', sha256(domain(addr) || pubkey)[0..20]) */
export function addressFromPubKey(pubKey: Uint8Array | PubKeyHex): Address {
  const pk = typeof pubKey === 'string' ? fromHex(pubKey, PUBKEY_BYTES) : pubKey;
  if (pk.length !== PUBKEY_BYTES) throw new Error('pubKey must be 32 bytes');
  const h = sha256(domainBytes(DOMAIN.address, pk)).slice(0, ADDRESS_BYTES);
  return bech32m.encode(ADDRESS_HRP, bech32m.toWords(h));
}

/** Decode a `ste1...` address to its 20 payload bytes. Throws on anything invalid. */
export function decodeAddress(address: string): Uint8Array {
  if (typeof address !== 'string' || address.length > 90 || address !== address.toLowerCase()) {
    throw new Error('invalid address');
  }
  const { prefix, words } = bech32m.decode(address as `${string}1${string}`);
  if (prefix !== ADDRESS_HRP) throw new Error('invalid address prefix');
  const bytes = bech32m.fromWords(words);
  if (bytes.length !== ADDRESS_BYTES) throw new Error('invalid address length');
  return bytes;
}

/** True for a valid lowercase `ste1...` address. Never throws. */
export function isValidAddress(address: unknown): address is Address {
  if (typeof address !== 'string') return false;
  try {
    decodeAddress(address);
    return true;
  } catch {
    return false;
  }
}
