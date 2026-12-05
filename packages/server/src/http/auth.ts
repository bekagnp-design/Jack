// Wallet-signed HTTP requests (docs/API.md "Request signing"):
//   X-STE-Address, X-STE-PubKey (64 hex), X-STE-Timestamp (ms), X-STE-Signature (128 hex)
//   signature = Ed25519(httpAuthSigningBytes({method, path, bodySha256, timestampMs, address}))
// Checks: address == addressFromPubKey(pubKey), signature, |now - ts| <= 5 min,
// (address, signature) not seen in the last 10 min (replay).
import { createHash } from 'node:crypto';
import { addressFromPubKey, httpAuthSigningBytes, isValidAddress, verifyHex } from '@ste/core';
import { ApiError } from '../errors.js';
import { ExpiringMap } from '../ratelimit.js';

export const AUTH_MAX_SKEW_MS = 5 * 60_000;
export const AUTH_REPLAY_WINDOW_MS = 10 * 60_000;

export interface SignedHeaders {
  address: string;
  pubKey: string;
  timestampMs: number;
  signature: string;
}

const HEX64 = /^[0-9a-f]{64}$/;
const HEX128 = /^[0-9a-f]{128}$/;
const TS = /^[0-9]{1,16}$/;

function header(h: Record<string, string | string[] | undefined>, name: string): string | undefined {
  const v = h[name];
  return Array.isArray(v) ? undefined : v; // duplicated auth headers are rejected
}

/** Cheap syntactic check (before reading a large body). Throws 401. */
export function parseSignedHeaders(h: Record<string, string | string[] | undefined>): SignedHeaders {
  const address = header(h, 'x-ste-address');
  const pubKey = header(h, 'x-ste-pubkey');
  const ts = header(h, 'x-ste-timestamp');
  const signature = header(h, 'x-ste-signature');
  if (address === undefined || pubKey === undefined || ts === undefined || signature === undefined) {
    throw new ApiError('UNAUTHORIZED', 'missing X-STE-Address / X-STE-PubKey / X-STE-Timestamp / X-STE-Signature');
  }
  if (!isValidAddress(address) || !HEX64.test(pubKey) || !TS.test(ts) || !HEX128.test(signature)) {
    throw new ApiError('UNAUTHORIZED', 'malformed signature headers');
  }
  return { address, pubKey, timestampMs: Number(ts), signature };
}

export class RequestVerifier {
  private readonly seen: ExpiringMap<true>;

  constructor(
    private readonly now: () => number,
    maxEntries = 500_000,
  ) {
    this.seen = new ExpiringMap(maxEntries, now);
  }

  /** Full verification; returns the authenticated address. Throws 401 UNAUTHORIZED. */
  verify(req: { method: string; url: string; headers: Record<string, string | string[] | undefined>; rawBody: Uint8Array }): string {
    const s = parseSignedHeaders(req.headers);
    if (Math.abs(this.now() - s.timestampMs) > AUTH_MAX_SKEW_MS) {
      throw new ApiError('UNAUTHORIZED', 'stale timestamp (allowed clock skew is 5 minutes)');
    }
    let derived: string;
    try {
      derived = addressFromPubKey(s.pubKey);
    } catch {
      throw new ApiError('UNAUTHORIZED', 'invalid public key');
    }
    if (derived !== s.address) throw new ApiError('UNAUTHORIZED', 'address does not match public key');
    const bodySha256 = createHash('sha256').update(req.rawBody).digest('hex');
    const msg = httpAuthSigningBytes({
      method: req.method.toUpperCase(),
      path: req.url,
      bodySha256,
      timestampMs: s.timestampMs,
      address: s.address,
    });
    if (!verifyHex(s.signature, msg, s.pubKey)) throw new ApiError('UNAUTHORIZED', 'bad signature');
    const key = `${s.address}:${s.signature}`;
    if (this.seen.has(key)) throw new ApiError('UNAUTHORIZED', 'replayed request');
    if (!this.seen.set(key, true, AUTH_REPLAY_WINDOW_MS)) {
      // replay cache full: refuse rather than forget entries (fail closed)
      throw new ApiError('RATE_LIMITED', 'server busy, try again later', {}, 30);
    }
    return s.address;
  }

  /**
   * Un-consume a verified request whose handler failed BEFORE doing anything (chain unreachable,
   * account not registered yet), so the client can retry the same signed request. The entry is
   * reserved during the handler, so concurrent duplicates are still refused.
   */
  release(headers: Record<string, string | string[] | undefined>): void {
    try {
      const s = parseSignedHeaders(headers);
      this.seen.delete(`${s.address}:${s.signature}`);
    } catch {
      // nothing was recorded for malformed headers
    }
  }
}
