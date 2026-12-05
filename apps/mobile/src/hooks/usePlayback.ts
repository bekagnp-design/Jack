// Inputs of the autoplay decision that come from the app shell: is this screen focused, is the page / app visible,
// and the sound preference.
import { useIsFocused } from 'expo-router';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';
import { effectiveMuted, isSoundBlocked, subscribeSoundBlocked } from '@/lib/video/sound';
import { useSettings } from '@/state/settings';

function pageVisibleNow(): boolean {
  if (Platform.OS === 'web') return typeof document === 'undefined' || document.visibilityState !== 'hidden';
  return AppState.currentState === 'active' || AppState.currentState == null;
}

/** false while the browser tab / home-screen app is hidden, or the native app is in the background */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState(pageVisibleNow);
  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof document === 'undefined') return;
      const onVis = () => setVisible(document.visibilityState !== 'hidden');
      const onHide = () => setVisible(false);
      // iOS home-screen apps: pagehide / pageshow when switching apps
      document.addEventListener('visibilitychange', onVis);
      window.addEventListener('pagehide', onHide);
      window.addEventListener('pageshow', onVis);
      return () => {
        document.removeEventListener('visibilitychange', onVis);
        window.removeEventListener('pagehide', onHide);
        window.removeEventListener('pageshow', onVis);
      };
    }
    const sub = AppState.addEventListener('change', (s) => setVisible(s === 'active'));
    return () => sub.remove();
  }, []);
  return visible;
}

/** this screen may play video: focused in the navigator and the page / app visible */
export function usePlaybackAllowed(): boolean {
  const focused = useIsFocused();
  const visible = usePageVisible();
  return focused && visible;
}

/** what the sound button shows and what the player uses */
export function useMuted(): { muted: boolean; preference: boolean; blocked: boolean } {
  const { settings } = useSettings();
  const blocked = useSyncExternalStore(subscribeSoundBlocked, isSoundBlocked, isSoundBlocked);
  return { muted: effectiveMuted(settings.muted, blocked), preference: settings.muted, blocked };
}
