// OWNER: node agent. Isomorphic JSON-RPC handler + client (shared by node, simulator demo mode,
// explorer and mobile). No Node built-ins: uses global fetch / WebSocket only in transports.
import { NotImplementedError } from '../errors.js';
import type {
  ChainNotification,
  ChainQuerySource,
  JsonRpcNotification,
  JsonRpcResponse,
  RpcMethod,
  RpcParams,
  RpcResultJson,
  SubscriptionTopic,
} from './types.js';
import type { Jsonify } from '../encoding/json.js';
import type { Address } from '../types.js';

export * from './types.js';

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

export function createRpcHandler(_source: ChainQuerySource, _opts?: RpcHandlerOptions): RpcHandler {
  throw new NotImplementedError('createRpcHandler');
}

export interface RpcTransport {
  request(body: unknown): Promise<unknown>;
  /** present on WS / in-process transports */
  onNotification?(cb: (n: JsonRpcNotification) => void): () => void;
  close?(): void;
}

export class RpcCallError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = 'RpcCallError';
    this.code = code;
    this.data = data;
  }
}

export interface RpcClient {
  /** typed call; result in wire form (bigint fields are decimal strings). Throws RpcCallError. */
  call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>>;
  /** needs a WS / in-process transport; returns unsubscribe */
  subscribe(
    topic: SubscriptionTopic,
    cb: (n: Jsonify<ChainNotification>) => void,
    filter?: { address?: Address },
  ): Promise<() => Promise<void>>;
  close(): void;
}

export function createRpcClient(_transport: RpcTransport): RpcClient {
  throw new NotImplementedError('createRpcClient');
}

/** POST {url} with JSON body (global fetch). */
export function httpTransport(_url: string, _opts?: { timeoutMs?: number }): RpcTransport {
  throw new NotImplementedError('httpTransport');
}

/** global WebSocket; reconnects with backoff and re-subscribes. */
export function wsTransport(_url: string): RpcTransport {
  throw new NotImplementedError('wsTransport');
}

/** Talks to an RpcHandler in the same process (demo mode: simulator + handler). */
export function inProcessTransport(_handler: RpcHandler): RpcTransport {
  throw new NotImplementedError('inProcessTransport');
}
