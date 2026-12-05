import { useEffect, useState } from 'react';
import {
  clipHint,
  demoClip,
  hintedInfo,
  infoForAuthor,
  loadMedia,
  loadMediaInfo,
  NO_INFO,
  releaseMedia,
  retainMedia,
  type MediaInfo,
  type MediaResult,
} from '@/lib/content/media';
import { useChain } from '@/state/chain';

/** The verified media of a post (for a video: its playable source). */
export function useMedia(contentHash: string, mediaType: string): MediaResult | null {
  const { backend } = useChain();
  const [res, setRes] = useState<MediaResult | null>(null);
  useEffect(() => {
    let alive = true;
    setRes(null);
    // a video's blob stays alive while this card shows it
    retainMedia(contentHash);
    loadMedia(backend.server, contentHash, mediaType)
      .then((r) => {
        if (!alive) return;
        // a saved DEMO clip whose descriptor the restarted demo server no longer has
        const hinted = r.kind === 'missing' && backend.server.kind === 'mock' ? demoClip(clipHint(contentHash)) : undefined;
        setRes(hinted ? { kind: 'video', source: hinted.video, verified: false, clip: hinted.id } : r);
      })
      .catch(() => alive && setRes({ kind: 'missing' }));
    return () => {
      alive = false;
      releaseMedia(contentHash);
    };
  }, [backend, contentHash, mediaType]);
  return res;
}

/**
 * Caption / poster / duration of a video post without loading the video (thumbnails, author block). Only a caption
 * and poster signed by the post's `author` (or shipped with a DEMO clip) are returned.
 */
export function useMediaInfo(contentHash: string, mediaType: string, author: string): MediaInfo | null {
  const info = useRawMediaInfo(contentHash, mediaType);
  return info === null ? null : infoForAuthor(info, author);
}

function useRawMediaInfo(contentHash: string, mediaType: string): MediaInfo | null {
  const { backend } = useChain();
  const [info, setInfo] = useState<MediaInfo | null>(() => (mediaType === 'video' ? hintedInfo(contentHash) : NO_INFO));
  useEffect(() => {
    if (mediaType !== 'video') {
      setInfo(NO_INFO);
      return;
    }
    let alive = true;
    loadMediaInfo(backend.server, contentHash)
      .then((i) => alive && setInfo(i))
      .catch(() => alive && setInfo(hintedInfo(contentHash) ?? NO_INFO));
    return () => {
      alive = false;
    };
  }, [backend, contentHash, mediaType]);
  return info;
}
