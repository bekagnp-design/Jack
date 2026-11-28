// Procedural SVG art for the UI (all original): item icons, flame logo, parody coin stickers,
// a flat kart card used as the garage preview fallback. Pure string builders (no DOM).

import { coinById } from '../sim/liveries.js';

const svg = (vb, body, cls = '') =>
  `<svg class="${cls}" viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

export const ITEM_ICONS = {
  rocket: svg(
    '0 0 64 64',
    `<g transform="rotate(45 32 32)">
      <path d="M32 4c9 8 12 20 10 34H22C20 24 23 12 32 4z" fill="#f0f2f8"/>
      <path d="M32 4c5 4 8 9 9 16H23c1-7 4-12 9-16z" fill="#e8304a"/>
      <circle cx="32" cy="26" r="4.5" fill="#2fb8e0" stroke="#123" stroke-width="2"/>
      <path d="M22 30l-8 12 9-2zM42 30l8 12-9-2z" fill="#e8304a"/>
      <path d="M25 38h14l-3 6h-8z" fill="#555c6e"/>
      <path d="M27 44h10c0 7-5 13-5 13s-5-6-5-13z" fill="#ffd23f"/>
      <path d="M29.5 44h5c0 4-2.5 8-2.5 8s-2.5-4-2.5-8z" fill="#ff7a1a"/>
    </g>`
  ),
  oil: svg(
    '0 0 64 64',
    `<path d="M10 42c0-6 7-8 12-7 2-6 10-8 15-4 5-3 15-1 15 6 5 1 6 9 0 11-4 6-14 5-18 3-6 4-17 3-20-1-5 0-6-6-4-8z" fill="#1a1a22" stroke="#6b6f88" stroke-width="2"/>
     <path d="M20 41c3-3 8-3 11 0" stroke="#8a5cf6" stroke-width="2.5" fill="none" stroke-linecap="round"/>
     <path d="M34 45c3-2 7-2 10 1" stroke="#2fb8e0" stroke-width="2.5" fill="none" stroke-linecap="round"/>
     <path d="M32 6c5 8 8 12 8 17a8 8 0 0 1-16 0c0-5 3-9 8-17z" fill="#22232c" stroke="#6b6f88" stroke-width="2"/>
     <ellipse cx="29" cy="22" rx="2" ry="3.5" fill="#9aa0bb"/>`
  ),
  turbo: svg(
    '0 0 64 64',
    `<circle cx="44" cy="17" r="12" fill="#f5e663"/>
     <circle cx="40" cy="14" r="2.5" fill="#d9c94a"/><circle cx="48" cy="21" r="3" fill="#d9c94a"/>
     <g transform="rotate(45 26 38)">
       <path d="M26 16c6 6 7 14 6 22H20c-1-8 0-16 6-22z" fill="#f0f2f8"/>
       <path d="M26 16c3 3 5 6 5.5 10h-11c.5-4 2.5-7 5.5-10z" fill="#ff5a1f"/>
       <path d="M20 32l-5 8 6-1zM32 32l5 8-6-1z" fill="#ff5a1f"/>
       <path d="M21 39h10c0 6-5 14-5 14s-5-8-5-14z" fill="#ffd23f"/>
     </g>
     <path d="M4 60l10-10M10 62l8-8M2 52l8-8" stroke="#ffd23f" stroke-width="3" stroke-linecap="round"/>`
  ),
  shield: svg(
    '0 0 64 64',
    `<path d="M32 4l22 8v16c0 15-10 26-22 32C20 54 10 43 10 28V12z" fill="#2fb8e0" stroke="#e8fbff" stroke-width="3"/>
     <path d="M32 10l16 6v12c0 11-7 19-16 24z" fill="#1b7fa8"/>
     <path d="M22 31l7 7 13-15" stroke="#fff" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
  ),
  bomb: svg(
    '0 0 64 64',
    `<circle cx="28" cy="38" r="20" fill="#23252f" stroke="#6b6f88" stroke-width="2"/>
     <circle cx="21" cy="31" r="5" fill="#4a4e63"/>
     <rect x="34" y="14" width="10" height="9" rx="2" transform="rotate(35 39 18)" fill="#555c6e"/>
     <path d="M42 14c4-6 9-6 12-3" stroke="#c99a2e" stroke-width="3" fill="none" stroke-linecap="round"/>
     <path d="M56 6l2 4 4 1-4 2-1 4-2-4-4-1 4-2z" fill="#ffd23f"/>
     <text x="28" y="45" font-size="14" font-weight="900" text-anchor="middle" fill="#ff5a1f" font-family="system-ui,sans-serif">$</text>`
  ),
};

