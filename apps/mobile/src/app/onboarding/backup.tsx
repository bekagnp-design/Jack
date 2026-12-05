import { router } from 'expo-router';
import { View } from 'react-native';
import { BackupFlow } from '@/components/BackupFlow';
import { StepHeader } from '@/components/StepHeader';
import { Screen } from '@/components/ui';
import { useT } from '@/state/settings';
import { space } from '@/theme';

export default function OnboardingBackup() {
  const t = useT();
  return (
    <Screen header={<StepHeader step={5} label={t('backup.stepLabel')} title={t('backup.title')} />}>
      <View style={{ marginTop: space.lg }} />
      <BackupFlow onDone={() => router.replace('/feed')} />
    </Screen>
  );
}
