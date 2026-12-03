// KartCoin site: small HTML-string building blocks shared by the screens.
import { emblemSvg } from '../emblems.js';
import { coinById } from '../sim/liveries.js';
import { escapeHtml, sparkPoints, pctLabel, trend } from './logic.js';
import { formatPrice } from '../kc/market.js';

const svg = (body, cls = 'ic', vb = '0 0 24 24') =>
  `<svg class="${cls}" viewBox="${vb}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

/** Line icons (24px grid, currentColor). */
export const ICONS = {
  home: svg('<path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v11h13V9"/><path d="M10 20v-5.5h4V20"/>'),
  markets: svg('<path d="M4 20V10"/><path d="M10 20V4"/><path d="M16 20v-7"/><path d="M22 20H2"/>'),
  league: svg('<path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M7 6H4v1.5A3.5 3.5 0 0 0 7.5 11"/><path d="M17 6h3v1.5a3.5 3.5 0 0 1-3.5 3.5"/><path d="M12 14v3.5"/><path d="M8 20.5h8l-1-3H9z"/>'),
  me: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21c1.2-4 4.2-6 8-6s6.8 2 8 6"/>'),
  search: svg('<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.5-4.5"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  chev: svg('<path d="M9 6l6 6-6 6"/>'),
  refresh: svg('<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'),
  sort: svg('<path d="M7 4v16M3.5 16.5 7 20l3.5-3.5"/><path d="M17 20V4M13.5 7.5 17 4l3.5 3.5"/>'),
  flag: svg('<path d="M5 21V4"/><path d="M5 4h12l-2 4 2 4H5"/>'),
  clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.5h.01"/>'),
  wallet: svg('<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18"/><path d="M16 15h2"/><path d="M6 6l9-3 1.5 3"/>'),
  globe: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.5 2.6 3.7 5.6 3.7 9s-1.2 6.4-3.7 9c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3z"/>'),
  data: svg('<ellipse cx="12" cy="6" rx="7.5" ry="3"/><path d="M4.5 6v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6"/><path d="M4.5 12v6c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-6"/>'),
  /** Tiny checkered-flag mark used for "league team" badges. */
  checker: '<svg class="ic" viewBox="0 0 12 12" aria-hidden="true" focusable="false"><path d="M2 2h4v4H2zM6 6h4v4H6z" fill="currentColor"/><path d="M6 2h4v4H6zM2 6h4v4H2z" fill="currentColor" opacity=".28"/></svg>',
  check: svg('<path d="M5 12.5 10 17.5 19 7"/>'),
  play: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M8 5.2v13.6a1 1 0 0 0 1.5.86l11-6.8a1 1 0 0 0 0-1.72l-11-6.8A1 1 0 0 0 8 5.2z" fill="currentColor"/></svg>',
  /** Steering wheel for the big centre Play button. */
  wheel: '<svg class="ic" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" stroke-width="3.2"/><circle cx="16" cy="16" r="3.6" fill="currentColor"/><path d="M4.6 13.6c4.2-1.4 7.8-1.6 11.4-1.6s7.2.2 11.4 1.6M16 19.6V28M13.6 17.8 7.4 25.2M18.4 17.8l6.2 7.4" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/></svg>',
};

/** KartCoin logo mark (checkered coin with a kart-orange rim). */
export const LOGO_MARK = `<svg class="logo-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
  <defs><linearGradient id="kcLogoG" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffc83d"/><stop offset="1" stop-color="#ff6a00"/></linearGradient>
  <clipPath id="kcLogoC"><circle cx="16" cy="16" r="9.2"/></clipPath></defs>
  <circle cx="16" cy="16" r="15" fill="url(#kcLogoG)"/>
  <circle cx="16" cy="16" r="11" fill="#140b00"/>
  <g clip-path="url(#kcLogoC)" fill="#fff"><rect x="6.8" y="6.8" width="4.6" height="4.6"/><rect x="16" y="6.8" width="4.6" height="4.6"/><rect x="11.4" y="11.4" width="4.6" height="4.6"/><rect x="20.6" y="11.4" width="4.6" height="4.6"/><rect x="6.8" y="16" width="4.6" height="4.6"/><rect x="16" y="16" width="4.6" height="4.6"/><rect x="11.4" y="20.6" width="4.6" height="4.6"/><rect x="20.6" y="20.6" width="4.6" height="4.6"/></g>
  <circle cx="16" cy="16" r="9.2" fill="none" stroke="#ffb21e" stroke-width="1.2"/>
