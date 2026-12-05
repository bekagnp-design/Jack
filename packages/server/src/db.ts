// Small persistent store for the off-chain service: typed Map collections saved as one JSON file
// (atomic write: temp file + rename, mode 0600). Good enough for the prototype (single process,
// thousands of records); swap for SQLite/Postgres behind the same methods later.
// Privacy: no raw phone numbers are ever stored, only phoneHash (peppered HMAC).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { ModerationVerdict } from './moderation/provider.js';

export interface AttestationRecord {
  pubKey: string;
  address: string;
  height: number;
  atMs: number;
}

export interface PhoneRecord {
  phoneHash: string;
  /** WebAuthn user handle (random, base64url) */
  userId: string;
  createdAtMs: number;
  /** wallet keys this phone was attested for (chain enforces one registration per phoneHash) */
  attestations: AttestationRecord[];
}

export interface CredentialRecord {
  /** base64url credential id */
  id: string;
  /** base64url COSE public key */
  publicKey: string;
  counter: number;
  transports: string[];
  phoneHash: string;
  address: string;
  createdAtMs: number;
  lastUsedMs: number;
}

export interface MediaMeta {
  contentHash: string;
  size: number;
  mediaType: 'image' | 'video' | 'text';
  mime: string;
  uploadedBy: string;
  createdAtMs: number;
  moderation: ModerationVerdict;
  /** post ids (on chain) that reference this file */
  posts: string[];
  /** deleted after a "removed" moderation outcome */
  removed: boolean;
  /** videos: caption set by the uploader (PUT /v1/media/:hash/meta, once, before a post uses the file) */
  caption?: string;
  /** videos: duration read from the file (moov/mvhd) at upload; older records: what the uploader reported (ms) */
  durationMs?: number;
  /** videos: SHA-256 of the first-frame JPEG in the media store */
  posterHash?: string;
  /**
   * videos: the uploader's signature over (contentHash, caption, posterHash) (core videoMetaSigningBytes). Clients
   * show the caption / poster only when it verifies against the post's author.
   */
  metaSig?: { pubKey: string; sig: string };
}

export interface BackupRecord {
  address: string;
  ciphertext: string;
  nonce: string;
  kdf: 'webauthn-prf-v1';
  updatedAtMs: number;
}

export interface ReportRecord {
  id: string;
  postId: string;
  reason: string;
  details: string | null;
  reporter: string;
  createdAtMs: number;
}

export interface OracleFlagRecord {
  postId: string;
  contentHash: string;
  status: 'pending' | 'submitted' | 'confirmed' | 'skipped';
  txId: string | null;
  nonce: number | null;
  expiry: number | null;
  reason: string;
  score: number;
  note: string | null;
  updatedAtMs: number;
}

export interface OracleState {
  lastScannedHeight: number;
  /** removed cases whose media was already deleted */
  processedRemovedCases: string[];
}

interface DbFile {
  version: 1;
  phones: Record<string, PhoneRecord>;
  credentials: Record<string, CredentialRecord>;
  media: Record<string, MediaMeta>;
  backups: Record<string, BackupRecord>;
  reports: ReportRecord[];
  oracleFlags: Record<string, OracleFlagRecord>;
  oracle: OracleState;
}

export const MAX_REPORTS_KEPT = 50_000;
const MAX_PROCESSED_CASES = 10_000;

export class Db {
  readonly phones = new Map<string, PhoneRecord>();
  readonly credentials = new Map<string, CredentialRecord>();
  readonly media = new Map<string, MediaMeta>();
  readonly backups = new Map<string, BackupRecord>();
  readonly oracleFlags = new Map<string, OracleFlagRecord>();
  reports: ReportRecord[] = [];
  oracle: OracleState = { lastScannedHeight: 0, processedRemovedCases: [] };

  private dirty = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** path null = memory only */
  constructor(private readonly path: string | null) {
    if (path !== null && existsSync(path)) this.load(path);
  }

  private load(path: string): void {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<DbFile>;
    if (raw.version !== 1) throw new Error(`${path}: unsupported db version`);
    const fill = <T>(m: Map<string, T>, rec: Record<string, T> | undefined) => {
      for (const [k, v] of Object.entries(rec ?? {})) m.set(k, v);
    };
    fill(this.phones, raw.phones);
    fill(this.credentials, raw.credentials);
    fill(this.media, raw.media);
    fill(this.backups, raw.backups);
    fill(this.oracleFlags, raw.oracleFlags);
    this.reports = Array.isArray(raw.reports) ? raw.reports : [];
    if (raw.oracle) this.oracle = raw.oracle;
  }

  addReport(r: ReportRecord): void {
    this.reports.push(r);
    if (this.reports.length > MAX_REPORTS_KEPT) this.reports.splice(0, this.reports.length - MAX_REPORTS_KEPT);
    this.changed();
  }

  markCaseProcessed(caseId: string): void {
    this.oracle.processedRemovedCases.push(caseId);
    if (this.oracle.processedRemovedCases.length > MAX_PROCESSED_CASES) {
      this.oracle.processedRemovedCases.splice(0, this.oracle.processedRemovedCases.length - MAX_PROCESSED_CASES);
    }
    this.changed();
  }

  /** schedule a save (debounced 200 ms) */
  changed(): void {
    if (this.path === null) return;
    this.dirty = true;
    if (this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.flush();
      }, 200);
      this.timer.unref?.();
    }
  }

  flush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.path === null || !this.dirty) return;
    const file: DbFile = {
      version: 1,
      phones: Object.fromEntries(this.phones),
      credentials: Object.fromEntries(this.credentials),
      media: Object.fromEntries(this.media),
      backups: Object.fromEntries(this.backups),
      reports: this.reports,
      oracleFlags: Object.fromEntries(this.oracleFlags),
      oracle: this.oracle,
    };
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const tmp = `${this.path}.tmp`;
    writeFileSync(tmp, JSON.stringify(file), { mode: 0o600 });
    renameSync(tmp, this.path);
    this.dirty = false;
  }
}
