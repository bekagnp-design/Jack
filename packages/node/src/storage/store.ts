// ChainStore: persistent chain = append-only block log + periodic state snapshots.
//
// Write path (per committed block, synchronous, before the node acts on it):
//   append {height, hash, block, commit, receipts} to blocks.log and fsync; every
//   `snapshotInterval` blocks also write an atomic snapshot of the state.
// Recovery (open):
//   1. scan blocks.log, truncate a torn/corrupt tail, check the hash chain (block 1 must link to
//      this genesis, every prevHash to the previous block, every commit to its block);
//   2. load the newest snapshot whose stateRoot equals the stateRoot in the header of the block at
//      its height (corrupt or mismatching snapshots are skipped and deleted);
//   3. replay the remaining blocks with the real state machine (applyBlock re-verifies everything);
//   4. rebuild the tx / address indexes from the records.
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyBlock,
  blockBodyMismatch,
  blockHash,
  createState,
  decode,
  encode,
  stateRoot,
  type Address,
  type Block,
  type ChainState,
  type Commit,
  type GenesisConfig,
  type Hash,
  type Height,
  type Tx,
  type TxLookup,
  type TxReceipt,
} from '@ste/core';
import { BlockLog } from './blocklog.js';
import { SnapshotStore } from './snapshot.js';

export interface BlockRecord {
  v: 1;
  height: Height;
  hash: Hash;
  block: Block;
  commit: Commit;
  receipts: TxReceipt[];
}

export interface StoreOptions {
  /** write a snapshot every this many blocks (default 100) */
  snapshotInterval?: number;
  /** snapshots kept on disk (default 2) */
  snapshotsKept?: number;
  /** decoded records kept in memory (default 512) */
  cacheSize?: number;
  log?: (msg: string, data?: Record<string, unknown>) => void;
}

export interface RecoveryReport {
  height: Height;
  fromSnapshot: Height | null;
  replayedBlocks: number;
  truncatedBytes: number;
  truncateReason: string | null;
  skippedSnapshots: { height: Height; reason: string }[];
}

interface TxPos {
  height: Height;
  index: number;
}

function encodeRecord(r: BlockRecord): Uint8Array {
  return encode(r);
}

function decodeRecord(payload: Uint8Array): BlockRecord {
  const r = decode(payload) as unknown as BlockRecord;
  if (!r || typeof r !== 'object' || r.v !== 1 || !Number.isSafeInteger(r.height) || typeof r.hash !== 'string') {
    throw new Error('bad block record');
  }
  if (!r.block || !r.block.header || !r.commit || !Array.isArray(r.receipts) || !Array.isArray(r.block.txs)) throw new Error('bad block record');
  if (r.receipts.length !== r.block.txs.length) throw new Error('receipt count mismatch');
  return r;
}

export function involvedAddresses(tx: Tx): Address[] {
  if (tx.type === 'transfer' && tx.to !== tx.from) return [tx.from, tx.to];
  return [tx.from];
}

/** Single-process lock on a data directory (stale locks of dead processes are taken over). */
function acquireLock(dir: string): string {
  const path = join(dir, 'LOCK');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, 'wx', 0o600);
      writeSync(fd, String(process.pid));
      closeSync(fd);
      return path;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const pid = Number(readFileSync(path, 'utf8').trim());
      let alive = false;
      if (pid === process.pid) alive = true;
      else if (Number.isSafeInteger(pid) && pid > 0) {
        try {
          process.kill(pid, 0);
          alive = true;
        } catch {
          alive = false;
        }
      }
      if (alive) throw new Error(`data directory ${dir} is in use by process ${pid}`);
      rmSync(path, { force: true });
    }
  }
  throw new Error(`cannot lock ${dir}`);
}

export class ChainStore {
  readonly genesis: GenesisConfig;
  private readonly blockLog: BlockLog;
  private readonly snapshots: SnapshotStore;
  private readonly offsets: number[] = []; // offsets[h-1]
  private readonly hashes: Hash[] = []; // hashes[h-1]
  private readonly byHash = new Map<Hash, Height>();
  private readonly txIndex = new Map<Hash, TxPos>();
  private readonly addrIndex = new Map<Address, TxPos[]>();
  private readonly cache = new Map<Height, BlockRecord>();
  private readonly cacheSize: number;
  private readonly snapshotInterval: number;
  private readonly lockPath: string;
  private stateNow: ChainState;
  private closed = false;
  readonly recovery: RecoveryReport;

