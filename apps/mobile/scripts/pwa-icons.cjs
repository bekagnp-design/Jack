#!/usr/bin/env node
// Renders the home-screen icons of the web app (public/*.png) from the app mark (components/Brand.tsx Logo).
//   node scripts/pwa-icons.cjs        (uses sharp from packages/server; run once, the PNGs are committed)
const path = require('node:path');
const sharp = require(require.resolve('sharp', { paths: [path.join(__dirname, '../../../packages/server')] }));

const mark = (pad) => {
  // the 64x64 mark scaled into a (64 + 2*pad) square on a full-bleed background (iOS / Android round it)
  const s = 64 + pad * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${s} ${s}">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#FFE08A"/><stop offset="0.55" stop-color="#FFC83D"/><stop offset="1" stop-color="#E0A512"/>
  </linearGradient></defs>
  <rect width="${s}" height="${s}" fill="#17181E"/>
  <g transform="translate(${pad} ${pad})">
    <rect x="14" y="13" width="26" height="36" rx="6" fill="#2A2D36" transform="rotate(-10 27 31)"/>
    <rect x="22" y="14" width="26" height="36" rx="6" fill="url(#g)" transform="rotate(10 35 32)"/>
    <path d="M30 34l5 5 9-11" stroke="#16130A" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" fill="none" transform="rotate(10 35 32)"/>
  </g></svg>`;
};

const out = path.join(__dirname, '..', 'public');
const jobs = [
  ['apple-touch-icon.png', 180, 2],
  ['icon-192.png', 192, 2],
  ['icon-512.png', 512, 2],
  // maskable: the mark inside the 80% safe zone
  ['icon-maskable-512.png', 512, 10],
];
(async () => {
  for (const [name, size, pad] of jobs) {
    await sharp(Buffer.from(mark(pad)), { density: 600 }).resize(size, size).png({ compressionLevel: 9 }).toFile(path.join(out, name));
    console.log('wrote', name);
  }
})();
