// COIN page: price, timeframe chart with touch crosshair, stats, league team card.
import { formatUsd } from '../../kc/market.js';
import { teamByCgId } from '../../kc/teams.js';
import { escapeHtml, chartGeometry, downsample, nearestIndex, seriesChange, placeOf, playUrl, groupInt } from '../logic.js';
import { ICONS, priceHtml, coinAvatar, pctPill, pctText, teamEmblem } from '../ui.js';
import { sourceBar, disclaimer, playerRow, emptyState } from './common.js';

export const TIMEFRAMES = Object.freeze([['1D', 1], ['7D', 7], ['30D', 30], ['1Y', 365]]);
const W = 360;
const H = 200;

const daysOf = (tf) => (TIMEFRAMES.find((x) => x[0] === tf) || TIMEFRAMES[0])[1];

export function load(store, route, ctx) {
  store.loadMarkets();
  store.loadChart(route.id, daysOf(ctx.ui.coin.tf));
  const team = teamByCgId(route.id);
  if (team) {
    store.loadStandings('day');
    store.loadPlayers('day', team.ticker, 3);
  }
}

function fmtTime(ctx, ms, days) {
  const loc = ctx.lang === 'ka' ? 'ka-GE' : 'en-GB';
  try {
    const o = days <= 1 ? { hour: '2-digit', minute: '2-digit' } : days <= 30 ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric' };
    return new Intl.DateTimeFormat(loc, o).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
  }
}

/** Anchor a label to its point and keep it inside the chart box: the label is shifted left
 *  by the same share of its own width as its point's share of the chart width. */
function labPos(x) {
  const p = Math.max(0, Math.min(100, x)).toFixed(2);
  return `left:${p}%;transform:translateX(-${p}%)`;
}

function chartHtml(ctx, coin, ch) {
  const { t } = ctx;
  if (!ch || (ch.status === 'loading' && !ch.points.length)) return `<div class="chart chart-sk" aria-hidden="true"><span class="sk"></span></div>`;
  const pts = downsample(ch.points, 240);
  const g = chartGeometry(pts, W, H, 18, 18);
  if (!g) return `<div class="chart chart-empty"><p>${escapeHtml(t('chart_fail'))}</p></div>`;
  const up = g.last >= g.first;
  const col = up ? 'var(--up)' : 'var(--dn)';
  const baseY = g.ys[0];
  const pctX = (i) => (g.xs[i] / W) * 100;
  const pctY = (i) => (g.ys[i] / H) * 100;
  const note = ch.source === 'sample' ? t('chart_sample') : ch.source === 'spark' ? t('chart_approx') : '';
  return `<div class="chart" data-up="${up}" role="img" aria-label="${escapeHtml(t('chart_label', { s: String(coin.symbol || '').toUpperCase() }))}">
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="cg-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${up ? '#16c784' : '#ea3943'}" stop-opacity=".32"/><stop offset="1" stop-color="${up ? '#16c784' : '#ea3943'}" stop-opacity="0"/></linearGradient></defs>
      <line x1="0" x2="${W}" y1="${baseY}" y2="${baseY}" stroke="#3a3d45" stroke-width="1" stroke-dasharray="3 4" vector-effect="non-scaling-stroke"/>
      <path d="${g.area}" fill="url(#cg-fill)"/>
      <path d="${g.line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
    </svg>
    <span class="ch-lab ch-hi num" style="${labPos(pctX(g.maxI))};top:${Math.max(0, pctY(g.maxI) - 9)}%">${escapeHtml(t('high'))} ${priceHtml(g.max)}</span>
    <span class="ch-lab ch-lo num" style="${labPos(pctX(g.minI))};top:${Math.min(92, pctY(g.minI) + 2)}%">${escapeHtml(t('low'))} ${priceHtml(g.min)}</span>
    <span class="xh-line" hidden></span><span class="xh-dot" hidden></span>
    <span class="xh-tip num" hidden></span>
  </div>${note ? `<p class="chart-note">${ICONS.info}<span>${escapeHtml(note)}</span></p>` : ''}`;
}

