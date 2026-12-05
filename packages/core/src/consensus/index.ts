// OWNER: consensus agent. Tendermint-style BFT as a pure, message-driven state machine.
// No I/O, no wall clock reads except through `config.now()` (used ONLY for the proposer's
// block timestamp and the drift check of fresh proposals), timers only through `config.timers`.
//
// Algorithm: "The latest gossip on BFT consensus" (Buchman, Kwon, Milosevic 2018), rules
// numbered as in the paper's Algorithm 1 in the comments below:
//   L11 StartRound, L22 fresh proposal -> prevote, L28 re-proposal with POL -> prevote,
//   L34 prevote timeout, L36 polka -> lock + precommit, L44 nil polka -> precommit nil,
//   L47 precommit timeout, L49 >2/3 precommits -> decide, L55 f+1 of a higher round -> skip,
//   L57/L61/L65 timeouts.
// Safety holds while Byzantine voting power is < 1/3: a correct validator never signs two
// different votes for the same (height, round, type), locks on a polka and only unlocks on a
// later polka, and a block is decided only with > 2/3 precommits.
import { MAX_EVIDENCE_AGE_BLOCKS, MAX_TOTAL_VOTING_POWER } from '../constants.js';
import { verifyHex, sign, addressFromPubKey, getPublicKey } from '../crypto/index.js';
import { blockBodyMismatch, blockHash, evidenceHash, proposalSigningBytes, voteSigningBytes } from '../encoding/ids.js';
import { isHex, toHex } from '../bytes.js';
import type {
  Address,
  Block,
  Commit,
  CommitSig,
  ConsensusMessage,
  ConsensusStep,
  DuplicateVoteEvidence,
  Evidence,
  Hash,
  Height,
  Proposal,
  ValidatorInfo,
  Vote,
  VoteType,
} from '../types.js';

/** Timer facility injected by the host (real setTimeout in the node, virtual in the simulator). */
export interface Timers {
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ConsensusTimeouts {
  /** base timeout per step; round r waits base + r * delta (linear backoff) */
  proposeMs: number; // 3000
  prevoteMs: number; // 1000
  precommitMs: number; // 1000
  deltaMs: number; // 500
  /** wait after commit before starting the next height (lets block time ~= blockTimeMs) */
  commitMs: number; // ~ params.blockTimeMs
  /**
   * While a height is undecided, re-send this engine's own proposal/votes of the current and
   * previous round every `rebroadcastMs` (a minimal gossip layer: lost messages and healed
   * partitions would otherwise leave every node waiting for votes that were already sent).
   */
  rebroadcastMs: number; // 2000
}

export type BlockValidity = { ok: true } | { ok: false; reason: string };

/** Signature check used by the engine: (sigHex, message, pubKeyHex) -> ok. Must never throw. */
export type SigVerifier = (sigHex: string, msg: Uint8Array, pubKeyHex: string) => boolean;

/** What the engine needs from the application (state machine + mempool). */
export interface ConsensusApp {
  /** validator set that signs blocks at `height` (the engine asks for the current and recent heights) */
  validatorsAt(height: Height): ValidatorInfo[];
  /**
   * Proposer: build a block on top of the last committed state (state.buildBlock + mempool).
   * `timeMs` is already max(now(), lastBlockTimeMs + 1).
   */
  createProposalBlock(height: Height, round: number, timeMs: number, lastCommit: Commit | null, evidence: Evidence[]): Block;
  /**
   * DETERMINISTIC validity of a block on top of the last committed state: `applyBlock` succeeds
   * on a copy (header roots, prevHash, time > last block, validatorsHash, every tx). The engine
   * does the consensus-level checks itself: proposer of header.round, lastCommit signatures
   * (verifyCommit), evidence signatures and (for fresh proposals only) clock drift. The result
   * may be cached by block hash; the engine calls this at most once per block hash per height.
   */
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
  /** time of the last committed block (genesis time when height == 1); default 0 */
  lastBlockTimeMs?: number;
  /** a fresh proposal (polRound -1) is prevoted only if |header.timeMs - now()| <= this; default 10,000 */
  maxClockDriftMs?: number;
  /** signature verifier (default verifyHex); the simulator passes a memoizing one */
  verifySig?: SigVerifier;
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
  /** evidence detected and not yet seen in a committed block */
  pendingEvidence: number;
  /** verified messages buffered for later heights */
  bufferedMessages: number;
}

/**
 * What the engine made of one network message, so the host can penalise the sender:
 *  - 'ok': accepted (counted, buffered or decided)
 *  - 'ignored': harmless but useless (stale height/round, duplicate, unknown signer, full slot)
 *  - 'invalid': provably bad (bad signature from a known validator, body that does not match its
 *    header, malformed); an honest peer never sends one, so the host should report the peer
 */
export type MessageVerdict = 'ok' | 'ignored' | 'invalid';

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
  handleMessage(msg: ConsensusMessage, fromPeer?: string): MessageVerdict;
  /** host applied blocks up to `height` by sync; jump to height+1 (pass that block's time if known) */
  syncedTo(height: Height, lastCommit: Commit, blockTimeMs?: number): void;
  status(): EngineStatus;
}

export const DEFAULT_TIMEOUTS: ConsensusTimeouts = {
  proposeMs: 3000,
  prevoteMs: 1000,
  precommitMs: 1000,
  deltaMs: 500,
  commitMs: 2000,
  rebroadcastMs: 2000,
};

