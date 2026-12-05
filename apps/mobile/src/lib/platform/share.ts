// Native share: the OS share sheet (React Native Share).
import { Share } from 'react-native';
import { shareMessage, type ShareOutcome, type SharePayload } from '@/lib/share';

export function appOrigin(): string | null {
  return process.env.EXPO_PUBLIC_APP_URL ?? null;
}

export async function sharePayloadAsync(p: SharePayload): Promise<ShareOutcome> {
  try {
    const r = await Share.share({ title: p.title, message: shareMessage(p), url: p.url });
    return r.action === Share.dismissedAction ? 'cancelled' : 'shared';
  } catch {
    return 'failed';
  }
}
