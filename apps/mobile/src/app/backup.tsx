import { router, useLocalSearchParams } from 'expo-router';
import { BackupFlow } from '@/components/BackupFlow';
import { Header, Screen } from '@/components/ui';
import { useT } from '@/state/settings';

export default function BackupScreen() {
  const t = useT();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return (
    <Screen header={<Header title={mode === 'encrypted' ? t('settings.encryptedBackup') : t('backup.title')} />}>
      <BackupFlow onDone={() => router.back()} startAt={mode === 'encrypted' ? 'encrypted' : 'intro'} />
    </Screen>
  );
}
