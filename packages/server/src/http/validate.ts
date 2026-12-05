// zod request schemas (docs/API.md section 2). Every object is strict: unknown keys are rejected.
import { z } from 'zod';
import { REPORT_REASONS } from '@ste/core';
import { badRequest } from '../errors.js';

const b64url = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9_-]+$/, 'must be base64url');
const b64 = (max: number) => z.string().min(1).max(max).regex(/^[A-Za-z0-9+/]+={0,2}$/, 'must be base64');
export const hex64 = z.string().regex(/^[0-9a-f]{64}$/, 'must be 64 lowercase hex chars');

export const OtpStartBody = z.strictObject({ phone: z.string().min(8).max(32) });
export const OtpVerifyBody = z.strictObject({
  requestId: z.uuid(),
  code: z.string().regex(/^[0-9]{6}$/, 'must be 6 digits'),
});
export const VerificationTokenBody = z.strictObject({ verificationToken: b64url(128) });

const transports = z.array(z.enum(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb'])).max(8);
const clientExtensionResults = z.record(z.string(), z.unknown()).refine((o) => Object.keys(o).length <= 16, 'too many extensions');

export const RegistrationCredential = z.strictObject({
  id: b64url(1024),
  rawId: b64url(1024),
  type: z.literal('public-key'),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  clientExtensionResults,
  response: z.strictObject({
    clientDataJSON: b64url(8192),
    attestationObject: b64url(32768),
    authenticatorData: b64url(8192).optional(),
    transports: transports.optional(),
    publicKeyAlgorithm: z.number().int().optional(),
    publicKey: b64url(8192).optional(),
  }),
});

export const AuthenticationCredential = z.strictObject({
  id: b64url(1024),
  rawId: b64url(1024),
  type: z.literal('public-key'),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  clientExtensionResults,
  response: z.strictObject({
    clientDataJSON: b64url(8192),
    authenticatorData: b64url(8192),
    signature: b64url(1024),
    userHandle: b64url(1024).optional(),
  }),
});

export const RegisterVerifyBody = z.strictObject({
  verificationToken: b64url(128),
  credential: RegistrationCredential,
  walletPubKey: hex64,
});
export const LoginOptionsBody = z.strictObject({});
export const LoginVerifyBody = z.strictObject({ credential: AuthenticationCredential });

export const BackupBody = z.strictObject({
  ciphertext: b64(16_384),
  nonce: b64(64),
  kdf: z.literal('webauthn-prf-v1'),
});

export const ReportBody = z.strictObject({
  postId: hex64,
  reason: z.enum(REPORT_REASONS),
  details: z.string().max(500).optional(),
});

export const CasesQuery = z.strictObject({
  status: z.enum(['open', 'kept', 'removed']).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

/** Parse or throw 400 BAD_REQUEST with details.field = first failing path. */
export function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value ?? {});
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  const field = issue && issue.path.length > 0 ? issue.path.join('.') : 'body';
  throw badRequest(`${field}: ${issue?.message ?? 'invalid'}`, field);
}

/**
 * PUT /v1/media/:hash/meta: what an uploader stores with its video (caption rules are checked by the service). `sig`
 * (the uploader's signature over contentHash, caption and poster SHA-256) is required with a caption or a poster.
 * An empty body changes nothing.
 */
export const VideoMetaBody = z.strictObject({
  caption: z.string().max(600).optional(),
  durationMs: z.number().int().min(1).max(60_600).optional(),
  poster: b64(56_000).optional(),
  sig: z.string().regex(/^[0-9a-f]{128}$/, 'must be 128 lowercase hex chars').optional(),
});
