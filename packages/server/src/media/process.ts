// Upload sanitizing: magic-byte sniffing, image re-encode (drops EXIF/GPS/XMP/ICC text, applies
// orientation, caps size), MP4 metadata scrubbing, strict UTF-8 text. The SHA-256 the server
// returns is of the STORED (sanitized) bytes, which is what goes on chain.
import sharp from 'sharp';
import { ApiError, badRequest } from '../errors.js';
import type { AcceptedMime, UploadLimits } from '../config.js';
import { VIDEO_DURATION_SLACK_MS, VIDEO_MAX_MS } from './caption.js';

export type MediaKind = 'image' | 'video' | 'text';

export function kindOf(mime: AcceptedMime): MediaKind {
  if (mime === 'video/mp4') return 'video';
  if (mime === 'text/plain') return 'text';
  return 'image';
}

export function maxBytesFor(mime: AcceptedMime, limits: UploadLimits): number {
  const k = kindOf(mime);
  return k === 'image' ? limits.imageBytes : k === 'video' ? limits.videoBytes : limits.textBytes;
}

/** Detect the real type from magic bytes. null = unknown / not a binary type we accept. */
export function sniffMime(b: Uint8Array): AcceptedMime | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((x, i) => b[i] === x)) return 'image/png';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  if (b.length >= 12 && ascii(b, 4, 8) === 'ftyp') return 'video/mp4';
  return null;
}

function ascii(b: Uint8Array, from: number, to: number): string {
  let s = '';
  for (let i = from; i < to; i++) s += String.fromCharCode(b[i]!);
  return s;
}

export interface ProcessedMedia {
  bytes: Uint8Array;
  mime: AcceptedMime;
  mediaType: MediaKind;
  /** decoded text (text/plain only) */
  text?: string;
  width?: number;
  height?: number;
  /** video: duration read from the file itself (moov/mvhd) */
  durationMs?: number;
}

export async function processUpload(raw: Uint8Array, declared: AcceptedMime, limits: UploadLimits): Promise<ProcessedMedia> {
  if (raw.length === 0) throw badRequest('empty file', 'body');
  if (raw.length > maxBytesFor(declared, limits)) {
    throw new ApiError('PAYLOAD_TOO_LARGE', `file larger than ${maxBytesFor(declared, limits)} bytes for ${declared}`);
  }
  const kind = kindOf(declared);
  if (kind === 'text') {
    if (sniffMime(raw) !== null) throw new ApiError('UNSUPPORTED_MEDIA_TYPE', 'content is binary, not text/plain');
    const text = validateText(raw);
    const bytes = new TextEncoder().encode(text);
    return { bytes, mime: declared, mediaType: 'text', text };
  }
  const sniffed = sniffMime(raw);
  if (sniffed !== declared) {
    throw new ApiError('UNSUPPORTED_MEDIA_TYPE', 'file content does not match Content-Type', { sniffed: sniffed ?? 'unknown' });
  }
  if (kind === 'video') {
    const bytes = sanitizeMp4(raw);
    // the 60 s limit is the server's own check of the file, not the duration a client reports
    const durationMs = mp4DurationMs(bytes);
    if (durationMs === null) throw badRequest('mp4: duration unknown (moov/mvhd)', 'body');
    if (durationMs > VIDEO_MAX_MS + VIDEO_DURATION_SLACK_MS) {
      throw new ApiError('VIDEO_TOO_LONG', `video longer than ${VIDEO_MAX_MS / 1000} s`, { durationMs });
    }
    return { bytes, mime: declared, mediaType: 'video', durationMs: Math.max(1, durationMs) };
  }
  return reencodeImage(raw, declared, limits);
}

/** Strict UTF-8, no NUL / control chars except tab and newlines, BOM removed, CRLF -> LF, non-empty. */
export function validateText(raw: Uint8Array): string {
  let s: string;
  try {
    s = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(raw);
  } catch {
    throw badRequest('text is not valid UTF-8', 'body');
  }
  s = s.replace(/\r\n?/g, '\n');
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000b-\u001f\u007f‪-‮⁦-⁩]/.test(s)) {
    throw badRequest('text contains control or bidi-override characters', 'body');
  }
  if (s.trim().length === 0) throw badRequest('text is empty', 'body');
  return s;
}

async function reencodeImage(raw: Uint8Array, mime: AcceptedMime, limits: UploadLimits): Promise<ProcessedMedia> {
  try {
    const input = sharp(raw, { limitInputPixels: limits.maxImagePixels, failOn: 'error', animated: false });
    const meta = await input.metadata();
    const fmt = { 'image/jpeg': 'jpeg', 'image/png': 'png', 'image/webp': 'webp' }[mime as 'image/jpeg'];
    if (meta.format !== fmt) throw new ApiError('UNSUPPORTED_MEDIA_TYPE', 'image format does not match Content-Type');
    // rotate() applies EXIF orientation; sharp writes NO metadata unless asked (EXIF/GPS/XMP/IPTC dropped)
    let pipeline = input
      .rotate()
      .resize({ width: limits.maxImageSide, height: limits.maxImageSide, fit: 'inside', withoutEnlargement: true });
    if (mime === 'image/jpeg') pipeline = pipeline.jpeg({ quality: 85, mozjpeg: true });
    else if (mime === 'image/png') pipeline = pipeline.png({ compressionLevel: 9 });
    else pipeline = pipeline.webp({ quality: 85 });
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    return {
      bytes: new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
      mime,
      mediaType: 'image',
      width: info.width,
      height: info.height,
    };
  } catch (e) {
    if (e instanceof ApiError) throw e;
    const msg = (e as Error).message ?? '';
    if (/pixel limit/i.test(msg)) throw new ApiError('PAYLOAD_TOO_LARGE', 'image has too many pixels');
    throw badRequest('image could not be decoded', 'body');
  }
}

