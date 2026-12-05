// How a tx looks from my point of view (pure, unit tested; the TxRow component maps tones to colors).
import type { MessageKey } from './i18n';
import type { TxLookupJson } from './chain/types';

export type TxTone = 'in' | 'out' | 'gold' | 'like' | 'dislike' | 'danger' | 'dim';
export type TxIcon = 'send' | 'receive' | 'shield' | 'image' | 'heart' | 'x' | 'flag' | 'scale' | 'layers';

export interface TxView {
  label: MessageKey;
  icon: TxIcon;
  tone: TxTone;
  /** signed balance change for transfers (base units, fee included when outgoing), null for social txs */
  delta: bigint | null;
  counterparty: string | null;
  memo: string | null;
}

const social = (label: MessageKey, icon: TxIcon, tone: TxTone): TxView => ({ label, icon, tone, delta: null, counterparty: null, memo: null });

export function describeTx(x: Pick<TxLookupJson, 'stx'>, me: string): TxView {
  const tx = x.stx.tx;
  switch (tx.type) {
    case 'transfer': {
      const out = tx.from === me;
      const amount = BigInt(tx.amount);
      return {
        label: out ? 'tx.transfer.out' : 'tx.transfer.in',
        icon: out ? 'send' : 'receive',
        tone: out ? 'out' : 'in',
        delta: out ? -(amount + BigInt(tx.fee)) : amount,
        counterparty: out ? tx.to : tx.from,
        memo: tx.memo ?? null,
      };
    }
    case 'register':
      return social('tx.register', 'shield', 'gold');
    case 'post':
      return social('tx.post', 'image', 'gold');
    case 'vote':
      return tx.dir === 1 ? social('tx.vote.up', 'heart', 'like') : social('tx.vote.down', 'x', 'dislike');
    case 'report':
      return social('tx.report', 'flag', 'danger');
    case 'moderation_vote':
      return social('tx.moderation_vote', 'scale', 'dim');
    case 'moderation_flag':
      return social('tx.moderation_flag', 'shield', 'danger');
    default:
      return social('tx.other', 'layers', 'dim');
  }
}
