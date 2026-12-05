// In-process implementation of the node JSON-RPC methods over a ChainQuerySource (the simulator in demo
// mode). Mirrors docs/API.md so the app talks to demo and real nodes through the same `ChainClient`.
// It is the fallback while core's `createRpcHandler` (node agent) is not implemented; see rpcClient.ts.
//
// Every call goes through the wire form: params are JSON round-tripped and the SignedTx is re-parsed with
// the strict core parser, results are `toJson`'d. So nothing here can depend on in-memory object sharing.
import {
  RPC_ERRORS,
  RpcCallError,
  blockHash,
  txId,
  epochEndHeight,
  epochStartHeight,
  getAccountView,
  isHex,
  isValidAddress,
  lockedOf,
  parseSignedTx,
  stringifyJson,
  toJson,
  wilsonLowerBoundPpm,
  POST_CATEGORIES,
  type AccountView,
  type BlockSummary,
  type ChainInfo,
  type ChainQuerySource,
  type ChainState,
  type FeedPage,
  type Post,
  type PostView,
  type RewardHistoryItem,
  type RpcMethod,
  type RpcParams,
  type RpcResultJson,
} from '@ste/core';
import type { ChainClient } from './types';

function invalid(field: string, message = 'invalid'): never {
  throw new RpcCallError(RPC_ERRORS.INVALID_PARAMS, `${field}: ${message}`, { field });
}

function obj(p: unknown): Record<string, unknown> {
  if (p === undefined || p === null) return {};
  if (typeof p !== 'object' || Array.isArray(p)) invalid('params', 'must be an object');
  return p as Record<string, unknown>;
}

function optInt(o: Record<string, unknown>, k: string, min: number, max: number, dflt: number): number;
function optInt(o: Record<string, unknown>, k: string, min: number, max: number): number | undefined;
function optInt(o: Record<string, unknown>, k: string, min: number, max: number, dflt?: number): number | undefined {
  const v = o[k];
  if (v === undefined) return dflt;
  if (!Number.isSafeInteger(v) || (v as number) < min || (v as number) > max) invalid(k, `must be an integer ${min}..${max}`);
  return v as number;
}

function addr(o: Record<string, unknown>, k = 'address'): string {
  const v = o[k];
  if (!isValidAddress(v)) invalid(k, 'must be a ste1 address');
  return v;
}

function hash(o: Record<string, unknown>, k: string): string {
  const v = o[k];
  if (!isHex(v, 32)) invalid(k, 'must be 64 lowercase hex');
  return v;
}

export function accountView(state: ChainState, address: string): AccountView {
  const a = getAccountView(state, address);
  const locked = lockedOf(a);
  return { ...a, exists: state.accounts.has(address), locked, total: a.balance + locked + a.staked };
}

export function postView(state: ChainState, p: Post): PostView {
  let finalRank: number | null = null;
  if (p.epoch < state.epoch) {
    const r = state.epochResults.find((e) => e.epoch === p.epoch);
    const hit = r?.top.find((t) => t.postId === p.id);
    if (hit) finalRank = hit.rank;
  }
  return { ...p, scorePpm: wilsonLowerBoundPpm(p.likes, p.dislikes), finalRank };
}

export function chainInfo(source: ChainQuerySource): ChainInfo {
  const s = source.getState();
  const L = s.params.epochLengthBlocks;
  const info = source.nodeInfo?.() ?? { nodeVersion: 'local', syncing: false };
  return {
    chainId: s.chainId,
    genesisHash: s.genesisHash,
    height: s.height,
    lastBlockHash: s.lastBlockHash,
    lastBlockTimeMs: s.lastBlockTimeMs,
    epoch: s.epoch,
    epochStartHeight: epochStartHeight(s.epoch, L),
    epochEndHeight: epochEndHeight(s.epoch, L),
    totalSupply: s.totalSupply,
    rewardsPool: s.rewardsPool,
    burned: s.burned,
    circulating: s.totalSupply - s.rewardsPool - s.burned,
    validators: s.validators,
    params: s.params,
    nodeVersion: info.nodeVersion,
    syncing: info.syncing,
  };
}

