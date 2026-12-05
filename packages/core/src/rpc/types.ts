// FROZEN CONTRACT (scaffold). Node JSON-RPC 2.0 API types. docs/API.md is the prose version.
// Results travel as Jsonify<...> (bigint -> decimal string). Implementation: rpc/index.ts (node agent).
import type { Jsonify } from '../encoding/json.js';
import type {
  Account,
  Address,
  Amount,
  AllocationLabel,
  Block,
  CaseStatus,
  ChainParams,
  ChainState,
  Epoch,
  EpochResult,
  Hash,
  Height,
  ModerationCase,
  PendingValidatorSet,
  Post,
  PostCategory,
  RewardEntry,
  SignedTx,
  TxErrorCode,
  TxReceipt,
  ValidatorInfo,
} from '../types.js';

export interface ChainInfo {
  chainId: string;
  genesisHash: Hash;
  height: Height;
  lastBlockHash: Hash;
  lastBlockTimeMs: number;
  epoch: Epoch;
  epochStartHeight: Height;
  epochEndHeight: Height;
  totalSupply: Amount;
  rewardsPool: Amount;
  burned: Amount;
  /** totalSupply - rewardsPool - burned */
  circulating: Amount;
  validators: ValidatorInfo[];
  params: ChainParams;
  /** node software version string */
  nodeVersion: string;
  /** true while the node is catching up */
  syncing: boolean;
}

/** Account with vesting normalized at the current height. */
export interface AccountView extends Account {
  exists: boolean;
  /** sum of still-locked vesting */
  locked: Amount;
  /** balance + locked + staked */
  total: Amount;
}

export interface PostView extends Post {
  /** live Wilson lower bound (ppm) */
  scorePpm: number;
  /** rank in the final EpochResult if the post's epoch has ended and it ranked in top N, else null */
  finalRank: number | null;
}

export interface BlockSummary {
  height: Height;
  hash: Hash;
  timeMs: number;
  round: number;
  proposer: Address;
  txCount: number;
}

export interface TxLookup {
  txId: Hash;
  stx: SignedTx;
  height: Height;
  /** index in block */
  index: number;
  blockHash: Hash;
  timeMs: number;
  receipt: TxReceipt;
}

export type SubmitErrorCode = TxErrorCode | 'MEMPOOL_FULL' | 'DUPLICATE_TX';

export type SubmitResult =
  | { accepted: true; txId: Hash }
  | { accepted: false; txId: Hash | null; code: SubmitErrorCode; message: string };

export interface FeedPage {
  posts: PostView[];
  /** opaque; pass back to get the next page; null = end */
  nextCursor: string | null;
}

export interface RewardHistoryItem {
  epoch: Epoch;
  entry: RewardEntry;
}

export interface SupplyInfo {
  totalSupply: Amount;
  rewardsPool: Amount;
  burned: Amount;
  circulating: Amount;
  allocations: { label: AllocationLabel; address: Address | null; genesisAmount: Amount; currentBalance: Amount; locked: Amount }[];
}

export type SubscriptionTopic = 'blocks' | 'txs' | 'epochs' | 'posts';

export type ChainNotification =
  | { topic: 'blocks'; block: BlockSummary }
  | { topic: 'txs'; tx: TxLookup }
  | { topic: 'epochs'; result: EpochResult }
  | { topic: 'posts'; post: PostView };

/** Method name -> params / result (TS form; wire form = Jsonify). */
export interface RpcMethods {
  ste_chainInfo: { params: Record<string, never>; result: ChainInfo };
  ste_getBlock: { params: { height: Height } | { hash: Hash }; result: Block | null };
  /** newest first, from `beforeHeight` (exclusive, default latest+1); limit 1..100 (default 20) */
  ste_getBlocks: { params: { beforeHeight?: Height; limit?: number }; result: BlockSummary[] };
  ste_getTx: { params: { txId: Hash }; result: TxLookup | null };
  ste_getAccount: { params: { address: Address }; result: AccountView };
  /** newest first; limit 1..100 (default 20) */
  ste_getAccountTxs: { params: { address: Address; beforeHeight?: Height; limit?: number }; result: TxLookup[] };
  /** checkTx + mempool insert. Rejections are a normal result (accepted:false), not an RPC error. */
  ste_submitTx: { params: { tx: SignedTx }; result: SubmitResult };
  ste_getPost: { params: { postId: Hash }; result: PostView | null };
  /**
   * default epoch = current; sort 'new' (height desc) or 'top' (live score desc); hidden/removed excluded; limit 1..50 (default 20).
   * Added 2026-12-05 (node agent): sort 'mix' = the app's feed (newest + least-voted "fresh" posts in seeded random
   * order + top, so every new post gets exposure); optional `seed` ([A-Za-z0-9_-]{1,64}) fixes the order, the
   * cursor carries it for paging.
   */
  ste_getFeed: {
    params: { epoch?: Epoch; sort?: 'new' | 'top' | 'mix'; category?: PostCategory; author?: Address; limit?: number; cursor?: string; seed?: string };
    result: FeedPage;
  };
  ste_getEpochResult: { params: { epoch: Epoch }; result: EpochResult | null };
  /** reward entries for an address from kept epoch results, newest first */
  ste_getRewards: { params: { address: Address; limit?: number }; result: RewardHistoryItem[] };
  ste_getCase: { params: { caseId: Hash }; result: ModerationCase | null };
  ste_listCases: { params: { status?: CaseStatus; limit?: number }; result: ModerationCase[] };
  ste_getValidators: { params: Record<string, never>; result: { validators: ValidatorInfo[]; pending: PendingValidatorSet | null } };
  ste_getSupply: { params: Record<string, never>; result: SupplyInfo };
  ste_getMempool: { params: { limit?: number }; result: { size: number; txIds: Hash[] } };
  /** WebSocket / in-process only */
  ste_subscribe: { params: { topic: SubscriptionTopic; address?: Address }; result: string };
  ste_unsubscribe: { params: { subscription: string }; result: boolean };
}

export type RpcMethod = keyof RpcMethods;
export type RpcParams<M extends RpcMethod> = RpcMethods[M]['params'];
export type RpcResult<M extends RpcMethod> = RpcMethods[M]['result'];
export type RpcResultJson<M extends RpcMethod> = Jsonify<RpcResult<M>>;

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: unknown;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: string | number | null; result: unknown }
  | { jsonrpc: '2.0'; id: string | number | null; error: JsonRpcError };

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: 'ste_subscription';
  params: { subscription: string; result: Jsonify<ChainNotification> };
}

export const RPC_ERRORS = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
  NOT_FOUND: -32001,
  RATE_LIMITED: -32005,
  SYNCING: -32006,
  SUBSCRIPTION_LIMIT: -32007,
} as const;

/**
 * What the RPC handler reads from. Implemented by the node (persistent store) and by the
 * simulator (memory). Everything returns TS (bigint) forms; the handler does toJson.
 */
export interface ChainQuerySource {
  getState(): ChainState;
  getBlock(height: Height): Block | undefined;
  getBlockByHash(hash: Hash): Block | undefined;
  getTx(txId: Hash): TxLookup | undefined;
  /** newest first */
  getAccountTxs(address: Address, limit: number, beforeHeight?: Height): TxLookup[];
  submitTx(stx: SignedTx): SubmitResult;
  getMempool(): SignedTx[];
  /** chain notifications for subscriptions; returns unsubscribe */
  onChainEvent(listener: (n: ChainNotification) => void): () => void;
  /** optional node metadata */
  nodeInfo?(): { nodeVersion: string; syncing: boolean };
}
