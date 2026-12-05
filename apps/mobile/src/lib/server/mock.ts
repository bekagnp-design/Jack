// DEMO MODE in-process mock of the off-chain server (docs/API.md section 2). Same shapes and error codes as
// the real server; the simulator's dev registrar signs attestations. Everything here is DEMO ONLY:
// OTP codes are shown on screen, the passkey step accepts DEMO_PASSKEY_BYPASS, media lives in memory.
import { hmac } from '@noble/hashes/hmac.js';
import { base64 } from '@scure/base';
import { sha256 as nobleSha256 } from '@noble/hashes/sha2.js';
import { randomBytes } from '@noble/hashes/utils.js';
import {
  addressFromPubKey,
  httpAuthSigningBytes,
  isHex,
  isValidAddress,
  sha256,
  toHex,
  utf8Decode,
  utf8Encode,
  verifyHex,
  type KeyPair,
  type Simulator,
} from '@ste/core';
import { signedHeaders } from './http';
import { FLAG_THRESHOLD, moderateText } from './heuristic';
import { checkUpload, describedBy, signVideoMeta } from './media';
import { stripJpegMetadata } from '@/lib/video/jpeg';
import { mp4DurationMs, sanitizeMp4 } from '@/lib/video/mp4';
import { decodeCard } from '@/lib/content/card';
import { DEMO_CLIP_MIME, encodeClipDoc } from '@/lib/content/clip';
import { checkCaption, isValidDurationMs, POSTER_MAX_BYTES, VIDEO_DURATION_SLACK_MS, VIDEO_MAX_MS } from '@/lib/video/policy';
import {
  DEMO_PASSKEY_BYPASS,
  ServerError,
  type Caption,
  type MediaInfoWire,
  type MetaSig,
  type ModerationVerdict,
  type ServerApi,
  type ServerConfig,
  type UploadResult,
} from './types';

const DEMO_PEPPER = utf8Encode('STE DEMO PEPPER — NOT A SECRET, DEMO ONLY');
const OTP_TTL_MS = 5 * 60_000;
const TOKEN_TTL_MS = 10 * 60_000;
const MAX_SKEW_MS = 5 * 60_000;

export interface StoredMedia {
  bytes: Uint8Array;
  mime: string;
  mediaType: UploadResult['mediaType'];
  uploadedBy: string;
  createdAtMs: number;
  moderation: ModerationVerdict;
  /** stored with a video by its uploader (or the DEMO clip's own Georgian / English caption override) */
  caption?: Caption;
  /** first-frame JPEG and its data: URI */
  poster?: Uint8Array;
  posterUri?: string;
  posterSha256?: string;
  /** the uploader's signature over (contentHash, caption, poster SHA-256) */
  metaSig?: MetaSig;
  durationMs?: number;
  /** DEMO clip descriptor: the bundled clip it names */
  clip?: string;
}

export interface MockServer extends ServerApi {
  /** media store (the demo director uploads bot content through `uploadMedia` too) */
  readonly media: Map<string, StoredMedia>;
  /** last OTP issued per request (tests) */
  readonly lastOtp: () => string | null;
  /** phoneHash for a phone (HMAC with the public demo pepper) */
  phoneHash(phone: string): string;
  /**
   * DEMO bots post bundled clips: the stored "file" is a small descriptor naming the clip (see content/clip.ts).
   * `caption` overrides the clip's own caption (the daily scam post of the moderation demo).
   */
  uploadDemoClip(keys: KeyPair, clip: string, salt: string, caption?: Caption): Promise<UploadResult>;
}

export function verifySignedRequest(
  headers: Record<string, string>,
  method: string,
  path: string,
  body: Uint8Array,
  nowMs: number,
  seen: Map<string, number>,
): { ok: true; address: string } | { ok: false } {
  const address = headers['X-STE-Address'];
  const pubKey = headers['X-STE-PubKey'];
  const ts = Number(headers['X-STE-Timestamp']);
  const sig = headers['X-STE-Signature'];
  if (!isValidAddress(address) || !isHex(pubKey, 32) || !isHex(sig, 64) || !Number.isSafeInteger(ts)) return { ok: false };
  if (addressFromPubKey(pubKey) !== address) return { ok: false };
  if (Math.abs(nowMs - ts) > MAX_SKEW_MS) return { ok: false };
  const replayKey = address + ':' + sig;
  for (const [k, t] of seen) if (nowMs - t > 2 * MAX_SKEW_MS) seen.delete(k);
  if (seen.has(replayKey)) return { ok: false };
  const msg = httpAuthSigningBytes({ method, path, bodySha256: toHex(sha256(body)), timestampMs: ts, address });
  if (!verifyHex(sig, msg, pubKey)) return { ok: false };
  seen.set(replayKey, nowMs);
  return { ok: true, address };
}

