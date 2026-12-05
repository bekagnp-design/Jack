// Shared test helpers: a real chain produced by the core simulator (real consensus, real state
// machine), replayed into a ChainStore.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyBlock,
  createSimulator,
  createState,
  devKey,
  hashDomain,
  toHex,
  utf8Encode,
  type Block,
  type ChainState,
  type Commit,
  type GenesisConfig,
  type TxReceipt,
} from '@ste/core';
import type { ChainStore } from '../src/storage/store.js';

export interface ChainItem {
  block: Block;
  commit: Commit;
  receipts: TxReceipt[];
  state: ChainState;
}

/** `blocks` committed blocks with registrations and posts in them. */
export function makeChain(blocks: number, seed = 'node-test'): { genesis: GenesisConfig; items: ChainItem[] } {
  const sim = createSimulator({ seed, params: { epochLengthBlocks: 8 } });
  const users = [0, 1, 2].map((i) => devKey(`${seed}/user/${i}`));
  users.forEach((k, i) => {
    const phoneHash = hashDomain('STE/test/phone', utf8Encode(`${seed}/${i}`));
    sim.submitTx(sim.dev.buildAndSign({ type: 'register', attestation: sim.dev.attestRegistration(toHex(k.pubKey), phoneHash) }, k));
  });
  sim.advanceBlocks(2);
  let n = 0;
  while (sim.getHeight() < blocks) {
    const k = users[n % users.length]!;
    const contentHash = hashDomain('STE/test/media', utf8Encode(`${seed}/post/${n++}`));
    sim.submitTx(sim.dev.buildAndSign({ type: 'post', contentHash, mediaRef: `srv:${contentHash}`, mediaType: 'text', category: 'general', size: 10 }, k));
    sim.advanceBlocks(1);
  }
  let state = createState(sim.genesis);
  const items: ChainItem[] = [];
  for (let h = 1; h <= blocks; h++) {
    const block = sim.getBlock(h)!;
    const res = applyBlock(state, block);
    if (!res.ok) throw new Error(res.error);
    state = res.state;
    items.push({ block, commit: sim.getCommit(h)!, receipts: res.receipts, state });
  }
  return { genesis: sim.genesis, items };
}

export function appendAll(store: ChainStore, items: ChainItem[], from = 0, to = items.length): void {
  for (let i = from; i < to; i++) {
    const it = items[i]!;
    store.append(it.block, it.commit, it.receipts, it.state);
  }
}

export function tempDir(prefix: string): { dir: string; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), `ste-${prefix}-`));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
