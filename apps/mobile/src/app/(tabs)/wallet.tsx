// Wallet: total / available / vesting, send + receive, demo faucet, tx history.
import * as Clipboard from 'expo-clipboard';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { STE } from '@ste/core';
import { Icon, type IconName } from '@/components/Icon';
import { toast } from '@/components/Toast';
import { TxGroupRow, TxRow } from '@/components/TxRow';
import { Button, Card, Note, Screen, SectionTitle, Txt } from '@/components/ui';
import type { TxLookupJson } from '@/lib/chain/types';
import { coarseDuration, fmtSte, shortAddr } from '@/lib/format';
import { balanceText, groupHistory, nextUnlock } from '@/lib/walletView';
import type { MessageKey } from '@/lib/i18n';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, radius, space } from '@/theme';

function Action({ icon, label, onPress, testID }: { icon: IconName; label: string; onPress: () => void; testID: string }) {
  return (
    <Pressable onPress={onPress} testID={testID} accessibilityRole="button" style={({ pressed }) => ({ flex: 1, alignItems: 'center', gap: 8, opacity: pressed ? 0.8 : 1 })}>
      <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: colors.gold, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={22} color="#16130A" stroke={2.4} />
      </View>
      <Txt v="bodyStrong" style={{ fontSize: 13.5 }}>
        {label}
      </Txt>
    </Pressable>
  );
}

export default function WalletTab() {
  const { t } = useSettings();
  const { backend, height, info, conn } = useChain();
  const wallet = useWallet();
  const { account, address, pub } = wallet;
  const [txs, setTxs] = useState<TxLookupJson[] | null>(null);
  const [fauceting, setFauceting] = useState(false);

  useEffect(() => {
    if (!address || height === 0) return;
    let alive = true;
    backend.chain
      .call('ste_getAccountTxs', { address, limit: 50 })
      .then((r) => alive && setTxs(r))
      .catch(() => alive && setTxs([]));
    return () => {
      alive = false;
    };
  }, [backend, address, height]);

  // '—' (not a fake 0) until the account loaded, and while the node is unreachable
  const acct = conn === 'offline' ? null : account;
  const unlock = acct ? nextUnlock(acct.vesting, height) : null;
  const unlockIn = (blocks: number) => {
    const d = coarseDuration(blocks * (info?.params.blockTimeMs ?? 1000));
    return `${d.value} ${t(('unit.' + d.unit) as MessageKey)}`;
  };
  const history = txs && address ? groupHistory(txs, address) : null;

  function faucet() {
    if (!backend.demo || !address) return;
    setFauceting(true);
    const ok = backend.demo.faucet(address, 2n * STE);
    toast(ok ? t('wallet.faucetNote') : t('wallet.faucetEmpty'), ok ? 'ok' : 'error');
    setTimeout(() => setFauceting(false), 2500);
  }

  return (
    <Screen>
      <View style={{ paddingTop: space.md, gap: space.md }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Txt v="h1">{t('wallet.tabTitle')}</Txt>
          {address ? (
            <Pressable
              onPress={async () => {
                await Clipboard.setStringAsync(address);
                toast(t('copied'), 'ok');
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.bgElevated, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: colors.lineSoft }}
            >
              <Txt v="mono" color={colors.textDim}>
                {shortAddr(address)}
              </Txt>
              <Icon name="copy" size={14} color={colors.textDim} />
            </Pressable>
          ) : null}
        </View>

        <LinearGradient
          colors={['#3A2C08', '#1E1A10', '#14130F']}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ borderRadius: radius.xl, padding: space.xl, borderWidth: 1, borderColor: 'rgba(255,200,61,0.35)', gap: space.lg }}
        >
          <View style={{ gap: 4 }}>
            <Txt v="label" color={colors.gold}>
              {t('wallet.total')}
            </Txt>
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
              <Txt v="numXl" testID="wallet-total">
                {balanceText(acct?.total)}
              </Txt>
              <Txt v="h3" color={colors.gold} style={{ marginBottom: 5 }}>
                STE
              </Txt>
            </View>
          </View>
          <View style={{ flexDirection: 'row', gap: space.md }}>
            <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: radius.md, padding: space.md, gap: 2 }}>
              <Txt v="label">{t('wallet.available')}</Txt>
              <Txt v="num">{balanceText(acct?.balance)}</Txt>
            </View>
            <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.25)', borderRadius: radius.md, padding: space.md, gap: 2 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Icon name="lock" size={12} color={colors.textDim} />
                <Txt v="label">{t('wallet.vesting')}</Txt>
              </View>
              <Txt v="num">{balanceText(acct?.locked)}</Txt>
            </View>
          </View>
          {unlock ? (
            <Txt v="small" color={colors.textDim} testID="next-unlock">
              {t('wallet.nextUnlock', { ste: fmtSte(unlock.amount, 4), t: unlockIn(unlock.blocksLeft) })}
            </Txt>
          ) : null}
          <View style={{ flexDirection: 'row' }}>
            <Action icon="send" label={t('wallet.send')} onPress={() => router.push('/send')} testID="btn-send" />
            <Action icon="receive" label={t('wallet.receive')} onPress={() => router.push('/receive')} testID="btn-receive" />
            <Action icon="trophy" label={t('tab.rewards')} onPress={() => router.navigate('/rewards')} testID="btn-rewards" />
          </View>
        </LinearGradient>

        {pub ? (
          <Note icon={pub.protection === 'biometric-keystore' ? 'fingerprint' : 'shield'} tone={pub.protection === 'web-crypto' || pub.protection === 'memory' ? 'gold' : 'ok'}>
            {t(('wallet.protection.' + pub.protection) as MessageKey)}
          </Note>
        ) : null}
        {pub && !pub.backedUp ? (
          <Pressable onPress={() => router.push('/backup')}>
            <Note icon="key" tone="danger">
              {t('wallet.notBackedUp')}
            </Note>
          </Pressable>
        ) : null}

        {backend.demo ? (
          <Card style={{ gap: space.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <Icon name="zap" size={18} color={colors.gold} />
              <Txt v="bodyStrong" style={{ flex: 1 }}>
                {t('wallet.faucet')}
              </Txt>
            </View>
            <Txt v="small">{t('wallet.faucetNote')}</Txt>
            <Button title={t('wallet.faucetGet')} kind="secondary" small onPress={faucet} loading={fauceting} testID="faucet" style={{ alignSelf: 'flex-start' }} />
          </Card>
        ) : null}

        <SectionTitle>{t('wallet.history')}</SectionTitle>
        <Card style={{ paddingVertical: space.xs }}>
          {history === null ? (
            <Txt v="small" style={{ paddingVertical: space.md }}>
              {t('loading')}
            </Txt>
          ) : history.length === 0 ? (
            <Txt v="small" style={{ paddingVertical: space.md }}>
              {t('wallet.noTx')}
            </Txt>
          ) : (
            history.map((h, i) =>
              h.kind === 'tx' ? (
                <TxRow key={h.x.txId} x={h.x} me={address!} first={i === 0} />
              ) : (
                <TxGroupRow key={'g' + h.key} label={t(h.label)} count={h.count} icon={h.view.icon} first={i === 0} />
              ),
            )
          )}
        </Card>
        <Txt v="small" center color={colors.textMute}>
          {t('testnetNote')}
        </Txt>
      </View>
    </Screen>
  );
}