function captionModeration(c: Caption): ModerationVerdict {
  return moderateText(typeof c === 'string' ? c : `${c.ka}\n${c.en}`);
}

function stronger(a: ModerationVerdict, b: ModerationVerdict): ModerationVerdict {
  return b.score > a.score ? b : a;
}

export function createMockServer(sim: Simulator, opts: { now?: () => number } = {}): MockServer {
  const now = opts.now ?? (() => sim.now());
  const media = new Map<string, StoredMedia>();
  const otps = new Map<string, { phone: string; code: string; expires: number; attempts: number }>();
  const tokens = new Map<string, { phoneHash: string; expires: number }>();
  const seenSigs = new Map<string, number>();
  let lastOtp: string | null = null;

  const phoneHash = (phone: string) => toHex(hmac(nobleSha256, DEMO_PEPPER, utf8Encode(phone)));
  const rid = () => toHex(randomBytes(16));
  const state = () => sim.getState();

  function token(t: string) {
    const e = tokens.get(t);
    if (!e || e.expires < now()) throw new ServerError('UNAUTHORIZED', 401, 'verification token expired or unknown');
    return e;
  }

  const api: MockServer = {
    kind: 'mock',
    media,
    lastOtp: () => lastOtp,
    phoneHash,
    async config(): Promise<ServerConfig> {
      return {
        chainId: sim.chainId,
        rpcUrl: 'in-process://demo',
        wsUrl: 'in-process://demo',
        registrarPubKey: toHex(sim.dev.registrar.pubKey),
        oraclePubKey: toHex(sim.dev.oracle.pubKey),
        maxUploadBytes: 50 * 1024 * 1024,
        acceptedTypes: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'text/plain'],
        devMode: true,
      };
    },
    async otpStart(phone) {
      if (typeof phone !== 'string' || !/^\+[1-9]\d{7,14}$/.test(phone)) throw new ServerError('BAD_REQUEST', 400, 'phone must be E.164', { field: 'phone' });
      const n = (randomBytes(4).reduce((a, b) => a * 256 + b, 0) >>> 0) % 1_000_000;
      const code = String(n).padStart(6, '0');
      const requestId = rid();
      otps.set(requestId, { phone, code, expires: now() + OTP_TTL_MS, attempts: 0 });
      lastOtp = code;
      return { requestId, expiresInSec: OTP_TTL_MS / 1000, devCode: code };
    },
    async otpVerify(requestId, code) {
      const r = otps.get(requestId);
      if (!r) throw new ServerError('OTP_INVALID', 400, 'unknown request');
      if (r.expires < now()) throw new ServerError('OTP_EXPIRED', 400, 'code expired');
      r.attempts += 1;
      if (r.attempts > 5) throw new ServerError('OTP_INVALID', 400, 'too many attempts');
      if (code !== r.code) throw new ServerError('OTP_INVALID', 400, 'wrong code');
      otps.delete(requestId);
      const ph = phoneHash(r.phone);
      const verificationToken = rid();
      tokens.set(verificationToken, { phoneHash: ph, expires: now() + TOKEN_TTL_MS });
      return { verificationToken, phoneHash: ph, alreadyRegistered: state().phoneHashes.has(ph) };
    },
    async passkeyRegisterOptions(verificationToken) {
      token(verificationToken);
      return {
        demo: true,
        rp: { name: 'Scroll to Earn (demo)', id: 'demo.invalid' },
        challenge: toHex(randomBytes(32)),
        note: 'DEMO MODE: no WebAuthn ceremony; the app sends the labelled bypass credential',
      };
    },
    async passkeyRegisterVerify(verificationToken, credential, walletPubKey) {
      const t = token(verificationToken);
      const c = credential as { type?: unknown } | null;
      if (!c || c.type !== DEMO_PASSKEY_BYPASS.type) throw new ServerError('PASSKEY_FAILED', 400, 'demo server only accepts the demo bypass');
      if (!isHex(walletPubKey, 32)) throw new ServerError('BAD_REQUEST', 400, 'walletPubKey', { field: 'walletPubKey' });
      if (state().phoneHashes.has(t.phoneHash)) throw new ServerError('PHONE_ALREADY_REGISTERED', 409, 'this phone already has an account');
      tokens.delete(verificationToken);
      const attestation = sim.dev.attestRegistration(walletPubKey, t.phoneHash);
      return { attestation, address: addressFromPubKey(walletPubKey) };
    },
    async uploadMedia(keys: KeyPair, sent: Uint8Array, mime: string) {
      let bytes = sent;
      const path = '/v1/media';
      const headers = signedHeaders(keys, 'POST', path, bytes, now());
      const auth = verifySignedRequest(headers, 'POST', path, bytes, now(), seenSigs);
      if (!auth.ok) throw new ServerError('UNAUTHORIZED', 401, 'bad signature');
      if (!state().accounts.get(auth.address)?.registered) throw new ServerError('NOT_REGISTERED', 403, 'wallet not registered on chain');
      const chk = checkUpload(mime, bytes);
      if (!chk.ok) throw new ServerError(chk.code, chk.status, chk.code);
      // the real server re-encodes images (EXIF strip) before hashing; the demo stores them as-is. Videos get the
      // server's own metadata scrub and its 60 s check of the duration stated in the file.
      let durationMs: number | undefined;
      if (chk.mediaType === 'video') {
        const clean = sanitizeMp4(bytes);
        const d = clean ? mp4DurationMs(clean) : null;
        if (!clean || d === null) throw new ServerError('BAD_REQUEST', 400, 'mp4 structure or duration unreadable', { field: 'body' });
        if (d > VIDEO_MAX_MS + VIDEO_DURATION_SLACK_MS) throw new ServerError('VIDEO_TOO_LONG', 400, 'video longer than 60 s');
        bytes = clean;
        durationMs = Math.max(1, d);
      }
      const contentHash = toHex(sha256(bytes));
      let moderation: ModerationVerdict = { flagged: false, score: 2, labels: [] };
      if (chk.mediaType === 'text') {
        const card = decodeCard(bytes);
        moderation = moderateText(card ? `${card.ka}\n${card.en}` : utf8Decode(bytes));
      }
      if (!media.has(contentHash)) {
        media.set(contentHash, { bytes, mime, mediaType: chk.mediaType, uploadedBy: auth.address, createdAtMs: now(), moderation, ...(durationMs !== undefined ? { durationMs } : {}) });
      }
      return { mediaRef: 'srv:' + contentHash, contentHash, size: bytes.length, mediaType: chk.mediaType, mime, moderation };
    },
    async uploadDemoClip(keys, clip, salt, caption) {
      if (!state().accounts.get(addressFromPubKey(keys.pubKey))?.registered) throw new ServerError('NOT_REGISTERED', 403, 'wallet not registered on chain');
      const bytes = encodeClipDoc(clip, salt);
      const contentHash = toHex(sha256(bytes));
      const moderation = caption ? captionModeration(caption) : { flagged: false, score: 2, labels: [] };
      if (!media.has(contentHash)) {
        media.set(contentHash, {
          bytes,
          mime: DEMO_CLIP_MIME,
          mediaType: 'video',
          uploadedBy: addressFromPubKey(keys.pubKey),
          createdAtMs: now(),
          moderation,
          clip,
          // a caption over the bundled clip (the scam post) is signed by its uploader like any description
          ...(caption ? { caption, metaSig: signVideoMeta(keys, contentHash, caption, null) } : {}),
        });
      }
      return { mediaRef: 'srv:' + contentHash, contentHash, size: bytes.length, mediaType: 'video', mime: DEMO_CLIP_MIME, moderation };
    },
    async setMediaMeta(keys, contentHash, meta) {
      const path = `/v1/media/${contentHash}/meta`;
      const body = utf8Encode(JSON.stringify({ caption: meta.caption, durationMs: meta.durationMs, posterBytes: meta.poster?.length }));
      const auth = verifySignedRequest(signedHeaders(keys, 'PUT', path, body, now()), 'PUT', path, body, now(), seenSigs);
      if (!auth.ok) throw new ServerError('UNAUTHORIZED', 401, 'bad signature');
      const m = media.get(contentHash);
      if (!m) throw new ServerError('NOT_FOUND', 404, 'media not found');
      if (m.uploadedBy !== auth.address) throw new ServerError('FORBIDDEN', 403, 'only the uploader can describe this file');
      if (m.mediaType !== 'video') throw new ServerError('BAD_REQUEST', 400, 'only videos carry a caption and poster');
      const describes = meta.caption !== undefined || meta.poster !== undefined;
      // nothing to set: a no-op, like the real server
      if (!describes && meta.durationMs === undefined) return { moderation: m.moderation };
      // a post already uses the file: its description is final (no bait and switch)
      if (state().contentIndex.has(contentHash)) throw new ServerError('CONFLICT', 409, 'the file is already posted');
      let caption = '';
      if (meta.caption !== undefined) {
        const c = checkCaption(meta.caption);
        if (!c.ok) throw new ServerError(c.code, 400, c.code, { field: 'caption' });
        caption = c.caption;
      }
      if (meta.durationMs !== undefined && !isValidDurationMs(meta.durationMs)) throw new ServerError('BAD_REQUEST', 400, 'durationMs', { field: 'durationMs' });
      // the duration read from the file wins over a client's
      if (meta.durationMs !== undefined && m.durationMs === undefined) m.durationMs = meta.durationMs;
      if (!describes) return { moderation: m.moderation };
      let poster: Uint8Array | null = null;
      if (meta.poster !== undefined) {
        // what the app sends: metadata stripped before signing (the server refuses a poster that still carries any)
        poster = stripJpegMetadata(meta.poster);
        if (!poster || meta.poster.length === 0 || meta.poster.length > POSTER_MAX_BYTES) {
          throw new ServerError('BAD_REQUEST', 400, 'poster must be a JPEG up to ' + POSTER_MAX_BYTES + ' bytes', { field: 'poster' });
        }
      }
      // signed by the uploader (the real client signs in its request; here the mock signs with the same keys)
      const metaSig = signVideoMeta(keys, contentHash, caption || null, poster);
      if (caption) m.caption = caption;
      else delete m.caption;
      m.moderation = caption ? stronger(m.moderation, captionModeration(caption)) : m.moderation;
      if (poster) {
        // image moderation: a placeholder here, as in the real server's heuristic provider
        m.poster = poster;
        m.posterUri = 'data:image/jpeg;base64,' + base64.encode(poster);
        m.posterSha256 = toHex(sha256(poster));
      } else {
        delete m.poster;
        delete m.posterUri;
        delete m.posterSha256;
      }
      m.metaSig = metaSig;
      return { moderation: m.moderation };
    },
    async mediaInfo(contentHash): Promise<MediaInfoWire | null> {
      const m = media.get(contentHash);
      if (!m) return null;
      const signer = describedBy(contentHash, m.caption ?? null, m.posterSha256 ?? null, m.metaSig);
      return {
        caption: signer !== null ? (m.caption ?? null) : null,
        posterUri: signer !== null ? (m.posterUri ?? null) : null,
        durationMs: m.durationMs ?? null,
        signer,
        ...(m.clip ? { clip: m.clip } : {}),
      };
    },
    async fetchMedia(contentHash) {
      const m = media.get(contentHash);
      return m ? { bytes: m.bytes, mime: m.mime } : null;
    },
    mediaUrl: () => null,
    async report(keys, postId, reason, details) {
      const path = '/v1/moderation/reports';
      const body = utf8Encode(JSON.stringify(details ? { postId, reason, details } : { postId, reason }));
      const auth = verifySignedRequest(signedHeaders(keys, 'POST', path, body, now()), 'POST', path, body, now(), seenSigs);
      if (!auth.ok) throw new ServerError('UNAUTHORIZED', 401, 'bad signature');
      if (!isHex(postId, 32)) throw new ServerError('BAD_REQUEST', 400, 'postId', { field: 'postId' });
    },
    async moderationRules() {
      return {
        version: 1,
        rulesHash: state().params.moderation.rulesHash,
        text: {
          ka: 'აკრძალულია: თაღლითობა და "უფასო STE" სქემები, სპამი, შიშველი სხეული, ძალადობა, სიძულვილის ენა, შევიწროება, უკანონო შინაარსი, საავტორო უფლებების დარღვევა, დეზინფორმაცია. AI ნიშნავს საეჭვო პოსტს (ქულა ≥ ' + FLAG_THRESHOLD + '), საბოლოო გადაწყვეტილებას იღებს საზოგადოების ხმა ჯაჭვზე.',
          en: 'Not allowed: scams and "free STE" schemes, spam, nudity, violence, hate, harassment, illegal content, copyright infringement, misinformation. AI flags suspicious posts (score ≥ ' + FLAG_THRESHOLD + '); the community vote on chain decides.',
        },
      };
    },
  };
  return api;
}
