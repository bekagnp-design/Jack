import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';

// Debug/preview pages are published too, so the founder can look at visuals on a phone.
// main = the KartCoin site (index.html), race = the game (race.html, SITE.md "Pages").
const pages = { main: resolve(__dirname, 'index.html'), race: resolve(__dirname, 'race.html') };
for (const p of ['world', 'karts', 'characters', 'ui', 'audio']) { const f = resolve(__dirname, `dev/${p}.html`); if (existsSync(f)) pages[p] = f; }

// GitHub Pages serves the app from /Jack/ by default; override with BASE_PATH=/ for other hosts.
export default defineConfig({
  base: process.env.BASE_PATH || '/Jack/',
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 1200,
    rollupOptions: { input: pages },
  },
  server: { host: true },
});
