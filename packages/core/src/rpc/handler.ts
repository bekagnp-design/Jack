// OWNER: node agent. Isomorphic JSON-RPC 2.0 handler over a ChainQuerySource (node, simulator).
// Every input is untrusted: requests, params and SignedTx are validated with strict, bounded
// checks; unknown params are rejected; internal errors never leak details.
import { toHex } from '../bytes.js';
import { POST_CATEGORIES } from '../constants.js';
import { isValidAddress } from '../crypto/index.js';
import { toJson, type Jsonify } from '../encoding/json.js';
import { txId as txIdOf } from '../encoding/ids.js';
import { ValidationError } from '../errors.js';
import { isPlainObject, parseSignedTx } from '../validate/index.js';
import type { Address, ChainState, Hash, ModerationCase, Tx } from '../types.js';
import { FEED_SEED_RE, feedPage, parseFeedCursor, type FeedSort } from './feed.js';
import {
  RPC_ERRORS,
  type ChainNotification,
  type ChainQuerySource,
  type JsonRpcError,
  type JsonRpcNotification,
  type JsonRpcResponse,
  type RewardHistoryItem,
  type SubscriptionTopic,
} from './types.js';
import { accountViewOf, blockSummary, chainInfoOf, epochResultOf, postViewOf, supplyOf } from './views.js';

export interface RpcSession {
  /** handle one request or a batch; resolves null for notifications (no id) */
  handle(request: unknown): Promise<JsonRpcResponse | JsonRpcResponse[] | null>;
  /** drop all subscriptions of this session */
  close(): void;
}

export interface RpcHandlerOptions {
  /** max subscriptions per session (default 16) */
  maxSubscriptions?: number;
  /** max batch length (default 20) */
  maxBatch?: number;
}

export interface RpcHandler {
  /** stateless HTTP use (ste_subscribe is rejected with METHOD_NOT_FOUND) */
  handle(request: unknown): Promise<JsonRpcResponse | JsonRpcResponse[] | null>;
  /** WebSocket / in-process session; `push` receives subscription notifications */
  openSession(push: (n: JsonRpcNotification) => void): RpcSession;
}

/** Thrown inside method implementations; becomes a JSON-RPC error object. */
export class RpcMethodError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcMethodError';
    this.code = code;
    this.data = data;
  }
}

const METHOD_RE = /^[a-zA-Z_]{1,64}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const TOPICS: readonly SubscriptionTopic[] = ['blocks', 'txs', 'epochs', 'posts'];

// ---- param helpers (throw ValidationError -> INVALID_PARAMS) ---------------------------------

type P = Record<string, unknown>;

function params(raw: unknown, allowed: readonly string[]): P {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) throw new ValidationError('params', 'must be a named object');
  for (const k of Object.keys(raw)) if (!allowed.includes(k)) throw new ValidationError(k, 'unknown parameter');
  return raw;
}

function optInt(p: P, key: string, min: number, max: number, def?: number): number | undefined {
  const v = p[key];
  if (v === undefined) return def;
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) {
    throw new ValidationError(key, `must be an integer in ${min}..${max}`);
  }
  return v;
}

function reqInt(p: P, key: string, min: number, max: number): number {
  const v = optInt(p, key, min, max);
  if (v === undefined) throw new ValidationError(key, 'required');
  return v;
}

function reqHash(p: P, key: string): Hash {
  const v = p[key];
  if (typeof v !== 'string' || !HASH_RE.test(v)) throw new ValidationError(key, 'must be 64 lowercase hex chars');
  return v;
}

function optAddress(p: P, key: string): Address | undefined {
  const v = p[key];
  if (v === undefined) return undefined;
  if (!isValidAddress(v)) throw new ValidationError(key, 'must be a valid ste1 address');
  return v;
}

function reqAddress(p: P, key: string): Address {
  const v = optAddress(p, key);
  if (v === undefined) throw new ValidationError(key, 'required');
  return v;
}

function optEnum<T extends string>(p: P, key: string, values: readonly T[]): T | undefined {
  const v = p[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !(values as readonly string[]).includes(v)) {
    throw new ValidationError(key, `must be one of ${values.join(', ')}`);
  }
  return v as T;
}

