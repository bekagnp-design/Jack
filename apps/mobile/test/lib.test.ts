// Pure app logic: formatting, forms, views, i18n, settings, cards, media checks, moderation heuristic.
import { STE, addressFromPubKey, generatePrivateKey, getPublicKey, utf8Encode } from '@ste/core';
import { describe, expect, it } from 'vitest';
import { CARD_TEXT_MAX, PALETTES, contentHashOf, decodeCard, encodeCard, isCategory, paletteFor } from '@/lib/content/card';
import { interpretMedia, verifyBytes } from '@/lib/content/media';
import { mergeQueue } from '@/lib/feedQueue';
import { amt, coarseDuration, fmtCountdown, fmtInt, fmtSte, fmtSteCompact, normalizePhone, shortAddr, stePerPoint } from '@/lib/format';
import { en } from '@/lib/i18n/en';
import { errorText, hasKey, translate } from '@/lib/i18n';
import { ka } from '@/lib/i18n/ka';
import { qrPath, receiveUri } from '@/lib/qr';
import { checkSend, maxSendable, normalizeAmount } from '@/lib/sendForm';
import { FLAG_THRESHOLD, moderateText, topLabel } from '@/lib/server/heuristic';
import { checkUpload, isValidUtf8, sniffMatches, sniffMime, verifyStoredUpload } from '@/lib/server/media';
import { DEFAULT_SETTINGS, parseSettings } from '@/lib/settings';
import { describeTx } from '@/lib/txView';

const addr = () => addressFromPubKey(getPublicKey(generatePrivateKey()));

describe('format', () => {
  it('formats STE amounts from bigint base units', () => {
    expect(fmtSte(1_234_567_890_000n, 5)).toBe('1,234.56789');
    expect(fmtSte(0n)).toBe('0');
    expect(fmtSte(STE / 1000n, 2)).toBe('<0.01');
    expect(fmtSte(-(STE / 2n), 2)).toBe('-0.5');
    expect(fmtSte('2000000000')).toBe('2');
    expect(() => amt('1.5')).toThrow();
    expect(fmtSteCompact(12_345n * STE)).toBe('12.3K');
    expect(fmtSteCompact(3_400_000n * STE)).toBe('3.4M');
    expect(fmtInt(1234567.9)).toBe('1,234,567');
  });

  it('formats time and addresses', () => {
    expect(fmtCountdown(65_000)).toBe('1:05');
    expect(fmtCountdown(3_725_000)).toBe('1:02:05');
    expect(fmtCountdown(-5)).toBe('0:00');
    expect(coarseDuration(30_000)).toEqual({ value: 30, unit: 'sec' });
    expect(coarseDuration(10 * 60_000)).toEqual({ value: 10, unit: 'min' });
    expect(coarseDuration(5 * 3_600_000)).toEqual({ value: 5, unit: 'hour' });
    expect(coarseDuration(7 * 86_400_000)).toEqual({ value: 7, unit: 'day' });
    expect(shortAddr('ste1abcdefghijklmnopqrstuvwxyz')).toBe('ste1abcd…wxyz');
  });

  it('estimates STE per point (full-weight point = 100) and refuses nonsense', () => {
    expect(stePerPoint(100n * STE, 10_000)).toBe(STE);
    expect(stePerPoint(100n * STE, 0)).toBeNull();
    expect(stePerPoint(100n * STE, 1.5)).toBeNull();
  });

  it('normalizes phone numbers (Georgian default)', () => {
    expect(normalizePhone('555 12 34 56')).toBe('+995555123456');
    expect(normalizePhone('00995 555-123-456')).toBe('+995555123456');
    expect(normalizePhone('+1 (415) 555-0100')).toBe('+14155550100');
    expect(normalizePhone('12345')).toBeNull();
    expect(normalizePhone('+0123456789')).toBeNull();
  });
});

