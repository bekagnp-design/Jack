import { defineConfig } from 'vite';

// GitHub Pages serves the app from /Jack/ by default; override with BASE_PATH=/ for other hosts.
export default defineConfig({
  base: process.env.BASE_PATH || '/Jack/',
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 1200,
  },
  server: { host: true },
});
