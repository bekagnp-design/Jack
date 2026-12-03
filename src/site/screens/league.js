// LEAGUE: day/week toggle, team standings with bars, top players, how points work.
import { TEAMS } from '../../kc/teams.js';
import { escapeHtml, fullStandings, placeOf, playUrl, formatCountdown, msToUtcMidnight } from '../logic.js';
import { ICONS, teamEmblem } from '../ui.js';
import { standingRow, playerRow, standingsSkeleton, emptyState } from './common.js';

export function load(store, route, ctx) {
  const p = ctx.ui.league.period;
  store.loadStandings(p);
  store.loadPlayers(p, '', 10);
}

export function render(ctx) {
  const { t, store } = ctx;
  const p = ctx.ui.league.period;
  const st = store.state.standings[p];
  const pl = store.state.players[store.playersKey(p, '', 10)];
  const my = store.state.player.team;
  const offline = st?.source === 'offline';
  const place = st && !offline ? placeOf(st.rows, my) : 0;

  let html = `<section class="card lg-hero" aria-labelledby="lg-h">
    <span class="tc-k">${ICONS.clock}${escapeHtml(t('daily_tag'))} · ${escapeHtml(t('ends_in'))} <b class="num" data-countdown>${formatCountdown(msToUtcMidnight())}</b></span>
    <h1 id="lg-h">${escapeHtml(t('league_title'))}</h1>
    <p>${escapeHtml(t('league_sub'))}</p>
    <div class="lg-me"><span class="lg-me-emb">${teamEmblem(my)}</span><span><small>${escapeHtml(t('your_team'))}</small><b>${escapeHtml(my)}${place ? ` · #${place}` : ''}</b></span><a class="btn-play sm" href="${escapeHtml(playUrl(my))}">${ICONS.play}<span>${escapeHtml(t('play_cta'))}</span></a></div>
  </section>`;
  html += `<div class="seg" role="group" aria-label="${escapeHtml(t('period'))}">${['day', 'week'].map((x) => `<button type="button" data-period="${x}" class="${p === x ? 'on' : ''}" aria-pressed="${p === x}">${escapeHtml(t('period_' + x))}</button>`).join('')}</div>`;

  html += `<div class="h2"><h2>${escapeHtml(t('standings'))}</h2>${offline ? `<span class="badge-off">${escapeHtml(t('offline_badge'))}</span>` : ''}</div>`;
  if (!st || st.status === 'loading') html += `<div class="list">${standingsSkeleton(6)}</div>`;
  else if (offline) html += emptyState(ctx, { title: t('league_offline_t'), body: t('league_offline_b'), retry: true, busy: st.status === 'refreshing' });
  else {
    const rows = fullStandings(st.rows, TEAMS.map((x) => x.ticker));
    const top = rows[0]?.points || 0;
    if (!st.rows.length) html += emptyState(ctx, { icon: ICONS.flag, title: t('league_empty_t'), body: t('league_empty_b') });
    else html += `<div class="list">${rows.map((r, i) => standingRow(ctx, r, i, top, my)).join('')}</div>`;
  }

  html += `<div class="h2"><h2>${escapeHtml(t('top_players'))}</h2></div>`;
  if (!pl || pl.status === 'loading') html += `<div class="list">${standingsSkeleton(4)}</div>`;
  else if (pl.source === 'offline') html += `<div class="card muted-card">${escapeHtml(t('league_offline_b'))}</div>`;
  else if (!pl.rows.length) html += `<div class="card muted-card">${escapeHtml(t('league_empty_b'))}</div>`;
  else html += `<div class="list">${pl.rows.map((r, i) => playerRow(ctx, r, i)).join('')}</div>`;

  html += `<section class="card how" aria-labelledby="how-h"><h2 id="how-h">${ICONS.info}${escapeHtml(t('how_title'))}</h2><ul>
    <li>${escapeHtml(t('how_1'))}</li><li>${escapeHtml(t('how_2'))}</li><li>${escapeHtml(t('how_3'))}</li><li>${escapeHtml(t('how_4'))}</li></ul></section>`;
  html += `<p class="disc">${escapeHtml(t('nfa'))}</p>`;
  return html;
}

export function mount(root, ctx, route) {
  const onClick = (e) => {
    const b = e.target.closest('[data-period]');
    if (b && b.dataset.period !== ctx.ui.league.period) {
      ctx.ui.league.period = b.dataset.period;
      load(ctx.store, route, ctx);
      ctx.rerender();
    }
  };
  root.addEventListener('click', onClick);
  return () => root.removeEventListener('click', onClick);
}