export function render(ctx, route) {
  const { t, store } = ctx;
  const m = store.state.markets;
  const coin = m.coins.find((c) => c.id === route.id);
  const team = teamByCgId(route.id);
  const tf = ctx.ui.coin.tf;
  const days = daysOf(tf);
  const back = `<button type="button" class="back" data-act="back">${ICONS.back}<span>${escapeHtml(t('back'))}</span></button>`;

  if (!coin) {
    if (!m.coins.length) {
      return `${back}<div class="cp-h"><span class="sk sk-av" style="width:48px;height:48px"></span><span class="sk-col"><span class="sk sk-l"></span><span class="sk sk-s"></span></span></div><div class="chart chart-sk"><span class="sk"></span></div>`;
    }
    let html = `${back}<h1 class="sr-only">${escapeHtml(t('coin_missing'))}</h1>`;
    if (team) {
      html += `<div class="cp-h"><span class="av av-emb" style="--av:48px">${teamEmblem(team.ticker)}</span><div><h1 class="cp-name">${escapeHtml(team.name)}</h1><div class="cp-sub">${escapeHtml(team.ticker)}</div></div></div>`;
      html += teamCard(ctx, team);
    } else {
      html += emptyState(ctx, { icon: ICONS.search, title: t('coin_missing'), body: t('coin_missing_b') });
      html += `<a class="more" href="#/markets">${escapeHtml(t('nav_markets'))}${ICONS.chev}</a>`;
    }
    return html + disclaimer(ctx);
  }

  const ch = store.state.charts[`${route.id}|${days}`];
  let change = days === 1 ? coin.ch24h : days === 7 ? coin.ch7d : null;
  // 30D / 1Y: only from a real price history; a sample or sparkline-based series would show the
  // 7-day move under a 30-day / 1-year label (honest-data rule), so the pill stays neutral then.
  const realChart = ch?.source === 'live' || ch?.source === 'cache';
  if (change == null && realChart && ch.points.length > 1) change = seriesChange(ch.points[0][1], ch.points[ch.points.length - 1][1]);
  const sym = String(coin.symbol || '').toUpperCase();
  let html = back;
  html += `<div class="cp-h">${coinAvatar(coin, team, 48)}<div class="cp-t"><h1 class="cp-name">${escapeHtml(coin.name)}</h1>
    <div class="cp-sub"><span>${escapeHtml(sym)}</span>${coin.rank ? `<span class="chip-s num">#${escapeHtml(coin.rank)}</span>` : ''}${coin.solana ? '<span class="chip-s sol">◎ Solana</span>' : ''}${team ? `<span class="chip-s kart">${ICONS.checker}${escapeHtml(t('league_team'))}</span>` : ''}</div></div></div>`;
  html += `<div class="price-row"><span class="price num" data-price>${priceHtml(coin.price)}</span>${pctPill(change)}<span class="muted tfk">${escapeHtml(t('tf_' + tf))}</span></div>`;
  html += `<div class="chart-wrap">${chartHtml(ctx, coin, ch)}</div>`;
  html += `<div class="tf" role="group" aria-label="${escapeHtml(t('timeframe'))}">${TIMEFRAMES.map(([k]) => `<button type="button" data-tf="${k}" class="${k === tf ? 'on' : ''}" aria-pressed="${k === tf}">${escapeHtml(t('tf_' + k))}</button>`).join('')}</div>`;
  html += team ? teamCard(ctx, team) : `<div class="card nt"><span class="nt-ic">${ICONS.flag}</span><div><b>${escapeHtml(t('not_team_title'))}</b><p>${escapeHtml(t('not_team_body'))}</p></div></div>`;
  html += `<div class="h2"><h2>${escapeHtml(t('stats'))}</h2></div>`;
  html += `<div class="kv">
    <div><span>${escapeHtml(t('mcap'))}</span><b class="num">${escapeHtml(formatUsd(coin.mcap))}</b></div>
    <div><span>${escapeHtml(t('volume'))}</span><b class="num">${escapeHtml(formatUsd(coin.volume))}</b></div>
    <div><span>${escapeHtml(t('rank'))}</span><b class="num">${coin.rank ? '#' + escapeHtml(coin.rank) : '—'}</b></div>
    <div><span>${escapeHtml(t('ch1h'))}</span><b>${pctText(coin.ch1h)}</b></div>
    <div><span>${escapeHtml(t('ch24h'))}</span><b>${pctText(coin.ch24h)}</b></div>
    <div><span>${escapeHtml(t('ch7d'))}</span><b>${pctText(coin.ch7d)}</b></div>
  </div>`;
  html += sourceBar(ctx, { compact: true });
  html += disclaimer(ctx);
  return html;
}

