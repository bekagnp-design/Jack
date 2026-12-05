import { RpcCallError } from '@ste/core';
import { ServerError } from '@/lib/server/types';

/** Stable error code for UI messages. */
export function errCode(e: unknown): string {
  if (e instanceof ServerError) return e.code;
  if (e instanceof RpcCallError) return e.message.startsWith('NETWORK') ? 'NETWORK' : 'RPC_' + e.code;
  if (e instanceof Error) return e.message.slice(0, 60);
  return 'UNKNOWN';
}