function cmpTop(a: PostView, b: PostView): number {
  if (a.scorePpm !== b.scorePpm) return b.scorePpm - a.scorePpm;
  const na = a.likes - a.dislikes;
  const nb = b.likes - b.dislikes;
  if (na !== nb) return nb - na;
  if (a.height !== b.height) return a.height - b.height;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function cmpNew(a: PostView, b: PostView): number {
  if (a.height !== b.height) return b.height - a.height;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function feed(state: ChainState, o: Record<string, unknown>): FeedPage {
  const epoch = optInt(o, 'epoch', 0, Number.MAX_SAFE_INTEGER, state.epoch);
  const limit = optInt(o, 'limit', 1, 50, 20);
  const sort = o.sort ?? 'new';
  if (sort !== 'new' && sort !== 'top') invalid('sort', "must be 'new' or 'top'");
  const category = o.category;
  if (category !== undefined && !(POST_CATEGORIES as readonly unknown[]).includes(category)) invalid('category');
  const author = o.author === undefined ? undefined : addr(o, 'author');
  let offset = 0;
  if (o.cursor !== undefined) {
    if (typeof o.cursor !== 'string' || !/^o:(0|[1-9]\d{0,8})$/.test(o.cursor)) invalid('cursor');
    offset = Number(o.cursor.slice(2));
  }
  const all: PostView[] = [];
  for (const p of state.posts.values()) {
    if (p.epoch !== epoch || p.status !== 'visible') continue;
    if (category !== undefined && p.category !== category) continue;
    if (author !== undefined && p.author !== author) continue;
    all.push(postView(state, p));
  }
  all.sort(sort === 'top' ? cmpTop : cmpNew);
  const posts = all.slice(offset, offset + limit);
  const next = offset + posts.length;
  return { posts, nextCursor: next < all.length ? `o:${next}` : null };
}

function summary(b: { header: { height: number; timeMs: number; round: number; proposer: string }; txs: unknown[] }, hash: string): BlockSummary {
  return { height: b.header.height, hash, timeMs: b.header.timeMs, round: b.header.round, proposer: b.header.proposer, txCount: b.txs.length };
}

/** Dispatch one method (TS result form). Exported for tests. */
export function handleLocal(source: ChainQuerySource, method: string, rawParams: unknown): unknown {
  const o = obj(rawParams);
  const s = source.getState();
  switch (method as RpcMethod) {
    case 'ste_chainInfo':
      return chainInfo(source);
    case 'ste_getBlock': {
      if (o.hash !== undefined) {
        const h = hash(o, 'hash');
        return (source as { getBlockByHash?: (h: string) => unknown }).getBlockByHash?.(h) ?? null;
      }
      const height = optInt(o, 'height', 0, Number.MAX_SAFE_INTEGER);
      if (height === undefined) invalid('height', 'height or hash required');
      return source.getBlock(height) ?? null;
    }
    case 'ste_getBlocks': {
      const limit = optInt(o, 'limit', 1, 100, 20);
      const before = optInt(o, 'beforeHeight', 1, Number.MAX_SAFE_INTEGER, s.height + 1);
      const out: BlockSummary[] = [];
      for (let h = Math.min(before - 1, s.height); h >= 1 && out.length < limit; h--) {
        const b = source.getBlock(h);
        if (!b) break;
        out.push(summary(b, blockHash(b.header)));
      }
      return out;
    }
    case 'ste_getTx':
      return source.getTx(hash(o, 'txId')) ?? null;
    case 'ste_getAccount':
      return accountView(s, addr(o));
    case 'ste_getAccountTxs': {
      const a = addr(o);
      const limit = optInt(o, 'limit', 1, 100, 20);
      const before = optInt(o, 'beforeHeight', 1, Number.MAX_SAFE_INTEGER);
      return source.getAccountTxs(a, limit, before);
    }
    case 'ste_submitTx': {
      let stx;
      try {
        stx = parseSignedTx(o.tx);
      } catch (e) {
        invalid('tx', e instanceof Error ? e.message : 'unparsable SignedTx');
      }
      return source.submitTx(stx);
    }
    case 'ste_getPost': {
      const p = s.posts.get(hash(o, 'postId'));
      return p ? postView(s, p) : null;
    }
    case 'ste_getFeed':
      return feed(s, o);
    case 'ste_getEpochResult': {
      const e = optInt(o, 'epoch', 0, Number.MAX_SAFE_INTEGER);
      if (e === undefined) invalid('epoch', 'required');
      return s.epochResults.find((r) => r.epoch === e) ?? null;
    }
    case 'ste_getRewards': {
      const a = addr(o);
      const limit = optInt(o, 'limit', 1, 500, 100);
      const out: RewardHistoryItem[] = [];
      for (const r of s.epochResults) {
        for (const entry of r.rewards) {
          if (entry.address !== a) continue;
          out.push({ epoch: r.epoch, entry });
          if (out.length >= limit) return out;
        }
      }
      return out;
    }
    case 'ste_getCase':
      return s.cases.get(hash(o, 'caseId')) ?? null;
    case 'ste_listCases': {
      const status = o.status;
      if (status !== undefined && status !== 'open' && status !== 'kept' && status !== 'removed') invalid('status');
      const limit = optInt(o, 'limit', 1, 100, 20);
      return [...s.cases.values()]
        .filter((c) => status === undefined || c.status === status)
        .sort((a, b) => b.openedHeight - a.openedHeight || (a.id < b.id ? -1 : 1))
        .slice(0, limit);
    }
    case 'ste_getValidators':
      return { validators: s.validators, pending: s.pendingValidators };
    case 'ste_getSupply':
      return {
        totalSupply: s.totalSupply,
        rewardsPool: s.rewardsPool,
        burned: s.burned,
        circulating: s.totalSupply - s.rewardsPool - s.burned,
        allocations: [],
      };
    case 'ste_getMempool': {
      const limit = optInt(o, 'limit', 1, 1000, 100);
      const mp = source.getMempool();
      return { size: mp.length, txIds: mp.slice(0, limit).map((x) => txId(x.tx)) };
    }
    case 'ste_subscribe':
    case 'ste_unsubscribe':
      throw new RpcCallError(RPC_ERRORS.METHOD_NOT_FOUND, 'subscriptions: use the backend event stream');
    default:
      throw new RpcCallError(RPC_ERRORS.METHOD_NOT_FOUND, `unknown method ${method}`);
  }
}

export function createLocalRpc(source: ChainQuerySource): ChainClient {
  return {
    kind: 'local',
    async call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>> {
      // wire round trip of params (bigint -> string) like a real transport
      const wireParams: unknown = JSON.parse(stringifyJson(params ?? {}));
      const result = handleLocal(source, method, wireParams);
      return JSON.parse(stringifyJson(toJson(result))) as RpcResultJson<M>;
    },
  };
}
