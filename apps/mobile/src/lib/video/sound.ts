// Sound of the playing video. The preference (muted by default) lives in the settings; this module adds what the
// settings cannot: (1) iOS / Safari only lets a video make sound when the unmute happens inside a user gesture, so
// the sound button calls applyMutedNow() synchronously in its press handler (the web player registers itself
// here); (2) when the browser refuses to autoplay with sound, the clip plays muted and `blocked` is set until the
// next tap on the sound button.

type Listener = () => void;

let blocked = false;
const listeners = new Set<Listener>();
let applier: ((muted: boolean) => void) | null = null;

export function isSoundBlocked(): boolean {
  return blocked;
}

export function setSoundBlocked(b: boolean): void {
  if (blocked === b) return;
  blocked = b;
  for (const l of listeners) l();
}

export function subscribeSoundBlocked(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The web player registers how to (un)mute its element right now; native players follow the props. */
export function registerMutedApplier(fn: ((muted: boolean) => void) | null): void {
  applier = fn;
}

/** Call from the press handler itself (same call stack as the user gesture). */
export function applyMutedNow(muted: boolean): void {
  if (!muted) setSoundBlocked(false);
  applier?.(muted);
}

/** what the sound button shows */
export function effectiveMuted(preferenceMuted: boolean, isBlocked: boolean): boolean {
  return preferenceMuted || isBlocked;
}
