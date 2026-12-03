// Shared screen pieces (need the render context: lang, store, helpers).
import { formatPrice, formatUsd } from '../../kc/market.js';
import { teamByCgId, teamByTicker } from '../../kc/teams.js';
import { escapeHtml, clockTime, groupInt } from '../logic.js';
import { ICONS, priceHtml, coinAvatar, pctPill, sparkSvg, teamEmblem, medal, skeletonRows } from '../ui.js';
import { hrefFor } from '../router.js';

/** Data status line: source dot + label, updated time, refresh button. */
export function sourceBar(ctx, { compact = false } = {}) {
  const { t, store } = ctx;
  const m = store.state.markets;
  const src = m.source;
  const loading = m.status === 'loading' || m.status === 'refreshing' || store.busy;
  let label = t('src_loading');
  if (src === 'live') label = t('src_live');
  else if (src === 'cache') label = t('src_cache');
  else if (src === 'sample') label = t('src_sample');
  const when = clockTime(m.updatedAt);
  return `<div class="srcbar${compact ? ' compact' : ''}" role="status" aria-live="polite">
    <span class="dot ${escapeHtml(src || 'loading')}" aria-hidden="true"></span>
    <span class="src-l">${escapeHtml(label)}${when && src !== 'sample' ? ` · ${escapeHtml(t('updated', { t: when }))}` : ''}</span>
    ${src === 'sample' ? `<span class="badge-sample">${escapeHtml(t('sample_badge'))}</span>` : ''}
    <button type="button" class="refresh${loading ? ' spin' : ''}" data-act="refresh" aria-label="${escapeHtml(t('refresh'))}" title="${escapeHtml(t('refresh'))}">${ICONS.refresh}</button>
  </div>${src === 'sample' && !compact ? `<p class="sample-note">${ICONS.info}<span>${escapeHtml(t('sample_note'))}</span></p>` : ''}`;
}

export function disclaimer(ctx) {
  return `<p class="disc">${escapeHtml(ctx.t('nfa'))} · ${escapeHtml(ctx.t('prices_by'))}</p>`;
}

/** One CMC-style market row (link to the coin page). */
export function coinRow(ctx, c, i, { showRank = true } = {}) {
  const team = teamByCgId(c.id);
  const sym = escapeHtml(String(c.symbol || '').toUpperCase());
  return `<a class="crow" href="${hrefFor('coin', c.id)}" aria-label="${sym} ${escapeHtml(c.name)} ${escapeHtml(formatPrice(c.price))}">
    <span class="rk num">${showRank ? escapeHtml(c.rank ?? i + 1) : i + 1}</span>
    <span class="cn"><span class="av-wrap">${coinAvatar(c, team, 32)}${team ? `<i class="av-team" title="${escapeHtml(ctx.t('league_team'))}">${ICONS.checker}<span class="sr-only">${escapeHtml(ctx.t('league_team'))}</span></i>` : ''}</span><span class="cn-t"><b>${sym}</b><small class="num">${escapeHtml(formatUsd(c.mcap))}</small></span></span>
    ${sparkSvg(c.spark)}
    <span class="pr"><b class="num">${priceHtml(c.price)}</b>${pctPill(c.ch24h)}</span>
  </a>`;
}

export function listHead(ctx, sortable = null) {
  const { t } = ctx;
  if (!sortable) {
    return `<div class="lhead" aria-hidden="true"><span>#</span><span>${escapeHtml(t('col_coin'))}</span><span class="r">${escapeHtml(t('col_7d'))}</span><span class="r">${escapeHtml(t('col_price'))} / ${escapeHtml(t('col_24h'))}</span></div>`;
  }
  const { key, dir } = sortable;
  const b = (k, label, cls = '') => {
    const on = key === k;
    const arrow = on ? (dir === 1 ? '↑' : '↓') : '';
    return `<button type="button" class="sorth ${cls}${on ? ' on' : ''}" data-sort="${k}" aria-pressed="${on}" aria-label="${escapeHtml(t('sort_by'))}: ${escapeHtml(label)}">${escapeHtml(label)}<i aria-hidden="true">${arrow}</i></button>`;
  };
  return `<div class="lhead">${b('rank', '#')}<span>${escapeHtml(t('col_coin'))}</span><span class="r">${escapeHtml(t('col_7d'))}</span><span class="r split">${b('price', t('col_price'), 'r')}${b('ch24h', t('col_24h'), 'r')}</span></div>`;
}

export function rowsSkeleton(n) {
  return skeletonRows(n);
}

/** League standings row. */
export function standingRow(ctx, r, i, top, myTeam) {
  const team = teamByTicker(r.team);
  const scored = Number(r.points) > 0;
  // no medal, rank or bar for 0 points (nobody "wins" bronze with nothing)
  const pct = scored && top > 0 ? Math.max(2, Math.round((r.points / top) * 100)) : 0;
  const mine = myTeam === r.team;
  const href = team ? hrefFor('coin', team.cgId) : '#/league';
  return `<a class="lg${mine ? ' mine' : ''}" href="${href}">
    ${scored ? medal(i) : '<span class="rk num" aria-label="—">–</span>'}
    <span class="lg-emb">${team ? teamEmblem(team.ticker) : ''}</span>
    <span class="lg-main"><span class="lg-name"><b>${escapeHtml(r.team)}</b>${team ? `<small>${escapeHtml(team.name)}</small>` : ''}${mine ? `<i class="mine-pill">${escapeHtml(ctx.t('your_team'))}</i>` : ''}</span>
      <span class="bar" aria-hidden="true"><i style="width:${pct}%;--tc:${escapeHtml(team?.color || '#ffb21e')}"></i></span>
      <small class="lg-sub num">${escapeHtml(ctx.t('racers_n', { n: groupInt(r.players) }))} · ${escapeHtml(ctx.t('races_n', { n: groupInt(r.races) }))}</small></span>
    <span class="lg-pts num"><b>${groupInt(r.points)}</b><small>${escapeHtml(ctx.t('pts'))}</small></span>
  </a>`;
}

export function playerRow(ctx, p, i) {
  const team = teamByTicker(p.team);
  return `<div class="pl">
    ${medal(i)}
    <span class="pl-emb">${team ? teamEmblem(team.ticker) : ''}</span>
    <span class="pl-name"><b>${escapeHtml(p.name || '—')}</b><small>${escapeHtml(p.team || '')}${p.races ? ` · ${escapeHtml(ctx.t('races_n', { n: groupInt(p.races) }))}` : ''}</small></span>
    <span class="pl-pts num"><b>${groupInt(p.best)}</b><small>${escapeHtml(ctx.t('pts'))}</small></span>
  </div>`;
}

export function standingsSkeleton(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += `<div class="lg sk-row" aria-hidden="true"><span class="sk sk-c"></span><span class="sk sk-av"></span><span class="sk-col"><span class="sk sk-l"></span><span class="sk sk-bar"></span></span><span class="sk sk-m"></span></div>`;
  return s;
}

/** Empty / offline state card. */
export function emptyState(ctx, { icon = ICONS.info, title, body, retry = false, busy = false }) {
  const btn = retry
    ? `<button type="button" class="btn-sm${busy ? ' spin' : ''}" data-act="retry-league"${busy ? ' disabled aria-busy="true"' : ''}>${ICONS.refresh}<span>${escapeHtml(ctx.t(busy ? 'checking' : 'try_again'))}</span></button>`
    : '';
  return `<div class="empty">${icon}<b>${escapeHtml(title)}</b><p>${escapeHtml(body)}</p>${btn}</div>`;
}

export { escapeHtml };
