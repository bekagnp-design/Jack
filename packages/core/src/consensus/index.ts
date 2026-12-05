// OWNER: consensus agent. Tendermint-style BFT as a pure, message-driven state machine.
// No I/O, no wall clock reads except through `config.now()` (used ONLY for the proposer's
// block timestamp and the drift check), timers only through `config.timers`.
import { NotImplementedError } from '../errors.js';
import type {
  Address,
  Block,
  Commit,
  ConsensusMessage,
  ConsensusStep,
  Evidence,
  Hash,
  Height,
  ValidatorInfo,
} from '../types.js';

/** Timer facility injected by the host (real setTimeout in the node, virtual in the simulator). */
export interface Timers {
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ConsensusTimeouts {
  /** base timeout per step; round r waits base + r * delta */
  proposeMs: number; // 3000
  prevoteMs: number; // 1000
  precommitMs: number; // 1000
  deltaMs: number; // 500
  /** wait after commit before starting the next height (lets block time ~= blockTimeMs) */
  commitMs: number; // ~ params.blockTimeMs
}

export type BlockValidity = { ok: true } | { ok: false; reason: string };

/** What the engine needs from the application (state machine + mempool). */
export interface ConsensusApp {
  /** validator set that signs blocks at `height` */
  validatorsAt(height: Height): ValidatorInfo[];
  /** proposer: build a block on top of the last committed state (state.buildBlock + mempool) */
  createProposalBlock(height: Height, round: number, timeMs: number, lastCommit: Commit | null, evidence: Evidence[]): Block;
  /** validator: full validity (applyBlock succeeds; header fields; time within maxClockDriftMs of now()) */
  validateProposalBlock(block: Block): BlockValidity;
}

export interface EngineConfig {
  chainId: string;
  /** initial validator set (also available via app.validatorsAt) */
  validators: ValidatorInfo[];
  /** 32-byte Ed25519 key; omit for a non-voting observer (full / RPC node) */
  privKey?: Uint8Array;
  app: ConsensusApp;
  /** first height to decide (= last committed height + 1) */
  height: Height;
  /** commit of height-1 (null when height == 1) */
  lastCommit: Commit | null;
  /** send to all peers; the engine already processed its own message internally */
  onBroadcast(msg: ConsensusMessage): void;
  /**
   * Called exactly once per height with a block that has >2/3 precommits. The host MUST
   * apply/persist it synchronously before returning; the engine then moves to height+1.
   */
  onCommit(block: Block, commit: Commit): void;
  /** equivocation detected (host includes it in a future block) */
  onEvidence?(evidence: Evidence): void;
  timers: Timers;
  /** ms clock; proposer timestamp = max(now(), lastBlockTime + 1) */
  now(): number;
  timeouts?: Partial<ConsensusTimeouts>;
  /** optional debug log */
  log?(msg: string, data?: Record<string, unknown>): void;
}

export interface EngineStatus {
  height: Height;
  round: number;
  step: ConsensusStep;
  lockedRound: number;
  lockedBlockHash: Hash | null;
  validRound: number;
  validBlockHash: Hash | null;
  /** this engine's validator address, null for observers */
  self: Address | null;
}

export interface ConsensusEngine {
  /** start the first round (schedules timers, proposes if proposer) */
  start(): void;
  /** cancel all timers; further messages are ignored */
  stop(): void;
  /**
   * Feed a message from the network. The engine verifies signatures, membership, heights,
   * dedupes, buffers future-height messages (bounded), and ignores anything invalid.
   * `{kind:'commit'}` messages carry a block + commit for catch-up.
   */
  handleMessage(msg: ConsensusMessage, fromPeer?: string): void;
  /** host applied blocks up to `height` by sync; jump to height+1 */
  syncedTo(height: Height, lastCommit: Commit): void;
  status(): EngineStatus;
}

export const DEFAULT_TIMEOUTS: ConsensusTimeouts = {
  proposeMs: 3000,
  prevoteMs: 1000,
  precommitMs: 1000,
  deltaMs: 500,
  commitMs: 2000,
};

export function createEngine(_config: EngineConfig): ConsensusEngine {
  throw new NotImplementedError('createEngine');
}

/** Total voting power. */
export function totalPower(validators: readonly ValidatorInfo[]): number {
  let t = 0;
  for (const v of validators) t += v.power;
  return t;
}

/** Smallest power strictly greater than 2/3 of total: floor(2*total/3) + 1. */
export function quorumPower(validators: readonly ValidatorInfo[]): number {
  return Math.floor((2 * totalPower(validators)) / 3) + 1;
}

/**
 * Proposer of (height, round): validators sorted by address (bytewise ascending),
 * index = (height + round) mod n. (Weighted rotation can replace this when staking is on.)
 */
export function proposerFor(height: Height, round: number, validators: readonly ValidatorInfo[]): ValidatorInfo {
  if (validators.length === 0) throw new Error('empty validator set');
  const sorted = [...validators].sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
  return sorted[(height + round) % sorted.length] as ValidatorInfo;
}

/**
 * Verify a Commit: height/blockHash match, sigs unique & sorted, every signer in `validators`,
 * every precommit signature valid, signed power >= quorumPower. Never throws.
 */
export function verifyCommit(
  _chainId: string,
  _commit: Commit,
  _validators: readonly ValidatorInfo[],
  _expected: { height: Height; blockHash: Hash },
): boolean {
  throw new NotImplementedError('verifyCommit');
}
