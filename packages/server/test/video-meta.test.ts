// Video-first posts: caption / poster / duration stored with the video by its uploader (PUT /v1/media/:hash/meta),
// the 50 MB video limit, and caption moderation feeding the oracle.
import { createHash, randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sign, toHex, verifyVideoMetaSig, videoMetaSigningBytes, type KeyPair } from '@ste/core';
import { defaultLimits } from '../src/config.js';
import { CAPTION_MAX, cleanCaption, jpegMetadataFree, POSTER_MAX_BYTES } from '../src/media/caption.js';
import { mp4DurationMs } from '../src/media/process.js';
import { parseRange } from '../src/http/app.js';
import { HeuristicProvider } from '../src/moderation/provider.js';
import { makeHarness, onboard, signedHeaders, submitPost, upload, waitIncluded, type Harness, type Onboarded } from './helpers.js';

function box(type: string, payload: Uint8Array | Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + payload.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, Buffer.from(payload)]);
}

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

/** movie header (version 0 or 1) stating `ms` at a 600 Hz timescale */
function mvhd(ms: number, version: 0 | 1 = 0): Buffer {
  const b = Buffer.alloc(version === 1 ? 112 : 100);
  b[0] = version;
  if (version === 1) {
    b.writeUInt32BE(600, 20);
    b.writeBigUInt64BE(BigInt(Math.round((ms * 600) / 1000)), 24);
  } else {
    b.writeUInt32BE(600, 12);
    b.writeUInt32BE(Math.round((ms * 600) / 1000), 16);
  }
  return box('mvhd', b);
}

/** a structurally valid MP4 with unique media bytes (and a GPS box the sanitizer must blank) */
function mp4(ms = 7000, header: Buffer = mvhd(ms)): Buffer {
  const ftyp = box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2mp41', 'latin1'));
  const udta = box('udta', box('\xa9xyz', Buffer.from('+41.7151+044.8271/', 'latin1')));
  const moov = box('moov', Buffer.concat([header, udta]));
  return Buffer.concat([ftyp, moov, box('mdat', randomBytes(256))]);
}

/** a poster like the app's (canvas JPEG, no metadata); `exif` adds a camera EXIF block */
async function posterJpeg(exif = false, color = { r: 20, g: 120, b: 200 }): Promise<Buffer> {
  let img = sharp({ create: { width: 90, height: 160, channels: 3, background: color } });
  if (exif) img = img.withExif({ IFD0: { Make: 'SecretPhoneCo', Copyright: 'GPS 41.7151N 44.8271E' } });
  return img.jpeg({ quality: 80 }).toBuffer();
}

/** the uploader's description signature (what the app sends with a caption / poster) */
function metaSig(keys: KeyPair, contentHash: string, caption = '', poster?: Uint8Array): string {
  return toHex(sign(videoMetaSigningBytes({ contentHash, caption: caption ? cleanCaption(caption) : '', posterSha256: poster ? sha(poster) : '' }), keys.privKey));
}

/** a signed description body */
function described(keys: KeyPair, contentHash: string, d: { caption?: string; poster?: Buffer; durationMs?: number }) {
  return {
    ...(d.caption !== undefined ? { caption: d.caption } : {}),
    ...(d.poster !== undefined ? { poster: d.poster.toString('base64') } : {}),
    ...(d.durationMs !== undefined ? { durationMs: d.durationMs } : {}),
    sig: metaSig(keys, contentHash, d.caption, d.poster),
  };
}

let h: Harness;
let user: Onboarded;
let other: Onboarded;
beforeAll(async () => {
  h = await makeHarness();
  user = await onboard(h);
  other = await onboard(h);
});
afterAll(async () => {
  await h.close();
});

async function putMeta(keys: KeyPair, hash: string, body: unknown, ts = h.clock.now()) {
  const raw = Buffer.from(JSON.stringify(body), 'utf8');
  const url = `/v1/media/${hash}/meta`;
  return h.server.app.inject({ method: 'PUT', url, payload: raw, headers: { 'content-type': 'application/json', ...signedHeaders(keys, 'PUT', url, raw, ts) } });
}

