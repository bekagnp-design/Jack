// Persistent storage: append-only block log + snapshots, recovery after clean shutdown, torn
// writes, garbage tails, corrupt snapshots, wrong genesis, locking and a real SIGKILL crash.
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildGenesis, devKey, stateRoot, toHex, addressFromPubKey, type GenesisConfig } from '@ste/core';
import { ChainStore } from '../src/storage/store.js';
import { decodeSnapshot, encodeSnapshot } from '../src/storage/snapshot.js';
import { appendAll, makeChain, tempDir, type ChainItem } from './helpers.js';

let genesis: GenesisConfig;
let items: ChainItem[];
const cleanups: (() => void)[] = [];

beforeAll(() => {
  ({ genesis, items } = makeChain(30));
});

afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

function dir(): string {
  const t = tempDir('store');
  cleanups.push(t.cleanup);
  return t.dir;
}

function rootAt(h: number): string {
  return stateRoot(items[h - 1]!.state);
}

describe('ChainStore', () => {
  it('persists blocks and recovers from the newest snapshot plus a short replay', () => {
    const d = dir();
    const s1 = ChainStore.open(d, genesis, { snapshotInterval: 5 });
    expect(s1.height).toBe(0);
    appendAll(s1, items, 0, 23);
    expect(s1.snapshotHeights()).toEqual([20, 15]);
    s1.close();

    const s2 = ChainStore.open(d, genesis, { snapshotInterval: 5 });
    expect(s2.height).toBe(23);
    expect(s2.recovery.fromSnapshot).toBe(20);
    expect(s2.recovery.replayedBlocks).toBe(3);
    expect(stateRoot(s2.state)).toBe(rootAt(23));
    expect(s2.state.lastBlockHash).toBe(items[22]!.state.lastBlockHash);
    // block, commit and tx lookups survive
    expect(s2.getBlock(7)?.header.height).toBe(7);
    expect(s2.getCommit(7)?.blockHash).toBe(s2.hashAt(7));
    const withTx = items.find((x) => x.block.txs.length > 0)!;
    const tx = withTx.block.txs[0]!;
    const lk = s2.getTx(withTx.receipts[0]!.txId);
    expect(lk?.stx.sig).toBe(tx.sig);
    expect(s2.getAccountTxs(tx.tx.from, 10).length).toBeGreaterThan(1);
    // and it keeps appending
    appendAll(s2, items, 23, 24);
    expect(stateRoot(s2.state)).toBe(rootAt(24));
    s2.close();
  });

  it('truncates a torn last record (crash in the middle of a write) and continues', () => {
    const d = dir();
    const s1 = ChainStore.open(d, genesis, { snapshotInterval: 100 });
    appendAll(s1, items, 0, 10);
    s1.close();
    const logPath = join(d, 'blocks.log');
    const size = statSync(logPath).size;
    truncateSync(logPath, size - 7); // half-written block 10
    const s2 = ChainStore.open(d, genesis, { snapshotInterval: 100 });
    expect(s2.height).toBe(9);
    expect(s2.recovery.truncateReason).toBe('torn record payload');
    expect(stateRoot(s2.state)).toBe(rootAt(9));
    appendAll(s2, items, 9, 12);
    s2.close();
    const s3 = ChainStore.open(d, genesis, { snapshotInterval: 100 });
    expect(s3.height).toBe(12);
    expect(stateRoot(s3.state)).toBe(rootAt(12));
    s3.close();
  });

  it('drops a garbage tail and a record with a bad checksum', () => {
    const d = dir();
    const s1 = ChainStore.open(d, genesis);
    appendAll(s1, items, 0, 6);
    s1.close();
    const logPath = join(d, 'blocks.log');
    appendFileSync(logPath, Buffer.from('this is not a record'));
    const s2 = ChainStore.open(d, genesis);
    expect(s2.height).toBe(6);
    expect(s2.recovery.truncateReason).toBe('bad record magic');
    s2.close();
    // flip one byte inside the last record's payload
    const bytes = readFileSync(logPath);
    bytes[bytes.length - 3] = (bytes[bytes.length - 3] as number) ^ 0xff;
    writeFileSync(logPath, bytes);
    const s3 = ChainStore.open(d, genesis);
    expect(s3.height).toBe(5);
    expect(s3.recovery.truncateReason).toBe('record checksum mismatch');
    expect(stateRoot(s3.state)).toBe(rootAt(5));
    s3.close();
  });

  it('skips a corrupt snapshot and falls back to an older one or to genesis replay', () => {
    const d = dir();
    const s1 = ChainStore.open(d, genesis, { snapshotInterval: 4 });
    appendAll(s1, items, 0, 14);
    expect(s1.snapshotHeights()).toEqual([12, 8]);
    s1.close();
    const snap12 = join(d, 'snapshots', 'snap-000000000012.bin');
    const b = readFileSync(snap12);
    b[b.length - 1] = (b[b.length - 1] as number) ^ 0x01;
    writeFileSync(snap12, b);
    const s2 = ChainStore.open(d, genesis, { snapshotInterval: 4 });
    expect(s2.recovery.fromSnapshot).toBe(8);
    expect(s2.recovery.skippedSnapshots[0]).toMatchObject({ height: 12, reason: 'snapshot: checksum mismatch' });
    expect(stateRoot(s2.state)).toBe(rootAt(14));
    s2.close();
    expect(existsSync(snap12)).toBe(false);

    // recovery wrote a fresh snapshot at 14; a well-formed snapshot of the WRONG state there
    // (root mismatch) is rejected too and the older one (8) is used
    const snap14 = join(d, 'snapshots', 'snap-000000000014.bin');
    expect(existsSync(snap14)).toBe(true);
    const wrong = { ...items[13]!.state, burned: items[13]!.state.burned + 1n };
    writeFileSync(snap14, encodeSnapshot(wrong));
    const s3 = ChainStore.open(d, genesis, { snapshotInterval: 4 });
    expect(s3.recovery.skippedSnapshots.some((x) => x.height === 14 && /stateRoot/.test(x.reason))).toBe(true);
    expect(s3.recovery.fromSnapshot).toBe(8);
    expect(stateRoot(s3.state)).toBe(rootAt(14));
    s3.close();
  });

  it('snapshot round trip preserves the exact state root', () => {
    for (const h of [1, 9, 24]) {
      const st = items[h - 1]!.state;
      const back = decodeSnapshot(encodeSnapshot(st));
      expect(stateRoot(back)).toBe(stateRoot(st));
      expect(back.lastBlockHash).toBe(st.lastBlockHash);
    }
  });

  it('refuses a data directory of another genesis, and a second open of the same directory', () => {
    const d = dir();
    const s1 = ChainStore.open(d, genesis);
    appendAll(s1, items, 0, 3);
    expect(() => ChainStore.open(d, genesis)).toThrow(/in use/);
    s1.close();
    const k = devKey('other-chain/v');
    const other = buildGenesis({
      ...genesis,
      chainId: 'other-chain',
      validators: [{ address: addressFromPubKey(k.pubKey), pubKey: toHex(k.pubKey), power: 1, name: 'v' }],
    });
    expect(() => ChainStore.open(d, other)).toThrow(/different genesis/);
  });

  it('append rejects out-of-order heights and mismatching states', () => {
    const s = ChainStore.open(dir(), genesis);
    const it2 = items[1]!;
    expect(() => s.append(it2.block, it2.commit, it2.receipts, it2.state)).toThrow(/expected height 1/);
    const it1 = items[0]!;
    expect(() => s.append(it1.block, it1.commit, it1.receipts, it2.state)).toThrow(/state does not match/);
    s.close();
  });

  it('survives SIGKILL of a writing process: every reported (fsync\'d) block is there', async () => {
    const d = dir();
    const script = fileURLToPath(new URL('./fixtures/crash-writer.ts', import.meta.url));
    const cwd = fileURLToPath(new URL('..', import.meta.url));
    for (const killAfter of [5, 17]) {
      const child = spawn(process.execPath, ['--conditions=@ste/source', '--import', 'tsx', script, d, '30'], { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
      let last = 0;
      let errText = '';
      child.stderr.on('data', (c: Buffer) => (errText += c.toString()));
      await new Promise<void>((resolve, reject) => {
        let buf = '';
        child.stdout.on('data', (c: Buffer) => {
          buf += c.toString();
          for (const line of buf.split('\n').slice(0, -1)) {
            const m = /^h (\d+)$/.exec(line);
            if (m) last = Number(m[1]);
            if (last >= killAfter || line === 'done') {
              child.kill('SIGKILL');
              resolve();
            }
          }
          buf = buf.slice(buf.lastIndexOf('\n') + 1);
        });
        child.on('exit', () => resolve());
        setTimeout(() => reject(new Error(`writer did not progress: ${errText}`)), 60_000);
      });
      await new Promise((r) => child.once('exit', r).once('close', r) && setTimeout(r, 200));
      const s = ChainStore.open(d, genesis, { snapshotInterval: 4 });
      expect(s.height).toBeGreaterThanOrEqual(last);
      expect(stateRoot(s.state)).toBe(rootAt(s.height));
      s.close();
    }
  }, 120_000);
});
