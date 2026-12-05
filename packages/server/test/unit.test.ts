import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addressFromPubKey, createSimulator, keygen, toHex } from '@ste/core';
import { ChainError, createChainClient, httpRpcCaller, withChain } from '../src/chain/client.js';
import { sourceRpcCaller } from '../src/chain/source.js';
import { loadConfig } from '../src/config.js';
import { Db } from '../src/db.js';
import { RequestVerifier } from '../src/http/auth.js';
import { loadOrCreateKeys } from '../src/keys.js';
import { IpfsMediaStore, LocalDiskMediaStore } from '../src/media/store.js';
import { clientKey, ExpiringMap, RateLimiter } from '../src/ratelimit.js';
import { ApiError } from '../src/errors.js';
import { signedHeaders } from './helpers.js';

const tmp = () => mkdtempSync(join(tmpdir(), 'ste-server-test-'));

describe('RateLimiter / ExpiringMap', () => {
  it('fixed window per key, refused hits are not counted', () => {
    let t = 0;
    const rl = new RateLimiter({ now: () => t });
    expect(rl.hit('a', 2, 1000)).toMatchObject({ ok: true, remaining: 1 });
    expect(rl.hit('a', 2, 1000).ok).toBe(true);
    expect(rl.hit('a', 2, 1000)).toMatchObject({ ok: false, retryAfterSec: 1 });
    expect(rl.hit('b', 2, 1000).ok).toBe(true);
    expect(rl.check('a', 2)).toBe(false);
    t = 1000;
    expect(rl.hit('a', 2, 1000).ok).toBe(true);
    rl.reset('a');
    expect(rl.check('a', 2)).toBe(true);
    expect(() => {
      rl.enforce('c', 0, 1000);
    }).toThrow(ApiError);
  });

  it('is memory bounded', () => {
    let t = 0;
    const rl = new RateLimiter({ now: () => t, maxKeys: 100 });
    for (let i = 0; i < 1000; i++) rl.hit(`k${i}`, 1, 10_000);
    expect(rl.size).toBeLessThanOrEqual(100);
    t = 20_000;
    rl.hit('fresh', 1, 10);
    expect(rl.size).toBeLessThanOrEqual(100);
  });

  it("security limiter ('refuse') never evicts a live window: a key flood cannot reset an attacker's counter", () => {
    let t = 0;
    const rl = new RateLimiter({ now: () => t, maxKeys: 10, onFull: 'refuse' });
    expect(rl.hit('otp:victim', 1, 60_000).ok).toBe(true);
    expect(rl.hit('otp:victim', 1, 60_000).ok).toBe(false);
    for (let i = 0; i < 100; i++) rl.hit(`flood${i}`, 1, 60_000);
    expect(rl.size).toBe(10);
    expect(rl.hit('otp:victim', 1, 60_000).ok).toBe(false); // still counted
    expect(rl.hit('otp:new', 1, 60_000)).toMatchObject({ ok: false }); // fail closed while full
    t = 60_000; // windows expire -> room again (only expired entries are pruned)
    expect(rl.hit('otp:new', 1, 60_000).ok).toBe(true);
  });

  it("the default limiter prunes expired windows before evicting live ones", () => {
    let t = 0;
    const rl = new RateLimiter({ now: () => t, maxKeys: 3 });
    rl.hit('live', 1, 100_000);
    rl.hit('old1', 1, 10);
    rl.hit('old2', 1, 10);
    t = 50;
    rl.hit('new', 1, 100_000);
    expect(rl.hit('live', 1, 100_000).ok).toBe(false); // 'live' survived, the expired ones went
  });

  it('clientKey buckets IPv6 by /64 and unwraps IPv4-mapped addresses', () => {
    expect(clientKey('203.0.113.9')).toBe('203.0.113.9');
    expect(clientKey('::ffff:203.0.113.9')).toBe('203.0.113.9');
    expect(clientKey('2001:db8:aa:bb::1')).toBe('2001:db8:aa:bb::/64');
    expect(clientKey('2001:db8:aa:bb:ffff:1:2:3')).toBe('2001:db8:aa:bb::/64');
    expect(clientKey('2001:0DB8:00aa:00bb:1::')).toBe('2001:db8:aa:bb::/64');
    expect(clientKey('2001:db8:aa:bc::1')).not.toBe(clientKey('2001:db8:aa:bb::1'));
    expect(clientKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64');
  });

  it('ExpiringMap refuses new entries when full of live ones; take() is single use', () => {
    let t = 0;
    const m = new ExpiringMap<number>(2, () => t);
    expect(m.set('a', 1, 100)).toBe(true);
    expect(m.set('b', 2, 100)).toBe(true);
    expect(m.set('c', 3, 100)).toBe(false);
    expect(m.set('a', 9, 100)).toBe(true); // overwrite is fine
    expect(m.take('a')).toBe(9);
    expect(m.get('a')).toBeUndefined();
    t = 100;
    expect(m.get('b')).toBeUndefined();
    expect(m.set('c', 3, 100)).toBe(true);
  });
});

describe('RequestVerifier', () => {
  it('fails closed when the replay cache is full', () => {
    const now = 1_000_000;
    const v = new RequestVerifier(() => now, 1);
    const k = keygen();
    const req = (body: string) => ({
      method: 'POST',
      url: '/v1/x',
      headers: signedHeaders(k, 'POST', '/v1/x', body, now),
      rawBody: Buffer.from(body),
    });
    expect(v.verify(req('a'))).toMatch(/^ste1/);
    try {
      v.verify(req('b'));
      expect.unreachable();
    } catch (e) {
      expect((e as ApiError).code).toBe('RATE_LIMITED');
    }
  });

  it('method and query string are signed', () => {
    const now = 5_000_000;
    const v = new RequestVerifier(() => now);
    const k = keygen();
    const h = signedHeaders(k, 'POST', '/v1/x?a=1', '', now);
    expect(() => v.verify({ method: 'POST', url: '/v1/x?a=2', headers: h, rawBody: Buffer.alloc(0) })).toThrow(/bad signature/);
    expect(() => v.verify({ method: 'PUT', url: '/v1/x?a=1', headers: h, rawBody: Buffer.alloc(0) })).toThrow(/bad signature/);
    expect(v.verify({ method: 'post', url: '/v1/x?a=1', headers: h, rawBody: Buffer.alloc(0) })).toMatch(/^ste1/);
    const dup = { ...h, 'x-ste-address': [h['x-ste-address']!, h['x-ste-address']!] };
    expect(() => v.verify({ method: 'POST', url: '/v1/x?a=1', headers: dup, rawBody: Buffer.alloc(0) })).toThrow(/missing/);
  });
});

describe('loadConfig', () => {
  it('dev mode is opt-in (STE_DEV_MODE=1), never implied by a missing NODE_ENV', () => {
    expect(() => loadConfig({})).toThrow(/STE_WEBAUTHN_ORIGINS/);
    expect(loadConfig({ STE_WEBAUTHN_ORIGINS: 'https://a.example' }).devMode).toBe(false);
    expect(() => loadConfig({ STE_DEV_MODE: '1', NODE_ENV: 'production' })).toThrow(/not allowed/);
  });
  it('trusted proxies: hop count or address list, never a blanket "true" outside dev', () => {
    const prod = { STE_WEBAUTHN_ORIGINS: 'https://a.example' };
    expect(loadConfig(prod).trustProxy).toBe(false);
    expect(loadConfig({ ...prod, STE_TRUST_PROXY_HOPS: '1' }).trustProxy).toBe(1);
    expect(loadConfig({ ...prod, STE_TRUST_PROXY_HOPS: '0' }).trustProxy).toBe(false);
    expect(loadConfig({ ...prod, STE_TRUST_PROXY_IPS: '10.0.0.1, 10.1.0.0/16' }).trustProxy).toEqual(['10.0.0.1', '10.1.0.0/16']);
    expect(() => loadConfig({ ...prod, STE_TRUST_PROXY: '1' })).toThrow(/STE_TRUST_PROXY_HOPS/);
    expect(() => loadConfig({ ...prod, STE_TRUST_PROXY_HOPS: '1', STE_TRUST_PROXY_IPS: '10.0.0.1' })).toThrow(/only one/);
    expect(loadConfig({ STE_DEV_MODE: '1', STE_TRUST_PROXY: '1' }).trustProxy).toBe(1);
  });
  it('dev defaults', () => {
    const c = loadConfig({ STE_DEV_MODE: '1' });
    expect(c).toMatchObject({ devMode: true, port: 8787, corsOrigins: ['*'], rpId: 'localhost', moderationModel: 'claude-opus-5-5', anthropicApiKey: null });
  });
  it('production requires explicit origins and forbids CORS *', () => {
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/STE_WEBAUTHN_ORIGINS/);
    expect(() => loadConfig({ NODE_ENV: 'production', STE_WEBAUTHN_ORIGINS: 'https://a.example', STE_CORS_ORIGINS: '*' })).toThrow(/not allowed/);
    const c = loadConfig({
      NODE_ENV: 'production',
      STE_WEBAUTHN_ORIGINS: 'https://a.example, android:apk-key-hash:abc',
      STE_CORS_ORIGINS: 'https://a.example',
      STE_RP_ID: 'a.example',
      ANTHROPIC_API_KEY: 'k',
      STE_MODERATION_MODEL: 'claude-sonnet-5-5',
    });
    expect(c).toMatchObject({ devMode: false, corsOrigins: ['https://a.example'], origins: ['https://a.example', 'android:apk-key-hash:abc'], anthropicApiKey: 'k', moderationModel: 'claude-sonnet-5-5' });
  });
  it('rejects bad values, ignores empty strings', () => {
    expect(() => loadConfig({ PORT: 'abc' })).toThrow(/PORT/);
    expect(() => loadConfig({ STE_REGISTRAR_KEY: 'XYZ' })).toThrow(/STE_REGISTRAR_KEY/);
    expect(() => loadConfig({ STE_DEV_MODE: 'maybe' })).toThrow();
    expect(loadConfig({ STE_DEV_MODE: '1', ANTHROPIC_API_KEY: '' }).anthropicApiKey).toBeNull();
  });
});

