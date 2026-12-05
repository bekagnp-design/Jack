import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// Logic tests only (src/lib/**): pure TypeScript, no React Native runtime needed. The DEMO clip manifest
// require()s bundled .mp4/.jpg assets (a Metro feature), so tests get a fixture with the same shape instead.
export default mergeConfig(
  shared,
  defineConfig({
    resolve: {
      alias: [
        { find: /^@\/lib\/demo\/videoClips$/, replacement: fileURLToPath(new URL('./test/fixtures/videoClips.ts', import.meta.url)) },
        { find: '@/', replacement: fileURLToPath(new URL('./src/', import.meta.url)) },
      ],
    },
    test: { environment: 'node', include: ['test/**/*.test.ts'] },
  }),
);
