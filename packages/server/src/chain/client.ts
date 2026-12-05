// What the server needs from the chain, over node JSON-RPC (docs/API.md section 1).
// Responses are treated as untrusted input: every result is validated (zod) before use.
// Transports: `httpRpcCaller(url)` (real node) or `sourceRpcCaller(source)` (in-process
// ChainQuerySource such as the core simulator; tests and `--sim` dev mode).
import { z } from 'zod';
import { toJson, type SignedTx } from '@ste/core';
import { ApiError } from '../errors.js';

/** One JSON-RPC call: params in, wire-form result out. Throws ChainError. */
export type RpcCaller = (method: string, params: Record<string, unknown>) => Promise<unknown>;

export class ChainError extends Error {
  constructor(
    message: string,
    readonly rpcCode: number | null = null,
  ) {
    super(message);
    this.name = 'ChainError';
  }
}

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const height = z.number().int().min(0);
const amountStr = z.string().regex(/^(0|[1-9][0-9]{0,39})$/);

const ChainInfoSchema = z.object({
  chainId: z.string().min(1).max(32),
  height,
  params: z.object({
    maxTxLifetimeBlocks: z.number().int().min(1),
    attestationTtlBlocks: z.number().int().min(1),
    maxMediaBytes: z.number().int().min(1),
    moderation: z.object({ rulesHash: hex64 }).loose(),
  }).loose(),
}).loose();
export type ChainInfoLite = z.infer<typeof ChainInfoSchema>;

const AccountSchema = z.object({
  address: z.string(),
  nonce: z.number().int().min(0),
  registered: z.boolean(),
  exists: z.boolean(),
  joinedHeight: z.number().int().min(0).nullable().optional(),
}).loose();
export type AccountLite = z.infer<typeof AccountSchema>;

const PostSchema = z.object({
  id: hex64,
  author: z.string(),
  contentHash: hex64,
  mediaRef: z.string().max(128),
  mediaType: z.enum(['image', 'video', 'text']),
  category: z.string(),
  size: z.number().int().min(0),
  height,
  timeMs: z.number(),
  epoch: z.number().int().min(0),
  likes: z.number().int().min(0),
  dislikes: z.number().int().min(0),
  reportCount: z.number().int().min(0),
  status: z.enum(['visible', 'hidden', 'removed']),
  caseId: hex64.nullable(),
  scorePpm: z.number().optional(),
  finalRank: z.number().nullable().optional(),
}).loose();
export type PostJson = z.infer<typeof PostSchema>;

const CaseSchema = z.object({
  id: hex64,
  postId: hex64,
  openedBy: z.enum(['oracle', 'reports']),
  reason: z.string(),
  aiScore: z.number().int().min(0).max(100).nullable(),
  openedHeight: height,
  closesHeight: height,
  keepWeight: amountStr,
  removeWeight: amountStr,
  votes: z.array(z.object({ voter: z.string(), choice: z.enum(['keep', 'remove']), weight: amountStr }).loose()),
  status: z.enum(['open', 'kept', 'removed']),
  resolvedHeight: height.nullable(),
}).loose();
export type CaseJson = z.infer<typeof CaseSchema>;

const BlockSchema = z.object({
  header: z.object({ height, timeMs: z.number() }).loose(),
  txs: z.array(z.unknown()).max(100_000),
}).loose();
export type BlockLite = z.infer<typeof BlockSchema>;

const SubmitSchema = z.union([
  z.object({ accepted: z.literal(true), txId: hex64 }),
  z.object({ accepted: z.literal(false), txId: hex64.nullable(), code: z.string(), message: z.string() }),
]);
export type SubmitResultLite = z.infer<typeof SubmitSchema>;

const TxLookupSchema = z.object({ txId: hex64, height }).loose().nullable();

function check<T>(schema: z.ZodType<T>, v: unknown, what: string): T {
  const r = schema.safeParse(v);
  if (!r.success) throw new ChainError(`unexpected ${what} from node: ${r.error.issues[0]?.message ?? 'invalid'}`);
  return r.data;
}

export interface ChainClient {
  chainInfo(): Promise<ChainInfoLite>;
  getAccount(address: string): Promise<AccountLite>;
  getBlock(height: number): Promise<BlockLite | null>;
  getTx(txId: string): Promise<{ txId: string; height: number } | null>;
  getPost(postId: string): Promise<PostJson | null>;
  listCases(status: 'open' | 'kept' | 'removed' | undefined, limit: number): Promise<CaseJson[]>;
  submitTx(stx: SignedTx): Promise<SubmitResultLite>;
}

export function createChainClient(call: RpcCaller): ChainClient {
  return {
    async chainInfo() {
      return check(ChainInfoSchema, await call('ste_chainInfo', {}), 'chainInfo');
    },
    async getAccount(address) {
      return check(AccountSchema, await call('ste_getAccount', { address }), 'account');
    },
    async getBlock(h) {
      const r = await call('ste_getBlock', { height: h });
      return r === null ? null : check(BlockSchema, r, 'block');
    },
    async getTx(txId) {
      return check(TxLookupSchema, await call('ste_getTx', { txId }), 'tx');
    },
    async getPost(postId) {
      const r = await call('ste_getPost', { postId });
      return r === null ? null : check(PostSchema, r, 'post');
    },
    async listCases(status, limit) {
      const params: Record<string, unknown> = { limit };
      if (status !== undefined) params.status = status;
      return check(z.array(CaseSchema).max(1000), await call('ste_listCases', params), 'cases');
    },
    async submitTx(stx) {
      return check(SubmitSchema, await call('ste_submitTx', { tx: toJson(stx) }), 'submit result');
    },
  };
}

/** JSON-RPC 2.0 over HTTP POST (global fetch) with a timeout and a response size cap. */
export function httpRpcCaller(url: string, opts: { timeoutMs?: number; maxResponseBytes?: number } = {}): RpcCaller {
  const timeoutMs = opts.timeoutMs ?? 5000;
  const maxBytes = opts.maxResponseBytes ?? 16 * 1024 * 1024;
  let id = 0;
  return async (method, params) => {
    id += 1;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new ChainError(`node unreachable: ${(e as Error).message}`);
    }
    const len = Number(res.headers.get('content-length') ?? '0');
    if (len > maxBytes) throw new ChainError('node response too large');
    const text = await res.text();
    if (text.length > maxBytes) throw new ChainError('node response too large');
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ChainError(`node returned non-JSON (HTTP ${res.status})`);
    }
    const b = body as { result?: unknown; error?: { code?: unknown; message?: unknown } };
    if (b !== null && typeof b === 'object' && b.error !== undefined) {
      const code = typeof b.error?.code === 'number' ? b.error.code : null;
      throw new ChainError(`node error: ${String(b.error?.message ?? 'unknown')}`, code);
    }
    if (b === null || typeof b !== 'object' || !('result' in b)) throw new ChainError('malformed JSON-RPC response');
    return b.result;
  };
}

/** Map chain failures to 502 CHAIN_UNAVAILABLE for HTTP handlers. */
export async function withChain<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError('CHAIN_UNAVAILABLE', 'the chain node is not reachable right now', {});
  }
}