/** Look-back button: a cartoon rear-view mirror with an eye in it (ink outlines). */
export const LOOKBACK_ICON = svg(
  '0 0 64 64',
  `<rect x="27" y="44" width="10" height="13" rx="3" fill="#1b1030"/>
   <rect x="5" y="11" width="54" height="35" rx="15" fill="#bfefff" stroke="#1b1030" stroke-width="4.5"/>
   <path d="M11 22c4-5 10-7 16-7" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round"/>
   <path d="M13 29q19-16 38 0q-19 16-38 0z" fill="#fff" stroke="#1b1030" stroke-width="3.5" stroke-linejoin="round"/>
   <circle cx="32" cy="29" r="7" fill="#2fb8e0" stroke="#1b1030" stroke-width="2.5"/>
   <circle cx="32" cy="29" r="3" fill="#1b1030"/>
   <circle cx="34.5" cy="26.5" r="1.6" fill="#fff"/>`,
  'be-lb-icon'
);

export const FLAME_LOGO = svg(
  '0 0 100 120',
  `<defs>
    <linearGradient id="beFlameA" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="#ff2d1f"/><stop offset=".55" stop-color="#ff7a1a"/><stop offset="1" stop-color="#ffd23f"/>
    </linearGradient>
    <linearGradient id="beFlameB" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="#ffd23f"/><stop offset="1" stop-color="#fff6c2"/>
    </linearGradient>
  </defs>
  <path d="M50 4c6 18 26 28 30 52 4 26-12 54-30 60-18-6-34-34-30-60 2-12 8-20 14-26 0 10 4 16 8 18-2-18 2-32 8-44z" fill="url(#beFlameA)"/>
  <path d="M50 46c4 12 16 18 16 34 0 14-8 26-16 30-8-4-16-16-16-30 0-8 4-12 8-16 0 6 2 9 4 10 0-10 1-20 4-28z" fill="url(#beFlameB)"/>
  <circle cx="50" cy="92" r="11" fill="#ffd23f" stroke="#c97a12" stroke-width="3"/>
  <text x="50" y="97" font-size="14" font-weight="900" text-anchor="middle" fill="#9a4b00" font-family="system-ui,sans-serif">B</text>`,
  'be-flame'
);

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

