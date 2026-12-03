// Full screen for the race page (browser only). Called from a user gesture (tap):
//   Telegram Mini App: WebApp.requestFullscreen / lockOrientation / disableVerticalSwipes
//   browsers:          element.requestFullscreen (webkit prefix) + screen.orientation.lock('landscape')
//   iPhone Safari:     no Fullscreen API for pages -> a one-time "Add to Home Screen" hint
// Every call is wrapped: an unsupported API is a silent no-op.

import { getTg, lockWhenLandscape } from '../ui/telegram.js';

const K_IOS_HINT = 'kc.iosHint';

const safe = (fn) => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};

export function isIOS() {
  return safe(() => {
    const ua = navigator.userAgent || '';
    return /iP(hone|od|ad)/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  }) || false;
}

/** Started from the home screen (manifest display fullscreen / standalone). */
export function isStandalone() {
  return safe(() => window.matchMedia?.('(display-mode: fullscreen)').matches || window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true) || false;
}

export function isFullscreen() {
  return !!safe(() => document.fullscreenElement || document.webkitFullscreenElement);
}

/** The page can ask the browser for full screen (false on iPhone Safari). */
export function canFullscreen() {
  return !!safe(() => {
    const d = document.documentElement;
    return (document.fullscreenEnabled || document.webkitFullscreenEnabled) && (d.requestFullscreen || d.webkitRequestFullscreen);
  });
}

/** Telegram: full screen + landscape + no swipe-to-close (Bot API 8.0 / 7.7; optional calls). */
function telegramFullscreen(tg) {
  safe(() => tg.expand?.());
  safe(() => (tg.isVersionAtLeast?.('7.7') ?? true) && tg.disableVerticalSwipes?.());
  if (tg.isVersionAtLeast?.('8.0') ?? true) {
    safe(() => !tg.isFullscreen && tg.requestFullscreen?.());
    safe(() => lockWhenLandscape(tg));
  }
}

/**
 * Ask for full screen + landscape. Must run inside a user gesture (pointerup / click).
 * @returns {Promise<boolean>} true when something went full screen (best effort)
 */
export async function goFullscreen(el = document.documentElement) {
  const tg = getTg();
  if (tg) {
    telegramFullscreen(tg);
    return true;
  }
  if (isFullscreen() || isStandalone()) {
    lockLandscape();
    return true;
  }
  if (!canFullscreen()) return false;
  try {
    const req = el.requestFullscreen || el.webkitRequestFullscreen;
    const p = req.call(el, { navigationUI: 'hide' });
    if (p && typeof p.then === 'function') await p;
    lockLandscape();
    return true;
  } catch {
    return false;
  }
}

/** screen.orientation.lock('landscape'): only works in full screen on Android Chrome; rejects elsewhere. */
export function lockLandscape() {
  safe(() => {
    const p = screen.orientation?.lock?.('landscape');
    p?.catch?.(() => {});
  });
}

/** iPhone Safari (no Fullscreen API, not launched from the home screen, hint not dismissed yet). */
export function wantsIosHint() {
  if (getTg() || !isIOS() || isStandalone() || canFullscreen()) return false;
  return !safe(() => localStorage.getItem(K_IOS_HINT));
}

export function dismissIosHint() {
  safe(() => localStorage.setItem(K_IOS_HINT, '1'));
}
