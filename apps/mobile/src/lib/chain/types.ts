import type { RpcMethod, RpcParams, RpcResultJson } from '@ste/core';

/** One typed JSON-RPC client for both backends (wire form results: bigint fields are decimal strings). */
export interface ChainClient {
  readonly kind: 'local' | 'http' | 'core';
  call<M extends RpcMethod>(method: M, params: RpcParams<M>): Promise<RpcResultJson<M>>;
}

export type AccountJson = RpcResultJson<'ste_getAccount'>;
export type ChainInfoJson = RpcResultJson<'ste_chainInfo'>;
export type PostJson = NonNullable<RpcResultJson<'ste_getPost'>>;
export type FeedPageJson = RpcResultJson<'ste_getFeed'>;
export type TxLookupJson = NonNullable<RpcResultJson<'ste_getTx'>>;
export type RewardItemJson = RpcResultJson<'ste_getRewards'>[number];
export type CaseJson = NonNullable<RpcResultJson<'ste_getCase'>>;
export type EpochResultJson = NonNullable<RpcResultJson<'ste_getEpochResult'>>;
export type SubmitResultJson = RpcResultJson<'ste_submitTx'>;
