import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import { StepHeader } from '@/components/StepHeader';
import { Button, Note, Screen, Txt } from '@/components/ui';
import { errCode } from '@/lib/errors';
import { useChain } from '@/state/chain';
import { draft } from '@/state/onboardingDraft';
import { useSettings } from '@/state/settings';
import { colors, fonts, radius, space } from '@/theme';

export default function OtpStep() {
  const { t } = useSettings();
  const { backend } = useChain();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devCode, setDevCode] = useState(draft.devCode);
  const [already, setAlready] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);

  async function verify(c = code) {
    if (!draft.requestId || c.length !== 6) return;
    setBusy(true);
    setError(null);
    try {
      const r = await backend.server.otpVerify(draft.requestId, c);
      if (r.alreadyRegistered) {
        setAlready(true);
        return;
      }
      draft.verificationToken = r.verificationToken;
      router.push('/onboarding/passkey');
    } catch (e) {
      const k = errCode(e);
      setError(k === 'OTP_EXPIRED' ? t('otp.expired') : t('otp.wrong'));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!draft.phone) return;
    try {
      const r = await backend.server.otpStart(draft.phone);
      draft.requestId = r.requestId;
      draft.devCode = r.devCode ?? null;
      setDevCode(draft.devCode);
      setError(null);
    } catch (e) {
      setError(errCode(e));
    }
  }

  return (
    <Screen
      header={<StepHeader step={2} label={t('otp.step')} title={t('otp.title')} subtitle={t('otp.subtitle', { phone: draft.phone ?? '' })} />}
      footer={<Button title={t('otp.verify')} onPress={() => verify()} loading={busy} disabled={code.length !== 6} testID="verify" />}
    >
      <Pressable onPress={() => input.current?.focus()} style={{ marginTop: space.xl, flexDirection: 'row', gap: 8, justifyContent: 'space-between' }}>
        {Array.from({ length: 6 }, (_, i) => {
          const ch = code[i] ?? '';
          const active = i === code.length;
          return (
            <View
              key={i}
              style={{
                flex: 1,
                maxWidth: 56,
                height: 64,
                borderRadius: radius.md,
                backgroundColor: colors.bgElevated,
                borderWidth: active ? 2 : 1,
                borderColor: error ? colors.danger : active ? colors.gold : ch ? colors.line : colors.lineSoft,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Txt v="numLg">{ch}</Txt>
            </View>
          );
        })}
      </Pressable>
      <TextInput
        ref={input}
        testID="otp-input"
        value={code}
        onChangeText={(s) => {
          const d = s.replace(/\D/g, '').slice(0, 6);
          setCode(d);
          setError(null);
          if (d.length === 6) void verify(d);
        }}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        autoFocus
        maxLength={6}
        style={{ position: 'absolute', opacity: 0, height: 1, width: 1, fontFamily: fonts.display }}
      />
      {error ? (
        <Txt v="small" color={colors.danger} style={{ marginTop: 10 }}>
          {error}
        </Txt>
      ) : null}
      {already ? (
        <View style={{ marginTop: space.lg, gap: space.md }}>
          <Note icon="info" tone="gold">
            {t('otp.alreadyRegistered')}
          </Note>
          <Button title={t('welcome.restore')} kind="secondary" onPress={() => router.replace('/onboarding/restore')} />
        </View>
      ) : null}
      {devCode ? (
        <View style={{ marginTop: space.xl }}>
          <Note icon="zap" tone="gold">
            {t('otp.devCode', { code: devCode })}
          </Note>
        </View>
      ) : null}
      <Pressable onPress={resend} style={{ marginTop: space.lg, alignSelf: 'center', padding: 8 }}>
        <Txt v="bodyStrong" color={colors.gold}>
          {t('otp.resend')}
        </Txt>
      </Pressable>
    </Screen>
  );
}
