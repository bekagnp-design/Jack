// iPhone Safari only: Safari's own bars cannot be hidden by a web page, so suggest "Add to Home Screen" once —
// the home-screen app opens full screen. Dismissed for good with the X (stored on the device).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { offerHomeScreenInstall } from '@/lib/platform/pwa';
import { useSettings } from '@/state/settings';
import { colors, radius } from '@/theme';
import { Icon } from './Icon';
import { Txt } from './ui';

const KEY = 'ste.installHint.dismissed';

export function InstallHint() {
  const { t } = useSettings();
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!offerHomeScreenInstall()) return;
    let alive = true;
    AsyncStorage.getItem(KEY)
      .then((v) => alive && v !== '1' && setShow(true))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  if (!show) return null;
  const dismiss = () => {
    setShow(false);
    AsyncStorage.setItem(KEY, '1').catch(() => undefined);
  };
  return (
    <Animated.View entering={FadeIn.delay(1200)} exiting={FadeOut} style={{ marginHorizontal: 12, marginTop: 2 }} testID="install-hint">
      <View
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(14,15,19,0.82)', borderRadius: radius.md, borderWidth: 1, borderColor: 'rgba(255,200,61,0.35)', paddingVertical: 8, paddingLeft: 12, paddingRight: 6 }}
        accessibilityRole="summary"
      >
        <Icon name="share" size={18} color={colors.gold} />
        <Txt v="small" color={colors.text} style={{ flex: 1 }}>
          {t('pwa.hint')}
        </Txt>
        <Pressable onPress={dismiss} hitSlop={10} accessibilityRole="button" accessibilityLabel={t('close')} style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="x" size={16} color={colors.textDim} />
        </Pressable>
      </View>
    </Animated.View>
  );
}
