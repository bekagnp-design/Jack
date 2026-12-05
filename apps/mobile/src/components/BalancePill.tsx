import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { fmtInt, fmtSteCompact } from '@/lib/format';
import { useChain } from '@/state/chain';
import { useDay } from '@/hooks/useDay';
import { useT } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, radius } from '@/theme';
import { Txt } from './ui';

/** Gold pill: total STE (available + vesting) and today's points. */
export function BalancePill() {
  const t = useT();
  const { account } = useWallet();
  const day = useDay();
  const { conn } = useChain();
  // never show a fake 0 before the account loaded (or while the node is unreachable)
  const totalText = account && conn !== 'offline' ? fmtSteCompact(BigInt(account.total)) : '—';
  const label = t('a11y.balance', { ste: totalText, points: day ? fmtInt(day.my.points) : '—' });
  return (
    <Pressable onPress={() => router.push('/wallet')} accessibilityRole="button" accessibilityLabel={label} testID="balance-pill">
      <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: colors.goldSoft, borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(255,200,61,0.35)', paddingLeft: 4, paddingRight: 12, paddingVertical: 4, gap: 8 }}>
        <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: colors.gold, alignItems: 'center', justifyContent: 'center' }}>
          <Txt v="num" color="#16130A" style={{ fontSize: 11, lineHeight: 14 }}>
            S
          </Txt>
        </View>
        <Txt v="num" color={colors.gold} style={{ fontSize: 15 }}>
          {totalText}
        </Txt>
        {day ? (
          <>
            <View style={{ width: 1, height: 14, backgroundColor: 'rgba(255,200,61,0.35)' }} />
            <Txt v="num" color={colors.text} style={{ fontSize: 13 }}>
              {fmtInt(day.my.points)} {t('pointsShort')}
            </Txt>
          </>
        ) : null}
      </View>
    </Pressable>
  );
}
