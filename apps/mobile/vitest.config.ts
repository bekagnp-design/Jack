import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig } from 'vitest/config';
import shared from '../../vitest.shared.ts';

// Logic tests only (src/lib/**): pure TypeScript, no React Native runtime needed.
export default mergeConfig(
  shared,
  defineConfig({
    resolve: {
      alias: { '@/': fileURLToPath(new URL('./src/', import.meta.url)) },
    },
    test: { environment: 'node', include: ['test/**/*.test.ts'] },
  }),
);
