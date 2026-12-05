// OWNER: core-chain agent. Block execution, end-of-block processing and epoch end.
import { MAX_EVIDENCE_AGE_BLOCKS, PROTOCOL_VERSION, TOTAL_SUPPLY } from '../constants.js';
import { verifyHex } from '../crypto/index.js';
import {
  blockHash,
  commitHash,
  evidenceRootOf,
  txRootOf,
  validatorsHash,
  verifyVoteSig,
  voteSigningBytes,
} from '../encoding/ids.js';
import { epochEndHeight, epochOf, epochStartHeight, isEpochEnd } from '../genesis/index.js';
import { blockSubsidy, computeEpochRewards, emissionCapForEpoch, idiv, mintedThrough } from '../rewards/index.js';
import type {
  Address,
  ApplyBlockResult,
  Block,
  BlockHeader,
  BuildBlockInput,
  BuildBlockResult,
  ChainEvent,
  ChainState,
  Commit,
  EpochResult,
  Evidence,
  Height,
  ModerationCase,
  Post,
  RewardEntry,
  SignedTx,
  TxContext,
  TxReceipt,
} from '../types.js';
import { validateBlockShape } from '../validate/index.js';
import { addVesting, emptyAccount, normalizedAccount } from './account.js';
import { cloneState, stateRoot, supplyInvariant } from './snapshot.js';
import { applyTx } from './tx.js';

class BlockError extends Error {}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** floor(2 * total / 3) + 1 over the given set (same rule as consensus quorumPower). */
function quorumOf(validators: ChainState['validators']): number {
  let total = 0;
  for (const v of validators) total += v.power;
  return idiv(2 * total, 3) + 1;
}

/**
 * Checks `lastCommit` of block `height` against the state BEFORE that block (validator set of
 * height-1): height-1, blockHash == state.lastBlockHash, sigs sorted by validator and unique,
 * every signer in the set with a valid precommit signature, power >= quorum. Null at height 1.
 * Returns an error string or null. The state machine checks this itself because validator
 * rewards are paid per included signature.
 */
export function checkLastCommit(state: ChainState, lastCommit: Commit | null, height: Height): string | null {
  if (height === 1) return lastCommit === null ? null : 'lastCommit must be null at height 1';
  if (lastCommit === null) return 'missing lastCommit';
  if (lastCommit.height !== height - 1) return 'lastCommit height mismatch';
  if (lastCommit.blockHash !== state.lastBlockHash) return 'lastCommit is not for the previous block';
  const byAddr = new Map(state.validators.map((v) => [v.address, v]));
  const msg = voteSigningBytes({
    chainId: state.chainId,
    type: 'precommit',
    height: lastCommit.height,
    round: lastCommit.round,
    blockHash: lastCommit.blockHash,
  });
  let power = 0;
  let prev: string | null = null;
  for (const s of lastCommit.sigs) {
    if (prev !== null && s.validator <= prev) return 'lastCommit sigs not sorted/unique';
    prev = s.validator;
    const v = byAddr.get(s.validator);
    if (!v) return `lastCommit signer ${s.validator} is not a validator`;
    if (!verifyHex(s.sig, msg, v.pubKey)) return `lastCommit signature of ${s.validator} is invalid`;
    power += v.power;
  }
  if (power < quorumOf(state.validators)) return 'lastCommit has less than 2/3 voting power';
  return null;
}

/** Start of block (MUTATES draft): lastCommit -> validator points, pending validator set activation. */
function beginBlock(draft: ChainState, height: Height, lastCommit: Commit | null): ChainEvent[] {
  const err = checkLastCommit(draft, lastCommit, height);
  if (err) throw new BlockError(err);
  if (lastCommit) {
    for (const s of lastCommit.sigs) draft.validatorPoints.set(s.validator, (draft.validatorPoints.get(s.validator) ?? 0) + 1);
  }
  const events: ChainEvent[] = [];
  const pending = draft.pendingValidators;
  if (pending && pending.effectiveHeight <= height) {
    draft.validators = pending.validators.slice();
    draft.pendingValidators = null;
    events.push({ type: 'validator_set_changed', validatorsHash: validatorsHash(draft.validators) });
  }
  return events;
}