  private constructor(dir: string, genesis: GenesisConfig, opts: StoreOptions) {
    const log = opts.log ?? (() => {});
    this.genesis = genesis;
    this.cacheSize = opts.cacheSize ?? 512;
    this.snapshotInterval = opts.snapshotInterval ?? 100;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.lockPath = acquireLock(dir);
    this.snapshots = new SnapshotStore(join(dir, 'snapshots'), opts.snapshotsKept ?? 2);
    const genesisState = createState(genesis);

    // 1. scan the log; each record must be the next height and link to the previous hash
    const records: BlockRecord[] = [];
    let prev = genesisState.genesisHash;
    const { log: blockLog, scan } = BlockLog.open(join(dir, 'blocks.log'), (payload, index) => {
      let r: BlockRecord;
      try {
        r = decodeRecord(payload);
      } catch (e) {
        return `undecodable (${String(e)})`;
      }
      if (r.height !== index + 1 || r.block.header.height !== r.height) return `expected height ${index + 1}`;
      const hash = blockHash(r.block.header);
      if (hash !== r.hash || r.commit.blockHash !== hash || r.commit.height !== r.height) return 'hash/commit mismatch';
      if (r.block.header.prevHash !== prev) {
        if (index === 0) throw new Error(`data directory ${dir} belongs to a different genesis`);
        return 'prevHash does not link';
      }
      if (r.block.header.chainId !== genesis.chainId) return 'chainId mismatch';
      prev = hash;
      records.push(r);
      return null;
    });
    this.blockLog = blockLog;
    if (scan.truncatedBytes > 0) log('block log tail truncated', { bytes: scan.truncatedBytes, reason: scan.truncateReason });
    records.forEach((r, i) => {
      this.offsets.push(scan.offsets[i] as number);
      this.hashes.push(r.hash);
      this.byHash.set(r.hash, r.height);
      this.indexRecord(r);
    });

    // 2. newest valid snapshot at or below the log height
    const skipped: { height: Height; reason: string }[] = [];
    let state = genesisState;
    let fromSnapshot: Height | null = null;
    for (const h of this.snapshots.list()) {
      if (h > records.length || h < 1) {
        skipped.push({ height: h, reason: 'beyond the block log' });
        this.snapshots.remove(h);
        continue;
      }
      try {
        const s = this.snapshots.read(h);
        const header = (records[h - 1] as BlockRecord).block.header;
        if (s.genesisHash !== genesisState.genesisHash) throw new Error('different genesis');
        if (stateRoot(s) !== header.stateRoot) throw new Error('stateRoot does not match block header');
        if (s.lastBlockHash !== blockHash(header)) throw new Error('lastBlockHash mismatch');
        state = s;
        fromSnapshot = h;
        break;
      } catch (e) {
        skipped.push({ height: h, reason: e instanceof Error ? e.message : String(e) });
        this.snapshots.remove(h);
      }
    }
    for (const s of skipped) log('snapshot skipped', s);

    // 3. replay the rest with full verification
    let replayed = 0;
    for (let h = state.height + 1; h <= records.length; h++) {
      const r = records[h - 1] as BlockRecord;
      const res = applyBlock(state, r.block);
      if (!res.ok) throw new Error(`replay failed at height ${h}: ${res.error} (the block log is inconsistent with the state machine)`);
      state = res.state;
      replayed++;
    }
    this.stateNow = state;
    // keep the newest records decoded
    for (const r of records.slice(-this.cacheSize)) this.cache.set(r.height, r);
    this.recovery = {
      height: state.height,
      fromSnapshot,
      replayedBlocks: replayed,
      truncatedBytes: scan.truncatedBytes,
      truncateReason: scan.truncateReason,
      skippedSnapshots: skipped,
    };
    if (replayed > 0 && state.height % this.snapshotInterval !== 0) this.snapshots.write(state);
  }

  static open(dir: string, genesis: GenesisConfig, opts: StoreOptions = {}): ChainStore {
    return new ChainStore(dir, genesis, opts);
  }

