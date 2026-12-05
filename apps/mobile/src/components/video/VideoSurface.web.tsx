// WEB video surface: a host <div> that borrows the app's ONE shared <video> element (lib/video/webPlayer.ts) while
// this card may play. Plain <video> rather than the expo-video web player: the attributes iOS Safari needs for
// muted inline autoplay (muted, playsinline) are set on the element itself, and only one element ever exists.
import * as RN from 'react-native';
import { useEffect, useRef, useState } from 'react';
import { attachWebVideo, type WebVideoHandle } from '@/lib/video/webPlayer';
import type { VideoSource, VideoSurfaceProps } from './types';

export const TIME_UPDATE_S = 0.25;

type Registry = { getAssetByID(id: number): { httpServerLocation: string; name: string; type?: string } | undefined };

/**
 * URL of a video source on web. A bundled asset (require(...)) is already its URL string in a web export (base
 * path included); in the dev server it may be an asset id of the registry.
 */
export function webVideoUri(source: VideoSource): string | null {
  if (typeof source === 'string') return source;
  if (typeof source !== 'number') return source.uri;
  const reg = (RN as unknown as { AssetRegistry?: Registry }).AssetRegistry;
  const a = reg?.getAssetByID(source);
  if (!a) return null;
  const type = a.type ? '.' + a.type : '';
  const path = (__DEV__ ? a.httpServerLocation : a.httpServerLocation.replace(/\.\.\//g, '_')) + '/' + a.name + type;
  const u = new URL(path, 'https://x.invalid');
  return u.pathname + u.search;
}

export function VideoSurface({ source, playing, muted, retryKey, onState, onTime }: VideoSurfaceProps) {
  const host = useRef<HTMLDivElement | null>(null);
  const handle = useRef<WebVideoHandle | null>(null);
  const lost = useRef(false);
  const [gen, setGen] = useState(0);
  const latest = useRef({ playing, muted, onState, onTime });
  latest.current = { playing, muted, onState, onTime };
  const src = webVideoUri(source);

  // attach (or re-attach after another surface borrowed the element) — not on every render or prop change
  useEffect(() => {
    if (!host.current || !src) {
      if (!src) latest.current.onState?.('error');
      return;
    }
    lost.current = false;
    const h = attachWebVideo(
      host.current,
      {
        onState: (s) => latest.current.onState?.(s),
        onTime: (c, d) => latest.current.onTime?.(c, d),
        onLost: () => {
          lost.current = true;
          handle.current = null;
          latest.current.onState?.('idle');
        },
      },
      { src, muted: latest.current.muted, playing: latest.current.playing },
    );
    handle.current = h;
    return () => {
      h.release();
      if (handle.current === h) handle.current = null;
    };
  }, [src, gen]);

  useEffect(() => {
    if (handle.current) handle.current.update({ playing, muted });
    // this surface wants to play again after another one (the viewer, the create preview) took the element
    else if (playing && lost.current) setGen((g) => g + 1);
  }, [playing, muted]);

  useEffect(() => {
    if (retryKey > 0) handle.current?.retry();
  }, [retryKey]);

  return <div ref={host} style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0, overflow: 'hidden', pointerEvents: 'none' }} />;
}
