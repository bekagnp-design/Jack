// REAL mode: the node stopped answering. Say so (balances show '—') and offer a retry.
import { View } from 'react-native';
import { displayHost } from '@/lib/connection';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { colors, radius, space } from '@/theme';
import { Icon } from './Icon';
import { Button, Txt } from './ui';

export function OfflineBanner() {
  const { conn, retry } = useChain();
  const { t, settings } = useSettings();
  if (conn !== 'offline') return null;
  return (
    <View
      accessibilityLiveRegion="polite"
      role="alert"
      testID="offline-banner"
      style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: colors.dangerSoft, borderRadius: radius.md, padding: space.sm, marginHorizontal: space.sm, marginTop: space.xs }}
    >
      <Icon name="x" size={16} color={colors.danger} stroke={2.4} />
      <Txt v="small" color={colors.text} style={{ flex: 1 }}>
        {t('net.offlineBanner', { host: displayHost(settings.rpcUrl) })}
      </Txt>
      <Button title={t('net.retry')} small kind="secondary" onPress={retry} testID="offline-retry" />
    </View>
  );
}