describe('send form', () => {
  const me = addr();
  const to = addr();
  const ctx = { me, available: 2n * STE, fee: STE / 100n };
  it('accepts a valid transfer and computes the total with fee', () => {
    const r = checkSend({ to, amount: ' 1,5 ', memo: 'მადლობა' }, ctx);
    expect(r.ok).toBe(true);
    expect(r.amount).toBe((3n * STE) / 2n);
    expect(r.total).toBe((3n * STE) / 2n + STE / 100n);
    expect(normalizeAmount(' 1,5 ')).toBe('1.5');
  });
  it('flags every bad field', () => {
    expect(checkSend({ to: 'ste1nope', amount: '1', memo: '' }, ctx).errors.to).toBe('send.badAddress');
    expect(checkSend({ to: me, amount: '1', memo: '' }, ctx).errors.to).toBe('send.self');
    expect(checkSend({ to, amount: '0', memo: '' }, ctx).errors.amount).toBe('send.badAmount');
    expect(checkSend({ to, amount: '1.0000000001', memo: '' }, ctx).errors.amount).toBe('send.badAmount');
    expect(checkSend({ to, amount: '-1', memo: '' }, ctx).errors.amount).toBe('send.badAmount');
    expect(checkSend({ to, amount: '2', memo: '' }, ctx).errors.amount).toBe('send.insufficient'); // fee pushes it over
    expect(checkSend({ to, amount: '1', memo: 'ა'.repeat(47) }, ctx).errors.memo).toBe('send.memoTooLong'); // 141 bytes
    expect(checkSend({ to, amount: '1', memo: 'ა'.repeat(46) }, ctx).ok).toBe(true); // 138 bytes
  });
  it('max sendable leaves room for the fee', () => {
    expect(maxSendable(2n * STE, STE / 100n)).toBe(2n * STE - STE / 100n);
    expect(maxSendable(1n, STE / 100n)).toBe(0n);
  });
});

describe('tx view', () => {
  const me = addr();
  const other = addr();
  const common = { chainId: 'c', nonce: 0, expiry: 10 };
  const wrap = (tx: object) => ({ stx: { tx, pubKey: '', sig: '' } }) as never;
  it('shows transfers as signed balance changes (fee included when sending)', () => {
    const out = describeTx(wrap({ ...common, type: 'transfer', from: me, to: other, amount: '500000000', fee: '10000000', memo: 'hi' }), me);
    expect(out.delta).toBe(-510_000_000n);
    expect(out.counterparty).toBe(other);
    expect(out.memo).toBe('hi');
    const inn = describeTx(wrap({ ...common, type: 'transfer', from: other, to: me, amount: '500000000', fee: '10000000' }), me);
    expect(inn.delta).toBe(500_000_000n);
    expect(inn.label).toBe('tx.transfer.in');
  });
  it('labels social txs', () => {
    expect(describeTx(wrap({ ...common, type: 'vote', from: me, fee: '0', postId: 'x', dir: -1 }), me).label).toBe('tx.vote.down');
    expect(describeTx(wrap({ ...common, type: 'report', from: me, fee: '0' }), me).label).toBe('tx.report');
    expect(describeTx(wrap({ ...common, type: 'stake', from: me, fee: '0' }), me).label).toBe('tx.other');
  });
});

describe('i18n', () => {
  it('Georgian and English have exactly the same keys and placeholders', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ka).sort());
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of Object.keys(ka) as (keyof typeof ka)[]) expect(vars(en[k]), k).toEqual(vars(ka[k]));
  });
  it('translates with variables and maps error codes', () => {
    expect(translate('en', 'feed.votes', { n: 3 })).toBe('3 votes');
    expect(translate('ka', 'tab.feed')).toBe('ლენტა');
    expect(errorText('en', 'ALREADY_VOTED')).toBe(en['err.ALREADY_VOTED']);
    expect(errorText('en', 'WEIRD_CODE')).toBe('Error: WEIRD_CODE');
    expect(hasKey('tab.feed')).toBe(true);
    expect(hasKey('nope.nope')).toBe(false);
  });
  it('every chain report reason and category has a label', () => {
    for (const r of ['spam', 'scam', 'nudity', 'violence', 'hate', 'harassment', 'illegal', 'copyright', 'misinformation', 'other']) expect(hasKey('reason.' + r)).toBe(true);
    for (const c of ['general', 'humor', 'art', 'music', 'sports', 'news', 'tech', 'food', 'travel', 'nature', 'other']) expect(hasKey('cat.' + c)).toBe(true);
  });
});

describe('settings', () => {
  it('falls back to safe defaults on garbage', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{oops')).toEqual(DEFAULT_SETTINGS);
    const s = parseSettings(JSON.stringify({ lang: 'en', backend: 'real', rpcUrl: 'javascript:alert(1)', serverUrl: 'https://api.example.org' }));
    expect(s.lang).toBe('en');
    expect(s.backend).toBe('real');
    expect(s.rpcUrl).toBe(DEFAULT_SETTINGS.rpcUrl);
    expect(s.serverUrl).toBe('https://api.example.org');
    expect(parseSettings(JSON.stringify({ lang: 'fr', backend: 'x' }))).toMatchObject({ lang: 'ka', backend: 'demo' });
  });
});

