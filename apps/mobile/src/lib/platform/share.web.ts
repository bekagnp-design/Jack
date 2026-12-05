// Web share: the Web Share API (iPhone Safari / Android Chrome share sheet), else copy the link to the clipboard.
import * as Clipboard from 'expo-clipboard';
import { shareMessage, type ShareOutcome, type SharePayload } from '@/lib/share';

export function appOrigin(): string | null {
  return typeof window !== 'undefined' && window.location ? window.location.origin : null;
}

export async function sharePayloadAsync(p: SharePayload): Promise<ShareOutcome> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { canShare?: (d: ShareData) => boolean }) : null;
  if (nav && typeof nav.share === 'function') {
    const data: ShareData = { title: p.title, text: p.text, url: p.url };
    if (!nav.canShare || nav.canShare(data)) {
      try {
        await nav.share(data);
        return 'shared';
      } catch (e) {
        // the user closed the sheet: not an error, and do not copy behind their back
        if (e instanceof Error && e.name === 'AbortError') return 'cancelled';
      }
    }
  }
  try {
    if (nav?.clipboard?.writeText) await nav.clipboard.writeText(shareMessage(p));
    else await Clipboard.setStringAsync(shareMessage(p));
    return 'copied';
  } catch {
    return 'failed';
  }
}