/** Engine bounds (DoS protection). */
export const CONSENSUS_LIMITS = {
  /** votes/proposals for rounds further ahead than this are ignored */
  maxRoundsAhead: 64,
  /**
   * Votes and proposals for heights h+1 .. h+maxFutureHeights are buffered (after their signature
   * and signer were checked against the current validator set), later ones dropped.
   */
  maxFutureHeights: 2,
  /** proposals for a future height are buffered only for rounds 0 .. this (they carry whole blocks) */
  maxFutureProposalRound: 8,
  /** verified catch-up commits (block + commit) are buffered for heights h+1 .. h+this */
  maxFutureCommitHeights: 32,
  /** total buffered future-height messages */
  maxBufferedMessages: 4096,
  /** detected evidence kept until committed */
  maxPendingEvidence: 256,
  /** pending evidence per validator (one is enough to make the equivocation accountable) */
  maxPendingEvidencePerValidator: 4,
  /** evidence included per proposed block */
  maxEvidencePerBlock: 16,
  /** evidence older than this many blocks is not accepted in a block (same rule as the state machine) */
  maxEvidenceAgeBlocks: MAX_EVIDENCE_AGE_BLOCKS,
  /** max total voting power for the weighted proposer schedule (the state machine enforces the same bound) */
  maxSchedulePower: MAX_TOTAL_VOTING_POWER,
} as const;

// ---------------------------------------------------------------------------
// Validator-set helpers
// ---------------------------------------------------------------------------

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

/** Smallest power strictly greater than 1/3 of total (f+1): floor(total/3) + 1. */
export function oneThirdPlusPower(validators: readonly ValidatorInfo[]): number {
  return Math.floor(totalPower(validators) / 3) + 1;
}

function byAddress(a: ValidatorInfo, b: ValidatorInfo): number {
  return a.address < b.address ? -1 : a.address > b.address ? 1 : 0;
}

/**
 * Proposer of (height, round): validators sorted by address (bytewise ascending),
 * index = (height + round) mod n. (Weighted rotation can replace this when staking is on.)
 */
export function proposerFor(height: Height, round: number, validators: readonly ValidatorInfo[]): ValidatorInfo {
  if (validators.length === 0) throw new Error('empty validator set');
  const sorted = [...validators].sort(byAddress);
  return sorted[(height + round) % sorted.length] as ValidatorInfo;
}

const scheduleCache = new Map<string, ValidatorInfo[]>();

/**
 * Weighted round-robin schedule (smooth weighted round robin): one cycle of `totalPower` slots
 * in which every validator appears exactly `power` times, interleaved. Ties go to the lower
 * address. With equal powers the cycle is the address-sorted list, so the engine's
 * `weightedProposerFor` equals `proposerFor` for the v0.1 (power 1) validator sets.
 */
export function proposerSchedule(validators: readonly ValidatorInfo[]): ValidatorInfo[] {
  if (validators.length === 0) throw new Error('empty validator set');
  const sorted = [...validators].sort(byAddress);
  const key = sorted.map((v) => `${v.address}:${v.power}`).join(',');
  const hit = scheduleCache.get(key);
  if (hit) return hit;
  for (const v of sorted) {
    if (!Number.isSafeInteger(v.power) || v.power <= 0) throw new Error('validator power must be a positive integer');
  }
  const total = totalPower(sorted);
  if (total > CONSENSUS_LIMITS.maxSchedulePower) throw new Error('total voting power too large for the schedule');
  const current = sorted.map(() => 0);
  const out: ValidatorInfo[] = [];
  for (let slot = 0; slot < total; slot++) {
    let best = 0;
    for (let i = 0; i < sorted.length; i++) {
      current[i] = (current[i] as number) + (sorted[i] as ValidatorInfo).power;
      if ((current[i] as number) > (current[best] as number)) best = i;
    }
    current[best] = (current[best] as number) - total;
    out.push(sorted[best] as ValidatorInfo);
  }
  if (scheduleCache.size >= 16) scheduleCache.clear();
  scheduleCache.set(key, out);
  return out;
}

/** Proposer of (height, round) by weighted round robin. Equals `proposerFor` when all powers are equal. */
export function weightedProposerFor(height: Height, round: number, validators: readonly ValidatorInfo[]): ValidatorInfo {
  const s = proposerSchedule(validators);
  return s[(height + round) % s.length] as ValidatorInfo;
}

