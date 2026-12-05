import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Use @ste/core from source so the explorer needs no core build step.
export default defineConfig({
  base: './',
  resolve: {
    alias: { '@ste/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)) },
  },
  build: { target: 'es2022' },
});
