// Registrar: phone OTP -> verification token -> WebAuthn passkey -> signed registration attestation
// {chainId, pubKey, phoneHash, height, registrar}. The app submits the `register` tx itself.
// One phone -> one account is enforced on chain (phoneHash used once ever); the registrar adds
// checks so it never knowingly attests a phone that is already registered.
// Privacy: the raw phone number is only passed to the SMS provider; we keep phoneHash =
// HMAC-SHA256(pepper, E.164 phone). OTP codes and bearer tokens are stored only as hashes.
import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  addressFromPubKey,
  attestationSigningBytes,
  sign,
  toHex,
  type RegistrationAttestation,
} from '@ste/core';
import type { ChainClient } from '../chain/client.js';
import { withChain } from '../chain/client.js';
import type { ServerConfig } from '../config.js';
import type { Db, PhoneRecord } from '../db.js';
import { ApiError, badRequest, rateLimited } from '../errors.js';
import type { ServerKeys } from '../keys.js';
import { clientKey, ExpiringMap, RateLimiter } from '../ratelimit.js';
import { otpMessage, type SmsProvider } from './sms.js';

const HOUR = 3600_000;
export const OTP_TTL_MS = 5 * 60_000;
export const VERIFICATION_TTL_MS = 10 * 60_000;
export const CHALLENGE_TTL_MS = 5 * 60_000;
export const SESSION_TTL_MS = 24 * HOUR;
const E164 = /^\+[1-9][0-9]{7,14}$/;

/** Accepts common separators, returns strict E.164 or throws BAD_REQUEST. */
export function normalizePhone(input: string): string {
  const p = input.replace(/[\s\-().]/g, '');
  if (!E164.test(p)) throw badRequest('phone must be in E.164 format, e.g. +995555123456', 'phone');
  return p;
}

export function phoneHashOf(pepper: Uint8Array, phoneE164: string): string {
  return createHmac('sha256', pepper).update(phoneE164, 'utf8').digest('hex');
}

const tokenKey = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');
const b64url = (b: Uint8Array) => Buffer.from(b).toString('base64url');

interface OtpRequest {
  phoneHash: string;
  codeMac: Buffer;
  attempts: number;
}

interface Verification {
  phoneHash: string;
  /** set by registration options */
  challenge: string | null;
}

interface Session {
  address: string;
  credentialId: string;
}

export interface RegistrarDeps {
  db: Db;
  chain: ChainClient;
  keys: ServerKeys;
  sms: SmsProvider;
  config: ServerConfig;
  now: () => number;
  limiter: RateLimiter;
}

export class Registrar {
  private readonly otps: ExpiringMap<OtpRequest>;
  private readonly verifications: ExpiringMap<Verification>;
  private readonly loginChallenges: ExpiringMap<true>;
  private readonly sessions: ExpiringMap<Session>;

  constructor(private readonly d: RegistrarDeps) {
    this.otps = new ExpiringMap(100_000, d.now);
    this.verifications = new ExpiringMap(100_000, d.now);
    this.loginChallenges = new ExpiringMap(100_000, d.now);
    this.sessions = new ExpiringMap(1_000_000, d.now);
  }

  private mac(requestId: string, code: string): Buffer {
    return createHmac('sha256', this.d.keys.pepper).update(`otp:${requestId}:${code}`, 'utf8').digest();
  }

  // ---- OTP ------------------------------------------------------------------------------

  async startOtp(phoneInput: string, ip: string): Promise<{ requestId: string; expiresInSec: number; devCode?: string }> {
    const rl = this.d.config.rateLimits;
    const phone = normalizePhone(phoneInput);
    const phoneHash = phoneHashOf(this.d.keys.pepper, phone);
    this.d.limiter.enforce(`otp-start:ip:${clientKey(ip)}`, rl.otpStartPerIpPerHour, HOUR);
    this.d.limiter.enforce(`otp-start:phone:${phoneHash}`, rl.otpStartPerPhonePerHour, HOUR);
    const requestId = randomUUID();
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    if (!this.otps.set(requestId, { phoneHash, codeMac: this.mac(requestId, code), attempts: 0 }, OTP_TTL_MS)) {
      throw rateLimited(60);
    }
    try {
      await this.d.sms.send(phone, otpMessage(code));
    } catch {
      this.otps.delete(requestId);
      throw new ApiError('INTERNAL', 'could not send the SMS, try again later');
    }
    const res: { requestId: string; expiresInSec: number; devCode?: string } = {
      requestId,
      expiresInSec: OTP_TTL_MS / 1000,
    };
    if (this.d.config.devMode && this.d.sms.isDev) res.devCode = code;
    return res;
  }

