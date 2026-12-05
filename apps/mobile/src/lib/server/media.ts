// Shared media rules (same limits as the real server, docs/API.md "Media").
import { addressFromPubKey, sha256, sign, toHex, verifyVideoMetaSig, videoMetaSigningBytes, type KeyPair, type MediaType } from '@ste/core';
import { mp4SanitizedFrom, sanitizeMp4 } from '@/lib/video/mp4';
import type { Caption, MetaSig, ServerApi, UploadResult } from './types';

export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'text/plain'] as const;
export type AcceptedMime = (typeof ACCEPTED_TYPES)[number];

export const MAX_BYTES: Record<MediaType, number> = {
  image: 10 * 1024 * 1024,
  video: 50 * 1024 * 1024,
  text: 4 * 1024,
};

export function mediaTypeOfMime(mime: string): MediaType | null {
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime === 'text/plain') return 'text';
  return null;
}

/** Magic-byte sniffing: the declared type must match the bytes. */
export function sniffMatches(mime: string, b: Uint8Array): boolean {
  const at = (i: number, ...xs: number[]) => xs.every((x, k) => b[i + k] === x);
  switch (mime) {
    case 'image/jpeg':
      return at(0, 0xff, 0xd8, 0xff);
    case 'image/png':
      return at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'image/webp':
      return at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50);
    case 'video/mp4':
    case 'video/quicktime':
      return at(4, 0x66, 0x74, 0x79, 0x70); // 'ftyp'
    case 'text/plain':
      return isValidUtf8(b);
    default:
      return false;
  }
}

/** Strict UTF-8 validation (no overlongs, no surrogates, max U+10FFFF). Hermes-safe (no TextDecoder fatal). */
export function isValidUtf8(b: Uint8Array): boolean {
  let i = 0;
  while (i < b.length) {
    const c = b[i]!;
    if (c < 0x80) {
      i += 1;
      continue;
    }
    let n: number;
    let min: number;
    let cp: number;
    if (c >= 0xc2 && c <= 0xdf) [n, min, cp] = [1, 0x80, c & 0x1f];
    else if (c >= 0xe0 && c <= 0xef) [n, min, cp] = [2, 0x800, c & 0x0f];
    else if (c >= 0xf0 && c <= 0xf4) [n, min, cp] = [3, 0x10000, c & 0x07];
    else return false;
    for (let k = 1; k <= n; k++) {
      const d = b[i + k];
      if (d === undefined || (d & 0xc0) !== 0x80) return false;
      cp = (cp << 6) | (d & 0x3f);
    }
    if (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return false;
    i += n + 1;
  }
  return true;
}

/** Mime from bytes (for pickers that do not report a type). */
export function sniffMime(b: Uint8Array): AcceptedMime | null {
  for (const m of ['image/jpeg', 'image/png', 'image/webp', 'video/mp4'] as const) if (sniffMatches(m, b)) return m;
  return null;
}

export function checkUpload(mime: string, bytes: Uint8Array): { ok: true; mediaType: MediaType } | { ok: false; code: string; status: number } {
  if (!(ACCEPTED_TYPES as readonly string[]).includes(mime)) return { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', status: 415 };
  const mediaType = mediaTypeOfMime(mime);
  if (!mediaType) return { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', status: 415 };
  if (bytes.length === 0) return { ok: false, code: 'BAD_REQUEST', status: 400 };
  if (bytes.length > MAX_BYTES[mediaType]) return { ok: false, code: 'PAYLOAD_TOO_LARGE', status: 413 };
  if (!sniffMatches(mime, bytes)) return { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE', status: 415 };
  return { ok: true, mediaType };
}

/**
 * The hash the app signs into a `post` tx must be the hash of the bytes the server will serve. The real server
 * re-encodes images (strips EXIF/GPS) and normalises text line endings, so its hash can differ from the bytes we
 * sent. In that case download the stored copy and verify it ourselves: SHA-256, size, media type and magic bytes.
 * Throws Error('HASH_MISMATCH') if anything does not match.
 */
export async function verifyStoredUpload(server: Pick<ServerApi, 'fetchMedia'>, sent: Uint8Array, up: UploadResult, sentMime?: string): Promise<void> {
  if (!/^[0-9a-f]{64}$/.test(up.contentHash)) throw new Error('HASH_MISMATCH');
  // the reference signed into the post must point at exactly these bytes on our server
  if (up.mediaRef !== 'srv:' + up.contentHash) throw new Error('HASH_MISMATCH');
  if (sentMime !== undefined && mediaTypeOfMime(sentMime) !== up.mediaType) throw new Error('HASH_MISMATCH');
  if (toHex(sha256(sent)) === up.contentHash && sent.length === up.size) return;
  // a video the server scrubbed: run the same scrub here; when it matches, nothing needs downloading again
  const expected = up.mediaType === 'video' ? sanitizeMp4(sent) : null;
  if (expected && expected.length === up.size && toHex(sha256(expected)) === up.contentHash) return;
  const stored = await server.fetchMedia(up.contentHash);
  if (!stored) throw new Error('HASH_MISMATCH');
  const b = stored.bytes;
  if (b.length !== up.size || b.length === 0 || b.length > MAX_BYTES[up.mediaType]) throw new Error('HASH_MISMATCH');
  if (toHex(sha256(b)) !== up.contentHash) throw new Error('HASH_MISMATCH');
  if (mediaTypeOfMime(up.mime) !== up.mediaType || !sniffMatches(up.mime, b)) throw new Error('HASH_MISMATCH');
  // a video may differ from what we sent only by metadata boxes blanked in place: never another video
  if (up.mediaType === 'video' && !mp4SanitizedFrom(sent, b)) throw new Error('HASH_MISMATCH');
}

// ---- video descriptions (caption + poster), signed by the uploader -----------------------------------------------

/** the caption text an uploader signs ('' = none; a DEMO clip's bilingual caption: both lines) */
export function captionSigningText(c: Caption | null | undefined): string {
  if (!c) return '';
  return typeof c === 'string' ? c : `${c.ka}\n${c.en}`;
}

/** the uploader's signature over (contentHash, caption, SHA-256 of the poster) */
export function signVideoMeta(keys: KeyPair, contentHash: string, caption: Caption | null, poster: Uint8Array | null): MetaSig {
  const msg = videoMetaSigningBytes({ contentHash, caption: captionSigningText(caption), posterSha256: poster ? toHex(sha256(poster)) : '' });
  return { pubKey: toHex(keys.pubKey), sig: toHex(sign(msg, keys.privKey)) };
}

/**
 * Address of whoever signed this exact description (caption + poster bytes) of the file, or null. The app shows a
 * caption / poster only when this is the post's author: the server cannot swap them or put them under a post.
 */
export function describedBy(contentHash: string, caption: Caption | null, posterSha256: string | null, metaSig: MetaSig | null | undefined): string | null {
  if (!metaSig || typeof metaSig.pubKey !== 'string' || typeof metaSig.sig !== 'string') return null;
  if (!/^[0-9a-f]{64}$/.test(metaSig.pubKey) || !/^[0-9a-f]{128}$/.test(metaSig.sig)) return null;
  const ok = verifyVideoMetaSig({ contentHash, caption: captionSigningText(caption), posterSha256: posterSha256 ?? '' }, metaSig.sig, metaSig.pubKey);
  return ok ? addressFromPubKey(metaSig.pubKey) : null;
}
