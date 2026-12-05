// Double-sign guard for validators (like Tendermint's priv_validator_state): every proposal and
// vote this validator signs is recorded on disk (fsync'd) BEFORE it is sent. After a crash and
// restart the engine starts the interrupted height again from round 0 and could sign a different
// block for a (height, round, type) it already signed; the guard refuses to send such a
// conflicting message, so the node never equivocates on the wire.
import { existsSync, readFileSync } from 'node:fs';
import { blockHash, type ConsensusMessage } from '@ste/core';
import { writeFileAtomic } from './storage/files.js';

interface Entry {
  h: number;
  r: number;
  k: 'proposal' | 'prevote' | 'precommit';
  hash: string | null;
}

const KEEP_HEIGHTS = 4;

export class SignGuard {
  private entries = new Map<string, Entry>();

  constructor(
    private readonly path: string,
    private readonly self: string,
  ) {
    if (existsSync(path)) {
      try {
        const raw = JSON.parse(readFileSync(path, 'utf8')) as { entries?: Entry[] };
        for (const e of raw.entries ?? []) {
          if (Number.isSafeInteger(e.h) && Number.isSafeInteger(e.r) && ['proposal', 'prevote', 'precommit'].includes(e.k)) {
            this.entries.set(`${e.h}/${e.r}/${e.k}`, e);
          }
        }
      } catch {
        // a corrupt guard file must not be silently ignored: refuse to start
        throw new Error(`sign guard file ${path} is unreadable; inspect it before restarting the validator`);
      }
    }
  }

  /** last signed height (0 if none) */
  get lastHeight(): number {
    let h = 0;
    for (const e of this.entries.values()) h = Math.max(h, e.h);
    return h;
  }

  /**
   * Returns true if `msg` may be sent. Our own proposals/votes are recorded (and persisted)
   * the first time; a conflicting one for the same (height, round, type) is refused.
   */
  allow(msg: ConsensusMessage): boolean {
    let e: Entry;
    if (msg.kind === 'vote') {
      if (msg.vote.validator !== this.self) return true;
      e = { h: msg.vote.height, r: msg.vote.round, k: msg.vote.type, hash: msg.vote.blockHash };
    } else if (msg.kind === 'proposal') {
      if (msg.proposal.proposer !== this.self) return true;
      // the signed proposal payload covers (height, round, polRound, blockHash)
      e = { h: msg.proposal.height, r: msg.proposal.round, k: 'proposal', hash: `${msg.proposal.polRound}/${blockHashOf(msg)}` };
    } else return true;
    const key = `${e.h}/${e.r}/${e.k}`;
    const prev = this.entries.get(key);
    if (prev) return prev.hash === e.hash; // re-broadcast of the same message is fine
    this.entries.set(key, e);
    const minH = e.h - KEEP_HEIGHTS;
    for (const [k, v] of this.entries) if (v.h < minH) this.entries.delete(k);
    writeFileAtomic(this.path, JSON.stringify({ self: this.self, entries: [...this.entries.values()] }));
    return true;
  }
}

function blockHashOf(msg: Extract<ConsensusMessage, { kind: 'proposal' }>): string {
  return blockHash(msg.proposal.block.header);
}
