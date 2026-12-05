// OWNER: consensus agent. The simulator drives the chain through this adapter so it can run
// on the real state machine (`coreChainAdapter`, A1's src/state) or, while that is not
// available, on `devLedgerAdapter`: a deliberately small, deterministic stand-in that implements
// the block/header rules and the common tx checks (signature, chainId, sender, expiry, nonce,
// fee, registration via registrar attestation, transfers with burned fee) but NOT the social
// rules, rewards, moderation or mining. DEV / TEST ONLY.
import { DOMAIN, PROTOCOL_VERSION } from '../constants.js';
import { NotImplementedError } from '../errors.js';
import { addressFromPubKey, hashDomain, isValidAddress, verifyHex } from '../crypto/index.js';
import { encode } from '../encoding/canonical.js';
import {
  attestationSigningBytes,
  blockHash,
  commitHash,
  evidenceHash,
  evidenceRootOf,
  genesisHash,
  txId as txIdOf,
  txRootOf,
  validatorsHash,
  verifySignedTx,
} from '../encoding/ids.js';
import { buildGenesis, type NonPoolAllocationLabel } from '../genesis/index.js';
import { epochOf } from '../genesis/params.js';
import { applyBlock, buildBlock, checkTx, createState, stateRoot } from '../state/index.js';
import type {
  Account,
  Address,
  ApplyBlockResult,
  Block,
  BlockHeader,
  BuildBlockInput,
  BuildBlockResult,
  ChainEvent,
  ChainParams,
  ChainState,
  CheckTxResult,
  GenesisConfig,
  GovernanceConfig,
  Hash,
  Height,
  PubKeyHex,
  SignedTx,
  TxErrorCode,
  TxReceipt,
  ValidatorInfo,
} from '../types.js';

export interface SimGenesisInput {
  chainId: string;
  genesisTimeMs: number;
  /** complete params (already merged) */
  params: ChainParams;
  validators: ValidatorInfo[];
  registrars: PubKeyHex[];
  moderationOracles: PubKeyHex[];
  governance: GovernanceConfig;
  /** dev recipient accounts for allocation-based genesis builders */
  allocationAddresses: Record<NonPoolAllocationLabel, Address>;
}

/** The state-machine surface the simulator needs. Every function must be deterministic. */
export interface ChainAdapter {
  readonly name: 'core' | 'dev-ledger' | string;
  buildGenesis(input: SimGenesisInput): GenesisConfig;
  createState(genesis: GenesisConfig): ChainState;
  checkTx(state: ChainState, stx: SignedTx, opts?: { height?: Height; pendingNonce?: number }): CheckTxResult;
  buildBlock(state: ChainState, input: BuildBlockInput): BuildBlockResult;
  applyBlock(state: ChainState, block: Block): ApplyBlockResult;
  stateRoot(state: ChainState): Hash;
}

/** The real state machine (A1). Throws NotImplementedError until src/state is implemented. */
export const coreChainAdapter: ChainAdapter = {
  name: 'core',
  buildGenesis(input) {
    return buildGenesis({
      chainId: input.chainId,
      genesisTimeMs: input.genesisTimeMs,
      params: input.params,
      validators: input.validators,
      registrars: input.registrars,
      moderationOracles: input.moderationOracles,
      governance: input.governance,
      allocationAddresses: input.allocationAddresses,
    });
  },
  createState: (g) => createState(g),
  checkTx: (s, stx, opts) => checkTx(s, stx, opts),
  buildBlock: (s, input) => buildBlock(s, input),
  applyBlock: (s, b) => applyBlock(s, b),
  stateRoot: (s) => stateRoot(s),
};

let coreAvailable: boolean | null = null;

/**
 * True once A1's state machine is implemented (probes buildGenesis/createState/stateRoot with a
 * tiny dev genesis; only NotImplementedError counts as "not available", other errors propagate).
 */
export function isCoreChainAvailable(probe: SimGenesisInput): boolean {
  if (coreAvailable !== null) return coreAvailable;
  try {
    const g = coreChainAdapter.buildGenesis(probe);
    const s = coreChainAdapter.createState(g);
    coreChainAdapter.stateRoot(s);
    coreAvailable = true;
  } catch (e) {
    if (e instanceof NotImplementedError) coreAvailable = false;
    else throw e;
  }
  return coreAvailable;
}

// ---------------------------------------------------------------------------
// dev ledger
// ---------------------------------------------------------------------------

function fail(txId: Hash | null, code: TxErrorCode, message: string): CheckTxResult {
  return { ok: false, txId, code, message };
}

