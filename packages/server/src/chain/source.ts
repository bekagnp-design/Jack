// In-process RpcCaller over a ChainQuerySource (e.g. the core simulator): implements the subset
// of node JSON-RPC methods the server uses, returning the same wire (JSON) forms as the node.
// Used by tests and by `ste-server --sim` (server + in-process devnet, no node needed).
// When @ste/core's createRpcHandler lands, `handler.handle` can replace this one-for-one.
import {
  getAccountView,
  isValidAddress,
  parseSignedTx,
  toJson,
  wilsonLowerBoundPpm,
  type ChainQuerySource,
} from '@ste/core';
import { ChainError, type RpcCaller } from './client.js';

const HEX64 = /^[0-9a-f]{64}$/;
const INVALID_PARAMS = -32602;

function hexParam(p: Record<string, unknown>, k: string): string {
  const v = p[k];
  if (typeof v !== 'string' || !HEX64.test(v)) throw new ChainError(`invalid ${k}`, INVALID_PARAMS);
  return v;
}

export function sourceRpcCaller(source: ChainQuerySource): RpcCaller {
  return async (method, params) => {
    const state = source.getState();
    switch (method) {
      case 'ste_chainInfo':
        return toJson({
          chainId: state.chainId,
          genesisHash: state.genesisHash,
          height: state.height,
          lastBlockHash: state.lastBlockHash,
          lastBlockTimeMs: state.lastBlockTimeMs,
          epoch: state.epoch,
          totalSupply: state.totalSupply,
          rewardsPool: state.rewardsPool,
          burned: state.burned,
          circulating: state.totalSupply - state.rewardsPool - state.burned,
          validators: state.validators,
          params: state.params,
          nodeVersion: source.nodeInfo?.().nodeVersion ?? 'in-process',
          syncing: false,
        });
      case 'ste_getAccount': {
        const address = params.address;
        if (!isValidAddress(address)) throw new ChainError('invalid address', INVALID_PARAMS);
        const view = getAccountView(state, address);
        return toJson({ ...view, exists: state.accounts.has(address) });
      }
      case 'ste_getBlock': {
        const h = params.height;
        if (typeof h !== 'number' || !Number.isSafeInteger(h) || h < 0) throw new ChainError('invalid height', INVALID_PARAMS);
        const b = source.getBlock(h);
        return b === undefined ? null : toJson(b);
      }
      case 'ste_getTx': {
        const t = source.getTx(hexParam(params, 'txId'));
        return t === undefined ? null : toJson(t);
      }
      case 'ste_getPost': {
        const post = state.posts.get(hexParam(params, 'postId'));
        if (post === undefined) return null;
        return toJson({ ...post, scorePpm: wilsonLowerBoundPpm(post.likes, post.dislikes), finalRank: null });
      }
      case 'ste_listCases': {
        const status = params.status;
        const limit = typeof params.limit === 'number' ? Math.min(Math.max(1, Math.floor(params.limit)), 100) : 20;
        const cases = [...state.cases.values()]
          .filter((c) => status === undefined || c.status === status)
          .sort((a, b) => b.openedHeight - a.openedHeight || (a.id < b.id ? -1 : 1))
          .slice(0, limit);
        return toJson(cases);
      }
      case 'ste_submitTx': {
        let stx;
        try {
          stx = parseSignedTx(params.tx);
        } catch (e) {
          throw new ChainError(`invalid tx: ${(e as Error).message}`, INVALID_PARAMS);
        }
        return toJson(source.submitTx(stx));
      }
      default:
        throw new ChainError(`method not found: ${method}`, -32601);
    }
  };
}
