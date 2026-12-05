// Node mempool: the core Mempool (checkTx validation, per-sender nonce chains, size caps) plus
//   - time-to-live eviction (a tx and the later txs of its sender leave after `ttlMs`),
//   - fair eviction when full: a new tx from a sender with few pending txs may evict the LAST
//     pending tx of the sender with the most pending txs (one spammer cannot lock everyone out),
//   - re-validation against every newly committed state.
import { checkTx, Mempool, type ChainState, type Hash, type MempoolDrop, type SignedTx, type SubmitResult } from '@ste/core';

export interface NodeMempoolOptions {
  maxTxs?: number;
  maxPerSender?: number;
  ttlMs?: number;
  now?: () => number;
}

export class NodeMempool {
  private readonly pool: Mempool;
  private readonly arrived = new Map<Hash, number>();
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(opts: NodeMempoolOptions = {}) {
    this.pool = new Mempool({ maxTxs: opts.maxTxs ?? 10_000, maxPerSender: opts.maxPerSender ?? 64 });
    this.ttlMs = opts.ttlMs ?? 10 * 60_000;
    this.now = opts.now ?? Date.now;
  }

  get size(): number {
    return this.pool.size;
  }

  has(txId: Hash): boolean {
    return this.pool.has(txId);
  }

  private check(state: ChainState) {
    return (stx: SignedTx, pendingNonce: number | undefined) => checkTx(state, stx, pendingNonce === undefined ? {} : { pendingNonce });
  }

  /** Validate against the committed state and insert. Never throws. */
  add(stx: SignedTx, state: ChainState): SubmitResult {
    let res = this.pool.add(stx, this.check(state));
    if (!res.accepted && res.code === 'MEMPOOL_FULL' && this.pool.size >= this.pool.maxTxs && this.evictForFairness(stx.tx.from)) {
      res = this.pool.add(stx, this.check(state));
    }
    if (res.accepted) this.arrived.set(res.txId, this.now());
    return res;
  }

  /** evict the newest tx of the biggest sender if it has clearly more pending than `from` */
  private evictForFairness(from: string): boolean {
    const counts = new Map<string, number>();
    for (const e of this.pool.list()) counts.set(e.from, (counts.get(e.from) ?? 0) + 1);
    let top: string | null = null;
    let topCount = 0;
    for (const [addr, c] of counts) if (c > topCount) [top, topCount] = [addr, c];
    if (top === null || top === from || topCount <= (counts.get(from) ?? 0) + 1) return false;
    const victim = this.pool.list().filter((e) => e.from === top).pop();
    if (!victim) return false;
    this.pool.removeIncluded([victim.stx]);
    this.arrived.delete(victim.txId);
    return true;
  }

  reap(max: number): SignedTx[] {
    return this.pool.reap(max);
  }

  list(): SignedTx[] {
    return this.pool.list().map((e) => e.stx);
  }

  /** after a commit: drop included txs, evict expired ones, re-validate the rest */
  afterCommit(included: readonly SignedTx[], state: ChainState): MempoolDrop[] {
    this.pool.removeIncluded(included);
    const t = this.now();
    const expired = this.pool.list().filter((e) => t - (this.arrived.get(e.txId) ?? t) > this.ttlMs);
    if (expired.length) this.pool.removeIncluded(expired.map((e) => e.stx));
    const dropped = this.pool.recheck(this.check(state));
    const live = new Set(this.pool.list().map((e) => e.txId));
    for (const id of [...this.arrived.keys()]) if (!live.has(id)) this.arrived.delete(id);
    return [...expired.map((e) => ({ txId: e.txId, code: 'EXPIRED', message: 'evicted after mempool ttl' })), ...dropped];
  }
}
