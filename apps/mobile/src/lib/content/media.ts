// Fetch a post's media file and VERIFY it against the on-chain contentHash before showing it; and the light
// "info" of a video (caption, poster, duration) that thumbnails and the author block need without the video bytes.
import { base64 } from '@scure/base';
import { sha256, toHex } from '@ste/core';
import { DEMO_CLIPS, type DemoClip } from '@/lib/demo/videoClips';
import type { Caption, ServerApi } from '@/lib/server/types';
import { decodeCard, type CardDoc } from './card';
import { decodeClipDoc, DEMO_CLIP_MIME } from './clip';

/**
 * a bundled asset (require(...): an asset id natively, its URL string in a web export) or a URI (blob:, data:,
 * https:)
 */
export type VideoSource = number | string | { uri: string };
/** an image an <Image> can show: a bundled asset (id or URL string) or a URI */
export type ImageSource = number | string | { uri: string };

export type MediaResult =
  | { kind: 'card'; doc: CardDoc; verified: true }
  | { kind: 'text'; text: string; verified: true }
  | { kind: 'image'; uri: string; verified: true }
  /**
   * verified: the played bytes are the ones whose SHA-256 is on chain. DEMO clips are bundled with the app: what is
   * hashed on chain is their small descriptor, not the clip, so they are not marked verified.
   */
  | { kind: 'video'; source: VideoSource; verified: boolean; clip?: string }
  | { kind: 'tampered' }
  | { kind: 'missing' };

export interface MediaInfo {
  caption: Caption | null;
  poster: ImageSource | null;
  durationMs: number | null;
  /** DEMO: the bundled clip of a demo bot's post */
  clip: string | null;
  /**
   * who vouches for the caption / poster: 'bundle' (a DEMO clip's own, shipped with the app), the address whose
   * signature over them verified, or null (nothing described)
   */
  by: 'bundle' | string | null;
}

export const NO_INFO: MediaInfo = { caption: null, poster: null, durationMs: null, clip: null, by: null };

/**
 * The info as a post by `author` may show it: a caption / poster signed by someone else (or by no one) is dropped,
 * whatever the server says. The duration stays (the player shows the real one anyway).
 */
export function infoForAuthor(info: MediaInfo, author: string): MediaInfo {
  if (info.by === 'bundle' || (info.by !== null && info.by === author)) return info;
  if (info.caption === null && info.poster === null) return info;
  return { ...info, caption: null, poster: null };
}

const cache = new Map<string, Promise<MediaResult>>();
/**
 * verified videos (whole files as blobs) are kept apart and few: the top card, the one behind it, and a couple just
 * swiped; each one dropped revokes its object URL (on an iPhone, 100 kept clips would exhaust the page's memory)
 */
const videoCache = new Map<string, Promise<MediaResult>>();
export const VIDEO_CACHE_MAX = 4;
const infoCache = new Map<string, Promise<MediaInfo>>();
/** object URLs we created, revoked when their entry leaves the cache (blob memory) */
const objectUrls = new Map<string, string>();

export function demoClip(id: string | null | undefined): DemoClip | undefined {
  return id ? DEMO_CLIPS.find((c) => c.id === id) : undefined;
}

export function verifyBytes(bytes: Uint8Array, contentHash: string): boolean {
  return toHex(sha256(bytes)) === contentHash;
}

/** The caption in the UI language (a user's caption is shown as typed). */
export function captionText(c: Caption | null | undefined, lang: 'ka' | 'en'): string {
  if (!c) return '';
  if (typeof c === 'string') return c;
  return (lang === 'en' ? c.en || c.ka : c.ka || c.en).trim();
}

export function interpretMedia(
  bytes: Uint8Array,
  mime: string,
  mediaType: string,
  contentHash: string,
  opts: { demoClips?: boolean } = {},
): MediaResult {
  if (!verifyBytes(bytes, contentHash)) return { kind: 'tampered' };
  if (mediaType === 'text') {
    const doc = decodeCard(bytes);
    if (doc) return { kind: 'card', doc, verified: true };
    return { kind: 'text', text: new TextDecoder().decode(bytes).slice(0, 4096), verified: true };
  }
  if (mediaType === 'image') {
    const safeMime = /^image\/(jpeg|png|webp)$/.test(mime) ? mime : 'image/jpeg';
    return { kind: 'image', uri: `data:${safeMime};base64,${base64.encode(bytes)}`, verified: true };
  }
  // DEMO bot post: a descriptor naming a bundled clip (only ever accepted from the in-app mock server)
  if (mime === DEMO_CLIP_MIME) {
    const doc = opts.demoClips ? decodeClipDoc(bytes) : null;
    const clip = doc ? demoClip(doc.clip) : undefined;
    return clip ? { kind: 'video', source: clip.video, verified: false, clip: clip.id } : { kind: 'missing' };
  }
  // video: verified bytes -> object URL (web) / data URI (native)
  const vMime = /^video\/(mp4|quicktime)$/.test(mime) ? mime : 'video/mp4';
  if (typeof URL !== 'undefined' && typeof Blob !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      const uri = URL.createObjectURL(new Blob([bytes as BlobPart], { type: vMime }));
      objectUrls.set(contentHash, uri);
      return { kind: 'video', source: { uri }, verified: true };
    } catch {
      // fall through
    }
  }
  return { kind: 'video', source: { uri: `data:${vMime};base64,${base64.encode(bytes)}` }, verified: true };
}

