// Share a post: what is shared (pure, unit tested). The platform part lives in lib/platform/share(.web).ts.

/** Public link of the web app, e.g. https://example.github.io/Jack/app/ (origin + expo base path). */
export function appLink(origin: string, baseUrl: string | null | undefined): string {
  const o = origin.replace(/\/+$/, '');
  const b = (baseUrl ?? '').trim().replace(/^\/*/, '/').replace(/\/+$/, '');
  return `${o}${b === '/' ? '' : b}/`;
}

/** First line of the post text, shortened for a share sheet ('' when the post has no text). */
export function shareExcerpt(text: string | null | undefined, max = 120): string {
  const line = (text ?? '').split('\n').map((s) => s.trim()).find((s) => s.length > 0) ?? '';
  const chars = [...line];
  return chars.length > max ? chars.slice(0, max - 1).join('').trimEnd() + '…' : line;
}

export interface SharePayload {
  title: string;
  text: string;
  url: string;
}

/** `lead` is the translated "look at this post" sentence. */
export function sharePayload(lead: string, excerpt: string, url: string, title = 'Scroll to Earn'): SharePayload {
  return { title, text: excerpt ? `${lead}: “${excerpt}”` : lead, url };
}

/** One string for targets that take a single message (clipboard, React Native Share on Android). */
export function shareMessage(p: SharePayload): string {
  return `${p.text}\n${p.url}`;
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

/**
 * iPhone / iPad Safari in a normal tab (not the home-screen app): the only place where the "Add to Home Screen"
 * hint makes sense, since a web page cannot hide Safari's bars by itself. iPadOS 13+ reports a Mac user agent,
 * so a touch-capable "Macintosh" counts too.
 */
export function isIosBrowserTab(ua: string, standalone: boolean | undefined, maxTouchPoints = 0): boolean {
  if (standalone) return false;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
  return ios && /AppleWebKit/.test(ua);
}
