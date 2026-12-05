// Test stand-in for src/lib/demo/videoClips.ts (same shape; the asset fields are fake Metro asset ids, since
// vitest cannot require() .mp4 / .jpg files).
import type { DemoClip } from '../../src/lib/demo/videoClips';

export type { DemoClip };

const cats = ['nature', 'food', 'travel', 'humor', 'art', 'music', 'sports', 'tech'] as const;

export const DEMO_CLIPS: DemoClip[] = Array.from({ length: 16 }, (_, i) => ({
  id: `clip-${String(i + 1).padStart(2, '0')}`,
  video: 1000 + i,
  poster: 2000 + i,
  durationMs: 6000 + (i % 5) * 1000,
  width: 720 as const,
  height: 1280 as const,
  ka: `კლიპი ${i + 1}`,
  en: `Clip ${i + 1}`,
  category: cats[i % cats.length]!,
  q: 0.4 + (i % 6) * 0.1,
  person: i % 8,
}));
