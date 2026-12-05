import { router } from 'expo-router';
import { useState } from 'react';
import { TextInput, View } from 'react-native';
import { StepHeader } from '@/components/StepHeader';
import { Button, Screen, Txt } from '@/components/ui';
import { errCode } from '@/lib/errors';
import { normalizePhone } from '@/lib/format';
import { errorText } from '@/lib/i18n';
import { useChain } from '@/state/chain';
import { draft } from '@/state/onboardingDraft';
import { useSettings } from '@/state/settings';
import { colors, fonts, radius, space } from '@/theme';

export default function PhoneStep() {
  const { t, lang } = useSettings();
  const { backend } = useChain();
  const [raw, setRaw] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const phone = normalizePhone(raw);

  async function submit() {
    if (!phone) {
      setError(t('phone.invalid'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const r = await backend.server.otpStart(phone);
      draft.phone = phone;
      draft.requestId = r.requestId;
      draft.devCode = r.devCode ?? null;
      router.push('/onboarding/otp');
    } catch (e) {
      setError(errorText(lang, errCode(e)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen
      header={<StepHeader step={1} label={t('phone.step')} title={t('phone.title')} subtitle={t('phone.subtitle')} />}
      footer={<Button title={t('phone.send')} onPress={submit} loading={busy} disabled={!raw} testID="send-code" />}
    >
      <View style={{ marginTop: space.xl, flexDirection: 'row', gap: 10 }}>
        {/* the prefix box never shrinks and the input may shrink below its content width (minWidth 0),
            so on narrow phones the number field stays on screen instead of overflowing the row */}
        <View style={{ flexShrink: 0, height: 60, paddingHorizontal: 16, borderRadius: radius.md, backgroundColor: colors.bgElevated, borderWidth: 1, borderColor: colors.line, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 }}>
          <Txt v="h3">🇬🇪</Txt>
          <Txt v="num">+995</Txt>
        </View>
        <TextInput
          testID="phone-input"
          value={raw}
          onChangeText={(s) => {
            setRaw(s.replace(/[^\d+\s]/g, '').slice(0, 18));
            setError(null);
          }}
          onSubmitEditing={submit}
          placeholder={t('phone.placeholder')}
          placeholderTextColor={colors.textMute}
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          autoFocus
          selectionColor={colors.gold}
          accessibilityLabel={t('phone.inputLabel')}
          style={{
            flex: 1,
            minWidth: 0,
            height: 60,
            borderRadius: radius.md,
            backgroundColor: colors.bgElevated,
            borderWidth: 1,
            borderColor: error ? colors.danger : phone ? colors.gold : colors.line,
            color: colors.text,
            paddingHorizontal: 16,
            fontFamily: fonts.display,
            fontSize: 22,
            letterSpacing: 1,
            outlineStyle: 'none',
          } as object}
        />
      </View>
      {error ? (
        <Txt v="small" color={colors.danger} style={{ marginTop: 8 }}>
          {error}
        </Txt>
      ) : null}
    </Screen>
  );
}
