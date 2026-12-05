// DEV ONLY (`ste-server --sim`): expose the in-process simulator's RpcCaller as a tiny JSON-RPC 2.0
// endpoint (POST /rpc) so a client can submit `register`/`post`/... txs without running a node.
// Only the subset implemented by sourceRpcCaller; no batches, no subscriptions.
import type { FastifyInstance } from 'fastify';
import { ChainError, type RpcCaller } from './client.js';

export function registerSimRpcRoute(app: FastifyInstance, call: RpcCaller): void {
  app.post('/rpc', async (req) => {
    const body = req.body as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown } | undefined;
    const id = typeof body?.id === 'string' || typeof body?.id === 'number' ? body.id : null;
    if (
      body === undefined ||
      body === null ||
      typeof body !== 'object' ||
      Array.isArray(body) ||
      body.jsonrpc !== '2.0' ||
      typeof body.method !== 'string' ||
      (body.params !== undefined && (typeof body.params !== 'object' || body.params === null || Array.isArray(body.params)))
    ) {
      return { jsonrpc: '2.0', id, error: { code: -32600, message: 'invalid request' } };
    }
    try {
      const result = await call(body.method, (body.params ?? {}) as Record<string, unknown>);
      return { jsonrpc: '2.0', id, result };
    } catch (e) {
      if (e instanceof ChainError) return { jsonrpc: '2.0', id, error: { code: e.rpcCode ?? -32603, message: e.message } };
      req.log.error({ err: e }, 'sim rpc failed');
      return { jsonrpc: '2.0', id, error: { code: -32603, message: 'internal error' } };
    }
  });
}
