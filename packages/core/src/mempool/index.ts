// OWNER: consensus agent. Deterministic, bounded transaction pool (isomorphic, no I/O).
// Used by the simulator; the node may use it too. The pool does not hold a state handle:
// the caller passes a `check` function (normally `(stx, pendingNonce) => checkTx(state, stx, {pendingNonce})`).
//
// Ordering: arrival order (FIFO), which is also nonce order per sender because a sender's
// next tx is only accepted with nonce == (its last pending nonce + 1) (or the account nonce
// when it has nothing pending).
import { txId as txIdOf } from '../encoding/ids.js';
import type { Address, CheckTxResult, Hash, SignedTx } from '../types.js';
import type { SubmitResult } from '../rpc/types.js';

/** Validate `stx` against committed state; `pendingNonce` = nonce expected after this sender's pending txs (undefined = account nonce). */
export type MempoolCheck = (stx: SignedTx, pendingNonce: number | undefined) => CheckTxResult;

export interface MempoolOptions {
  /** max txs in the pool (default 10,000) */
  maxTxs?: number;
  /** max pending txs per sender (default 64) */
  maxPerSender?: number;
}

export interface MempoolEntry {
  txId: Hash;
  stx: SignedTx;
  from: Address;
  nonce: number;
  /** arrival sequence number */
  seq: number;
}

export interface MempoolDrop {
  txId: Hash;
  code: string;
  message: string;
}

export class Mempool {
  readonly maxTxs: number;
  readonly maxPerSender: number;
  private entries = new Map<Hash, MempoolEntry>();
  private bySender = new Map<Address, MempoolEntry[]>();
  private seq = 0;

  constructor(opts: MempoolOptions = {}) {
    this.maxTxs = opts.maxTxs ?? 10_000;
    this.maxPerSender = opts.maxPerSender ?? 64;
    if (!Number.isSafeInteger(this.maxTxs) || this.maxTxs < 1) throw new Error('maxTxs must be >= 1');
    if (!Number.isSafeInteger(this.maxPerSender) || this.maxPerSender < 1) throw new Error('maxPerSender must be >= 1');
  }

  get size(): number {
    return this.entries.size;
  }

  has(txId: Hash): boolean {
    return this.entries.has(txId);
  }

  /** nonce the next tx from `from` must carry if it has pending txs, else undefined (= account nonce) */
  pendingNonce(from: Address): number | undefined {
    const list = this.bySender.get(from);
    const last = list?.[list.length - 1];
    return last ? last.nonce + 1 : undefined;
  }

  /** Validate and insert. Never throws. */
  add(stx: SignedTx, check: MempoolCheck): SubmitResult {
    let id: Hash;
    try {
      id = txIdOf(stx.tx);
    } catch (e) {
      return { accepted: false, txId: null, code: 'MALFORMED', message: `cannot encode tx: ${String(e)}` };
    }
    if (this.entries.has(id)) return { accepted: false, txId: id, code: 'DUPLICATE_TX', message: 'already in the mempool' };
    if (this.entries.size >= this.maxTxs) return { accepted: false, txId: id, code: 'MEMPOOL_FULL', message: 'mempool is full' };
    const from = stx.tx.from;
    const list = this.bySender.get(from);
    if (list && list.length >= this.maxPerSender) {
      return { accepted: false, txId: id, code: 'MEMPOOL_FULL', message: `too many pending txs from ${from}` };
    }
    let res: CheckTxResult;
    try {
      res = check(stx, this.pendingNonce(from));
    } catch (e) {
      return { accepted: false, txId: id, code: 'MALFORMED', message: String(e) };
    }
    if (!res.ok) return { accepted: false, txId: res.txId ?? id, code: res.code, message: res.message };
    this.insert(id, stx);
    return { accepted: true, txId: id };
  }

  private insert(id: Hash, stx: SignedTx): void {
    const e: MempoolEntry = { txId: id, stx, from: stx.tx.from, nonce: stx.tx.nonce, seq: this.seq++ };
    this.entries.set(id, e);
    const list = this.bySender.get(e.from);
    if (list) list.push(e);
    else this.bySender.set(e.from, [e]);
  }

  /** Up to `max` txs in arrival order (nonce order per sender). Does not remove them. */
  reap(max: number): SignedTx[] {
    const out: SignedTx[] = [];
    for (const e of this.entries.values()) {
      if (out.length >= max) break;
      out.push(e.stx);
    }
    return out;
  }

  /** All entries in arrival order. */
  list(): MempoolEntry[] {
    return [...this.entries.values()];
  }

  /** Remove txs that were included in a committed block. */
  removeIncluded(txs: readonly SignedTx[]): void {
    let touched = false;
    for (const stx of txs) {
      let id: Hash;
      try {
        id = txIdOf(stx.tx);
      } catch {
        continue;
      }
      if (this.entries.delete(id)) touched = true;
    }
    if (touched) this.rebuildSenders();
  }

  /**
   * Re-validate every pending tx against the new committed state (call after each commit).
   * Txs that became invalid (nonce used, expired, ...) are dropped, and with them any later
   * txs of the same sender whose nonce chain broke. Returns what was dropped.
   */
  recheck(check: MempoolCheck): MempoolDrop[] {
    const old = [...this.entries.values()];
    this.entries.clear();
    this.bySender.clear();
    const dropped: MempoolDrop[] = [];
    for (const e of old) {
      let res: CheckTxResult;
      try {
        res = check(e.stx, this.pendingNonce(e.from));
      } catch (err) {
        res = { ok: false, txId: e.txId, code: 'MALFORMED', message: String(err) };
      }
      if (res.ok) {
        this.entries.set(e.txId, e);
        const list = this.bySender.get(e.from);
        if (list) list.push(e);
        else this.bySender.set(e.from, [e]);
      } else {
        dropped.push({ txId: e.txId, code: res.code, message: res.message });
      }
    }
    return dropped;
  }

  clear(): void {
    this.entries.clear();
    this.bySender.clear();
  }

  private rebuildSenders(): void {
    this.bySender.clear();
    for (const e of this.entries.values()) {
      const list = this.bySender.get(e.from);
      if (list) list.push(e);
      else this.bySender.set(e.from, [e]);
    }
  }
}
