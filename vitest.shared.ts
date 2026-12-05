// Shared vitest settings for every workspace. Each workspace has its own
// vitest.config.ts that merges this one: `mergeConfig(shared, defineConfig({...}))`.
// The alias makes tests run against @ste/core SOURCE (no build step needed).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export const coreSrc = fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url));

export default defineConfig({
  resolve: {
    alias: { '@ste/core': coreSrc },
  },
  test: {
    passWithNoTests: true,
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    testTimeout: 20_000,
  },
});
