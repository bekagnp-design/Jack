import { router } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeInDown, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { LangToggle, Logo, NetBadge } from '@/components/Brand';
import { Icon, type IconName } from '@/components/Icon';
import { Button, Screen, Txt } from '@/components/ui';
import { connectionLine, connectionTone, displayHost } from '@/lib/connection';
import { useChain } from '@/state/chain';
import { resetDraft } from '@/state/onboardingDraft';
import { useSettings, useT } from '@/state/settings';
import { colors, radius, space } from '@/theme';

function Bullet({ icon, color, text, delay }: { icon: IconName; color: string; text: string; delay: number }) {
  return (
    <Animated.View entering={FadeInDown.delay(delay).duration(500)} style={styles.bullet}>
      <View style={[styles.bulletIcon, { backgroundColor: color + '22' }]}>
        <Icon name={icon} size={18} color={color} />
      </View>
      <Txt v="body" style={{ flex: 1 }} color={colors.text}>
        {text}
      </Txt>
    </Animated.View>
  );
}

function LiveDot({ color }: { color: string }) {
  const o = useSharedValue(1);
  useEffect(() => {
    o.value = withRepeat(withSequence(withTiming(0.25, { duration: 700 }), withTiming(1, { duration: 700 })), -1);
  }, [o]);
  const st = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width: 8, height: 8, borderRadius: 4, backgroundColor: color }, st]} />;
}

function OfflineRetry() {
  const t = useT();
  const { retry } = useChain();
  return <Button title={t('net.retry')} small kind="secondary" onPress={retry} testID="welcome-retry" />;
}

export default function Welcome() {
  const t = useT();
  const { height, info, conn, backend } = useChain();
  const { settings } = useSettings();
  const tone = connectionTone(conn);
  useEffect(() => resetDraft(), []);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <LinearGradient
        colors={['rgba(255,200,61,0.16)', 'rgba(255,138,31,0.05)', 'transparent']}
        style={StyleSheet.absoluteFill}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 0.6 }}
      />
      <Screen
        style={{ paddingTop: space.md }}
        footer={
          <View style={{ gap: space.md }}>
            <Button title={t('welcome.start')} icon="phone" onPress={() => router.push('/onboarding/phone')} testID="start" />
            <Button title={t('welcome.restore')} kind="ghost" onPress={() => router.push('/onboarding/restore')} />
          </View>
        }
      >
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <NetBadge />
          <LangToggle />
        </View>
        <Animated.View entering={FadeInDown.duration(600)} style={{ marginTop: space.xxl, gap: space.lg }}>
          <Logo size={68} />
          <Txt v="hero">{t('welcome.title')}</Txt>
          <Txt v="body" color={colors.textDim} style={{ fontSize: 16, lineHeight: 24 }}>
            {t('welcome.subtitle')}
          </Txt>
        </Animated.View>
        <View style={{ marginTop: space.xl, gap: space.md }}>
          <Bullet icon="heart" color={colors.like} text={t('welcome.b1')} delay={150} />
          <Bullet icon="trophy" color={colors.gold} text={t('welcome.b2')} delay={250} />
          <Bullet icon="shield" color={colors.dislike} text={t('welcome.b3')} delay={350} />
        </View>
        <View style={styles.chain}>
          <LiveDot color={tone === 'ok' ? colors.ok : tone === 'danger' ? colors.danger : colors.gold} />
          <Txt v="small" color={colors.textDim} style={{ flex: 1 }}>
            {t(connectionLine(conn, backend.mode), { n: info?.validators.length ?? '…', h: height, host: displayHost(settings.rpcUrl) })}
          </Txt>
          {conn === 'offline' ? <OfflineRetry /> : null}
        </View>
        <Txt v="small" color={colors.textMute} style={{ marginTop: space.sm }}>
          {t('testnetNote')}
        </Txt>
      </Screen>
    </View>
  );
}

const styles = StyleSheet.create({
  bullet: { flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: 'rgba(26,29,36,0.75)', padding: 14, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.lineSoft },
  bulletIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  chain: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space.xl },
});