describe('keys', () => {
  it('generates DEV ONLY key files with mode 0600 once, then reloads them', () => {
    const dir = tmp();
    try {
      const a = loadOrCreateKeys({ dataDir: dir, registrarKeyHex: null, oracleKeyHex: null, phonePepperHex: null, allowGenerate: true });
      expect(a.generated).toHaveLength(3);
      const file = join(dir, 'keys', 'registrar.key');
      expect(readFileSync(file, 'utf8')).toContain('DEV ONLY');
      expect(statSync(file).mode & 0o777).toBe(0o600);
      const b = loadOrCreateKeys({ dataDir: dir, registrarKeyHex: null, oracleKeyHex: null, phonePepperHex: null, allowGenerate: true });
      expect(b.generated).toHaveLength(0);
      expect(toHex(b.registrar.pubKey)).toBe(toHex(a.registrar.pubKey));
      expect(toHex(b.pepper)).toBe(toHex(a.pepper));
      const env = loadOrCreateKeys({ dataDir: dir, registrarKeyHex: '11'.repeat(32), oracleKeyHex: null, phonePepperHex: null, allowGenerate: true });
      expect(toHex(env.registrar.privKey)).toBe('11'.repeat(32));
      writeFileSync(join(dir, 'keys', 'oracle.key'), 'not hex\n');
      expect(() => loadOrCreateKeys({ dataDir: dir, registrarKeyHex: null, oracleKeyHex: null, phonePepperHex: null, allowGenerate: true })).toThrow(/hex/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never generates secrets outside dev mode', () => {
    const dir = tmp();
    try {
      expect(() => loadOrCreateKeys({ dataDir: dir, registrarKeyHex: null, oracleKeyHex: null, phonePepperHex: null, allowGenerate: false })).toThrow(
        /missing.*dev mode/,
      );
      expect(existsSync(join(dir, 'keys', 'registrar.key'))).toBe(false);
      const k = loadOrCreateKeys({ dataDir: dir, registrarKeyHex: '11'.repeat(32), oracleKeyHex: '22'.repeat(32), phonePepperHex: '33'.repeat(32), allowGenerate: false });
      expect(k.generated).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('Db', () => {
  it('persists atomically and reloads', () => {
    const dir = tmp();
    try {
      const path = join(dir, 'db.json');
      const db = new Db(path);
      db.phones.set('ab', { phoneHash: 'ab', userId: 'u', createdAtMs: 1, attestations: [] });
      db.addReport({ id: '1', postId: 'p', reason: 'spam', details: null, reporter: 'r', createdAtMs: 1 });
      db.oracle.lastScannedHeight = 42;
      db.changed();
      db.flush();
      expect(existsSync(`${path}.tmp`)).toBe(false);
      expect(statSync(path).mode & 0o777).toBe(0o600);
      const again = new Db(path);
      expect(again.phones.get('ab')!.userId).toBe('u');
      expect(again.reports).toHaveLength(1);
      expect(again.oracle.lastScannedHeight).toBe(42);
      writeFileSync(path, JSON.stringify({ version: 9 }));
      expect(() => new Db(path)).toThrow(/version/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('media stores', () => {
  it('local disk: content addressed, verifies hashes on read', async () => {
    const dir = tmp();
    try {
      const corrupt: string[] = [];
      const s = new LocalDiskMediaStore(dir, (h) => corrupt.push(h));
      const bytes = Buffer.from('hello media');
      const h = await s.put(bytes);
      expect(h).toBe(createHash('sha256').update(bytes).digest('hex'));
      expect(await s.put(bytes)).toBe(h);
      expect(Buffer.from((await s.get(h))!).toString()).toBe('hello media');
      expect(await s.has(h)).toBe(true);
      writeFileSync(join(dir, h.slice(0, 2), h.slice(2, 4), h), 'tampered');
      expect(await s.get(h)).toBeNull();
      expect(corrupt).toEqual([h]);
      await s.delete(h);
      expect(await s.has(h)).toBe(false);
      await expect(s.get('../../etc/passwd')).rejects.toThrow(/invalid content hash/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('IPFS adapter is a stub', async () => {
    await expect(new IpfsMediaStore('http://127.0.0.1:5001').put(new Uint8Array(1))).rejects.toThrow(/not implemented/);
  });
});

describe('chain client over HTTP JSON-RPC', () => {
  let server: Server;
  let url: string;
  let reply: (body: { method: string; params: unknown }) => { status?: number; raw?: string; json?: unknown; delayMs?: number };
  beforeAll(async () => {
    server = createHttpServer((req, res) => {
      let data = '';
      req.on('data', (c) => (data += c));
      req.on('end', () => {
        const body = JSON.parse(data) as { id: number; method: string; params: unknown };
        const r = reply(body);
        setTimeout(() => {
          res.writeHead(r.status ?? 200, { 'content-type': 'application/json' });
          res.end(r.raw ?? JSON.stringify({ jsonrpc: '2.0', id: body.id, ...(r.json as object) }));
        }, r.delayMs ?? 0);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/rpc`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('calls named-param methods and validates results', async () => {
    const seen: string[] = [];
    reply = (b) => {
      seen.push(b.method);
      if (b.method === 'ste_getAccount') {
        return { json: { result: { address: (b.params as { address: string }).address, nonce: 3, registered: true, exists: true, balance: '0' } } };
      }
      return { json: { result: { chainId: 'ste-devnet-1', height: 7, params: { maxTxLifetimeBlocks: 600, attestationTtlBlocks: 300, maxMediaBytes: 1, moderation: { rulesHash: 'a'.repeat(64) } } } } };
    };
    const c = createChainClient(httpRpcCaller(url));
    expect((await c.chainInfo()).height).toBe(7);
    expect((await c.getAccount('ste1xyz')).nonce).toBe(3);
    expect(seen).toEqual(['ste_chainInfo', 'ste_getAccount']);
  });

  it('JSON-RPC errors, bad results, non-JSON, timeouts, unreachable -> ChainError', async () => {
    const c = createChainClient(httpRpcCaller(url, { timeoutMs: 200 }));
    reply = () => ({ json: { error: { code: -32602, message: 'invalid address' } } });
    await expect(c.getAccount('x')).rejects.toMatchObject({ name: 'ChainError', rpcCode: -32602 });
    reply = () => ({ json: { result: { chainId: 5 } } });
    await expect(c.chainInfo()).rejects.toThrow(/unexpected chainInfo/);
    reply = () => ({ raw: '<html>502</html>', status: 502 });
    await expect(c.chainInfo()).rejects.toThrow(/non-JSON/);
    reply = () => ({ json: { result: null }, delayMs: 500 });
    await expect(c.chainInfo()).rejects.toThrow(ChainError);
    const dead = createChainClient(httpRpcCaller('http://127.0.0.1:1/rpc', { timeoutMs: 500 }));
    await expect(dead.chainInfo()).rejects.toThrow(/unreachable/);
    await expect(withChain(() => dead.chainInfo())).rejects.toMatchObject({ code: 'CHAIN_UNAVAILABLE', status: 502 });
  });
});

describe('in-process source caller (simulator)', () => {
  it('serves the subset of RPC used by the server with wire-form results', async () => {
    const sim = createSimulator({ seed: 'unit', chainId: 'ste-unit-1' });
    sim.advanceBlocks(2);
    const c = createChainClient(sourceRpcCaller(sim));
    const info = await c.chainInfo();
    expect(info).toMatchObject({ chainId: 'ste-unit-1', height: sim.getHeight() });
    const b = await c.getBlock(1);
    expect(b!.header.height).toBe(1);
    expect(await c.getBlock(999)).toBeNull();
    expect(await c.getPost('0'.repeat(64))).toBeNull();
    expect(await c.listCases(undefined, 5)).toEqual([]);
    const stranger = await c.getAccount(addressFromPubKey(keygen().pubKey));
    expect(stranger).toMatchObject({ exists: false, registered: false, nonce: 0 });
    await expect(c.getAccount('nope')).rejects.toMatchObject({ rpcCode: -32602 });
    await expect(c.getPost('XYZ')).rejects.toMatchObject({ rpcCode: -32602 });
    await expect(sourceRpcCaller(sim)('ste_nope', {})).rejects.toMatchObject({ rpcCode: -32601 });
    await expect(sourceRpcCaller(sim)('ste_submitTx', { tx: { junk: true } })).rejects.toMatchObject({ rpcCode: -32602 });
  });
});

describe('sim JSON-RPC route (DEV ONLY --sim)', () => {
  it('dispatches JSON-RPC 2.0 to the in-process caller', async () => {
    const Fastify = (await import('fastify')).default;
    const { registerSimRpcRoute } = await import('../src/chain/sim-rpc.js');
    const sim = createSimulator({ seed: 'unit-rpc', chainId: 'ste-unit-2' });
    const app = Fastify();
    registerSimRpcRoute(app, sourceRpcCaller(sim));
    const call = async (payload: unknown) => (await app.inject({ method: 'POST', url: '/rpc', payload: payload as object })).json();
    expect((await call({ jsonrpc: '2.0', id: 1, method: 'ste_chainInfo', params: {} })).result.chainId).toBe('ste-unit-2');
    expect((await call({ jsonrpc: '2.0', id: 2, method: 'ste_nope' })).error.code).toBe(-32601);
    expect((await call({ jsonrpc: '2.0', id: 3, method: 'ste_getPost', params: { postId: 'x' } })).error.code).toBe(-32602);
    expect((await call({ id: 4, method: 'ste_chainInfo' })).error.code).toBe(-32600);
    expect((await call({ jsonrpc: '2.0', id: 5, method: 'ste_chainInfo', params: [1] })).error.code).toBe(-32600);
    await app.close();
  });
});
