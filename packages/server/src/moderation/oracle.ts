// Moderation oracle: watches committed blocks for `post` txs, links them to uploaded media
// (checking the on-chain contentHash/size against the stored file), and when the AI flagged the
// file, submits a `moderation_flag` tx signed with the oracle key (pubkey in genesis
// `moderationOracles`). It also deletes files whose case ended "removed".
import {
  addressFromPubKey,
  parseSignedTx,
  signTx,
  txId as txIdOf,
  type ModerationFlagTx,
  type ReportReason,
} from '@ste/core';
import type { ChainClient } from '../chain/client.js';
import { ApiError } from '../errors.js';
import type { Db, OracleFlagRecord } from '../db.js';
import type { ServerKeys } from '../keys.js';
import type { MediaService } from '../media/service.js';
import { isReportReason } from './provider.js';

export interface OracleLog {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

export interface OracleTickResult {
  scannedTo: number;
  posts: number;
  submitted: number;
  confirmed: number;
  removedMedia: number;
}

const MAX_BLOCKS_PER_TICK = 200;
/**
 * Results that mean "never retry". CASE_CLOSED: the community kept the post after an earlier
 * oracle flag. NOT final: CASE_EXISTS (another oracle case is open right now; the chain escalates
 * open REPORT cases instead, so reports can no longer pre-empt the AI) and RATE_LIMITED.
 */
const FINAL_CODES = new Set(['CASE_CLOSED', 'POST_HIDDEN', 'UNKNOWN_POST', 'NOT_ORACLE', 'MALFORMED', 'BAD_CHAIN_ID']);
/** codes that keep the flag pending and are retried after RETRY_LATER_MS without blocking the queue */
const RETRY_LATER_CODES = new Set(['CASE_EXISTS', 'RATE_LIMITED']);
export const RETRY_LATER_MS = 60_000;

export class ModerationOracle {
  private running = false;
  /** block scans run one at a time (the periodic tick and an uploader's catch-up) */
  private scanLock: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval> | null = null;
  readonly address: string;

  constructor(
    private readonly chain: ChainClient,
    private readonly db: Db,
    private readonly media: MediaService,
    private readonly keys: ServerKeys,
    private readonly now: () => number,
    private readonly log: OracleLog,
  ) {
    this.address = addressFromPubKey(keys.oracle.pubKey);
  }

