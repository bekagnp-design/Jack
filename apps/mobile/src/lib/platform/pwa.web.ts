// The web export's index.html links its manifest and home-screen icon RELATIVELY (the HTML template cannot know
// the base path). That is right when the app is opened at its root (/Jack/app/), but a page loaded at a nested
// deep link would resolve them one level too deep, so point them at the base path once the app runs.
import Constants from 'expo-constants';
import { appLink, isIosBrowserTab } from '@/lib/share';

export function fixPwaLinks(): void {
  if (typeof document === 'undefined') return;
  const base = appLink('', (Constants.expoConfig?.experiments as { baseUrl?: string } | undefined)?.baseUrl);
  const links: [string, string][] = [
    ['link[rel="manifest"]', 'manifest.webmanifest'],
    ['link[rel="apple-touch-icon"]', 'apple-touch-icon.png'],
  ];
  for (const [sel, file] of links) document.querySelector(sel)?.setAttribute('href', base + file);
}

/** iPhone Safari tab: suggest "Add to Home Screen" (the only way to get rid of Safari's bars). */
export function offerHomeScreenInstall(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
  const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia?.('(display-mode: standalone)').matches === true;
  return isIosBrowserTab(navigator.userAgent, standalone, navigator.maxTouchPoints ?? 0);
}
