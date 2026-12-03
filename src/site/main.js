// KartCoin site entry (index.html). Black CoinMarketCap-style app, portrait, hash routes.
// Must NOT import three.js (fast first load): only the light kc data modules + site code.
import './site.css';
import { teamByCgId } from '../kc/teams.js';
import { formatPrice } from '../kc/market.js';
import { t as tr, loadLang, saveLang } from './i18n.js';
import { parseHash, tabFor } from './router.js';
import { createStore } from './store.js';
import { escapeHtml, formatCountdown, msToUtcMidnight, playUrl, searchCoins } from './logic.js';
import { ICONS, LOGO_MARK, coinAvatar, pctPill } from './ui.js';
import * as home from './screens/home.js';
import * as markets from './screens/markets.js';
import * as coin from './screens/coin.js';
import * as league from './screens/league.js';
import * as me from './screens/me.js';

const SCREENS = { home, markets, coin, league, me };
const REFRESH_MS = 60_000;
const NAV = [
  ['home', '#/', ICONS.home],
  ['markets', '#/markets', ICONS.markets],
  ['play', null, ICONS.wheel],
  ['league', '#/league', ICONS.league],
  ['me', '#/me', ICONS.me],
];

const store = createStore();
const ctx = {
  lang: loadLang(),
  t: (k, v) => tr(ctx.lang, k, v),
  store,
  ui: {
    markets: { filter: 'all', sort: 'rank', dir: 1, q: '', userSorted: false },
    coin: { tf: '1D' },
    league: { period: 'day' },
  },
  rerender: () => schedule(),
};

// Telegram Mini App niceties (the script is optional; nothing breaks without it).
const tg = globalThis.Telegram?.WebApp;
try {
  tg?.ready?.();
  tg?.expand?.();
  tg?.setHeaderColor?.('#000000');
  tg?.setBackgroundColor?.('#000000');
} catch { /* not in Telegram */ }

// ---------------------------------------------------------------- shell
const app = document.getElementById('app');
app.innerHTML = `
  <a class="skip" href="#view">${escapeHtml(ctx.t('skip'))}</a>
  <header class="top" id="top">
    <a class="logo" href="#/" aria-label="KartCoin">${LOGO_MARK}<span class="logo-t">Kart<span>Coin</span></span></a>
    <span class="sp"></span>
    <button type="button" class="ico" id="btn-search">${ICONS.search}</button>
    <button type="button" class="lang" id="btn-lang"><span data-l="ka">KA</span><span data-l="en">EN</span></button>
  </header>
  <main id="view" class="view" tabindex="-1"></main>
  <nav class="nav" id="nav"></nav>
  <dialog class="search-dlg" id="search-dlg">
    <div class="sd-bar">${ICONS.search}<input id="sd-q" type="search" inputmode="search" autocomplete="off" spellcheck="false"><button type="button" class="ico" id="sd-close">${ICONS.close}</button></div>
    <div class="sd-res" id="sd-res"></div>
  </dialog>`;

const view = document.getElementById('view');
const nav = document.getElementById('nav');
const dlg = document.getElementById('search-dlg');
const sdq = document.getElementById('sd-q');
const sdres = document.getElementById('sd-res');

function paintChrome(route) {
  const tab = tabFor(route);
  document.documentElement.lang = ctx.lang;
  nav.setAttribute('aria-label', ctx.t('nav_label'));
  nav.innerHTML = NAV.map(([id, href, icon]) => {
    if (id === 'play') {
      return `<a class="nb play" href="${escapeHtml(playUrl(store.state.player.team))}"><span class="pg">${icon}</span><span class="nl">${escapeHtml(ctx.t('nav_play'))}</span></a>`;
    }
    const on = tab === id;
    return `<a class="nb${on ? ' on' : ''}" href="${href}"${on ? ' aria-current="page"' : ''}>${icon}<span class="nl">${escapeHtml(ctx.t('nav_' + id))}</span></a>`;
  }).join('');
  const bs = document.getElementById('btn-search');
  bs.setAttribute('aria-label', ctx.t('search'));
  bs.title = ctx.t('search');
  const bl = document.getElementById('btn-lang');
  bl.setAttribute('aria-label', ctx.t('lang_switch'));
  bl.dataset.lang = ctx.lang;
  sdq.placeholder = ctx.t('search_ph');
  sdq.setAttribute('aria-label', ctx.t('search'));
  document.getElementById('sd-close').setAttribute('aria-label', ctx.t('close'));
  dlg.setAttribute('aria-label', ctx.t('search'));
}

