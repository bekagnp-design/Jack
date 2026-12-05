import type { VideoSource } from '@/lib/content/media';
import type { VideoState } from '@/lib/video/webPlayer';

export type { VideoSource, VideoState };

export interface VideoSurfaceProps {
  source: VideoSource;
  playing: boolean;
  muted: boolean;
  /** bump to reload after an error */
  retryKey: number;
  onState?: (s: VideoState | 'idle') => void;
  onTime?: (currentSec: number, durationSec: number) => void;
}
