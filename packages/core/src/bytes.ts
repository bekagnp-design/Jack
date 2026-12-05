// FROZEN CONTRACT (scaffold). Small isomorphic byte helpers (no Node built-ins).
import { utf8 } from '@scure/base';
import { EncodingError } from './errors.js';

const HEX_RE = /^(?:[0-9a-f]{2})*$/;

/** Lowercase hex, no 0x prefix. */
export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += (bytes[i] as number).toString(16).padStart(2, '0');
  return out;
}

/** Strict: lowercase, even length, no prefix. Throws EncodingError otherwise. */
export function fromHex(hex: string, expectedBytes?: number): Uint8Array {
  if (typeof hex !== 'string' || !HEX_RE.test(hex)) throw new EncodingError('invalid hex');
  if (expectedBytes !== undefined && hex.length !== expectedBytes * 2) {
    throw new EncodingError(`hex must be ${expectedBytes} bytes`);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** True if `s` is strict lowercase hex (optionally of exactly `bytes` bytes). */
export function isHex(s: unknown, bytes?: number): s is string {
  if (typeof s !== 'string' || !HEX_RE.test(s)) return false;
  return bytes === undefined || s.length === bytes * 2;
}

/** UTF-8 encode. Throws on lone surrogates. */
export function utf8Encode(s: string): Uint8Array {
  return utf8.decode(s);
}

/** Strict UTF-8 decode. Throws on invalid UTF-8. */
export function utf8Decode(b: Uint8Array): string {
  return utf8.encode(b);
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let len = 0;
  for (const p of parts) len += p.length;
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/** Constant-time-ish equality (length leak only). */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

/** Bytewise lexicographic compare (-1, 0, 1). */
export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = (a[i] as number) - (b[i] as number);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return a.length === b.length ? 0 : a.length < b.length ? -1 : 1;
}
