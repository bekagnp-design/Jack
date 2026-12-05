// Fixes from the video-first review: feed refill, Low Power Mode play gate, media cache limits, meta binding.
import { describe, expect, it } from 'vitest';
import { recycleSkipped } from '@/lib/feedQueue';
import { base64 } from '@scure/base';
import { addressFromPubKey, keygen, sha256, toHex, utf8Encode } from '@ste/core';
import { liveVideoUrls, loadMedia, releaseMedia, retainMedia, VIDEO_CACHE_MAX } from '@/lib/content/media';
import { createHttpServer } from '@/lib/server/http';
import { signVideoMeta, verifyStoredUpload } from '@/lib/server/media';
import type { ServerApi, UploadResult } from '@/lib/server/types';
import { stripJpegMetadata } from '@/lib/video/jpeg';
import { mp4DurationMs, mp4SanitizedFrom, sanitizeMp4 } from '@/lib/video/mp4';

const P = (id: string, author = 'a') => ({ id, author });

describe('feed: skipped posts come back when the queue runs low', () => {
  const fresh = ['1', '2', '3', '4', '5'].map((id) => P(id));
  it('nothing while enough cards are queued', () => {
    expect(recycleSkipped([P('1'), P('2')], fresh, 'me', ['3'], new Set(), null)).toEqual([]);
  });
  it('earliest skip first; never rated, mine, queued or the one just swiped', () => {
    const mine = [...fresh, P('6', 'me')];
    const out = recycleSkipped([P('5')], mine, 'me', ['4', '1', '6', '2', '3', '5'], new Set(['2']), '3');
    expect(out.map((p) => p.id)).toEqual(['4', '1']);
  });
  it('a skipped post that left the feed (day over, hidden) does not come back', () => {
    expect(recycleSkipped([], [P('1')], 'me', ['9', '1'], new Set(), null).map((p) => p.id)).toEqual(['1']);
  });
});

// ---- MP4 / JPEG fixtures -----------------------------------------------------------------------------------------
function box(type: string, payload: Uint8Array): Uint8Array {
  const b = new Uint8Array(8 + payload.length);
  new DataView(b.buffer).setUint32(0, b.length);
  b.set(utf8Encode(type), 4);
  b.set(payload, 8);
  return b;
}
function cat(...xs: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of xs) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}
function mvhd(ms: number): Uint8Array {
  const b = new Uint8Array(100);
  new DataView(b.buffer).setUint32(12, 600);
  new DataView(b.buffer).setUint32(16, Math.round((ms * 600) / 1000));
  return box('mvhd', b);
}
function mp4(seed: number, ms = 5000): Uint8Array {
  const mdat = new Uint8Array(64).map((_, i) => (i * 13 + seed) & 255);
  const trak = box('trak', cat(box('tkhd', new Uint8Array(16)), box('udta', utf8Encode('My iPhone'))));
  return cat(box('ftyp', utf8Encode('qt  \0\0\0\0qt  ')), box('moov', cat(mvhd(ms), trak, box('meta', utf8Encode('GPS +41.7+044.8')))), box('mdat', mdat), box('uuid', utf8Encode('XMP-block-------')));
}

