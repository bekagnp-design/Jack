import { afterEach, describe, expect, it } from 'vitest';
import { keygen } from '@ste/core';
import type { ModerationProvider } from '../src/moderation/provider.js';
import { MemorySmsProvider } from '../src/registrar/sms.js';
import { makeHarness, nextPhone, onboard, signedHeaders, upload, type Harness } from './helpers.js';

let hs: Harness[] = [];
afterEach(async () => {
  await Promise.all(hs.map((h) => h.close()));
  hs = [];
});
async function harness(...args: Parameters<typeof makeHarness>) {
  const h = await makeHarness(...args);
  hs.push(h);
  return h;
}

describe('health / config', () => {
  it('GET /v1/health and /v1/config', async () => {
    const h = await harness();
    expect((await h.server.app.inject({ method: 'GET', url: '/v1/health' })).json()).toEqual({ ok: true, version: '0.1.0' });
    const cfg = (await h.server.app.inject({ method: 'GET', url: '/v1/config' })).json();
    expect(cfg).toMatchObject({
      chainId: 'ste-test-1',
      registrarPubKey: Buffer.from(h.sim.dev.registrar.pubKey).toString('hex'),
      oraclePubKey: Buffer.from(h.sim.dev.oracle.pubKey).toString('hex'),
      maxUploadBytes: 50 * 1024 * 1024,
      acceptedTypes: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'text/plain'],
      devMode: true,
    });
    expect(cfg.rulesHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('config falls back to the configured chain id when the node is down', async () => {
    const down = { chainInfo: async () => Promise.reject(new Error('down')) } as never;
    const h = await harness({ chain: down, config: { chainId: 'ste-devnet-1' } });
    expect((await h.server.app.inject({ method: 'GET', url: '/v1/config' })).json().chainId).toBe('ste-devnet-1');
    const h2 = await harness({ chain: down });
    expect((await h2.server.app.inject({ method: 'GET', url: '/v1/config' })).json().chainId).toBeNull();
  });
});

describe('security headers and CORS', () => {
  it('helmet headers on every response, no x-powered-by', async () => {
    const h = await harness();
    const r = await h.server.app.inject({ method: 'GET', url: '/v1/health' });
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(r.headers['referrer-policy']).toBe('no-referrer');
    expect(r.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['strict-transport-security']).toBeUndefined(); // dev (http) only
    const prod = await harness({ config: { devMode: false } });
    const p = await prod.server.app.inject({ method: 'GET', url: '/v1/health' });
    expect(p.headers['strict-transport-security']).toContain('max-age=31536000');
  });

  it('dev: any origin; prod: only the allow-list', async () => {
    const dev = await harness();
    const r1 = await dev.server.app.inject({ method: 'GET', url: '/v1/health', headers: { origin: 'http://anything.example' } });
    expect(r1.headers['access-control-allow-origin']).toBe('*');

    const prod = await harness({ config: { devMode: false, corsOrigins: ['https://app.scroll2earn.example'] } });
    const ok = await prod.server.app.inject({ method: 'GET', url: '/v1/health', headers: { origin: 'https://app.scroll2earn.example' } });
    expect(ok.headers['access-control-allow-origin']).toBe('https://app.scroll2earn.example');
    const bad = await prod.server.app.inject({ method: 'GET', url: '/v1/health', headers: { origin: 'https://evil.example' } });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    const pre = await prod.server.app.inject({
      method: 'OPTIONS',
      url: '/v1/media',
      headers: {
        origin: 'https://app.scroll2earn.example',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type,x-ste-signature,x-ste-address,x-ste-pubkey,x-ste-timestamp',
      },
    });
    expect(pre.statusCode).toBe(204);
    expect(pre.headers['access-control-allow-headers']).toContain('x-ste-signature');
    expect(pre.headers['access-control-expose-headers']).toContain('retry-after');
  });
});

describe('input hardening', () => {
  it('404 / 400 / 413 / 415 use the error envelope', async () => {
    const h = await harness();
    const nf = await h.server.app.inject({ method: 'GET', url: '/v1/nope' });
    expect(nf.statusCode).toBe(404);
    expect(nf.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'not found', details: {} } });

    const badJson = await h.server.app.inject({
      method: 'POST',
      url: '/v1/registrar/otp/start',
      payload: '{"phone":',
      headers: { 'content-type': 'application/json' },
    });
    expect(badJson.statusCode).toBe(400);
    expect(badJson.json().error.code).toBe('BAD_REQUEST');

    const huge = await h.server.app.inject({
      method: 'POST',
      url: '/v1/registrar/otp/start',
      payload: JSON.stringify({ phone: 'x'.repeat(70_000) }),
      headers: { 'content-type': 'application/json' },
    });
    expect(huge.statusCode).toBe(413);
    expect(huge.json().error.code).toBe('PAYLOAD_TOO_LARGE');

    const xml = await h.server.app.inject({
      method: 'POST',
      url: '/v1/registrar/otp/start',
      payload: '<phone/>',
      headers: { 'content-type': 'application/xml' },
    });
    expect(xml.statusCode).toBe(415);
    expect(xml.json().error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const empty = await h.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/start' });
    expect(empty.statusCode).toBe(400);
  });

  it('prototype-pollution payloads are rejected, not merged', async () => {
    const h = await harness();
    const r = await h.server.app.inject({
      method: 'POST',
      url: '/v1/registrar/otp/start',
      payload: '{"phone":"+995555000999","__proto__":{"admin":true}}',
      headers: { 'content-type': 'application/json' },
    });
    expect(r.statusCode).toBe(400);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
    const c = await h.server.app.inject({
      method: 'POST',
      url: '/v1/registrar/otp/start',
      payload: '{"phone":"+995555000999","constructor":{"prototype":{"admin":true}}}',
      headers: { 'content-type': 'application/json' },
    });
    expect(c.statusCode).toBe(400);
  });

  it('global per-IP rate limit', async () => {
    const h = await harness({ config: { rateLimits: { ...(await import('../src/config.js')).defaultRateLimits(), globalPerIpPerMin: 5 } } });
    for (let i = 0; i < 5; i++) expect((await h.server.app.inject({ method: 'GET', url: '/v1/health' })).statusCode).toBe(200);
    const r = await h.server.app.inject({ method: 'GET', url: '/v1/health' });
    expect(r.statusCode).toBe(429);
    expect(r.headers['retry-after']).toBe('60');
    h.clock.t += 60_000;
    expect((await h.server.app.inject({ method: 'GET', url: '/v1/health' })).statusCode).toBe(200);
  });

  it('internal errors return a generic 500 without internals', async () => {
    const broken: ModerationProvider = {
      name: 'broken',
      check: async () => {
        throw new Error('secret internal detail at /srv/keys');
      },
    };
    const h = await harness({ deps: { moderation: broken } });
    const u = await onboard(h, nextPhone(), keygen());
    const r = await upload(h, u.keys, 'hello there', 'text/plain');
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ error: { code: 'INTERNAL', message: 'internal error', details: {} } });
    expect(r.body).not.toContain('secret');
  });

  it('upload when the chain is down -> 502 (cannot check registration)', async () => {
    const h = await harness();
    const u = await onboard(h);
    const down = await harness({ chain: { getAccount: async () => Promise.reject(new Error('x')) } as never });
    const r = await upload(down, u.keys, 'hi', 'text/plain');
    expect(r.statusCode).toBe(502);
    expect(r.json().error.code).toBe('CHAIN_UNAVAILABLE');
  });
});

