import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { Icon } from '@/components/Icon';
import { StepHeader } from '@/components/StepHeader';
import { Button, Note, Screen } from '@/components/ui';
import { errCode } from '@/lib/errors';
import { createPasskey, passkeySupported } from '@/lib/platform/passkey';
import { DEMO_PASSKEY_BYPASS } from '@/lib/server/types';
import { useChain } from '@/state/chain';
import { draft } from '@/state/onboardingDraft';
import { useSettings } from '@/state/settings';
import { colors, space } from '@/theme';

function Pulse() {
  const s = useSharedValue(1);
  useEffect(() => {
    s.value = withRepeat(withSequence(withTiming(1.08, { duration: 900 }), withTiming(1, { duration: 900 })), -1);
  }, [s]);
  const st = useAnimatedStyle(() => ({ transform: [{ scale: s.value }] }));
  return (
    <Animated.View
      style={[
        {
          width: 140,
          height: 140,
          borderRadius: 70,
          backgroundColor: colors.goldSoft,
          borderWidth: 1,
          borderColor: 'rgba(255,200,61,0.35)',
          alignItems: 'center',
          justifyContent: 'center',
          alignSelf: 'center',
        },
        st,
      ]}
    >
      <Icon name="fingerprint" size={68} color={colors.gold} stroke={1.6} />
    </Animated.View>
  );
}

export default function PasskeyStep() {
  const { t } = useSettings();
  const { backend } = useChain();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const demo = backend.mode === 'demo';
  const supported = passkeySupported();

  async function real() {
    if (!draft.verificationToken) return;
    setBusy(true);
    setError(null);
    try {
      const options = await backend.server.passkeyRegisterOptions(draft.verificationToken);
      draft.passkeyCredential = await createPasskey(options);
      router.push('/onboarding/wallet');
    } catch (e) {
      setError(t('passkey.failed') + ' (' + errCode(e) + ')');
    } finally {
      setBusy(false);
    }
  }

  function bypass() {
    draft.passkeyCredential = DEMO_PASSKEY_BYPASS;
    router.push('/onboarding/wallet');
  }

  return (
    <Screen
      header={<StepHeader step={3} label={t('passkey.step')} title={t('passkey.title')} subtitle={t('passkey.subtitle')} />}
      footer={
        <View style={{ gap: space.md }}>
          {demo ? (
            <Button title={t('passkey.devBypass')} icon="zap" onPress={bypass} testID="passkey-bypass" />
          ) : (
            <Button title={t('passkey.create')} icon="fingerprint" onPress={real} loading={busy} disabled={!supported} testID="passkey-create" />
          )}
        </View>
      }
    >
      <View style={{ marginTop: space.xxl, marginBottom: space.xl }}>
        <Pulse />
      </View>
      {demo ? (
        <Note icon="info" tone="gold">
          {t('passkey.devBypassNote')}
        </Note>
      ) : !supported ? (
        <Note icon="info" tone="danger">
          {t('passkey.needsDevBuild')}
        </Note>
      ) : null}
      {error ? (
        <View style={{ marginTop: space.md }}>
          <Note icon="x" tone="danger">
            {error}
          </Note>
        </View>
      ) : null}
    </Screen>
  );
}
