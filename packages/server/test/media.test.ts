import { createHash, randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keygen } from '@ste/core';
import { sanitizeMp4, sniffMime, validateText } from '../src/media/process.js';
import { signedHeaders, makeHarness, onboard, submitPost, upload, waitIncluded, type Harness, type Onboarded } from './helpers.js';

const sha = (b: Uint8Array | Buffer) => createHash('sha256').update(b).digest('hex');

async function jpegWithExif(w = 64, h = 48): Promise<Buffer> {
  return sharp({ create: { width: w, height: h, channels: 3, background: { r: 200, g: 30, b: 90 } } })
    .withExif({ IFD0: { Make: 'SecretPhoneCo', Model: 'X1', Copyright: 'GPS 41.7151N 44.8271E' } })
    .jpeg()
    .toBuffer();
}

function box(type: string, payload: Uint8Array | Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + payload.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, Buffer.from(payload)]);
}

function fakeMp4(): Buffer {
  const ftyp = box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2mp41', 'latin1'));
  const gps = box('\xa9xyz', Buffer.from('+41.7151+044.8271/', 'latin1'));
  const udta = box('udta', gps);
  const trak = box('trak', Buffer.concat([box('tkhd', Buffer.alloc(16)), box('udta', box('name', Buffer.from('My iPhone')))]));
  const header = Buffer.alloc(100);
  header.writeUInt32BE(1000, 12); // timescale
  header.writeUInt32BE(5000, 16); // 5 s
  const moov = box('moov', Buffer.concat([box('mvhd', header), trak, udta]));
  const mdat = box('mdat', Buffer.alloc(64, 0xab));
  return Buffer.concat([ftyp, moov, mdat]);
}

let h: Harness;
let user: Onboarded;
beforeAll(async () => {
  h = await makeHarness();
  user = await onboard(h);
});
afterAll(async () => {
  await h.close();
});

describe('sniffing and sanitizers (unit)', () => {
  it('sniffs magic bytes', async () => {
    expect(sniffMime(await jpegWithExif())).toBe('image/jpeg');
    expect(sniffMime(await sharp({ create: { width: 2, height: 2, channels: 3, background: '#000' } }).png().toBuffer())).toBe('image/png');
    expect(sniffMime(await sharp({ create: { width: 2, height: 2, channels: 3, background: '#000' } }).webp().toBuffer())).toBe('image/webp');
    expect(sniffMime(fakeMp4())).toBe('video/mp4');
    expect(sniffMime(Buffer.from('GIF89a......'))).toBeNull();
    expect(sniffMime(Buffer.from('hello'))).toBeNull();
  });

  it('mp4: blanks udta/meta boxes (GPS, device name) without changing size or offsets', () => {
    const raw = fakeMp4();
    const out = sanitizeMp4(raw);
    expect(out.length).toBe(raw.length);
    const s = Buffer.from(out).toString('latin1');
    expect(s).not.toContain('44.8271');
    expect(s).not.toContain('My iPhone');
    expect(s).not.toContain('udta');
    // mdat payload untouched
    expect(Buffer.from(out.slice(out.length - 64)).equals(Buffer.alloc(64, 0xab))).toBe(true);
  });

  it('mp4: top-level allowlist; uuid/XMP and vendor boxes are blanked at the top level and inside moov/trak', () => {
    const xmp = Buffer.from('<x:xmpmeta>GPSLatitude 41.7151</x:xmpmeta>', 'latin1');
    const uuidBox = (p: Buffer) => box('uuid', Buffer.concat([Buffer.alloc(16, 0xbe), p]));
    const ftyp = box('ftyp', Buffer.from('isom\0\0\x02\0isomiso2mp41', 'latin1'));
    const trak = box('trak', Buffer.concat([box('tkhd', Buffer.alloc(16)), uuidBox(Buffer.from('serial SN-TRAK-123', 'latin1'))]));
    const moov = box('moov', Buffer.concat([box('mvhd', Buffer.alloc(100)), trak, uuidBox(Buffer.from('owner Nino', 'latin1'))]));
    const vendor = box('Xtra', Buffer.from('WM/Author Giorgi', 'latin1'));
    const mdat = box('mdat', Buffer.alloc(32, 0xab));
    const raw = Buffer.concat([ftyp, uuidBox(xmp), moov, vendor, box('free', Buffer.alloc(4)), mdat]);
    const out = Buffer.from(sanitizeMp4(raw));
    expect(out.length).toBe(raw.length);
    const s = out.toString('latin1');
    for (const secret of ['41.7151', 'SN-TRAK-123', 'Nino', 'Giorgi', 'uuid', 'Xtra']) expect(s).not.toContain(secret);
    // the kept boxes are intact
    expect(out.subarray(0, ftyp.length).equals(ftyp)).toBe(true);
    expect(s).toContain('moov');
    expect(s).toContain('mvhd');
    expect(s).toContain('tkhd');
    expect(out.subarray(out.length - 32).equals(Buffer.alloc(32, 0xab))).toBe(true);
  });

  it('mp4: rejects malformed structures', () => {
    const raw = fakeMp4();
    const truncated = raw.subarray(0, raw.length - 10);
    expect(() => sanitizeMp4(truncated)).toThrow();
    const noMoov = Buffer.concat([box('ftyp', Buffer.from('isom')), box('mdat', Buffer.alloc(4))]);
    expect(() => sanitizeMp4(noMoov)).toThrow(/moov/);
    const badSize = Buffer.from(raw);
    badSize.writeUInt32BE(4, 0); // smaller than the header
    expect(() => sanitizeMp4(badSize)).toThrow();
    const mdatFirst = Buffer.concat([box('mdat', Buffer.alloc(4)), box('ftyp', Buffer.from('isom'))]);
    expect(() => sanitizeMp4(Buffer.concat([Buffer.alloc(0), mdatFirst]))).toThrow();
  });

  it('text: strict UTF-8, no control or bidi-override characters', () => {
    expect(validateText(Buffer.from('გამარჯობა\r\nworld'))).toBe('გამარჯობა\nworld');
    expect(() => validateText(Buffer.from([0xff, 0xfe, 0x41]))).toThrow(/UTF-8/);
    expect(() => validateText(Buffer.from('a\u0000b'))).toThrow();
    expect(() => validateText(Buffer.from('evil‮txt.exe'))).toThrow();
    expect(() => validateText(Buffer.from('   \n'))).toThrow(/empty/);
  });
});

