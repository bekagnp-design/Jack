// Server configuration from environment variables (see packages/server/.env.example).
// No secrets have defaults here: keys and the phone pepper come from env or from gitignored files
// under the data dir that are generated on first start (DEV ONLY when generated).
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export const SERVER_VERSION = '0.1.0';

export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'text/plain'] as const;
export type AcceptedMime = (typeof ACCEPTED_TYPES)[number];

export interface UploadLimits {
  imageBytes: number;
  videoBytes: number;
  textBytes: number;
  /** max decoded image pixels (decompression-bomb guard) */
  maxImagePixels: number;
  /** longest side after re-encode */
  maxImageSide: number;
}

export interface RateLimitConfig {
  /** every request, per IP per minute */
  globalPerIpPerMin: number;
  otpStartPerPhonePerHour: number;
  otpStartPerIpPerHour: number;
  otpVerifyPerIpPerHour: number;
  otpMaxAttempts: number;
  passkeyPerIpPerHour: number;
  uploadsPerAccountPerHour: number;
  reportsPerAccountPerHour: number;
  /** max wallet keys ever attested for one phone (re-install before the register tx landed, ...) */
  maxAttestationsPerPhone: number;
}

export interface ServerConfig {
  devMode: boolean;
  host: string;
  port: number;
  /**
   * X-Forwarded-For trust. false = use the socket address. A number = trust exactly that many
   * reverse-proxy hops (the client IP is the address that many entries from the right, so a
   * spoofed left-most entry is ignored). A list = trust only these proxy addresses / CIDRs.
   * Never `true` (that would take the attacker-controlled left-most entry).
   */
  trustProxy: false | number | string[];
  dataDir: string;
  /** null = in-memory only (tests) */
  persist: boolean;
  rpcUrl: string;
  wsUrl: string;
  /** expected chain id; null = take whatever the node reports */
  chainId: string | null;
  /** WebAuthn relying party */
  rpId: string;
  rpName: string;
  /** WebAuthn expected origins (web origins and android:apk-key-hash:... values) */
  origins: string[];
  /** CORS allow-list; ['*'] = any (dev only) */
  corsOrigins: string[];
  limits: UploadLimits;
  rateLimits: RateLimitConfig;
  /** AI score >= this flags the upload and makes the oracle submit moderation_flag */
  flagThreshold: number;
  anthropicApiKey: string | null;
  moderationModel: string;
  rulesPath: string;
  oraclePollMs: number;
  /** unreferenced uploads are deleted after this */
  unreferencedTtlMs: number;
  /** hex secrets from env (else files in dataDir/keys) */
  registrarKeyHex: string | null;
  oracleKeyHex: string | null;
  phonePepperHex: string | null;
  /** optional file with one SHA-256 hex per line: exact-match deny list for uploads */
  denyHashesPath: string | null;
}

export const DEFAULT_RULES_PATH = fileURLToPath(new URL('../../../docs/MODERATION_RULES.md', import.meta.url));

export function defaultLimits(): UploadLimits {
  return {
    imageBytes: 10 * 1024 * 1024,
    videoBytes: 50 * 1024 * 1024,
    textBytes: 4 * 1024,
    maxImagePixels: 40_000_000,
    maxImageSide: 4096,
  };
}

export function defaultRateLimits(): RateLimitConfig {
  return {
    globalPerIpPerMin: 600,
    otpStartPerPhonePerHour: 3,
    otpStartPerIpPerHour: 10,
    otpVerifyPerIpPerHour: 30,
    otpMaxAttempts: 5,
    passkeyPerIpPerHour: 60,
    uploadsPerAccountPerHour: 30,
    reportsPerAccountPerHour: 20,
    maxAttestationsPerPhone: 3,
  };
}

/** Config for tests / embedding: dev mode, in-memory, everything overridable. */
export function testConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    devMode: true,
    host: '127.0.0.1',
    port: 0,
    trustProxy: false,
    dataDir: '.data/server-test',
    persist: false,
    rpcUrl: 'http://127.0.0.1:8000/rpc',
    wsUrl: 'ws://127.0.0.1:8000/ws',
    chainId: null,
    rpId: 'localhost',
    rpName: 'Scroll to Earn',
    origins: ['http://localhost:8081'],
    corsOrigins: ['*'],
    limits: defaultLimits(),
    rateLimits: defaultRateLimits(),
    flagThreshold: 70,
    anthropicApiKey: null,
    moderationModel: 'claude-opus-5-5',
    rulesPath: DEFAULT_RULES_PATH,
    oraclePollMs: 2000,
    unreferencedTtlMs: 24 * 3600 * 1000,
    registrarKeyHex: null,
    oracleKeyHex: null,
    phonePepperHex: null,
    denyHashesPath: null,
    ...overrides,
  };
}

const boolStr = z
  .enum(['1', '0', 'true', 'false', 'yes', 'no'])
  .transform((v) => v === '1' || v === 'true' || v === 'yes');
const list = z.string().transform((s) =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x.length > 0),
);
const hex32 = z.string().regex(/^[0-9a-f]{64}$/, 'must be 64 lowercase hex chars');

