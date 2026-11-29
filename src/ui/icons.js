// Procedural SVG art for the UI (all original): item icons, flame logo, parody coin stickers,
// a flat kart card used as the garage preview fallback. Pure string builders (no DOM).

import { coinById } from '../sim/liveries.js';

const svg = (vb, body, cls = '') =>
  `<svg class="${cls}" viewBox="${vb}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;

const INK = '#1b1030';
const O = `stroke="${INK}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"`;
// a light stroke with an ink underlay (reads on any button colour)
const line = (d, w = 5, col = '#fffaf0') =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-width="${w + 5}" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<path d="${d}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

// Pickup items (ROUND3.md 5.2): 64 box, 3 px ink outline, original shapes.
export const ITEM_ICONS = {
  rocket: svg(
    '0 0 64 64',
    `<g transform="rotate(45 32 32)">
      <path d="M26 41h12c0 8-6 18-6 18s-6-10-6-18z" fill="#ffd23f" ${O}/>
      <path d="M29.6 43h4.8c0 4-2.4 8-2.4 8s-2.4-4-2.4-8z" fill="#ff7a1a"/>
      <path d="M22 30L12 45l11-3zM42 30l10 15-11-3z" fill="#ff4d4d" ${O}/>
      <path d="M32 4c9 8 12 21 10 37H22C20 25 23 12 32 4z" fill="#fffaf0" ${O}/>
      <path d="M32 4c5 4.5 8 10 9.3 17H22.700C24 14 27 8.5 32 4z" fill="#ff4d4d" ${O}/>
      <circle cx="32" cy="29" r="4.5" fill="#61f3ff" stroke="${INK}" stroke-width="2.5"/>
    </g>`
  ),
  oil: svg(
    '0 0 64 64',
    `<path d="M8 45c0-6 7-9 13-7 3-6 12-7 17-3 6-3 16 0 16 7 6 2 6 10-1 12-5 5-14 4-19 2-7 4-18 3-22-2-5-1-6-6-4-9z" fill="#2b2540" ${O}/>
     <path d="M17 45c4-4 9-4 13-1" stroke="#b18cff" stroke-width="3" fill="none" stroke-linecap="round"/>
     <path d="M33 50c4-3 9-3 13 0" stroke="#61f3ff" stroke-width="3" fill="none" stroke-linecap="round"/>
     <path d="M32 4c6 9 10 14 10 19a10 10 0 0 1-20 0c0-5 4-10 10-19z" fill="#2b2540" ${O}/>
     <path d="M27.5 20c-1.5 3-1.5 6 .5 8" stroke="#fffaf0" stroke-width="3" fill="none" stroke-linecap="round"/>`
  ),
  turbo: svg(
    '0 0 64 64',
    `<circle cx="43" cy="20" r="15" fill="#ffd23f" ${O}/>
     <circle cx="38" cy="15" r="3" fill="#f2a91e"/><circle cx="49" cy="24" r="4" fill="#f2a91e"/><circle cx="46" cy="11" r="1.8" fill="#f2a91e"/>
     ${line('M5 47l8-8M4 59l9-9M15 60l6-6', 3.5)}
     <g transform="rotate(45 30 36)">
       <path d="M25 44h10c0 6-5 13-5 13s-5-7-5-13z" fill="#ff7a1a" ${O}/>
       <path d="M22 36l-7 11 8-2zM38 36l7 11-8-2z" fill="#ff4d4d" ${O}/>
       <path d="M30 14c7 6 9 16 8 30H22c-1-14 1-24 8-30z" fill="#fffaf0" ${O}/>
       <path d="M30 14c4 3.5 6 8 7 13H23c1-5 3-9.5 7-13z" fill="#ff4d4d" ${O}/>
     </g>`
  ),
  shield: svg(
    '0 0 64 64',
    `<circle cx="32" cy="32" r="26" fill="#61f3ff" ${O}/>
     <circle cx="32" cy="32" r="19.5" fill="#b9fbff"/>
     <path d="M13 26c2-8 8-13 15-14" stroke="#fff" stroke-width="4.5" fill="none" stroke-linecap="round"/>
     <path d="M32.0 19.5 L35.4 28.3 L44.8 28.8 L37.5 34.8 L39.9 43.9 L32.0 38.8 L24.1 43.9 L26.5 34.8 L19.2 28.8 L28.6 28.3Z" fill="#ffd23f" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>`
  ),
  bomb: svg(
    '0 0 64 64',
    `${line('M40 17c3-8 9-10 14-6', 3.5, '#ff9f1c')}
     <path d="M55.0 1.0 L57.1 5.9 L62.0 8.0 L57.1 10.1 L55.0 15.0 L52.9 10.1 L48.0 8.0 L52.9 5.9Z" fill="#ffd23f" stroke="${INK}" stroke-width="2" stroke-linejoin="round"/>
     <rect x="33" y="13" width="12" height="10" rx="2.5" transform="rotate(32 39 18)" fill="#8f86ad" ${O}/>
     <circle cx="28" cy="39" r="21" fill="#4a3478" ${O}/>
     <path d="M12 33c2-7 7-11 13-12" stroke="#b9a6e6" stroke-width="4" fill="none" stroke-linecap="round"/>
     <path d="M14 36l11 5v3.500a5.5 5.5 0 0 1-11-1zM42 36l-11 5v3.500a5.5 5.5 0 0 0 11-1z" fill="#fffaf0" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>
     <circle cx="21.5" cy="43" r="2.4" fill="${INK}"/><circle cx="34.5" cy="43" r="2.4" fill="${INK}"/>
     <path d="M22 53q6-4 12 0" stroke="${INK}" stroke-width="3" fill="none" stroke-linecap="round"/>`
  ),
  ball: svg(
    '0 0 64 64',
    `<path d="M9 40q-3 9 3 17M3 31q-4 14 2 26" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>
     <circle cx="37" cy="31" r="22" fill="#ff8c1a" ${O}/>
     <path d="M17.5 28l6.5 8 6.5-8 6.5 8 6.5-8 6.5 8 6-7.4" fill="none" stroke="${INK}" stroke-width="10" stroke-linejoin="round" stroke-linecap="butt"/>
     <path d="M17 28l7 8 6.5-8 6.5 8 6.5-8 6.5 8 6.6-8" fill="none" stroke="#fff3d6" stroke-width="5" stroke-linejoin="round" stroke-linecap="butt"/>
     <circle cx="37" cy="31" r="22" fill="none" ${O}/>
     <path d="M23 20c3-5 8-8 13-8.5" stroke="#ffd9a8" stroke-width="4" fill="none" stroke-linecap="round"/>`
  ),
};

// Hero skill behaviours (ROUND3.md 4.4): light shapes with ink outlines, drawn to sit on
// the hero's accent colour.
export const SKILL_ICONS = {
  burst: svg(
    '0 0 64 64',
    `${line('M4 22h12M2 34h10M6 46h12', 3.5)}
     <path d="M41 3L18 35h14l-7 26 27-34H37l8-24z" fill="#ffd23f" ${O}/>`
  ),
  smash: svg(
    '0 0 64 64',
    `<path d="M48.8 1.2 L50.6 9.8 L59.1 7.8 L54.3 15.2 L61.8 19.8 L53.2 21.6 L55.2 30.1 L47.8 25.3 L43.2 32.8 L41.4 24.2 L32.9 26.2 L37.7 18.8 L30.2 14.2 L38.8 12.4 L36.8 3.9 L44.2 8.7Z" fill="#ffd23f" ${O}/>
     <g transform="rotate(38 30 36)">
       <rect x="27" y="40" width="7" height="20" rx="3.5" fill="#b9793f" ${O}/>
       <rect x="23" y="6" width="15" height="38" rx="7.5" fill="#ffd9a0" ${O}/>
       <path d="M27 14v20" stroke="#fffaf0" stroke-width="3" stroke-linecap="round"/>
     </g>`
  ),
  pop: svg(
    '0 0 64 64',
    `${line('M32 5a27 27 0 0 1 27 27M32 59A27 27 0 0 1 5 32', 4)}
     ${line('M32 15a17 17 0 1 1-.1 0z', 4.5, '#ffd23f')}
     <circle cx="32" cy="32" r="8" fill="#fffaf0" ${O}/>`
  ),
  grapple: svg(
    '0 0 64 64',
    `${line('M45 13v24a13 13 0 0 1-26 0v-6', 6.5)}
     <path d="M9 34l10-13 10 13z" fill="#ffd23f" ${O}/>
     <circle cx="45" cy="9" r="5.5" fill="none" stroke="${INK}" stroke-width="8"/>
     <circle cx="45" cy="9" r="5.5" fill="none" stroke="#fffaf0" stroke-width="3.5"/>`
  ),
  trap: svg(
    '0 0 64 64',
    `<path d="M5 50c0-5 7-8 14-7 5-4 16-4 21-1 8-2 19 1 19 7 0 6-9 9-19 8-7 3-19 3-24 0-6 0-11-3-11-7z" fill="#61f3ff" ${O}/>
     <path d="M15 51c4-3 9-3 13-1" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/>
     <path d="M32 4l19 33H13z" fill="#ffd23f" ${O}/>
     <path d="M32 15v11" stroke="${INK}" stroke-width="4.5" stroke-linecap="round"/><circle cx="32" cy="32" r="2.6" fill="${INK}"/>`
  ),
  ram: svg(
    '0 0 64 64',
    `<path d="M15 34C4 31 1 19 6 8c3 9 8 14 16 16zM49 34c11-3 14-15 9-26-3 9-8 14-16 16z" fill="#fffaf0" ${O}/>
     <path d="M11 46a21 21 0 0 1 42 0v8H11z" fill="#c9ccdc" ${O}/>
     <path d="M11 46h42v8H11z" fill="#ffd23f" ${O}/>
     <path d="M28 25h8v26l-4 6-4-6z" fill="#ffd23f" ${O}/>
     <circle cx="19" cy="50" r="1.8" fill="${INK}"/><circle cx="45" cy="50" r="1.8" fill="${INK}"/>`
  ),
  bounce: svg(
    '0 0 64 64',
    `${line('M17 59h30L17 50l30-8-30-8 15-5', 4.5)}
     <path d="M32 3l15 17H38v8H26v-8h-9z" fill="#ffd23f" ${O}/>`
  ),
  magnet: svg(
    '0 0 64 64',
    `<g transform="rotate(-24 32 34)">
       <path d="M11 12v22a21 21 0 0 0 42 0V12H38v22a6 6 0 0 1-12 0V12z" fill="#ff4d4d" ${O}/>
       <path d="M11 12h15v11H11zM38 12h15v11H38z" fill="#fffaf0" ${O}/>
     </g>
     ${line('M10 5l2 6M3 13l6 3M52 3l1 6M61 9l-5 3', 3, '#ffd23f')}`
  ),
};

/** RESET button / banner: a kart under a parachute. */
export const RESET_ICON = svg(
  '0 0 64 64',
  `<path d="M7 29l25 21M57 29L32 50M23.5 29L32 50M40.5 29L32 50" stroke="${INK}" stroke-width="2.5" fill="none" stroke-linecap="round"/>
   <path d="M5 30a27 25 0 0 1 54 0q-6.750-6-13.5 0q-6.750-6-13.5 0q-6.750-6-13.5 0q-6.750-6-13.5 0z" fill="#fffaf0" ${O}/>
   <path d="M18.5 30C19 17 24 8 32 5c8 3 13 12 13.5 25q-6.750-6-13.5 0q-6.750-6-13.5 0z" fill="#ff4d4d" ${O}/>
   <path d="M32 5v25" stroke="${INK}" stroke-width="2.5"/>
   <rect x="21" y="47" width="22" height="10" rx="4" fill="#ffd23f" ${O}/>
   <circle cx="24" cy="58" r="3.5" fill="${INK}"/><circle cx="40" cy="58" r="3.5" fill="${INK}"/>`,
  'be-reset-icon'
);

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

/**
 * Camera-view button icons (one per mode, ink outlines): CHASE = a small kart seen from far
 * behind on a road, CLOSE = the same kart big, HELMET = the hero's helmet with a visor.
 */
export const CAMERA_ICONS = {
  chase: svg(
    '0 0 64 64',
    `<path d="M26 8L8 58M38 8L56 58" stroke="${INK}" stroke-width="4.5" stroke-linecap="round" fill="none"/>
   <path d="M32 14v6M32 26v8" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/>
   <rect x="19" y="36" width="26" height="14" rx="5" fill="#ff7a1a" ${O}/>
   <rect x="23" y="29" width="18" height="11" rx="5" fill="#ffd23f" ${O}/>
   <rect x="14" y="44" width="9" height="12" rx="3.5" fill="#2e2640" ${O}/>
   <rect x="41" y="44" width="9" height="12" rx="3.5" fill="#2e2640" ${O}/>`,
    'be-cam-svg'
  ),
  close: svg(
    '0 0 64 64',
    `<rect x="9" y="20" width="46" height="26" rx="9" fill="#ff7a1a" ${O}/>
   <rect x="17" y="8" width="30" height="18" rx="9" fill="#ffd23f" ${O}/>
   <circle cx="32" cy="17" r="4" fill="#fff" ${O}/>
   <rect x="3" y="36" width="15" height="21" rx="6" fill="#2e2640" ${O}/>
   <rect x="46" y="36" width="15" height="21" rx="6" fill="#2e2640" ${O}/>
   <path d="M22 41h20" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>`,
    'be-cam-svg'
  ),
  helmet: svg(
    '0 0 64 64',
    `<path d="M8 38C8 20 18 9 33 9c14 0 23 10 23 24v14a5 5 0 0 1-5 5H15a7 7 0 0 1-7-7z" fill="#ff4d4d" ${O}/>
   <path d="M30 22h27v15H30a8 8 0 0 1-8-8v0a7 7 0 0 1 8-7z" fill="#61d6f5" ${O}/>
   <path d="M34 26c4-2 9-2 13 0" stroke="#fff" stroke-width="3" stroke-linecap="round" fill="none"/>
   <path d="M14 22c3-6 8-9 14-10" stroke="#fff" stroke-width="3.5" stroke-linecap="round" fill="none"/>
   <path d="M8 46h48" stroke="${INK}" stroke-width="3.5" stroke-linecap="round"/>`,
    'be-cam-svg'
  ),
};