// ---------------------------------------------------------------- rendering
let route = parseHash(location.hash);
let cleanup = null;
let painted = null; // route key last painted
let queued = false;
const scrolls = new Map();

const routeKey = (r) => `${r.name}/${r.id || ''}`;

function paint() {
  queued = false;
  const screen = SCREENS[route.name] || home;
  const key = routeKey(route);
  const same = painted === key;
  // keep long-lived nodes (the preview canvas) across re-renders of the same screen
  const keep = new Map();
  view.querySelectorAll('[data-keep]').forEach((n) => keep.set(n.dataset.keep, n));
  // focus / caret snapshot
  const ae = document.activeElement;
  const fid = ae && view.contains(ae) && ae.id ? ae.id : null;
  const sel = fid && 'selectionStart' in ae ? [ae.selectionStart, ae.selectionEnd] : null;
  const fsel = !fid && ae && view.contains(ae) ? focusSelector(ae) : null;

  cleanup?.();
  cleanup = null;
  view.innerHTML = screen.render(ctx, route);
  if (same) {
    view.querySelectorAll('[data-keep]').forEach((n) => {
      const old = keep.get(n.dataset.keep);
      if (old) {
        n.replaceWith(old);
        keep.delete(n.dataset.keep);
      }
    });
  }
  keep.forEach((n) => n.__stop?.());
  cleanup = screen.mount?.(view, ctx, route) || null;
  paintChrome(route);
  if (fid) {
    const el = document.getElementById(fid);
    if (el) {
      el.focus({ preventScroll: true });
      if (sel) try { el.setSelectionRange(sel[0], sel[1]); } catch { /* not a text input */ }
    }
  } else if (fsel) {
    view.querySelector(fsel)?.focus({ preventScroll: true });
  }
  painted = key;
}

function focusSelector(el) {
  for (const a of ['data-filter', 'data-sort', 'data-tf', 'data-period', 'data-team', 'data-lang', 'data-act']) {
    if (el.hasAttribute(a)) return `[${a}="${CSS.escape(el.getAttribute(a))}"]`;
  }
  return null;
}

function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(paint);
}

const TITLES = { home: 'nav_home', markets: 'nav_markets', coin: 'nav_markets', league: 'nav_league', me: 'nav_me' };

function go() {
  const prev = route;
  scrolls.set(routeKey(prev), window.scrollY);
  route = parseHash(location.hash);
  const screen = SCREENS[route.name] || home;
  screen.load?.(store, route, ctx);
  let title = ctx.t(TITLES[route.name] || 'nav_home');
  if (route.name === 'coin') {
    const c = store.state.markets.coins.find((x) => x.id === route.id);
    title = c ? `${String(c.symbol).toUpperCase()} ${formatPrice(c.price)}` : route.id;
  }
  document.title = `KartCoin · ${title}`;
  paint();
  const back = scrolls.get(routeKey(route));
  window.scrollTo(0, route.name !== 'coin' && route.name !== 'me' && back ? back : 0);
  if (routeKey(prev) !== routeKey(route)) view.focus({ preventScroll: true });
}

let inAppNavs = 0;
store.subscribe(() => schedule());
window.addEventListener('hashchange', () => {
  inAppNavs++;
  go();
});

// ---------------------------------------------------------------- global actions
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]');
  if (!a) return;
  const act = a.dataset.act;
  if (act === 'refresh') {
    store.refreshAll({ force: true });
    lastRefresh = Date.now();
  } else if (act === 'retry-league') {
    store.refreshAll();
    for (const p of ['day', 'week']) if (store.state.standings[p]) store.loadStandings(p);
  } else if (act === 'back') {
    // only go "back" inside the site; a deep link opened directly goes to Markets
    if (inAppNavs > 0) {
      inAppNavs = Math.max(-1, inAppNavs - 2); // the hashchange of this back step adds 1
      history.back();
    }
    else location.hash = '#/markets';
  }
});