function evidenceKey(ev: Evidence): string {
  const a = ev.voteA;
  return `${a.validator}|${a.height}|${a.round}|${a.type}`;
}

/** Validity of one equivocation evidence against the draft. Returns an error string or null. */
export function checkEvidence(draft: ChainState, ev: Evidence, height: Height, seen: Set<string>): string | null {
  if (ev.kind !== 'duplicate_vote') return 'unknown evidence kind';
  const a = ev.voteA;
  const b = ev.voteB;
  if (a.validator !== b.validator || a.type !== b.type || a.height !== b.height || a.round !== b.round) {
    return 'evidence votes are not for the same validator/height/round/type';
  }
  if (a.blockHash === b.blockHash) return 'evidence votes do not conflict';
  // Strictly below the block height: same rule as the consensus engine (computeValidity). Evidence
  // of the current height would be built into proposals that every engine then rejects (halt).
  if (a.height < 1 || a.height >= height || height - a.height > MAX_EVIDENCE_AGE_BLOCKS) return 'evidence height out of range';
  const v = draft.validators.find((x) => x.address === a.validator);
  if (!v) return 'evidence validator not in the current set';
  if (!verifyVoteSig(draft.chainId, a, v.pubKey) || !verifyVoteSig(draft.chainId, b, v.pubKey)) return 'evidence signature invalid';
  const key = evidenceKey(ev);
  if (seen.has(key)) return 'duplicate evidence';
  return null;
}

function recordedEvidenceKeys(state: ChainState): Set<string> {
  return new Set(state.evidence.map(evidenceKey));
}

/** Resolve the cases that close at `height` (MUTATES draft). */
function resolveCases(draft: ChainState, height: Height): ChainEvent[] {
  const events: ChainEvent[] = [];
  const closing = [...draft.cases.values()]
    .filter((c) => c.status === 'open' && c.closesHeight <= height)
    .sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const m = draft.params.moderation;
  for (const c of closing) {
    // remove only with: more remove than keep weight, total weight >= quorum (3x the per-voter
    // cap by default) AND at least minVoters distinct voters: one holder never decides alone
    const weighted = c.votes.filter((v) => v.weight > 0n).length;
    const removed = c.removeWeight > c.keepWeight && c.keepWeight + c.removeWeight >= m.quorumWeight && weighted >= m.minVoters;
    c.status = removed ? 'removed' : 'kept';
    c.resolvedHeight = height;
    events.push({ type: 'case_resolved', caseId: c.id, postId: c.postId, outcome: removed ? 'removed' : 'kept' });
    settleEscrow(draft, c, removed, height);
    const post = draft.posts.get(c.postId);
    if (!post) continue;
    // reports since this case closed start from zero: fresh reporters can open a new case
    post.reportCount = 0;
    if (removed && post.status !== 'removed') {
      post.status = 'removed';
      const author = draft.accounts.get(post.author);
      if (author) draft.accounts.set(post.author, { ...author, reputation: author.reputation - 10 });
      events.push({ type: 'post_status', postId: post.id, status: 'removed' });
    } else if (!removed && post.status === 'hidden') {
      post.status = 'visible';
      events.push({ type: 'post_status', postId: post.id, status: 'visible' });
    }
  }
  return events;
}

/** Credit one reward entry (balance or vesting) and the spotter reputation bonus (MUTATES state). */
function creditReward(state: ChainState, e: RewardEntry, height: Height, epoch: number): void {
  const a = normalizedAccount(state.accounts.get(e.address) ?? emptyAccount(e.address, epoch), height);
  if (e.unlockHeight === null || e.unlockHeight <= height) a.balance += e.amount;
  else addVesting(a, e.amount, e.unlockHeight);
  if (e.kind === 'spotter_top1' || e.kind === 'spotter_top10' || e.kind === 'spotter_top100') a.reputation += 1;
  state.accounts.set(e.address, a);
}

