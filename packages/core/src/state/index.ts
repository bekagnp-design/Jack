// OWNER: core-chain agent. Deterministic state machine.
//
// Determinism rules (enforced by test/determinism-guard.test.ts): no Date, Math.random,
// floating point, Map/Set iteration order dependence (sort keys first), async, or I/O.
// The only inputs are (state, tx/block, TxContext).
import { NotImplementedError } from '../errors.js';
import type {
  Account,
  Address,
  ApplyBlockResult,
  Block,
  BuildBlockInput,
  BuildBlockResult,
  ChainState,
  CheckTxResult,
  EpochResult,
  GenesisConfig,
  Hash,
  Height,
  SignedTx,
  TxContext,
  TxReceipt,
} from '../types.js';

/** Genesis state (height 0). Calls validateGenesis first. */
export function createState(_genesis: GenesisConfig): ChainState {
  throw new NotImplementedError('createState');
}

/** Deep copy (Maps, arrays, nested objects). Cheap enough for v0.1. */
export function cloneState(_state: ChainState): ChainState {
  throw new NotImplementedError('cloneState');
}

/**
 * hashDomain(DOMAIN.state, encode(canonical form)) where every Map becomes an array of
 * [key, value] sorted by key. v0.1: full hash per block (Merkle tree later).
 */
export function stateRoot(_state: ChainState): Hash {
  throw new NotImplementedError('stateRoot');
}

/** Zero account for an address that does not exist yet (not inserted into state). */
export function emptyAccount(_address: Address, _epoch: number): Account {
  throw new NotImplementedError('emptyAccount');
}

/**
 * Read view of an account at state.height with vesting normalized (unlocked entries moved
 * into balance). Unknown address -> emptyAccount. Does not mutate state.
 */
export function getAccountView(_state: ChainState, _address: Address): Account {
  throw new NotImplementedError('getAccountView');
}

/**
 * Validate a signed tx against the state as if it were included in block `height`
 * (default state.height + 1). Does NOT mutate. Used by mempools. `pendingNonce` lets a
 * mempool accept consecutive nonces from one sender.
 */
export function checkTx(
  _state: ChainState,
  _stx: SignedTx,
  _opts?: { height?: Height; pendingNonce?: number },
): CheckTxResult {
  throw new NotImplementedError('checkTx');
}

/**
 * Apply one tx. ATOMIC: on success mutates `state` and returns ok receipt; on failure leaves
 * `state` untouched and returns ok:false with a TxErrorCode. Verifies the signature, chainId,
 * sender, nonce, expiry, fee, bounds, registration, rate limits, and per-type rules.
 */
export function applyTx(_state: ChainState, _stx: SignedTx, _ctx: TxContext): TxReceipt {
  throw new NotImplementedError('applyTx');
}

/**
 * Apply a whole block to a COPY of `state` (input never mutated):
 *  1. header checks: chainId, version, height == state.height + 1, prevHash, timeMs > lastBlockTimeMs,
 *     txRoot, evidenceRoot, lastCommitHash, validatorsHash == hash(validators for this height),
 *     tx count/size limits (does NOT verify lastCommit signatures: consensus does that)
 *  2. pending validator set activation if effectiveHeight == height
 *  3. every tx via applyTx (any failure -> whole block invalid)
 *  4. record evidence
 *  5. end of block: resolve cases with closesHeight == height
 *  6. if isEpochEnd(height): endEpoch
 *  7. state.height/lastBlockHash/lastBlockTimeMs/epoch updated; header.stateRoot must match
 */
export function applyBlock(_state: ChainState, _block: Block): ApplyBlockResult {
  throw new NotImplementedError('applyBlock');
}

/**
 * Proposer side: pick valid candidates in order (skip invalid, respect maxBlockTxs/maxTxBytes),
 * execute, and produce a complete Block whose header (txRoot, stateRoot, ...) is filled in.
 * applyBlock(state, result.block) must succeed and give an identical state.
 */
export function buildBlock(_state: ChainState, _input: BuildBlockInput): BuildBlockResult {
  throw new NotImplementedError('buildBlock');
}

/**
 * Epoch end (called by applyBlock on a draft state; exported for tests): gathers the epoch's
 * posts/votes, calls computeEpochRewards, credits balances/vesting, debits rewardsPool by
 * exactly paidTotal, updates reputation, stores the result (pruned to epochResultsKept).
 * MUTATES `state`.
 */
export function endEpoch(_state: ChainState, _ctx: TxContext): EpochResult {
  throw new NotImplementedError('endEpoch');
}

/** Sum of all balances + vesting + staked + rewardsPool + burned. Must always == TOTAL_SUPPLY. */
export function supplyInvariant(_state: ChainState): { ok: boolean; total: bigint } {
  throw new NotImplementedError('supplyInvariant');
}
