// Data helpers on top of ExplorerApi: committed blocks are final (BFT), so blocks are cached by
// height (bounded) and validator liveness is derived from the commit certificates.
import { parseSignedTx, txId } from '@ste/core';
import type { ExplorerApi } from './api/types.js';
import type { BlockJ, SignedTxJ } from './ui.js';

const MAX_CACHE = 400;

export class BlockCache {
  private map = new Map<number, BlockJ>();
  private chainKey = '';

  constructor(private api: ExplorerApi) {}

  /** drop everything if the chain changed (different genesis) */
  setChain(key: string): void {
    if (key !== this.chainKey) {
      this.chainKey = key;
      this.map.clear();
    }
  }

  async get(height: number): Promise<BlockJ | null> {
    const hit = this.map.get(height);
    if (hit) return hit;
    const b = await this.api.call('ste_getBlock', { height });
    if (b) {
      this.map.set(height, b);
      if (this.map.size > MAX_CACHE) {
        const first = this.map.keys().next();
        if (!first.done) this.map.delete(first.value);
      }
    }
    return b;
  }

  /** latest `n` blocks, newest first (heights <= tip) */
  async latest(tip: number, n: number): Promise<BlockJ[]> {
    const hs: number[] = [];
    for (let h = tip; h >= 1 && hs.length < n; h--) hs.push(h);
    const blocks = await Promise.all(hs.map((h) => this.get(h)));
    return blocks.filter((b): b is BlockJ => b !== null);
  }
}

export interface Liveness {
  /** address -> number of commits signed among the inspected blocks */
  signed: Map<string, number>;
  /** address -> number of blocks proposed among the inspected blocks */
  proposed: Map<string, number>;
  /** how many commits were inspected */
  window: number;
}

/** Signatures in `lastCommit` of each block certify the block before it. */
export function liveness(blocks: BlockJ[]): Liveness {
  const signed = new Map<string, number>();
  const proposed = new Map<string, number>();
  let window = 0;
  for (const b of blocks) {
    proposed.set(b.header.proposer, (proposed.get(b.header.proposer) ?? 0) + 1);
    if (!b.lastCommit) continue;
    window++;
    for (const s of b.lastCommit.sigs) signed.set(s.validator, (signed.get(s.validator) ?? 0) + 1);
  }
  return { signed, proposed, window };
}

/**
 * txId of a wire-form SignedTx. The tx is parsed with core's strict parser first, so a
 * malformed tx from a node yields null instead of a wrong id.
 */
export function txIdOfJson(stx: SignedTxJ): string | null {
  try {
    return txId(parseSignedTx(stx).tx);
  } catch {
    return null;
  }
}

export interface TxRow {
  stx: SignedTxJ;
  txId: string | null;
  height: number;
  index: number;
  timeMs: number;
}

/** Recent txs out of full blocks (blocks newest first; txs newest first). */
export function txsOfBlocks(blocks: BlockJ[], max: number): TxRow[] {
  const out: TxRow[] = [];
  for (const b of blocks) {
    for (let i = b.txs.length - 1; i >= 0 && out.length < max; i--) {
      const stx = b.txs[i];
      if (stx) out.push({ stx, txId: txIdOfJson(stx), height: b.header.height, index: i, timeMs: b.header.timeMs });
    }
    if (out.length >= max) break;
  }
  return out;
}