describe('text cards', () => {
  it('encodes/decodes strictly and hashes the exact bytes', () => {
    const bytes = encodeCard({ ka: 'გამარჯობა', en: 'hi', emoji: '✨', palette: 3, salt: 's1' });
    const doc = decodeCard(bytes);
    expect(doc).toMatchObject({ v: 1, kind: 'ste-card', ka: 'გამარჯობა', palette: 3 });
    expect(contentHashOf(bytes)).toMatch(/^[0-9a-f]{64}$/);
    expect(contentHashOf(encodeCard({ ka: 'გამარჯობა', en: 'hi', emoji: '✨', palette: 3, salt: 's2' }))).not.toBe(contentHashOf(bytes));
    expect(decodeCard(utf8Encode('{"v":1,"kind":"other"}'))).toBeNull();
    expect(decodeCard(utf8Encode('not json'))).toBeNull();
    expect(decodeCard(utf8Encode(JSON.stringify({ v: 1, kind: 'ste-card', ka: 'x'.repeat(CARD_TEXT_MAX + 1), en: '', emoji: '', palette: 0, salt: '' })))).toBeNull();
    expect(decodeCard(new Uint8Array(5000))).toBeNull();
  });
  it('truncates long input and picks palettes safely', () => {
    const doc = decodeCard(encodeCard({ ka: 'ა'.repeat(400), en: '', emoji: '😀😀😀😀😀😀', palette: 0, salt: 'x'.repeat(50) }))!;
    expect(doc.ka.length).toBe(CARD_TEXT_MAX);
    expect([...doc.emoji]).toHaveLength(4);
    expect(paletteFor('ab'.repeat(32), 2)).toBe(PALETTES[2]);
    expect(PALETTES).toContain(paletteFor('ab'.repeat(32), 99));
    expect(PALETTES).toContain(paletteFor('garbage', -1));
    expect(isCategory('humor')).toBe(true);
    expect(isCategory('crypto')).toBe(false);
  });
});

describe('media checks', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
  const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  it('sniffs magic bytes and refuses mismatches', () => {
    expect(sniffMatches('image/png', png)).toBe(true);
    expect(sniffMatches('image/jpeg', png)).toBe(false);
    expect(sniffMime(jpg)).toBe('image/jpeg');
    expect(sniffMime(mp4)).toBe('video/mp4');
    expect(sniffMime(new Uint8Array([1, 2, 3]))).toBeNull();
  });
  it('validates UTF-8 strictly', () => {
    expect(isValidUtf8(utf8Encode('გამარჯობა 👋'))).toBe(true);
    expect(isValidUtf8(new Uint8Array([0xc0, 0x80]))).toBe(false); // overlong NUL
    expect(isValidUtf8(new Uint8Array([0xed, 0xa0, 0x80]))).toBe(false); // surrogate
    expect(isValidUtf8(new Uint8Array([0xe2, 0x82]))).toBe(false); // truncated
    expect(isValidUtf8(new Uint8Array([0xf4, 0x90, 0x80, 0x80]))).toBe(false); // > U+10FFFF
  });
  it('enforces type, size and content on upload', () => {
    expect(checkUpload('image/png', png)).toEqual({ ok: true, mediaType: 'image' });
    expect(checkUpload('image/gif', png)).toMatchObject({ ok: false, status: 415 });
    expect(checkUpload('image/png', jpg)).toMatchObject({ ok: false, status: 415 });
    expect(checkUpload('text/plain', new Uint8Array(4097).fill(0x61))).toMatchObject({ ok: false, status: 413 });
    expect(checkUpload('text/plain', new Uint8Array())).toMatchObject({ ok: false, status: 400 });
  });
  it('shows media only when its SHA-256 matches the chain', () => {
    const bytes = encodeCard({ ka: 'x', en: '', emoji: '', palette: 0, salt: '' });
    const h = contentHashOf(bytes);
    expect(verifyBytes(bytes, h)).toBe(true);
    expect(interpretMedia(bytes, 'text/plain', 'text', h).kind).toBe('card');
    const tampered = bytes.slice();
    tampered[tampered.length - 2] = tampered[tampered.length - 2]! ^ 1;
    expect(verifyBytes(tampered, h)).toBe(false);
    expect(interpretMedia(tampered, 'text/plain', 'text', h).kind).toBe('tampered');
  });
});

