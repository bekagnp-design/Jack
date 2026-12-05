// State snapshots: the canonical state form (core canonicalStateForm: every Map as a sorted
// [key, value] array) in the canonical binary encoding, framed with a checksum and written
// atomically. A snapshot is only trusted after its stateRoot equals the stateRoot in the header
// of the block at that height (and its lastBlockHash equals that block's hash).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalStateForm, decode, encode, type ChainState } from '@ste/core';
import { checkCrc, frame, FRAME_HEADER_BYTES, readFrameHeader, writeFileAtomic } from './files.js';

export const SNAPSHOT_MAGIC = 0x53544553; // 'STES'
const NAME_RE = /^snap-(\d{12})\.bin$/;

export function snapshotName(height: number): string {
  return `snap-${String(height).padStart(12, '0')}.bin`;
}

export function encodeSnapshot(state: ChainState): Uint8Array {
  const payload = encode({ v: 1, height: state.height, lastBlockHash: state.lastBlockHash, state: canonicalStateForm(state) });
  return frame(SNAPSHOT_MAGIC, payload);
}

type Obj = Record<string, unknown>;

function asObj(v: unknown, what: string): Obj {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error(`snapshot: ${what} must be an object`);
  return v as Obj;
}

function asMap<V>(v: unknown, what: string): Map<string, V> {
  if (!Array.isArray(v)) throw new Error(`snapshot: ${what} must be an array`);
  const m = new Map<string, V>();
  for (const e of v) {
    if (!Array.isArray(e) || e.length !== 2 || typeof e[0] !== 'string') throw new Error(`snapshot: bad ${what} entry`);
    m.set(e[0], e[1] as V);
  }
  return m;
}

/** Decode a framed snapshot. Throws on any corruption; the caller verifies the root. */
export function decodeSnapshot(bytes: Uint8Array): ChainState {
  if (bytes.length < FRAME_HEADER_BYTES) throw new Error('snapshot: too short');
  const h = readFrameHeader(bytes);
  if (h.magic !== SNAPSHOT_MAGIC) throw new Error('snapshot: bad magic');
  if (h.length !== bytes.length - FRAME_HEADER_BYTES) throw new Error('snapshot: bad length');
  const payload = bytes.subarray(FRAME_HEADER_BYTES);
  if (!checkCrc(payload, h.crc)) throw new Error('snapshot: checksum mismatch');
  const top = asObj(decode(payload), 'payload');
  if (top.v !== 1) throw new Error('snapshot: unsupported version');
  const f = asObj(top.state, 'state');
  if (typeof top.lastBlockHash !== 'string') throw new Error('snapshot: lastBlockHash');
  const state = {
    chainId: f.chainId,
    params: f.params,
    genesisHash: f.genesisHash,
    height: f.height,
    lastBlockHash: top.lastBlockHash,
    lastBlockTimeMs: f.lastBlockTimeMs,
    epoch: f.epoch,
    totalSupply: f.totalSupply,
    rewardsPool: f.rewardsPool,
    burned: f.burned,
    accounts: asMap(f.accounts, 'accounts'),
    phoneHashes: asMap(f.phoneHashes, 'phoneHashes'),
    posts: asMap(f.posts, 'posts'),
    contentIndex: asMap(f.contentIndex, 'contentIndex'),
    postVotes: asMap(f.postVotes, 'postVotes'),
    postReports: asMap(f.postReports, 'postReports'),
    cases: asMap(f.cases, 'cases'),
    validators: f.validators,
    pendingValidators: f.pendingValidators,
    registrars: f.registrars,
    moderationOracles: f.moderationOracles,
    governance: f.governance,
    epochResults: f.epochResults,
    evidence: f.evidence,
    validatorPoints: asMap(f.validatorPoints, 'validatorPoints'),
  } as unknown as ChainState;
  if (!Number.isSafeInteger(state.height) || state.height !== top.height) throw new Error('snapshot: height mismatch');
  return state;
}

export class SnapshotStore {
  constructor(
    readonly dir: string,
    readonly keep = 2,
  ) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  /** heights of the snapshots on disk, newest first */
  list(): number[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .map((n) => NAME_RE.exec(n))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Number(m[1]))
      .sort((a, b) => b - a);
  }

  path(height: number): string {
    return join(this.dir, snapshotName(height));
  }

  write(state: ChainState): void {
    writeFileAtomic(this.path(state.height), encodeSnapshot(state));
    for (const h of this.list().slice(this.keep)) rmSync(this.path(h), { force: true });
    // leftovers of interrupted writes
    for (const n of readdirSync(this.dir)) if (n.includes('.tmp-')) rmSync(join(this.dir, n), { force: true });
  }

  read(height: number): ChainState {
    return decodeSnapshot(new Uint8Array(readFileSync(this.path(height))));
  }

  remove(height: number): void {
    rmSync(this.path(height), { force: true });
  }
}
