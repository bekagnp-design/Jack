// TEMPORARY STUB of the DEMO clip manifest (two ffmpeg testsrc clips) so the video-first app can be developed.
// The clip builder's real manifest (16 generated clips, scripts/demo-videos/build.cjs) replaces this file at the
// merge, and assets/demo-videos/stub-* are deleted then. Shape = the contract both builders follow.
import type { PostCategory } from '@ste/core';

export interface DemoClip {
  id: string;
  /** require('../../../assets/demo-videos/<id>.mp4') */
  video: number;
  /** require('../../../assets/demo-videos/<id>.jpg') (first frame) */
  poster: number;
  durationMs: number;
  width: 720;
  height: 1280;
  /** caption, Georgian */
  ka: string;
  /** caption, English */
  en: string;
  category: PostCategory;
  /** 0..1 hidden quality used by demo bots when they vote */
  q: number;
  /** index into DEMO_PEOPLE: the demo author of this clip */
  person: number;
}

export const DEMO_CLIPS: DemoClip[] = [
  {
    id: 'stub-a',
    video: require('../../../assets/demo-videos/stub-a.mp4'),
    poster: require('../../../assets/demo-videos/stub-a.jpg'),
    durationMs: 6000,
    width: 720,
    height: 1280,
    ka: 'სატესტო კლიპი: ფერადი ზოლები',
    en: 'Test clip: colour bars',
    category: 'art',
    q: 0.85,
    person: 0,
  },
  {
    id: 'stub-b',
    video: require('../../../assets/demo-videos/stub-b.mp4'),
    poster: require('../../../assets/demo-videos/stub-b.jpg'),
    durationMs: 6000,
    width: 720,
    height: 1280,
    ka: 'სატესტო კლიპი: მანდელბროტი',
    en: 'Test clip: Mandelbrot zoom',
    category: 'nature',
    q: 0.7,
    person: 1,
  },
];