describe('POST /v1/media', () => {
  it('re-encodes a JPEG, strips EXIF, returns the SHA-256 of the stored bytes', async () => {
    const raw = await jpegWithExif();
    expect((await sharp(raw).metadata()).exif).toBeDefined();
    const res = await upload(h, user.keys, raw, 'image/jpeg');
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.mediaRef).toBe(`srv:${body.contentHash}`);
    expect(body.mediaType).toBe('image');
    expect(body.mime).toBe('image/jpeg');
    expect(body.moderation).toEqual({ flagged: false, score: 0, labels: [] });
    const get = await h.server.app.inject({ method: 'GET', url: `/v1/media/${body.contentHash}` });
    expect(get.statusCode).toBe(200);
    expect(sha(get.rawPayload)).toBe(body.contentHash);
    expect(get.rawPayload.length).toBe(body.size);
    const meta = await sharp(get.rawPayload).metadata();
    expect(meta.exif).toBeUndefined();
    expect(get.rawPayload.toString('latin1')).not.toContain('SecretPhoneCo');
  });

  it('serves by hash with immutable caching headers, ETag/304, nosniff, cross-origin CORP', async () => {
    const res = await upload(h, user.keys, await sharp({ create: { width: 8, height: 8, channels: 4, background: '#0f0' } }).png().toBuffer(), 'image/png');
    const { contentHash } = res.json();
    const get = await h.server.app.inject({ method: 'GET', url: `/v1/media/${contentHash}` });
    expect(get.headers['content-type']).toBe('image/png');
    expect(get.headers.etag).toBe(`"${contentHash}"`);
    expect(get.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(get.headers['x-content-type-options']).toBe('nosniff');
    expect(get.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(get.headers['content-security-policy']).toContain("default-src 'none'");
    const cached = await h.server.app.inject({ method: 'GET', url: `/v1/media/${contentHash}`, headers: { 'if-none-match': `"${contentHash}"` } });
    expect(cached.statusCode).toBe(304);
    const meta = await h.server.app.inject({ method: 'GET', url: `/v1/media/${contentHash}/meta` });
    expect(meta.json()).toMatchObject({ contentHash, mediaType: 'image', mime: 'image/png', uploadedBy: user.address, posts: [] });
  });

  it('accepts webp, text and mp4', async () => {
    const webp = await upload(h, user.keys, await sharp({ create: { width: 4, height: 4, channels: 3, background: '#123' } }).webp().toBuffer(), 'image/webp');
    expect(webp.statusCode).toBe(201);
    const text = await upload(h, user.keys, 'გამარჯობა, Scroll to Earn!', 'text/plain; charset=utf-8');
    expect(text.statusCode).toBe(201);
    expect(text.json().mediaType).toBe('text');
    const t = await h.server.app.inject({ method: 'GET', url: `/v1/media/${text.json().contentHash}` });
    expect(t.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(t.body).toBe('გამარჯობა, Scroll to Earn!');
    const mp4 = await upload(h, user.keys, fakeMp4(), 'video/mp4');
    expect(mp4.statusCode).toBe(201);
    expect(mp4.json().mediaType).toBe('video');
    const v = await h.server.app.inject({ method: 'GET', url: `/v1/media/${mp4.json().contentHash}` });
    expect(v.rawPayload.toString('latin1')).not.toContain('44.8271');
  });

  it('hash ties the upload to the on-chain post: the post links to the file', async () => {
    const res = (await upload(h, user.keys, await jpegWithExif(30, 30), 'image/jpeg')).json();
    const postId = submitPost(h, user.keys, res);
    waitIncluded(h, postId);
    await h.server.oracle.tick();
    expect(h.server.media.getMeta(res.contentHash)!.posts).toEqual([postId]);
    expect(h.sim.getState().posts.get(postId)!.contentHash).toBe(res.contentHash);
  });

  it('rejects type mismatches and unsupported types (415)', async () => {
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#000' } }).png().toBuffer();
    const r1 = await upload(h, user.keys, png, 'image/jpeg');
    expect(r1.statusCode).toBe(415);
    expect(r1.json().error.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    const r2 = await upload(h, user.keys, Buffer.from('GIF89a\x01\x00\x01\x00'), 'image/gif');
    expect(r2.statusCode, r2.body).toBe(415);
    // same bytes + same timestamp would be a replay (Content-Type is not signed), so use a new timestamp
    const r3 = await upload(h, user.keys, png, 'text/plain', h.clock.now() + 1);
    expect(r3.statusCode).toBe(415);
    const html = await upload(h, user.keys, '<script>alert(1)</script>', 'text/html');
    expect(html.statusCode).toBe(415);
    // a JPEG header followed by garbage cannot be decoded
    const r4 = await upload(h, user.keys, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 7)]), 'image/jpeg');
    expect(r4.statusCode).toBe(400);
  });

  it('enforces size limits (413) and pixel limits (decompression bombs)', async () => {
    const small = await makeHarness({ config: { limits: { imageBytes: 4096, videoBytes: 2048, textBytes: 16, maxImagePixels: 10_000, maxImageSide: 4096 } } });
    const u = await onboard(small);
    const big = await sharp(randomBytes(200 * 200 * 3), { raw: { width: 200, height: 200, channels: 3 } }).jpeg({ quality: 100 }).toBuffer();
    expect(big.length).toBeGreaterThan(4096);
    expect((await upload(small, u.keys, big, 'image/jpeg')).statusCode).toBe(413);
    expect((await upload(small, u.keys, 'x'.repeat(17), 'text/plain')).statusCode).toBe(413);
    const bomb = await sharp({ create: { width: 1000, height: 1000, channels: 3, background: '#000' } }).png({ compressionLevel: 9 }).toBuffer();
    expect(bomb.length).toBeLessThan(4096);
    const r = await upload(small, u.keys, bomb, 'image/png');
    expect(r.statusCode).toBe(413);
    await small.close();
  });

  it('caps the longest image side', async () => {
    const cap = await makeHarness({ config: { limits: { imageBytes: 10 << 20, videoBytes: 1 << 20, textBytes: 4096, maxImagePixels: 40_000_000, maxImageSide: 100 } } });
    const u = await onboard(cap);
    const res = await upload(cap, u.keys, await jpegWithExif(400, 200), 'image/jpeg');
    const get = await cap.server.app.inject({ method: 'GET', url: `/v1/media/${res.json().contentHash}` });
    const meta = await sharp(get.rawPayload).metadata();
    expect([meta.width, meta.height]).toEqual([100, 50]);
    await cap.close();
  });

  it('auth: missing, malformed, wrong key, stale, replayed, tampered body -> 401', async () => {
    const raw = Buffer.from('hello world');
    const noAuth = await h.server.app.inject({ method: 'POST', url: '/v1/media', payload: raw, headers: { 'content-type': 'text/plain' } });
    expect(noAuth.statusCode).toBe(401);
    expect(noAuth.json().error.code).toBe('UNAUTHORIZED');

    const hdr = signedHeaders(user.keys, 'POST', '/v1/media', raw, h.clock.now());
    const other = keygen();
    const mismatched = { ...hdr, 'x-ste-pubkey': Buffer.from(other.pubKey).toString('hex') };
    const r1 = await h.server.app.inject({ method: 'POST', url: '/v1/media', payload: raw, headers: { 'content-type': 'text/plain', ...mismatched } });
    expect(r1.json().error.message).toMatch(/does not match/);

    const tampered = await h.server.app.inject({ method: 'POST', url: '/v1/media', payload: Buffer.from('hello WORLD'), headers: { 'content-type': 'text/plain', ...hdr } });
    expect(tampered.json().error.message).toMatch(/bad signature/);

    const wrongPath = signedHeaders(user.keys, 'POST', '/v1/moderation/reports', raw, h.clock.now());
    const r2 = await h.server.app.inject({ method: 'POST', url: '/v1/media', payload: raw, headers: { 'content-type': 'text/plain', ...wrongPath } });
    expect(r2.statusCode).toBe(401);

    const stale = await upload(h, user.keys, raw, 'text/plain', h.clock.now() - 5 * 60_000 - 1);
    expect(stale.json().error.message).toMatch(/stale/);
    const future = await upload(h, user.keys, raw, 'text/plain', h.clock.now() + 5 * 60_000 + 1);
    expect(future.statusCode).toBe(401);

    const ok = await h.server.app.inject({ method: 'POST', url: '/v1/media', payload: raw, headers: { 'content-type': 'text/plain', ...hdr } });
    expect(ok.statusCode).toBe(201);
    const replay = await h.server.app.inject({ method: 'POST', url: '/v1/media', payload: raw, headers: { 'content-type': 'text/plain', ...hdr } });
    expect(replay.json().error.message).toMatch(/replayed/);

    const garbage = await h.server.app.inject({
      method: 'POST',
      url: '/v1/media',
      payload: raw,
      headers: { 'content-type': 'text/plain', ...hdr, 'x-ste-signature': 'zz'.repeat(64) },
    });
    expect(garbage.json().error.message).toMatch(/malformed/);
  });

  it('unregistered wallets cannot upload (403 NOT_REGISTERED)', async () => {
    const res = await upload(h, keygen(), 'hello', 'text/plain');
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('NOT_REGISTERED');
  });

  it('30 uploads per account per hour', async () => {
    const rl = await makeHarness();
    const u = await onboard(rl);
    for (let i = 0; i < 30; i++) expect((await upload(rl, u.keys, `post number ${i}`, 'text/plain')).statusCode).toBe(201);
    const r = await upload(rl, u.keys, 'one too many', 'text/plain');
    expect(r.statusCode).toBe(429);
    expect(r.headers['retry-after']).toBeDefined();
    await rl.close();
  });

  it('GET: bad hash 400, unknown 404, JSON content-type on upload route rejected', async () => {
    expect((await h.server.app.inject({ method: 'GET', url: '/v1/media/../../etc/passwd' })).statusCode).toBe(404);
    expect((await h.server.app.inject({ method: 'GET', url: '/v1/media/ABC' })).statusCode).toBe(400);
    expect((await h.server.app.inject({ method: 'GET', url: `/v1/media/${'0'.repeat(64)}` })).statusCode).toBe(404);
    expect((await h.server.app.inject({ method: 'GET', url: `/v1/media/${'0'.repeat(64)}/meta` })).statusCode).toBe(404);
    // media content types are only accepted on the upload route
    const r = await h.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/start', payload: Buffer.from('x'), headers: { 'content-type': 'image/png' } });
    expect(r.statusCode).toBe(415);
  });

  it('GC deletes uploads never referenced by a post within 24 h, keeps referenced ones', async () => {
    const gc = await makeHarness();
    const u = await onboard(gc);
    const keep = (await upload(gc, u.keys, 'keep me', 'text/plain')).json();
    const drop = (await upload(gc, u.keys, 'drop me', 'text/plain')).json();
    const postId = submitPost(gc, u.keys, keep);
    waitIncluded(gc, postId);
    await gc.server.oracle.tick();
    gc.clock.t += 24 * 3600_000 + 1;
    expect(await gc.server.media.gcUnreferenced()).toBe(1);
    expect((await gc.server.app.inject({ method: 'GET', url: `/v1/media/${drop.contentHash}` })).statusCode).toBe(404);
    expect((await gc.server.app.inject({ method: 'GET', url: `/v1/media/${keep.contentHash}` })).statusCode).toBe(200);
    await gc.close();
  });
});
