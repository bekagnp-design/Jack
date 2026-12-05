import { router } from 'expo-router';
import { View } from 'react-native';
import { BackupFlow } from '@/components/BackupFlow';
import { Screen, Txt } from '@/components/ui';
import { useT } from '@/state/settings';
import { colors, space } from '@/theme';

export default function OnboardingBackup() {
  const t = useT();
  return (
    <Screen>
      <View style={{ marginTop: space.xl, marginBottom: space.lg, gap: 6 }}>
        <Txt v="label" color={colors.gold}>
          {t('backup.stepLabel')}
        </Txt>
        <Txt v="h1">{t('backup.title')}</Txt>
      </View>
      <BackupFlow onDone={() => router.replace('/feed')} />
    </Screen>
  );
}
