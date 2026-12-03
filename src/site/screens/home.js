// HOME: Daily race hero (first), today's top-3 teams, meme market top 10.
import { teamByTicker, TEAMS } from '../../kc/teams.js';
import { dailyKey, dailyTrack } from '../../kc/daily.js';
import { escapeHtml, formatCountdown, msToUtcMidnight, leagueDay, placeOf, playUrl, groupInt } from '../logic.js';
import { trackKey } from '../i18n.js';
import { ICONS, teamEmblem } from '../ui.js';
import { startPreview } from '../preview.js';
import { localStats } from '../store.js';
import { sourceBar, disclaimer, coinRow, listHead, rowsSkeleton, standingRow, standingsSkeleton, emptyState } from './common.js';

function todayTrack() {
  if (import.meta.env?.DEV && globalThis.__kcTrack) return globalThis.__kcTrack; // dev screenshots only
  try {
    const tr = dailyTrack(dailyKey());
    return typeof tr === 'string' ? tr : tr?.theme || tr?.id || 'lake';
  } catch {
    return 'lake';
  }
}

function rivals(my) {
  const pool = ['DOGE', 'BONK', 'PEPE', 'WIF', 'SHIB'].filter((x) => x !== my);
  return [my, pool[0], pool[1]];
}

export function load(store) {
  store.loadMarkets();
  store.loadStandings('day');
}

export function render(ctx) {
  const { t, store } = ctx;
  const my = teamByTicker(store.state.player.team) || TEAMS[0];
  const st = store.state.standings.day;
  const track = todayTrack();
  const place = st && st.source !== 'offline' ? placeOf(st.rows, my.ticker) : 0;
  const myRow = st?.rows?.find((r) => r.team === my.ticker);
  const placeHtml = !st || st.status === 'loading'
    ? '<span class="sk sk-s" style="width:44px"></span>'
    : st.source === 'offline'
      ? `<span class="muted">—</span>`
      : place
        ? `<b class="num">#${place}</b><small class="num">${groupInt(myRow?.points)} ${escapeHtml(t('pts'))}</small>`
        : `<small>${escapeHtml(t('no_points'))}</small>`;

  // hero
  const keep = `preview-${track}-${rivals(my.ticker).join('-')}`;
  let html = `<section class="hero hero-${escapeHtml(track)}" aria-labelledby="hero-h">
    <div class="hero-top"><span class="tag">${ICONS.flag}${escapeHtml(t('daily_tag'))}</span><span class="hero-same">${escapeHtml(t('daily_same'))}</span></div>
    <h1 id="hero-h" class="hero-title">${escapeHtml(t('daily_title', { n: leagueDay() }))}</h1>
    <p class="hero-track">${escapeHtml(t(trackKey(track)))}</p>
    <div class="hero-cv-wrap" data-keep="${escapeHtml(keep)}"><canvas class="hero-cv" role="img" aria-label="${escapeHtml(t('preview_label'))}"></canvas></div>
    <div class="hero-meta">
      <a class="hm hm-team" href="#/me" aria-label="${escapeHtml(t('your_team'))}: ${escapeHtml(my.ticker)}"><span class="hm-k">${escapeHtml(t('your_team'))}</span><span class="hm-v"><span class="hm-emb">${teamEmblem(my.ticker)}</span><b>${escapeHtml(my.ticker)}</b></span></a>
      <div class="hm hm-place"><span class="hm-k">${escapeHtml(t('place_today'))}</span><span class="hm-v">${placeHtml}</span></div>
      <div class="hm"><span class="hm-k">${escapeHtml(t('ends_in'))}</span><span class="hm-v"><b class="num" data-countdown>${formatCountdown(msToUtcMidnight())}</b></span></div>
    </div>
    <div class="hero-cta"><a class="btn-play" href="${escapeHtml(playUrl(my.ticker))}">${ICONS.play}<span>${escapeHtml(t('play_cta'))}</span><small>${escapeHtml(t('play_len'))}</small></a><a class="btn-ghost" href="#/league">${ICONS.league}<span>${escapeHtml(t('nav_league'))}</span></a></div>
  </section>`;

  // summary tiles: races today (league, honest '—' when offline) + this device's record
  const stats = localStats();
  const racesToday = !st || st.status === 'loading'
    ? '<span class="sk sk-m"></span>'
    : st.source === 'offline'
      ? '—'
      : groupInt(st.rows.reduce((a, r) => a + (Number(r.races) || 0), 0));
  html += `<div class="tiles home-tiles">
    <div class="tile"><span class="k">${escapeHtml(t('races_today'))}</span><span class="v num">${racesToday}</span></div>
    <a class="tile" href="#/me"><span class="k">${escapeHtml(t('your_record'))}</span><span class="v num">${stats.best ? `${groupInt(stats.best)} <small class="muted">${escapeHtml(t('pts'))}</small>` : '—'}</span></a>
  </div>`;

  // teams today
  html += `<div class="h2"><h2>${escapeHtml(t('teams_today'))}</h2><a href="#/league">${escapeHtml(t('see_all'))}${ICONS.chev}</a></div>`;
  if (!st || st.status === 'loading') {
    html += `<div class="list">${standingsSkeleton(3)}</div>`;
  } else if (st.source === 'offline') {
    html += emptyState(ctx, { title: t('league_offline_t'), body: t('league_offline_b'), retry: true, busy: st.status === 'refreshing' });
  } else if (!st.rows.length) {
    html += emptyState(ctx, { icon: ICONS.flag, title: t('league_empty_t'), body: t('league_empty_b') });
  } else {
    const top = st.rows[0]?.points || 0;
    html += `<div class="list">${st.rows.slice(0, 3).map((r, i) => standingRow(ctx, r, i, top, my.ticker)).join('')}</div>`;
  }

  // market
  const m = store.state.markets;
  html += `<div class="h2"><h2>${escapeHtml(t('meme_market'))}</h2><a href="#/markets">${escapeHtml(t('see_all'))}${ICONS.chev}</a></div>`;
  html += sourceBar(ctx, { compact: true });
  html += `<div class="list">${listHead(ctx)}`;
  if (!m.coins.length) html += rowsSkeleton(10);
  else html += m.coins.slice().sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9)).slice(0, 10).map((c, i) => coinRow(ctx, c, i)).join('');
  html += `</div><a class="more" href="#/markets">${escapeHtml(t('see_all'))} · ${escapeHtml(t('meme_market'))}${ICONS.chev}</a>`;
  html += disclaimer(ctx);
  return html;
}

export function mount(root, ctx) {
  const wrap = root.querySelector('.hero-cv-wrap');
  if (wrap && !wrap.__stop) {
    const my = ctx.store.state.player.team;
    wrap.__stop = startPreview(wrap.querySelector('canvas'), { track: todayTrack(), teams: rivals(my) });
  }
}