  async verifyOtp(
    requestId: string,
    code: string,
    ip: string,
  ): Promise<{ verificationToken: string; phoneHash: string; alreadyRegistered: boolean }> {
    this.d.limiter.enforce(`otp-verify:ip:${clientKey(ip)}`, this.d.config.rateLimits.otpVerifyPerIpPerHour, HOUR);
    const req = this.otps.get(requestId);
    if (req === undefined) throw new ApiError('OTP_EXPIRED', 'code expired or unknown request, request a new code');
    req.attempts += 1;
    const ok = timingSafeEqual(this.mac(requestId, code), req.codeMac);
    if (!ok) {
      const left = this.d.config.rateLimits.otpMaxAttempts - req.attempts;
      if (left <= 0) this.otps.delete(requestId);
      throw new ApiError('OTP_INVALID', 'wrong code', { attemptsLeft: Math.max(0, left) });
    }
    // chain lookup first: if the node is down (502) the code stays usable for a retry
    const alreadyRegistered = await this.phoneRegisteredOnChain(this.d.db.phones.get(req.phoneHash));
    if (this.otps.take(requestId) === undefined) throw new ApiError('OTP_EXPIRED', 'code already used or expired');
    const verificationToken = randomBytes(32).toString('base64url');
    if (!this.verifications.set(tokenKey(verificationToken), { phoneHash: req.phoneHash, challenge: null }, VERIFICATION_TTL_MS)) {
      throw rateLimited(60);
    }
    return { verificationToken, phoneHash: req.phoneHash, alreadyRegistered };
  }

  private async phoneRegisteredOnChain(rec: PhoneRecord | undefined): Promise<boolean> {
    if (rec === undefined) return false;
    for (const a of rec.attestations) {
      const acct = await withChain(() => this.d.chain.getAccount(a.address));
      if (acct.registered) return true;
    }
    return false;
  }

  private verification(token: string): Verification {
    const v = this.verifications.get(tokenKey(token));
    if (v === undefined) throw new ApiError('UNAUTHORIZED', 'verification token expired or invalid, verify the phone again');
    return v;
  }

  // ---- passkey registration -> attestation ------------------------------------------------

  async registrationOptions(token: string, ip: string): Promise<PublicKeyCredentialCreationOptionsJSON> {
    this.d.limiter.enforce(`passkey:ip:${clientKey(ip)}`, this.d.config.rateLimits.passkeyPerIpPerHour, HOUR);
    const v = this.verification(token);
    let rec = this.d.db.phones.get(v.phoneHash);
    if (rec === undefined) {
      rec = { phoneHash: v.phoneHash, userId: b64url(randomBytes(16)), createdAtMs: this.d.now(), attestations: [] };
      this.d.db.phones.set(v.phoneHash, rec);
      this.d.db.changed();
    }
    const exclude = [...this.d.db.credentials.values()]
      .filter((c) => c.phoneHash === v.phoneHash)
      .map((c) => ({ id: c.id, transports: c.transports }));
    const options = await generateRegistrationOptions({
      rpName: this.d.config.rpName,
      rpID: this.d.config.rpId,
      userName: `ste-${v.phoneHash.slice(0, 12)}`,
      userDisplayName: 'Scroll to Earn',
      userID: Buffer.from(rec.userId, 'base64url'),
      attestationType: 'none',
      excludeCredentials: exclude,
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      timeout: CHALLENGE_TTL_MS,
    });
    v.challenge = options.challenge;
    return options;
  }

