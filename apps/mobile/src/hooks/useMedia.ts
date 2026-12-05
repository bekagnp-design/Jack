import { useEffect, useState } from 'react';
import { loadMedia, type MediaResult } from '@/lib/content/media';
import { useChain } from '@/state/chain';

export function useMedia(contentHash: string, mediaType: string): MediaResult | null {
  const { backend } = useChain();
  const [res, setRes] = useState<MediaResult | null>(null);
  useEffect(() => {
    let alive = true;
    setRes(null);
    loadMedia(backend.server, contentHash, mediaType)
      .then((r) => alive && setRes(r))
      .catch(() => alive && setRes({ kind: 'missing' }));
    return () => {
      alive = false;
    };
  }, [backend, contentHash, mediaType]);
  return res;
}
