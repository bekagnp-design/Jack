// Recovery phrase reveal + quiz + optional encrypted backup. Used in onboarding and from Settings.
import * as Clipboard from 'expo-clipboard';
import { useMemo, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { authenticate, deviceHasLock } from '@/lib/platform/deviceAuth';
import { confirmWithDevice } from '@/lib/wallet/authPolicy';
import { encryptBackup, keyToPhrase, MIN_BACKUP_PASSWORD, quizIndexes } from '@/lib/wallet/recovery';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, radius, space } from '@/theme';
import { Icon } from './Icon';
import { toast } from './Toast';
import { Button, Card, Input, Note, SectionTitle, Txt } from './ui';

type Stage = 'intro' | 'phrase' | 'quiz' | 'encrypted';

export function BackupFlow({ onDone, startAt = 'intro' }: { onDone: () => void; startAt?: Stage }) {
  const { t } = useSettings();
  const wallet = useWallet();
  const [stage, setStage] = useState<Stage>(startAt);
  const [words, setWords] = useState<string[] | null>(null);
  const [quiz] = useState(() => quizIndexes(3));
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [quizError, setQuizError] = useState(false);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [blob, setBlob] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reveal() {
    setBusy(true);
    try {
      // always ask, even when the wallet is already unlocked: the phrase is the whole wallet
      if (Platform.OS !== 'web' && !(await confirmWithDevice({ authenticate, deviceHasLock }, t('backup.reveal'), t('cancel')))) {
        toast(t('send.authFailed'), 'error');
        return;
      }
      const keys = await wallet.getKeys();
      setWords(keyToPhrase(keys.privKey).split(' '));
      setStage('phrase');
    } catch {
      toast(t('send.authFailed'), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function checkQuiz() {
    if (!words) return;
    const ok = quiz.every((i, k) => (answers[k] ?? '').trim().toLowerCase() === words[i]);
    setQuizError(!ok);
    if (ok) {
      await wallet.markBackedUp();
      setWords(null); // drop the phrase from memory/UI
      setStage('encrypted');
    }
  }

  async function makeEncrypted() {
    if (pw.length < MIN_BACKUP_PASSWORD) return setPwError(t('backup.weak'));
    if (pw !== pw2) return setPwError(t('backup.mismatch'));
    setPwError(null);
    setBusy(true);
    try {
      const keys = await wallet.getKeys();
      const b = await encryptBackup(keys, pw);
      setBlob(JSON.stringify(b));
      setPw('');
      setPw2('');
    } finally {
      setBusy(false);
    }
  }

  const grid = useMemo(() => words ?? Array.from({ length: 24 }, () => '••••••'), [words]);

  if (stage === 'intro') {
    return (
      <View style={{ gap: space.lg }}>
        <Card style={{ alignItems: 'center', paddingVertical: space.xxl, gap: space.md }}>
          <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="key" size={34} color={colors.gold} />
          </View>
          <Txt v="body" center color={colors.textDim}>
            {t('backup.subtitle')}
          </Txt>
        </Card>
        <Note icon="eye" tone="danger">
          {t('backup.warn1')}
        </Note>
        <Note icon="image" tone="danger">
          {t('backup.warn2')}
        </Note>
        <Button title={t('backup.reveal')} icon="eye" onPress={reveal} loading={busy} testID="reveal" />
        <Button title={t('backup.later')} kind="ghost" onPress={onDone} testID="backup-later" />
        <Txt v="small" center color={colors.textMute}>
          {t('backup.laterWarn')}
        </Txt>
      </View>
    );
  }

  if (stage === 'phrase') {
    return (
      <Animated.View entering={FadeIn} style={{ gap: space.lg }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {grid.map((w, i) => (
            <View
              key={i}
              style={{
                width: '31.5%',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: colors.bgElevated,
                borderRadius: radius.sm,
                paddingVertical: 9,
                paddingHorizontal: 8,
                borderWidth: 1,
                borderColor: colors.lineSoft,
              }}
            >
              <Txt v="small" color={colors.textMute} style={{ width: 18, textAlign: 'right' }}>
                {i + 1}
              </Txt>
              <Txt v="mono" style={{ fontSize: 13.5 }} selectable={false} testID={'word-' + i}>
                {w}
              </Txt>
            </View>
          ))}
        </View>
        <Note icon="eye" tone="danger">
          {t('backup.warn1')}
        </Note>
        <Button title={t('backup.written')} icon="check" onPress={() => setStage('quiz')} testID="written" />
      </Animated.View>
    );
  }

  if (stage === 'quiz') {
    return (
      <Animated.View entering={FadeIn} style={{ gap: space.md }}>
        <SectionTitle>{t('backup.quizTitle')}</SectionTitle>
        {quiz.map((idx, k) => (
          <Input
            key={idx}
            label={t('backup.quizWord', { n: idx + 1 })}
            testID={'quiz-' + idx}
            value={answers[k]}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={(s) => setAnswers((a) => a.map((x, j) => (j === k ? s : x)))}
            error={quizError ? ' ' : null}
          />
        ))}
        {quizError ? (
          <Txt v="small" color={colors.danger}>
            {t('backup.quizWrong')}
          </Txt>
        ) : null}
        <Button title={t('continue')} onPress={checkQuiz} disabled={answers.some((a) => !a.trim())} testID="quiz-check" />
        <Pressable onPress={() => setStage('phrase')} style={{ alignSelf: 'center', padding: 8 }}>
          <Txt v="bodyStrong" color={colors.gold}>
            {t('back')}
          </Txt>
        </Pressable>
      </Animated.View>
    );
  }

  return (
    <Animated.View entering={FadeIn} style={{ gap: space.md }}>
      {wallet.pub?.backedUp ? (
        <Note icon="check" tone="ok">
          {t('backup.title')} ✓
        </Note>
      ) : null}
      <SectionTitle>{t('backup.encryptedTitle')}</SectionTitle>
      <Txt v="body" color={colors.textDim}>
        {t('backup.encryptedText')}
      </Txt>
      {blob ? (
        <Card glow style={{ gap: space.md }}>
          <Txt v="small" color={colors.gold}>
            {t('backup.encryptedReady')}
          </Txt>
          <Txt v="mono" numberOfLines={4} selectable>
            {blob}
          </Txt>
          <Button
            title={t('copy')}
            icon="copy"
            kind="secondary"
            small
            onPress={async () => {
              await Clipboard.setStringAsync(blob);
              toast(t('copied'), 'ok');
            }}
          />
        </Card>
      ) : (
        <>
          <Input label={t('backup.password')} value={pw} onChangeText={setPw} secureTextEntry autoCapitalize="none" />
          <Input label={t('backup.password2')} value={pw2} onChangeText={setPw2} secureTextEntry autoCapitalize="none" error={pwError} />
          <Button title={t('backup.makeEncrypted')} kind="secondary" icon="lock" onPress={makeEncrypted} loading={busy} disabled={!pw} />
        </>
      )}
      <Button title={t('done')} onPress={onDone} style={{ marginTop: space.md }} testID="backup-done" />
    </Animated.View>
  );
}