/** A closing case releases its escrow: to the earners if kept, back to the pot if removed (MUTATES). */
function settleEscrow(state: ChainState, c: ModerationCase, removed: boolean, height: Height): void {
  if (!c.escrow || c.escrow.length === 0) return;
  const epoch = epochOf(height, state.params.epochLengthBlocks);
  for (const e of c.escrow) {
    if (removed) state.rewardsPool += e.amount;
    else creditReward(state, e, height, epoch);
  }
  c.escrow = [];
}

/** Mint this block's subsidy into the pot (MUTATES draft). Never exceeds TOTAL_SUPPLY. */
function mint(draft: ChainState, height: Height): void {
  let s = blockSubsidy(height, draft.params);
  const room = TOTAL_SUPPLY - draft.totalSupply;
  if (s > room) s = room;
  draft.totalSupply += s;
  draft.rewardsPool += s;
}

/** open case hiding this post (an oracle flag), if any */
function heldByCase(state: ChainState, post: Post): ModerationCase | null {
  if (post.status !== 'hidden' || post.caseId === null) return null;
  const c = state.cases.get(post.caseId);
  return c && c.status === 'open' ? c : null;
}

function gatherEpochInput(state: ChainState, epoch: number) {
  const p = state.params;
  const L = p.epochLengthBlocks;
  // A post hidden by a still-open case is ranked as if visible; what it earns is held in the
  // case's escrow (endEpoch) until the community decides. A last-minute flag can therefore not
  // erase a post's day or promote a competitor for good.
  const posts = [...state.posts.values()].filter((x) => x.epoch === epoch).map((x) => (heldByCase(state, x) ? { ...x, status: 'visible' as const } : x));
  const votes = new Map(posts.map((x) => [x.id, state.postVotes.get(x.id) ?? []] as const));
  const joinedHeights = new Map<Address, Height>();
  const note = (addr: Address): void => {
    const a = state.accounts.get(addr);
    if (a && a.joinedHeight !== null) joinedHeights.set(addr, a.joinedHeight);
  };
  for (const x of posts) {
    note(x.author);
    for (const v of votes.get(x.id) ?? []) note(v.voter);
  }
  for (const addr of state.validatorPoints.keys()) note(addr);
  return {
    epoch,
    startHeight: epochStartHeight(epoch, L),
    endHeight: epochEndHeight(epoch, L),
    params: p,
    posts,
    votes,
    joinedHeights,
    validatorPoints: new Map(state.validatorPoints),
    minted: emissionCapForEpoch(epoch, p),
  };
}

/**
 * Epoch end (called by applyBlock on a draft state; exported for tests): gathers the epoch's
 * posts/votes and validator points, calls computeEpochRewards with the pot (= rewardsPool),
 * credits balances/vesting, debits rewardsPool by exactly paidTotal (the rest rolls over),
 * updates reputation, resets validator points, stores the result (pruned to epochResultsKept).
 * MUTATES `state`.
 */
export function endEpoch(state: ChainState, ctx: TxContext): EpochResult {
  const p = state.params;
  const epoch = epochOf(ctx.height, p.epochLengthBlocks);
  const result = computeEpochRewards({ ...gatherEpochInput(state, epoch), rewardsPool: state.rewardsPool });
  if (result.paidTotal > state.rewardsPool) throw new BlockError('epoch payout exceeds the pool');
  for (const e of result.rewards) {
    const post = e.postId === null ? undefined : state.posts.get(e.postId);
    const held = post ? heldByCase(state, post) : null;
    if (held) {
      held.escrow = [...(held.escrow ?? []), e];
      continue;
    }
    creditReward(state, e, ctx.height, epoch);
  }
  state.rewardsPool -= result.paidTotal;
  state.epochResults = [result, ...state.epochResults].slice(0, p.epochResultsKept);
  state.validatorPoints = new Map();
  return result;
}

