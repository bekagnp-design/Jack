// Wallet screen helpers (pure, unit tested): balances before the account loaded, the next vesting
// unlock, and a history where runs of social txs (likes, reports, ...) collapse into one row.
import type { TxLookupJson } from './chain/types';
import { fmtSte } from './format';
import type { MessageKey } from './i18n';
import { describeTx, type TxView } from './txView';

/** '—' until the account is loaded (never a fake 0) */
export function balanceText(value: string | bigint | null | undefined, decimals = 4): string {
  if (value === null || value === undefined) return '—';
  return fmtSte(typeof value === 'bigint' ? value : BigInt(value), decimals);
}

export interface NextUnlock {
  amount: bigint;
  unlockHeight: number;
  blocksLeft: number;
}

/** the earliest still-locked vesting entries (summed when several unlock at the same height) */
export function nextUnlock(vesting: readonly { amount: string | bigint; unlockHeight: number }[] | undefined, height: number): NextUnlock | null {
  let best: NextUnlock | null = null;
  for (const v of vesting ?? []) {
    if (v.unlockHeight <= height) continue;
    const amount = BigInt(v.amount);
    if (best === null || v.unlockHeight < best.unlockHeight) best = { amount, unlockHeight: v.unlockHeight, blocksLeft: v.unlockHeight - height };
    else if (v.unlockHeight === best.unlockHeight) best = { amount: best.amount + amount, unlockHeight: best.unlockHeight, blocksLeft: best.blocksLeft };
  }
  return best;
}

export type HistoryItem = { kind: 'tx'; x: TxLookupJson } | { kind: 'group'; key: string; label: MessageKey; view: TxView; count: number };

/** consecutive social txs with the same label become one row ("Liked a post ×12") */
export function groupHistory(txs: readonly TxLookupJson[], me: string): HistoryItem[] {
  const out: HistoryItem[] = [];
  for (const x of txs) {
    const v = describeTx(x, me);
    if (v.delta !== null) {
      out.push({ kind: 'tx', x });
      continue;
    }
    const last = out[out.length - 1];
    if (last !== undefined && last.kind === 'group' && last.label === v.label) {
      last.count += 1;
      continue;
    }
    if (last !== undefined && last.kind === 'tx') {
      const lv = describeTx(last.x, me);
      if (lv.delta === null && lv.label === v.label) {
        out[out.length - 1] = { kind: 'group', key: last.x.txId, label: v.label, view: v, count: 2 };
        continue;
      }
    }
    out.push({ kind: 'tx', x });
  }
  return out;
}