function involves(tx: Tx, address: Address): boolean {
  return tx.from === address || (tx.type === 'transfer' && tx.to === address);
}

function randomSeed(): string {
  const c = (globalThis as { crypto?: { getRandomValues?(a: Uint8Array): Uint8Array } }).crypto;
  const b = new Uint8Array(12);
  if (c?.getRandomValues) c.getRandomValues(b);
  else for (let i = 0; i < b.length; i++) b[i] = (i * 151 + 17) & 0xff;
  return toHex(b);
}

// ---- handler ---------------------------------------------------------------------------------

export function createRpcHandler(source: ChainQuerySource, opts: RpcHandlerOptions = {}): RpcHandler {
  const maxSubs = opts.maxSubscriptions ?? 16;
  const maxBatch = opts.maxBatch ?? 20;

  function info(): { nodeVersion: string; syncing: boolean } {
    return source.nodeInfo ? source.nodeInfo() : { nodeVersion: 'unknown', syncing: false };
  }

  /** method implementations: (state, params, session) -> TS result (toJson'd by the caller) */
  function call(method: string, raw: unknown, session: SessionImpl | null): unknown {
    const state: ChainState = source.getState();
    switch (method) {
      case 'ste_chainInfo': {
        params(raw, []);
        const i = info();
        return chainInfoOf(state, i.nodeVersion, i.syncing);
      }
      case 'ste_getBlock': {
        const p = params(raw, ['height', 'hash']);
        if ((p.height === undefined) === (p.hash === undefined)) throw new ValidationError('params', 'give exactly one of height, hash');
        if (p.hash !== undefined) return source.getBlockByHash(reqHash(p, 'hash')) ?? null;
        return source.getBlock(reqInt(p, 'height', 0, Number.MAX_SAFE_INTEGER)) ?? null;
      }
      case 'ste_getBlocks': {
        const p = params(raw, ['beforeHeight', 'limit']);
        const before = optInt(p, 'beforeHeight', 1, Number.MAX_SAFE_INTEGER, state.height + 1) as number;
        const limit = optInt(p, 'limit', 1, 100, 20) as number;
        const out = [];
        for (let h = Math.min(before - 1, state.height); h >= 1 && out.length < limit; h--) {
          const b = source.getBlock(h);
          if (b) out.push(blockSummary(b));
        }
        return out;
      }
      case 'ste_getTx': {
        const p = params(raw, ['txId']);
        return source.getTx(reqHash(p, 'txId')) ?? null;
      }
      case 'ste_getAccount': {
        const p = params(raw, ['address']);
        return accountViewOf(state, reqAddress(p, 'address'));
      }
      case 'ste_getAccountTxs': {
        const p = params(raw, ['address', 'beforeHeight', 'limit']);
        const address = reqAddress(p, 'address');
        const before = optInt(p, 'beforeHeight', 1, Number.MAX_SAFE_INTEGER);
        const limit = optInt(p, 'limit', 1, 100, 20) as number;
        return source.getAccountTxs(address, limit, before);
      }
      case 'ste_submitTx': {
        const p = params(raw, ['tx']);
        if (p.tx === undefined) throw new ValidationError('tx', 'required');
        const stx = parseSignedTx(p.tx);
        if (info().syncing) throw new RpcMethodError(RPC_ERRORS.SYNCING, 'node is syncing; try again shortly');
        try {
          return source.submitTx(stx);
        } catch {
          return { accepted: false, txId: safeTxId(stx.tx), code: 'MALFORMED', message: 'rejected' };
        }
      }
      case 'ste_getPost': {
        const p = params(raw, ['postId']);
        const post = state.posts.get(reqHash(p, 'postId'));
        return post ? postViewOf(state, post) : null;
      }
      case 'ste_getFeed': {
        const p = params(raw, ['epoch', 'sort', 'category', 'author', 'limit', 'cursor', 'seed']);
        const epoch = optInt(p, 'epoch', 0, Number.MAX_SAFE_INTEGER, state.epoch) as number;
        const sort: FeedSort = optEnum(p, 'sort', ['new', 'top', 'mix'] as const) ?? 'new';
        const category = optEnum(p, 'category', POST_CATEGORIES);
        const author = optAddress(p, 'author');
        const limit = optInt(p, 'limit', 1, 50, 20) as number;
        let seed: string | undefined;
        if (p.seed !== undefined) {
          if (typeof p.seed !== 'string' || !FEED_SEED_RE.test(p.seed)) throw new ValidationError('seed', 'must be 1..64 chars [A-Za-z0-9_-]');
          seed = p.seed;
        }
        let cursor;
        if (p.cursor !== undefined) {
          if (typeof p.cursor !== 'string' || p.cursor.length > 200) throw new ValidationError('cursor', 'invalid cursor');
          cursor = parseFeedCursor(p.cursor) ?? undefined;
          if (!cursor || cursor.sort !== sort) throw new ValidationError('cursor', 'invalid cursor for this sort');
        }
        const page = feedPage(
          state,
          { epoch, sort, limit, ...(category ? { category } : {}), ...(author ? { author } : {}), ...(cursor ? { cursor } : {}), ...(seed ? { seed } : {}) },
          randomSeed,
        );
        return { posts: page.posts.map((x) => postViewOf(state, x)), nextCursor: page.nextCursor };
      }
      case 'ste_getEpochResult': {
        const p = params(raw, ['epoch']);
        return epochResultOf(state, reqInt(p, 'epoch', 0, Number.MAX_SAFE_INTEGER));
      }
      case 'ste_getRewards': {
        const p = params(raw, ['address', 'limit']);
        const address = reqAddress(p, 'address');
        const limit = optInt(p, 'limit', 1, 500, 100) as number;
        const out: RewardHistoryItem[] = [];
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
        const limit = optInt(p, 'limit', 1, 100, 20) as number;
        const all: ModerationCase[] = [];
        for (const c of state.cases.values()) if (status === undefined || c.status === status) all.push(c);
        all.sort((a, b) => b.openedHeight - a.openedHeight || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        return all.slice(0, limit);
      }
      case 'ste_getValidators': {
        params(raw, []);
        return { validators: state.validators, pending: state.pendingValidators };
      }
      case 'ste_getSupply': {
        params(raw, []);
        return supplyOf(state);
      }
      case 'ste_getMempool': {
        const p = params(raw, ['limit']);
        const limit = optInt(p, 'limit', 1, 1000, 100) as number;
        const txs = source.getMempool();
        const txIds: Hash[] = [];
        for (const stx of txs) {
          if (txIds.length >= limit) break;
          const id = safeTxId(stx.tx);
          if (id) txIds.push(id);
        }
        return { size: txs.length, txIds };
      }
      case 'ste_subscribe': {
        if (!session) throw new RpcMethodError(RPC_ERRORS.METHOD_NOT_FOUND, 'ste_subscribe needs a WebSocket connection');
        const p = params(raw, ['topic', 'address']);
        const topic = optEnum(p, 'topic', TOPICS);
        if (!topic) throw new ValidationError('topic', 'required');
        const address = optAddress(p, 'address');
        return session.subscribe(topic, address);
      }
      case 'ste_unsubscribe': {
        if (!session) throw new RpcMethodError(RPC_ERRORS.METHOD_NOT_FOUND, 'ste_unsubscribe needs a WebSocket connection');
        const p = params(raw, ['subscription']);
        if (typeof p.subscription !== 'string' || p.subscription.length > 64) throw new ValidationError('subscription', 'invalid id');
        return session.unsubscribe(p.subscription);
      }
      default:
        throw new RpcMethodError(RPC_ERRORS.METHOD_NOT_FOUND, 'method not found');
    }
  }

  function errorResponse(id: string | number | null, error: JsonRpcError): JsonRpcResponse {
    return { jsonrpc: '2.0', id, error };
  }

  function handleOne(req: unknown, session: SessionImpl | null): JsonRpcResponse | null {
    if (!isPlainObject(req)) return errorResponse(null, { code: RPC_ERRORS.INVALID_REQUEST, message: 'invalid request' });
    const rawId = req.id;
    const idOk =
      rawId === undefined ||
      rawId === null ||
      (typeof rawId === 'string' && rawId.length <= 128) ||
      (typeof rawId === 'number' && Number.isSafeInteger(rawId));
    const id = idOk && rawId !== undefined ? (rawId as string | number | null) : null;
    if (!idOk || req.jsonrpc !== '2.0' || typeof req.method !== 'string' || !METHOD_RE.test(req.method)) {
      return errorResponse(id, { code: RPC_ERRORS.INVALID_REQUEST, message: 'invalid request' });
    }
    const isNotification = rawId === undefined;
    let response: JsonRpcResponse;
    try {
      const result = call(req.method, req.params, session);
      response = { jsonrpc: '2.0', id, result: toJson(result) };
    } catch (e) {
      if (e instanceof RpcMethodError) {
        response = errorResponse(id, { code: e.code, message: e.message, ...(e.data !== undefined ? { data: e.data } : {}) });
      } else if (e instanceof ValidationError) {
        response = errorResponse(id, { code: RPC_ERRORS.INVALID_PARAMS, message: e.message.slice(0, 300), data: { field: e.field } });
      } else {
        response = errorResponse(id, { code: RPC_ERRORS.INTERNAL, message: 'internal error' });
      }
    }
    return isNotification ? null : response;
  }

  async function handleAny(request: unknown, session: SessionImpl | null): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
    if (Array.isArray(request)) {
      if (request.length === 0 || request.length > maxBatch) {
        return errorResponse(null, { code: RPC_ERRORS.INVALID_REQUEST, message: `batch must have 1..${maxBatch} requests` });
      }
      const out: JsonRpcResponse[] = [];
      for (const r of request) {
        const res = handleOne(r, session);
        if (res) out.push(res);
      }
      return out.length ? out : null;
    }
    return handleOne(request, session);
  }

  class SessionImpl implements RpcSession {
    private subs = new Map<string, { topic: SubscriptionTopic; address?: Address }>();
    private counter = 0;
    private off: (() => void) | null = null;
    private closed = false;
    constructor(private readonly push: (n: JsonRpcNotification) => void) {}

    handle(request: unknown): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
      return handleAny(request, this);
    }

    subscribe(topic: SubscriptionTopic, address: Address | undefined): string {
      if (this.closed) throw new RpcMethodError(RPC_ERRORS.INVALID_REQUEST, 'session closed');
      if (this.subs.size >= maxSubs) {
        throw new RpcMethodError(RPC_ERRORS.SUBSCRIPTION_LIMIT, `at most ${maxSubs} subscriptions per connection`);
      }
      const id = `s${++this.counter}`;
      this.subs.set(id, address === undefined ? { topic } : { topic, address });
      if (!this.off) this.off = source.onChainEvent((n) => this.deliver(n));
      return id;
    }

    unsubscribe(id: string): boolean {
      const ok = this.subs.delete(id);
      if (this.subs.size === 0 && this.off) {
        this.off();
        this.off = null;
      }
      return ok;
    }

    private deliver(n: ChainNotification): void {
      if (this.closed) return;
      let json: Jsonify<ChainNotification> | null = null;
      for (const [id, s] of this.subs) {
        if (s.topic !== n.topic) continue;
        if (s.address !== undefined) {
          if (n.topic === 'txs' && !involves(n.tx.stx.tx, s.address)) continue;
          if (n.topic === 'posts' && n.post.author !== s.address) continue;
        }
        try {
          json ??= toJson(n);
          this.push({ jsonrpc: '2.0', method: 'ste_subscription', params: { subscription: id, result: json } });
        } catch {
          /* a failing consumer never breaks the chain */
        }
      }
    }

    close(): void {
      this.closed = true;
      this.subs.clear();
      if (this.off) {
        this.off();
        this.off = null;
      }
    }
  }

  return {
    handle: (request) => handleAny(request, null),
    openSession: (push) => new SessionImpl(push),
  };
}

function safeTxId(tx: Tx): Hash | null {
  try {
    return txIdOf(tx);
  } catch {
    return null;
  }
}