describe('MP4: the app knows what the server stores', () => {
  it('scrubs metadata in place and reads the duration', () => {
    const raw = mp4(1, 59_500);
    const clean = sanitizeMp4(raw)!;
    expect(clean.length).toBe(raw.length);
    const text = new TextDecoder('latin1').decode(clean);
    expect(text).not.toContain('My iPhone');
    expect(text).not.toContain('GPS');
    expect(text).not.toContain('XMP');
    expect(mp4DurationMs(clean)).toBe(59_500);
    expect(sanitizeMp4(utf8Encode('not an mp4 at all'))).toBeNull();
  });

  it('an honestly scrubbed copy passes; another video, or blanked media, does not', () => {
    const raw = mp4(1);
    expect(mp4SanitizedFrom(raw, sanitizeMp4(raw)!)).toBe(true);
    expect(mp4SanitizedFrom(raw, raw)).toBe(true);
    expect(mp4SanitizedFrom(raw, sanitizeMp4(mp4(2))!)).toBe(false);
    // the server "scrubbing" the media data itself is not a scrub
    const evil = sanitizeMp4(raw)!;
    const at = evil.length - 64 - 8 - 24; // the mdat box (before the trailing uuid box)
    expect(new TextDecoder().decode(evil.subarray(at + 4, at + 8))).toBe('mdat');
    evil.set(utf8Encode('free'), at + 4);
    evil.fill(0, at + 8, at + 8 + 64);
    expect(mp4SanitizedFrom(raw, evil)).toBe(false);
  });

  it('verifyStoredUpload: a scrubbed video verifies WITHOUT downloading it again; a swapped one is refused', async () => {
    const raw = mp4(3);
    const clean = sanitizeMp4(raw)!;
    const h = toHex(sha256(clean));
    const up: UploadResult = { mediaRef: 'srv:' + h, contentHash: h, size: clean.length, mediaType: 'video', mime: 'video/mp4', moderation: { flagged: false, score: 0, labels: [] } };
    let fetched = 0;
    const server = { fetchMedia: async () => (fetched++, { bytes: clean, mime: 'video/mp4' }) };
    await verifyStoredUpload(server, raw, up, 'video/mp4');
    expect(fetched).toBe(0);
    // a server whose scrub differs is checked byte by byte against what was sent
    const other = sanitizeMp4(mp4(4))!;
    const h2 = toHex(sha256(other));
    const up2 = { ...up, contentHash: h2, mediaRef: 'srv:' + h2, size: other.length };
    await expect(verifyStoredUpload({ fetchMedia: async () => ({ bytes: other, mime: 'video/mp4' }) }, raw, up2, 'video/mp4')).rejects.toThrow('HASH_MISMATCH');
  });
});

describe('poster JPEG', () => {
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x12, 0x34, 0xff, 0xd9]);
  it('metadata segments (EXIF, comments) are stripped, everything else is kept byte for byte', () => {
    const exif = cat(JPEG.subarray(0, 20), new Uint8Array([0xff, 0xe1, 0, 8]), utf8Encode('GPS!!!'), new Uint8Array([0xff, 0xfe, 0, 4, 0x41, 0x42]), JPEG.subarray(20));
    expect(stripJpegMetadata(exif)).toEqual(JPEG);
    expect(stripJpegMetadata(JPEG)).toEqual(JPEG);
    expect(stripJpegMetadata(utf8Encode('nope'))).toBeNull();
  });
});