function isNat(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

function isHash(h: unknown): h is Hash {
  return typeof h === 'string' && h.length === 64 && isHex(h, 32);
}

/**
 * Verify a Commit: height/blockHash match, sigs unique & sorted, every signer in `validators`,
 * every precommit signature valid, signed power >= quorumPower. Never throws.
 */
export function verifyCommit(
  chainId: string,
  commit: Commit,
  validators: readonly ValidatorInfo[],
  expected: { height: Height; blockHash: Hash },
  verifySig: SigVerifier = verifyHex,
): boolean {
  try {
    if (commit === null || typeof commit !== 'object') return false;
    if (commit.height !== expected.height || commit.blockHash !== expected.blockHash) return false;
    if (!isNat(commit.height) || !isNat(commit.round) || !isHash(commit.blockHash)) return false;
    if (!Array.isArray(commit.sigs) || commit.sigs.length === 0 || commit.sigs.length > validators.length) return false;
    const set = new Map<Address, ValidatorInfo>();
    for (const v of validators) set.set(v.address, v);
    const msg = voteSigningBytes({ chainId, type: 'precommit', height: commit.height, round: commit.round, blockHash: commit.blockHash });
    let power = 0;
    let prev = '';
    for (const s of commit.sigs) {
      if (s === null || typeof s !== 'object' || typeof s.validator !== 'string' || typeof s.sig !== 'string') return false;
      if (s.validator <= prev) return false; // sorted, unique
      prev = s.validator;
      const v = set.get(s.validator);
      if (!v) return false;
      if (!verifySig(s.sig, msg, v.pubKey)) return false;
      power += v.power;
    }
    return power >= quorumPower(validators);
  } catch {
    return false;
  }
}

/** One equivocation = one (validator, height, round, type); the state machine records one evidence per key. */
export function evidenceKey(ev: Evidence): string {
  const a = ev.voteA;
  return `${a.validator}|${a.height}|${a.round}|${a.type}`;
}

/** Canonical order of the two votes in duplicate-vote evidence (so every detector builds the same bytes). */
export function makeDuplicateVoteEvidence(a: Vote, b: Vote): DuplicateVoteEvidence {
  const ka = `${a.blockHash ?? ''}|${a.sig}`;
  const kb = `${b.blockHash ?? ''}|${b.sig}`;
  return ka <= kb ? { kind: 'duplicate_vote', voteA: a, voteB: b } : { kind: 'duplicate_vote', voteA: b, voteB: a };
}

/**
 * Verify duplicate-vote evidence: same validator, type, height and round; different blockHash;
 * canonical order; both signatures valid; validator in `validators` (the set at that height).
 * Never throws.
 */
export function verifyEvidence(
  chainId: string,
  ev: Evidence,
  validators: readonly ValidatorInfo[],
  verifySig: SigVerifier = verifyHex,
): boolean {
  try {
    if (ev === null || typeof ev !== 'object' || ev.kind !== 'duplicate_vote') return false;
    const { voteA: a, voteB: b } = ev;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
    if (a.validator !== b.validator || a.type !== b.type || a.height !== b.height || a.round !== b.round) return false;
    if (a.type !== 'prevote' && a.type !== 'precommit') return false;
    if (!isNat(a.height) || a.height < 1 || !isNat(a.round)) return false;
    if (a.blockHash === b.blockHash) return false;
    for (const x of [a.blockHash, b.blockHash]) if (x !== null && !isHash(x)) return false;
    const canon = makeDuplicateVoteEvidence(a, b);
    if (canon.voteA !== a) return false;
    const v = validators.find((x) => x.address === a.validator);
    if (!v) return false;
    return verifySig(a.sig, voteSigningBytes({ chainId, ...a }), v.pubKey) && verifySig(b.sig, voteSigningBytes({ chainId, ...b }), v.pubKey);
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

/**
 * Votes of one type in one round: validator -> its distinct signed votes (first one first).
 * An equivocator's conflicting vote is kept (at most MAX_VOTES_PER_SLOT) and counted for the
 * block it names. This is safe: two quorums for different values in the same round overlap in
 * > 1/3 of the power, which can only happen if > 1/3 equivocate. It is also needed for
 * liveness: if each node counted only the first vote it happened to receive, an equivocator
 * could split the honest nodes' tallies forever.
 */
type VoteSlot = Map<Address, Vote[]>;
const MAX_VOTES_PER_SLOT = 2;

interface RoundState {
  prevotes: VoteSlot;
  precommits: VoteSlot;
  /** validators that sent any message in this round (for the f+1 round skip) */
  seen: Set<Address>;
  prevoteTimeoutScheduled: boolean;
  precommitTimeoutScheduled: boolean;
  /** L36 executed for this round */
  polkaHandled: boolean;
}

interface ProposalRec {
  proposal: Proposal;
  hash: Hash;
}

interface Decision {
  block: Block;
  hash: Hash;
  round: number;
  commit: Commit;
}

interface HeightState {
  height: Height;
  validators: ValidatorInfo[];
  byAddr: Map<Address, ValidatorInfo>;
  quorum: number;
  skipPower: number;
  round: number;
  step: ConsensusStep;
  started: boolean;
  lockedRound: number;
  lockedBlock: Block | null;
  lockedHash: Hash | null;
  validRound: number;
  validBlock: Block | null;
  validHash: Hash | null;
  proposals: Map<number, ProposalRec>;
  rounds: Map<number, RoundState>;
  blocks: Map<Hash, Block>;
  /** structural + app validity per block hash (no time check) */
  validity: Map<Hash, BlockValidity>;
  /** (round,type) for which this engine already signed a vote */
  signed: Set<string>;
  decision: Decision | null;
  /** this engine's own signed messages at this height (for rebroadcast) */
  own: { round: number; msg: ConsensusMessage }[];
  /** am I a member of this height's validator set? */
  member: boolean;
}

export function createEngine(config: EngineConfig): ConsensusEngine {
  const timeouts: ConsensusTimeouts = { ...DEFAULT_TIMEOUTS, ...(config.timeouts ?? {}) };
  const verifySig: SigVerifier = config.verifySig ?? verifyHex;
  const maxDrift = config.maxClockDriftMs ?? 10_000;
  const chainId = config.chainId;
  const app = config.app;
  const log = config.log ?? (() => {});

  if (!isNat(config.height) || config.height < 1) throw new Error('engine height must be >= 1');
  if (config.height === 1 && config.lastCommit !== null) throw new Error('lastCommit must be null at height 1');
  if (config.height > 1 && config.lastCommit === null) throw new Error('lastCommit required above height 1');
  if (config.validators.length === 0) throw new Error('empty validator set');

  const privKey = config.privKey;
  const selfPub: string | null = privKey ? toHex(getPublicKey(privKey)) : null;
  const self: Address | null = selfPub ? addressFromPubKey(selfPub) : null;

  let stopped = false;
  let started = false;
  let lastCommit: Commit | null = config.lastCommit;
  let lastBlockTimeMs = config.lastBlockTimeMs ?? 0;
  const timers = new Set<unknown>();
  /** future-height messages (already verified against the current set), keyed by height */
  const future = new Map<Height, ConsensusMessage[]>();
  /** dedupe keys of the buffered messages, per height */
  const futureKeys = new Map<Height, Set<string>>();
  /** buffered votes per (round, type, validator) slot, per height */
  const futureSlots = new Map<Height, Map<string, number>>();
  let futureCount = 0;
  /**
   * Detected equivocations not yet seen in a committed block, at most one per
   * (validator, height, round, type) key (the state machine records one per key too).
   */
  const pendingEvidence = new Map<string, Evidence>();
  /** keys already detected (pruned below the current height: older votes are never processed) */
  const knownEvidence = new Map<string, Height>();

  let hs: HeightState = newHeightState(config.height, config.validators);

  // re-entrancy: handlers enqueue work, `pump` runs rules to a fixed point
  let processing = false;

  function newHeightState(height: Height, validators: ValidatorInfo[]): HeightState {
    const byAddr = new Map<Address, ValidatorInfo>();
    for (const v of validators) byAddr.set(v.address, v);
    return {
      height,
      validators,
      byAddr,
      quorum: quorumPower(validators),
      skipPower: oneThirdPlusPower(validators),
      round: 0,
      step: 'propose',
      started: false,
      lockedRound: -1,
      lockedBlock: null,
      lockedHash: null,
      validRound: -1,
      validBlock: null,
      validHash: null,
      proposals: new Map(),
      rounds: new Map(),
      blocks: new Map(),
      validity: new Map(),
      signed: new Set(),
      decision: null,
      own: [],
      member: self !== null && byAddr.has(self),
    };
  }

  function roundState(r: number): RoundState {
    let rs = hs.rounds.get(r);
    if (!rs) {
      rs = {
        prevotes: new Map(),
        precommits: new Map(),
        seen: new Set(),
        prevoteTimeoutScheduled: false,
        precommitTimeoutScheduled: false,
        polkaHandled: false,
      };
      hs.rounds.set(r, rs);
    }
    return rs;
  }

  // ---- timers -------------------------------------------------------------

  function schedule(ms: number, fn: () => void): void {
    const handle: unknown = config.timers.setTimeout(() => {
      timers.delete(handle);
      if (stopped) return;
      fn();
      pump();
    }, ms);
    timers.add(handle);
  }

  function clearAllTimers(): void {
    for (const t of timers) config.timers.clearTimeout(t);
    timers.clear();
  }

  function timeoutFor(base: number, round: number): number {
    return base + round * timeouts.deltaMs;
  }

  // ---- signing --------------------------------------------------------------

  function signVote(type: VoteType, round: number, hash: Hash | null): void {
    if (!privKey || !self || !hs.member) return;
    const key = `${round}/${type}`;
    if (hs.signed.has(key)) return; // never sign twice for the same (h, r, type)
    hs.signed.add(key);
    const sig = toHex(sign(voteSigningBytes({ chainId, type, height: hs.height, round, blockHash: hash }), privKey));
    const vote: Vote = { type, height: hs.height, round, blockHash: hash, validator: self, sig };
    addVote(vote, true);
    const msg: ConsensusMessage = { kind: 'vote', vote };
    hs.own.push({ round, msg });
    config.onBroadcast(msg);
  }

  // ---- rules ------------------------------------------------------------------

  function scheduleRebroadcast(): void {
    const h = hs.height;
    schedule(timeouts.rebroadcastMs, () => {
      if (hs.height !== h || hs.decision) return;
      for (const o of hs.own) if (o.round >= hs.round - 1) config.onBroadcast(o.msg);
      relayPolka();
      scheduleRebroadcast();
    });
  }

  /**
   * Re-send the prevotes that justify our validBlock (the polka of validRound, signed by others).
   * A node locked in an old round only moves when it sees a re-proposal WITH its POL prevotes
   * (L28); peers that missed that round (partition, loss) would otherwise never get them, since
   * everyone re-sends only its own recent messages. Votes are signed, so relaying is safe.
   */
  function relayPolka(): void {
    if (hs.validRound < 0 || hs.validHash === null) return;
    const rs = hs.rounds.get(hs.validRound);
    if (!rs) return;
    for (const list of rs.prevotes.values()) {
      const v = list.find((x) => x.blockHash === hs.validHash);
      if (v && v.validator !== self) config.onBroadcast({ kind: 'vote', vote: v });
    }
  }

  function startRound(r: number): void {
    hs.round = r;
    hs.step = 'propose';
    hs.started = true;
    log('round', { height: hs.height, round: r });
    const proposer = weightedProposerFor(hs.height, r, hs.validators);
    if (privKey && self && hs.member && proposer.address === self && !hs.proposals.has(r)) {
      let block: Block | null = null;
      let polRound = -1;
      if (hs.validBlock) {
        block = hs.validBlock;
        polRound = hs.validRound;
      } else {
        try {
          const timeMs = Math.max(config.now(), lastBlockTimeMs + 1);
          const ev = selectEvidence();
          block = app.createProposalBlock(hs.height, r, timeMs, lastCommit, ev);
          // evidence the state machine dropped from the block is permanently invalid there
          // (already recorded, validator gone, too old): forget it so it cannot crowd the pool
          const included = new Set(block.evidence.map(evidenceKey));
          for (const e of ev) if (!included.has(evidenceKey(e))) pendingEvidence.delete(evidenceKey(e));
        } catch (e) {
          log('createProposalBlock failed', { error: String(e) });
          block = null;
        }
      }
      if (block) {
        const hash = blockHash(block.header);
        const sig = toHex(sign(proposalSigningBytes({ chainId, height: hs.height, round: r, polRound, blockHash: hash }), privKey));
        const proposal: Proposal = { height: hs.height, round: r, polRound, block, proposer: self, sig };
        acceptProposal(proposal, hash);
        const msg: ConsensusMessage = { kind: 'proposal', proposal };
        hs.own.push({ round: r, msg });
        config.onBroadcast(msg);
        if (polRound >= 0) relayPolka(); // the POL prevotes that let locked peers accept it
      }
    }
    const h = hs.height;
    schedule(timeoutFor(timeouts.proposeMs, r), () => {
      // L57 OnTimeoutPropose
      if (hs.height === h && hs.round === r && hs.step === 'propose') {
        signVote('prevote', r, null);
        hs.step = 'prevote';
      }
    });
  }

  /**
   * Evidence for the next proposal: only heights strictly below this one and within the age
   * limit (the same rule computeValidity and the state machine apply), picked round-robin across
   * validators so one equivocator cannot crowd out another.
   */
  function selectEvidence(): Evidence[] {
    const byVal = new Map<Address, Evidence[]>();
    for (const ev of pendingEvidence.values()) {
      const h = ev.voteA.height;
      if (h >= hs.height || hs.height - h > CONSENSUS_LIMITS.maxEvidenceAgeBlocks) continue;
      const list = byVal.get(ev.voteA.validator) ?? [];
      list.push(ev);
      byVal.set(ev.voteA.validator, list);
    }
    const lists = [...byVal.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([, l]) => l.sort((x, y) => x.voteA.height - y.voteA.height || (evidenceKey(x) < evidenceKey(y) ? -1 : 1)));
    const out: Evidence[] = [];
    for (let i = 0; out.length < CONSENSUS_LIMITS.maxEvidencePerBlock; i++) {
      let any = false;
      for (const l of lists) {
        const e = l[i];
        if (!e) continue;
        any = true;
        out.push(e);
        if (out.length >= CONSENSUS_LIMITS.maxEvidencePerBlock) break;
      }
      if (!any) break;
    }
    return out;
  }

  /** consensus-level + app validity of a block at this height (cached per hash); no time check */
  function blockValid(block: Block, hash: Hash): boolean {
    const cached = hs.validity.get(hash);
    if (cached) return cached.ok;
    const res = computeValidity(block);
    if (!res.ok) log('invalid block', { height: hs.height, hash, reason: res.reason });
    hs.validity.set(hash, res);
    return res.ok;
  }

  function computeValidity(block: Block): BlockValidity {
    try {
      const hd = block.header;
      if (hd.chainId !== chainId) return { ok: false, reason: 'chainId' };
      const mismatch = blockBodyMismatch(block); // defence in depth: callers already checked
      if (mismatch !== null) return { ok: false, reason: mismatch };
      if (hd.height !== hs.height) return { ok: false, reason: 'height' };
      if (!isNat(hd.round)) return { ok: false, reason: 'round' };
      if (weightedProposerFor(hs.height, hd.round, hs.validators).address !== hd.proposer) {
        return { ok: false, reason: 'wrong proposer for header.round' };
      }
      if (!isNat(hd.timeMs) || hd.timeMs <= lastBlockTimeMs) return { ok: false, reason: 'time not after last block' };
      // commit certificate of the previous height
      if (hs.height === 1) {
        if (block.lastCommit !== null) return { ok: false, reason: 'lastCommit at height 1' };
      } else {
        if (!lastCommit || block.lastCommit === null) return { ok: false, reason: 'missing lastCommit' };
        if (hd.prevHash !== lastCommit.blockHash) return { ok: false, reason: 'prevHash' };
        const prevVals = app.validatorsAt(hs.height - 1);
        if (!verifyCommit(chainId, block.lastCommit, prevVals, { height: hs.height - 1, blockHash: hd.prevHash }, verifySig)) {
          return { ok: false, reason: 'bad lastCommit' };
        }
      }
      // evidence
      if (!Array.isArray(block.evidence) || block.evidence.length > CONSENSUS_LIMITS.maxEvidencePerBlock) {
        return { ok: false, reason: 'evidence count' };
      }
      const seenEv = new Set<Hash>();
      for (const ev of block.evidence) {
        const eh = evidenceHash(ev);
        if (seenEv.has(eh)) return { ok: false, reason: 'duplicate evidence' };
        seenEv.add(eh);
        const evH = ev.voteA.height;
        if (!isNat(evH) || evH >= hs.height || hs.height - evH > CONSENSUS_LIMITS.maxEvidenceAgeBlocks) {
          return { ok: false, reason: 'evidence height' };
        }
        if (!verifyEvidence(chainId, ev, app.validatorsAt(evH), verifySig)) return { ok: false, reason: 'bad evidence' };
      }
      return app.validateProposalBlock(block);
    } catch (e) {
      return { ok: false, reason: `exception: ${String(e)}` };
    }
  }

  function timely(block: Block): boolean {
    const now = config.now();
    const t = block.header.timeMs;
    return t <= now + maxDrift && t >= now - maxDrift;
  }

  /** power of validators that voted for `hash` (null = nil) in this slot */
  function powerFor(slot: VoteSlot, hash: Hash | null): number {
    let p = 0;
    for (const [a, list] of slot) if (list.some((v) => v.blockHash === hash)) p += hs.byAddr.get(a)?.power ?? 0;
    return p;
  }

  function prevotePower(r: number, hash: Hash | null): number {
    const rs = hs.rounds.get(r);
    return rs ? powerFor(rs.prevotes, hash) : 0;
  }

  /** power of validators that voted anything in this slot (each counted once) */
  function anyPower(slot: VoteSlot): number {
    let p = 0;
    for (const a of slot.keys()) p += hs.byAddr.get(a)?.power ?? 0;
    return p;
  }

  function buildCommit(round: number, hash: Hash): Commit {
    const rs = roundState(round);
    const sigs: CommitSig[] = [];
    for (const list of rs.precommits.values()) {
      const v = list.find((x) => x.blockHash === hash);
      if (v) sigs.push({ validator: v.validator, sig: v.sig });
    }
    sigs.sort((a, b) => (a.validator < b.validator ? -1 : a.validator > b.validator ? 1 : 0));
    return { height: hs.height, round, blockHash: hash, sigs };
  }

  /** one pass over the upon-rules; returns true if anything changed */
  function step(): boolean {
    if (stopped || !hs.started || hs.decision) return false;
    const h = hs.height;

    // L49: decide on >2/3 precommits for a block we know and consider valid (any round)
    for (const [r, rs] of hs.rounds) {
      const candidates = new Set<Hash>();
      for (const list of rs.precommits.values()) for (const v of list) if (v.blockHash !== null) candidates.add(v.blockHash);
      for (const hash of candidates) {
        if (powerFor(rs.precommits, hash) < hs.quorum) continue;
        const block = hs.blocks.get(hash);
        if (!block) continue; // wait for the block (proposal or catch-up commit message)
        if (!blockValid(block, hash)) {
          log('quorum precommitted an invalid block', { height: h, hash });
          continue;
        }
        decide(block, hash, r, buildCommit(r, hash), false);
        return true;
      }
    }

    // L55: f+1 validators in a higher round -> skip to it
    let skipTo = -1;
    for (const [r, rs] of hs.rounds) {
      if (r <= hs.round) continue;
      let p = 0;
      for (const a of rs.seen) p += hs.byAddr.get(a)?.power ?? 0;
      if (p >= hs.skipPower && r > skipTo) skipTo = r;
    }
    if (skipTo > hs.round) {
      startRound(skipTo);
      return true;
    }

    const r = hs.round;
    const rec = hs.proposals.get(r);
    const rs = roundState(r);

    if (hs.step === 'propose' && rec) {
      const p = rec.proposal;
      const block = p.block;
      if (p.polRound === -1) {
        // L22
        const ok = blockValid(block, rec.hash) && timely(block) && (hs.lockedRound === -1 || hs.lockedHash === rec.hash);
        signVote('prevote', r, ok ? rec.hash : null);
        hs.step = 'prevote';
        return true;
      }
      if (p.polRound < r && prevotePower(p.polRound, rec.hash) >= hs.quorum) {
        // L28
        const ok = blockValid(block, rec.hash) && (hs.lockedRound <= p.polRound || hs.lockedHash === rec.hash);
        signVote('prevote', r, ok ? rec.hash : null);
        hs.step = 'prevote';
        return true;
      }
    }

    // L34
    if (hs.step === 'prevote' && !rs.prevoteTimeoutScheduled && anyPower(rs.prevotes) >= hs.quorum) {
      rs.prevoteTimeoutScheduled = true;
      schedule(timeoutFor(timeouts.prevoteMs, r), () => {
        // L61 OnTimeoutPrevote
        if (hs.height === h && hs.round === r && hs.step === 'prevote') {
          signVote('precommit', r, null);
          hs.step = 'precommit';
        }
      });
      return true;
    }

    // L36
    if (rec && !rs.polkaHandled && (hs.step === 'prevote' || hs.step === 'precommit') && prevotePower(r, rec.hash) >= hs.quorum) {
      if (blockValid(rec.proposal.block, rec.hash)) {
        rs.polkaHandled = true;
        if (hs.step === 'prevote') {
          hs.lockedRound = r;
          hs.lockedBlock = rec.proposal.block;
          hs.lockedHash = rec.hash;
          signVote('precommit', r, rec.hash);
          hs.step = 'precommit';
        }
        hs.validRound = r;
        hs.validBlock = rec.proposal.block;
        hs.validHash = rec.hash;
        return true;
      }
    }

    // L44
    if (hs.step === 'prevote' && prevotePower(r, null) >= hs.quorum) {
      signVote('precommit', r, null);
      hs.step = 'precommit';
      return true;
    }

    // L47
    if (!rs.precommitTimeoutScheduled && anyPower(rs.precommits) >= hs.quorum) {
      rs.precommitTimeoutScheduled = true;
      schedule(timeoutFor(timeouts.precommitMs, r), () => {
        // L65 OnTimeoutPrecommit
        if (hs.height === h && hs.round === r && !hs.decision) startRound(r + 1);
      });
      return true;
    }
    return false;
  }

  function pump(): void {
    if (processing) return;
    processing = true;
    try {
      let guard = 0;
      while (step()) {
        if (++guard > 10_000) throw new Error('consensus rule loop did not converge');
      }
    } finally {
      processing = false;
    }
  }

  function decide(block: Block, hash: Hash, round: number, commit: Commit, viaCatchup: boolean): void {
    const height = hs.height;
    hs.decision = { block, hash, round, commit };
    hs.step = 'commit';
    lastBlockTimeMs = block.header.timeMs;
    for (const ev of block.evidence) pendingEvidence.delete(evidenceKey(ev));
    log('commit', { height, round, hash, viaCatchup });
    clearAllTimers();
    config.onCommit(block, commit);
    if (stopped) return;
    if (viaCatchup) {
      enterHeight(height + 1, commit);
    } else {
      schedule(timeouts.commitMs, () => {
        if (hs.height === height && hs.decision) enterHeight(height + 1, hs.decision.commit);
      });
    }
  }

  function enterHeight(height: Height, commit: Commit): void {
    clearAllTimers();
    lastCommit = commit;
    const validators = app.validatorsAt(height);
    if (validators.length === 0) throw new Error(`empty validator set at height ${height}`);
    hs = newHeightState(height, validators);
    for (const [k, h] of knownEvidence) if (h < height) knownEvidence.delete(k);
    for (const [k, ev] of pendingEvidence) if (height - ev.voteA.height > CONSENSUS_LIMITS.maxEvidenceAgeBlocks) pendingEvidence.delete(k);
    // drop stale buffered heights, take this one's messages
    let replay: ConsensusMessage[] = [];
    for (const k of [...future.keys()]) {
      if (k > height) continue;
      const msgs = future.get(k) ?? [];
      future.delete(k);
      futureKeys.delete(k);
      futureSlots.delete(k);
      futureCount -= msgs.length;
      if (k === height) replay = msgs;
    }
    for (const m of replay) {
      ingest(m);
      // a buffered catch-up commit may already have decided this height and moved on
      if (hs.height !== height || stopped) return;
    }
    scheduleRebroadcast();
    startRound(0);
    pump();
  }

  // ---- message intake ----------------------------------------------------------

  function pushFuture(height: Height, key: string, msg: ConsensusMessage): MessageVerdict {
    if (futureCount >= CONSENSUS_LIMITS.maxBufferedMessages) return 'ignored';
    let keys = futureKeys.get(height);
    if (!keys) {
      keys = new Set();
      futureKeys.set(height, keys);
    }
    if (keys.has(key)) return 'ignored';
    keys.add(key);
    let arr = future.get(height);
    if (!arr) {
      arr = [];
      future.set(height, arr);
    }
    arr.push(msg);
    futureCount++;
    return 'ok';
  }

  /**
   * Buffer a message for a later height, but only after checking it the way it will be checked
   * at that height, against the CURRENT validator set (normally the next one too; after a set
   * change honest messages that fail this are re-sent by the rebroadcast / re-requested by sync).
   * Nothing unsigned or unverified is kept: an attacker cannot park memory here.
   */
  function bufferFuture(height: Height, msg: ConsensusMessage): MessageVerdict {
    if (msg.kind === 'vote') {
      if (height > hs.height + CONSENSUS_LIMITS.maxFutureHeights) return 'ignored';
      const v = msg.vote;
      if (v.type !== 'prevote' && v.type !== 'precommit') return 'invalid';
      if (!isNat(v.round) || v.round > CONSENSUS_LIMITS.maxRoundsAhead) return 'ignored';
      if (v.blockHash !== null && !isHash(v.blockHash)) return 'invalid';
      if (typeof v.sig !== 'string' || typeof v.validator !== 'string') return 'invalid';
      const val = hs.byAddr.get(v.validator);
      if (!val) return 'ignored';
      const slot = `v/${v.round}/${v.type}/${v.validator}`;
      const voteKey = `${slot}/${v.blockHash ?? 'nil'}`;
      const keys = futureKeys.get(height);
      if (keys?.has(voteKey)) return 'ignored';
      if ((futureSlots.get(height)?.get(slot) ?? 0) >= MAX_VOTES_PER_SLOT) return 'ignored';
      if (!verifySig(v.sig, voteSigningBytes({ chainId, type: v.type, height: v.height, round: v.round, blockHash: v.blockHash }), val.pubKey)) {
        return 'invalid';
      }
      const res = pushFuture(height, voteKey, msg);
      if (res === 'ok') {
        let slots = futureSlots.get(height);
        if (!slots) {
          slots = new Map();
          futureSlots.set(height, slots);
        }
        slots.set(slot, (slots.get(slot) ?? 0) + 1);
      }
      return res;
    }
    if (msg.kind === 'proposal') {
      if (height > hs.height + CONSENSUS_LIMITS.maxFutureHeights) return 'ignored';
      const p = msg.proposal;
      if (!isNat(p.round) || p.round > CONSENSUS_LIMITS.maxFutureProposalRound) return 'ignored';
      if (!Number.isSafeInteger(p.polRound) || p.polRound < -1 || p.polRound >= p.round) return 'invalid';
      if (futureKeys.get(height)?.has(`p/${p.round}`)) return 'ignored';
      const expected = weightedProposerFor(height, p.round, hs.validators);
      if (p.proposer !== expected.address) return 'ignored';
      const block = p.block;
      if (!block || typeof block !== 'object' || !block.header || block.header.height !== height) return 'invalid';
      const hash = blockHash(block.header);
      if (!verifySig(p.sig, proposalSigningBytes({ chainId, height: p.height, round: p.round, polRound: p.polRound, blockHash: hash }), expected.pubKey)) {
        return 'invalid';
      }
      if (blockBodyMismatch(block) !== null) return 'invalid';
      return pushFuture(height, `p/${p.round}`, msg);
    }
    if (msg.kind === 'commit') {
      if (height > hs.height + CONSENSUS_LIMITS.maxFutureCommitHeights) return 'ignored';
      if (futureKeys.get(height)?.has('c')) return 'ignored';
      const { block, commit } = msg;
      if (!block || !block.header || !commit || block.header.height !== height) return 'invalid';
      const hash = blockHash(block.header);
      if (hash !== commit.blockHash) return 'invalid';
      if (!verifyCommit(chainId, commit, hs.validators, { height, blockHash: hash }, verifySig)) return 'ignored';
      if (blockBodyMismatch(block) !== null) return 'invalid';
      return pushFuture(height, 'c', msg);
    }
    return 'invalid';
  }

  function roundInWindow(r: number): boolean {
    return isNat(r) && r <= hs.round + CONSENSUS_LIMITS.maxRoundsAhead;
  }

  function acceptProposal(p: Proposal, hash: Hash): void {
    hs.proposals.set(p.round, { proposal: p, hash });
    if (!hs.blocks.has(hash)) hs.blocks.set(hash, p.block);
    roundState(p.round).seen.add(p.proposer);
  }

  function onProposal(p: Proposal): MessageVerdict {
    if (!roundInWindow(p.round)) return 'ignored';
    if (!Number.isSafeInteger(p.polRound) || p.polRound < -1 || p.polRound >= p.round) return 'invalid';
    const expected = weightedProposerFor(hs.height, p.round, hs.validators);
    if (p.proposer !== expected.address) return 'ignored';
    if (hs.proposals.has(p.round)) return 'ignored'; // first valid proposal per round wins
    const block = p.block;
    if (!block || typeof block !== 'object' || !block.header) return 'invalid';
    const hash = blockHash(block.header);
    if (!verifySig(p.sig, proposalSigningBytes({ chainId, height: p.height, round: p.round, polRound: p.polRound, blockHash: hash }), expected.pubKey)) {
      return 'invalid';
    }
    if (block.header.height !== hs.height || !isNat(block.header.round)) return 'invalid';
    if (p.polRound === -1 ? block.header.round !== p.round : block.header.round > p.polRound) return 'invalid';
    // The proposer signs the header hash only: a relay can swap the body. Never let a body that
    // does not match its header into hs.blocks / the validity cache keyed by that hash.
    const mismatch = blockBodyMismatch(block);
    if (mismatch !== null) {
      log('dropped proposal: body does not match header', { height: hs.height, round: p.round, reason: mismatch });
      return 'invalid';
    }
    acceptProposal(p, hash);
    return 'ok';
  }

  function addVote(v: Vote, own: boolean): void {
    const rs = roundState(v.round);
    const slot = v.type === 'prevote' ? rs.prevotes : rs.precommits;
    const list = slot.get(v.validator);
    if (list) {
      if (own || list.some((x) => x.blockHash === v.blockHash)) return;
      // a full slot ignores further conflicting votes: one evidence per (h, r, type) is enough
      if (list.length >= MAX_VOTES_PER_SLOT) return;
      reportEquivocation(list[0] as Vote, v);
      list.push(v);
    } else {
      slot.set(v.validator, [v]);
    }
    rs.seen.add(v.validator);
    // late precommits for the decided block extend the commit certificate used in the next block
    if (hs.decision && v.type === 'precommit' && v.round === hs.decision.round && v.blockHash === hs.decision.hash) {
      const bigger = buildCommit(v.round, v.blockHash);
      if (bigger.sigs.length > hs.decision.commit.sigs.length) hs.decision.commit = bigger;
    }
  }

  function onVote(v: Vote): MessageVerdict {
    if (v.type !== 'prevote' && v.type !== 'precommit') return 'invalid';
    if (!roundInWindow(v.round)) return 'ignored';
    if (v.blockHash !== null && !isHash(v.blockHash)) return 'invalid';
    if (typeof v.sig !== 'string' || typeof v.validator !== 'string') return 'invalid';
    const val = hs.byAddr.get(v.validator);
    if (!val) return 'ignored';
    const rs = hs.rounds.get(v.round);
    const prior = rs ? (v.type === 'prevote' ? rs.prevotes : rs.precommits).get(v.validator) : undefined;
    if (prior && prior.some((x) => x.blockHash === v.blockHash)) return 'ignored'; // already counted for this block (or nil)
    if (prior && prior.length >= MAX_VOTES_PER_SLOT) return 'ignored'; // full slot: no signature work
    if (!verifySig(v.sig, voteSigningBytes({ chainId, type: v.type, height: v.height, round: v.round, blockHash: v.blockHash }), val.pubKey)) {
      return 'invalid';
    }
    addVote(v, false);
    return 'ok';
  }

  function reportEquivocation(a: Vote, b: Vote): void {
    const ev = makeDuplicateVoteEvidence(a, b);
    const key = evidenceKey(ev);
    if (knownEvidence.has(key)) return;
    knownEvidence.set(key, a.height);
    if (pendingEvidence.size < CONSENSUS_LIMITS.maxPendingEvidence) {
      let mine = 0;
      for (const e of pendingEvidence.values()) if (e.voteA.validator === a.validator) mine++;
      if (mine < CONSENSUS_LIMITS.maxPendingEvidencePerValidator) pendingEvidence.set(key, ev);
    }
    log('equivocation', { validator: a.validator, height: a.height, round: a.round, type: a.type });
    config.onEvidence?.(ev);
  }

  function onCommitMsg(block: Block, commit: Commit): MessageVerdict {
    if (hs.decision) return 'ignored';
    if (!block || !block.header || !commit || commit.height !== hs.height || block.header.height !== hs.height) return 'invalid';
    const hash = blockHash(block.header);
    if (hash !== commit.blockHash) return 'invalid';
    if (!verifyCommit(chainId, commit, hs.validators, { height: hs.height, blockHash: hash }, verifySig)) return 'invalid';
    // the commit signs the header hash only: check the body before it can be cached or decided
    const mismatch = blockBodyMismatch(block);
    if (mismatch !== null) {
      log('dropped catch-up block: body does not match header', { height: hs.height, reason: mismatch });
      return 'invalid';
    }
    if (!hs.blocks.has(hash)) hs.blocks.set(hash, block);
    const known = hs.blocks.get(hash) as Block;
    if (!blockValid(known, hash)) {
      log('catch-up commit for a block we consider invalid', { height: hs.height, hash });
      return 'ignored';
    }
    // decide the body that was validated, never the one in this message
    decide(known, hash, commit.round, commit, true);
    return 'ok';
  }

  function msgHeight(msg: ConsensusMessage): number | null {
    switch (msg.kind) {
      case 'proposal':
        return msg.proposal?.height ?? null;
      case 'vote':
        return msg.vote?.height ?? null;
      case 'commit':
        return msg.commit?.height ?? null;
      default:
        return null;
    }
  }

  /** route one message without running the rules */
  function ingest(msg: ConsensusMessage): MessageVerdict {
    const h = msgHeight(msg);
    if (!isNat(h)) return 'invalid';
    if (h > hs.height) return bufferFuture(h, msg);
    if (h < hs.height) return 'ignored';
    if (msg.kind === 'proposal') return onProposal(msg.proposal);
    if (msg.kind === 'vote') return onVote(msg.vote);
    if (msg.kind === 'commit') return onCommitMsg(msg.block, msg.commit);
    return 'invalid';
  }

  return {
    start(): void {
      if (started || stopped) return;
      started = true;
      scheduleRebroadcast();
      startRound(0);
      pump();
    },
    stop(): void {
      stopped = true;
      clearAllTimers();
    },
    handleMessage(msg: ConsensusMessage, fromPeer?: string): MessageVerdict {
      if (stopped) return 'ignored';
      if (msg === null || typeof msg !== 'object') return 'invalid';
      let verdict: MessageVerdict;
      try {
        verdict = ingest(msg);
      } catch (e) {
        log('dropped malformed message', { fromPeer: fromPeer ?? null, error: String(e) });
        return 'invalid';
      }
      if (started) pump();
      return verdict;
    },
    syncedTo(height: Height, commit: Commit, blockTimeMs?: number): void {
      if (stopped || !isNat(height) || height < hs.height || commit.height !== height) return;
      if (blockTimeMs !== undefined && isNat(blockTimeMs) && blockTimeMs > lastBlockTimeMs) lastBlockTimeMs = blockTimeMs;
      for (const k of [...future.keys()]) {
        if (k > height) continue;
        futureCount -= future.get(k)?.length ?? 0;
        future.delete(k);
        futureKeys.delete(k);
        futureSlots.delete(k);
      }
      enterHeight(height + 1, commit);
    },
    status(): EngineStatus {
      return {
        height: hs.height,
        round: hs.round,
        step: hs.step,
        lockedRound: hs.lockedRound,
        lockedBlockHash: hs.lockedHash,
        validRound: hs.validRound,
        validBlockHash: hs.validHash,
        self,
        pendingEvidence: pendingEvidence.size,
        bufferedMessages: futureCount,
      };
    },
  };
}
