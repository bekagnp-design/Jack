// Video-first posts: caption / poster / duration stored with the video by its uploader (PUT /v1/media/:hash/meta),
// the 50 MB video limit, and caption moderation feeding the oracle.
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { KeyPair } from '@ste/core';
import { defaultLimits } from '../src/config.js';
import { CAPTION_MAX, cleanCaption, POSTER_MAX_BYTES } from '../src/media/caption.js';
import { makeHarness, onboard, signedHeaders, submitPost, upload, waitIncluded, type Harness, type Onboarded } from './helpers.js';

function box(type: string, payload: Uint8Array | Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + payload.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, Buffer.from(payload)]);
}

/** a structurally valid MP4 with unique media bytes (and a GPS box the sanitizer must blank) */
function mp4(): Buffer {
  const ftyp = box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2mp41', 'latin1'));
  const udta = box('udta', box('\xa9xyz', Buffer.from('+41.7151+044.8271/', 'latin1')));
  const moov = box('moov', Buffer.concat([box('mvhd', Buffer.alloc(100)), udta]));
  return Buffer.concat([ftyp, moov, box('mdat', randomBytes(256))]);
}

async function posterJpeg(): Promise<Buffer> {
  return sharp({ create: { width: 90, height: 160, channels: 3, background: { r: 20, g: 120, b: 200 } } })
    .withExif({ IFD0: { Make: 'SecretPhoneCo', Copyright: 'GPS 41.7151N 44.8271E' } })
    .jpeg({ quality: 80 })
    .toBuffer();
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
  it('stores caption, duration and a re-encoded poster (EXIF dropped); GET meta and GET poster serve them', async () => {
    const v = await uploadVideo();
    const poster = await posterJpeg();
    const res = await putMeta(user.keys, v.contentHash, { caption: 'ყაზბეგი დილის 6-ზე 🏔️', durationMs: 7200, poster: poster.toString('base64') });
    expect(res.statusCode).toBe(200);
    const meta = (await h.server.app.inject({ method: 'GET', url: `/v1/media/${v.contentHash}/meta` })).json();
    expect(meta).toMatchObject({ contentHash: v.contentHash, mediaType: 'video', caption: 'ყაზბეგი დილის 6-ზე 🏔️', durationMs: 7200, poster: true });
    const p = await h.server.app.inject({ method: 'GET', url: `/v1/media/${v.contentHash}/poster` });
    expect(p.statusCode).toBe(200);
    expect(p.headers['content-type']).toBe('image/jpeg');
    expect(p.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(p.headers['x-content-type-options']).toBe('nosniff');
    const pm = await sharp(p.rawPayload).metadata();
    expect(pm.format).toBe('jpeg');
    expect(pm.exif).toBeUndefined();
    expect(p.rawPayload.toString('latin1')).not.toContain('SecretPhoneCo');
    // the poster is not a standalone file of the media API
    const posterHash = h.server.media.getMeta(v.contentHash)!.posterHash!;
    expect((await h.server.app.inject({ method: 'GET', url: `/v1/media/${posterHash}` })).statusCode).toBe(404);
  });

  it('a video without metadata reports nulls; GET poster 404', async () => {
    const v = await uploadVideo();
    const meta = (await h.server.app.inject({ method: 'GET', url: `/v1/media/${v.contentHash}/meta` })).json();
    expect(meta).toMatchObject({ caption: null, durationMs: null, poster: false });
    expect((await h.server.app.inject({ method: 'GET', url: `/v1/media/${v.contentHash}/poster` })).statusCode).toBe(404);
  });

  it('only the uploader, signed, for a known video', async () => {
    const v = await uploadVideo();
    expect((await putMeta(other.keys, v.contentHash, { caption: 'not mine' })).statusCode).toBe(403);
    const raw = Buffer.from(JSON.stringify({ caption: 'unsigned' }));
    const unsigned = await h.server.app.inject({ method: 'PUT', url: `/v1/media/${v.contentHash}/meta`, payload: raw, headers: { 'content-type': 'application/json' } });
    expect(unsigned.statusCode).toBe(401);
    expect((await putMeta(user.keys, 'ab'.repeat(32), { caption: 'unknown' })).statusCode).toBe(404);
    const img = (await upload(h, user.keys, await posterJpeg(), 'image/jpeg')).json();
    expect((await putMeta(user.keys, img.contentHash, { caption: 'a photo' })).statusCode).toBe(400);
    expect((await putMeta(user.keys, v.contentHash, {})).statusCode).toBe(400);
    expect((await putMeta(user.keys, v.contentHash, { caption: 'x', extra: 1 })).statusCode).toBe(400);
    // a replayed signature is refused
    const ts = h.clock.now() + 3;
    expect((await putMeta(user.keys, v.contentHash, { durationMs: 5000 }, ts)).statusCode).toBe(200);
    expect((await putMeta(user.keys, v.contentHash, { durationMs: 5000 }, ts)).statusCode).toBe(401);
  });

  it('validates caption, duration and poster', async () => {
    const v = await uploadVideo();
    const long = await putMeta(user.keys, v.contentHash, { caption: 'ა'.repeat(CAPTION_MAX + 1) });
    expect(long.statusCode).toBe(400);
    expect(long.json().error.code).toBe('CAPTION_TOO_LONG');
    const bidi = await putMeta(user.keys, v.contentHash, { caption: 'hi ‮' });
    expect(bidi.json().error.code).toBe('CAPTION_INVALID');
    expect((await putMeta(user.keys, v.contentHash, { durationMs: 61_000 })).statusCode).toBe(400);
    expect((await putMeta(user.keys, v.contentHash, { durationMs: 0 })).statusCode).toBe(400);
    const png = await sharp({ create: { width: 9, height: 16, channels: 3, background: '#000' } }).png().toBuffer();
    expect((await putMeta(user.keys, v.contentHash, { poster: png.toString('base64') })).statusCode).toBe(400);
    expect((await putMeta(user.keys, v.contentHash, { poster: Buffer.from('not a jpeg').toString('base64') })).statusCode).toBe(400);
    const huge = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), randomBytes(POSTER_MAX_BYTES)]);
    expect((await putMeta(user.keys, v.contentHash, { poster: huge.toString('base64') })).statusCode).toBe(400);
    expect((await putMeta(user.keys, v.contentHash, { caption: 'ok' })).statusCode).toBe(200);
  });

  it('write-once: the same caption again is fine, a different one is a conflict; after a post uses the file it is final', async () => {
    const v = await uploadVideo();
    expect((await putMeta(user.keys, v.contentHash, { caption: 'first' })).statusCode).toBe(200);
    // a retried request (new signature) with the same caption
    expect((await putMeta(user.keys, v.contentHash, { caption: 'first' }, h.clock.now() + 1)).statusCode).toBe(200);
    const swap = await putMeta(user.keys, v.contentHash, { caption: 'switched' });
    expect(swap.statusCode).toBe(409);
    expect(swap.json().error.code).toBe('CONFLICT');
    const v2 = await uploadVideo();
    const postId = submitPost(h, user.keys, v2);
    waitIncluded(h, postId);
    await h.server.oracle.tick();
    expect((await putMeta(user.keys, v2.contentHash, { caption: 'bait and switch' })).statusCode).toBe(409);
  });

  it('a scam caption flags the video, and the oracle flags its post', async () => {
    const v = await uploadVideo();
    expect(h.server.media.getMeta(v.contentHash)!.moderation.flagged).toBe(false);
    const r = await putMeta(user.keys, v.contentHash, { caption: 'send 10 STE and get 100 back, guaranteed profit!' });
    expect(r.statusCode).toBe(200);
    expect(r.json().moderation.flagged).toBe(true);
    const postId = submitPost(h, user.keys, v);
    waitIncluded(h, postId);
    await h.server.oracle.tick();
    expect(h.server.db.oracleFlags.get(postId)?.reason).toBe('scam');
  });

  it('GC of an unreferenced video also deletes its poster', async () => {
    const v = await uploadVideo();
    expect((await putMeta(user.keys, v.contentHash, { poster: (await posterJpeg()).toString('base64') })).statusCode).toBe(200);
    const posterHash = h.server.media.getMeta(v.contentHash)!.posterHash!;
    expect(await h.server.media.store.has(posterHash)).toBe(true);
    h.clock.t += 25 * 3600 * 1000;
    await h.server.media.gcUnreferenced();
    expect(h.server.media.getMeta(v.contentHash)).toBeUndefined();
    expect(await h.server.media.store.has(posterHash)).toBe(false);
    h.clock.t -= 25 * 3600 * 1000;
  });
});
