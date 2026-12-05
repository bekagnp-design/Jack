// Video-first logic: caption and pick policy, the autoplay controller, DEMO clip descriptors, caption / poster
// metadata on the mock server, bookmark clip hints, and the demo feed made of clips.
import { base64 } from '@scure/base';
import { keygen, sha256, toHex, utf8Encode } from '@ste/core';
import { describe, expect, it } from 'vitest';
import { addBookmark, parseBookmarks, serializeBookmarks } from '@/lib/bookmarks';
import type { PostJson } from '@/lib/chain/types';
import { DEMO_CLIP_MIME, decodeClipDoc, encodeClipDoc, isClipId } from '@/lib/content/clip';
import { captionText, hintedInfo, infoForAuthor, interpretMedia, loadMedia, loadMediaInfo, rememberClip } from '@/lib/content/media';
import { clipSlotPosition, CLIPS_PER_DAY, createDemoNetwork, SCAM_POS } from '@/lib/demo/network';
import { DEMO_CLIPS } from '@/lib/demo/videoClips';
import { MAX_BYTES } from '@/lib/server/media';
import { ServerError } from '@/lib/server/types';
import { DEFAULT_SETTINGS, parseSettings } from '@/lib/settings';
import { cardPlayback, deckPlan, jumpedBack, progressFraction } from '@/lib/video/autoplay';
import {
  CAPTION_MAX,
  captionLength,
  checkCaption,
  checkPickedVideo,
  clipCaptionInput,
  fmtClipDuration,
  isValidDurationMs,
  normalizeCaption,
  POSTER_MAX_BYTES,
  VIDEO_MAX_MS,
  videoUploadMime,
} from '@/lib/video/policy';
import { applyMutedNow, effectiveMuted, isSoundBlocked, registerMutedApplier, setSoundBlocked, subscribeSoundBlocked } from '@/lib/video/sound';

const flush = () => new Promise((r) => setTimeout(r, 0));

function mp4Box(type: string, payload: Uint8Array): Uint8Array {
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
/** a structurally valid MP4 (ftyp, moov/mvhd stating `ms`, a udta GPS box, mdat with `extra`-seeded bytes) */
function fakeMp4(extra = 0, ms = 7000): Uint8Array {
  const mvhd = new Uint8Array(100);
  new DataView(mvhd.buffer).setUint32(12, 1000);
  new DataView(mvhd.buffer).setUint32(16, ms);
  const mdat = new Uint8Array(40 + extra);
  for (let i = 0; i < mdat.length; i++) mdat[i] = (i * 7 + extra) & 255;
  return cat(mp4Box('ftyp', utf8Encode('isom\0\0\x02\0isom')), mp4Box('moov', cat(mp4Box('mvhd', mvhd), mp4Box('udta', utf8Encode('+41.7151+044.8271/')))), mp4Box('mdat', mdat));
}
/** a tiny JPEG as a canvas makes it: SOI, APP0 (JFIF), a scan, EOI */
const JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, 0x12, 0x34, 0xff, 0xd9,
]);
/** the same with a camera EXIF block (APP1) */
const JPEG_EXIF = cat(JPEG.subarray(0, 20), new Uint8Array([0xff, 0xe1, 0, 8]), utf8Encode('GPS!!!'), JPEG.subarray(20));

