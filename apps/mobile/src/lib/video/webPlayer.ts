// WEB ONLY (imported by *.web.tsx): ONE shared <video> element for the whole app.
//
// Why one element: iOS Safari limits how many media elements may hold decoders, and it only lets an element play
// with sound after a user gesture unlocked THAT element. A single element that moves between cards (re-parented
// into the host <div> of whichever surface owns it) stays unlocked once the user turned sound on, never leaves a
// second video playing, and releases the previous clip's decoder when the source changes.
//
// The element is always muted + playsinline (attributes AND properties: iOS reads the attributes for autoplay), loops,
// has no controls and ignores pointer events (the card's gestures handle taps and swipes).
import { registerMutedApplier, setSoundBlocked } from './sound';

export type VideoState = 'loading' | 'ready' | 'playing' | 'paused' | 'error';

export interface WebVideoClient {
  onState(s: VideoState): void;
  onTime(currentSec: number, durationSec: number): void;
  /** another surface took the element (this one shows its poster now) */
  onLost(): void;
}

export interface WebVideoOptions {
  src: string;
  muted: boolean;
  playing: boolean;
}

export interface WebVideoHandle {
  update(o: Pick<WebVideoOptions, 'muted' | 'playing'>): void;
  /** reload the source after an error */
  retry(): void;
  /** pause, drop the source (frees the decoder) and detach; no-op if another surface owns the element now */
  release(): void;
}

interface Owner {
  client: WebVideoClient;
  opts: WebVideoOptions;
}

let el: HTMLVideoElement | null = null;
let owner: Owner | null = null;
let loadedSrc: string | null = null;

function element(): HTMLVideoElement {
  if (el) return el;
  const v = document.createElement('video');
  v.muted = true;
  v.defaultMuted = true;
  v.setAttribute('muted', '');
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.setAttribute('webkit-playsinline', '');
  v.loop = true;
  v.preload = 'auto';
  v.controls = false;
  v.setAttribute('disablepictureinpicture', '');
  v.setAttribute('disableremoteplayback', '');
  v.setAttribute('x-webkit-airplay', 'deny');
  v.setAttribute('aria-hidden', 'true');
  v.tabIndex = -1;
  v.dataset.testid = 'post-video';
  Object.assign(v.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '100%',
    height: '100%',
    objectFit: 'cover',
    background: 'transparent',
    pointerEvents: 'none',
    display: 'block',
  } satisfies Partial<CSSStyleDeclaration>);
  const emit = (s: VideoState) => owner?.client.onState(s);
  v.addEventListener('loadstart', () => emit('loading'));
  v.addEventListener('waiting', () => emit('loading'));
  v.addEventListener('loadeddata', () => emit('ready'));
  v.addEventListener('playing', () => emit('playing'));
  v.addEventListener('pause', () => emit('paused'));
  v.addEventListener('error', () => {
    if (v.getAttribute('src')) emit('error');
  });
  v.addEventListener('timeupdate', () => owner?.client.onTime(v.currentTime, v.duration));
  registerMutedApplier((muted) => {
    v.muted = muted;
    // unmuting inside the gesture also (re)starts a clip the browser had paused for having sound
    if (!muted && owner?.opts.playing && v.paused) void tryPlay();
  });
  el = v;
  return v;
}

async function tryPlay(): Promise<void> {
  const v = el;
  if (!v || !owner) return;
  try {
    await v.play();
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    if (name === 'NotAllowedError' && !v.muted) {
      // autoplay with sound refused (no gesture yet): play muted and let the sound button show it
      v.muted = true;
      setSoundBlocked(true);
      try {
        await v.play();
      } catch {
        // still refused (low-power mode, ...): stays paused, the play icon shows
      }
    }
    // AbortError: a newer load() or pause() interrupted this play(): nothing to do
  }
}

function apply(o: Owner): void {
  const v = element();
  v.muted = o.opts.muted;
  if (o.opts.playing) void tryPlay();
  else if (!v.paused) v.pause();
}

export function attachWebVideo(host: HTMLElement, client: WebVideoClient, opts: WebVideoOptions): WebVideoHandle {
  const v = element();
  const prev = owner;
  const me: Owner = { client, opts: { ...opts } };
  owner = me;
  if (prev && prev.client !== client) prev.client.onLost();
  if (v.parentElement !== host) host.appendChild(v);
  if (loadedSrc !== opts.src) {
    loadedSrc = opts.src;
    v.src = opts.src;
    v.load();
  }
  apply(me);
  return {
    update(o) {
      if (owner !== me) return;
      me.opts = { ...me.opts, ...o };
      apply(me);
    },
    retry() {
      if (owner !== me) return;
      v.src = me.opts.src;
      loadedSrc = me.opts.src;
      v.load();
      apply(me);
    },
    release() {
      if (owner !== me) return;
      owner = null;
      v.pause();
      v.removeAttribute('src');
      loadedSrc = null;
      v.load();
      v.remove();
    },
  };
}

/** WEB: warm the HTTP cache for the next clip (same-origin http(s) only; blob:/data: are already in memory). */
const warmed = new Set<string>();
export function preloadWebVideo(src: string): void {
  if (warmed.has(src) || typeof window === 'undefined') return;
  let url: URL;
  try {
    url = new URL(src, window.location.href);
  } catch {
    return;
  }
  if (url.origin !== window.location.origin || !/^https?:$/.test(url.protocol)) return;
  warmed.add(src);
  if (warmed.size > 64) warmed.delete(warmed.values().next().value as string);
  fetch(url.href, { priority: 'low' } as RequestInit).then((r) => r.blob()).catch(() => warmed.delete(src));
}
