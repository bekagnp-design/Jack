// Settings: language, network (in-app DEMO chain or a real node + server), security, chain info, honesty notes.
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { LangToggle } from '@/components/Brand';
import { Icon, type IconName } from '@/components/Icon';
import { toast } from '@/components/Toast';
import { Button, Card, Divider, Header, Input, Note, Row, Screen, Segmented, SectionTitle, Txt } from '@/components/ui';
import { validateRpcUrl } from '@/lib/chain/httpRpc';
import { fmtSte, shortHash } from '@/lib/format';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, space } from '@/theme';

function Action({ icon, title, onPress, tone = 'normal', testID }: { icon: IconName; title: string; onPress: () => void; tone?: 'normal' | 'danger'; testID?: string }) {
  const c = tone === 'danger' ? colors.danger : colors.text;
  return (
    <Pressable onPress={onPress} testID={testID} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 13, opacity: pressed ? 0.7 : 1 })}>
      <Icon name={icon} size={19} color={tone === 'danger' ? colors.danger : colors.textDim} />
      <Txt v="body" color={c} style={{ flex: 1 }}>
        {title}
      </Txt>
      <Icon name="chevron" size={16} color={colors.textMute} />
    </Pressable>
  );
}

export default function SettingsScreen() {
  const { t, settings, update } = useSettings();
  const { info, backend, error } = useChain();
  const wallet = useWallet();
  const [mode, setMode] = useState(settings.backend);
  const [rpcUrl, setRpcUrl] = useState(settings.rpcUrl);
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);

  function apply() {
    if (mode === 'demo') {
      update({ backend: 'demo' });
      toast(t('settings.saved'), 'ok');
      return;
    }
    const r = validateRpcUrl(rpcUrl.trim());
    const s = validateRpcUrl(serverUrl.trim());
    if (!r || !s) return setUrlError(t('settings.invalidUrl'));
    setUrlError(null);
    update({ backend: 'real', rpcUrl: rpcUrl.trim(), serverUrl: serverUrl.trim() });
    toast(t('settings.saved'), 'ok');
  }

  async function wipe() {
    await wallet.wipe();
    setConfirmWipe(false);
    router.replace('/onboarding');
  }

  const dirty = mode !== settings.backend || (mode === 'real' && (rpcUrl !== settings.rpcUrl || serverUrl !== settings.serverUrl));
  return (
    <Screen header={<Header title={t('settings.title')} />}>
      <View style={{ gap: space.sm, paddingTop: space.sm }}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <Icon name="globe" size={19} color={colors.textDim} />
            <Txt v="body">{t('settings.language')}</Txt>
          </View>
          <LangToggle />
        </Card>

        <SectionTitle>{t('settings.backend')}</SectionTitle>
        <Card style={{ gap: space.md }}>
          <Segmented
            options={[
              { key: 'demo', label: t('demoBadge') },
              { key: 'real', label: t('settings.real') },
            ]}
            value={mode}
            onChange={setMode}
          />
          <Txt v="small">{mode === 'demo' ? t('settings.demoSub') : t('settings.realSub')}</Txt>
          {mode === 'real' ? (
            <>
              <Input label={t('settings.rpcUrl')} value={rpcUrl} onChangeText={setRpcUrl} autoCapitalize="none" autoCorrect={false} mono />
              <Input label={t('settings.serverUrl')} value={serverUrl} onChangeText={setServerUrl} autoCapitalize="none" autoCorrect={false} mono error={urlError} />
            </>
          ) : null}
          <Button title={t('settings.apply')} kind="secondary" small onPress={apply} disabled={!dirty} />
          <Txt v="small" color={colors.textMute}>
            {t('settings.restartNote')}
          </Txt>
          {error && settings.backend === 'real' ? <Note tone="danger">{t('settings.nodeError', { e: error.slice(0, 120) })}</Note> : null}
        </Card>

        <SectionTitle>{t('settings.security')}</SectionTitle>
        <Card style={{ paddingVertical: space.xs }}>
          {wallet.pub ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 12 }}>
              <Icon name={wallet.pub.protection === 'biometric-keystore' ? 'fingerprint' : 'shield'} size={19} color={wallet.pub.protection === 'web-crypto' || wallet.pub.protection === 'memory' ? colors.gold : colors.ok} />
              <Txt v="small" color={colors.textDim} style={{ flex: 1 }}>
                {t(('wallet.protection.' + wallet.pub.protection) as 'wallet.protection.keystore')}
              </Txt>
            </View>
          ) : null}
          <Divider />
          <Action icon="key" title={t('settings.showPhrase')} onPress={() => router.push('/backup')} testID="show-phrase" />
          <Divider />
          <Action icon="lock" title={t('settings.encryptedBackup')} onPress={() => router.push({ pathname: '/backup', params: { mode: 'encrypted' } })} />
          <Divider />
          <Action
            icon="lock"
            title={t('settings.lock')}
            onPress={() => {
              wallet.lock();
              toast(t('settings.locked'), 'ok');
            }}
          />
          <Divider />
          <Action icon="x" title={t('settings.wipe')} tone="danger" onPress={() => setConfirmWipe(true)} testID="wipe" />
        </Card>
        {confirmWipe ? (
          <Card style={{ gap: space.md, borderColor: colors.danger }}>
            <Txt v="body">{t('settings.wipeConfirm')}</Txt>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Button title={t('cancel')} kind="secondary" small style={{ flex: 1 }} onPress={() => setConfirmWipe(false)} />
              <Button title={t('settings.wipeDo')} kind="danger" small style={{ flex: 1 }} onPress={wipe} testID="wipe-confirm" />
            </View>
          </Card>
        ) : null}

        <SectionTitle>{t('settings.chain')}</SectionTitle>
        <Card style={{ paddingVertical: space.xs }}>
          <Row label="Chain ID" value={info?.chainId ?? '—'} />
          <Row label={t('settings.height')} value={info ? '#' + info.height : '—'} />
          <Row label={t('settings.validators')} value={info ? String(info.validators.length) : '—'} />
          <Row label={t('settings.mined')} value={info ? fmtSte(info.totalSupply, 0) + ' STE' : '—'} />
          <Row label={t('settings.burned')} value={info ? fmtSte(info.burned, 4) + ' STE' : '—'} />
          <Row label="Genesis" value={<Txt v="mono">{info ? shortHash(info.genesisHash, 12) : '—'}</Txt>} />
          <Row label={t('settings.node')} value={<Txt v="mono">{backend.demo ? 'in-app simulator' : (info?.nodeVersion ?? '—')}</Txt>} />
        </Card>

        <SectionTitle>{t('settings.about')}</SectionTitle>
        <Note icon="info" tone="gold">
          {t('settings.honesty1')}
        </Note>
        <Note icon="layers">{t('settings.honesty2')}</Note>
        <Note icon="image">{t('settings.honesty3')}</Note>
        <Txt v="small" center color={colors.textMute} style={{ marginTop: space.md }}>
          Scroll to Earn · {t('settings.version')} {Constants.expoConfig?.version ?? '0.1.0'} · {backend.mode.toUpperCase()}
        </Txt>
      </View>
    </Screen>
  );
}
