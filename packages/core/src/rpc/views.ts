// OWNER: node agent. Read-only views over a ChainState for the JSON-RPC API (isomorphic, pure).
import { blockHash } from '../encoding/ids.js';
import { epochEndHeight, epochStartHeight } from '../genesis/params.js';
import { wilsonLowerBoundPpm } from '../rewards/index.js';
import { lockedOf, normalizedAccount, emptyAccount } from '../state/account.js';
import type { Address, Block, ChainState, EpochResult, Epoch, Post } from '../types.js';
import type { AccountView, BlockSummary, ChainInfo, PostView, SupplyInfo } from './types.js';

export function blockSummary(block: Block, hash?: string): BlockSummary {
  return {
    height: block.header.height,
    hash: hash ?? blockHash(block.header),
    timeMs: block.header.timeMs,
    round: block.header.round,
    proposer: block.header.proposer,
    txCount: block.txs.length,
  };
}

export function chainInfoOf(state: ChainState, nodeVersion: string, syncing: boolean): ChainInfo {
  const L = state.params.epochLengthBlocks;
  return {
    chainId: state.chainId,
    genesisHash: state.genesisHash,
    height: state.height,
    lastBlockHash: state.lastBlockHash,
    lastBlockTimeMs: state.lastBlockTimeMs,
    epoch: state.epoch,
    epochStartHeight: epochStartHeight(state.epoch, L),
    epochEndHeight: epochEndHeight(state.epoch, L),
    totalSupply: state.totalSupply,
    rewardsPool: state.rewardsPool,
    burned: state.burned,
    circulating: state.totalSupply - state.rewardsPool - state.burned,
    validators: state.validators,
    params: state.params,
    nodeVersion,
    syncing,
  };
}

/** Account normalized at the current height (unlocked vesting moved to balance, usage of the current epoch). */
export function accountViewOf(state: ChainState, address: Address): AccountView {
  const raw = state.accounts.get(address);
  const a = raw ? normalizedAccount(raw, state.height, state.epoch) : emptyAccount(address, state.epoch);
  const locked = lockedOf(a);
  return { ...a, exists: raw !== undefined, locked, total: a.balance + locked + a.staked };
}

export function epochResultOf(state: ChainState, epoch: Epoch): EpochResult | null {
  return state.epochResults.find((r) => r.epoch === epoch) ?? null;
}

export function postViewOf(state: ChainState, post: Post): PostView {
  const res = epochResultOf(state, post.epoch);
  const ranked = res ? res.top.find((t) => t.postId === post.id) : undefined;
  return { ...post, scorePpm: wilsonLowerBoundPpm(post.likes, post.dislikes), finalRank: ranked ? ranked.rank : null };
}

export function supplyOf(state: ChainState): SupplyInfo {
  // Proof of Taste: no premine, so there are no genesis allocations to list.
  return {
    totalSupply: state.totalSupply,
    rewardsPool: state.rewardsPool,
    burned: state.burned,
    circulating: state.totalSupply - state.rewardsPool - state.burned,
    allocations: [],
  };
}
