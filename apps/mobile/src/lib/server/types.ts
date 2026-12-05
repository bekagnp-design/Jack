// Off-chain server API (docs/API.md section 2), implemented by the HTTP client (REAL mode) and by the
// in-process mock server (DEMO mode).
import type { Jsonify, KeyPair, MediaType, RegistrationAttestation, ReportReason } from '@ste/core';

export class ServerError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ServerError';
  }
}

export interface ServerConfig {
  chainId: string;
  rpcUrl: string;
  wsUrl: string;
  registrarPubKey: string;
  oraclePubKey: string;
  maxUploadBytes: number;
  acceptedTypes: string[];
  devMode: boolean;
}

export interface OtpStart {
  requestId: string;
  expiresInSec: number;
  /** only from dev servers / demo mode */
  devCode?: string;
}

export interface OtpVerify {
  verificationToken: string;
  phoneHash: string;
  alreadyRegistered: boolean;
}

export interface AttestationResult {
  attestation: Jsonify<RegistrationAttestation>;
  address: string;
}

export interface ModerationVerdict {
  flagged: boolean;
  score: number;
  labels: string[];
}

export interface UploadResult {
  mediaRef: string;
  contentHash: string;
  size: number;
  mediaType: MediaType;
  mime: string;
  moderation: ModerationVerdict;
}

export interface ModerationRules {
  version: number;
  rulesHash: string;
  text: { ka: string; en: string };
}

/** Marker credential the DEMO registrar accepts instead of a WebAuthn response. Never accepted by a real server. */
export const DEMO_PASSKEY_BYPASS = { type: 'ste-demo-bypass', note: 'DEMO MODE ONLY — no real passkey' } as const;

export interface ServerApi {
  readonly kind: 'http' | 'mock';
  config(): Promise<ServerConfig>;
  otpStart(phone: string): Promise<OtpStart>;
  otpVerify(requestId: string, code: string): Promise<OtpVerify>;
  /** WebAuthn PublicKeyCredentialCreationOptionsJSON */
  passkeyRegisterOptions(verificationToken: string): Promise<Record<string, unknown>>;
  passkeyRegisterVerify(verificationToken: string, credential: unknown, walletPubKey: string): Promise<AttestationResult>;
  /** signed request (wallet key), account must be registered on chain */
  uploadMedia(keys: KeyPair, bytes: Uint8Array, mime: string): Promise<UploadResult>;
  /** raw bytes of a stored file (caller verifies SHA-256 == contentHash) */
  fetchMedia(contentHash: string): Promise<{ bytes: Uint8Array; mime: string } | null>;
  /** URL usable directly by <video>/<img> (unverified) */
  mediaUrl(contentHash: string): string | null;
  report(keys: KeyPair, postId: string, reason: ReportReason, details?: string): Promise<void>;
  moderationRules(): Promise<ModerationRules>;
}
