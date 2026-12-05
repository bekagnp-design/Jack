// Receive STE: QR of my address + copy / share.
import * as Clipboard from 'expo-clipboard';
import { Share, View } from 'react-native';
import { QrCode } from '@/components/QrCode';
import { toast } from '@/components/Toast';
import { Button, Card, Header, Note, Screen, Txt } from '@/components/ui';
import { receiveUri } from '@/lib/qr';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, radius, space } from '@/theme';

export default function Receive() {
  const { t } = useSettings();
  const { address } = useWallet();
  if (!address) return <Screen header={<Header title={t('receive.title')} />}>{null}</Screen>;
  // address split in groups of 4 for reading it aloud / comparing
  const grouped = address.slice(4).match(/.{1,4}/g)?.join(' ') ?? address;
  return (
    <Screen header={<Header title={t('receive.title')} />}>
      <View style={{ gap: space.lg, paddingTop: space.md, alignItems: 'center' }}>
        <Txt v="body" center color={colors.textDim}>
          {t('receive.subtitle')}
        </Txt>
        <View style={{ padding: 14, backgroundColor: '#FFFFFF', borderRadius: radius.xl, shadowColor: colors.gold, shadowOpacity: 0.25, shadowRadius: 30 }} testID="qr">
          <QrCode value={receiveUri(address)} size={236} />
        </View>
        <Card style={{ alignSelf: 'stretch', gap: 6 }}>
          <Txt v="label">{t('wallet.address')}</Txt>
          <Txt v="mono" selectable style={{ fontSize: 14, lineHeight: 21 }}>
            <Txt v="mono" color={colors.gold} style={{ fontSize: 14 }}>
              ste1
            </Txt>
            {grouped.slice(0)}
          </Txt>
        </Card>
        <View style={{ flexDirection: 'row', gap: space.md, alignSelf: 'stretch' }}>
          <Button
            title={t('copy')}
            icon="copy"
            style={{ flex: 1 }}
            onPress={async () => {
              await Clipboard.setStringAsync(address);
              toast(t('copied'), 'ok');
            }}
            testID="copy-address"
          />
          <Button title={t('receive.share')} icon="send" kind="secondary" style={{ flex: 1 }} onPress={() => void Share.share({ message: address }).catch(() => undefined)} />
        </View>
        <Note icon="info">{t('receive.note')}</Note>
      </View>
    </Screen>
  );
}