</svg>`;

/** Original team emblem badge (src/emblems.js) for a team ticker. */
export function teamEmblem(ticker, cls = 'emb') {
  const c = coinById(ticker);
  return emblemSvg(c, { ticker: false, cls });
}

/**
 * Coin avatar: the CoinGecko logo image when there is one (lazy, falls back to the
 * emoji / initial on error via the global image error handler in main.js), otherwise
 * the team emblem for team coins, otherwise a coloured initial.
 */
export function coinAvatar(coin, team, size = 32) {
  const sym = String(coin?.symbol || team?.ticker || '?').toUpperCase();
  const fb = team ? team.emoji : sym.slice(0, 1);
  const col = team?.color || '#2a2d35';
  const style = `--av:${size}px;--avc:${escapeHtml(col)}`;
  const fallback = team
    ? `<span class="av av-emb" style="${style}" data-fb="${escapeHtml(fb)}">${teamEmblem(team.ticker)}</span>`
    : `<span class="av av-txt" style="${style}">${escapeHtml(fb)}</span>`;
  const img = typeof coin?.image === 'string' && /^https:\/\//.test(coin.image) ? coin.image : '';
  if (!img) return fallback;
  return `<span class="av av-img" style="${style}"><img src="${escapeHtml(img)}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-fb="${escapeHtml(fb)}"></span>`;
}

const SUB0 = 0x2080; // '₀'
/**
 * Price as HTML: formatPrice's subscript zero count ($0.0₉921) rendered as a readable
 * small digit (.zs) instead of a Unicode subscript glyph, which is ~7px tall on phones.
 */
export function priceHtml(x) {
  return escapeHtml(formatPrice(x)).replace(/[\u2080-\u2089]+/g, (m) => `<span class="zs">${Array.from(m, (c) => c.codePointAt(0) - SUB0).join('')}</span>`);
}

/** Colour-coded change pill ("▲ 3.21%"). */
export function pctPill(x, cls = '') {
  return `<span class="pill ${trend(x)} ${cls}">${pctLabel(x)}</span>`;
}

/** Plain coloured change text. */
export function pctText(x) {
  return `<span class="${trend(x)} num">${pctLabel(x)}</span>`;
}

/** Sparkline SVG (green when the series ends above its start). */
export function sparkSvg(arr, w = 72, h = 30) {
  const pts = sparkPoints(arr, w, h, 3);
  if (!pts) return `<svg class="spk" viewBox="0 0 ${w} ${h}" aria-hidden="true"></svg>`;
  const v = arr.filter((x) => typeof x === 'number' && Number.isFinite(x));
  const up = v[v.length - 1] >= v[0];
  return `<svg class="spk" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline fill="none" stroke="${up ? 'var(--up)' : 'var(--dn)'}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" points="${pts}"/></svg>`;
}

/** Shimmer placeholder rows for lists. */
export function skeletonRows(n = 6, cls = 'crow') {
  let s = '';
  for (let i = 0; i < n; i++) {
    s += `<div class="${cls} sk-row" aria-hidden="true"><span class="sk sk-c"></span><span class="sk sk-av"></span><span class="sk-col"><span class="sk sk-l"></span><span class="sk sk-s"></span></span><span class="sk sk-sp"></span><span class="sk-col r"><span class="sk sk-m"></span><span class="sk sk-s"></span></span></div>`;
  }
  return s;
}

/** Medal / rank cell for league tables. */
export function medal(i) {
  return i < 3 ? `<span class="medal m${i + 1}" aria-label="#${i + 1}">${i + 1}</span>` : `<span class="rk num">${i + 1}</span>`;
}
