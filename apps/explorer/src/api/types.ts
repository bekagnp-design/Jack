// The explorer talks to ONE interface, whatever the data source:
//   - rpc.ts:  a real node over JSON-RPC 2.0 (HTTP POST, polling for new blocks)
//   - demo.ts: the core simulator running in a Web Worker (or in-thread fallback)
// Results are always the JSON wire form (bigint -> decimal string), exactly as API.md describes.
import type { RpcMethod, RpcParams, RpcResultJson } from '@ste/core';

export type ApiMode = 'demo' | 'rpc';

export interface HeadInfo {
  height: number;
  timeMs: number;
}

export type ApiStatus =
  | { state: 'connecting' }
  | { state: 'warming'; height: number; target: number }
  | { state: 'live' }
  | { state: 'error'; message: string };

export interface ExplorerApi {
  readonly mode: ApiMode;
  /** human label of the source (RPC URL host or "in-browser simulator") */
  readonly label: string;
  call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>>;
  /** called whenever the head height changes; returns unsubscribe */
  onHead(cb: (head: HeadInfo) => void): () => void;
  onStatus(cb: (s: ApiStatus) => void): () => void;
  status(): ApiStatus;
  close(): void;
}

/** JSON-RPC error surfaced to views. */
export class ApiError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
  }
}

/** Methods the explorer uses (reads only; the explorer never submits transactions). */
export const READ_METHODS = [
  'ste_chainInfo',
  'ste_getBlock',
  'ste_getBlocks',
  'ste_getTx',
  'ste_getAccount',
  'ste_getAccountTxs',
  'ste_getPost',
  'ste_getFeed',
  'ste_getEpochResult',
  'ste_getRewards',
  'ste_getCase',
  'ste_listCases',
  'ste_getValidators',
  'ste_getSupply',
  'ste_getMempool',
] as const satisfies readonly RpcMethod[];

export type ReadMethod = (typeof READ_METHODS)[number];

export function isReadMethod(m: unknown): m is ReadMethod {
  return typeof m === 'string' && (READ_METHODS as readonly string[]).includes(m);
}

/** Simple listener set. */
export class Listeners<T> {
  private set = new Set<(v: T) => void>();
  add(cb: (v: T) => void): () => void {
    this.set.add(cb);
    return () => this.set.delete(cb);
  }
  emit(v: T): void {
    for (const cb of [...this.set]) {
      try {
        cb(v);
      } catch {
        // a broken listener must not stop the others
      }
    }
  }
  clear(): void {
    this.set.clear();
  }
}