describe('moderation heuristic', () => {
  it('flags scams and spam, passes normal posts', () => {
    const scam = moderateText('🎁 უფასო STE! გამომიგზავნე 10 და მიიღე 100');
    expect(scam.flagged).toBe(true);
    expect(scam.score).toBeGreaterThanOrEqual(FLAG_THRESHOLD);
    expect(topLabel(scam)).toBe('scam');
    expect(moderateText('send me your seed phrase').score).toBe(95);
    expect(moderateText('join now at t.me/xyz').labels).toContain('spam');
    const ok = moderateText('მთვარე დღეს ჩვეულებრივზე დიდია.');
    expect(ok).toEqual({ flagged: false, score: 0, labels: [] });
  });
});

describe('feed queue', () => {
  const p = (id: string, author = 'a', likes = 0) => ({ id, author, likes });
  it('keeps order and the top card, refreshes data, appends new, skips mine and excluded', () => {
    const q = [p('1'), p('2'), p('3')];
    const fresh = [p('2', 'a', 5), p('4'), p('5', 'me'), p('6'), p('3')];
    const out = mergeQueue(q, fresh, 'me', new Set(['6']));
    expect(out.map((x) => x.id)).toEqual(['1', '2', '3', '4']); // '1' kept (top card) though it left the feed
    expect(out[1]!.likes).toBe(5);
    expect(mergeQueue(out, fresh, 'me', new Set(['1', '6'])).map((x) => x.id)).toEqual(['2', '3', '4']);
  });
});

describe('qr', () => {
  it('encodes the receive URI into a square module matrix', () => {
    const a = addr();
    const q = qrPath(receiveUri(a));
    expect(receiveUri(a)).toBe('ste:' + a);
    expect(q.size).toBeGreaterThanOrEqual(21);
    expect((q.size - 17) % 4).toBe(0); // QR versions are 17 + 4v modules wide
    expect(q.dark).toBeGreaterThan(q.size * 3);
    expect(q.d.split('M').length - 1).toBe(q.dark);
  });
});

describe('verifyStoredUpload (the hash signed into a post must be the hash the server serves)', () => {
  const jpeg = (n: number) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...Array.from({ length: n }, (_, i) => i & 0xff)]);
  const sent = jpeg(40);
  const reencoded = jpeg(30); // e.g. EXIF stripped by the server
  const up = (bytes: Uint8Array, over: Record<string, unknown> = {}) => ({
    mediaRef: 'srv:' + contentHashOf(bytes),
    contentHash: contentHashOf(bytes),
    size: bytes.length,
    mediaType: 'image' as const,
    mime: 'image/jpeg',
    moderation: { flagged: false, score: 0, labels: [] },
    ...over,
  });
  const serving = (bytes: Uint8Array | null) => ({ fetchMedia: async () => (bytes ? { bytes, mime: 'image/jpeg' } : null) });

  it('accepts identical bytes without a download, and a re-encoded copy after verifying it', async () => {
    await expect(verifyStoredUpload(serving(null), sent, up(sent), 'image/jpeg')).resolves.toBeUndefined();
    await expect(verifyStoredUpload(serving(reencoded), sent, up(reencoded), 'image/jpeg')).resolves.toBeUndefined();
  });

  it('rejects a server that lies about the hash, size, type, or serves nothing', async () => {
    await expect(verifyStoredUpload(serving(sent), sent, up(reencoded))).rejects.toThrow('HASH_MISMATCH');
    await expect(verifyStoredUpload(serving(null), sent, up(reencoded))).rejects.toThrow('HASH_MISMATCH');
    await expect(verifyStoredUpload(serving(reencoded), sent, up(reencoded, { size: 31 }))).rejects.toThrow('HASH_MISMATCH');
    await expect(verifyStoredUpload(serving(reencoded), sent, up(reencoded, { mime: 'image/png' }))).rejects.toThrow('HASH_MISMATCH');
    await expect(verifyStoredUpload(serving(reencoded), sent, up(reencoded), 'video/mp4')).rejects.toThrow('HASH_MISMATCH');
    await expect(verifyStoredUpload(serving(reencoded), sent, up(reencoded, { contentHash: 'ZZ' }))).rejects.toThrow('HASH_MISMATCH');
    // the media reference signed into the post must name exactly the verified hash
    await expect(verifyStoredUpload(serving(null), sent, up(sent, { mediaRef: 'srv:' + contentHashOf(reencoded) }))).rejects.toThrow('HASH_MISMATCH');
    await expect(verifyStoredUpload(serving(null), sent, up(sent, { mediaRef: 'ipfs://evil' }))).rejects.toThrow('HASH_MISMATCH');
  });
});