  async registrationVerify(
    token: string,
    credential: RegistrationResponseJSON,
    walletPubKey: string,
    ip: string,
  ): Promise<{ attestation: RegistrationAttestation; address: string }> {
    this.d.limiter.enforce(`passkey:ip:${clientKey(ip)}`, this.d.config.rateLimits.passkeyPerIpPerHour, HOUR);
    const v = this.verification(token);
    if (v.challenge === null) throw new ApiError('PASSKEY_FAILED', 'request registration options first');
    let address: string;
    try {
      address = addressFromPubKey(walletPubKey);
    } catch {
      throw badRequest('walletPubKey must be a 32-byte Ed25519 public key (64 hex)', 'walletPubKey');
    }

    const info = await withChain(() => this.d.chain.chainInfo());
    if (this.d.config.chainId !== null && info.chainId !== this.d.config.chainId) {
      throw new ApiError('CHAIN_UNAVAILABLE', 'the node is on a different chain than configured');
    }
    const rec = this.d.db.phones.get(v.phoneHash);
    if (rec === undefined) throw new ApiError('PASSKEY_FAILED', 'request registration options first');
    if (await this.phoneRegisteredOnChain(rec)) {
      throw new ApiError('PHONE_ALREADY_REGISTERED', 'this phone number already has an account');
    }
    const wallet = await withChain(() => this.d.chain.getAccount(address));
    if (wallet.registered) throw new ApiError('FORBIDDEN', 'this wallet is already registered');
    const distinctKeys = new Set(rec.attestations.map((a) => a.pubKey));
    distinctKeys.add(walletPubKey);
    if (distinctKeys.size > this.d.config.rateLimits.maxAttestationsPerPhone) {
      throw new ApiError('FORBIDDEN', 'too many wallet keys requested for this phone number');
    }

    let verified;
    try {
      verified = await verifyRegistrationResponse({
        response: credential,
        expectedChallenge: v.challenge,
        expectedOrigin: this.d.config.origins,
        expectedRPID: this.d.config.rpId,
        requireUserVerification: true,
      });
    } catch (e) {
      throw new ApiError('PASSKEY_FAILED', `passkey verification failed: ${(e as Error).message}`.slice(0, 300));
    }
    if (!verified.verified) throw new ApiError('PASSKEY_FAILED', 'passkey verification failed');
    const cred = verified.registrationInfo.credential;
    if (this.d.db.credentials.has(cred.id)) throw new ApiError('PASSKEY_FAILED', 'this passkey is already registered');

    // single use: the token and its challenge are consumed only after every check passed
    this.verifications.delete(tokenKey(token));
    const now = this.d.now();
    this.d.db.credentials.set(cred.id, {
      id: cred.id,
      publicKey: b64url(cred.publicKey),
      counter: cred.counter,
      transports: cred.transports ?? [],
      phoneHash: v.phoneHash,
      address,
      createdAtMs: now,
      lastUsedMs: now,
    });
    const payload = {
      chainId: info.chainId,
      pubKey: walletPubKey,
      phoneHash: v.phoneHash,
      height: info.height,
      registrar: toHex(this.d.keys.registrar.pubKey),
    };
    const sig = toHex(sign(attestationSigningBytes(payload), this.d.keys.registrar.privKey));
    rec.attestations = rec.attestations.filter((a) => a.pubKey !== walletPubKey);
    rec.attestations.push({ pubKey: walletPubKey, address, height: info.height, atMs: now });
    this.d.db.changed();
    return { attestation: { ...payload, sig }, address };
  }

  // ---- passkey sign-in -------------------------------------------------------------------

  async loginOptions(ip: string): Promise<PublicKeyCredentialRequestOptionsJSON> {
    this.d.limiter.enforce(`passkey:ip:${clientKey(ip)}`, this.d.config.rateLimits.passkeyPerIpPerHour, HOUR);
    const options = await generateAuthenticationOptions({
      rpID: this.d.config.rpId,
      userVerification: 'required',
      timeout: CHALLENGE_TTL_MS,
    });
    if (!this.loginChallenges.set(options.challenge, true, CHALLENGE_TTL_MS)) throw rateLimited(60);
    return options;
  }

  async loginVerify(credential: AuthenticationResponseJSON, ip: string): Promise<{ sessionToken: string; address: string }> {
    this.d.limiter.enforce(`passkey:ip:${clientKey(ip)}`, this.d.config.rateLimits.passkeyPerIpPerHour, HOUR);
    const challenge = challengeFromClientData(credential.response.clientDataJSON);
    if (challenge === null || this.loginChallenges.take(challenge) === undefined) {
      throw new ApiError('PASSKEY_FAILED', 'unknown or expired challenge, request login options again');
    }
    const stored = this.d.db.credentials.get(credential.id);
    if (stored === undefined) throw new ApiError('PASSKEY_FAILED', 'unknown passkey');
    let verified;
    try {
      verified = await verifyAuthenticationResponse({
        response: credential,
        expectedChallenge: challenge,
        expectedOrigin: this.d.config.origins,
        expectedRPID: this.d.config.rpId,
        requireUserVerification: true,
        credential: {
          id: stored.id,
          publicKey: new Uint8Array(Buffer.from(stored.publicKey, 'base64url')),
          counter: stored.counter,
          transports: stored.transports,
        },
      });
    } catch (e) {
      throw new ApiError('PASSKEY_FAILED', `passkey verification failed: ${(e as Error).message}`.slice(0, 300));
    }
    if (!verified.verified) throw new ApiError('PASSKEY_FAILED', 'passkey verification failed');
    stored.counter = verified.authenticationInfo.newCounter;
    stored.lastUsedMs = this.d.now();
    this.d.db.changed();
    const sessionToken = randomBytes(32).toString('base64url');
    if (!this.sessions.set(tokenKey(sessionToken), { address: stored.address, credentialId: stored.id }, SESSION_TTL_MS)) {
      throw rateLimited(60);
    }
    return { sessionToken, address: stored.address };
  }

  /** address for a bearer session token, or null */
  sessionAddress(token: string): string | null {
    return this.sessions.get(tokenKey(token))?.address ?? null;
  }
}

function challengeFromClientData(clientDataJSON: string): string | null {
  try {
    const parsed = JSON.parse(Buffer.from(clientDataJSON, 'base64url').toString('utf8')) as { challenge?: unknown };
    return typeof parsed.challenge === 'string' && parsed.challenge.length <= 512 ? parsed.challenge : null;
  } catch {
    return null;
  }
}