describe('caption policy', () => {
  it('counts code points, so emoji and Georgian count as one character each', () => {
    expect(captionLength('ა😀b')).toBe(3);
    expect(CAPTION_MAX).toBe(150);
  });

  it('the input keeps at most 150 characters, never splits an emoji, folds line breaks and drops controls / bidi overrides', () => {
    expect(captionLength(clipCaptionInput('ა'.repeat(200)))).toBe(CAPTION_MAX);
    const emoji = clipCaptionInput('😀'.repeat(160));
    expect(captionLength(emoji)).toBe(CAPTION_MAX);
    expect(emoji.endsWith('😀')).toBe(true);
    expect(clipCaptionInput('  hello\n\nworld\t!')).toBe('hello world !');
    expect(clipCaptionInput('a‮b\u0007c')).toBe('abc');
    // trailing space survives while typing, trimmed when stored
    expect(clipCaptionInput('hi ')).toBe('hi ');
    expect(normalizeCaption('  hi  ')).toBe('hi');
    expect(normalizeCaption('   ')).toBe('');
  });

  it('server-side check: no silent rewriting of bad input', () => {
    expect(checkCaption('  მზე  ზღვაზე ')).toEqual({ ok: true, caption: 'მზე ზღვაზე' });
    expect(checkCaption('x'.repeat(151))).toEqual({ ok: false, code: 'CAPTION_TOO_LONG' });
    expect(checkCaption('x'.repeat(150))).toMatchObject({ ok: true });
    expect(checkCaption('bad ‮')).toEqual({ ok: false, code: 'CAPTION_INVALID' });
    expect(checkCaption('bell\u0007')).toEqual({ ok: false, code: 'CAPTION_INVALID' });
    expect(checkCaption(42)).toEqual({ ok: false, code: 'CAPTION_INVALID' });
  });
});

