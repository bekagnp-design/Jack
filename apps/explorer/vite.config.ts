import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Use @ste/core from source so the explorer needs no core build step.
// EXPLORER_BASE sets the public path (GitHub Pages: /Jack/explorer/); default './' works anywhere.
const base = process.env.EXPLORER_BASE ?? './';
if (!/^(\.\/|\/([A-Za-z0-9._-]+\/)*)$/.test(base)) throw new Error(`EXPLORER_BASE must look like ./ or /path/ (got ${base})`);

export default defineConfig({
  base,
  resolve: {
    alias: { '@ste/core': fileURLToPath(new URL('../../packages/core/src/index.ts', import.meta.url)) },
  },
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 900 },
});