/** Glyph art inside a 100x100 coin, drawn in the accent/ink colours. */
function glyphArt(glyph, ink, light) {
  switch (glyph) {
    case 'frog':
    case 'frog-crown':
      return `${glyph === 'frog-crown' ? `<path d="M30 30l8 10 12-14 12 14 8-10-4 18H34z" fill="${light}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>` : ''}
        <ellipse cx="50" cy="62" rx="26" ry="18" fill="${ink}"/>
        <circle cx="38" cy="46" r="9" fill="${ink}"/><circle cx="62" cy="46" r="9" fill="${ink}"/>
        <circle cx="38" cy="46" r="4" fill="#fff"/><circle cx="62" cy="46" r="4" fill="#fff"/>
        <path d="M36 66q14 9 28 0" stroke="${light}" stroke-width="4" fill="none" stroke-linecap="round"/>`;
    case 'dog':
      return `<path d="M28 30l12 14M72 30L60 44" stroke="${ink}" stroke-width="10" stroke-linecap="round"/>
        <ellipse cx="50" cy="58" rx="22" ry="20" fill="${ink}"/>
        <circle cx="42" cy="54" r="3.5" fill="#fff"/><circle cx="58" cy="54" r="3.5" fill="#fff"/>
        <ellipse cx="50" cy="66" rx="6" ry="4" fill="${light}"/>`;
    case 'cat-moon':
      return `<path d="M62 22a30 30 0 1 0 16 46 24 24 0 1 1-16-46z" fill="${ink}"/>
        <path d="M40 46l4-10 6 8 6-8 4 10" fill="${ink}" stroke="${ink}" stroke-width="2"/>
        <circle cx="45" cy="55" r="3" fill="#fff"/><circle cx="55" cy="55" r="3" fill="#fff"/>`;
    case 'flame':
      return `<path d="M50 18c4 12 18 18 18 36 0 14-8 24-18 26-10-2-18-12-18-26 0-8 4-12 8-16 0 6 2 9 5 10-1-12 1-22 5-30z" fill="${ink}"/>
        <path d="M50 50c3 6 8 10 8 18a8 8 0 0 1-16 0c0-6 5-10 8-18z" fill="${light}"/>`;
    case 'diamond-hands':
      return `<path d="M30 40l10-12h20l10 12-20 32z" fill="${light}" stroke="${ink}" stroke-width="4" stroke-linejoin="round"/>
        <path d="M30 40h40M40 28l10 44 10-44" stroke="${ink}" stroke-width="3" fill="none"/>
        <path d="M24 74q26 10 52 0" stroke="${ink}" stroke-width="6" fill="none" stroke-linecap="round"/>`;
    case 'moon':
      return `<path d="M58 20a32 32 0 1 0 22 42 26 26 0 1 1-22-42z" fill="${ink}"/>
        <text x="58" y="62" font-size="20" font-weight="900" fill="${ink}" font-family="system-ui,sans-serif">gm</text>`;
    case 'rocket':
      return `<g transform="rotate(40 50 50)"><path d="M50 16c10 10 12 26 10 40H40c-2-14 0-30 10-40z" fill="${ink}"/>
        <circle cx="50" cy="38" r="6" fill="${light}"/>
        <path d="M40 48l-10 14 11-3zM60 48l10 14-11-3z" fill="${ink}"/>
        <path d="M43 58h14c0 8-7 16-7 16s-7-8-7-16z" fill="#ffd23f"/></g>`;
    default:
      return `<text x="50" y="62" font-size="34" font-weight="900" text-anchor="middle" fill="${ink}">$</text>`;
  }
}

/** Round sticker for a parody coin id. */
export function coinSticker(coinId, { withTicker = true } = {}) {
  const c = coinById(coinId);
  const ticker = esc(c.ticker);
  return svg(
    '0 0 100 100',
    `<circle cx="50" cy="50" r="47" fill="${c.accent}"/>
     <circle cx="50" cy="50" r="41" fill="${c.color}"/>
     <circle cx="50" cy="50" r="41" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width="2" stroke-dasharray="3 5"/>
     <g transform="${withTicker ? 'translate(10 4) scale(.8)' : ''}">${glyphArt(c.glyph, c.accent, '#fff')}</g>
     ${withTicker ? `<rect x="18" y="72" width="64" height="16" rx="8" fill="${c.accent}"/>
     <text x="50" y="84.5" font-size="11" font-weight="900" text-anchor="middle" fill="#fff" font-family="system-ui,sans-serif">${ticker}</text>` : ''}`,
    'be-coin'
  );
}

/** Flat side-view kart card (garage preview fallback when no 3D preview is wired). */
export function kartCard(livery) {
  const c = coinById(livery.coin);
  const col = /^#[0-9a-f]{6}$/i.test(livery.color) ? livery.color : '#e8304a';
  const num = Math.max(1, Math.min(99, Math.round(livery.number) || 1));
  return svg(
    '0 0 320 160',
    `<defs><linearGradient id="beKartShade" x1="0" y1="0" x2="0" y2="1">
       <stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/>
       <stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient></defs>
     <ellipse cx="160" cy="146" rx="140" ry="9" fill="#000" opacity=".35"/>
     <path d="M30 112h260l-8-14H230l-22-22h-40l-10 18H72l-34 6z" fill="${col}"/>
     <path d="M30 112h260l-8-14H230l-22-22h-40l-10 18H72l-34 6z" fill="url(#beKartShade)"/>
     <rect x="250" y="80" width="40" height="8" rx="3" fill="#222428"/>
     <rect x="262" y="66" width="6" height="16" fill="#222428"/>
     <rect x="30" y="102" width="34" height="10" rx="3" fill="#222428"/>
     <path d="M160 96l6-36q16-10 30 0l4 36z" fill="#2a2d36"/>
     <path d="M168 66l-24 14" stroke="#2a2d36" stroke-width="9" stroke-linecap="round"/>
     <path d="M140 70l6 18" stroke="#111" stroke-width="5" stroke-linecap="round"/>
     <rect x="174" y="52" width="16" height="8" rx="3" fill="#1a1d26"/>
     <circle cx="182" cy="38" r="17" fill="${col}" stroke="#111" stroke-width="3"/>
     <path d="M166 36q16-6 32 0v8q-16-4-32 0z" fill="#1a1d26"/>
     <path d="M170 28q12-10 24 0" stroke="#fff" stroke-opacity=".5" stroke-width="3" fill="none" stroke-linecap="round"/>
     <circle cx="240" cy="118" r="22" fill="#15161b"/><circle cx="240" cy="118" r="9" fill="#9aa0b0"/>
     <circle cx="76" cy="118" r="24" fill="#15161b"/><circle cx="76" cy="118" r="10" fill="#9aa0b0"/>
     <g transform="translate(96 74) scale(.34)">${coinSticker(c.id, { withTicker: false }).replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g>
     <rect x="200" y="88" width="34" height="22" rx="5" fill="#fff"/>
     <text x="217" y="105" font-size="18" font-weight="900" text-anchor="middle" fill="#111" font-family="system-ui,sans-serif">${num}</text>`,
    'be-kartcard'
  );
}
