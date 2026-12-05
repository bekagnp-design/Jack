import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { toHex, type TxBody } from '@ste/core';
import { Icon } from '@/components/Icon';
import { StepHeader } from '@/components/StepHeader';
import { Button, Card, Note, Screen, Txt } from '@/components/ui';
import { errCode } from '@/lib/errors';
import { shortAddr } from '@/lib/format';
import { errorText } from '@/lib/i18n';
import { useChain } from '@/state/chain';
import { draft } from '@/state/onboardingDraft';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, space } from '@/theme';

type Phase = 'idle' | 'key' | 'attest' | 'submit' | 'block' | 'done' | 'error';
const ORDER: Phase[] = ['key', 'attest', 'submit', 'block', 'done'];

function StepLine({ label, state }: { label: string; state: 'todo' | 'doing' | 'done' }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}>
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 13,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: state === 'done' ? colors.ok : state === 'doing' ? colors.goldSoft : colors.bgElevated,
          borderWidth: 1,
          borderColor: state === 'todo' ? colors.line : 'transparent',
        }}
      >
        {state === 'done' ? <Icon name="check" size={15} color="#05130C" stroke={3} /> : state === 'doing' ? <ActivityIndicator size="small" color={colors.gold} /> : null}
      </View>
      <Txt v="body" color={state === 'todo' ? colors.textMute : colors.text}>
        {label}
      </Txt>
    </View>
  );
}

export default function WalletStep() {
  const { t, lang } = useSettings();
  const { backend, height } = useChain();
  const wallet = useWallet();
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [sentAt, setSentAt] = useState<number | null>(null);

  // wait for the register tx to land in a block
  useEffect(() => {
    if (phase === 'block' && wallet.account?.registered) setPhase('done');
  }, [phase, wallet.account, height]);

  async function go() {
    setError(null);
    try {
      setPhase('key');
      const keys = wallet.pub ? await wallet.getKeys() : (await wallet.create()).keys;
      setPhase('attest');
      if (!draft.verificationToken) throw new Error('UNAUTHORIZED');
      const att = await backend.server.passkeyRegisterVerify(draft.verificationToken, draft.passkeyCredential, toHex(keys.pubKey));
      setPhase('submit');
      const r = await wallet.send({ type: 'register', attestation: att.attestation } as TxBody);
      if (!r.accepted) throw new Error(r.code);
      draft.verificationToken = null;
      setSentAt(height);
      setPhase('block');
    } catch (e) {
      setPhase('error');
      setError(errorText(lang, errCode(e)));
    }
  }

  const idx = ORDER.indexOf(phase);
  const st = (p: Phase): 'todo' | 'doing' | 'done' => {
    const i = ORDER.indexOf(p);
    if (phase === 'done' || i < idx) return 'done';
    if (i === idx) return 'doing';
    return 'todo';
  };

  return (
    <Screen
      header={<StepHeader step={4} label={t('wallet.step')} title={t('wallet.title')} subtitle={t('wallet.subtitle')} />}
      footer={
        phase === 'done' ? (
          <Button title={t('continue')} onPress={() => router.replace('/onboarding/backup')} testID="wallet-continue" />
        ) : (
          <Button title={t('wallet.create')} icon="key" onPress={go} loading={phase !== 'idle' && phase !== 'error'} testID="create-wallet" />
        )
      }
    >
      <Card style={{ marginTop: space.xl }}>
        {/* labels switch to the past tense once a step is done */}
        {(() => {
          const s = (p: Phase) => (phase === 'idle' || phase === 'error' ? 'todo' : st(p));
          const block = sentAt ? ` #${sentAt + 1}` : '';
          return (
            <>
              <StepLine label={t(s('key') === 'done' ? 'wallet.keyCreated' : 'wallet.creating')} state={s('key')} />
              <StepLine label={t(s('attest') === 'done' ? 'wallet.registered' : 'wallet.registering')} state={s('attest')} />
              <StepLine label={(s('block') === 'done' ? t('wallet.inBlock') : t('wallet.waitingBlock')) + block} state={s('block')} />
            </>
          );
        })()}
      </Card>
      {wallet.pub && (phase === 'done' || phase === 'block') ? (
        <Animated.View entering={FadeInDown.duration(400)} style={{ marginTop: space.lg, gap: space.md }}>
          <Card glow>
            <Txt v="label">{t('wallet.address')}</Txt>
            <Txt v="mono" style={{ marginTop: 6, fontSize: 14 }} selectable>
              {shortAddr(wallet.pub.address, 14, 8)}
            </Txt>
          </Card>
          <Note icon="shield" tone={wallet.pub.protection === 'web-crypto' || wallet.pub.protection === 'memory' ? 'gold' : 'ok'}>
            {t(`wallet.protection.${wallet.pub.protection}` as 'wallet.protection.memory')}
          </Note>
        </Animated.View>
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
