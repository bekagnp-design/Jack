import type { VideoSource } from './types';

/**
 * NATIVE: nothing to do. Bundled DEMO clips are local files, and server videos are downloaded and hash-checked by
 * useMedia() for the card behind the top one already (that download is the preload).
 */
export function preloadVideo(_source: VideoSource): void {}