describe('client IP, proxies and per-IP limits (Dec 2026 review)', () => {
  const limits = async (n: number) => ({ ...(await import('../src/config.js')).defaultRateLimits(), globalPerIpPerMin: n });
  const hit = (h: Harness, remoteAddress: string, xff?: string) =>
    h.server.app.inject({ method: 'GET', url: '/v1/health', remoteAddress, ...(xff !== undefined ? { headers: { 'x-forwarded-for': xff } } : {}) });

  it('trustProxy=1 hop: a spoofed left-most X-Forwarded-For entry does not change the client IP', async () => {
    const h = await harness({ config: { trustProxy: 1, rateLimits: await limits(3) } });
    let seen = '';
    h.server.app.addHook('onResponse', async (req) => {
      seen = req.ip;
    });
    // the proxy (127.0.0.1) appends the real client 198.51.100.7; the attacker rotates the left-most entry
    for (let i = 0; i < 3; i++) expect((await hit(h, '127.0.0.1', `10.9.9.${i}, 198.51.100.7`)).statusCode).toBe(200);
    expect(seen).toBe('198.51.100.7');
    expect((await hit(h, '127.0.0.1', '10.9.9.99, 198.51.100.7')).statusCode).toBe(429);
    // a different real client is unaffected
    expect((await hit(h, '127.0.0.1', '10.9.9.99, 198.51.100.8')).statusCode).toBe(200);
  });

  it('no trusted proxy: X-Forwarded-For is ignored entirely', async () => {
    const h = await harness({ config: { rateLimits: await limits(2) } });
    expect((await hit(h, '203.0.113.5', '1.1.1.1')).statusCode).toBe(200);
    expect((await hit(h, '203.0.113.5', '2.2.2.2')).statusCode).toBe(200);
    expect((await hit(h, '203.0.113.5', '3.3.3.3')).statusCode).toBe(429);
  });

  it('IPv6 clients are limited per /64 (rotating the interface id does not help)', async () => {
    const h = await harness({ config: { rateLimits: await limits(3) } });
    for (let i = 1; i <= 3; i++) expect((await hit(h, `2001:db8:1:2::${i.toString(16)}`)).statusCode).toBe(200);
    expect((await hit(h, '2001:db8:1:2:dead:beef:0:1')).statusCode).toBe(429);
    expect((await hit(h, '2001:db8:1:3::1')).statusCode).toBe(200);
  });

  it('OTP per-IP limits use the same /64 bucket', async () => {
    const h = await harness();
    const start = (ip: string) => h.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/start', payload: { phone: nextPhone() }, remoteAddress: ip });
    for (let i = 1; i <= 10; i++) expect((await start(`2001:db8:5:6::${i.toString(16)}`)).statusCode).toBe(200);
    expect((await start('2001:db8:5:6:ffff::77')).statusCode).toBe(429);
  });

  it('OTP / passkey limits run on a separate fail-closed limiter', async () => {
    const h = await harness();
    expect(h.server.securityLimiter).not.toBe(h.server.limiter);
    await h.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/start', payload: { phone: nextPhone() }, remoteAddress: '203.0.113.20' });
    expect(h.server.securityLimiter.size).toBeGreaterThan(0);
  });
});

