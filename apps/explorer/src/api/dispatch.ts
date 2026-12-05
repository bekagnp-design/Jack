// Read-only JSON-RPC method implementations over a ChainQuerySource (the in-browser simulator).
// Semantics follow docs/API.md and the node's handler (packages/core/src/rpc) so the explorer
// sees identical shapes in demo and RPC mode. Params are validated strictly (unknown keys,
// ranges, hex/address formats) even though the only caller is the explorer itself.
//
// NOTE: when core's createRpcHandler (node agent) is on main, demo mode can use it instead;
// this module only exists so the explorer does not depend on an unmerged branch.
import {
  POST_CATEGORIES,
  epochEndHeight,
  epochStartHeight,
  isValidAddress,
  lockedOf,
  normalizedAccount,
  emptyAccount,
  blockHash,
  txId,
  toJson,
  wilsonLowerBoundPpm,
  type Address,
  type Block,
  type ChainQuerySource,
  type ChainState,
  type Hash,
  type ModerationCase,
  type Post,
} from '@ste/core';
import { isReadMethod } from './types.js';

export class DispatchError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = 'DispatchError';
    this.code = code;
  }
}

const INVALID_PARAMS = -32602;
const METHOD_NOT_FOUND = -32601;
const HASH_RE = /^[0-9a-f]{64}$/;

type P = Record<string, unknown>;

function isObj(v: unknown): v is P {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
}

function params(raw: unknown, allowed: readonly string[]): P {
  if (raw === undefined) return {};
  if (!isObj(raw)) throw new DispatchError(INVALID_PARAMS, 'params must be a named object');
  for (const k of Object.keys(raw)) if (!allowed.includes(k)) throw new DispatchError(INVALID_PARAMS, `unknown parameter ${k}`);
  return raw;
}

function optInt(p: P, key: string, min: number, max: number): number | undefined {
  const v = p[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) throw new DispatchError(INVALID_PARAMS, `${key} must be an integer in ${min}..${max}`);
  return v;
}

function reqInt(p: P, key: string, min: number, max: number): number {
  const v = optInt(p, key, min, max);
  if (v === undefined) throw new DispatchError(INVALID_PARAMS, `${key} required`);
  return v;
}

function reqHash(p: P, key: string): Hash {
  const v = p[key];
  if (typeof v !== 'string' || !HASH_RE.test(v)) throw new DispatchError(INVALID_PARAMS, `${key} must be 64 lowercase hex chars`);
  return v;
}

function optAddress(p: P, key: string): Address | undefined {
  const v = p[key];
  if (v === undefined) return undefined;
  if (!isValidAddress(v)) throw new DispatchError(INVALID_PARAMS, `${key} must be a valid ste1 address`);
  return v;
}