// ---- MP4 -------------------------------------------------------------------------------
// v0.1 does not transcode video (no ffmpeg). We validate the ISO-BMFF box structure and blank
// metadata boxes by renaming them to "free" and zeroing their payload. Top level: an ALLOWLIST
// (ftyp, moov, mdat, free, skip, wide); every other top-level box (uuid/XMP, meta, udta, vendor
// boxes, ...) is blanked. Inside moov/trak: udta, meta and uuid (GPS "©xyz", device names, XMP)
// are blanked. Box sizes stay the same, so chunk offsets (stco/co64) remain valid.

const TOP_LEVEL_KEEP = new Set(['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide']);
const SCRUB = new Set(['udta', 'meta', 'uuid']);
const CONTAINERS_TO_WALK = new Set(['moov', 'trak']);
const MAX_BOXES = 10_000;

interface Box {
  type: string;
  start: number;
  headerLen: number;
  end: number;
}

function readBoxes(b: Uint8Array, from: number, to: number, counter: { n: number }): Box[] {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const boxes: Box[] = [];
  let p = from;
  while (p < to) {
    if (++counter.n > MAX_BOXES) throw badRequest('mp4: too many boxes', 'body');
    if (to - p < 8) throw badRequest('mp4: truncated box header', 'body');
    let size = view.getUint32(p);
    const type = ascii(b, p + 4, p + 8);
    let headerLen = 8;
    if (size === 1) {
      if (to - p < 16) throw badRequest('mp4: truncated largesize', 'body');
      const big = view.getBigUint64(p + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) throw badRequest('mp4: box too large', 'body');
      size = Number(big);
      headerLen = 16;
    } else if (size === 0) {
      size = to - p; // extends to end of enclosing container
    }
    if (size < headerLen || p + size > to) throw badRequest(`mp4: bad size for box "${type.replace(/[^\x20-\x7e]/g, '?')}"`, 'body');
    if (!/^[\x20-\x7e\xa9]{4}$/.test(type)) throw badRequest('mp4: invalid box type', 'body');
    boxes.push({ type, start: p, headerLen, end: p + size });
    p += size;
  }
  return boxes;
}

export function sanitizeMp4(raw: Uint8Array): Uint8Array {
  const out = raw.slice();
  const counter = { n: 0 };
  const top = readBoxes(out, 0, out.length, counter);
  if (top[0]?.type !== 'ftyp') throw new ApiError('UNSUPPORTED_MEDIA_TYPE', 'mp4: first box must be ftyp');
  if (!top.some((x) => x.type === 'moov')) throw badRequest('mp4: missing moov box', 'body');
  if (!top.some((x) => x.type === 'mdat')) throw badRequest('mp4: missing mdat box', 'body');
  const scrub = (box: Box) => {
    out.set([0x66, 0x72, 0x65, 0x65], box.start + 4); // "free"
    out.fill(0, box.start + box.headerLen, box.end);
  };
  const walk = (boxes: Box[], depth: number) => {
    for (const box of boxes) {
      if (SCRUB.has(box.type)) scrub(box);
      else if (CONTAINERS_TO_WALK.has(box.type) && depth < 4) {
        walk(readBoxes(out, box.start + box.headerLen, box.end, counter), depth + 1);
      }
    }
  };
  for (const box of top) {
    if (box.type === 'moov') walk(readBoxes(out, box.start + box.headerLen, box.end, counter), 1);
    else if (!TOP_LEVEL_KEEP.has(box.type)) scrub(box);
  }
  return out;
}

/**
 * Duration of an MP4 from its movie header (moov/mvhd, version 0 or 1; a fragmented file's moov/mvex/mehd when the
 * header says 0). null when the file does not state it (no moov/mvhd, timescale 0, "unknown" all-ones duration).
 */
export function mp4DurationMs(b: Uint8Array): number | null {
  const counter = { n: 0 };
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const moov = readBoxes(b, 0, b.length, counter).find((x) => x.type === 'moov');
  if (!moov) return null;
  const kids = readBoxes(b, moov.start + moov.headerLen, moov.end, counter);
  const mvhd = kids.find((x) => x.type === 'mvhd');
  if (!mvhd) return null;
  const p = mvhd.start + mvhd.headerLen;
  const version = b[p];
  let timescale: number;
  let duration: number;
  if (version === 1) {
    if (mvhd.end - p < 32) return null;
    timescale = view.getUint32(p + 20);
    const d = view.getBigUint64(p + 24);
    if (d === 0xffffffffffffffffn || d > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    duration = Number(d);
  } else if (version === 0) {
    if (mvhd.end - p < 20) return null;
    timescale = view.getUint32(p + 12);
    duration = view.getUint32(p + 16);
    if (duration === 0xffffffff) return null;
  } else return null;
  if (timescale === 0) return null;
  if (duration === 0) {
    // fragmented MP4: the overall duration is in mvex/mehd (same timescale)
    const mvex = kids.find((x) => x.type === 'mvex');
    const mehd = mvex ? readBoxes(b, mvex.start + mvex.headerLen, mvex.end, counter).find((x) => x.type === 'mehd') : undefined;
    if (!mehd) return null;
    const q = mehd.start + mehd.headerLen;
    if (b[q] === 1 && mehd.end - q >= 12) duration = Number(view.getBigUint64(q + 4));
    else if (b[q] === 0 && mehd.end - q >= 8) duration = view.getUint32(q + 4);
    if (!Number.isSafeInteger(duration) || duration === 0) return null;
  }
  return Math.round((duration * 1000) / timescale);
}
