// Test harness for consensus attack regressions: N real engines + the real state machine on a
// shared fake clock; some validators are scripted (byzantine) by the test.
import {
  addressFromPubKey,
  applyBlock,
  blockHash,
  buildBlock,
  buildGenesis,
  createEngine,
  createState,
  devKey,
  mergeParams,
  proposalSigningBytes,
  sign,
  testParams,
  toHex,
  voteSigningBytes,
  weightedProposerFor,
  type Block,
  type ChainState,
  type Commit,
  type ConsensusEngine,
  type ConsensusMessage,
  type Evidence,
  type Hash,
  type KeyPair,
  type ValidatorInfo,
  type Vote,
  type VoteType,
} from '@ste/core';

export const CHAIN = 'ste-attack-1';
export const T0 = 1_800_000_000_000;

export class FakeTimers {
  now = T0;
  private items: { at: number; cb: () => void; id: number; dead: boolean }[] = [];
  private next = 0;
  setTimeout = (cb: () => void, ms: number): unknown => {
    const id = this.next++;
    this.items.push({ at: this.now + ms, cb, id, dead: false });
    return id;
  };
  clearTimeout = (h: unknown): void => {
    for (const it of this.items) if (it.id === h) it.dead = true;
  };
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      this.items = this.items.filter((i) => !i.dead);
      const due = this.items.filter((i) => i.at <= end).sort((a, b) => a.at - b.at || a.id - b.id)[0];
      if (!due) break;
      due.dead = true;
      this.now = due.at;
      due.cb();
    }
    this.now = end;
  }
}

export function mkValidators(n: number, tag = 'atk') {
  const keys = Array.from({ length: n }, (_, i) => devKey(`${tag}/v${i}`));
  const vals: ValidatorInfo[] = keys.map((k, i) => ({ address: addressFromPubKey(k.pubKey), pubKey: toHex(k.pubKey), power: 1, name: `v${i}` }));
  const sorted = [...vals].sort((a, b) => (a.address < b.address ? -1 : 1));
  const keyOf = (addr: string): KeyPair => keys[vals.findIndex((v) => v.address === addr)]!;
  return { keys, vals, sorted, keyOf };
}

export function genesisState(vals: ValidatorInfo[]): ChainState {
  return createState(
    buildGenesis({
      chainId: CHAIN,
      genesisTimeMs: T0,
      params: mergeParams(testParams(), {}),
      validators: vals,
      registrars: [],
      moderationOracles: [],
      governance: { members: [vals[0]!.pubKey], threshold: 1 },
    }),
  );
}

export function signVote(keyOf: (a: string) => KeyPair, addr: string, type: VoteType, height: number, round: number, hash: Hash | null): Vote {
  const sig = toHex(sign(voteSigningBytes({ chainId: CHAIN, type, height, round, blockHash: hash }), keyOf(addr).privKey));
  return { type, height, round, blockHash: hash, validator: addr, sig };
}

export function signProposal(keyOf: (a: string) => KeyPair, vals: ValidatorInfo[], block: Block, round: number, polRound = -1): ConsensusMessage {
  const height = block.header.height;
  const proposer = weightedProposerFor(height, round, vals).address;
  const hash = blockHash(block.header);
  const sig = toHex(sign(proposalSigningBytes({ chainId: CHAIN, height, round, polRound, blockHash: hash }), keyOf(proposer).privKey));
  return { kind: 'proposal', proposal: { height, round, polRound, block, proposer, sig } };
}

export interface HNode {
  idx: number;
  addr: string;
  engine: ConsensusEngine;
  state: ChainState;
  commits: { block: Block; commit: Commit }[];
  evidence: Evidence[];
  applyErrors: string[];
}

/**
 * Network of honest engines (all validators except those in `scripted`), messages delivered
 * after `delayMs` on the shared fake clock. `tap` sees every honest broadcast.
 */
export function network(opts: { n?: number; scripted?: number[]; delayMs?: number; tag?: string; tap?: (from: number, m: ConsensusMessage) => void; log?: (i: number, msg: string, d?: Record<string, unknown>) => void }) {
  const n = opts.n ?? 4;
  const { keys, vals, sorted, keyOf } = mkValidators(n, opts.tag ?? 'atk');
  const timers = new FakeTimers();
  const scripted = new Set(opts.scripted ?? []);
  const delay = opts.delayMs ?? 5;
  const nodes: HNode[] = [];
  const g = genesisState(vals);
  const deliver = (to: HNode, m: ConsensusMessage) => timers.setTimeout(() => to.engine.handleMessage(m), delay);
  for (let i = 0; i < n; i++) {
    if (scripted.has(i)) continue;
    const addr = sorted[i]!.address;
    const node: HNode = { idx: i, addr, engine: null as unknown as ConsensusEngine, state: g, commits: [], evidence: [], applyErrors: [] };
    const cache = new Map<Hash, ChainState>();
    node.engine = createEngine({
      chainId: CHAIN,
      validators: vals,
      privKey: keyOf(addr).privKey,
      height: 1,
      lastCommit: null,
      lastBlockTimeMs: T0,
      app: {
        validatorsAt: () => vals,
        createProposalBlock: (_h, round, timeMs, lastCommit, ev) =>
          buildBlock(node.state, { candidates: [], proposer: addr, round, timeMs, lastCommit, evidence: ev }).block,
        validateProposalBlock: (b) => {
          const h = blockHash(b.header);
          if (cache.has(h)) return { ok: true };
          const r = applyBlock(node.state, b);
          if (!r.ok) return { ok: false, reason: r.error };
          cache.set(h, r.state);
          return { ok: true };
        },
      },
      onBroadcast: (m) => {
        opts.tap?.(i, m);
        for (const o of nodes) if (o !== node) deliver(o, m);
      },
      onCommit: (block, commit) => {
        // like SteNode.onCommit: use the cached result by header hash
        const h = blockHash(block.header);
        let st = cache.get(h);
        if (!st) {
          const r = applyBlock(node.state, block);
          if (!r.ok) throw new Error(`apply committed: ${r.error}`);
          st = r.state;
        }
        const check = applyBlock(node.state, block);
        if (!check.ok) node.applyErrors.push(`h${block.header.height}: ${check.error}`);
        cache.clear();
        node.state = st;
        node.commits.push({ block, commit });
      },
      onEvidence: (e) => node.evidence.push(e),
      timers,
      now: () => timers.now,
      ...(opts.log ? { log: (msg: string, d?: Record<string, unknown>) => opts.log!(i, msg, d) } : {}),
    });
    nodes.push(node);
  }
  /** send a message from a scripted validator to some honest nodes */
  const inject = (m: ConsensusMessage, to: HNode[] = nodes) => {
    for (const t of to) deliver(t, m);
  };
  return { nodes, timers, vals, sorted, keyOf, keys, inject, genesis: g, start: () => nodes.forEach((x) => x.engine.start()) };
}
