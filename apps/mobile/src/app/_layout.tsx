import '@/lib/platform/polyfills';
import { NotoSansGeorgian_400Regular } from '@expo-google-fonts/noto-sans-georgian/400Regular';
import { NotoSansGeorgian_500Medium } from '@expo-google-fonts/noto-sans-georgian/500Medium';
import { NotoSansGeorgian_700Bold } from '@expo-google-fonts/noto-sans-georgian/700Bold';
import { NotoSansGeorgian_800ExtraBold } from '@expo-google-fonts/noto-sans-georgian/800ExtraBold';
import { SpaceGrotesk_500Medium } from '@expo-google-fonts/space-grotesk/500Medium';
import { SpaceGrotesk_700Bold } from '@expo-google-fonts/space-grotesk/700Bold';
import { useFonts } from 'expo-font';
import { DarkTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ToastHost } from '@/components/Toast';
import { fixPwaLinks } from '@/lib/platform/pwa';
import { BookmarksProvider } from '@/state/bookmarks';
import { ChainProvider } from '@/state/chain';
import { SettingsProvider, useSettings } from '@/state/settings';
import { WalletProvider } from '@/state/wallet';
import { colors } from '@/theme';

SplashScreen.preventAutoHideAsync().catch(() => undefined);
fixPwaLinks();

const navTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: colors.bg, card: colors.bg, primary: colors.gold, text: colors.text, border: colors.line },
};

function Providers({ children }: { children: React.ReactNode }) {
  const { loaded } = useSettings();
  if (!loaded) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;
  return (
    <ChainProvider>
      <WalletProvider>
        <BookmarksProvider>{children}</BookmarksProvider>
      </WalletProvider>
    </ChainProvider>
  );
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    NotoSansGeorgian_400Regular,
    NotoSansGeorgian_500Medium,
    NotoSansGeorgian_700Bold,
    NotoSansGeorgian_800ExtraBold,
    SpaceGrotesk_500Medium,
    SpaceGrotesk_700Bold,
  });
  const ready = fontsLoaded || !!fontError;
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);
  if (!ready) return <View style={{ flex: 1, backgroundColor: colors.bg }} />;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.bg }}>
      <SafeAreaProvider>
        <ThemeProvider value={navTheme}>
          <SettingsProvider>
            <Providers>
              <StatusBar style="light" />
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'fade' }}>
                <Stack.Screen name="index" />
                <Stack.Screen name="onboarding" />
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="send" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                <Stack.Screen name="receive" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                <Stack.Screen name="report" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
                <Stack.Screen name="cases" options={{ animation: 'slide_from_right' }} />
                <Stack.Screen name="settings" options={{ animation: 'slide_from_right' }} />
                <Stack.Screen name="backup" options={{ animation: 'slide_from_right' }} />
                <Stack.Screen name="post/[id]" options={{ animation: 'slide_from_bottom' }} />
              </Stack>
              <ToastHost />
            </Providers>
          </SettingsProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
