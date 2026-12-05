// OWNER: core-chain agent. Genesis state, deep copy, state root and the supply invariant.
import { DOMAIN, TOTAL_SUPPLY } from '../constants.js';
import { hashDomain } from '../crypto/index.js';
import { encode } from '../encoding/canonical.js';
import { genesisHash } from '../encoding/ids.js';
import { validateGenesis } from '../genesis/index.js';
import type { ChainState, GenesisConfig, Hash } from '../types.js';
import { copyAccount } from './account.js';

/** Genesis state (height 0). Calls validateGenesis first. Proof of Taste: nothing minted yet. */
export function createState(genesis: GenesisConfig): ChainState {
  validateGenesis(genesis);
  return {
    chainId: genesis.chainId,
    params: genesis.params,
    genesisHash: genesisHash(genesis),
    height: 0,
    lastBlockHash: genesisHash(genesis),
    lastBlockTimeMs: genesis.genesisTimeMs,
    epoch: 0,
    totalSupply: 0n,
    rewardsPool: 0n,
    burned: 0n,
    accounts: new Map(),
    phoneHashes: new Map(),
    posts: new Map(),
    contentIndex: new Map(),
    postVotes: new Map(),
    postReports: new Map(),
    cases: new Map(),
    validators: genesis.validators.map((v) => ({ ...v })),
    pendingValidators: null,
    registrars: [...genesis.registrars],
    moderationOracles: [...genesis.moderationOracles],
    governance: { members: [...genesis.governance.members], threshold: genesis.governance.threshold },
    epochResults: [],
    evidence: [],
    validatorPoints: new Map(),
  };
}

/**
 * Deep copy of everything the state machine mutates (accounts, posts, cases, vote/report lists).
 * Objects the state machine never mutates after creation (PostVote, CaseVote, EpochResult,
 * Evidence, ValidatorInfo, params) are shared.
 */
export function cloneState(state: ChainState): ChainState {
  const accounts = new Map<string, ReturnType<typeof copyAccount>>();
  for (const [k, a] of state.accounts) accounts.set(k, copyAccount(a));
  const posts = new Map<string, ChainState['posts'] extends Map<string, infer P> ? P : never>();
  for (const [k, p] of state.posts) posts.set(k, { ...p });
  const postVotes = new Map<string, ChainState['postVotes'] extends Map<string, infer V> ? V : never>();
  for (const [k, v] of state.postVotes) postVotes.set(k, v.slice());
  const postReports = new Map<string, string[]>();
  for (const [k, r] of state.postReports) postReports.set(k, r.slice());
  const cases = new Map<string, ChainState['cases'] extends Map<string, infer C> ? C : never>();
  for (const [k, c] of state.cases) cases.set(k, { ...c, votes: c.votes.slice(), escrow: (c.escrow ?? []).slice() });
  return {
    ...state,
    accounts,
    phoneHashes: new Map(state.phoneHashes),
    posts,
    contentIndex: new Map(state.contentIndex),
    postVotes,
    postReports,
    cases,
    validators: state.validators.slice(),
    pendingValidators: state.pendingValidators
      ? { effectiveHeight: state.pendingValidators.effectiveHeight, validators: state.pendingValidators.validators.slice() }
      : null,
    registrars: state.registrars.slice(),
    moderationOracles: state.moderationOracles.slice(),
    governance: { members: state.governance.members.slice(), threshold: state.governance.threshold },
    epochResults: state.epochResults.slice(),
    evidence: state.evidence.slice(),
    validatorPoints: new Map(state.validatorPoints),
  };
}

function sortedEntries<V>(m: Map<string, V>): [string, V][] {
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/**
 * Canonical form of the state for hashing: every Map becomes an array of [key, value] sorted by
 * key. `lastBlockHash` is EXCLUDED: it is the hash of the header that commits to this root.
 */
export function canonicalStateForm(state: ChainState): Record<string, unknown> {
  return {
    chainId: state.chainId,
    params: state.params,
    genesisHash: state.genesisHash,
    height: state.height,
    lastBlockTimeMs: state.lastBlockTimeMs,
    epoch: state.epoch,
    totalSupply: state.totalSupply,
    rewardsPool: state.rewardsPool,
    burned: state.burned,
    accounts: sortedEntries(state.accounts),
    phoneHashes: sortedEntries(state.phoneHashes),
    posts: sortedEntries(state.posts),
    contentIndex: sortedEntries(state.contentIndex),
    postVotes: sortedEntries(state.postVotes),
    postReports: sortedEntries(state.postReports),
    cases: sortedEntries(state.cases),
    validators: state.validators,
    pendingValidators: state.pendingValidators,
    registrars: state.registrars,
    moderationOracles: state.moderationOracles,
    governance: state.governance,
    epochResults: state.epochResults,
    evidence: state.evidence,
    validatorPoints: sortedEntries(state.validatorPoints),
  };
}

/**
 * hashDomain(DOMAIN.state, encode(canonical form)) where every Map becomes an array of
 * [key, value] sorted by key. v0.1: full hash per block (Merkle tree later).
 * Excludes lastBlockHash (see canonicalStateForm).
 */
export function stateRoot(state: ChainState): Hash {
  return hashDomain(DOMAIN.state, encode(canonicalStateForm(state)));
}

/**
 * Proof of Taste supply invariant:
 *   sum(balance + vesting + staked) + rewardsPool + burned == totalSupply (minted so far)
 * and totalSupply <= TOTAL_SUPPLY, no negative amount anywhere. `total` is the left-hand side.
 */
export function supplyInvariant(state: ChainState): { ok: boolean; total: bigint } {
  let total = state.rewardsPool + state.burned;
  let ok = state.rewardsPool >= 0n && state.burned >= 0n;
  for (const a of state.accounts.values()) {
    if (a.balance < 0n || a.staked < 0n) ok = false;
    total += a.balance + a.staked;
    for (const v of a.vesting) {
      if (v.amount <= 0n) ok = false;
      total += v.amount;
    }
  }
  // epoch rewards held by open moderation cases (paid out or returned to the pot when they close)
  for (const c of state.cases.values()) {
    for (const e of c.escrow ?? []) {
      if (e.amount <= 0n) ok = false;
      total += e.amount;
    }
  }
  ok = ok && total === state.totalSupply && state.totalSupply <= TOTAL_SUPPLY;
  return { ok, total };
}
