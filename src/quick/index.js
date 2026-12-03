// KartCoin quick race overlay + one-thumb controls (SITE.md "Quick race"). Browser only.
// main.js owns the race; this module owns the quick-race screens on top of the game's HUD:
//   start card (tap = full screen + audio + GO; first time with the 1-screen tutorial),
//   one-thumb steering (touch / hold the left or right half of the screen), big translucent
//   LEFT / RIGHT hints that fade 3 s after GO, the round ⚡ button (item, else hero skill),
//   (the HUD keeps its small reset button), the result card (score, place, time, +points to the team, AGAIN /
//   SHARE / BACK TO SITE, honest league save state), the iPhone "Add to Home Screen" hint.
//
//   createQuick({root, params, getLang, setLang, hooks}) -> {
//     showStart({livery, opts, trackName}), getInput(uiInput), update(snap), event(e),
//     raceStarted(), showResult(r), setSubmit(state, error), hideResult(), toast(text),
//     coins, isStartShown, isResultShown, dispose()
//   }
//   hooks: { onStart(), onAgain(), onBack() }

import './quick.css';
import { HEROES, trackInfo } from '../ui/roster.js';
import { heroFace, trackArt } from '../ui/art.js';
import { ITEM_ICONS, SKILL_ICONS } from '../ui/icons.js';
import { skillById, skillForHero, skillText } from '../ui/skills.js';
import { formatTime } from '../ui/format.js';
import { t as gameT, ordinal } from '../ui/i18n.js';
import { haptic } from '../ui/telegram.js';
import { COUNTDOWN_TICKS } from '../sim/constants.js';
import { qt } from './strings.js';
import { createCoinCounter, shareLink } from './params.js';
import { msToNextDay } from '../kc/daily.js';
import { goFullscreen, wantsIosHint, dismissIosHint, isFullscreen, canFullscreen } from './fullscreen.js';

const K_TUTORIAL = 'kc.quickTutorial';
const HINT_FADE_TICKS = 3 * 60; // hints fade 3 s after GO
const lsGet = (k) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k, v) => {
  try {
    localStorage.setItem(k, v);
  } catch {}
};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const p = (v) => String(v).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor(s / 60) % 60)}:${p(s % 60)}`;
};
const fmtInt = (n) => String(Math.max(0, Math.round(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

const CHEVRON_L = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M38 10L16 32l22 22" /><path d="M54 10L32 32l22 22" opacity=".55"/></svg>';
const CHEVRON_R = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M26 10l22 22-22 22" /><path d="M10 10l22 22-22 22" opacity=".55"/></svg>';
const BOLT = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 1.5L4 13.6h6.6L9.3 22.5 20 9.8h-6.9z"/></svg>';
const AGAIN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.34-5.66" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><path d="M21 3v6h-6z" fill="currentColor"/></svg>';
const SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M7 8l5-5 5 5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';
const HOME_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" fill="currentColor"/></svg>';
const TROPHY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10v3h3v2a5 5 0 0 1-4.6 5A5 5 0 0 1 13 15.7V18h3v3H8v-3h3v-2.3A5 5 0 0 1 8.6 13 5 5 0 0 1 4 8V6h3zm0 5V8H6a3 3 0 0 0 1 2.2zm10 0v2.2A3 3 0 0 0 18 8z" fill="currentColor"/></svg>';
const CLOCK = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="8" fill="none" stroke="currentColor" stroke-width="2.6"/><path d="M12 9v4l3 2M9 2h6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>';
const COIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="#ffc83d" stroke="#1b1030" stroke-width="2"/><circle cx="12" cy="12" r="5.5" fill="none" stroke="#b9791a" stroke-width="1.6"/></svg>';
// tutorial picture: a landscape phone, left / right halves with a thumb dot each
const TUT_ART = `<svg class="kcq-tut-art" viewBox="0 0 220 120" aria-hidden="true">
  <rect x="6" y="6" width="208" height="108" rx="18" fill="#16171b" stroke="#fff" stroke-width="4"/>
  <rect x="16" y="16" width="93" height="88" rx="8" fill="#ffb21e" fill-opacity=".22"/>
  <rect x="111" y="16" width="93" height="88" rx="8" fill="#3aa8ff" fill-opacity=".22"/>
  <path d="M60 40L42 60l18 20" fill="none" stroke="#ffb21e" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
  <path d="M160 40l18 20-18 20" fill="none" stroke="#3aa8ff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>
  <circle class="kcq-tut-tap l" cx="78" cy="78" r="11" fill="#fff" fill-opacity=".9"/>
  <circle class="kcq-tut-tap r" cx="142" cy="78" r="11" fill="#fff" fill-opacity=".9"/>
  <circle cx="186" cy="92" r="9" fill="#ffd23f" stroke="#1b1030" stroke-width="2.5"/>