document.getElementById('btn-lang').addEventListener('click', () => {
  ctx.lang = saveLang(ctx.lang === 'ka' ? 'en' : 'ka');
  paint();
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-lang]');
  if (b && b.tagName === 'BUTTON' && b.id !== 'btn-lang') {
    ctx.lang = saveLang(b.dataset.lang);
    paint();
  }
});

// image fallback: CoinGecko logo failed -> team emblem / emoji / initial
document.addEventListener('error', (e) => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.dataset.fb) return;
  const holder = img.parentElement;
  holder.classList.remove('av-img');
  holder.classList.add('av-txt');
  holder.textContent = img.dataset.fb;
}, true);

// ---------------------------------------------------------------- search dialog
function renderSearch() {
  const q = sdq.value;
  const coins = store.state.markets.coins;
  const list = q.trim() ? searchCoins(coins, q).slice(0, 30) : coins.slice().sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9)).slice(0, 8);
  if (!coins.length) {
    sdres.innerHTML = `<p class="sd-empty">${escapeHtml(ctx.t('src_loading'))}</p>`;
    return;
  }
  sdres.innerHTML = (q.trim() ? '' : `<p class="sd-h">${escapeHtml(ctx.t('search_hint'))}</p>`) + (list.length
    ? list.map((c) => {
      const team = teamByCgId(c.id);
      return `<a class="sd-row" href="#/coin/${encodeURIComponent(c.id)}">${coinAvatar(c, team, 28)}<span class="sd-n"><b>${escapeHtml(String(c.symbol).toUpperCase())}</b><small>${escapeHtml(c.name)}</small></span><span class="sd-p num">${escapeHtml(formatPrice(c.price))}${pctPill(c.ch24h)}</span></a>`;
    }).join('')
    : `<p class="sd-empty">${escapeHtml(ctx.t('search_empty'))}</p>`);
}
function openSearch() {
  store.loadMarkets();
  sdq.value = '';
  renderSearch();
  if (typeof dlg.showModal === 'function') dlg.showModal();
  else dlg.setAttribute('open', '');
  sdq.focus();
}
function closeSearch() {
  if (dlg.open) dlg.close?.();
  dlg.removeAttribute('open');
}
document.getElementById('btn-search').addEventListener('click', openSearch);
document.getElementById('sd-close').addEventListener('click', closeSearch);
sdq.addEventListener('input', renderSearch);
sdres.addEventListener('click', (e) => { if (e.target.closest('a')) closeSearch(); });
dlg.addEventListener('click', (e) => { if (e.target === dlg) closeSearch(); });
sdq.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    // preventDefault: otherwise the key press lands on the search button that regains focus
    // when the dialog closes, and re-opens the dialog
    e.preventDefault();
    const first = sdres.querySelector('a');
    if (first) {
      closeSearch();
      location.hash = first.getAttribute('href');
    }
  }
});
store.subscribe(() => { if (dlg.open) renderSearch(); });
document.addEventListener('keydown', (e) => {
  if (e.key === '/' && !dlg.open && !/INPUT|TEXTAREA/.test(document.activeElement?.tagName || '')) {
    e.preventDefault();
    openSearch();
  }
});

// ---------------------------------------------------------------- timers
let lastRefresh = Date.now();
setInterval(() => {
  const s = formatCountdown(msToUtcMidnight());
  document.querySelectorAll('[data-countdown]').forEach((n) => { if (n.textContent !== s) n.textContent = s; });
}, 1000);
setInterval(() => {
  if (document.hidden) return;
  lastRefresh = Date.now();
  store.refreshAll();
}, REFRESH_MS);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - lastRefresh > REFRESH_MS) {
    lastRefresh = Date.now();
    store.refreshAll();
  }
});

// ---------------------------------------------------------------- boot
if (!location.hash) history.replaceState(null, '', '#/');
go();
