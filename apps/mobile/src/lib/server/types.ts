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

/** what an uploader stores with its video (signed, before a post uses the file) */
export interface MediaMetaInput {
  caption?: string;
  /** JPEG first-frame poster, at most POSTER_MAX_BYTES */
  poster?: Uint8Array;
  durationMs?: number;
}

/** an uploader's signature over its video's description (core videoMetaSigningBytes) */
export interface MetaSig {
  pubKey: string;
  sig: string;
}

/** caption / poster / duration of a stored file (GET /v1/media/:hash/meta), checked by the client */
export interface MediaInfoWire {
  /** only a description whose signature verified (see signer); otherwise null */
  caption: Caption | null;
  /** URI an <Image> can load: the verified poster bytes as a data: URI */
  posterUri: string | null;
  durationMs: number | null;
  /** address whose signature over (contentHash, caption, poster SHA-256) verified; null: nothing described */
  signer: string | null;
  /** DEMO only: id of the bundled clip a demo bot posted */
  clip?: string;
}

/** what the server says after storing a description (the moderation verdict of the file, caption and poster included) */
export interface MediaMetaResult {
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
  /** signed; only the uploader, before any post references the file (a later call replaces the description) */
  setMediaMeta(keys: KeyPair, contentHash: string, meta: MediaMetaInput): Promise<MediaMetaResult>;
  /** caption / poster / duration; null when the file is unknown */
  mediaInfo(contentHash: string): Promise<MediaInfoWire | null>;
  report(keys: KeyPair, postId: string, reason: ReportReason, details?: string): Promise<void>;
  moderationRules(): Promise<ModerationRules>;
}
