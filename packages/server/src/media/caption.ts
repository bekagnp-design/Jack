// Video metadata the uploader stores with its file (PUT /v1/media/:hash/meta): a short caption, a first-frame
// poster and the duration. The chain has no caption field and its consensus rules stay unchanged: the post's
// `srv:<contentHash>` mediaRef points at the file, and the file's metadata record holds these. Same rules as the
// app (apps/mobile/src/lib/video/policy.ts).
import sharp from 'sharp';
import { ApiError, badRequest } from '../errors.js';

export const CAPTION_MAX = 150;
export const VIDEO_MAX_MS = 60_000;
export const VIDEO_DURATION_SLACK_MS = 600;
/** decoded poster bytes accepted (a 64 KB JSON body holds its base64) */
export const POSTER_MAX_BYTES = 40 * 1024;
/** longest side of a poster (the app sends 360 x 640) */
export const POSTER_MAX_SIDE = 1280;

// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;

/** NFC, whitespace runs folded to one space, trimmed; rejects controls / bidi overrides and > CAPTION_MAX code points */
export function cleanCaption(raw: string): string {
  if (BAD_CHARS.test(raw.replace(/[\n\t]/g, ' '))) throw new ApiError('CAPTION_INVALID', 'caption contains control or bidi-override characters', { field: 'caption' });
  const c = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if ([...c].length > CAPTION_MAX) throw new ApiError('CAPTION_TOO_LONG', `caption longer than ${CAPTION_MAX} characters`, { field: 'caption' });
  return c;
}

export function checkDurationMs(ms: number): number {
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > VIDEO_MAX_MS + VIDEO_DURATION_SLACK_MS) throw badRequest('durationMs out of range', 'durationMs');
  return ms;
}

/**
 * True when the JPEG carries no metadata segment (APP1..APP15: EXIF / GPS / XMP / ICC, COM) before its first scan.
 * null when the marker structure is broken.
 */
export function jpegMetadataFree(b: Uint8Array): boolean | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let p = 2;
  while (p + 4 <= b.length) {
    if (b[p] !== 0xff) return null;
    const m = b[p + 1]!;
    if (m === 0xff) {
      p++; // fill byte
      continue;
    }
    if (m === 0xda) return true; // start of scan: entropy-coded data follows
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      p += 2;
      continue;
    }
    const len = (b[p + 2]! << 8) | b[p + 3]!;
    if (len < 2 || p + 2 + len > b.length) return null;
    if ((m >= 0xe1 && m <= 0xef) || m === 0xfe) return false;
    p += 2 + len;
  }
  return null;
}

/**
 * Check the poster and store it AS SENT (its SHA-256 is what the uploader signs): a JPEG that decodes, at most
 * POSTER_MAX_SIDE a side and without metadata segments (the app strips them before signing; nothing to re-encode).
 */
export async function processPoster(raw: Uint8Array): Promise<Uint8Array> {
  if (raw.length === 0 || raw.length > POSTER_MAX_BYTES) throw badRequest(`poster must be 1..${POSTER_MAX_BYTES} bytes`, 'poster');
  const clean = jpegMetadataFree(raw);
  if (clean === null) throw badRequest('poster must be a JPEG', 'poster');
  if (!clean) throw badRequest('poster must not carry metadata (EXIF, XMP, ICC, comments)', 'poster');
  try {
    const input = sharp(raw, { limitInputPixels: 4_000_000, failOn: 'error', animated: false });
    const meta = await input.metadata();
    if (meta.format !== 'jpeg') throw badRequest('poster must be a JPEG', 'poster');
    if (!meta.width || !meta.height || meta.width > POSTER_MAX_SIDE || meta.height > POSTER_MAX_SIDE) {
      throw badRequest(`poster must be at most ${POSTER_MAX_SIDE} px a side`, 'poster');
    }
    // decode it fully once: a file that only looks like a JPEG is refused here, never served
    await input.raw().toBuffer();
    return raw.slice();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw badRequest('poster could not be decoded', 'poster');
  }
}
