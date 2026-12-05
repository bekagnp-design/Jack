import { preloadWebVideo } from '@/lib/video/webPlayer';
import type { VideoSource } from './types';
import { webVideoUri } from './VideoSurface.web';

/** WEB: warm the HTTP cache with the next bundled clip (blob:/data: sources are in memory already). */
export function preloadVideo(source: VideoSource): void {
  const uri = webVideoUri(source);
  if (uri) preloadWebVideo(uri);
}
