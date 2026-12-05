import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { attestationSigningBytes, getAccountView, keygen, toHex, verifyHex, type TxBody } from '@ste/core';
import { MemorySmsProvider } from '../src/registrar/sms.js';
import { normalizePhone, phoneHashOf } from '../src/registrar/service.js';
import { addr, makeHarness, nextPhone, onboard, SoftAuthenticator, type Harness } from './helpers.js';

let h: Harness;
beforeEach(async () => {
  h = await makeHarness();
});
afterEach(async () => {
  await h.close();
});

const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  h.server.app.inject({ method: 'POST', url, payload: payload as object, headers });

async function verifiedToken(phone = nextPhone()) {
  const s = (await post('/v1/registrar/otp/start', { phone })).json();
  const v = await post('/v1/registrar/otp/verify', { requestId: s.requestId, code: s.devCode });
  return v.json() as { verificationToken: string; phoneHash: string; alreadyRegistered: boolean };
}

describe('phone helpers', () => {
  it('normalizes E.164 and rejects junk', () => {
    expect(normalizePhone('+995 555 12-34-56')).toBe('+995555123456');
    expect(() => normalizePhone('555123456')).toThrow();
    expect(() => normalizePhone('+0123456789')).toThrow();
    expect(() => normalizePhone('+99555512345678901')).toThrow();
  });
  it('phoneHash is a keyed HMAC (pepper changes it)', () => {
    const a = phoneHashOf(new Uint8Array(32).fill(1), '+995555123456');
    const b = phoneHashOf(new Uint8Array(32).fill(2), '+995555123456');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
  });
});

