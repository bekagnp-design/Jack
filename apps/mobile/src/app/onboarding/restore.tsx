import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Button, Header, Input, Note, Screen, Segmented, Txt } from '@/components/ui';
import { decryptBackup, normalizePhrase, phraseToKeyPair } from '@/lib/wallet/recovery';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, space } from '@/theme';

export default function Restore() {
  const { t } = useSettings();
  const { backend } = useChain();
  const wallet = useWallet();
  const [mode, setMode] = useState<'phrase' | 'backup'>('phrase');
  const [phrase, setPhrase] = useState('');
  const [blob, setBlob] = useState('');
  const [pw, setPw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const words = phrase.trim() ? phrase.trim().split(/\s+/).length : 0;

  async function go() {
    setError(null);
    setBusy(true);
    try {
      let keys;
      if (mode === 'phrase') {
        if (!normalizePhrase(phrase)) throw new Error('INVALID_PHRASE');
        keys = phraseToKeyPair(phrase);
      } else {
        keys = await decryptBackup(blob.trim(), pw);
      }
      if (wallet.pub) await wallet.wipe();
      await wallet.restore(keys);
      if (backend.mode === 'demo') await wallet.demoRegister();
      router.replace('/feed');
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      setError(m === 'INVALID_PHRASE' ? t('restore.invalid') : t('restore.wrongPassword'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      header={<Header title={t('restore.title')} />}
      footer={<Button title={t('restore.do')} icon="key" onPress={go} loading={busy} disabled={mode === 'phrase' ? words !== 24 : !blob || !pw} />}
    >
      <Txt v="body" color={colors.textDim} style={{ marginTop: space.sm }}>
        {t('restore.subtitle')}
      </Txt>
      <View style={{ marginTop: space.lg }}>
        <Segmented
          options={[
            { key: 'phrase', label: t('restore.phrase') },
            { key: 'backup', label: t('restore.backup') },
          ]}
          value={mode}
          onChange={setMode}
        />
      </View>
      <View style={{ marginTop: space.lg, gap: space.md }}>
        {mode === 'phrase' ? (
          <>
            <Input
              value={phrase}
              onChangeText={setPhrase}
              multiline
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="word1 word2 … word24"
              style={{ height: 140, paddingTop: 14, textAlignVertical: 'top' }}
              mono
            />
            <Txt v="small" color={words === 24 ? colors.ok : colors.textMute}>
              {words} / 24
            </Txt>
          </>
        ) : (
          <>
            <Input value={blob} onChangeText={setBlob} multiline autoCapitalize="none" placeholder='{"v":1,"kind":"ste-wallet-backup",…}' style={{ height: 120, paddingTop: 14 }} mono />
            <Input label={t('backup.password')} value={pw} onChangeText={setPw} secureTextEntry autoCapitalize="none" />
          </>
        )}
        {error ? (
          <Note icon="x" tone="danger">
            {error}
          </Note>
        ) : null}
        <Note icon="shield">{t('wallet.subtitle')}</Note>
      </View>
    </Screen>
  );
}
