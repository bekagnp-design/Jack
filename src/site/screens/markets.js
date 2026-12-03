// MARKETS: summary tiles, search, filter chips, sortable CMC-style list.
import { formatUsd } from '../../kc/market.js';
import { teamByCgId } from '../../kc/teams.js';
import { escapeHtml, FILTERS, filterCoins, searchCoins, sortCoins, marketTotals } from '../logic.js';
import { ICONS, pctPill } from '../ui.js';
import { sourceBar, disclaimer, coinRow, listHead, rowsSkeleton } from './common.js';

const isTeam = (c) => !!teamByCgId(c.id);
const FILTER_ICON = { all: '', solana: '◎ ', teams: `<i class="av-team chip-team" aria-hidden="true">${ICONS.checker}</i>`, gainers: '▲ ', losers: '▼ ' };

export function load(store) {
  store.loadMarkets();
}

function visible(ctx) {
  const u = ctx.ui.markets;
  let list = filterCoins(ctx.store.state.markets.coins, u.filter, isTeam);
  list = searchCoins(list, u.q);
  // gainers/losers come pre-sorted by change unless the user picked a column
  if (!((u.filter === 'gainers' || u.filter === 'losers') && !u.userSorted)) list = sortCoins(list, u.sort, u.dir);
  return list;
}

export function renderList(ctx) {
  const m = ctx.store.state.markets;
  if (!m.coins.length) return rowsSkeleton(12);
  const list = visible(ctx);
  if (!list.length) return `<p class="list-empty">${escapeHtml(ctx.t('empty_list'))}</p>`;
  return list.map((c, i) => coinRow(ctx, c, i)).join('');
}

export function render(ctx) {
  const { t, store } = ctx;
  const u = ctx.ui.markets;
  const m = store.state.markets;
  const tot = marketTotals(m.coins);
  const has = m.coins.length > 0;
  let html = `<h1 class="sr-only">${escapeHtml(t('nav_markets'))}</h1>`;
  html += `<div class="tiles">
    <div class="tile"><span class="k">${escapeHtml(t('total_mcap'))}</span><span class="v num">${has ? escapeHtml(formatUsd(tot.mcap)) : '<span class="sk sk-m"></span>'}</span>${has ? pctPill(tot.ch24h) : ''}</div>
    <div class="tile"><span class="k">${escapeHtml(t('vol24'))}</span><span class="v num">${has ? escapeHtml(formatUsd(tot.volume)) : '<span class="sk sk-m"></span>'}</span>${has ? `<small class="muted">${escapeHtml(t('coins_n', { n: m.coins.length }))}</small>` : ''}</div>
  </div>`;
  html += sourceBar(ctx);
  html += `<div class="searchbox"><label class="sr-only" for="mk-q">${escapeHtml(t('search'))}</label>${ICONS.search}<input id="mk-q" type="search" inputmode="search" autocomplete="off" spellcheck="false" placeholder="${escapeHtml(t('search_ph'))}" value="${escapeHtml(u.q)}"></div>`;
  html += `<div class="chips" role="group" aria-label="${escapeHtml(t('filters'))}">${FILTERS.map((f) => `<button type="button" class="chip${u.filter === f ? ' on' : ''}" data-filter="${f}" aria-pressed="${u.filter === f}">${FILTER_ICON[f]}${escapeHtml(t('f_' + f))}</button>`).join('')}</div>`;
  html += `<div class="list" id="mk-list-wrap">${listHead(ctx, { key: u.sort, dir: u.dir })}<div id="mk-list">${renderList(ctx)}</div></div>`;
  html += disclaimer(ctx);
  return html;
}

export function mount(root, ctx) {
  const u = ctx.ui.markets;
  const input = root.querySelector('#mk-q');
  const list = root.querySelector('#mk-list');
  const onInput = () => {
    u.q = input.value;
    list.innerHTML = renderList(ctx);
  };
  input?.addEventListener('input', onInput);
  const onClick = (e) => {
    const f = e.target.closest('[data-filter]');
    if (f) {
      u.filter = f.dataset.filter;
      u.userSorted = false;
      ctx.rerender();
      return;
    }
    const s = e.target.closest('[data-sort]');
    if (s) {
      const k = s.dataset.sort;
      if (u.sort === k) u.dir = -u.dir;
      else {
        u.sort = k;
        u.dir = k === 'rank' ? 1 : -1;
      }
      u.userSorted = true;
      ctx.rerender();
    }
  };
  root.addEventListener('click', onClick);
  return () => {
    input?.removeEventListener('input', onInput);
    root.removeEventListener('click', onClick);
  };
}