describe('OTP', () => {
  it('start returns requestId + devCode in dev mode and sends a Georgian/English SMS', async () => {
    const res = await post('/v1/registrar/otp/start', { phone: '+995555000111' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(body.expiresInSec).toBe(300);
    expect(body.devCode).toMatch(/^[0-9]{6}$/);
    expect(h.sms.sent[0]!.text).toContain(body.devCode);
    expect(h.sms.sent[0]!.text).toContain('კოდი');
  });

  it('never returns devCode outside dev mode or with a real provider', async () => {
    const prod = await makeHarness({ config: { devMode: false } });
    const r1 = await prod.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/start', payload: { phone: nextPhone() } });
    expect(r1.json().devCode).toBeUndefined();
    await prod.close();
    const real = await makeHarness({ deps: { sms: new MemorySmsProvider(false) } });
    const r2 = await real.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/start', payload: { phone: nextPhone() } });
    expect(r2.json().devCode).toBeUndefined();
    await real.close();
  });

  it('rejects bad phone numbers and unknown fields', async () => {
    expect((await post('/v1/registrar/otp/start', { phone: '12345' })).json().error.code).toBe('BAD_REQUEST');
    const r = await post('/v1/registrar/otp/start', { phone: '+995555000111', extra: 1 });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe('BAD_REQUEST');
    expect((await post('/v1/registrar/otp/start', {})).json().error.details.field).toBe('phone');
  });

  it('wrong code -> OTP_INVALID with attempts left; 5 failures burn the request', async () => {
    const s = (await post('/v1/registrar/otp/start', { phone: nextPhone() })).json();
    const wrong = s.devCode === '000000' ? '000001' : '000000';
    for (let i = 1; i <= 5; i++) {
      const r = await post('/v1/registrar/otp/verify', { requestId: s.requestId, code: wrong });
      expect(r.statusCode).toBe(400);
      expect(r.json().error.code).toBe('OTP_INVALID');
      expect(r.json().error.details.attemptsLeft).toBe(5 - i);
    }
    // even the right code no longer works
    const r = await post('/v1/registrar/otp/verify', { requestId: s.requestId, code: s.devCode });
    expect(r.json().error.code).toBe('OTP_EXPIRED');
  });

  it('codes expire after 5 minutes and are single-use', async () => {
    const s = (await post('/v1/registrar/otp/start', { phone: nextPhone() })).json();
    h.clock.t += 5 * 60_000 + 1;
    expect((await post('/v1/registrar/otp/verify', { requestId: s.requestId, code: s.devCode })).json().error.code).toBe('OTP_EXPIRED');
    const s2 = (await post('/v1/registrar/otp/start', { phone: nextPhone() })).json();
    expect((await post('/v1/registrar/otp/verify', { requestId: s2.requestId, code: s2.devCode })).statusCode).toBe(200);
    expect((await post('/v1/registrar/otp/verify', { requestId: s2.requestId, code: s2.devCode })).json().error.code).toBe('OTP_EXPIRED');
  });

  it('rate limits: 3 starts per phone per hour (429 + Retry-After), resets after an hour', async () => {
    const phone = nextPhone();
    for (let i = 0; i < 3; i++) expect((await post('/v1/registrar/otp/start', { phone })).statusCode).toBe(200);
    const r = await post('/v1/registrar/otp/start', { phone });
    expect(r.statusCode).toBe(429);
    expect(r.json().error.code).toBe('RATE_LIMITED');
    expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
    // formatting tricks do not bypass the per-phone limit
    expect((await post('/v1/registrar/otp/start', { phone: phone.replace('+995', '+995 ') })).statusCode).toBe(429);
    h.clock.t += 3600_000;
    expect((await post('/v1/registrar/otp/start', { phone })).statusCode).toBe(200);
  });

  it('rate limits: 10 starts per IP per hour', async () => {
    for (let i = 0; i < 10; i++) expect((await post('/v1/registrar/otp/start', { phone: nextPhone() })).statusCode).toBe(200);
    expect((await post('/v1/registrar/otp/start', { phone: nextPhone() })).statusCode).toBe(429);
    // another IP is not affected
    const other = await h.server.app.inject({
      method: 'POST',
      url: '/v1/registrar/otp/start',
      payload: { phone: nextPhone() },
      remoteAddress: '10.0.0.9',
    });
    expect(other.statusCode).toBe(200);
  });

  it('verify guesses are limited per IP across requests (30/hour)', async () => {
    for (let i = 0; i < 30; i++) {
      await post('/v1/registrar/otp/verify', { requestId: '00000000-0000-4000-8000-000000000000', code: '123456' });
    }
    const r = await post('/v1/registrar/otp/verify', { requestId: '00000000-0000-4000-8000-000000000000', code: '123456' });
    expect(r.statusCode).toBe(429);
  });

  it('stores no raw phone number anywhere', async () => {
    const phone = '+995599887766';
    await onboard(h, phone);
    const dump = JSON.stringify({
      phones: [...h.server.db.phones.values()],
      creds: [...h.server.db.credentials.values()],
    });
    expect(dump).not.toContain('599887766');
    expect(h.server.db.phones.has(phoneHashOf(new Uint8Array(32).fill(7), phone))).toBe(true);
  });
});

describe('passkey registration -> attestation -> on-chain register', () => {
  it('full onboarding registers the wallet on the real chain', async () => {
    const o = await onboard(h);
    const acct = getAccountView(h.sim.getState(), o.address);
    expect(acct.registered).toBe(true);
    expect(h.sim.getState().phoneHashes.get(o.phoneHash)).toBe(o.address);
  });

  it('attestation is signed by the registrar key over the core signing bytes', async () => {
    const t = await verifiedToken();
    const opt = (await post('/v1/registrar/passkey/register/options', { verificationToken: t.verificationToken })).json();
    expect(opt.rp.id).toBe('localhost');
    expect(opt.authenticatorSelection.userVerification).toBe('required');
    expect(opt.authenticatorSelection.residentKey).toBe('required');
    expect(opt.attestation).toBe('none');
    const keys = keygen();
    const cred = new SoftAuthenticator().create(opt);
    const res = await post('/v1/registrar/passkey/register/verify', {
      verificationToken: t.verificationToken,
      credential: cred,
      walletPubKey: toHex(keys.pubKey),
    });
    expect(res.statusCode).toBe(200);
    const { attestation, address } = res.json();
    expect(address).toBe(addr(keys));
    expect(attestation.chainId).toBe('ste-test-1');
    expect(attestation.pubKey).toBe(toHex(keys.pubKey));
    expect(attestation.phoneHash).toBe(t.phoneHash);
    expect(attestation.height).toBe(h.sim.getHeight());
    expect(attestation.registrar).toBe(toHex(h.sim.dev.registrar.pubKey));
    const { sig, ...payload } = attestation;
    expect(verifyHex(sig, attestationSigningBytes(payload), attestation.registrar)).toBe(true);
  });

  it('second account for the same phone -> 409 PHONE_ALREADY_REGISTERED; verify reports alreadyRegistered', async () => {
    const phone = nextPhone();
    await onboard(h, phone);
    h.clock.t += 3600_000; // past the per-phone OTP limit window
    const t = await verifiedToken(phone);
    expect(t.alreadyRegistered).toBe(true);
    const opt = (await post('/v1/registrar/passkey/register/options', { verificationToken: t.verificationToken })).json();
    expect(opt.excludeCredentials).toHaveLength(1);
    const res = await post('/v1/registrar/passkey/register/verify', {
      verificationToken: t.verificationToken,
      credential: new SoftAuthenticator().create(opt),
      walletPubKey: toHex(keygen().pubKey),
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('PHONE_ALREADY_REGISTERED');
  });

  it('even a forged second attestation is rejected on chain (PHONE_ALREADY_USED)', async () => {
    const o = await onboard(h);
    const other = keygen();
    const att = h.sim.dev.attestRegistration(toHex(other.pubKey), o.phoneHash);
    const r = h.sim.submitTx(h.sim.dev.buildAndSign({ type: 'register', attestation: att } as TxBody, other));
    expect(r.accepted).toBe(false);
    if (!r.accepted) expect(r.code).toBe('PHONE_ALREADY_USED');
  });

  it('caps distinct wallet keys per phone before registration', async () => {
    const phone = nextPhone();
    for (let i = 0; i < 4; i++) {
      if (i === 3) h.clock.t += 3600_000;
      const t = await verifiedToken(phone);
      const opt = (await post('/v1/registrar/passkey/register/options', { verificationToken: t.verificationToken })).json();
      const res = await post('/v1/registrar/passkey/register/verify', {
        verificationToken: t.verificationToken,
        credential: new SoftAuthenticator().create(opt),
        walletPubKey: toHex(keygen().pubKey),
      });
      expect(res.statusCode).toBe(i < 3 ? 200 : 403);
    }
  });

  it('rejects passkeys with the wrong origin, rpId, missing UV, wrong type, wrong challenge', async () => {
    const cases: [string, Parameters<SoftAuthenticator['create']>[1], ((o: { challenge: string; user: { id: string } }) => void)?][] = [
      ['origin', { origin: 'https://evil.example' }],
      ['rpId', { rpId: 'evil.example' }],
      ['uv', { flags: 0x41 }],
      ['type', { type: 'webauthn.get' }],
      ['challenge', {}, (o) => (o.challenge = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')],
    ];
    for (const [name, tweak, mutate] of cases) {
      const t = await verifiedToken();
      const opt = (await post('/v1/registrar/passkey/register/options', { verificationToken: t.verificationToken })).json();
      mutate?.(opt);
      const res = await post('/v1/registrar/passkey/register/verify', {
        verificationToken: t.verificationToken,
        credential: new SoftAuthenticator().create(opt, tweak),
        walletPubKey: toHex(keygen().pubKey),
      });
      expect(res.statusCode, name).toBe(400);
      expect(res.json().error.code, name).toBe('PASSKEY_FAILED');
    }
  });

  it('verification tokens are single-use and expire after 10 minutes', async () => {
    const t = await verifiedToken();
    const opt = (await post('/v1/registrar/passkey/register/options', { verificationToken: t.verificationToken })).json();
    const body = {
      verificationToken: t.verificationToken,
      credential: new SoftAuthenticator().create(opt),
      walletPubKey: toHex(keygen().pubKey),
    };
    expect((await post('/v1/registrar/passkey/register/verify', body)).statusCode).toBe(200);
    expect((await post('/v1/registrar/passkey/register/verify', body)).json().error.code).toBe('UNAUTHORIZED');
    const t2 = await verifiedToken();
    h.clock.t += 10 * 60_000 + 1;
    const r = await post('/v1/registrar/passkey/register/options', { verificationToken: t2.verificationToken });
    expect(r.statusCode).toBe(401);
  });

  it('verify without options, bad wallet key, forged token', async () => {
    const t = await verifiedToken();
    const cred = new SoftAuthenticator().create({ challenge: 'abc', user: { id: 'AAAA' } });
    const r1 = await post('/v1/registrar/passkey/register/verify', { verificationToken: t.verificationToken, credential: cred, walletPubKey: 'ab'.repeat(32) });
    expect(r1.json().error.code).toBe('PASSKEY_FAILED');
    const r2 = await post('/v1/registrar/passkey/register/verify', { verificationToken: t.verificationToken, credential: cred, walletPubKey: 'XYZ' });
    expect(r2.json().error.details.field).toBe('walletPubKey');
    const r3 = await post('/v1/registrar/passkey/register/options', { verificationToken: 'A'.repeat(43) });
    expect(r3.statusCode).toBe(401);
  });

  it('wallet already registered with another phone -> 403', async () => {
    const o = await onboard(h);
    const t = await verifiedToken();
    const opt = (await post('/v1/registrar/passkey/register/options', { verificationToken: t.verificationToken })).json();
    const res = await post('/v1/registrar/passkey/register/verify', {
      verificationToken: t.verificationToken,
      credential: new SoftAuthenticator().create(opt),
      walletPubKey: toHex(o.keys.pubKey),
    });
    expect(res.statusCode).toBe(403);
  });

  it('OTP stays usable when the chain is briefly down during verify', async () => {
    const { createChainClient } = await import('../src/chain/client.js');
    const { sourceRpcCaller } = await import('../src/chain/source.js');
    const { createSimulator } = await import('@ste/core');
    const sim = createSimulator({ seed: 'srv-flaky', chainId: 'ste-test-1' });
    const real = createChainClient(sourceRpcCaller(sim));
    let down = false;
    const flaky = new Proxy(real, {
      get(target, prop) {
        const v = Reflect.get(target, prop) as (...a: unknown[]) => unknown;
        return (...args: unknown[]) => (down ? Promise.reject(new Error('down')) : v.apply(target, args));
      },
    });
    const fh = await makeHarness({ sim, chain: flaky });
    const phone = nextPhone();
    await onboard(fh, phone);
    fh.clock.t += 3600_000;
    const s = (await fh.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/start', payload: { phone } })).json();
    down = true;
    const r1 = await fh.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/verify', payload: { requestId: s.requestId, code: s.devCode } });
    expect(r1.statusCode).toBe(502);
    down = false;
    const r2 = await fh.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/verify', payload: { requestId: s.requestId, code: s.devCode } });
    expect(r2.statusCode).toBe(200);
    expect(r2.json().alreadyRegistered).toBe(true);
    await fh.close();
  });

  it('chain down -> 502 CHAIN_UNAVAILABLE', async () => {
    const down = await makeHarness({
      chain: {
        chainInfo: async () => {
          throw new Error('down');
        },
        getAccount: async () => {
          throw new Error('down');
        },
      } as never,
    });
    const s = (await down.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/start', payload: { phone: nextPhone() } })).json();
    const v = await down.server.app.inject({ method: 'POST', url: '/v1/registrar/otp/verify', payload: { requestId: s.requestId, code: s.devCode } });
    expect(v.statusCode).toBe(200); // no attestations yet: no chain lookup needed
    const { verificationToken } = v.json();
    const opt = (await down.server.app.inject({ method: 'POST', url: '/v1/registrar/passkey/register/options', payload: { verificationToken } })).json();
    const r = await down.server.app.inject({
      method: 'POST',
      url: '/v1/registrar/passkey/register/verify',
      payload: { verificationToken, credential: new SoftAuthenticator().create(opt), walletPubKey: toHex(keygen().pubKey) },
    });
    expect(r.statusCode).toBe(502);
    expect(r.json().error.code).toBe('CHAIN_UNAVAILABLE');
    await down.close();
  });
});

describe('passkey sign-in + encrypted backup', () => {
  it('login with the registered passkey returns a session for the wallet address', async () => {
    const o = await onboard(h);
    const opt = (await post('/v1/registrar/passkey/login/options', {})).json();
    expect(opt.userVerification).toBe('required');
    const res = await post('/v1/registrar/passkey/login/verify', { credential: o.authenticator.get(opt) });
    expect(res.statusCode).toBe(200);
    expect(res.json().address).toBe(o.address);
    expect(res.json().sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('rejects replayed challenges, unknown passkeys, counter rollback and bad signatures', async () => {
    const o = await onboard(h);
    const opt = (await post('/v1/registrar/passkey/login/options', {})).json();
    const assertion = o.authenticator.get(opt);
    expect((await post('/v1/registrar/passkey/login/verify', { credential: assertion })).statusCode).toBe(200);
    expect((await post('/v1/registrar/passkey/login/verify', { credential: assertion })).json().error.code).toBe('PASSKEY_FAILED');

    const opt2 = (await post('/v1/registrar/passkey/login/options', {})).json();
    const stranger = new SoftAuthenticator();
    expect((await post('/v1/registrar/passkey/login/verify', { credential: stranger.get(opt2) })).json().error.code).toBe('PASSKEY_FAILED');

    const opt3 = (await post('/v1/registrar/passkey/login/options', {})).json();
    const rolled = o.authenticator.get(opt3, { counter: 1 }); // counter went backwards (cloned key)
    expect((await post('/v1/registrar/passkey/login/verify', { credential: rolled })).json().error.code).toBe('PASSKEY_FAILED');

    const opt4 = (await post('/v1/registrar/passkey/login/options', {})).json();
    const forged = o.authenticator.get(opt4);
    forged.response.signature = Buffer.from('nope-nope-nope').toString('base64url');
    expect((await post('/v1/registrar/passkey/login/verify', { credential: forged })).json().error.code).toBe('PASSKEY_FAILED');

    expect((await post('/v1/registrar/passkey/login/options', { x: 1 })).statusCode).toBe(400);
  });

  it('backup: PUT/GET with the session token only', async () => {
    const o = await onboard(h);
    const opt = (await post('/v1/registrar/passkey/login/options', {})).json();
    const { sessionToken } = (await post('/v1/registrar/passkey/login/verify', { credential: o.authenticator.get(opt) })).json();
    const auth = { authorization: `Bearer ${sessionToken}` };
    expect((await h.server.app.inject({ method: 'GET', url: '/v1/backup', headers: auth })).statusCode).toBe(404);
    const backup = { ciphertext: Buffer.from('encrypted-key').toString('base64'), nonce: 'AAAAAAAAAAAAAAAA', kdf: 'webauthn-prf-v1' };
    const put = await h.server.app.inject({ method: 'PUT', url: '/v1/backup', payload: backup, headers: auth });
    expect(put.json()).toEqual({ ok: true });
    const got = (await h.server.app.inject({ method: 'GET', url: '/v1/backup', headers: auth })).json();
    expect(got.ciphertext).toBe(backup.ciphertext);
    expect((await h.server.app.inject({ method: 'GET', url: '/v1/backup' })).statusCode).toBe(401);
    expect((await h.server.app.inject({ method: 'GET', url: '/v1/backup', headers: { authorization: 'Bearer ' + 'x'.repeat(43) } })).statusCode).toBe(401);
    const bad = await h.server.app.inject({ method: 'PUT', url: '/v1/backup', payload: { ...backup, kdf: 'plain' }, headers: auth });
    expect(bad.statusCode).toBe(400);
    h.clock.t += 24 * 3600_000 + 1;
    expect((await h.server.app.inject({ method: 'GET', url: '/v1/backup', headers: auth })).statusCode).toBe(401);
  });
});