/**
 * Live estimate of the current epoch's payout, as if it ended now with the pot it will have at
 * its last block (rollover + all of this epoch's subsidies). Read-only; for the app's
 * "today 1 point ~ X STE, final at the end of the day".
 */
export function previewEpochRewards(state: ChainState): EpochResult {
  const p = state.params;
  const epoch = state.epoch;
  const end = epochEndHeight(epoch, p.epochLengthBlocks);
  const rest = mintedThrough(end, p) - mintedThrough(state.height, p);
  return computeEpochRewards({ ...gatherEpochInput(state, epoch), rewardsPool: state.rewardsPool + rest });
}

/** End of block (MUTATES draft): evidence, mint, cases, epoch end, height/time/epoch. */
function finishBlock(
  draft: ChainState,
  ctx: TxContext,
  evidence: readonly Evidence[],
): { events: ChainEvent[]; epochResult: EpochResult | null } {
  const seen = recordedEvidenceKeys(draft);
  for (const ev of evidence) {
    const err = checkEvidence(draft, ev, ctx.height, seen);
    if (err) throw new BlockError(err);
    seen.add(evidenceKey(ev));
    draft.evidence.push(ev);
  }
  mint(draft, ctx.height);
  const events = resolveCases(draft, ctx.height);
  let epochResult: EpochResult | null = null;
  if (isEpochEnd(ctx.height, draft.params.epochLengthBlocks)) {
    epochResult = endEpoch(draft, ctx);
    events.push({ type: 'epoch_ended', epoch: epochResult.epoch, paidTotal: epochResult.paidTotal, rankedCount: epochResult.rankedCount });
  }
  draft.height = ctx.height;
  draft.lastBlockTimeMs = ctx.timeMs;
  draft.epoch = epochOf(ctx.height + 1, draft.params.epochLengthBlocks);
  return { events, epochResult };
}

/**
 * Apply a whole block to a COPY of `state` (input never mutated):
 *  1. shape + header checks: chainId, version, height == state.height + 1, prevHash, timeMs > lastBlockTimeMs,
 *     txRoot, evidenceRoot, lastCommitHash, tx count limit
 *  2. lastCommit verified (signatures + quorum, it pays validator points); pending validator set
 *     activation if effectiveHeight == height; validatorsHash and proposer membership
 *  3. every tx via applyTx (any failure -> whole block invalid)
 *  4. evidence verified and recorded
 *  5. end of block: subsidy minted into the pot, cases with closesHeight == height resolved
 *  6. if isEpochEnd(height): endEpoch
 *  7. state.height/lastBlockTimeMs/epoch updated; header.stateRoot must match; supply invariant holds
 */