function teamCard(ctx, team) {
  const { t, store } = ctx;
  const st = store.state.standings.day;
  const pl = store.state.players[store.playersKey('day', team.ticker, 3)];
  const offline = st?.source === 'offline';
  const place = st && !offline ? placeOf(st.rows, team.ticker) : 0;
  const row = st?.rows?.find((r) => r.team === team.ticker);
  const mine = store.state.player.team === team.ticker;
  let body;
  if (!st || st.status === 'loading') body = '<div class="tc-stats"><span class="sk sk-m"></span><span class="sk sk-m"></span></div>';
  else if (offline) body = `<p class="tc-off">${escapeHtml(t('league_offline_b'))}</p>`;
  else {
    body = `<div class="tc-stats">
      <div><span>${escapeHtml(t('today_points'))}</span><b class="num">${groupInt(row?.points || 0)}</b></div>
      <div><span>${escapeHtml(t('place_today'))}</span><b class="num">${place ? '#' + place : '—'}</b></div>
      <div><span>${escapeHtml(t('racers'))}</span><b class="num">${groupInt(row?.players || 0)}</b></div>
    </div>`;
    body += `<div class="tc-top"><span class="tc-h">${escapeHtml(t('top_racers_today'))}</span>`;
    if (!pl || pl.status === 'loading') body += '<span class="sk sk-l"></span>';
    else if (!pl.rows.length) body += `<p class="tc-off">${escapeHtml(t('no_racers'))}</p>`;
    else body += pl.rows.slice(0, 3).map((p, i) => playerRow(ctx, p, i)).join('');
    body += '</div>';
  }
  return `<section class="card team-card" style="--tc:${escapeHtml(team.color)}" aria-labelledby="tc-h">
    <div class="tc-head"><span class="tc-emb">${teamEmblem(team.ticker)}</span><div><span class="tc-k">${escapeHtml(t('league_team'))}${mine ? ` · ${escapeHtml(t('your_team'))}` : ''}</span><h2 id="tc-h">${escapeHtml(team.ticker)} · ${escapeHtml(team.name)}</h2></div></div>
    ${body}
    <a class="btn-play sm" href="${escapeHtml(playUrl(team.ticker))}">${ICONS.play}<span>${escapeHtml(t('play_for', { t: team.ticker }))}</span></a>
  </section>`;
}

export function mount(root, ctx, route) {
  const onClick = (e) => {
    const b = e.target.closest('[data-tf]');
    if (b) {
      ctx.ui.coin.tf = b.dataset.tf;
      ctx.store.loadChart(route.id, daysOf(b.dataset.tf));
      ctx.rerender();
    }
  };
  root.addEventListener('click', onClick);

  // crosshair
  const chart = root.querySelector('.chart[data-up]');
  const ch = ctx.store.state.charts[`${route.id}|${daysOf(ctx.ui.coin.tf)}`];
  let off = () => {};
  if (chart && ch?.points?.length > 1) {
    const pts = downsample(ch.points, 240);
    const g = chartGeometry(pts, W, H, 18, 18);
    const line = chart.querySelector('.xh-line');
    const dot = chart.querySelector('.xh-dot');
    const tip = chart.querySelector('.xh-tip');
    const priceEl = root.querySelector('[data-price]');
    const basePrice = priceEl?.innerHTML || '';
    const days = daysOf(ctx.ui.coin.tf);
    const show = (clientX) => {
      const r = chart.getBoundingClientRect();
      const x = ((clientX - r.left) / r.width) * W;
      const i = nearestIndex(g.xs, Math.max(0, Math.min(W, x)));
      if (i < 0) return;
      const lx = (g.xs[i] / W) * 100;
      const ly = (g.ys[i] / H) * 100;
      line.hidden = dot.hidden = tip.hidden = false;
      chart.classList.add('xh-on');
      line.style.left = `${lx}%`;
      dot.style.left = `${lx}%`;
      dot.style.top = `${ly}%`;
      tip.innerHTML = `<b>${priceHtml(g.points[i][1])}</b><small>${escapeHtml(fmtTime(ctx, g.points[i][0], days))}</small>`;
      const cw = r.width;
      const tw = tip.offsetWidth;
      const px = (lx / 100) * cw;
      tip.style.left = `${Math.max(8, Math.min(cw - tw - 8, px - tw / 2))}px`;
      if (priceEl) priceEl.innerHTML = priceHtml(g.points[i][1]);
    };
    const hide = () => {
      line.hidden = dot.hidden = tip.hidden = true;
      chart.classList.remove('xh-on');
      if (priceEl) priceEl.innerHTML = basePrice;
    };
    const down = (e) => { chart.setPointerCapture?.(e.pointerId); show(e.clientX); };
    const move = (e) => { if (e.pointerType === 'mouse' || e.buttons || e.pressure > 0) show(e.clientX); };
    const up = (e) => { if (e.pointerType !== 'mouse') hide(); };
    chart.addEventListener('pointerdown', down);
    chart.addEventListener('pointermove', move);
    chart.addEventListener('pointerup', up);
    chart.addEventListener('pointercancel', hide);
    chart.addEventListener('pointerleave', hide);
    off = () => {
      chart.removeEventListener('pointerdown', down);
      chart.removeEventListener('pointermove', move);
      chart.removeEventListener('pointerup', up);
      chart.removeEventListener('pointercancel', hide);
      chart.removeEventListener('pointerleave', hide);
    };
  }
  return () => {
    root.removeEventListener('click', onClick);
    off();
  };
}
