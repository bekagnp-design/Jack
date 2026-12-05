import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { useCallback } from 'react';
import { Platform } from 'react-native';
import { toast } from '@/components/Toast';
import { appOrigin, sharePayloadAsync } from '@/lib/platform/share';
import { appLink, shareExcerpt, sharePayload } from '@/lib/share';
import { useSettings } from '@/state/settings';

/** Link to the app: the web export's own URL (with its base path); on native EXPO_PUBLIC_APP_URL or the app scheme. */
export function currentAppLink(): string {
  const origin = appOrigin();
  if (Platform.OS === 'web' && origin) {
    const base = (Constants.expoConfig?.experiments as { baseUrl?: string } | undefined)?.baseUrl;
    return appLink(origin, base);
  }
  return origin ?? Linking.createURL('/');
}

/**
 * Share sheet for a post (Web Share API / native Share), falling back to copying the link.
 * Call it straight from the press handler with the post text already at hand: Safari only opens the share
 * sheet during the user's tap, so nothing may be awaited before it.
 */
export function useSharePost(): (postText: string) => void {
  const { t } = useSettings();
  return useCallback(
    (postText: string) => {
      const url = currentAppLink();
      void sharePayloadAsync(sharePayload(t('post.shareLead'), shareExcerpt(postText), url)).then((r) => {
        if (r === 'copied') toast(t('post.linkCopied'), 'ok');
        else if (r === 'failed') toast(`${t('post.shareFailed')}: ${url}`, 'error');
      });
    },
    [t],
  );
}