describe('media type policy (video only, <= 60 s, <= the server limit)', () => {
  const max = MAX_BYTES.video;
  it('the app and the server allow 50 MB videos', () => {
    expect(max).toBe(50 * 1024 * 1024);
    expect(POSTER_MAX_BYTES).toBe(40 * 1024);
  });
  it('accepts videos only', () => {
    expect(checkPickedVideo({ type: 'video', mime: 'video/mp4', sizeBytes: 1000, durationMs: 9000 }, max)).toEqual({ ok: true });
    expect(checkPickedVideo({ type: null, mime: 'video/quicktime' }, max)).toEqual({ ok: true });
    expect(checkPickedVideo({ type: 'image', mime: 'image/jpeg' }, max)).toEqual({ ok: false, code: 'NOT_VIDEO' });
    expect(checkPickedVideo({ type: null, mime: 'image/png' }, max)).toEqual({ ok: false, code: 'NOT_VIDEO' });
    expect(checkPickedVideo({}, max)).toEqual({ ok: false, code: 'NOT_VIDEO' });
  });
  it('enforces 60 s (with picker rounding slack) and the byte limit', () => {
    expect(checkPickedVideo({ type: 'video', durationMs: VIDEO_MAX_MS + 400 }, max)).toEqual({ ok: true });
    expect(checkPickedVideo({ type: 'video', durationMs: VIDEO_MAX_MS + 5000 }, max)).toEqual({ ok: false, code: 'TOO_LONG' });
    expect(checkPickedVideo({ type: 'video', sizeBytes: max + 1 }, max)).toEqual({ ok: false, code: 'TOO_BIG' });
    expect(checkPickedVideo({ type: 'video', sizeBytes: 2000 }, 1000)).toEqual({ ok: false, code: 'TOO_BIG' });
    expect(isValidDurationMs(7000)).toBe(true);
    expect(isValidDurationMs(0)).toBe(false);
    expect(isValidDurationMs(61_000)).toBe(false);
    expect(isValidDurationMs(1.5)).toBe(false);
  });
  it('uploads MP4 and iPhone MOV (both ISO-BMFF "ftyp") as video/mp4, nothing else', () => {
    expect(videoUploadMime(fakeMp4())).toBe('video/mp4');
    expect(videoUploadMime(JPEG)).toBeNull();
    expect(videoUploadMime(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeNull(); // webm
    expect(videoUploadMime(new Uint8Array(4))).toBeNull();
  });
  it('formats clip durations', () => {
    expect(fmtClipDuration(7000)).toBe('0:07');
    expect(fmtClipDuration(60_000)).toBe('1:00');
    expect(fmtClipDuration(300)).toBe('0:01');
    expect(fmtClipDuration(0)).toBe('0:00');
    expect(fmtClipDuration(NaN)).toBe('0:00');
  });
});

describe('autoplay controller', () => {
  const base = { isTop: true, screenFocused: true, pageVisible: true, userPaused: false, failed: false };
  it('only the top card of a focused, visible screen plays', () => {
    expect(cardPlayback(base)).toBe('play');
    expect(cardPlayback({ ...base, isTop: false })).toBe('poster');
    expect(cardPlayback({ ...base, screenFocused: false })).toBe('paused');
    expect(cardPlayback({ ...base, pageVisible: false })).toBe('paused');
    expect(cardPlayback({ ...base, userPaused: true })).toBe('paused');
    expect(cardPlayback({ ...base, failed: true })).toBe('poster');
    // a card behind never mounts a video, even if everything else says play
    expect(cardPlayback({ ...base, isTop: false, userPaused: true })).toBe('poster');
  });
  it('the deck plays the first post, shows the second as a poster and preloads it', () => {
    expect(deckPlan([{ id: 'a' }, { id: 'b' }, { id: 'c' }])).toEqual({ play: 'a', poster: 'b', preload: 'b' });
    expect(deckPlan([{ id: 'a' }])).toEqual({ play: 'a', poster: null, preload: null });
    expect(deckPlan([])).toEqual({ play: null, poster: null, preload: null });
  });
  it('progress is a clamped fraction; a loop jumps back', () => {
    expect(progressFraction(3, 6)).toBe(0.5);
    expect(progressFraction(7, 6)).toBe(1);
    expect(progressFraction(1, NaN)).toBe(0);
    expect(progressFraction(1, 0)).toBe(0);
    expect(jumpedBack(0.95, 0.02)).toBe(true);
    expect(jumpedBack(0.5, 0.51)).toBe(false);
  });
});

describe('sound', () => {
  it('muted by default and remembered in the settings', () => {
    expect(DEFAULT_SETTINGS.muted).toBe(true);
    expect(parseSettings(JSON.stringify({ muted: false })).muted).toBe(false);
    expect(parseSettings(JSON.stringify({ muted: 'no' })).muted).toBe(true);
    expect(parseSettings(null).muted).toBe(true);
  });
  it('a refused autoplay with sound shows as muted until the user unmutes inside a gesture', () => {
    const seen: boolean[] = [];
    const unsub = subscribeSoundBlocked(() => seen.push(isSoundBlocked()));
    const applied: boolean[] = [];
    registerMutedApplier((m) => applied.push(m));
    setSoundBlocked(true);
    expect(effectiveMuted(false, isSoundBlocked())).toBe(true);
    applyMutedNow(false);
    expect(isSoundBlocked()).toBe(false);
    expect(applied).toEqual([false]);
    expect(seen).toEqual([true, false]);
    expect(effectiveMuted(true, false)).toBe(true);
    expect(effectiveMuted(false, false)).toBe(false);
    registerMutedApplier(null);
    unsub();
  });
});

describe('DEMO clip descriptors', () => {
  it('round-trips and rejects anything else', () => {
    const b = encodeClipDoc('sunset-tbilisi', 'ste-demo/0/1');
    expect(decodeClipDoc(b)).toEqual({ v: 1, kind: 'ste-demo-clip', clip: 'sunset-tbilisi', salt: 'ste-demo/0/1' });
    expect(decodeClipDoc(utf8Encode('{"v":1,"kind":"ste-card"}'))).toBeNull();
    expect(decodeClipDoc(utf8Encode('{"v":1,"kind":"ste-demo-clip","clip":"../x","salt":""}'))).toBeNull();
    expect(decodeClipDoc(utf8Encode('not json'))).toBeNull();
    expect(() => encodeClipDoc('Bad Id', 's')).toThrow();
    expect(isClipId('tbilisi-sunset')).toBe(true);
    expect(isClipId('a'.repeat(49))).toBe(false);
  });
  it('the same clip on another day is a different file (unique on-chain hash)', () => {
    const a = toHex(sha256(encodeClipDoc('c', 'ste-demo/0/1')));
    const b = toHex(sha256(encodeClipDoc('c', 'ste-demo/1/9')));
    expect(a).not.toBe(b);
  });
  it('plays the bundled clip only when the descriptor came from the in-app mock server, never marked verified', () => {
    const clip = DEMO_CLIPS[0]!;
    const bytes = encodeClipDoc(clip.id, 's');
    const h = toHex(sha256(bytes));
    expect(interpretMedia(bytes, DEMO_CLIP_MIME, 'video', h, { demoClips: true })).toEqual({ kind: 'video', source: clip.video, verified: false, clip: clip.id });
    expect(interpretMedia(bytes, DEMO_CLIP_MIME, 'video', h).kind).toBe('missing');
    expect(interpretMedia(encodeClipDoc('no-such-clip', 's'), DEMO_CLIP_MIME, 'video', toHex(sha256(encodeClipDoc('no-such-clip', 's'))), { demoClips: true }).kind).toBe('missing');
    expect(interpretMedia(bytes, DEMO_CLIP_MIME, 'video', 'ab'.repeat(32), { demoClips: true }).kind).toBe('tampered');
  });
  it('captions in the UI language; a user caption as typed', () => {
    expect(captionText({ ka: 'მზე', en: 'Sun' }, 'ka')).toBe('მზე');
    expect(captionText({ ka: 'მზე', en: 'Sun' }, 'en')).toBe('Sun');
    expect(captionText({ ka: 'მზე', en: '' }, 'en')).toBe('მზე');
    expect(captionText('my clip', 'en')).toBe('my clip');
    expect(captionText(null, 'ka')).toBe('');
  });
});

describe('mock server: caption / poster / duration stored with a video', () => {
  async function setup() {
    const t0 = 1_900_000_000_000;
    const net = createDemoNetwork({ nowMs: t0, prefillBlocks: 4, bots: false });
    while (!net.isReady(t0)) {
      net.pump(t0, 50);
      await flush();
    }
    const bot = net.bots[0]!;
    const up = await net.server.uploadMedia(bot.keys, fakeMp4(Math.floor(Math.random() * 1000)), 'video/mp4');
    return { net, bot, up };
  }

  it('the uploader describes it (signed); mediaInfo returns it with a data: poster; the duration comes from the file', async () => {
    const { net, bot, up } = await setup();
    expect(await net.server.mediaInfo(up.contentHash)).toEqual({ caption: null, posterUri: null, durationMs: 7000, signer: null });
    const r = await net.server.setMediaMeta(bot.keys, up.contentHash, { caption: '  ჩემი  კლიპი ', poster: JPEG_EXIF, durationMs: 8000 });
    expect(r.moderation.flagged).toBe(false);
    const info = await net.server.mediaInfo(up.contentHash);
    expect(info).toMatchObject({ caption: 'ჩემი კლიპი', durationMs: 7000, signer: bot.address });
    // the poster is stored without its metadata
    expect(info!.posterUri).toBe('data:image/jpeg;base64,' + base64.encode(JPEG));
    // until a post uses the file, a retried publish may describe it again (the whole description is replaced)
    await net.server.setMediaMeta(bot.keys, up.contentHash, { caption: 'other' });
    expect(await net.server.mediaInfo(up.contentHash)).toMatchObject({ caption: 'other', posterUri: null, signer: bot.address });
    // nothing to set: a no-op, not an error
    await expect(net.server.setMediaMeta(bot.keys, up.contentHash, {})).resolves.toMatchObject({ moderation: { flagged: false } });
  });

  it('a description the uploader did not sign is never shown (a swapped caption on the server is dropped)', async () => {
    const { net, bot, up } = await setup();
    await net.server.setMediaMeta(bot.keys, up.contentHash, { caption: 'what I wrote', poster: JPEG });
    const stored = net.server.media.get(up.contentHash)!;
    stored.caption = 'what the server says I wrote';
    expect(await net.server.mediaInfo(up.contentHash)).toMatchObject({ caption: null, posterUri: null, signer: null });
    stored.caption = 'what I wrote';
    const info = await loadMediaInfo(net.server, up.contentHash);
    expect(info.by).toBe(bot.address);
    // shown under the uploader's own post only
    expect(infoForAuthor(info, bot.address).caption).toBe('what I wrote');
    expect(infoForAuthor(info, net.bots[1]!.address)).toMatchObject({ caption: null, poster: null, durationMs: 7000 });
    // a DEMO clip's own caption and poster ship with the app
    const clipInfo = { caption: { ka: 'ა', en: 'a' }, poster: 1, durationMs: 1, clip: 'x', by: 'bundle' as const };
    expect(infoForAuthor(clipInfo, 'anyone')).toBe(clipInfo);
  });

  it('refuses other accounts, non-videos, bad captions / posters / durations, videos over 60 s, and changes after posting', async () => {
    const { net, bot, up } = await setup();
    await expect(net.server.setMediaMeta(keygen(), up.contentHash, { caption: 'x' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(net.server.setMediaMeta(net.bots[1]!.keys, up.contentHash, { caption: 'x' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(net.server.setMediaMeta(bot.keys, 'ab'.repeat(32), { caption: 'x' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(net.server.setMediaMeta(bot.keys, up.contentHash, { caption: 'x'.repeat(151) })).rejects.toMatchObject({ code: 'CAPTION_TOO_LONG' });
    await expect(net.server.setMediaMeta(bot.keys, up.contentHash, { poster: utf8Encode('not a jpeg') })).rejects.toBeInstanceOf(ServerError);
    await expect(net.server.setMediaMeta(bot.keys, up.contentHash, { poster: new Uint8Array(POSTER_MAX_BYTES + 1).fill(0xff) })).rejects.toBeInstanceOf(ServerError);
    await expect(net.server.setMediaMeta(bot.keys, up.contentHash, { durationMs: 90_000 })).rejects.toBeInstanceOf(ServerError);
    const text = await net.server.uploadMedia(bot.keys, utf8Encode('hello'), 'text/plain');
    await expect(net.server.setMediaMeta(bot.keys, text.contentHash, { caption: 'x' })).rejects.toMatchObject({ status: 400 });
    // the 60 s limit is checked on the file itself, whatever a client reports
    await expect(net.server.uploadMedia(bot.keys, fakeMp4(3, 20 * 60_000), 'video/mp4')).rejects.toMatchObject({ code: 'VIDEO_TOO_LONG' });
    // once a post uses the file, its caption is final
    net.sim.submitTx(net.sim.dev.buildAndSign({ type: 'post', contentHash: up.contentHash, mediaRef: up.mediaRef, mediaType: 'video', category: 'general', size: up.size }, bot.keys));
    net.sim.advanceBlocks(2);
    await expect(net.server.setMediaMeta(bot.keys, up.contentHash, { caption: 'bait and switch' })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('a scam caption flags the video (the demo oracle then flags its post)', async () => {
    const { net, bot, up } = await setup();
    await net.server.setMediaMeta(bot.keys, up.contentHash, { caption: '🎁 FREE STE! Send 10 STE and get 100 STE back!' });
    expect(net.server.media.get(up.contentHash)!.moderation.flagged).toBe(true);
  });

  it('a user video plays from an object URL / data URI made of the verified bytes, with its caption', async () => {
    const { net, bot, up } = await setup();
    await net.server.setMediaMeta(bot.keys, up.contentHash, { caption: 'mine' });
    // the mock stores the scrubbed file (GPS box blanked), like the real server
    const stored = net.server.media.get(up.contentHash)!.bytes;
    expect(toHex(sha256(stored))).toBe(up.contentHash);
    expect(new TextDecoder().decode(stored)).not.toContain('44.8271');
    const m = await loadMedia(net.server, up.contentHash, 'video');
    expect(m.kind).toBe('video');
    if (m.kind === 'video') {
      expect(m.verified).toBe(true);
      expect(typeof m.source === 'object' && /^(blob:|data:video\/mp4;base64,)/.test(m.source.uri)).toBe(true);
    }
    expect((await loadMediaInfo(net.server, up.contentHash)).caption).toBe('mine');
  });
});

describe('bookmarks keep the DEMO clip id (never video bytes)', () => {
  const post = {
    id: 'ab'.repeat(32),
    author: 'ste1x',
    contentHash: 'cd'.repeat(32),
    mediaType: 'video',
    category: 'art',
    status: 'visible',
    timeMs: 1,
    likes: 0,
    dislikes: 0,
  } as unknown as PostJson;
  it('stores and parses the clip id; bad ids are dropped', () => {
    const list = addBookmark([], post, 5, DEMO_CLIPS[1]!.id);
    const raw = serializeBookmarks(list);
    expect(raw).not.toMatch(/blob:|data:/);
    expect(parseBookmarks(raw)[0]!.clip).toBe(DEMO_CLIPS[1]!.id);
    const evil = raw.replace(DEMO_CLIPS[1]!.id, '../../etc');
    expect(parseBookmarks(evil)[0]!.clip).toBeUndefined();
    expect(addBookmark([], post, 5, 'Not An Id')[0]!.clip).toBeUndefined();
  });
  it('a remembered clip gives a poster and caption after the demo chain restarted', () => {
    expect(hintedInfo('ef'.repeat(32))).toBeNull();
    rememberClip('ef'.repeat(32), DEMO_CLIPS[2]!.id);
    expect(hintedInfo('ef'.repeat(32))).toMatchObject({ clip: DEMO_CLIPS[2]!.id, poster: DEMO_CLIPS[2]!.poster, durationMs: DEMO_CLIPS[2]!.durationMs });
    rememberClip('01'.repeat(32), 'no-such-clip');
    expect(hintedInfo('01'.repeat(32))).toBeNull();
  });
});

describe('DEMO feed = demo clips', () => {
  it("the whole day's clips arrive in its first blocks (a short-video feed must not run dry after a few swipes)", () => {
    const slots = Array.from({ length: CLIPS_PER_DAY }, (_, k) => clipSlotPosition(k));
    expect(Math.min(...slots)).toBe(1);
    expect(Math.max(...slots)).toBeLessThanOrEqual(4);
    expect(slots).not.toContain(SCAM_POS);
    expect(SCAM_POS).toBeLessThan(10);
  });

  it('a fresh demo chain already has a full day of clips in the feed', async () => {
    const t0 = 1_900_000_000_000;
    const net = createDemoNetwork({ nowMs: t0 });
    while (!net.isReady(t0)) {
      net.pump(t0, 50);
      await flush();
    }
    // a few more blocks (each batch's uploads resolve, then land in the next block)
    for (let i = 1; i <= 4; i++) {
      net.pump(t0 + 2000 * i, 2000);
      await flush();
    }
    const st = net.sim.getState();
    const today = [...st.posts.values()].filter((p) => p.epoch === st.epoch && p.status === 'visible');
    expect(today.length).toBeGreaterThanOrEqual(CLIPS_PER_DAY);
  }, 120_000);

  it('bots post the clips as video posts with their captions; info resolves poster, duration and caption', async () => {
    const t0 = 1_900_000_000_000;
    const net = createDemoNetwork({ nowMs: t0, prefillBlocks: 40 });
    while (!net.isReady(t0)) {
      net.pump(t0, 50);
      await flush();
    }
    const posts = [...net.sim.getState().posts.values()];
    expect(posts.length).toBeGreaterThanOrEqual(8);
    expect(posts.every((p) => p.mediaType === 'video')).toBe(true);
    const ids = new Set<string>();
    // the clip posts (the scam post carries its own caption and is checked below)
    for (const p of posts.filter((x) => net.server.media.get(x.contentHash)?.caption === undefined).slice(0, 6)) {
      const info = await loadMediaInfo(net.server, p.contentHash);
      const clip = DEMO_CLIPS.find((c) => c.id === info.clip)!;
      expect(clip).toBeDefined();
      ids.add(clip.id);
      expect(info.poster).toBe(clip.poster);
      expect(info.durationMs).toBe(clip.durationMs);
      // the author is the clip's demo person
      expect(net.botName(p.author)!.index).toBe(clip.person % net.bots.length);
      const m = await loadMedia(net.server, p.contentHash, 'video');
      expect(m).toEqual({ kind: 'video', source: clip.video, verified: false, clip: clip.id });
    }
    expect(ids.size).toBeGreaterThan(1);
    // the daily scam post carries a scam caption over a clip and is flagged
    const scam = [...net.server.media.values()].find((m) => typeof m.caption === 'object');
    expect(scam?.moderation.flagged).toBe(true);
  }, 120_000);
});