async function uploadVideo(keys: KeyPair = user.keys) {
  const res = await upload(h, keys, mp4(), 'video/mp4');
  expect(res.statusCode).toBe(201);
  return res.json() as { contentHash: string; mediaRef: string; size: number; mediaType: 'video' };
}

describe('upload limits', () => {
  it('videos up to 50 MB; /v1/config reports per-type limits', async () => {
    expect(defaultLimits().videoBytes).toBe(50 * 1024 * 1024);
    const cfg = (await h.server.app.inject({ method: 'GET', url: '/v1/config' })).json();
    expect(cfg.uploadLimits).toEqual({ image: 10 * 1024 * 1024, video: 50 * 1024 * 1024, text: 4 * 1024 });
    expect(cfg.maxUploadBytes).toBe(50 * 1024 * 1024);
  });

  it('a video over the limit is refused (413) before it is stored', async () => {
    const small = await makeHarness({ config: { limits: { ...defaultLimits(), videoBytes: 1024 } } });
    try {
      const u = await onboard(small);
      const big = Buffer.concat([mp4(), Buffer.alloc(2048)]);
      expect((await upload(small, u.keys, big, 'video/mp4')).statusCode).toBe(413);
    } finally {
      await small.close();
    }
  });
});

describe('caption rules (unit)', () => {
  it('folds whitespace, keeps Georgian and emoji, counts code points, rejects controls and bidi overrides', () => {
    expect(cleanCaption('  მზის   ჩასვლა\nნარიყალადან 🌇 ')).toBe('მზის ჩასვლა ნარიყალადან 🌇');
    expect(cleanCaption('😀'.repeat(CAPTION_MAX))).toHaveLength(CAPTION_MAX * 2);
    expect(() => cleanCaption('x'.repeat(CAPTION_MAX + 1))).toThrow(/longer than/);
    expect(() => cleanCaption('evil ‮ txet')).toThrow(/bidi/);
    expect(() => cleanCaption('bell \u0007')).toThrow(/control/);
  });
});

