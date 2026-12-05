// OWNER: core-chain agent. Deterministic state machine.
//
// Determinism rules (enforced by test/determinism-guard.test.ts): no Date, Math.random,
// floating point, Map/Set iteration order dependence (sort keys first), async, or I/O.
// The only inputs are (state, tx/block, TxContext).
//
// Module layout:
//   account.ts   emptyAccount, getAccountView, vesting helpers
//   snapshot.ts  createState, cloneState, stateRoot, supplyInvariant
//   tx.ts        prepareTx (all checks, no mutation), applyTx (atomic), checkTx (mempool)
//   block.ts     applyBlock, buildBlock, endEpoch, previewEpochRewards
export { emptyAccount, getAccountView, lockedOf, lockedAfter, normalizedAccount } from './account.js';
export { canonicalStateForm, cloneState, createState, stateRoot, supplyInvariant } from './snapshot.js';
export { applyTx, checkTx, prepareTx, type PreparedTx, type TxFailure } from './tx.js';
export { applyBlock, buildBlock, checkEvidence, checkLastCommit, endEpoch, previewEpochRewards } from './block.js';
