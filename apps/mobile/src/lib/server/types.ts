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
  /** per media type (real server; older servers only report maxUploadBytes) */
  uploadLimits?: { image: number; video: number; text: number };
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

/** a video's caption: what the uploader typed, or (DEMO clips) the bundled Georgian / English pair */
export type Caption = string | { ka: string; en: string };

/** what an uploader stores with its video (signed, once, before a post uses the file) */
export interface MediaMetaInput {
  caption?: string;
  /** JPEG first-frame poster, at most POSTER_MAX_BYTES */
  poster?: Uint8Array;
  durationMs?: number;
}

/** caption / poster / duration of a stored file (GET /v1/media/:hash/meta) */
export interface MediaInfoWire {
  caption: Caption | null;
  /** URI an <Image> can load (server URL, or a data: URI from the DEMO mock) */
  posterUri: string | null;
  durationMs: number | null;
  /** DEMO only: id of the bundled clip a demo bot posted */
  clip?: string;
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
  /** signed; only the uploader, once, before any post references the file */
  setMediaMeta(keys: KeyPair, contentHash: string, meta: MediaMetaInput): Promise<void>;
  /** caption / poster / duration; null when the file is unknown */
  mediaInfo(contentHash: string): Promise<MediaInfoWire | null>;
  report(keys: KeyPair, postId: string, reason: ReportReason, details?: string): Promise<void>;
  moderationRules(): Promise<ModerationRules>;
}