function optEnum<T extends string>(p: P, key: string, values: readonly T[]): T | undefined {
  const v = p[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) throw new DispatchError(INVALID_PARAMS, `${key} must be one of ${values.join(', ')}`);
  return v as T;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function postView(state: ChainState, post: Post) {
  const res = state.epochResults.find((r) => r.epoch === post.epoch);
  const ranked = res ? res.top.find((t) => t.postId === post.id) : undefined;
  return { ...post, scorePpm: wilsonLowerBoundPpm(post.likes, post.dislikes), finalRank: ranked ? ranked.rank : null };
}

function summary(b: Block) {
  return { height: b.header.height, hash: blockHash(b.header), timeMs: b.header.timeMs, round: b.header.round, proposer: b.header.proposer, txCount: b.txs.length };
}

export interface DispatchSource extends ChainQuerySource {
  getBlockByHash(hash: Hash): Block | undefined;
}

/** Returns a function (method, params) -> JSON wire result. Throws DispatchError. */
export function createDispatcher(source: DispatchSource): (method: string, raw: unknown) => unknown {
  function call(method: string, raw: unknown): unknown {
    if (!isReadMethod(method)) throw new DispatchError(METHOD_NOT_FOUND, 'method not found');
    const state = source.getState();
    switch (method) {
      case 'ste_chainInfo': {
        params(raw, []);
        const L = state.params.epochLengthBlocks;
        const info = source.nodeInfo ? source.nodeInfo() : { nodeVersion: 'unknown', syncing: false };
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
          nodeVersion: info.nodeVersion,
          syncing: info.syncing,
        };
      }
      case 'ste_getBlock': {
        const p = params(raw, ['height', 'hash']);
        if ((p.height === undefined) === (p.hash === undefined)) throw new DispatchError(INVALID_PARAMS, 'give exactly one of height, hash');
        if (p.hash !== undefined) return source.getBlockByHash(reqHash(p, 'hash')) ?? null;
        return source.getBlock(reqInt(p, 'height', 0, Number.MAX_SAFE_INTEGER)) ?? null;
      }
      case 'ste_getBlocks': {
        const p = params(raw, ['beforeHeight', 'limit']);
        const before = optInt(p, 'beforeHeight', 1, Number.MAX_SAFE_INTEGER) ?? state.height + 1;
        const limit = optInt(p, 'limit', 1, 100) ?? 20;
        const out = [];
        for (let h = Math.min(before - 1, state.height); h >= 1 && out.length < limit; h--) {
          const b = source.getBlock(h);
          if (b) out.push(summary(b));
        }
        return out;
      }
      case 'ste_getTx': {
        const p = params(raw, ['txId']);
        return source.getTx(reqHash(p, 'txId')) ?? null;
      }
      case 'ste_getAccount': {
        const p = params(raw, ['address']);
        const address = optAddress(p, 'address');
        if (!address) throw new DispatchError(INVALID_PARAMS, 'address required');
        const rawAcc = state.accounts.get(address);
        const a = rawAcc ? normalizedAccount(rawAcc, state.height, state.epoch) : emptyAccount(address, state.epoch);
        const locked = lockedOf(a);
        return { ...a, exists: rawAcc !== undefined, locked, total: a.balance + locked + a.staked };
      }
      case 'ste_getAccountTxs': {
        const p = params(raw, ['address', 'beforeHeight', 'limit']);
        const address = optAddress(p, 'address');
        if (!address) throw new DispatchError(INVALID_PARAMS, 'address required');
        const before = optInt(p, 'beforeHeight', 1, Number.MAX_SAFE_INTEGER);
        const limit = optInt(p, 'limit', 1, 100) ?? 20;
        return source.getAccountTxs(address, limit, before);
      }
      case 'ste_getPost': {
        const p = params(raw, ['postId']);
        const post = state.posts.get(reqHash(p, 'postId'));
        return post ? postView(state, post) : null;
      }
      case 'ste_getFeed': {
        const p = params(raw, ['epoch', 'sort', 'category', 'author', 'limit', 'cursor']);
        const epoch = optInt(p, 'epoch', 0, Number.MAX_SAFE_INTEGER) ?? state.epoch;
        const sort = optEnum(p, 'sort', ['new', 'top'] as const) ?? 'new';
        const category = optEnum(p, 'category', POST_CATEGORIES);
        const author = optAddress(p, 'author');
        const limit = optInt(p, 'limit', 1, 50) ?? 20;
        let offset = 0;
        if (p.cursor !== undefined) {
          if (typeof p.cursor !== 'string' || !/^o[0-9]{1,9}$/.test(p.cursor)) throw new DispatchError(INVALID_PARAMS, 'invalid cursor');
          offset = Number(p.cursor.slice(1));
        }
        const posts: Post[] = [];
        for (const x of state.posts.values()) {
          if (x.epoch !== epoch || x.status !== 'visible') continue;
          if (category !== undefined && x.category !== category) continue;
          if (author !== undefined && x.author !== author) continue;
          posts.push(x);
        }
        if (sort === 'new') posts.sort((a, b) => b.height - a.height || cmpStr(b.id, a.id));
        else
          posts.sort(
            (a, b) =>
              wilsonLowerBoundPpm(b.likes, b.dislikes) - wilsonLowerBoundPpm(a.likes, a.dislikes) ||
              b.likes - b.dislikes - (a.likes - a.dislikes) ||
              a.height - b.height ||
              cmpStr(a.id, b.id),
          );
        const page = posts.slice(offset, offset + limit);
        const next = offset + limit < posts.length ? `o${offset + limit}` : null;
        return { posts: page.map((x) => postView(state, x)), nextCursor: next };
      }
      case 'ste_getEpochResult': {
        const p = params(raw, ['epoch']);
        const e = reqInt(p, 'epoch', 0, Number.MAX_SAFE_INTEGER);
        return state.epochResults.find((r) => r.epoch === e) ?? null;
      }
      case 'ste_getRewards': {
        const p = params(raw, ['address', 'limit']);
        const address = optAddress(p, 'address');
        if (!address) throw new DispatchError(INVALID_PARAMS, 'address required');
        const limit = optInt(p, 'limit', 1, 500) ?? 100;
        const out = [];
        for (const r of state.epochResults) {
          for (const entry of r.rewards) {
            if (entry.address === address) out.push({ epoch: r.epoch, entry });
            if (out.length >= limit) return out;
          }
        }
        return out;
      }
      case 'ste_getCase': {
        const p = params(raw, ['caseId']);
        return state.cases.get(reqHash(p, 'caseId')) ?? null;
      }
      case 'ste_listCases': {
        const p = params(raw, ['status', 'limit']);
        const status = optEnum(p, 'status', ['open', 'kept', 'removed'] as const);
        const limit = optInt(p, 'limit', 1, 100) ?? 20;
        const all: ModerationCase[] = [];
        for (const c of state.cases.values()) if (status === undefined || c.status === status) all.push(c);
        all.sort((a, b) => b.openedHeight - a.openedHeight || cmpStr(a.id, b.id));
        return all.slice(0, limit);
      }
      case 'ste_getValidators': {
        params(raw, []);
        return { validators: state.validators, pending: state.pendingValidators };
      }
      case 'ste_getSupply': {
        params(raw, []);
        return {
          totalSupply: state.totalSupply,
          rewardsPool: state.rewardsPool,
          burned: state.burned,
          circulating: state.totalSupply - state.rewardsPool - state.burned,
          allocations: [],
        };
      }
      case 'ste_getMempool': {
        const p = params(raw, ['limit']);
        const limit = optInt(p, 'limit', 1, 1000) ?? 100;
        const txs = source.getMempool();
        const txIds: string[] = [];
        for (const stx of txs) {
          if (txIds.length >= limit) break;
          txIds.push(txId(stx.tx));
        }
        return { size: txs.length, txIds };
      }
    }
  }
  return (method, raw) => toJson(call(method, raw));
}