describe('PUT /v1/media/:hash/meta', () => {
  it('stores a signed caption + poster (as sent) and the duration read from the file; GET meta and GET poster serve them', async () => {
    const v = await uploadVideo();
    const poster = await posterJpeg();
    const caption = 'ყაზბეგი დილის 6-ზე 🏔️';
    // the client's duration is ignored: the server read 7000 ms from the file's movie header
    const res = await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { caption, poster, durationMs: 7200 }));
    expect(res.statusCode).toBe(200);
    const meta = (await h.server.app.inject({ method: 'GET', url: `/v1/media/${v.contentHash}/meta` })).json();
    expect(meta).toMatchObject({ contentHash: v.contentHash, mediaType: 'video', caption, durationMs: 7000, poster: true, posterHash: sha(poster) });
    // anyone can check the description against the uploader's key
    expect(meta.metaSig.pubKey).toBe(toHex(user.keys.pubKey));
    expect(verifyVideoMetaSig({ contentHash: v.contentHash, caption: meta.caption, posterSha256: meta.posterHash }, meta.metaSig.sig, meta.metaSig.pubKey)).toBe(true);
    expect(verifyVideoMetaSig({ contentHash: v.contentHash, caption: 'swapped', posterSha256: meta.posterHash }, meta.metaSig.sig, meta.metaSig.pubKey)).toBe(false);
    const p = await h.server.app.inject({ method: 'GET', url: `/v1/media/${v.contentHash}/poster` });
    expect(p.statusCode).toBe(200);
    expect(p.headers['content-type']).toBe('image/jpeg');
    expect(p.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(p.headers['x-content-type-options']).toBe('nosniff');
    expect(sha(p.rawPayload)).toBe(sha(poster));
    // the poster is not a standalone file of the media API
    const posterHash = h.server.media.getMeta(v.contentHash)!.posterHash!;
    expect((await h.server.app.inject({ method: 'GET', url: `/v1/media/${posterHash}` })).statusCode).toBe(404);
  });

  it('a video without a description reports nulls (the duration comes from the file); GET poster 404', async () => {
    const v = await uploadVideo();
    const meta = (await h.server.app.inject({ method: 'GET', url: `/v1/media/${v.contentHash}/meta` })).json();
    expect(meta).toMatchObject({ caption: null, durationMs: 7000, poster: false, posterHash: null, metaSig: null });
    expect((await h.server.app.inject({ method: 'GET', url: `/v1/media/${v.contentHash}/poster` })).statusCode).toBe(404);
  });

  it('only the uploader, signed, for a known video', async () => {
    const v = await uploadVideo();
    expect((await putMeta(other.keys, v.contentHash, described(other.keys, v.contentHash, { caption: 'not mine' }))).statusCode).toBe(403);
    const raw = Buffer.from(JSON.stringify({ caption: 'unsigned' }));
    const unsigned = await h.server.app.inject({ method: 'PUT', url: `/v1/media/${v.contentHash}/meta`, payload: raw, headers: { 'content-type': 'application/json' } });
    expect(unsigned.statusCode).toBe(401);
    expect((await putMeta(user.keys, 'ab'.repeat(32), { caption: 'unknown' })).statusCode).toBe(404);
    const img = (await upload(h, user.keys, await posterJpeg(), 'image/jpeg')).json();
    expect((await putMeta(user.keys, img.contentHash, { caption: 'a photo' })).statusCode).toBe(400);
    // nothing to set: a no-op, not an error (a publish without caption, poster or duration still works)
    expect((await putMeta(user.keys, v.contentHash, {})).statusCode).toBe(200);
    expect((await putMeta(user.keys, v.contentHash, { caption: 'x', extra: 1 })).statusCode).toBe(400);
    // a caption must be signed by the uploader, over exactly what is stored
    const unsignedCaption = await putMeta(user.keys, v.contentHash, { caption: 'no sig' });
    expect(unsignedCaption.statusCode).toBe(400);
    expect(unsignedCaption.json().error.details.field).toBe('sig');
    expect((await putMeta(user.keys, v.contentHash, { caption: 'said this', sig: metaSig(user.keys, v.contentHash, 'said that') })).statusCode).toBe(400);
    expect((await putMeta(user.keys, v.contentHash, { caption: 'by other', sig: metaSig(other.keys, v.contentHash, 'by other') })).statusCode).toBe(400);
    expect(h.server.media.getMeta(v.contentHash)!.caption).toBeUndefined();
    // a replayed signature is refused
    const ts = h.clock.now() + 3;
    expect((await putMeta(user.keys, v.contentHash, { durationMs: 5000 }, ts)).statusCode).toBe(200);
    expect((await putMeta(user.keys, v.contentHash, { durationMs: 5000 }, ts)).statusCode).toBe(401);
  });

  it('validates caption, duration and poster', async () => {
    const v = await uploadVideo();
    const long = await putMeta(user.keys, v.contentHash, { caption: 'ა'.repeat(CAPTION_MAX + 1), sig: '00'.repeat(64) });
    expect(long.statusCode).toBe(400);
    expect(long.json().error.code).toBe('CAPTION_TOO_LONG');
    const bidi = await putMeta(user.keys, v.contentHash, { caption: 'hi ‮', sig: '00'.repeat(64) });
    expect(bidi.json().error.code).toBe('CAPTION_INVALID');
    expect((await putMeta(user.keys, v.contentHash, { durationMs: 61_000 })).statusCode).toBe(400);
    expect((await putMeta(user.keys, v.contentHash, { durationMs: 0 })).statusCode).toBe(400);
    const png = await sharp({ create: { width: 9, height: 16, channels: 3, background: '#000' } }).png().toBuffer();
    expect((await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { poster: png }))).statusCode).toBe(400);
    expect((await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { poster: Buffer.from('not a jpeg') }))).statusCode).toBe(400);
    const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), randomBytes(POSTER_MAX_BYTES)]);
    expect((await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { poster: huge }))).statusCode).toBe(400);
    // a poster carrying camera EXIF / GPS is refused (the app strips metadata before it signs)
    const exif = await posterJpeg(true);
    expect(jpegMetadataFree(exif)).toBe(false);
    const withExif = await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { poster: exif }));
    expect(withExif.statusCode).toBe(400);
    expect(withExif.json().error.message).toMatch(/metadata/);
    const tall = await sharp({ create: { width: 90, height: 1400, channels: 3, background: '#123' } }).jpeg().toBuffer();
    expect((await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { poster: tall }))).statusCode).toBe(400);
    expect((await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { caption: 'ok' }))).statusCode).toBe(200);
  });

  it('the uploader may describe the file again until a post uses it; then it is final', async () => {
    const v = await uploadVideo();
    const own = await posterJpeg(false, { r: 7, g: 77, b: 177 });
    expect((await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { caption: 'first', poster: own }))).statusCode).toBe(200);
    const firstPoster = h.server.media.getMeta(v.contentHash)!.posterHash!;
    // a retried request (new request signature) with the same description
    expect((await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { caption: 'first', poster: own }), h.clock.now() + 1)).statusCode).toBe(200);
    // a retried publish with an edited caption and no poster: the new description replaces the old one entirely
    const edited = await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { caption: 'edited' }));
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({ caption: 'edited', poster: false, posterHash: null });
    expect(await h.server.media.store.has(firstPoster)).toBe(false);
    const postId0 = submitPost(h, user.keys, v);
    waitIncluded(h, postId0);
    const swap = await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { caption: 'switched' }));
    expect(swap.statusCode).toBe(409);
    expect(swap.json().error.code).toBe('CONFLICT');
    expect(h.server.media.getMeta(v.contentHash)!.caption).toBe('edited');
    // posted WITHOUT a description, voters see it, then the uploader tries to add one: refused at once, even though the
    // oracle's periodic scan has not run (the server asks the chain itself)
    const v2 = await uploadVideo();
    const postId = submitPost(h, user.keys, v2);
    waitIncluded(h, postId);
    expect(h.server.media.getMeta(v2.contentHash)!.posts).toEqual([]);
    expect((await putMeta(user.keys, v2.contentHash, described(user.keys, v2.contentHash, { caption: 'bait and switch' }))).statusCode).toBe(409);
    expect(h.server.media.getMeta(v2.contentHash)!.posts).toEqual([postId]);
    expect(h.server.media.getMeta(v2.contentHash)!.caption).toBeUndefined();
  });

  it('the poster is moderated like an image upload: a flagged poster flags the video and its post', async () => {
    const bad = await posterJpeg(false, { r: 250, g: 0, b: 0 });
    const hh = await makeHarness({ deps: { moderation: new HeuristicProvider(70, new Set([sha(bad)])) } });
    try {
      const u = await onboard(hh);
      const res = await upload(hh, u.keys, mp4(), 'video/mp4');
      const v = res.json() as { contentHash: string; mediaRef: string; size: number; mediaType: 'video' };
      expect(hh.server.media.getMeta(v.contentHash)!.moderation.flagged).toBe(false);
      const raw = Buffer.from(JSON.stringify(described(u.keys, v.contentHash, { caption: 'harmless', poster: bad })), 'utf8');
      const url = `/v1/media/${v.contentHash}/meta`;
      const r = await hh.server.app.inject({ method: 'PUT', url, payload: raw, headers: { 'content-type': 'application/json', ...signedHeaders(u.keys, 'PUT', url, raw, hh.clock.now()) } });
      expect(r.statusCode).toBe(200);
      expect(r.json().moderation.flagged).toBe(true);
      const postId = submitPost(hh, u.keys, v);
      waitIncluded(hh, postId);
      await hh.server.oracle.tick();
      expect(hh.server.db.oracleFlags.get(postId)?.reason).toBe('illegal');
    } finally {
      await hh.close();
    }
  });

  it('a scam caption flags the video, and the oracle flags its post', async () => {
    const v = await uploadVideo();
    expect(h.server.media.getMeta(v.contentHash)!.moderation.flagged).toBe(false);
    const r = await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { caption: 'send 10 STE and get 100 back, guaranteed profit!' }));
    expect(r.statusCode).toBe(200);
    expect(r.json().moderation.flagged).toBe(true);
    const postId = submitPost(h, user.keys, v);
    waitIncluded(h, postId);
    await h.server.oracle.tick();
    expect(h.server.db.oracleFlags.get(postId)?.reason).toBe('scam');
  });

  it('GC of an unreferenced video also deletes its poster', async () => {
    const v = await uploadVideo();
    expect((await putMeta(user.keys, v.contentHash, described(user.keys, v.contentHash, { poster: await posterJpeg() }))).statusCode).toBe(200);
    const posterHash = h.server.media.getMeta(v.contentHash)!.posterHash!;
    expect(await h.server.media.store.has(posterHash)).toBe(true);
    h.clock.t += 25 * 3600 * 1000;
    await h.server.media.gcUnreferenced();
    expect(h.server.media.getMeta(v.contentHash)).toBeUndefined();
    expect(await h.server.media.store.has(posterHash)).toBe(false);
    h.clock.t -= 25 * 3600 * 1000;
  });
});