function devAccount(state: ChainState, address: Address): Account {
  return (
    state.accounts.get(address) ?? {
      address,
      pubKey: null,
      balance: 0n,
      vesting: [],
      nonce: 0,
      registered: false,
      joinedHeight: null,
      reputation: 0,
      staked: 0n,
      usage: { epoch: state.epoch, votes: 0, posts: 0, reports: 0, moderationVotes: 0 },
    }
  );
}

function cloneDev(s: ChainState): ChainState {
  const accounts = new Map<Address, Account>();
  for (const [k, a] of s.accounts) accounts.set(k, { ...a, vesting: a.vesting.map((v) => ({ ...v })), usage: { ...a.usage } });
  return {
    ...s,
    accounts,
    phoneHashes: new Map(s.phoneHashes),
    posts: new Map(s.posts),
    contentIndex: new Map(s.contentIndex),
    postVotes: new Map(s.postVotes),
    postReports: new Map(s.postReports),
    cases: new Map(s.cases),
    validators: [...s.validators],
    registrars: [...s.registrars],
    moderationOracles: [...s.moderationOracles],
    epochResults: [...s.epochResults],
    evidence: [...s.evidence],
  };
}

function sortedEntries<V>(m: Map<string, V>): [string, V][] {
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** Dev-ledger state root: everything the dev ledger tracks, sorted (lastBlockHash excluded: the header chain covers it). */
export function devStateRoot(s: ChainState): Hash {
  const accounts = sortedEntries(s.accounts).map(([k, a]) => [
    k,
    { balance: a.balance, nonce: a.nonce, pubKey: a.pubKey, registered: a.registered, joinedHeight: a.joinedHeight },
  ]);
  return hashDomain(
    DOMAIN.state,
    encode({
      chainId: s.chainId,
      genesisHash: s.genesisHash,
      height: s.height,
      lastBlockTimeMs: s.lastBlockTimeMs,
      epoch: s.epoch,
      burned: s.burned,
      accounts,
      phoneHashes: sortedEntries(s.phoneHashes),
      evidence: s.evidence.map(evidenceHash),
      validators: validatorsHash(s.validators),
    }),
  );
}

function devCheck(state: ChainState, stx: SignedTx, opts: { height?: Height; pendingNonce?: number } = {}): CheckTxResult {
  let id: Hash | null = null;
  try {
    id = txIdOf(stx.tx);
    if (encode(stx).length > state.params.maxTxBytes) return fail(id, 'TOO_LARGE', 'tx too large');
  } catch (e) {
    return fail(null, 'MALFORMED', String(e));
  }
  const tx = stx.tx;
  if (
    typeof tx.from !== 'string' ||
    !Number.isSafeInteger(tx.nonce) ||
    tx.nonce < 0 ||
    typeof tx.fee !== 'bigint' ||
    !Number.isSafeInteger(tx.expiry) ||
    typeof stx.pubKey !== 'string' ||
    typeof stx.sig !== 'string'
  ) {
    return fail(id, 'MALFORMED', 'bad common fields');
  }
  if (tx.chainId !== state.chainId) return fail(id, 'BAD_CHAIN_ID', 'wrong chain');
  let sender: Address;
  try {
    sender = addressFromPubKey(stx.pubKey);
  } catch {
    return fail(id, 'MALFORMED', 'bad pubKey');
  }
  if (sender !== tx.from) return fail(id, 'SENDER_MISMATCH', 'from != address(pubKey)');
  if (!verifySignedTx(stx)) return fail(id, 'BAD_SIGNATURE', 'bad signature');
  const height = opts.height ?? state.height + 1;
  if (tx.expiry < height || tx.expiry > height + state.params.maxTxLifetimeBlocks) return fail(id, 'EXPIRED', 'expiry out of range');
  const acct = devAccount(state, sender);
  const expected = opts.pendingNonce ?? acct.nonce;
  if (tx.nonce !== expected) return fail(id, 'BAD_NONCE', `expected nonce ${expected}`);
  const fee = tx.type === 'transfer' ? state.params.transferFee : 0n;
  if (tx.fee !== fee) return fail(id, 'FEE_MISMATCH', `fee must be ${fee}`);
  switch (tx.type) {
    case 'transfer': {
      if (typeof tx.amount !== 'bigint' || tx.amount <= 0n) return fail(id, 'INVALID_AMOUNT', 'amount must be > 0');
      if (!isValidAddress(tx.to)) return fail(id, 'MALFORMED', 'bad to');
      if (tx.to === sender) return fail(id, 'SELF_TRANSFER', 'to == from');
      if (acct.balance < tx.amount + tx.fee) return fail(id, 'INSUFFICIENT_FUNDS', 'insufficient funds');
      return { ok: true, txId: id };
    }
    case 'register': {
      const a = tx.attestation;
      if (!a || a.chainId !== state.chainId || a.pubKey !== stx.pubKey || !state.registrars.includes(a.registrar)) {
        return fail(id, 'BAD_ATTESTATION', 'attestation fields');
      }
      if (!verifyHex(a.sig, attestationSigningBytes(a), a.registrar)) return fail(id, 'BAD_ATTESTATION', 'attestation signature');
      if (!(a.height <= height && height <= a.height + state.params.attestationTtlBlocks)) return fail(id, 'ATTESTATION_EXPIRED', 'expired');
      if (acct.registered) return fail(id, 'ALREADY_REGISTERED', 'already registered');
      if (state.phoneHashes.has(a.phoneHash)) return fail(id, 'PHONE_ALREADY_USED', 'phone used');
      return { ok: true, txId: id };
    }
    case 'moderation_flag':
      if (!state.moderationOracles.includes(stx.pubKey)) return fail(id, 'NOT_ORACLE', 'not an oracle');
      return { ok: true, txId: id };
    case 'post':
    case 'vote':
    case 'report':
    case 'moderation_vote':
      if (!acct.registered) return fail(id, 'NOT_REGISTERED', 'not registered');
      return { ok: true, txId: id }; // dev ledger: social effects are not modelled
    case 'stake':
    case 'unstake':
      return fail(id, 'STAKING_DISABLED', 'staking is disabled');
    case 'validator_set_change':
      return fail(id, 'INVALID_VALIDATOR_SET', 'dev ledger does not support validator set changes');
    default:
      return fail(id, 'MALFORMED', 'unknown tx type');
  }
}

/** check + apply on a draft (mutates it on success only) */
function devApplyTx(draft: ChainState, stx: SignedTx, height: Height): TxReceipt | CheckTxResult {
  const res = devCheck(draft, stx, { height });
  if (!res.ok) return res;
  const tx = stx.tx;
  const acct = devAccount(draft, tx.from);
  acct.nonce += 1;
  acct.pubKey = stx.pubKey;
  const events: ChainEvent[] = [];
  if (tx.type === 'transfer') {
    acct.balance -= tx.amount + tx.fee;
    draft.burned += tx.fee;
    const to = devAccount(draft, tx.to);
    to.balance += tx.amount;
    draft.accounts.set(tx.to, to);
    events.push({ type: 'transfer', from: tx.from, to: tx.to, amount: tx.amount, fee: tx.fee });
  } else if (tx.type === 'register') {
    acct.registered = true;
    acct.joinedHeight = height;
    draft.phoneHashes.set(tx.attestation.phoneHash, tx.from);
    events.push({ type: 'registered', address: tx.from, welcomeBonus: 0n, unlockHeight: height });
  }
  draft.accounts.set(tx.from, acct);
  return { txId: res.txId, ok: true, fee: tx.fee, events };
}

function isReceipt(x: TxReceipt | CheckTxResult): x is TxReceipt {
  return 'events' in x;
}

function devFinish(draft: ChainState, header: Omit<BlockHeader, 'stateRoot'>): Hash {
  draft.height = header.height;
  draft.lastBlockTimeMs = header.timeMs;
  draft.epoch = epochOf(header.height + 1, draft.params.epochLengthBlocks);
  return devStateRoot(draft);
}

function devApplyBlock(state: ChainState, block: Block): ApplyBlockResult {
  try {
    const h = block.header;
    if (h.version !== PROTOCOL_VERSION) return { ok: false, error: 'version' };
    if (h.chainId !== state.chainId) return { ok: false, error: 'chainId' };
    if (h.height !== state.height + 1) return { ok: false, error: 'height' };
    if (h.prevHash !== state.lastBlockHash) return { ok: false, error: 'prevHash' };
    if (!Number.isSafeInteger(h.timeMs) || h.timeMs <= state.lastBlockTimeMs) return { ok: false, error: 'time' };
    if (!state.validators.some((v) => v.address === h.proposer)) return { ok: false, error: 'proposer not a validator' };
    if (h.validatorsHash !== validatorsHash(state.validators)) return { ok: false, error: 'validatorsHash' };
    if (h.lastCommitHash !== commitHash(block.lastCommit)) return { ok: false, error: 'lastCommitHash' };
    if (h.txRoot !== txRootOf(block.txs)) return { ok: false, error: 'txRoot' };
    if (h.evidenceRoot !== evidenceRootOf(block.evidence)) return { ok: false, error: 'evidenceRoot' };
    if (block.txs.length > state.params.maxBlockTxs) return { ok: false, error: 'too many txs' };
    const draft = cloneDev(state);
    const receipts: TxReceipt[] = [];
    for (let i = 0; i < block.txs.length; i++) {
      const r = devApplyTx(draft, block.txs[i] as SignedTx, h.height);
      if (!isReceipt(r)) return { ok: false, error: r.ok ? 'unexpected' : r.message, txIndex: i, ...(r.ok ? {} : { code: r.code }) };
      receipts.push(r);
    }
    const known = new Set(draft.evidence.map(evidenceHash));
    for (const ev of block.evidence) {
      const eh = evidenceHash(ev);
      if (known.has(eh)) return { ok: false, error: 'evidence already recorded' };
      known.add(eh);
      draft.evidence.push(ev);
    }
    const root = devFinish(draft, h);
    if (root !== h.stateRoot) return { ok: false, error: 'stateRoot' };
    draft.lastBlockHash = blockHash(h);
    return { ok: true, state: draft, receipts, blockEvents: [], epochResult: null };
  } catch (e) {
    return { ok: false, error: `exception: ${String(e)}` };
  }
}

function devBuildBlock(state: ChainState, input: BuildBlockInput): BuildBlockResult {
  const height = state.height + 1;
  const draft = cloneDev(state);
  const txs: SignedTx[] = [];
  const receipts: TxReceipt[] = [];
  const skipped: BuildBlockResult['skipped'] = [];
  for (const stx of input.candidates) {
    if (txs.length >= state.params.maxBlockTxs) break;
    const r = devApplyTx(draft, stx, height);
    if (isReceipt(r)) {
      txs.push(stx);
      receipts.push(r);
    } else if (!r.ok) {
      skipped.push({ txId: r.txId, code: r.code, message: r.message });
    }
  }
  const known = new Set(draft.evidence.map(evidenceHash));
  const evidence = input.evidence.filter((ev) => {
    const eh = evidenceHash(ev);
    if (known.has(eh)) return false;
    known.add(eh);
    return true;
  });
  for (const ev of evidence) draft.evidence.push(ev);
  const partial: Omit<BlockHeader, 'stateRoot'> = {
    version: PROTOCOL_VERSION,
    chainId: state.chainId,
    height,
    round: input.round,
    timeMs: Math.max(input.timeMs, state.lastBlockTimeMs + 1),
    prevHash: state.lastBlockHash,
    proposer: input.proposer,
    txRoot: txRootOf(txs),
    validatorsHash: validatorsHash(state.validators),
    lastCommitHash: commitHash(input.lastCommit),
    evidenceRoot: evidenceRootOf(evidence),
  };
  const header: BlockHeader = { ...partial, stateRoot: devFinish(draft, partial) };
  draft.lastBlockHash = blockHash(header);
  return { block: { header, txs, lastCommit: input.lastCommit, evidence }, state: draft, receipts, skipped };
}

/** Minimal deterministic stand-in for the state machine (see the file comment). DEV / TEST ONLY. */
export const devLedgerAdapter: ChainAdapter = {
  name: 'dev-ledger',
  buildGenesis(input) {
    // Proof of Taste (SYSTEM.md "CHANGE"): zero balances at genesis, everything is mined later.
    return {
      chainId: input.chainId,
      genesisTimeMs: input.genesisTimeMs,
      params: input.params,
      validators: input.validators,
      registrars: input.registrars,
      moderationOracles: input.moderationOracles,
      governance: input.governance,
      allocations: [],
      rewardsPool: 0n,
    };
  },
  createState(g) {
    const gh = genesisHash(g);
    return {
      chainId: g.chainId,
      params: g.params,
      genesisHash: gh,
      height: 0,
      lastBlockHash: gh,
      lastBlockTimeMs: g.genesisTimeMs,
      epoch: 0,
      totalSupply: 0n, // Proof of Taste: nothing minted at genesis (dev ledger does not mine)
      rewardsPool: g.rewardsPool,
      burned: 0n,
      accounts: new Map(),
      phoneHashes: new Map(),
      posts: new Map(),
      contentIndex: new Map(),
      postVotes: new Map(),
      postReports: new Map(),
      cases: new Map(),
      validators: [...g.validators],
      pendingValidators: null,
      registrars: [...g.registrars],
      moderationOracles: [...g.moderationOracles],
      governance: g.governance,
      epochResults: [],
      evidence: [],
    };
  },
  checkTx: (s, stx, opts) => devCheck(s, stx, opts),
  buildBlock: devBuildBlock,
  applyBlock: devApplyBlock,
  stateRoot: devStateRoot,
};
