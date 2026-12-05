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
/** longest side of the stored poster */
export const POSTER_MAX_SIDE = 720;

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

/** Decode + re-encode the poster (drops every metadata block, caps the size); JPEG out. */
export async function processPoster(raw: Uint8Array): Promise<Uint8Array> {
  if (raw.length === 0 || raw.length > POSTER_MAX_BYTES) throw badRequest(`poster must be 1..${POSTER_MAX_BYTES} bytes`, 'poster');
  try {
    const input = sharp(raw, { limitInputPixels: 4_000_000, failOn: 'error', animated: false });
    const meta = await input.metadata();
    if (meta.format !== 'jpeg') throw badRequest('poster must be a JPEG', 'poster');
    const out = await input
      .rotate()
      .resize({ width: POSTER_MAX_SIDE, height: POSTER_MAX_SIDE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 78, mozjpeg: true })
      .toBuffer();
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw badRequest('poster could not be decoded', 'poster');
  }
}