export function applyBlock(state: ChainState, block: Block): ApplyBlockResult {
  try {
    try {
      validateBlockShape(block);
    } catch (e) {
      return { ok: false, error: `malformed block: ${errMsg(e)}` };
    }
    const H = block.header;
    const p = state.params;
    if (H.version !== PROTOCOL_VERSION) return { ok: false, error: 'bad protocol version' };
    if (H.chainId !== state.chainId) return { ok: false, error: 'bad chainId' };
    if (H.height !== state.height + 1) return { ok: false, error: `expected height ${state.height + 1}` };
    if (H.prevHash !== state.lastBlockHash) return { ok: false, error: 'prevHash mismatch' };
    if (H.timeMs <= state.lastBlockTimeMs) return { ok: false, error: 'block time must increase' };
    if (block.txs.length > p.maxBlockTxs) return { ok: false, error: 'too many txs' };
    if (H.txRoot !== txRootOf(block.txs)) return { ok: false, error: 'txRoot mismatch' };
    if (H.evidenceRoot !== evidenceRootOf(block.evidence)) return { ok: false, error: 'evidenceRoot mismatch' };
    if (H.lastCommitHash !== commitHash(block.lastCommit)) return { ok: false, error: 'lastCommitHash mismatch' };

    const draft = cloneState(state);
    const ctx: TxContext = { height: H.height, timeMs: H.timeMs, proposer: H.proposer };
    const blockEvents = beginBlock(draft, H.height, block.lastCommit);
    if (H.validatorsHash !== validatorsHash(draft.validators)) return { ok: false, error: 'validatorsHash mismatch' };
    if (!draft.validators.some((v) => v.address === H.proposer)) return { ok: false, error: 'proposer is not a validator' };

    const receipts: TxReceipt[] = [];
    for (let i = 0; i < block.txs.length; i++) {
      const r = applyTx(draft, block.txs[i] as SignedTx, ctx);
      if (!r.ok) {
        return { ok: false, error: `tx ${i}: ${r.error?.message ?? 'invalid'}`, txIndex: i, ...(r.error ? { code: r.error.code } : {}) };
      }
      receipts.push(r);
    }
    const fin = finishBlock(draft, ctx, block.evidence);
    blockEvents.push(...fin.events);
    if (stateRoot(draft) !== H.stateRoot) return { ok: false, error: 'stateRoot mismatch' };
    draft.lastBlockHash = blockHash(H);
    if (!supplyInvariant(draft).ok) return { ok: false, error: 'supply invariant violated' };
    return { ok: true, state: draft, receipts, blockEvents, epochResult: fin.epochResult };
  } catch (e) {
    return { ok: false, error: errMsg(e) };
  }
}

/**
 * Proposer side: pick valid candidates in order (skip invalid, respect maxBlockTxs/maxTxBytes),
 * execute, and produce a complete Block whose header (txRoot, stateRoot, ...) is filled in.
 * applyBlock(state, result.block) succeeds and gives an identical state. Invalid or duplicate
 * evidence is dropped. Throws if `lastCommit` is invalid or `timeMs` does not increase.
 */
export function buildBlock(state: ChainState, input: BuildBlockInput): BuildBlockResult {
  const p = state.params;
  const height = state.height + 1;
  if (!Number.isSafeInteger(input.timeMs) || input.timeMs <= state.lastBlockTimeMs) {
    throw new Error('buildBlock: timeMs must be greater than the previous block time');
  }
  const draft = cloneState(state);
  const ctx: TxContext = { height, timeMs: input.timeMs, proposer: input.proposer };
  beginBlock(draft, height, input.lastCommit);
  if (!draft.validators.some((v) => v.address === input.proposer)) throw new Error('buildBlock: proposer is not a validator');

  const txs: SignedTx[] = [];
  const receipts: TxReceipt[] = [];
  const skipped: BuildBlockResult['skipped'] = [];
  for (const c of input.candidates) {
    if (txs.length >= p.maxBlockTxs) break;
    const r = applyTx(draft, c, ctx);
    if (r.ok) {
      txs.push(c);
      receipts.push(r);
    } else if (r.error) {
      skipped.push({ txId: r.txId === '' ? null : r.txId, code: r.error.code, message: r.error.message });
    }
  }
  const seen = recordedEvidenceKeys(draft);
  const evidence: Evidence[] = [];
  for (const ev of input.evidence) {
    if (evidence.length >= 64) break;
    if (checkEvidence(draft, ev, height, seen) === null) {
      seen.add(evidenceKey(ev));
      evidence.push(ev);
    }
  }
  finishBlock(draft, ctx, evidence);
  const header: BlockHeader = {
    version: PROTOCOL_VERSION,
    chainId: state.chainId,
    height,
    round: input.round,
    timeMs: input.timeMs,
    prevHash: state.lastBlockHash,
    proposer: input.proposer,
    txRoot: txRootOf(txs),
    stateRoot: stateRoot(draft),
    validatorsHash: validatorsHash(draft.validators),
    lastCommitHash: commitHash(input.lastCommit),
    evidenceRoot: evidenceRootOf(evidence),
  };
  draft.lastBlockHash = blockHash(header);
  return { block: { header, txs, lastCommit: input.lastCommit, evidence }, state: draft, receipts, skipped };
}
