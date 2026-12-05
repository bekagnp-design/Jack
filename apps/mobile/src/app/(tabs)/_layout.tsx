import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/Icon';
import { OfflineBanner } from '@/components/OfflineBanner';
import { Txt } from '@/components/ui';
import type { MessageKey } from '@/lib/i18n';
import { useT } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, MAX_WIDTH } from '@/theme';

const TABS: { name: string; icon: IconName; label: MessageKey }[] = [
  { name: 'feed', icon: 'feed', label: 'tab.feed' },
  { name: 'rewards', icon: 'trophy', label: 'tab.rewards' },
  { name: 'create', icon: 'plus', label: 'tab.create' },
  { name: 'wallet', icon: 'wallet', label: 'tab.wallet' },
  { name: 'profile', icon: 'user', label: 'tab.profile' },
];

type BarProps = {
  state: { index: number; routes: { key: string; name: string }[] };
  emitter: { emit: (e: { type: 'tabPress'; target: string; canPreventDefault: true }) => { defaultPrevented: boolean } };
  navigateToTab: (routeKey: string) => void;
};

function TabBar({ state, emitter, navigateToTab }: BarProps) {
  const t = useT();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ backgroundColor: colors.bg, borderTopWidth: 1, borderTopColor: colors.lineSoft, paddingBottom: Math.max(insets.bottom, 8) }}>
      <OfflineBanner />
      <View style={{ flexDirection: 'row', height: 60, alignItems: 'center', width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' }}>
        {state.routes.map((route, i) => {
          const tab = TABS.find((x) => x.name === route.name);
          if (!tab) return null;
          const focused = state.index === i;
          const onPress = () => {
            const ev = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !ev.defaultPrevented) navigateToTab(route.key);
          };
          if (tab.name === 'create') {
            return (
              <Pressable key={route.key} onPress={onPress} accessibilityRole="button" accessibilityLabel={t(tab.label)} style={{ flex: 1, alignItems: 'center' }} testID="tab-create">
                <View
                  style={{
                    width: 52,
                    height: 40,
                    borderRadius: 14,
                    backgroundColor: colors.gold,
                    alignItems: 'center',
                    justifyContent: 'center',
                    shadowColor: colors.gold,
                    shadowOpacity: 0.35,
                    shadowRadius: 12,
                    shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <Icon name="plus" size={24} color="#16130A" stroke={2.6} />
                </View>
              </Pressable>
            );
          }
          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              style={{ flex: 1, alignItems: 'center', gap: 4, paddingVertical: 6 }}
              testID={'tab-' + tab.name}
            >
              <Icon name={tab.icon} size={22} color={focused ? colors.gold : colors.textMute} stroke={focused ? 2.3 : 1.9} />
              <Txt v="small" color={focused ? colors.gold : colors.textMute} style={{ fontSize: 10.5, lineHeight: 13 }}>
                {t(tab.label)}
              </Txt>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabsLayout() {
  const { loading, pub } = useWallet();
  if (!loading && !pub) return <Redirect href="/onboarding" />;
  return (
    <Tabs
      tabBar={(p) => <TabBar {...(p as unknown as BarProps)} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg } }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen key={tab.name} name={tab.name} />
      ))}
    </Tabs>
  );
}