describe('REAL mode client: a description shows only as its uploader signed it', () => {
  const keys = keygen();
  const h = 'ab'.repeat(32);
  const poster = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9]);
  function serverWith(meta: Record<string, unknown>, posterBytes: Uint8Array): ServerApi {
    const fetchImpl = (async (url: string) => {
      if (url.endsWith('/meta')) return new Response(JSON.stringify(meta), { status: 200 });
      if (url.endsWith('/poster')) return new Response(posterBytes as BodyInit, { status: 200 });
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;
    return createHttpServer('https://srv.invalid', { fetchImpl });
  }
  const signed = { caption: 'მზე', durationMs: 7000, poster: true, posterHash: toHex(sha256(poster)), metaSig: signVideoMeta(keys, h, 'მზე', poster) };

  it('verified: caption, the poster as a data: URI of the signed bytes, the signer', async () => {
    const info = await serverWith(signed, poster).mediaInfo(h);
    expect(info).toEqual({ caption: 'მზე', durationMs: 7000, posterUri: 'data:image/jpeg;base64,' + base64.encode(poster), signer: addressFromPubKey(keys.pubKey) });
  });
  it('a swapped caption or an unsigned one is dropped; a swapped poster image is not shown', async () => {
    expect(await serverWith({ ...signed, caption: 'swapped' }, poster).mediaInfo(h)).toMatchObject({ caption: null, posterUri: null, signer: null });
    expect(await serverWith({ ...signed, metaSig: null }, poster).mediaInfo(h)).toMatchObject({ caption: null, posterUri: null, durationMs: 7000 });
    const other = poster.slice();
    other[6] = 1;
    expect(await serverWith(signed, other).mediaInfo(h)).toMatchObject({ caption: 'მზე', posterUri: null });
  });
  it('setMediaMeta signs exactly what the server will store (caption folded like the server, poster stripped)', async () => {
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(new TextDecoder().decode(init.body as Uint8Array));
      return new Response(JSON.stringify({ moderation: { flagged: true, score: 90, labels: ['scam'] } }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await createHttpServer('https://srv.invalid', { fetchImpl }).setMediaMeta(keys, h, { caption: ' a  b ', poster });
    expect(r.moderation.flagged).toBe(true);
    expect(body.caption).toBe('a b');
    expect(body.sig).toBe(signVideoMeta(keys, h, 'a b', poster).sig);
  });
});

describe('REAL mode: verified video blobs are few and freed', () => {
  it('keeps at most VIDEO_CACHE_MAX blobs, except the ones still on screen', async () => {
    const files = new Map<string, Uint8Array>();
    for (let i = 0; i < 12; i++) {
      const b = mp4(100 + i);
      files.set(toHex(sha256(b)), b);
    }
    const server = {
      kind: 'http',
      fetchMedia: async (h: string) => ({ bytes: files.get(h)!, mime: 'video/mp4' }),
      mediaUrl: () => null,
    } as unknown as ServerApi;
    const hashes = [...files.keys()];
    const before = liveVideoUrls();
    retainMedia(hashes[0]!);
    for (const h of hashes) await loadMedia(server, h, 'video');
    // the 4 most recent plus the first one, still shown by a card
    expect(liveVideoUrls() - before).toBe(VIDEO_CACHE_MAX + 1);
    releaseMedia(hashes[0]!);
    expect(liveVideoUrls() - before).toBe(VIDEO_CACHE_MAX);
  });
});

describe('WEB player: muted autoplay refused (iPhone Low Power Mode)', () => {
  it('reports "blocked" (the card shows a play icon) and the next real tap starts the clip inside that tap', async () => {
    type L = (e?: unknown) => void;
    const docListeners = new Map<string, L[]>();
    let allowPlay = false;
    let playCalls = 0;
    const listeners = new Map<string, L[]>();
    const video = {
      muted: false,
      defaultMuted: false,
      playsInline: false,
      loop: false,
      preload: '',
      controls: false,
      tabIndex: 0,
      paused: true,
      dataset: {} as Record<string, string>,
      style: {} as Record<string, string>,
      parentElement: null as unknown,
      attrs: new Map<string, string>(),
      setAttribute(k: string, v: string) {
        this.attrs.set(k, v);
      },
      getAttribute(k: string) {
        return this.attrs.get(k) ?? null;
      },
      removeAttribute(k: string) {
        this.attrs.delete(k);
      },
      set src(v: string) {
        this.attrs.set('src', v);
      },
      addEventListener(t: string, fn: L) {
        listeners.set(t, [...(listeners.get(t) ?? []), fn]);
      },
      load() {},
      play() {
        playCalls++;
        if (!allowPlay) return Promise.reject(Object.assign(new Error('refused'), { name: 'NotAllowedError' }));
        this.paused = false;
        for (const fn of listeners.get('playing') ?? []) fn();
        return Promise.resolve();
      },
      pause() {
        this.paused = true;
      },
      remove() {},
    };
    const g = globalThis as unknown as { document?: unknown };
    const prevDoc = g.document;
    g.document = {
      createElement: () => video,
      addEventListener: (t: string, fn: L) => docListeners.set(t, [...(docListeners.get(t) ?? []), fn]),
    };
    try {
      const { attachWebVideo } = await import('@/lib/video/webPlayer');
      const { resumedBlockedRecently } = await import('@/lib/video/gesture');
      const states: string[] = [];
      const host = { appendChild: (v: { parentElement: unknown }) => (v.parentElement = host) };
      attachWebVideo(host as unknown as HTMLElement, { onState: (st) => states.push(st), onTime: () => {}, onLost: () => {} }, { src: '/clip.mp4', muted: true, playing: true });
      await new Promise((r) => setTimeout(r, 0));
      expect(states).toContain('blocked');
      expect(video.style.opacity).toBe('0'); // nothing painted over the poster meanwhile
      // the first frame arriving later does not hide the play icon
      for (const fn of listeners.get('loadeddata') ?? []) fn();
      expect(states.at(-1)).toBe('blocked');
      expect(video.style.opacity).toBe('1');
      video.style.opacity = '0';
      // the user taps: play() is called synchronously inside the DOM handler
      allowPlay = true;
      const before = playCalls;
      for (const fn of docListeners.get('pointerup') ?? []) fn();
      expect(playCalls).toBe(before + 1);
      expect(states.at(-1)).toBe('playing');
      expect(video.style.opacity).toBe('1');
      expect(video.paused).toBe(false);
      // the deck's single-tap pause toggle that follows this tap is ignored
      expect(resumedBlockedRecently()).toBe(true);
      // no longer blocked: further taps do not call play() again
      for (const fn of docListeners.get('click') ?? []) fn();
      expect(playCalls).toBe(before + 1);
    } finally {
      g.document = prevDoc;
    }
  });
});
