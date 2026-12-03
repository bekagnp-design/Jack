// Telegram WebApp integration (safe no-ops outside Telegram) + browser fallbacks:
// ready/expand, fullscreen, vertical swipes off, orientation lock, header colours,
// BackButton, safe-area insets -> CSS variables, haptics.

export function getTg() {
  try {
    const tg = typeof window !== 'undefined' ? window.Telegram?.WebApp : null;
    // telegram-web-app.js defines WebApp even in a normal browser; initData is empty there.
    return tg && (tg.initData || tg.platform !== 'unknown') ? tg : null;
  } catch {
    return null;
  }
}

const call = (fn) => {
  try {
    fn();
  } catch {}
};

export function tgLanguageCode() {
  try {
    return window.Telegram?.WebApp?.initDataUnsafe?.user?.language_code || null;
  } catch {
    return null;
  }
}

export function tgUserName() {
  try {
    const u = window.Telegram?.WebApp?.initDataUnsafe?.user;
    return u ? u.first_name || u.username || null : null;
  } catch {
    return null;
  }
}

const isLandscape = () => {
  try {
    return window.innerWidth > window.innerHeight;
  } catch {
    return false;
  }
};

/**
 * Telegram's lockOrientation() locks the orientation the app is in RIGHT NOW. The race page is
 * opened from the portrait site, so locking at boot would freeze it in portrait behind the
 * "rotate your phone" screen. Lock only once the phone is actually landscape.
 */
export function lockWhenLandscape(tg) {
  if (!tg?.lockOrientation) return;
  if (isLandscape()) {
    call(() => tg.lockOrientation());
    return;
  }
  call(() => tg.unlockOrientation?.());
  let done = false;
  const check = () => {
    if (done || !isLandscape()) return;
    done = true;
    call(() => window.removeEventListener('resize', check));
    call(() => tg.offEvent?.('viewportChanged', check));
    call(() => tg.lockOrientation());
  };
  call(() => window.addEventListener('resize', check));
  call(() => tg.onEvent?.('viewportChanged', check));
}

/**
 * Set up the WebApp and keep `--sa-top/right/bottom/left` CSS variables on `root` equal to
 * max(device safe area, Telegram safe area + content safe area).
 */
export function initTelegram(root) {
  const tg = getTg();
  const isMobileTg = tg && ['android', 'ios', 'android_x'].includes(tg.platform);
  if (tg) {
    call(() => tg.ready());
    call(() => tg.expand());
    call(() => tg.isVersionAtLeast?.('7.7') && tg.disableVerticalSwipes?.());
    call(() => tg.isVersionAtLeast?.('6.1') && tg.setHeaderColor?.('#0b0f1a'));
    call(() => tg.isVersionAtLeast?.('6.1') && tg.setBackgroundColor?.('#0b0f1a'));
    if (isMobileTg && tg.isVersionAtLeast?.('8.0')) {
      call(() => tg.requestFullscreen?.());
      lockWhenLandscape(tg);
    }
  }

  const applyInsets = () => {
    const sa = (tg && tg.safeAreaInset) || {};
    const csa = (tg && tg.contentSafeAreaInset) || {};
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const px = (sa[side] || 0) + (csa[side] || 0);
      root.style.setProperty(`--tg-${side}`, px + 'px');
    }
  };
  applyInsets();
  if (tg?.onEvent) {
    for (const ev of ['safeAreaChanged', 'contentSafeAreaChanged', 'fullscreenChanged', 'viewportChanged']) {
      call(() => tg.onEvent(ev, applyInsets));
    }
  }

  let backHandler = null;
  const onBack = () => backHandler && backHandler();
  if (tg?.BackButton) call(() => tg.BackButton.onClick(onBack));

  return {
    tg,
    /** Show Telegram's back button with `fn`, or hide it with null. */
    setBack(fn) {
      backHandler = fn;
      if (!tg?.BackButton || !tg.isVersionAtLeast?.('6.1')) return;
      call(() => (fn ? tg.BackButton.show() : tg.BackButton.hide()));
    },
    /** Browser fallback: fullscreen + landscape lock from a user gesture (mobile web only). */
    requestBrowserFullscreen() {
      if (tg) return;
      try {
        const coarse = window.matchMedia?.('(pointer: coarse)').matches;
        const d = document.documentElement;
        if (!coarse || document.fullscreenElement || !d.requestFullscreen) return;
        const p = d.requestFullscreen({ navigationUI: 'hide' });
        p?.then?.(() => screen.orientation?.lock?.('landscape').catch(() => {})).catch(() => {});
      } catch {}
    },
  };
}

/**
 * Haptic feedback. kind: 'light'|'medium'|'heavy'|'rigid'|'soft' (impact),
 * 'success'|'warning'|'error' (notification), 'select'.
 */
export function haptic(kind) {
  const tg = getTg();
  const hf = tg?.HapticFeedback;
  try {
    if (hf && tg.isVersionAtLeast?.('6.1')) {
      if (kind === 'select') hf.selectionChanged();
      else if (kind === 'success' || kind === 'warning' || kind === 'error') hf.notificationOccurred(kind);
      else hf.impactOccurred(kind || 'light');
      return;
    }
    if (navigator.vibrate) {
      const ms = { light: 8, soft: 8, select: 5, medium: 16, rigid: 16, heavy: 30, success: [12, 40, 12], warning: [20, 30, 20], error: [30, 40, 30] }[kind] ?? 10;
      navigator.vibrate(ms);
    }
  } catch {}
}