const EnvSchema = z.object({
  NODE_ENV: z.string().optional(),
  STE_DEV_MODE: boolStr.optional(),
  HOST: z.string().min(1).optional(),
  PORT: z.coerce.number().int().min(0).max(65535).optional(),
  STE_TRUST_PROXY: boolStr.optional(),
  STE_TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(10).optional(),
  STE_TRUST_PROXY_IPS: list.optional(),
  STE_DATA_DIR: z.string().min(1).optional(),
  STE_RPC_URL: z.url().optional(),
  STE_WS_URL: z.string().min(1).optional(),
  STE_CHAIN_ID: z.string().regex(/^[a-z0-9-]{1,32}$/).optional(),
  STE_RP_ID: z.string().min(1).max(253).optional(),
  STE_RP_NAME: z.string().min(1).max(64).optional(),
  STE_WEBAUTHN_ORIGINS: list.optional(),
  STE_CORS_ORIGINS: list.optional(),
  STE_FLAG_THRESHOLD: z.coerce.number().int().min(1).max(100).optional(),
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  STE_MODERATION_MODEL: z.string().min(1).max(100).optional(),
  STE_RULES_PATH: z.string().min(1).optional(),
  STE_ORACLE_POLL_MS: z.coerce.number().int().min(100).max(600_000).optional(),
  STE_REGISTRAR_KEY: hex32.optional(),
  STE_ORACLE_KEY: hex32.optional(),
  STE_PHONE_PEPPER: hex32.optional(),
  STE_DENY_HASHES_PATH: z.string().min(1).optional(),
});

/** Parse process.env (or a given env object). Throws a readable error on bad values. */
export function loadConfig(env: Record<string, string | undefined> = process.env): ServerConfig {
  // empty strings mean "unset"
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v !== '') clean[k] = v;
  const parsed = EnvSchema.safeParse(clean);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`invalid server environment: ${msg}`);
  }
  const e = parsed.data;
  // dev mode is opt-in only: a missing NODE_ENV must never switch on dev codes, generated keys or
  // the console SMS provider on a real deployment
  const devMode = e.STE_DEV_MODE ?? false;
  if (devMode && e.NODE_ENV === 'production') throw new Error('STE_DEV_MODE=1 is not allowed with NODE_ENV=production');
  let trustProxy: false | number | string[] = false;
  if (e.STE_TRUST_PROXY_HOPS !== undefined && e.STE_TRUST_PROXY_IPS !== undefined) {
    throw new Error('set only one of STE_TRUST_PROXY_HOPS and STE_TRUST_PROXY_IPS');
  }
  if (e.STE_TRUST_PROXY_HOPS !== undefined) trustProxy = e.STE_TRUST_PROXY_HOPS === 0 ? false : e.STE_TRUST_PROXY_HOPS;
  else if (e.STE_TRUST_PROXY_IPS !== undefined) trustProxy = e.STE_TRUST_PROXY_IPS;
  else if (e.STE_TRUST_PROXY === true) {
    // a blanket "trust X-Forwarded-For" lets any client pick its own IP (and dodge every per-IP limit)
    if (!devMode) throw new Error('STE_TRUST_PROXY=1 is not allowed outside dev mode: set STE_TRUST_PROXY_HOPS (number of proxies) or STE_TRUST_PROXY_IPS');
    trustProxy = 1;
  }
  const corsOrigins = e.STE_CORS_ORIGINS ?? (devMode ? ['*'] : []);
  if (!devMode && corsOrigins.includes('*')) throw new Error('STE_CORS_ORIGINS=* is not allowed outside dev mode');
  const rpId = e.STE_RP_ID ?? 'localhost';
  const origins = e.STE_WEBAUTHN_ORIGINS ?? (devMode ? ['http://localhost:8081', 'http://localhost:8787'] : []);
  if (origins.length === 0) throw new Error('STE_WEBAUTHN_ORIGINS is required outside dev mode');
  return testConfig({
    devMode,
    host: e.HOST ?? '127.0.0.1',
    port: e.PORT ?? 8787,
    trustProxy,
    dataDir: e.STE_DATA_DIR ?? '.data/server',
    persist: true,
    rpcUrl: e.STE_RPC_URL ?? 'http://127.0.0.1:8000/rpc',
    wsUrl: e.STE_WS_URL ?? 'ws://127.0.0.1:8000/ws',
    chainId: e.STE_CHAIN_ID ?? null,
    rpId,
    rpName: e.STE_RP_NAME ?? 'Scroll to Earn',
    origins,
    corsOrigins,
    flagThreshold: e.STE_FLAG_THRESHOLD ?? 70,
    anthropicApiKey: e.ANTHROPIC_API_KEY ?? null,
    moderationModel: e.STE_MODERATION_MODEL ?? 'claude-opus-5-5',
    rulesPath: e.STE_RULES_PATH ?? DEFAULT_RULES_PATH,
    oraclePollMs: e.STE_ORACLE_POLL_MS ?? 2000,
    registrarKeyHex: e.STE_REGISTRAR_KEY ?? null,
    oracleKeyHex: e.STE_ORACLE_KEY ?? null,
    phonePepperHex: e.STE_PHONE_PEPPER ?? null,
    denyHashesPath: e.STE_DENY_HASHES_PATH ?? null,
  });
}
