// ME: name, team picker, local stats, wallet (soon), language, data source note.
import { TEAMS, teamByTicker } from '../../kc/teams.js';
import { escapeHtml, cleanName, groupInt } from '../logic.js';
import { ICONS, teamEmblem } from '../ui.js';
import { localStats } from '../store.js';

export function load() {}

export function render(ctx) {
  const { t, store } = ctx;
  const p = store.state.player;
  const team = teamByTicker(p.team) || TEAMS[0];
  const stats = localStats();
  const shortId = p.id ? p.id.slice(0, 8) : '';
  let html = `<section class="me-top" aria-labelledby="me-h">
    <span class="me-emb" style="--tc:${escapeHtml(team.color)}">${teamEmblem(team.ticker)}</span>
    <div><h1 id="me-h">${escapeHtml(p.name || t('you'))}</h1><p class="muted">${escapeHtml(t('team_set', { t: team.ticker }))}${shortId ? ` · <span class="num">${escapeHtml(t('player_id'))} ${escapeHtml(shortId)}</span>` : ''}</p></div>
  </section>`;

  html += `<form class="card name-form" data-form="name" novalidate>
    <label for="me-name">${escapeHtml(t('name'))}</label>
    <div class="name-row"><input id="me-name" name="name" maxlength="20" autocomplete="nickname" spellcheck="false" placeholder="${escapeHtml(t('name_ph'))}" value="${escapeHtml(p.name)}">
    <button type="submit" class="btn-sm primary">${escapeHtml(t('save'))}</button></div>
    ${nameHint(ctx)}
  </form>`;

  html += `<div class="h2"><h2>${escapeHtml(t('pick_team'))}</h2></div><p class="h2-sub">${escapeHtml(t('pick_team_sub'))}</p>`;
  html += `<div class="team-grid" role="group" aria-label="${escapeHtml(t('pick_team'))}">${TEAMS.map((x) => `<button type="button" class="tg${x.ticker === team.ticker ? ' on' : ''}" data-team="${escapeHtml(x.ticker)}" aria-pressed="${x.ticker === team.ticker}" style="--tc:${escapeHtml(x.color)}">${teamEmblem(x.ticker)}<span>${escapeHtml(x.ticker)}</span>${x.ticker === team.ticker ? `<i class="tg-ok" aria-hidden="true">${ICONS.check}</i>` : ''}</button>`).join('')}</div>`;

  html += `<div class="h2"><h2>${escapeHtml(t('my_stats'))}</h2><span class="muted small">${escapeHtml(t('this_device'))}</span></div>`;
  html += `<div class="tiles"><div class="tile"><span class="k">${escapeHtml(t('st_races'))}</span><span class="v num">${groupInt(stats.races)}</span></div><div class="tile"><span class="k">${escapeHtml(t('st_best'))}</span><span class="v num">${stats.best ? groupInt(stats.best) : '—'}</span></div></div>`;

  html += `<div class="h2"><h2>${escapeHtml(t('wallet'))}</h2><span class="badge-soon">${escapeHtml(t('soon'))}</span></div>`;
  html += `<div class="card row-card">${ICONS.wallet}<p>${escapeHtml(t('wallet_body'))}</p><button type="button" class="btn-sm" disabled aria-disabled="true">${escapeHtml(t('connect'))}</button></div>`;

  html += `<div class="h2"><h2>${escapeHtml(t('language'))}</h2></div>`;
  html += `<div class="seg" role="group" aria-label="${escapeHtml(t('language'))}"><button type="button" data-lang="ka" class="${ctx.lang === 'ka' ? 'on' : ''}" aria-pressed="${ctx.lang === 'ka'}" lang="ka">ქართული</button><button type="button" data-lang="en" class="${ctx.lang === 'en' ? 'on' : ''}" aria-pressed="${ctx.lang === 'en'}" lang="en">English</button></div>`;

  html += `<div class="h2"><h2>${escapeHtml(t('data_src'))}</h2></div>`;
  html += `<div class="card row-card">${ICONS.data}<p>${escapeHtml(t('data_src_body'))}</p></div>`;
  html += `<p class="disc">${escapeHtml(t('about'))}</p>`;
  return html;
}

const SAVED_MS = 2500;

/** Hint under the name field; shows the save result for a moment (survives the re-render). */
function nameHint(ctx) {
  const ui = ctx.ui.me || {};
  const fresh = Date.now() - (ui.savedAt || 0) < SAVED_MS;
  const note = fresh ? ui.nameNote : '';
  const cls = note === 'saved' ? 'ok' : note === 'name_empty' ? 'warn' : 'muted';
  return `<small class="${cls}" id="me-name-hint" aria-live="polite">${escapeHtml(ctx.t(note || 'name_hint'))}</small>`;
}

export function mount(root, ctx) {
  const onClick = (e) => {
    const b = e.target.closest('[data-team]');
    if (b) {
      ctx.store.savePlayer({ team: b.dataset.team });
      ctx.rerender();
    }
  };
  const onSubmit = (e) => {
    const f = e.target.closest('[data-form="name"]');
    if (!f) return;
    e.preventDefault();
    const input = f.querySelector('input');
    const name = cleanName(input.value);
    if (!ctx.ui.me) ctx.ui.me = {};
    const before = ctx.store.state.player.name;
    if (name) ctx.store.savePlayer({ name });
    const after = ctx.store.state.player.name || '';
    input.value = after;
    // the league keeps the old name when nothing visible is left (e.g. only symbols)
    const ok = !!name && (after !== before || after === name);
    ctx.ui.me.savedAt = Date.now();
    ctx.ui.me.nameNote = ok ? 'saved' : 'name_empty';
    ctx.rerender();
    clearTimeout(ctx.ui.me.timer);
    ctx.ui.me.timer = setTimeout(() => ctx.rerender(), SAVED_MS + 50);
  };
  root.addEventListener('click', onClick);
  root.addEventListener('submit', onSubmit);
  return () => {
    root.removeEventListener('click', onClick);
    root.removeEventListener('submit', onSubmit);
  };
}
