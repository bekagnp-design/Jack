// Video-first post rules shared by the create screen, the mock server and the tests (pure, no React Native).
// New posts from the app are short videos with an optional caption; the chain and the server still READ older
// image / text posts.

/** a caption is at most this many characters (Unicode code points) */
export const CAPTION_MAX = 150;
/** longest video the app posts */
export const VIDEO_MAX_MS = 60_000;
/** pickers round durations: a "60 s" clip may report 60.4 s */
export const VIDEO_DURATION_SLACK_MS = 600;
/** largest poster (first-frame JPEG) stored with a video; base64 of it plus a caption fits a 64 KB JSON body */
export const POSTER_MAX_BYTES = 40 * 1024;
/** the only media type the app creates now (the chain also knows image and text) */
export const NEW_POST_MEDIA_TYPE = 'video' as const;

// C0/C1 controls (newlines and tabs are folded to spaces first) and bidi overrides / isolates
// eslint-disable-next-line no-control-regex
const BAD_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/;
// eslint-disable-next-line no-control-regex
const BAD_CHARS_G = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

function codePoints(s: string): string[] {
  return [...s];
}

export function captionLength(s: string): number {
  return codePoints(s).length;
}

/**
 * What the input box keeps: control and bidi-override characters dropped, line breaks and runs of spaces folded
 * into one space, at most CAPTION_MAX code points (never splits a surrogate pair). Leading space is dropped,
 * trailing space is kept while typing.
 */
export function clipCaptionInput(raw: string): string {
  const s = raw.replace(/[\r\n\t]+/g, ' ').replace(BAD_CHARS_G, '').replace(/ {2,}/g, ' ').replace(/^ +/, '');
  const cps = codePoints(s);
  return cps.length > CAPTION_MAX ? cps.slice(0, CAPTION_MAX).join('') : s;
}

/** The caption as stored: cleaned and trimmed; '' = no caption. */
export function normalizeCaption(raw: string): string {
  return clipCaptionInput(raw.normalize('NFC')).trim();
}

/** Strict check of a caption received from a client (server side and mock): no silent rewriting. */
export function checkCaption(raw: unknown): { ok: true; caption: string } | { ok: false; code: 'CAPTION_INVALID' | 'CAPTION_TOO_LONG' } {
  if (typeof raw !== 'string') return { ok: false, code: 'CAPTION_INVALID' };
  if (BAD_CHARS.test(raw.replace(/[\n\t]/g, ' '))) return { ok: false, code: 'CAPTION_INVALID' };
  const c = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (captionLength(c) > CAPTION_MAX) return { ok: false, code: 'CAPTION_TOO_LONG' };
  return { ok: true, caption: c };
}

export type VideoPickProblem = 'NOT_VIDEO' | 'TOO_LONG' | 'TOO_BIG';

export interface PickedVideoInfo {
  /** picker asset type ('video' | 'image' | ...), if reported */
  type?: string | null;
  mime?: string | null;
  sizeBytes?: number | null;
  durationMs?: number | null;
}

/** Can this picked file become a post? Unknown size / duration pass here and are checked on the bytes later. */
export function checkPickedVideo(a: PickedVideoInfo, maxBytes: number): { ok: true } | { ok: false; code: VideoPickProblem } {
  const isVideo = a.type === 'video' || (typeof a.mime === 'string' && a.mime.toLowerCase().startsWith('video/'));
  if (!isVideo || a.type === 'image' || a.type === 'livePhoto') return { ok: false, code: 'NOT_VIDEO' };
  if (typeof a.sizeBytes === 'number' && a.sizeBytes > maxBytes) return { ok: false, code: 'TOO_BIG' };
  if (typeof a.durationMs === 'number' && a.durationMs > VIDEO_MAX_MS + VIDEO_DURATION_SLACK_MS) return { ok: false, code: 'TOO_LONG' };
  return { ok: true };
}

/**
 * Content-Type to upload a video with. MP4 and QuickTime (.mov, what iPhones record) are both ISO-BMFF files that
 * start with an `ftyp` box; the server accepts them as video/mp4, sniffs the box and scrubs metadata boxes.
 * null = not an ISO-BMFF video (webm, garbage, an image).
 */
export function videoUploadMime(bytes: Uint8Array): 'video/mp4' | null {
  if (bytes.length < 12) return null;
  return bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70 ? 'video/mp4' : null;
}

/** "0:07", "1:00" (rounded to the second, minimum 0:01 for any positive length) */
export function fmtClipDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const s = Math.max(1, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** A duration a client may claim for its video (ms, positive, at most the post limit plus slack). */
export function isValidDurationMs(x: unknown): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x > 0 && x <= VIDEO_MAX_MS + VIDEO_DURATION_SLACK_MS;
}
