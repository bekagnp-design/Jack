// Demo mode: the core simulator (4 validators, real consensus + state machine) runs in the
// browser, in a Web Worker when available, else on the main thread. Same ExplorerApi as RPC.
import type { RpcMethod, RpcParams, RpcResultJson } from '@ste/core';
import { createDemoLoop, demoGenesisTime, DEFAULT_WARMUP_BLOCKS, type DemoToHost, type HostToDemo } from '../demo/engine.js';
import { ApiError, Listeners, type ApiStatus, type ExplorerApi, type HeadInfo } from './types.js';

export interface DemoApiOptions {
  seed: string;
  warmupBlocks?: number;
  /** force the in-thread engine (tests, browsers without module workers) */
  inThread?: boolean;
  now?: () => number;
}

interface Port {
  send(msg: HostToDemo): void;
  close(): void;
}

export function createDemoApi(opts: DemoApiOptions): ExplorerApi {
  const heads = new Listeners<HeadInfo>();
  const statuses = new Listeners<ApiStatus>();
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  let st: ApiStatus = { state: 'connecting' };
  let nextId = 1;
  let closed = false;
  const now = opts.now ?? (() => Date.now());
  const warmupBlocks = opts.warmupBlocks ?? DEFAULT_WARMUP_BLOCKS;

  function setStatus(s: ApiStatus): void {
    st = s;
    statuses.emit(s);
  }

  function onMessage(m: DemoToHost): void {
    if (closed || typeof m !== 'object' || m === null) return;
    switch (m.kind) {
      case 'warming':
        setStatus({ state: 'warming', height: m.height, target: m.target });
        break;
      case 'live':
        setStatus({ state: 'live' });
        break;
      case 'head':
        heads.emit({ height: m.height, timeMs: m.timeMs });
        break;
      case 'result': {
        const p = pending.get(m.id);
        if (p) {
          pending.delete(m.id);
          p.resolve(m.result);
        }
        break;
      }
      case 'error': {
        const p = pending.get(m.id);
        if (p) {
          pending.delete(m.id);
          p.reject(new ApiError(m.code, m.message));
        }
        break;
      }
      case 'fatal':
        setStatus({ state: 'error', message: m.message });
        for (const p of pending.values()) p.reject(new ApiError(-32603, m.message));
        pending.clear();
        break;
    }
  }

  function inThreadPort(): Port {
    let stopped = false;
    const handle = createDemoLoop({
      post: (m) => {
        if (!stopped) queueMicrotask(() => onMessage(m));
      },
      now,
      schedule: (fn, ms) => {
        if (!stopped) setTimeout(() => !stopped && fn(), ms);
      },
    });
    return {
      send: (m) => {
        if (!stopped) setTimeout(() => !stopped && handle(m), 0);
      },
      close: () => {
        stopped = true;
      },
    };
  }

  function workerPort(): Port | null {
    if (opts.inThread || typeof Worker === 'undefined') return null;
    try {
      const w = new Worker(new URL('../demo/worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (ev: MessageEvent<DemoToHost>) => onMessage(ev.data);
      w.onerror = () => setStatus({ state: 'error', message: 'demo worker failed' });
      return { send: (m) => w.postMessage(m), close: () => w.terminate() };
    } catch {
      return null;
    }
  }

  const port = workerPort() ?? inThreadPort();
  port.send({ kind: 'init', seed: opts.seed, genesisTimeMs: demoGenesisTime(now(), warmupBlocks), warmupBlocks });

  return {
    mode: 'demo',
    label: 'in-browser simulator',
    call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>> {
      if (closed) return Promise.reject(new ApiError(-32603, 'closed'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
        port.send({ kind: 'call', id, method, params });
      });
    },
    onHead: (cb) => heads.add(cb),
    onStatus: (cb) => statuses.add(cb),
    status: () => st,
    close() {
      closed = true;
      port.close();
      heads.clear();
      statuses.clear();
      for (const p of pending.values()) p.reject(new ApiError(-32603, 'closed'));
      pending.clear();
    },
  };
}
