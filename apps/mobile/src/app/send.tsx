// Send STE: form -> review -> biometric (native) / explicit confirm (web) -> sign on device -> submit.
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { formatSte } from '@ste/core';
import { Icon } from '@/components/Icon';
import { toast } from '@/components/Toast';
import { Avatar, Button, Card, Divider, Header, Input, Note, Row, Screen, Txt } from '@/components/ui';
import { errCode } from '@/lib/errors';
import { fmtSte, shortAddr } from '@/lib/format';
import { errorText } from '@/lib/i18n';
import { authenticate, deviceHasLock } from '@/lib/platform/deviceAuth';
import { confirmWithDevice } from '@/lib/wallet/authPolicy';
import { checkSend, maxSendable } from '@/lib/sendForm';
import { usePeople } from '@/hooks/usePeople';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, radius, space } from '@/theme';

export default function Send() {
  const { t, lang } = useSettings();
  const { backend, info } = useChain();
  const wallet = useWallet();
  const people = usePeople();
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const [stage, setStage] = useState<'form' | 'review' | 'done'>('form');
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [txId, setTxId] = useState<string | null>(null);

  const fee = info ? BigInt(info.params.transferFee) : 10_000_000n;
  const available = wallet.account ? BigInt(wallet.account.balance) : 0n;
  const check = useMemo(() => checkSend({ to, amount, memo }, { me: wallet.address ?? '', available, fee }), [to, amount, memo, wallet.address, available, fee]);
  const err = (k: 'to' | 'amount' | 'memo') => (touched && check.errors[k] ? t(check.errors[k]!) : null);

  async function confirm() {
    if (!check.ok || check.amount === null) return;
    setBusy(true);
    try {
      if (Platform.OS !== 'web') {
        const ok = await confirmWithDevice({ authenticate, deviceHasLock }, t('send.bioPrompt', { amount: fmtSte(check.amount, 9) }), t('cancel'));
        if (!ok) {
          toast(t('send.authFailed'), 'error');
          return;
        }
      }
      const r = await wallet.send({ type: 'transfer', to: to.trim(), amount: check.amount, ...(memo.trim() ? { memo: memo.trim() } : {}) });
      if (!r.accepted) {
        toast(errorText(lang, r.code), 'error');
        return;
      }
      setTxId(r.txId);
      setStage('done');
    } catch (e) {
      toast(errorText(lang, errCode(e)), 'error');
    } finally {
      setBusy(false);
    }
  }

  if (stage === 'done' && check.amount !== null) {
    return (
      <Screen header={<Header title={t('send.title')} back={false} />} footer={<Button title={t('done')} onPress={() => router.back()} testID="send-finish" />}>
        <Animated.View entering={FadeIn} style={{ alignItems: 'center', gap: space.md, paddingTop: space.xxl }}>
          <View style={{ width: 92, height: 92, borderRadius: 46, backgroundColor: colors.okSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="check" size={46} color={colors.ok} stroke={2.6} />
          </View>
          <Txt v="h2">{t('send.sent')}</Txt>
          <Txt v="numLg" color={colors.gold}>
            {fmtSte(check.amount, 9)} STE
          </Txt>
          <Txt v="body" color={colors.textDim}>
            → {people(to.trim()).name}
          </Txt>
          <Card style={{ alignSelf: 'stretch', gap: 6, marginTop: space.md }}>
            <Txt v="label">TX</Txt>
            <Txt v="mono" selectable>
              {txId}
            </Txt>
          </Card>
        </Animated.View>
      </Screen>
    );
  }

  if (stage === 'review' && check.amount !== null && check.total !== null) {
    const p = people(to.trim());
    return (
      <Screen
        header={<Header title={t('send.confirmTitle')} onBack={() => setStage('form')} />}
        footer={<Button title={t('send.confirm')} icon={Platform.OS === 'web' ? 'check' : 'fingerprint'} onPress={confirm} loading={busy} testID="send-confirm" />}
      >
        <Animated.View entering={FadeIn} style={{ gap: space.lg, paddingTop: space.lg }}>
          <View style={{ alignItems: 'center', gap: 6 }}>
            <Txt v="label">{t('send.amount')}</Txt>
            <Txt v="numXl">{fmtSte(check.amount, 9)}</Txt>
            <Txt v="h3" color={colors.gold}>
              STE
            </Txt>
          </View>
          <Card style={{ gap: 2 }}>
            <Row
              label={t('send.to')}
              value={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Avatar hue={p.hue} label={p.name} size={26} />
                  <Txt v="bodyStrong">{p.name}</Txt>
                </View>
              }
            />
            <Txt v="mono" color={colors.textMute} selectable>
              {to.trim()}
            </Txt>
            <Divider />
            {memo.trim() ? <Row label={t('send.memo')} value={<Txt v="body">“{memo.trim()}”</Txt>} /> : null}
            <Row label={t('send.feeLabel')} value={`${fmtSte(fee, 4)} STE`} />
            <Divider />
            <Row label={t('send.total')} value={`${fmtSte(check.total, 9)} STE`} valueColor={colors.gold} />
          </Card>
          <Note icon={Platform.OS === 'web' ? 'info' : 'fingerprint'} tone={Platform.OS === 'web' ? 'gold' : 'dim'}>
            {Platform.OS === 'web' ? t('send.bioWeb') : t('send.bioNative')}
          </Note>
          <Note icon="shield">{t('send.signedOnDevice')}</Note>
        </Animated.View>
      </Screen>
    );
  }

  const contacts = backend.demo?.bots.slice(0, 6) ?? [];
  return (
    <Screen
      header={<Header title={t('send.title')} />}
      footer={
        <Button
          title={t('send.review')}
          onPress={() => {
            setTouched(true);
            if (check.ok) setStage('review');
          }}
          disabled={!to || !amount}
          testID="send-review"
        />
      }
    >
      <View style={{ gap: space.lg, paddingTop: space.md }}>
        <Card style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Txt v="body" color={colors.textDim}>
            {t('wallet.available')}
          </Txt>
          <Txt v="num">{fmtSte(available, 4)} STE</Txt>
        </Card>
        <Input
          testID="send-to"
          label={t('send.to')}
          placeholder={t('send.toPlaceholder')}
          value={to}
          onChangeText={setTo}
          autoCapitalize="none"
          autoCorrect={false}
          mono
          error={err('to')}
        />
        {contacts.length ? (
          <View style={{ gap: 8, marginTop: -space.sm }}>
            <Txt v="small" color={colors.textMute}>
              {t('send.demoContacts')}
            </Txt>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {contacts.map((b, i) => {
                const p = people(b.address);
                const on = to.trim() === b.address;
                return (
                  <Pressable
                    key={b.address}
                    testID={'peer-' + i}
                    onPress={() => setTo(b.address)}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      paddingLeft: 4,
                      paddingRight: 12,
                      paddingVertical: 4,
                      borderRadius: radius.pill,
                      backgroundColor: on ? colors.goldSoft : colors.bgElevated,
                      borderWidth: 1,
                      borderColor: on ? colors.gold : colors.lineSoft,
                    }}
                  >
                    <Avatar hue={p.hue} label={p.name} size={26} />
                    <Txt v="small" color={on ? colors.gold : colors.text}>
                      {p.name}
                    </Txt>
                  </Pressable>
                );
              })}
            </ScrollView>
          </View>
        ) : null}
        <View>
          <Input
            testID="send-amount"
            label={t('send.amount')}
            placeholder="0.00"
            value={amount}
            onChangeText={(s) => setAmount(s.replace(/[^0-9.,]/g, ''))}
            keyboardType="decimal-pad"
            error={err('amount')}
            style={{ paddingRight: 80, fontSize: 20 }}
          />
          <Pressable
            onPress={() => setAmount(formatSte(maxSendable(available, fee), 9))}
            style={{ position: 'absolute', right: 10, top: 30, backgroundColor: colors.goldSoft, borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 6 }}
          >
            <Txt v="label" color={colors.gold}>
              {t('send.max')}
            </Txt>
          </Pressable>
        </View>
        <Input testID="send-memo" label={t('send.memo')} value={memo} onChangeText={setMemo} maxLength={140} error={err('memo')} />
        <Note icon="info">{t('send.fee', { fee: fmtSte(fee, 4) })}</Note>
        {wallet.address ? (
          <Txt v="small" center color={colors.textMute}>
            {t('send.from', { addr: shortAddr(wallet.address) })}
          </Txt>
        ) : null}
      </View>
    </Screen>
  );
}
