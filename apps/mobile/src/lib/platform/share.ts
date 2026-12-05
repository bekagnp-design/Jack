// Native share: the OS share sheet (React Native Share).
import { Platform, Share } from 'react-native';
import { shareMessage, type ShareOutcome, type SharePayload } from '@/lib/share';

export function appOrigin(): string | null {
  return process.env.EXPO_PUBLIC_APP_URL ?? null;
}

export async function sharePayloadAsync(p: SharePayload): Promise<ShareOutcome> {
  try {
    // iOS shares `message` and `url` as two items, so the link goes only in `url` there (it would arrive twice);
    // Android ignores `url`, so the link goes inside the message
    const content = Platform.OS === 'ios' ? { title: p.title, message: p.text, url: p.url } : { title: p.title, message: shareMessage(p) };
    const r = await Share.share(content);
    return r.action === Share.dismissedAction ? 'cancelled' : 'shared';
  } catch {
    return 'failed';
  }
}