describe('video duration is read from the file', () => {
  it('mvhd version 0 and 1; unknown or missing durations are null', () => {
    expect(mp4DurationMs(mp4(7000))).toBe(7000);
    expect(mp4DurationMs(mp4(59_000, mvhd(59_000, 1)))).toBe(59_000);
    expect(mp4DurationMs(mp4(0, box('mvhd', Buffer.alloc(100))))).toBeNull();
    const noMvhd = Buffer.concat([box('ftyp', Buffer.from('isom')), box('moov', box('trak', Buffer.alloc(8))), box('mdat', Buffer.alloc(4))]);
    expect(mp4DurationMs(noMvhd)).toBeNull();
  });

  it('a video over 60 s is refused whatever the client says, and so is one that states no duration', async () => {
    const long = await upload(h, user.keys, mp4(20 * 60_000), 'video/mp4');
    expect(long.statusCode).toBe(400);
    expect(long.json().error.code).toBe('VIDEO_TOO_LONG');
    expect((await upload(h, user.keys, mp4(60_400), 'video/mp4')).statusCode).toBe(201);
    expect((await upload(h, user.keys, mp4(0, box('mvhd', Buffer.alloc(100))), 'video/mp4')).statusCode).toBe(400);
  });
});

describe('GET /v1/media/:hash honours byte ranges (iOS Safari plays video only from such servers)', () => {
  it('parses single ranges', () => {
    expect(parseRange(undefined, 100)).toBeNull();
    expect(parseRange('bytes=0-1', 100)).toEqual({ start: 0, end: 1 });
    expect(parseRange('bytes=90-', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-1,5-6', 100)).toBeNull();
    expect(parseRange('items=0-1', 100)).toBeNull();
  });

  it('answers 206 with Content-Range, 416 past the end, 200 with accept-ranges otherwise', async () => {
    const v = await uploadVideo();
    const url = `/v1/media/${v.contentHash}`;
    const full = await h.server.app.inject({ method: 'GET', url });
    expect(full.statusCode).toBe(200);
    expect(full.headers['accept-ranges']).toBe('bytes');
    const part = await h.server.app.inject({ method: 'GET', url, headers: { range: 'bytes=0-1' } });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 0-1/${v.size}`);
    expect(part.rawPayload.length).toBe(2);
    expect(part.rawPayload.equals(full.rawPayload.subarray(0, 2))).toBe(true);
    const past = await h.server.app.inject({ method: 'GET', url, headers: { range: `bytes=${v.size}-` } });
    expect(past.statusCode).toBe(416);
    expect(past.headers['content-range']).toBe(`bytes */${v.size}`);
  });
});