function trim<V>(m: Map<string, V>, max: number, onDrop?: (k: string) => void): void {
  while (m.size > max) {
    const k = m.keys().next().value as string;
    m.delete(k);
    onDrop?.(k);
  }
}

/** mounted users of a file's media (a card on screen keeps its blob alive even after the LRU dropped it) */
const users = new Map<string, number>();

export function retainMedia(contentHash: string): void {
  users.set(contentHash, (users.get(contentHash) ?? 0) + 1);
}

export function releaseMedia(contentHash: string): void {
  const n = (users.get(contentHash) ?? 0) - 1;
  if (n > 0) {
    users.set(contentHash, n);
    return;
  }
  users.delete(contentHash);
  if (!videoCache.has('mock:' + contentHash) && !videoCache.has('http:' + contentHash)) revokeVideo(contentHash);
}

function revokeVideo(h: string): void {
  if (users.has(h)) return; // still on screen: revoked when its last user lets go
  const u = objectUrls.get(h);
  if (!u) return;
  objectUrls.delete(h);
  try {
    URL.revokeObjectURL(u);
  } catch {
    // ignore
  }
}

export function loadMedia(server: ServerApi, contentHash: string, mediaType: string): Promise<MediaResult> {
  const key = server.kind + ':' + contentHash;
  const video = mediaType === 'video';
  const store = video ? videoCache : cache;
  let p = store.get(key);
  if (p) {
    // most recently used last (the LRU drops from the front)
    store.delete(key);
    store.set(key, p);
    return p;
  }
  p = (async (): Promise<MediaResult> => {
    const f = await server.fetchMedia(contentHash);
    if (!f) {
      // the file could not be fetched (network, server error): a video still plays from its URL, unverified (the
      // card then shows no SHA-256 badge)
      const url = video ? server.mediaUrl(contentHash) : null;
      return url ? { kind: 'video', source: { uri: url }, verified: false } : { kind: 'missing' };
    }
    return interpretMedia(f.bytes, f.mime, mediaType, contentHash, { demoClips: server.kind === 'mock' });
  })();
  p.catch(() => store.delete(key));
  store.set(key, p);
  if (video) {
    trim(videoCache, VIDEO_CACHE_MAX, (k) => {
      const h = k.slice(k.indexOf(':') + 1);
      if (!videoCache.has('mock:' + h) && !videoCache.has('http:' + h)) revokeVideo(h);
    });
  } else trim(cache, 120);
  return p;
}

/** test hook: how many verified video blobs are alive */
export function liveVideoUrls(): number {
  return objectUrls.size;
}

/** Caption, poster and duration of a video post (no video bytes). Unknown parts are null. */
export function loadMediaInfo(server: ServerApi, contentHash: string): Promise<MediaInfo> {
  const key = server.kind + ':' + contentHash;
  let p = infoCache.get(key);
  if (!p) {
    p = server.mediaInfo(contentHash).then((w): MediaInfo => {
      if (!w) return hintedInfo(contentHash) ?? NO_INFO;
      const clip = server.kind === 'mock' ? demoClip(w.clip) : undefined;
      if (clip) {
        // a bundled clip: its own caption and poster ship with the app; a caption over it is signed by its uploader
        return w.caption !== null
          ? { caption: w.caption, poster: clip.poster, durationMs: clip.durationMs, clip: clip.id, by: w.signer }
          : { caption: { ka: clip.ka, en: clip.en }, poster: clip.poster, durationMs: clip.durationMs, clip: clip.id, by: 'bundle' };
      }
      return { caption: w.caption, poster: w.posterUri ? { uri: w.posterUri } : null, durationMs: w.durationMs, clip: null, by: w.signer };
    });
    p.catch(() => infoCache.delete(key));
    infoCache.set(key, p);
    trim(infoCache, 600);
  }
  return p;
}

// Saved posts remember which DEMO clip they showed (a bookmark stores the clip id, never video bytes), so the grid
// and the viewer can still show it after the demo chain restarted and the mock server forgot the descriptor.
const clipHints = new Map<string, string>();

export function rememberClip(contentHash: string, clip: string): void {
  if (demoClip(clip)) clipHints.set(contentHash, clip);
}

export function clipHint(contentHash: string): string | null {
  return clipHints.get(contentHash) ?? null;
}

/** MediaInfo of a remembered DEMO clip (null when there is no hint) */
export function hintedInfo(contentHash: string): MediaInfo | null {
  const clip = demoClip(clipHint(contentHash));
  return clip ? { caption: { ka: clip.ka, en: clip.en }, poster: clip.poster, durationMs: clip.durationMs, clip: clip.id, by: 'bundle' } : null;
}