  private indexRecord(r: BlockRecord): void {
    r.block.txs.forEach((stx, index) => {
      const receipt = r.receipts[index] as TxReceipt;
      const pos = { height: r.height, index };
      this.txIndex.set(receipt.txId, pos);
      for (const a of involvedAddresses(stx.tx)) {
        const list = this.addrIndex.get(a);
        if (list) list.push(pos);
        else this.addrIndex.set(a, [pos]);
      }
    });
  }

  /** committed state (treat as read-only) */
  get state(): ChainState {
    return this.stateNow;
  }

  get height(): Height {
    return this.hashes.length;
  }

  /**
   * Persist a committed block (fsync'd) and adopt `newState` (the result of applying it).
   * Must be called for height = this.height + 1.
   */
  append(block: Block, commit: Commit, receipts: TxReceipt[], newState: ChainState): BlockRecord {
    if (this.closed) throw new Error('store is closed');
    const height = block.header.height;
    if (height !== this.height + 1) throw new Error(`append: expected height ${this.height + 1}, got ${height}`);
    const hash = blockHash(block.header);
    if (newState.height !== height || newState.lastBlockHash !== hash) throw new Error('append: state does not match block');
    // the header hash covers only the header: never persist a body that does not match it
    // (it would be served to peers, break the tx index and make the log unreplayable)
    const mismatch = blockBodyMismatch(block);
    if (mismatch !== null) throw new Error(`append: block body does not match its header (${mismatch})`);
    if (commit.height !== height || commit.blockHash !== hash) throw new Error('append: commit is not for this block');
    const rec: BlockRecord = { v: 1, height, hash, block, commit, receipts };
    const offset = this.blockLog.append(encodeRecord(rec));
    this.offsets.push(offset);
    this.hashes.push(hash);
    this.byHash.set(hash, height);
    this.indexRecord(rec);
    this.cache.set(height, rec);
    if (this.cache.size > this.cacheSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.stateNow = newState;
    if (height % this.snapshotInterval === 0) this.snapshots.write(newState);
    return rec;
  }

  record(height: Height): BlockRecord | undefined {
    if (!Number.isSafeInteger(height) || height < 1 || height > this.height) return undefined;
    const hit = this.cache.get(height);
    if (hit) return hit;
    const r = decodeRecord(this.blockLog.read(this.offsets[height - 1] as number));
    this.cache.set(height, r);
    if (this.cache.size > this.cacheSize) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    return r;
  }

  getBlock(height: Height): Block | undefined {
    return this.record(height)?.block;
  }

  getCommit(height: Height): Commit | undefined {
    return this.record(height)?.commit;
  }

  heightOf(hash: Hash): Height | undefined {
    return this.byHash.get(hash);
  }

  hashAt(height: Height): Hash | undefined {
    return this.hashes[height - 1];
  }

  private lookup(pos: TxPos): TxLookup | undefined {
    const r = this.record(pos.height);
    if (!r) return undefined;
    const stx = r.block.txs[pos.index];
    const receipt = r.receipts[pos.index];
    if (!stx || !receipt) return undefined;
    return { txId: receipt.txId, stx, height: r.height, index: pos.index, blockHash: r.hash, timeMs: r.block.header.timeMs, receipt };
  }

  getTx(txId: Hash): TxLookup | undefined {
    const pos = this.txIndex.get(txId);
    return pos ? this.lookup(pos) : undefined;
  }

  getAccountTxs(address: Address, limit: number, beforeHeight?: Height): TxLookup[] {
    const list = this.addrIndex.get(address) ?? [];
    const out: TxLookup[] = [];
    for (let i = list.length - 1; i >= 0 && out.length < limit; i--) {
      const pos = list[i] as TxPos;
      if (beforeHeight !== undefined && pos.height >= beforeHeight) continue;
      const lk = this.lookup(pos);
      if (lk) out.push(lk);
    }
    return out;
  }

  /** write a snapshot of the current state now */
  snapshotNow(): void {
    if (this.stateNow.height > 0) this.snapshots.write(this.stateNow);
  }

  snapshotHeights(): Height[] {
    return this.snapshots.list();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.blockLog.close();
    if (existsSync(this.lockPath)) rmSync(this.lockPath, { force: true });
  }
}