  start(intervalMs: number): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => {
      this.tick().catch((e: unknown) => this.log.warn({ err: (e as Error).message }, 'oracle tick failed'));
    }, intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  /** One pass. Safe to call concurrently (a second call while running is a no-op). */
  async tick(): Promise<OracleTickResult> {
    const res: OracleTickResult = { scannedTo: this.db.oracle.lastScannedHeight, posts: 0, submitted: 0, confirmed: 0, removedMedia: 0 };
    if (this.running) return res;
    this.running = true;
    try {
      const info = await this.chain.chainInfo();
      await this.locked(() => this.scanBlocks(info.height, res));
      await this.processFlags(info.height, info.params.maxTxLifetimeBlocks, info.chainId, res);
      await this.processRemoved(res);
      res.scannedTo = this.db.oracle.lastScannedHeight;
      return res;
    } finally {
      this.running = false;
    }
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.scanLock.then(fn);
    this.scanLock = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  /**
   * Link every post committed up to the chain tip now and tell whether one uses `contentHash`. Throws
   * CHAIN_UNAVAILABLE when the chain cannot be read up to its tip (callers fail closed).
   */
  async isPosted(contentHash: string): Promise<boolean> {
    let tip: number;
    try {
      tip = (await this.chain.chainInfo()).height;
    } catch {
      throw new ApiError('CHAIN_UNAVAILABLE', 'chain node unreachable');
    }
    await this.locked(async () => {
      const res: OracleTickResult = { scannedTo: 0, posts: 0, submitted: 0, confirmed: 0, removedMedia: 0 };
      for (let i = 0; i < 100 && this.db.oracle.lastScannedHeight < tip; i++) {
        const before = this.db.oracle.lastScannedHeight;
        try {
          await this.scanBlocks(tip, res);
        } catch {
          throw new ApiError('CHAIN_UNAVAILABLE', 'chain node unreachable');
        }
        if (this.db.oracle.lastScannedHeight === before) break;
      }
    });
    if (this.db.oracle.lastScannedHeight < tip) throw new ApiError('CHAIN_UNAVAILABLE', 'chain blocks not available yet');
    return (this.media.getMeta(contentHash)?.posts.length ?? 0) > 0;
  }

  private async scanBlocks(tip: number, res: OracleTickResult): Promise<void> {
    const until = Math.min(tip, this.db.oracle.lastScannedHeight + MAX_BLOCKS_PER_TICK);
    for (let h = this.db.oracle.lastScannedHeight + 1; h <= until; h++) {
      const block = await this.chain.getBlock(h);
      if (block === null) break; // node pruned or not yet available
      for (const raw of block.txs) {
        let stx;
        try {
          stx = parseSignedTx(raw);
        } catch {
          this.log.warn({ height: h }, 'unparsable tx in block');
          continue;
        }
        if (stx.tx.type !== 'post') continue;
        res.posts++;
        const tx = stx.tx;
        const postId = txIdOf(tx);
        if (!tx.mediaRef.startsWith('srv:')) continue;
        const link = this.media.linkPost(tx.contentHash, postId, tx.size, tx.mediaType);
        if (link !== 'linked') this.log.warn({ postId, contentHash: tx.contentHash, link }, 'post does not match stored media');
        const meta = this.media.getMeta(tx.contentHash);
        if (meta?.moderation.flagged === true && !this.db.oracleFlags.has(postId)) {
          const top = meta.moderation.labels[0];
          const reason: ReportReason = isReportReason(top) ? top : 'other';
          this.db.oracleFlags.set(postId, {
            postId,
            contentHash: tx.contentHash,
            status: 'pending',
            txId: null,
            nonce: null,
            expiry: null,
            reason,
            score: Math.min(100, Math.max(0, Math.round(meta.moderation.score))),
            note: null,
            updatedAtMs: this.now(),
          });
        }
      }
      this.db.oracle.lastScannedHeight = h;
      this.db.changed();
    }
  }

  private async processFlags(height: number, lifetime: number, chainId: string, res: OracleTickResult): Promise<void> {
    const open = [...this.db.oracleFlags.values()].filter((f) => f.status === 'pending' || f.status === 'submitted');
    if (open.length === 0) return;
    for (const f of open) {
      if (f.status !== 'submitted' || f.txId === null) continue;
      if ((await this.chain.getTx(f.txId)) !== null) {
        this.setFlag(f, { status: 'confirmed' });
        res.confirmed++;
      } else if (f.expiry !== null && height > f.expiry) {
        this.setFlag(f, { status: 'pending', txId: null, nonce: null, expiry: null, note: 'expired, resubmitting' });
      }
    }
    const now = this.now();
    const pending = open
      .filter((f) => f.status === 'pending' && !(f.note !== null && RETRY_LATER_CODES.has(f.note.split(':')[0] ?? '') && now - f.updatedAtMs < RETRY_LATER_MS))
      .slice(0, 50);
    if (pending.length === 0) return;
    const account = await this.chain.getAccount(this.address);
    let nonce = account.nonce;
    for (const f of this.db.oracleFlags.values()) {
      if (f.status === 'submitted' && f.nonce !== null && f.nonce >= nonce) nonce = f.nonce + 1;
    }
    for (const f of pending) {
      const tx: ModerationFlagTx = {
        type: 'moderation_flag',
        chainId,
        from: this.address,
        nonce,
        fee: 0n,
        expiry: height + lifetime,
        postId: f.postId,
        reason: f.reason as ReportReason,
        score: f.score,
      };
      const stx = signTx(tx, this.keys.oracle.privKey);
      const r = await this.chain.submitTx(stx);
      if (r.accepted) {
        this.setFlag(f, { status: 'submitted', txId: r.txId, nonce, expiry: tx.expiry, note: null });
        this.log.info({ postId: f.postId, txId: r.txId, reason: f.reason, score: f.score }, 'moderation_flag submitted');
        res.submitted++;
        nonce++;
      } else if (FINAL_CODES.has(r.code)) {
        this.setFlag(f, { status: 'skipped', note: `${r.code}: ${r.message}`.slice(0, 200) });
      } else if (RETRY_LATER_CODES.has(r.code)) {
        // stays pending; retried after RETRY_LATER_MS (the open case may close, the epoch may roll)
        this.setFlag(f, { note: `${r.code}: ${r.message}`.slice(0, 200) });
      } else {
        // BAD_NONCE, MEMPOOL_FULL, ...: retry next tick with a fresh nonce
        this.setFlag(f, { note: `${r.code}: ${r.message}`.slice(0, 200) });
        this.log.warn({ postId: f.postId, code: r.code }, 'moderation_flag rejected, will retry');
        break;
      }
    }
  }

  private setFlag(f: OracleFlagRecord, patch: Partial<OracleFlagRecord>): void {
    Object.assign(f, patch, { updatedAtMs: this.now() });
    this.db.changed();
  }

  private async processRemoved(res: OracleTickResult): Promise<void> {
    const done = new Set(this.db.oracle.processedRemovedCases);
    const cases = await this.chain.listCases('removed', 100);
    for (const c of cases) {
      if (done.has(c.id)) continue;
      const post = await this.chain.getPost(c.postId);
      if (post !== null && post.mediaRef === `srv:${post.contentHash}`) {
        await this.media.remove(post.contentHash);
        res.removedMedia++;
        this.log.info({ caseId: c.id, contentHash: post.contentHash }, 'media removed after moderation vote');
      }
      this.db.markCaseProcessed(c.id);
    }
  }
}
