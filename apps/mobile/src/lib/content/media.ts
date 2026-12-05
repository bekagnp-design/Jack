// Fetch a post's media file and VERIFY it against the on-chain contentHash before showing it.
import { base64 } from '@scure/base';
import { sha256, toHex } from '@ste/core';
import type { ServerApi } from '@/lib/server/types';
import { decodeCard, type CardDoc } from './card';

export type MediaResult =
  | { kind: 'card'; doc: CardDoc; verified: true }
  | { kind: 'text'; text: string; verified: true }
  | { kind: 'image'; uri: string; verified: true }
  | { kind: 'video'; uri: string; verified: boolean }
  | { kind: 'tampered' }
  | { kind: 'missing' };

const cache = new Map<string, Promise<MediaResult>>();

export function verifyBytes(bytes: Uint8Array, contentHash: string): boolean {
  return toHex(sha256(bytes)) === contentHash;
}

export function interpretMedia(bytes: Uint8Array, mime: string, mediaType: string, contentHash: string): MediaResult {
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
  // video: verified bytes -> object URL (web) / data URI (native)
  const vMime = /^video\/(mp4|quicktime)$/.test(mime) ? mime : 'video/mp4';
  if (typeof URL !== 'undefined' && typeof Blob !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      return { kind: 'video', uri: URL.createObjectURL(new Blob([bytes as BlobPart], { type: vMime })), verified: true };
    } catch {
      // fall through
    }
  }
  return { kind: 'video', uri: `data:${vMime};base64,${base64.encode(bytes)}`, verified: true };
}

export function loadMedia(server: ServerApi, contentHash: string, mediaType: string): Promise<MediaResult> {
  const key = server.kind + ':' + contentHash;
  let p = cache.get(key);
  if (!p) {
    p = (async (): Promise<MediaResult> => {
      const f = await server.fetchMedia(contentHash);
      if (!f) {
        // large videos on a real server: stream from URL, unverified (labelled in the UI)
        const url = mediaType === 'video' ? server.mediaUrl(contentHash) : null;
        return url ? { kind: 'video', uri: url, verified: false } : { kind: 'missing' };
      }
      return interpretMedia(f.bytes, f.mime, mediaType, contentHash);
    })();
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    if (cache.size > 300) cache.delete(cache.keys().next().value as string);
  }
  return p;
}
