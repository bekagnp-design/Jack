// Picks the RPC implementation: core's `createRpcClient` + transports once the node agent has implemented
// them (docs/ARCHITECTURE.md: "the app uses ONE RpcClient either way"), else the app's own fallbacks.
import {
  NotImplementedError,
  createRpcClient,
  createRpcHandler,
  httpTransport,
  inProcessTransport,
  type ChainQuerySource,
  type RpcMethod,
  type RpcParams,
  type RpcResultJson,
} from '@ste/core';
import { createHttpRpc } from './httpRpc';
import { createLocalRpc } from './localRpc';
import type { ChainClient } from './types';

function wrapCore(c: ReturnType<typeof createRpcClient>): ChainClient {
  return {
    kind: 'core',
    call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>> {
      return c.call(method, params);
    },
  };
}

export function chainClientForSource(source: ChainQuerySource, preferCore = true): ChainClient {
  if (preferCore) {
    try {
      return wrapCore(createRpcClient(inProcessTransport(createRpcHandler(source))));
    } catch (e) {
      if (!(e instanceof NotImplementedError)) throw e;
    }
  }
  return createLocalRpc(source);
}

export function chainClientForUrl(url: string, preferCore = true): ChainClient {
  if (preferCore) {
    try {
      return wrapCore(createRpcClient(httpTransport(url, { timeoutMs: 10_000 })));
    } catch (e) {
      if (!(e instanceof NotImplementedError)) throw e;
    }
  }
  return createHttpRpc(url);
}
