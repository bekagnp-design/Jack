// WEB ONLY (imported by *.web.tsx): ONE shared <video> element for the whole app.
//
// Why one element: iOS Safari limits how many media elements may hold decoders, and it only lets an element play
// with sound after a user gesture unlocked THAT element. A single element that moves between cards (re-parented
// into the host <div> of whichever surface owns it) stays unlocked once the user turned sound on, never leaves a
// second video playing, and releases the previous clip's decoder when the source changes.
//
// The element is always muted + playsinline (attributes AND properties: iOS reads the attributes for autoplay), loops,
// has no controls and ignores pointer events (the card's gestures handle taps and swipes).
import { noteBlockedResume } from './gesture';
import { registerMutedApplier, setSoundBlocked } from './sound';

/** blocked: the browser refused to start the clip even muted (iPhone Low Power Mode): a tap starts it */
export type VideoState = 'loading' | 'ready' | 'playing' | 'paused' | 'blocked' | 'error';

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
/** the owner wants to play but play() was refused even muted: the next user gesture starts it */
let blocked = false;

/**
 * A real DOM gesture (capture phase, before any React / gesture-handler code): iOS only lets play() start a clip the
 * browser refused inside the handler of the user's tap itself, not from a timer, a promise or a React effect.
 */
function onUserGesture(): void {
  const v = el;
  if (!blocked || !v || !owner?.opts.playing || !v.paused) return;
  blocked = false;
  noteBlockedResume();
  v.play().catch((e: unknown) => {
    if ((e as { name?: string } | null)?.name === 'NotAllowedError') setBlocked(true);
  });
}

function setBlocked(b: boolean): void {
  blocked = b;
  if (b) owner?.client.onState('blocked');
}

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
    opacity: '0',
  } satisfies Partial<CSSStyleDeclaration>);
  // while blocked, "loaded" / "loading" do not hide the play icon: only playing does
  const emit = (s: VideoState) => owner?.client.onState(blocked && (s === 'ready' || s === 'loading') ? 'blocked' : s);
  // the element stays invisible from a source change until it has a frame to show: Safari may paint an empty
  // <video> black while it loads, and the card's poster underneath must show instead
  const reveal = () => {
    v.style.opacity = '1';
  };
  v.addEventListener('loadstart', () => emit('loading'));
  v.addEventListener('waiting', () => emit('loading'));
  v.addEventListener('loadeddata', () => {
    reveal();
    emit('ready');
  });
  v.addEventListener('playing', () => {
    blocked = false;
    reveal();
    emit('playing');
  });
  v.addEventListener('pause', () => emit('paused'));
  v.addEventListener('error', () => {
    if (v.getAttribute('src')) emit('error');
  });
  v.addEventListener('timeupdate', () => owner?.client.onTime(v.currentTime, v.duration));
  document.addEventListener('pointerup', onUserGesture, true);
  document.addEventListener('touchend', onUserGesture, true);
  document.addEventListener('click', onUserGesture, true);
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
      } catch (e2) {
        if ((e2 as { name?: string } | null)?.name === 'NotAllowedError' && el === v && owner) setBlocked(true);
      }
    } else if (name === 'NotAllowedError' && owner) {
      // even muted autoplay refused (iPhone Low Power Mode): the card shows a play icon, the next tap starts it
      setBlocked(true);
    }
    // AbortError: a newer load() or pause() interrupted this play(): nothing to do
  }
}

function apply(o: Owner): void {
  const v = element();
  v.muted = o.opts.muted;
  if (o.opts.playing) void tryPlay();
  else {
    blocked = false;
    if (!v.paused) v.pause();
  }
}

export function attachWebVideo(host: HTMLElement, client: WebVideoClient, opts: WebVideoOptions): WebVideoHandle {
  const v = element();
  const prev = owner;
  const me: Owner = { client, opts: { ...opts } };
  owner = me;
  blocked = false;
  if (prev && prev.client !== client) prev.client.onLost();
  if (v.parentElement !== host) host.appendChild(v);
  if (loadedSrc !== opts.src) {
    loadedSrc = opts.src;
    v.style.opacity = '0';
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
      v.style.opacity = '0';
      v.src = me.opts.src;
      loadedSrc = me.opts.src;
      v.load();
      apply(me);
    },
    release() {
      if (owner !== me) return;
      owner = null;
      blocked = false;
      v.pause();
      v.removeAttribute('src');
      v.style.opacity = '0';
      loadedSrc = null;
      v.load();
      v.remove();
    },
  };
}

/** how much of the next clip is fetched ahead: its first seconds, enough for an instant start */
export const PRELOAD_BYTES = 384 * 1024;

/**
 * WEB: warm the HTTP cache with the START of the next clip (same-origin http(s) only; blob:/data: are already in
 * memory). A byte range, read and dropped: never a whole file held as a Blob (the media element makes its own range
 * requests anyway).
 */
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
  fetch(url.href, { priority: 'low', headers: { range: `bytes=0-${PRELOAD_BYTES - 1}` } } as RequestInit)
    .then((r) => r.arrayBuffer())
    .then(
      () => undefined,
      () => warmed.delete(src),
    );
}
