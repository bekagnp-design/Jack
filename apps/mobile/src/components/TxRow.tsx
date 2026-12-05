// One line of tx history (wallet tab).
import { View } from 'react-native';
import type { TxLookupJson } from '@/lib/chain/types';
import { fmtSte } from '@/lib/format';
import { describeTx, type TxIcon, type TxTone } from '@/lib/txView';
import { usePeople } from '@/hooks/usePeople';
import { useSettings } from '@/state/settings';
import { colors } from '@/theme';
import { Icon } from './Icon';
import { useAgo } from './PostCard';
import { Txt } from './ui';

const TONE: Record<TxTone, string> = {
  in: colors.ok,
  out: colors.text,
  gold: colors.gold,
  like: colors.like,
  dislike: colors.dislike,
  danger: colors.danger,
  dim: colors.textDim,
};

export function TxRow({ x, me, first }: { x: TxLookupJson; me: string; first?: boolean }) {
  const { t } = useSettings();
  const people = usePeople();
  const ago = useAgo();
  const v = describeTx(x, me);
  const tint = TONE[v.tone];
  const sub = v.counterparty ? people(v.counterparty).name : t('tx.block', { h: x.height });
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: colors.lineSoft }}>
      <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: tint + '1F', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={v.icon} size={18} color={tint} />
      </View>
      <View style={{ flex: 1, gap: 1 }}>
        <Txt v="bodyStrong" numberOfLines={1}>
          {t(v.label)}
        </Txt>
        <Txt v="small" color={colors.textMute} numberOfLines={1}>
          {v.memo ? `${sub} · “${v.memo}”` : sub} · {ago(x.timeMs)}
        </Txt>
      </View>
      {v.delta !== null ? (
        <Txt v="num" color={v.delta > 0n ? colors.ok : colors.text}>
          {v.delta > 0n ? '+' : ''}
          {fmtSte(v.delta, 4)}
        </Txt>
      ) : (
        <Txt v="mono" color={colors.textMute}>
          #{x.height}
        </Txt>
      )}
    </View>
  );
}

/** a run of social txs (likes, reports, ...) collapsed into one line */
export function TxGroupRow({ label, count, icon, first }: { label: string; count: number; icon: TxIcon; first?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderTopColor: colors.lineSoft }}>
      <View style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: colors.textDim + '1F', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={18} color={colors.textDim} />
      </View>
      <Txt v="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>
        {label}
      </Txt>
      <Txt v="num" color={colors.textMute}>
        ×{count}
      </Txt>
    </View>
  );
}