</svg>`;

export function createQuick({ root, params = {}, getLang = () => 'ka', setLang = null, hooks = {} }) {
  const coins = createCoinCounter(0);
  const el = document.createElement('div');
  el.className = 'kcq';
  el.dataset.state = 'boot';
  el.innerHTML = TEMPLATE;
  root.append(el);
  document.documentElement.classList.add('kc-quick');
  const $ = (r) => el.querySelector(`[data-q="${r}"]`);
  const R = {
    zoneL: $('zoneL'),
    zoneR: $('zoneR'),
    hints: $('hints'),
    bolt: $('bolt'),
    boltIcon: $('boltIcon'),
    boltRing: $('boltRing'),
    boltTag: $('boltTag'),
    start: $('start'),
    result: $('result'),
    toast: $('toast'),
  };
  const L = () => getLang();
  const tr = (k, v) => qt(L(), k, v);
  const applyTexts = () => {
    for (const n of el.querySelectorAll('[data-qt]')) n.textContent = tr(n.dataset.qt);
  };
  applyTexts();

  // ------------------------------------------------------------ one-thumb input
  const pointers = new Map(); // pointerId -> 'left' | 'right' (latest press wins)
  const order = [];
  let keyBolt = false;
  const queued = { item: false, skill: false, reset: false };
  let active = false; // steering live (racing screen, no card)
  let me = null; // last player kart snapshot
  let lastPhase = null;

  const sideOf = (x) => (x < (window.innerWidth || 1) / 2 ? 'left' : 'right');
  const ignoreTarget = (t) => !!t?.closest?.('button, a, input, .kcq-card, .be-pause, [data-a]');
  function steerState() {
    for (let i = order.length - 1; i >= 0; i--) {
      const s = pointers.get(order[i]);
      if (s) return s;
    }
    return null;
  }
  function paintZones() {
    const s = steerState();
    R.zoneL.classList.toggle('is-down', s === 'left');
    R.zoneR.classList.toggle('is-down', s === 'right');
  }
  const onDown = (e) => {
    if (!active || ignoreTarget(e.target)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault?.();
    pointers.set(e.pointerId, sideOf(e.clientX));
    order.push(e.pointerId);
    paintZones();
  };
  const onMove = (e) => {
    if (!pointers.has(e.pointerId)) return;
    const s = sideOf(e.clientX);
    if (s !== pointers.get(e.pointerId)) {
      pointers.set(e.pointerId, s);
      paintZones();
    }
  };
  const onUp = (e) => {
    if (!pointers.delete(e.pointerId)) return;
    const i = order.indexOf(e.pointerId);
    if (i >= 0) order.splice(i, 1);
    paintZones();
  };
  const releaseAll = () => {
    pointers.clear();
    order.length = 0;
    paintZones();
  };
  window.addEventListener('pointerdown', onDown, { passive: false });
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  window.addEventListener('blur', releaseAll);

  // ⚡: the held item first, else the hero skill (decided from the latest snapshot)
  // the sim ignores item / skill while the kart hangs under the reset parachute, spins or has
  // finished (src/sim/race.js, skills.js canUseSkill): no "fired" feedback then
  const boltBlocked = () => !!me && ((me.resetTicks | 0) > 0 || (me.spinTicks | 0) > 0 || !!me.finished);
  function fireBolt() {
    if (!active) return;
    if (boltBlocked()) {
      R.bolt.classList.remove('is-fire', 'is-nope');
      restart(R.bolt, 'is-nope');
      haptic('light');
      return;
    }
    const hasItem = !!(me && me.item);
    if (hasItem) queued.item = true;
    else queued.skill = true;
    const ok = hasItem ? (me.itemCooldown | 0) === 0 : !!(me && me.skillReady && !(me.skillTicks > 0));
    R.bolt.classList.remove('is-fire', 'is-nope');
    restart(R.bolt, ok ? 'is-fire' : 'is-nope');
    haptic(ok ? 'medium' : 'light');
  }
  // the press animation ends -> back to the ready pulse
  R.bolt.addEventListener('animationend', () => R.bolt.classList.remove('is-fire', 'is-nope'));
  R.bolt.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    fireBolt();
  });
  const onKey = (e) => {
    if (!active || e.repeat) return;
    if (e.code === 'Space' || e.code === 'KeyE' || e.code === 'Enter') {
      e.preventDefault();
      keyBolt = true;
      fireBolt();
    }
  };
  window.addEventListener('keydown', onKey);

  /** Merge the one-thumb input with the game's keyboard input; always auto-gas. */
  function getInput(u = {}) {
    const s = active ? steerState() : null;
    const out = {
      left: s === 'left' || (!s && !!u.left),
      right: s === 'right' || (!s && !!u.right),
      gas: !u.brake,
      brake: !!u.brake,
      useItem: queued.item || (!keyBolt && !!u.useItem),
      useSkill: queued.skill || (!keyBolt && !!u.useSkill),
      lookBack: !!u.lookBack,
      reset: queued.reset || !!u.reset,
    };
    queued.item = queued.skill = queued.reset = false;
    keyBolt = false;
    return out;
  }

  // ------------------------------------------------------------ helpers
  function restart(node, cls) {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  }
  let toastTimer = 0;
  function toast(text) {
    R.toast.textContent = text;
    restart(R.toast, 'is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => R.toast.classList.remove('is-on'), 2200);
  }
  function setState(s) {
    el.dataset.state = s;
    active = s === 'race';
    if (!active) releaseAll();
  }

  // ------------------------------------------------------------ start card
  let startInfo = null;
  let starting = false;
  function heroRec(id) {
    return HEROES.find((h) => h.id === id) || HEROES[0];
  }
  function renderStart() {
    if (!startInfo) return;
    const { livery, opts } = startInfo;
    const h = heroRec(livery.character);
    const tk = trackInfo(L(), opts.trackId);
    const firstTime = !lsGet(K_TUTORIAL);
    const ios = wantsIosHint();
    const lang = L();
    const sk = skillForHero(h.id);
    el.style.setProperty('--team', livery.color || '#ffb21e');
    R.start.innerHTML = `
      <div class="kcq-card kcq-startcard ${firstTime ? 'has-tut' : ''}">
        <div class="kcq-langsw" role="group">
          <button data-qa="lang" data-v="ka" class="${lang === 'ka' ? 'is-on' : ''}">ქარ</button><button data-qa="lang" data-v="en" class="${lang === 'en' ? 'is-on' : ''}">EN</button>
        </div>
        <div class="kcq-start-top">
          <span class="kcq-face" style="--c:${esc(livery.color)}">${heroFace(h, 'kcq-face-svg')}</span>
          <div class="kcq-start-txt">
            <small class="kcq-kicker">${esc(opts.daily ? tr('daily_race') : tr('quick_race'))} · ${esc(tr('one_lap'))}</small>
            <h2 class="kcq-title">${esc(tk.name)}</h2>
            ${opts.daily ? `<p class="kcq-sub">${esc(tr('same_for_all'))} · <span class="kcq-ends">${CLOCK}<b data-q="ends">${esc(clock(msToNextDay()))}</b></span></p>` : ''}
            <p class="kcq-team">${esc(tr('your_team'))}: <b class="kcq-ticker">${esc(h.ticker)}</b> <span>${esc(h.name)}</span></p>
            <p class="kcq-skill"><span class="kcq-skill-ic">${SKILL_ICONS[sk.icon] || ''}</span>${esc(skillText(lang, sk).name)}</p>
          </div>
          <span class="kcq-trackart">${trackArt(tk.theme, 'kcq-trackart-svg')}</span>
        </div>
        ${firstTime ? `
        <div class="kcq-tut">
          ${TUT_ART}
          <ul>
            <li><i class="l"></i>${esc(tr('tut_left'))}</li>
            <li><i class="r"></i>${esc(tr('tut_right'))}</li>
            <li><i class="a"></i>${esc(tr('tut_auto'))}</li>
            <li><i class="b"></i>${esc(tr('tut_bolt'))}</li>
          </ul>
        </div>` : ''}
        ${ios ? `<div class="kcq-ios"><i>${SHARE_ICON}</i><span>${esc(tr('ios_hint'))}</span><button data-qa="iosClose" aria-label="${esc(tr('dismiss'))}">×</button></div>` : ''}
        <button class="kcq-btn kcq-btn-go" data-qa="go"><span>${esc(firstTime ? tr('tut_ok') : tr('tap_to_race'))}</span><i>▶</i></button>
      </div>`;
  }
  // the daily race countdown on the start card (ends at UTC midnight)
  let endsTimer = 0;
  function tickEnds() {
    const n = R.start.querySelector('[data-q="ends"]');
    if (n) n.textContent = clock(msToNextDay());
    if (el.dataset.state !== 'start') clearInterval(endsTimer);
  }
  function showStart(info) {
    startInfo = info;
    starting = false;
    renderStart();
    setState('start');
    R.hints.classList.remove('is-gone');
    clearInterval(endsTimer);
    endsTimer = setInterval(tickEnds, 1000);
  }
  async function begin() {
    if (starting || el.dataset.state !== 'start') return;
    starting = true;
    lsSet(K_TUTORIAL, '1');
    goFullscreen().catch(() => {});
    setState('race');
    hooks.onStart?.();
  }
  R.start.addEventListener('click', (e) => {
    const b = e.target.closest('[data-qa]');
    if (b?.dataset.qa === 'lang') {
      setLang?.(b.dataset.v);
      renderStart();
      return;
    }
    if (b?.dataset.qa === 'iosClose') {
      dismissIosHint();
      b.closest('.kcq-ios')?.remove();
      return;
    }
    begin();
  });

  // ------------------------------------------------------------ race HUD extras
  let boltKind = '';
  let boltRing = '';
  function updateBolt() {
    if (!me) return;
    let kind = 'none';
    let icon = BOLT;
    let ring = 0;
    let ready = false;
    if (me.item) {
      kind = 'item:' + me.item;
      icon = ITEM_ICONS[me.item] || BOLT;
      ready = (me.itemCooldown | 0) === 0 && !(me.spinTicks > 0);
      ring = ready ? 100 : 40;
    } else {
      const sk = skillById(me.skill) || skillForHero(me.hero);
      kind = 'skill:' + sk.id;
      icon = SKILL_ICONS[sk.icon] || BOLT;
      const activeSk = (me.skillTicks | 0) > 0;
      ready = !activeSk && !!me.skillReady;
      ring = activeSk ? 100 : Math.round(Math.max(0, Math.min(1, me.skillCharge01 || 0)) * 100);
    }
    const racing = lastPhase === 'racing' && !me.finished && !boltBlocked();
    if (kind !== boltKind) {
      boltKind = kind;
      R.boltIcon.innerHTML = icon;
      R.bolt.dataset.kind = kind.split(':')[0];
      R.boltTag.textContent = me.item ? gameT(L(), 'item_' + me.item) : skillText(L(), skillById(me.skill) || skillForHero(me.hero)).name;
    }
    const rs = `${ring} ${ready && racing ? 1 : 0}`;
    if (rs !== boltRing) {
      boltRing = rs;
      R.boltRing.setAttribute('stroke-dasharray', `${ring} 100`);
      R.bolt.classList.toggle('is-ready', ready && racing);
    }
  }
  function update(snap, playerId = 0) {
    const k = snap?.karts?.[playerId];
    if (!k) return;
    me = k;
    lastPhase = snap.phase;
    updateBolt();
    // steering hints: on through the countdown, fade 3 s after GO
    const gone = snap.phase === 'finished' || (snap.phase === 'racing' && snap.tick - COUNTDOWN_TICKS > HINT_FADE_TICKS) || !!k.finished;
    R.hints.classList.toggle('is-gone', gone);
  }
  function raceStarted() {
    coins.reset();
    me = null;
    boltKind = '';
    boltRing = '';
    hideResult();
    el.classList.remove('is-paused');
    setState('race');
    R.hints.classList.remove('is-gone');
  }

  // ------------------------------------------------------------ result card
  let res = null;
  let countRaf = 0;
  function showResult(r) {
    res = { ...r, submit: r.submit || 'saving' };
    setState('result');
    renderResult(true);
    haptic(r.place <= 3 && r.finished ? 'success' : 'warning');
  }
  function hideResult() {
    cancelAnimationFrame(countRaf);
    res = null;
    R.result.innerHTML = '';
  }
  function submitLine() {
    if (!res) return '';
    const st = res.submit;
    const txt = st === 'saved' ? tr('saved') : st === 'offline' ? tr('offline') : st === 'error' ? tr('not_saved', { why: res.submitError || '?' }) : tr('saving');
    return `<span class="kcq-save is-${esc(st)}"><i></i>${esc(txt)}</span>`;
  }
  // "+N points to TEAM" only once the league confirmed it (honest labels): pending while saving,
  // grey "not counted" when offline / refused / did not finish
  function pointsChip() {
    if (!res) return '';
    const v = { n: fmtInt(res.score), team: res.team };
    const st = res.submit;
    if (!res.finished || st === 'offline' || st === 'error') return `<div class="kcq-points is-not" data-q="points">${esc(tr('points_not', v))}</div>`;
    if (st === 'saved') return `<div class="kcq-points is-saved" data-q="points">${esc(tr('points_to', v))} ✓</div>`;
    return `<div class="kcq-points is-pending" data-q="points">${esc(tr('points_pending', v))}</div>`;
  }
  function renderResult(animate) {
    if (!res) return;
    const h = heroRec(res.livery.character);
    const lang = L();
    const place = res.place;
    R.result.innerHTML = `
      <div class="kcq-card kcq-rescard p${Math.min(4, place)} ${res.finished ? '' : 'is-dnf'}">
        <div class="kcq-res-l">
          <div class="kcq-res-head">
            <span class="kcq-face sm" style="--c:${esc(res.livery.color)}">${heroFace(h, 'kcq-face-svg')}</span>
            <span class="kcq-res-kicker"><b class="kcq-ticker">${esc(res.team)}</b><small>${esc(res.daily ? tr('daily_race') : tr('quick_race'))} · ${esc(res.trackName)}</small></span>
          </div>
          <div class="kcq-headline">${esc(headline(lang, place, res.finished))}</div>
          <div class="kcq-score"><b data-q="score">${animate ? '0' : fmtInt(res.score)}</b><small>${esc(tr('score'))}</small></div>
          ${pointsChip()}
          ${res.best ? `<div class="kcq-best ${res.newBest ? 'is-new' : ''}">${esc(res.newBest ? tr('new_best') : tr('best_today', { n: fmtInt(res.best) }))}</div>` : ''}
        </div>
        <div class="kcq-res-r">
          <div class="kcq-stats">
            <div class="kcq-stat kcq-stat-place"><i>${TROPHY}</i><b>${res.finished ? esc(String(place)) : '–'}<em>/8</em></b><small>${esc(res.finished ? tr('place') : tr('dnf'))}</small></div>
            <div class="kcq-stat"><i>${CLOCK}</i><b>${esc(res.finished ? formatTime(res.finishTicks) : '--:--')}</b><small>${esc(tr('time'))}</small></div>
            <div class="kcq-stat"><i>${COIN}</i><b>${esc(String(res.coins))}</b><small>${esc(tr('coins'))}</small></div>
          </div>
          <div class="kcq-saveline" data-q="save">${submitLine()}</div>
          <div class="kcq-btns">
            <button class="kcq-btn kcq-btn-go" data-qa="again"><i>${AGAIN_ICON}</i><span>${esc(tr('again'))}</span></button>
            <button class="kcq-btn kcq-btn-2" data-qa="share"><i>${SHARE_ICON}</i><span>${esc(tr('share'))}</span></button>
            <button class="kcq-btn kcq-btn-3" data-qa="back"><i>${HOME_ICON}</i><span>${esc(params.fromSite ? tr('back_site') : tr('home'))}</span></button>
          </div>
          <small class="kcq-foot">${esc(tr('not_advice'))}</small>
        </div>
      </div>`;
    if (animate) {
      countUp(R.result.querySelector('[data-q="score"]'), res.score);
      if (res.finished && place <= 3) confetti(place);
    }
  }
  function headline(lang, place, finished) {
    if (!finished) return tr('dnf');
    if (place === 1) return tr('win');
    return tr(place <= 3 ? 'podium' : 'finished', { ord: ordinal(lang, place) });
  }
  const CONFETTI = ['#ffd23f', '#ff7a00', '#16c784', '#3aa8ff', '#ff5ab4', '#ffffff'];
  function confetti(place) {
    const box = document.createElement('div');
    box.className = 'kcq-confetti';
    const n = place === 1 ? 46 : 28;
    let html = '';
    for (let i = 0; i < n; i++) {
      const x = Math.round(Math.random() * 100);
      const d = (Math.random() * 0.6).toFixed(2);
      const t = (1.6 + Math.random() * 1.2).toFixed(2);
      const r = Math.round(Math.random() * 360);
      const dx = Math.round((Math.random() - 0.5) * 120);
      const c = CONFETTI[i % CONFETTI.length];
      html += `<i style="left:${x}%;--d:${d}s;--t:${t}s;--r:${r}deg;--dx:${dx}px;--c:${c}"></i>`;
    }
    box.innerHTML = html;
    R.result.append(box);
    setTimeout(() => box.remove(), 3400);
  }
  function countUp(node, target) {
    cancelAnimationFrame(countRaf);
    if (!node) return;
    const t0 = performance.now();
    const dur = 900;
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      const e = 1 - Math.pow(1 - p, 3);
      node.textContent = fmtInt(target * e);
      if (p < 1) countRaf = requestAnimationFrame(tick);
      else restart(node.parentElement, 'is-pop');
    };
    countRaf = requestAnimationFrame(tick);
  }
  function setSubmit(state, error = '') {
    if (!res) return;
    res.submit = state;
    res.submitError = error;
    const box = R.result.querySelector('[data-q="save"]');
    if (box) box.innerHTML = submitLine();
    const chip = R.result.querySelector('[data-q="points"]');
    if (chip) chip.outerHTML = pointsChip();
  }
  R.result.addEventListener('click', (e) => {
    const b = e.target.closest('[data-qa]');
    if (!b || !res) return;
    haptic('select');
    if (b.dataset.qa === 'again') {
      // a back gesture often leaves full screen mid-race: ask again (this is a user gesture)
      if (!isFullscreen() && canFullscreen()) goFullscreen().catch(() => {});
      hooks.onAgain?.();
    }
    else if (b.dataset.qa === 'share') share();
    else if (b.dataset.qa === 'back') hooks.onBack?.();
  });

  async function share() {
    if (!res) return;
    const url = shareLink(location.href, { team: res.team, daily: !!res.daily });
    const text = tr(res.daily ? 'share_text' : 'share_text_quick', { score: fmtInt(res.score), team: res.team });
    const tg = window.Telegram?.WebApp;
    try {
      if (tg && tg.initData && tg.openTelegramLink) {
        tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`);
        return;
      }
    } catch {}
    try {
      if (navigator.share) {
        await navigator.share({ title: 'KartCoin Race', text, url });
        return;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return; // the user closed the share sheet
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      toast(tr('copied'));
    } catch {
      window.prompt?.(tr('share'), `${text} ${url}`);
    }
  }

  function setLangRefresh() {
    applyTexts();
    if (el.dataset.state === 'start') renderStart();
    if (res) renderResult(false);
    boltKind = '';
    updateBolt();
  }

  return {
    showStart,
    begin,
    getInput,
    update,
    event: (e) => coins.event(e),
    raceStarted,
    showResult,
    setSubmit,
    hideResult,
    setPaused: (on) => el.classList.toggle('is-paused', !!on),
    toast,
    tr,
    refreshLang: setLangRefresh,
    get coins() {
      return coins.count;
    },
    get state() {
      return el.dataset.state;
    },
    get steer() {
      return steerState();
    },
    dispose() {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', releaseAll);
      window.removeEventListener('keydown', onKey);
      el.remove();
      document.documentElement.classList.remove('kc-quick');
    },
  };
}

const TEMPLATE = /* html */ `
<div class="kcq-hints" data-q="hints">
  <div class="kcq-zone kcq-zone-l" data-q="zoneL"><div class="kcq-hint">${CHEVRON_L}<b data-qt="hint_left"></b></div></div>
  <div class="kcq-zone kcq-zone-r" data-q="zoneR"><div class="kcq-hint">${CHEVRON_R}<b data-qt="hint_right"></b></div></div>
</div>
<button class="kcq-bolt" data-q="bolt" data-kind="none" aria-label="item / skill">
  <svg class="kcq-bolt-ring" viewBox="0 0 100 100" aria-hidden="true"><circle class="bg" cx="50" cy="50" r="46"/><circle class="fg" cx="50" cy="50" r="46" pathLength="100" data-q="boltRing" stroke-dasharray="0 100"/></svg>
  <span class="kcq-bolt-icon" data-q="boltIcon">${BOLT}</span>
  <span class="kcq-bolt-badge">${BOLT}</span>
  <span class="kcq-bolt-tag" data-q="boltTag"></span>
</button>
<div class="kcq-layer kcq-start" data-q="start"></div>
<div class="kcq-layer kcq-result" data-q="result"></div>
<div class="kcq-toast" data-q="toast"></div>
`;