describe('dev-only components outside dev mode', () => {
  it('the server refuses to start with a code-echoing (dev) SMS provider outside dev mode', async () => {
    await expect(makeHarness({ config: { devMode: false }, deps: { sms: new MemorySmsProvider(true) } })).rejects.toThrow(/DEV ONLY/);
    const h = await harness({ config: { devMode: false }, deps: { sms: new MemorySmsProvider(false) } });
    expect(h.server.config.devMode).toBe(false);
  });
});

describe('signed-request replay cache', () => {
  it('a request that failed before doing anything (chain down) can be retried once; replays stay refused', async () => {
    const h = await harness();
    const u = await onboard(h);
    let down = true;
    const flaky = new Proxy(h.chain, {
      get(target, prop, recv) {
        const v = Reflect.get(target, prop, recv) as unknown;
        if (prop === 'getAccount') return async (a: string) => (down ? Promise.reject(new Error('down')) : (v as (a: string) => Promise<unknown>).call(target, a));
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const h2 = await harness({ sim: h.sim, chain: flaky });
    const raw = Buffer.from('retry me', 'utf8');
    const req = {
      method: 'POST' as const,
      url: '/v1/media',
      payload: raw,
      headers: { 'content-type': 'text/plain', ...signedHeaders(u.keys, 'POST', '/v1/media', raw, h2.clock.now()) },
    };
    expect((await h2.server.app.inject(req)).statusCode).toBe(502);
    down = false;
    expect((await h2.server.app.inject(req)).statusCode).toBe(201);
    const replay = await h2.server.app.inject(req);
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.message).toMatch(/replayed/);
  });
});
