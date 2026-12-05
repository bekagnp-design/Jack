// Which card plays (pure). The deck shows two cards: the top one may play its video, the one behind shows only its
// poster (a second media element would cost memory and, on iOS, one of the few media slots) and its clip is
// preloaded. Nothing plays while the screen is not focused, the page / app is hidden, the user paused, or the
// video failed (then the poster and a retry button show).

export type CardPlayback =
  /** video element mounted and playing (muted unless sound is on) */
  | 'play'
  /** video element mounted, paused (tap to play; or the screen is in the background) */
  | 'paused'
  /** no video element: the poster image only */
  | 'poster';

export interface CardPlaybackInput {
  /** the card is the top (interactive) card of the deck, or the only post of the viewer */
  isTop: boolean;
  /** the screen (feed tab / viewer route) is the focused one */
  screenFocused: boolean;
  /** the page (web) / app (native) is visible */
  pageVisible: boolean;
  /** the user tapped to pause */
  userPaused: boolean;
  /** the video failed to load or decode */
  failed: boolean;
}

export function cardPlayback(i: CardPlaybackInput): CardPlayback {
  if (!i.isTop || i.failed) return 'poster';
  // an unfocused screen keeps nothing playing; its element is released when another screen takes the player
  if (!i.screenFocused || !i.pageVisible) return 'paused';
  return i.userPaused ? 'paused' : 'play';
}

export interface DeckPlan {
  /** id of the post whose video may play (the top card) */
  play: string | null;
  /** id of the card behind: poster only */
  poster: string | null;
  /** clip to warm up so the next swipe starts at once (the card behind) */
  preload: string | null;
}

/** Deck order is the feed queue: [top, behind, ...rest]. Only the first two are rendered. */
export function deckPlan(queue: readonly { id: string }[]): DeckPlan {
  const top = queue[0]?.id ?? null;
  const next = queue[1]?.id ?? null;
  return { play: top, poster: next, preload: next };
}

/** 0..1 progress of a looping clip; NaN / unknown duration = 0 */
export function progressFraction(currentSec: number, durationSec: number): number {
  if (!Number.isFinite(currentSec) || !Number.isFinite(durationSec) || durationSec <= 0) return 0;
  return Math.min(1, Math.max(0, currentSec / durationSec));
}

/** the clip looped (or was seeked back): the bar must jump, not animate backwards */
export function jumpedBack(prev: number, next: number): boolean {
  return next + 0.02 < prev;
}
