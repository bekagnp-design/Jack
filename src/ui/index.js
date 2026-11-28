// UI (DOM overlay): title menu, garage, settings, leaderboard (stub), HUD with touch
// controls, countdown / toasts / wrong-way / final-lap, minimap, pause, results,
// rotate-device prompt, Telegram WebApp integration. Georgian + English.
//
// CONTRACT (ARCHITECTURE.md "UI contract"), plus optional extras:
//   createUI(root, handlers) -> {
//     showMenu(), showGarage(), showHud(), hideAll(),
//     updateHud(snapshot, playerId),        // call once per rendered frame
//     showResults(result),                  // RaceResult from sim/race.js makeResult
//     getInput() -> {left, right, useItem, lookBack}  // polled once per sim tick; useItem = edge, lookBack = held
//     getLivery(), setLivery(l),
//     // extras
//     showSettings(), showLeaderboard(),
//     setTrack(track)        // enables the minimap + heading-based wrong-way warning
//     event(e, playerId)     // forward EVERY sim event (haptics/flash). If never called,
//                            // updateHud() reads snapshot.events (last tick only).
//     setPreview(fn)         // garage 3D preview hook, see handlers.preview
//     getSettings(), setLanguage('ka'|'en'), getLanguage(), toast(text), haptic(kind), dispose()
//     showTracks(), getTrackId(), setTrackId(id)   // track select (lake | moon | city)
//   }
//   handlers: { onStart(livery, trackId), onRestart(), onMenu(), onToggleMusic(on), onToggleSfx(on),
//     onQuality?(level), onLanguage?(lang), onPause?(paused), onLiveryChange?(livery),
//     onTrackChange?(trackId), track?,
//     preview?(hostElement, livery) -> {update(livery), dispose()} | void }
//   livery = garage selection {character, body, color, coin, number} (roster.js
//   sanitizeSelection); persisted in localStorage 'be.livery', the track in 'be.track'.
//   Flow: menu RACE -> track select -> race; garage (driver carousel / kart body / paint)
//   -> NEXT -> track select. If no preview is given (or it throws / returns nothing), a flat
//   2D hero + kart card is shown instead.

import './ui.css';
import { COINS } from '../sim/liveries.js';
import { sampleAt } from '../sim/track.js';
import { t, ordinal, detectLang } from './i18n.js';
import {
  GARAGE_COLORS,
  formatTime,
  raceClockTicks,
  finishToRaceTicks,
  countdownLabel,
  sanitizeSettings,
  wrapNumber,
  leaderboardStub,
  createWrongWay,
} from './format.js';
import { ITEM_ICONS, FLAME_LOGO, LOOKBACK_ICON, coinSticker, kartCard } from './icons.js';
import { ITEM_COOLDOWN_TICKS } from '../sim/constants.js';
import { initTelegram, haptic as rawHaptic, tgLanguageCode, tgUserName } from './telegram.js';
import { createControls } from './controls.js';
import { createMinimap } from './minimap.js';
import {
  HEROES, HERO_IDS, BODIES, TRACK_LIST, heroInfo, bodyInfo, trackInfo, sanitizeSelection, sanitizeTrackId, stepIndex,
} from './roster.js';
import { heroFace, bodyIcon, trackArt, garageFallback } from './art.js';

const K_LIVERY = 'be.livery';
const K_SETTINGS = 'be.settings';
const K_STATS = 'be.stats';
const K_TRACK = 'be.track';
const K_BEST = (id) => `be.best.${id}`; // written by main.js (best finish per track)
const GARAGE_TABS = ['hero', 'kart', 'paint'];
const ITEM_ORDER = ['rocket', 'oil', 'turbo', 'shield', 'bomb'];
const SPEED_MAX_KMH = 120;

const load = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null');
  } catch {
    return null;
  }
};
const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};

export function createUI(root, handlers = {}) {
  let settings = sanitizeSettings(load(K_SETTINGS));
  let livery = sanitizeSelection(load(K_LIVERY));
  let trackId = sanitizeTrackId(load(K_TRACK));
  let garageTab = 'hero';
  let tracksBack = 'menu';
  let stats = { races: 0, wins: 0, bestTicks: 0, bestLapTicks: 0, ...(load(K_STATS) || {}) };
  let lang = detectLang({
    saved: settings.lang,
    tgLanguageCode: tgLanguageCode(),
    navigatorLanguage: typeof navigator !== 'undefined' ? navigator.language : null,
  });
  let previewFn = handlers.preview || null;
  let previewInst = null;
  let track = handlers.track || null;
  let screen = null; // 'menu' | 'garage' | 'tracks' | 'settings' | 'leaderboard' | 'hud' | 'results' | null
  let lastResult = null;
  let paused = false;
  let externalEvents = false;

  const tgc = initTelegram(document.documentElement);
  const tr = (key, vars) => t(lang, key, vars);
  const haptic = (kind) => settings.haptics && rawHaptic(kind);

  // ---------------------------------------------------------------- DOM
  const wrap = document.createElement('div');
  wrap.className = 'be-ui';
  wrap.innerHTML = TEMPLATE;
  root.append(wrap);
  const $ = (r) => wrap.querySelector(`[data-r="${r}"]`);
  const screens = {
    menu: $('menu'),
    garage: $('garage'),
    tracks: $('tracks'),
    settings: $('settings'),
    leaderboard: $('leaderboard'),
    hud: $('hud'),
    results: $('results'),
  };
  $('flame').innerHTML = FLAME_LOGO;

  const textCache = new WeakMap();
  const setText = (node, v) => {
    v = String(v);
    if (textCache.get(node) !== v) {
      textCache.set(node, v);
      node.textContent = v;
    }
  };

  // ------------------------------------------------------------ i18n
  function applyLang() {
    document.documentElement.lang = lang;
    wrap.dataset.lang = lang;
    for (const n of wrap.querySelectorAll('[data-t]')) n.textContent = tr(n.dataset.t);
    for (const n of wrap.querySelectorAll('[data-lang-btn]')) n.classList.toggle('is-on', n.dataset.langBtn === lang);
    renderItemName();
    if (screen === 'leaderboard') renderLeaderboard();
    if (screen === 'results' && lastResult) renderResults(lastResult);
    if (screen === 'garage') renderGarage();
    if (screen === 'tracks') renderTracks();
  }
  function setLanguage(l) {
    if (l !== 'ka' && l !== 'en') return;
    lang = l;
    settings.lang = l;
    save(K_SETTINGS, settings);
    applyLang();
    handlers.onLanguage?.(l);
  }

  // --------------------------------------------------------- screens
  function show(name) {
    if (screen === 'garage' && name !== 'garage') closePreview();
    screen = name;
    for (const [k, el] of Object.entries(screens)) el.classList.toggle('is-on', k === name);
    wrap.dataset.screen = name || 'none';
    const back = { garage: showMenu, tracks: () => tracksBackFn(), settings: showMenu, leaderboard: showMenu, results: () => handlers.onMenu ? handlers.onMenu() : showMenu() }[name];
    tgc.setBack(back || null);
    if (name !== 'hud') {
      controls.reset();
      setPausedOverlay(false);
    }
  }
  function showMenu() {
    show('menu');
  }
  function showGarage() {
    show('garage');
    renderGarage();
    openPreview();
  }
  function showTracks(from) {
    tracksBack = from === 'garage' ? 'garage' : 'menu';
    show('tracks');
    renderTracks();
  }
  function tracksBackFn() {
    if (tracksBack === 'garage') showGarage();
    else showMenu();
  }
  function showSettings() {
    show('settings');
    renderSettings();
  }
  function showLeaderboard() {
    show('leaderboard');
    renderLeaderboard();
  }
  function showHud() {
    show('hud');
    resetHudState();
  }
  function hideAll() {
    show(null);
  }

  // ----------------------------------------------------------- menu / actions
  const actions = {
    play: () => showTracks(screen === 'garage' ? 'garage' : 'menu'),
    start: () => {
      tgc.requestBrowserFullscreen();
      handlers.onStart?.({ ...livery }, trackId);
    },
    track: (el) => {
      const same = el.dataset.v === trackId;
      setTrackId(el.dataset.v);
      if (same) actions.start();
    },
    tracksBack: () => tracksBackFn(),
    garage: showGarage,
    tab: (el) => setTab(el.dataset.v),
    hero: (el) => pickHero(el.dataset.v),
    heroStep: (el) => stepHero(Number(el.dataset.d) || 1),
    body: (el) => updateLivery({ body: el.dataset.v }),
    settings: showSettings,
    leaderboard: showLeaderboard,
    back: showMenu,
    lang: (el) => setLanguage(el.dataset.langBtn),
    langToggle: () => setLanguage(lang === 'ka' ? 'en' : 'ka'),
    color: (el) => updateLivery({ color: el.dataset.v }),
    coin: (el) => updateLivery({ coin: el.dataset.v }),
    toggle: (el) => {
      const k = el.dataset.k;
      settings[k] = !settings[k];
      save(K_SETTINGS, settings);
      if (k === 'music') handlers.onToggleMusic?.(settings.music);
      if (k === 'sfx') handlers.onToggleSfx?.(settings.sfx);
      if (k === 'haptics' && settings.haptics) rawHaptic('medium');
      renderSettings();
    },
    quality: (el) => {
      settings.quality = el.dataset.v;
      save(K_SETTINGS, settings);
      handlers.onQuality?.(settings.quality);
      renderSettings();
    },
    controls: (el) => {
      settings.controls = el.dataset.v;
      save(K_SETTINGS, settings);
      renderSettings();
      applyControlsLayout();
    },
    pause: () => setPaused(!paused),
    resume: () => setPaused(false),
    retry: () => {
      setPausedOverlay(false);
      handlers.onRestart?.();
    },
    menu: () => {
      setPausedOverlay(false);
      if (handlers.onMenu) handlers.onMenu();
      else showMenu();
    },
    resultsGarage: () => showGarage(),
  };
  wrap.addEventListener('click', (e) => {
    const el = e.target.closest('[data-a]');
    if (!el || !wrap.contains(el)) return;
    const fn = actions[el.dataset.a];
    if (fn) {
      haptic('select');
      fn(el);
    }
  });

  // --------------------------------------------------------- garage
  const colorsEl = $('colors');
  colorsEl.innerHTML = GARAGE_COLORS.map(
    (c) => `<button class="be-swatch" data-a="color" data-v="${c}" style="--c:${c}" aria-label="${c}"></button>`
  ).join('');
  const coinsEl = $('coins');
  coinsEl.innerHTML = COINS.map(
    (c) => `<button class="be-coinbtn" data-a="coin" data-v="${c.id}" aria-label="${c.name}">${coinSticker(c.id)}</button>`
  ).join('');
  const heroStrip = $('heroStrip');
  heroStrip.innerHTML = HEROES.map(
    (h) => `<button class="be-chip" data-a="hero" data-v="${h.id}" style="--hc:${h.colors.main};--hc2:${h.colors.accent}"
      aria-label="${escapeHtml(h.name)}">${heroFace(h, 'be-face')}<b>${escapeHtml(h.ticker)}</b></button>`
  ).join('');
  const bodiesEl = $('bodies');
  const tracksEl = $('trackCards');

  function updateLivery(patch, { silent } = {}) {
    const prev = livery;
    livery = sanitizeSelection({ ...livery, ...patch });
    save(K_LIVERY, livery);
    if (!silent) handlers.onLiveryChange?.({ ...livery });
    if (screen === 'garage') renderGarage(prev);
  }
  function pickHero(id) {
    updateLivery({ character: id });
  }
  function stepHero(d) {
    const i = HERO_IDS.indexOf(livery.character);
    heroDir = d < 0 ? 'l' : 'r';
    pickHero(HERO_IDS[stepIndex(i < 0 ? 0 : i, d, HERO_IDS.length)]);
  }
  let heroDir = 'r';
  function setTab(tab) {
    if (!GARAGE_TABS.includes(tab)) return;
    garageTab = tab;
    renderGarage();
  }

  function renderGarage(prev) {
    const g = screens.garage;
    g.dataset.tab = garageTab;
    for (const b of wrap.querySelectorAll('[data-a="tab"]')) b.classList.toggle('is-on', b.dataset.v === garageTab);
    const hero = heroInfo(lang, livery.character);
    const heroRec = HEROES[hero.index];
    const body = bodyInfo(lang, livery.body);

    // driver carousel
    const card = $('heroCard');
    card.style.setProperty('--hc', hero.colors.main);
    card.style.setProperty('--hc2', hero.colors.accent);
    card.style.setProperty('--hc3', hero.colors.second);
    if (card.dataset.id !== hero.id) {
      card.dataset.id = hero.id;
      $('heroFace').innerHTML = heroFace(heroRec, 'be-face');
      if (prev) restartAnim(card, heroDir === 'l' ? 'is-in-l' : 'is-in-r');
      const chip = heroStrip.querySelector(`[data-v="${hero.id}"]`);
      if (chip && heroStrip.scrollTo) {
        const left = chip.offsetLeft - (heroStrip.clientWidth - chip.offsetWidth) / 2;
        heroStrip.scrollTo({ left, behavior: prev ? 'smooth' : 'auto' });
      }
    }
    setText($('heroName'), hero.name);
    setText($('heroTicker'), hero.ticker);
    setText($('heroLine'), hero.personality);
    setText($('heroTaunt'), `“${hero.taunt}”`);
    setText($('heroCount'), tr('hero_of', { i: hero.index + 1, n: HERO_IDS.length }));
    for (const b of heroStrip.children) b.classList.toggle('is-on', b.dataset.v === hero.id);

    // kart bodies (icons follow the paint colour)
    if (bodiesEl.dataset.key !== livery.color + lang) {
      bodiesEl.dataset.key = livery.color + lang;
      bodiesEl.innerHTML = BODIES.map((b) => {
        const info = bodyInfo(lang, b.id);
        return `<button class="be-bodycard" data-a="body" data-v="${b.id}" title="${escapeHtml(info.description)}">
          ${bodyIcon(b.id, livery.color)}<b>${escapeHtml(info.name)}</b></button>`;
      }).join('');
    }
    for (const b of bodiesEl.children) {
      const on = b.dataset.v === livery.body;
      if (on && prev && prev.body !== livery.body) restartAnim(b, 'is-pop');
      b.classList.toggle('is-on', on);
    }
    setText($('bodyDesc'), body.description);

    // paint
    for (const b of colorsEl.children) b.classList.toggle('is-on', b.dataset.v.toLowerCase() === livery.color.toLowerCase());
    for (const b of coinsEl.children) b.classList.toggle('is-on', b.dataset.v === livery.coin);
    setText($('num'), livery.number);
    $('numRange').value = String(livery.number);

    // preview
    setText($('pvName'), hero.name);
    setText($('pvTicker'), hero.ticker);
    setText($('pvBody'), body.name);
    $('preview').style.setProperty('--hc', hero.colors.main);
    if (previewInst) schedulePreview();
    else $('previewCard').innerHTML = garageFallback(livery, heroRec);
  }

  // the 3D preview rebuilds the kart on update: coalesce fast carousel taps
  let previewTimer = 0;
  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      if (!previewInst) return;
      try {
        previewInst.update?.(previewLivery());
      } catch (err) {
        console.warn('[ui] preview update failed', err);
      }
    }, 90);
  }
  const previewLivery = () => ({
    character: livery.character,
    body: livery.body,
    color: livery.color,
    coin: livery.coin,
    number: livery.number,
  });
  function openPreview() {
    const host = $('previewHost');
    closePreview();
    if (previewFn) {
      try {
        previewInst = previewFn(host, previewLivery()) || null;
      } catch (err) {
        console.warn('[ui] preview failed', err);
        previewInst = null;
      }
    }
    $('preview').classList.toggle('has-3d', !!previewInst);
    renderGarage();
  }
  function closePreview() {
    clearTimeout(previewTimer);
    if (previewInst) {
      try {
        previewInst.dispose?.();
      } catch {}
    }
    previewInst = null;
    $('previewHost').innerHTML = '';
  }

  // swipe the driver card left/right
  {
    const card = $('heroCard');
    let sx = null;
    let sy = 0;
    card.addEventListener('pointerdown', (e) => {
      sx = e.clientX;
      sy = e.clientY;
    });
    const end = (e) => {
      if (sx == null) return;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      sx = null;
      if (Math.abs(dx) > 36 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        haptic('select');
        stepHero(dx < 0 ? 1 : -1);
      }
    };
    card.addEventListener('pointerup', end);
    card.addEventListener('pointercancel', () => (sx = null));
  }

  // ------------------------------------------------------------ tracks
  function setTrackId(id) {
    const next = sanitizeTrackId(id);
    const changed = next !== trackId;
    trackId = next;
    save(K_TRACK, trackId);
    if (changed) handlers.onTrackChange?.(trackId);
    if (screen === 'tracks') renderTracks(changed);
  }
  function renderTracks(bump) {
    if (tracksEl.dataset.lang !== lang) {
      tracksEl.dataset.lang = lang;
      tracksEl.innerHTML = TRACK_LIST.map((t) => {
        const info = trackInfo(lang, t.id);
        return `<button class="be-trackcard be-th-${t.theme}" data-a="track" data-v="${t.id}"
          style="--ta:${t.colors.a};--tb:${t.colors.b};--tc:${t.colors.c};--tg:${t.colors.glow}">
          <span class="be-trackart-wrap">${trackArt(t.theme)}</span>
          <span class="be-track-txt"><b>${escapeHtml(info.name)}</b><small>${escapeHtml(info.sub)}</small>
          <span class="be-track-meta"><i>${escapeHtml(tr('laps_n', { n: info.laps }))}</i><em data-best></em></span></span>
          <span class="be-track-tick">✔</span></button>`;
      }).join('');
    }
    for (const b of tracksEl.children) {
      const on = b.dataset.v === trackId;
      if (on && bump) restartAnim(b, 'is-pop');
      b.classList.toggle('is-on', on);
      const best = load(K_BEST(b.dataset.v));
      const ticks = best && best.finishTick > 0 ? finishToRaceTicks(best.finishTick) : -1;
      setText(b.querySelector('[data-best]'), ticks > 0 ? `${tr('best')} ${formatTime(ticks)}` : tr('no_best'));
    }
    const sel = trackInfo(lang, trackId);
    screens.tracks.style.setProperty('--ta', sel.colors.a);
    screens.tracks.style.setProperty('--tg', sel.colors.glow);
  }

  const onGarageKey = (e) => {
    if (screen === 'garage' && garageTab === 'hero' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
      e.preventDefault();
      stepHero(e.code === 'ArrowLeft' ? -1 : 1);
    }
  };
  window.addEventListener('keydown', onGarageKey);

  // number stepper: tap = +-1, hold = auto-repeat (accelerating); slider for big jumps
  let repeatTimer = 0;
  const stopRepeat = () => {
    clearTimeout(repeatTimer);
    repeatTimer = 0;
  };
  for (const b of wrap.querySelectorAll('[data-step]')) {
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      const d = Number(b.dataset.step);
      let delay = 380;
      const tick = () => {
        updateLivery({ number: wrapNumber(livery.number + d) });
        haptic('select');
        delay = Math.max(45, delay * 0.75);
        repeatTimer = setTimeout(tick, delay);
      };
      stopRepeat();
      tick();
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, stopRepeat);
  }
  $('numRange').addEventListener('input', (e) => updateLivery({ number: Number(e.target.value) }));

  // -------------------------------------------------------- settings
  function renderSettings() {
    for (const b of wrap.querySelectorAll('[data-a="toggle"]')) {
      const on = !!settings[b.dataset.k];
      b.classList.toggle('is-on', on);
      b.querySelector('.be-tog-label').textContent = on ? tr('on') : tr('off');
    }
    for (const b of wrap.querySelectorAll('[data-a="quality"]')) b.classList.toggle('is-on', b.dataset.v === settings.quality);
    for (const b of wrap.querySelectorAll('[data-a="controls"]')) b.classList.toggle('is-on', b.dataset.v === settings.controls);
  }

  // ----------------------------------------------------- leaderboard
  function renderLeaderboard() {
    const rows = leaderboardStub({ bestTicks: stats.bestTicks, name: tgUserName() || tr('lb_you') });
    $('lbList').innerHTML = rows
      .map(
        (r) => `<li class="${r.isYou ? 'is-you' : ''}"><span class="be-rank r${r.rank}">${r.rank}</span>
        <span class="be-lb-name">${escapeHtml(r.name)}</span><span class="be-lb-time">${formatTime(r.ticks)}</span></li>`
      )
      .join('');
  }

  // -------------------------------------------------------------- HUD
  const hud = screens.hud;
  const R = {
    pos: $('pos'),
    posTotal: $('posTotal'),
    posOrd: $('posOrd'),
    lap: $('lap'),
    laps: $('laps'),
    timer: $('timer'),
    lapTime: $('lapTime'),
    speed: $('speed'),
    gauge: $('gauge'),
    item: $('item'),
    itemIcon: $('itemIcon'),
    itemName: $('itemName'),
    itemRing: $('itemRing'),
    lookBack: $('lookBack'),
    lbTag: $('lbTag'),
    center: $('center'),
    banner: $('banner'),
    toast: $('toast'),
    wrong: $('wrong'),
    flash: $('flash'),
    mini: $('mini'),
    pauseOv: $('pauseOv'),
  };
  const controls = createControls({
    leftBtn: $('left'),
    rightBtn: $('right'),
    itemBtn: R.item,
    backBtn: R.lookBack,
    onLookBack: (on) => {
      hud.classList.toggle('is-lookback', on);
      if (on) {
        lookedBack = true;
        R.lookBack.classList.remove('is-hint');
        haptic('light');
      }
    },
    isActive: () => screen === 'hud' && !paused,
    onItemPress: () => curItem && haptic('medium'),
  });
  const minimap = createMinimap(R.mini);
  if (track) minimap.setTrack(track);

  function applyControlsLayout() {
    hud.classList.toggle('ctl-split', settings.controls === 'split');
    hud.classList.toggle('ctl-pair', settings.controls !== 'split');
  }
  applyControlsLayout();

  let hs = null; // per-race HUD state
  let curItem = null;
  let lookedBack = false; // the player has used look back at least once (no more hints)
  let rearHintShown = false; // "kart behind" hint: once per session
  let rouletteTimer = 0;
  function resetHudState() {
    hs = {
      lastTick: -1,
      lastCount: null,
      phase: null,
      goUntil: 0,
      lap: 0,
      lapStartTick: -1,
      finished: false,
      wrong: false,
      evTick: -1,
      frame: 0,
      lastCollideHaptic: 0,
      cd: -1,
      ready: null,
    };
    hud.classList.remove('is-lookback');
    R.lookBack.classList.remove('is-hint');
    if (R.itemRing) R.itemRing.setAttribute('stroke-dasharray', '0 100');
    wrongWay.reset();
    setItem(null, false);
    R.center.className = 'be-center';
    R.center.textContent = '';
    R.banner.className = 'be-banner';
    R.toast.className = 'be-toast';
    R.wrong.classList.remove('is-on');
    hud.classList.remove('has-shield', 'has-boost', 'is-spin', 'is-finished');
    minimap.setTrack(getTrack());
    R.mini.classList.toggle('is-on', minimap.hasTrack);
  }
  const wrongWay = createWrongWay();

  function getTrack() {
    if (!track && typeof window !== 'undefined' && window.__BE?.track) track = window.__BE.track; // integration fallback
    return track;
  }

  const restartAnim = (node, cls) => {
    node.classList.remove(cls);
    void node.offsetWidth;
    node.classList.add(cls);
  };
  function bigCenter(text, cls) {
    R.center.textContent = text;
    R.center.className = 'be-center ' + cls;
    restartAnim(R.center, 'is-anim');
  }
  function banner(text, cls = '') {
    R.banner.textContent = text;
    R.banner.className = 'be-banner ' + cls;
    restartAnim(R.banner, 'is-anim');
  }
  let toastTimer = 0;
  function toast(text) {
    R.toast.textContent = text;
    restartAnim(R.toast, 'is-anim');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => R.toast.classList.remove('is-anim'), 1800);
  }
  function renderItemName() {
    if (R.itemName) R.itemName.textContent = curItem ? tr('item_' + curItem) : '';
  }
  function setItem(item, animate) {
    curItem = item;
    clearInterval(rouletteTimer);
    R.item.classList.toggle('has-item', !!item);
    if (item) R.item.dataset.item = item;
    else delete R.item.dataset.item;
    R.item.classList.remove('is-rolling');
    if (!item) {
      R.itemIcon.innerHTML = '';
      renderItemName();
      return;
    }
    if (animate) {
      let i = 0;
      const t0 = performance.now();
      R.item.classList.add('is-rolling');
      R.itemIcon.innerHTML = ITEM_ICONS[ITEM_ORDER[i++ % ITEM_ORDER.length]];
      rouletteTimer = setInterval(() => {
        R.itemIcon.innerHTML = ITEM_ICONS[ITEM_ORDER[i++ % ITEM_ORDER.length]];
        // time-based end: a slow frame (busy main thread) must not stretch the roll
        if (i > 8 || performance.now() - t0 > 560) {
          clearInterval(rouletteTimer);
          R.item.classList.remove('is-rolling');
          R.itemIcon.innerHTML = ITEM_ICONS[curItem] || '';
          restartAnim(R.item, 'is-pop');
        }
      }, 60);
    } else {
      R.itemIcon.innerHTML = ITEM_ICONS[item] || '';
    }
    renderItemName();
  }
  function flash(kind) {
    R.flash.className = 'be-flash ' + kind;
    restartAnim(R.flash, 'is-anim');
  }

  function handleEvent(e, pid) {
    switch (e.type) {
      case 'hit':
        if (e.kartId === pid) {
          haptic('heavy');
          flash('red');
          toast(tr('hit'));
        }
        break;
      case 'oil_spin':
        if (e.kartId === pid) {
          haptic('heavy');
          flash('dark');
        }
        break;
      case 'shield_block':
        if (e.kartId === pid) {
          haptic('rigid');
          flash('blue');
          toast(tr('shield_block'));
        }
        break;
      case 'item_pickup':
        if (e.kartId === pid) haptic('light');
        break;
      case 'turbo':
        if (e.kartId === pid) {
          haptic('heavy');
          flash('gold');
        }
        break;
      case 'rocket_fire':
      case 'oil_drop':
      case 'bomb_drop':
      case 'shield_on':
        if (e.kartId === pid) haptic('medium');
        break;
      case 'countdown':
        haptic(e.n === 0 ? 'heavy' : 'light');
        break;
      case 'collide':
        if ((e.a === pid || e.b === pid) && e.impulse > 1.5) {
          const now = performance.now();
          if (hs && now - hs.lastCollideHaptic > 180) {
            hs.lastCollideHaptic = now;
            haptic(e.impulse > 6 ? 'medium' : 'soft');
          }
        }
        break;
      default:
    }
  }

  function updateHud(snap, playerId = 0) {
    if (!snap || !snap.karts) return;
    const me = snap.karts[playerId];
    if (!me) return;
    if (!hs || snap.tick < hs.lastTick) resetHudState();
    const laps = snap.laps;
    hs.frame++;

    // events (fallback path: only the last tick of each frame)
    if (!externalEvents && snap.tick !== hs.evTick) {
      hs.evTick = snap.tick;
      for (const e of snap.events || []) handleEvent(e, playerId);
    }

    // position / lap / timer / speed
    setText(R.pos, me.place || 1);
    setText(R.posTotal, '/' + snap.karts.length);
    setText(R.posOrd, lang === 'en' ? ordinal('en', me.place || 1).replace(/^\d+/, '') : '');
    setText(R.lap, Math.min(laps, Math.max(1, me.lap)));
    setText(R.laps, '/' + laps);
    setText(R.timer, formatTime(raceClockTicks(snap.tick, me)));
    const kmh = Math.round(Math.abs(me.speed) * 3.6);
    setText(R.speed, kmh);
    const pct = Math.min(100, (kmh / SPEED_MAX_KMH) * 100).toFixed(1);
    if (R.gauge.dataset.p !== pct) {
      R.gauge.dataset.p = pct;
      R.gauge.setAttribute('stroke-dasharray', `${pct} 100`);
    }

    // lap tracking
    if (me.lap !== hs.lap) {
      if (me.lap >= 1) hs.lapStartTick = snap.tick;
      if (hs.lap >= 1 && me.lap > hs.lap && me.lap <= laps && !me.finished) {
        if (me.lap === laps) {
          banner(tr('final_lap'), 'final');
          haptic('warning');
        } else {
          toast(tr('lap_toast', { lap: me.lap, laps }));
          haptic('success');
        }
      }
      hs.lap = me.lap;
    }
    const lapT = me.finished || hs.lapStartTick < 0 ? -1 : snap.tick - hs.lapStartTick;
    setText(R.lapTime, me.lap >= 1 && lapT >= 0 ? `${tr('lap')} ${formatTime(lapT)}` : '');

    // spell slot: roll on pickup, cooldown ring, pulse when ready
    if ((me.item || null) !== curItem) setItem(me.item || null, !!me.item);
    const cdT = me.item ? Math.max(0, Math.min(ITEM_COOLDOWN_TICKS, me.itemCooldown | 0)) : 0;
    if (cdT !== hs.cd) {
      hs.cd = cdT;
      const left = ((cdT / ITEM_COOLDOWN_TICKS) * 100).toFixed(1);
      R.itemRing.setAttribute('stroke-dasharray', `${left} 100`);
    }
    const ready = !!me.item && cdT === 0 && !(me.spinTicks > 0) && snap.phase === 'racing' && !me.finished;
    if (ready !== hs.ready) {
      hs.ready = ready;
      R.item.classList.toggle('is-ready', ready);
    }

    // rear-view hint: the first time a kart sits close behind, point at the look-back button
    if (!rearHintShown && !lookedBack && snap.phase === 'racing' && !me.finished && me.lap >= 1) {
      for (const k of snap.karts) {
        if (k.id === me.id || k.finished) continue;
        const gap = me.progress - k.progress;
        if (gap > 1.5 && gap < 7) {
          rearHintShown = true;
          toast(tr('lookback_hint'));
          restartAnim(R.lookBack, 'is-hint');
          setTimeout(() => R.lookBack.classList.remove('is-hint'), 3200);
          break;
        }
      }
    }

    // countdown / GO
    const cd = countdownLabel(snap.phase, snap.countdownTicks);
    if (cd !== hs.lastCount) {
      hs.lastCount = cd;
      if (cd) bigCenter(cd, 'count n' + cd);
    }
    if (hs.phase === 'countdown' && snap.phase === 'racing') {
      bigCenter(tr('go'), 'go');
      hs.goUntil = snap.tick + 60;
    }
    if (snap.phase === 'racing' && hs.goUntil && snap.tick >= hs.goUntil && R.center.classList.contains('go')) {
      R.center.className = 'be-center';
      hs.goUntil = 0;
    }
    hs.phase = snap.phase;

    // finish
    if (me.finished && !hs.finished) {
      hs.finished = true;
      hud.classList.add('is-finished');
      banner(`${tr('finish')} ${ordinal(lang, me.place)}`, 'finish');
      haptic('success');
    }

    // status classes
    hud.classList.toggle('has-shield', me.shieldTicks > 0);
    hud.classList.toggle('has-boost', me.boostTicks > 0);
    hud.classList.toggle('is-spin', me.spinTicks > 0);

    // wrong way
    const tk = getTrack();
    if (tk && !minimap.hasTrack) {
      minimap.setTrack(tk);
      R.mini.classList.add('is-on');
    }
    let dot = null;
    if (tk && me.lap >= 1) {
      const smp = sampleAt(tk, me.s);
      dot = Math.cos(me.heading) * smp.tx + Math.sin(me.heading) * smp.tz;
    }
    const wrong = wrongWay.update({
      tick: snap.tick,
      speed: me.speed,
      progress: me.progress,
      trackDot: dot,
      racing: snap.phase === 'racing' && !me.finished && me.spinTicks <= 0,
    });
    if (wrong !== hs.wrong) {
      hs.wrong = wrong;
      R.wrong.classList.toggle('is-on', wrong);
      if (wrong) haptic('warning');
    }
    hs.lastTick = snap.tick;

    // minimap (every other frame is plenty)
    if (minimap.hasTrack && (hs.frame & 1) === 0) minimap.draw(snap, playerId);
  }

  // ------------------------------------------------------------ pause
  function setPausedOverlay(on) {
    paused = on;
    R.pauseOv.classList.toggle('is-on', on);
  }
  function setPaused(on) {
    if (screen !== 'hud') return;
    setPausedOverlay(on);
    if (on) controls.reset();
    handlers.onPause?.(on);
  }
  const onEsc = (e) => {
    if (e.code === 'Escape' && screen === 'hud') setPaused(!paused);
  };
  window.addEventListener('keydown', onEsc);

  // ---------------------------------------------------------- results
  // hero portrait (SVG face on the kart colour) + small coin sticker; old liveries without
  // a character fall back to the colour dot
  function resultPortrait(r) {
    const L = r.livery || {};
    const h = HEROES.find((x) => x.id === L.character);
    if (!h) return `<span class="be-dot" style="--c:${L.color || '#888'}"></span>${coinSticker(L.coin, { withTicker: false })}`;
    return `<span class="be-res-face" style="--c:${L.color || h.colors?.main || '#888'}">${heroFace(h, 'be-face be-res-svg')}</span>`;
  }
  function renderResults(result) {
    const me = result.table.find((r) => r.isPlayer) || result.table[0];
    const myTicks = finishToRaceTicks(result.playerFinishTick);
    setText($('resTitle'), tr('you_place', { ord: ordinal(lang, result.playerRank) }));
    $('resTitle').className = 'be-res-title p' + Math.min(4, result.playerRank);
    setText($('resTime'), myTicks >= 0 ? formatTime(myTicks) : tr('dnf'));
    setText($('resBest'), me && me.bestLapTicks > 0 ? formatTime(me.bestLapTicks) : '--');
    $('resNew').classList.toggle('is-on', !!result._newBest);
    $('resTable').innerHTML = result.table
      .map((r) => {
        const time = r.finishTick >= 0 ? formatTime(finishToRaceTicks(r.finishTick)) : tr('dnf');
        return `<tr class="${r.isPlayer ? 'is-you' : ''}">
          <td><span class="be-rank r${r.rank}">${r.rank}</span></td>
          <td class="be-res-kart">${resultPortrait(r)}</td>
          <td class="be-res-name">${escapeHtml(r.isPlayer ? tgUserName() || r.name || tr('lb_you') : r.name)} <small>#${r.livery?.number ?? ''}</small></td>
          <td class="be-res-time">${time}${r.estimated ? ` <small>${tr('est')}</small>` : ''}</td>
          <td class="be-res-best">${r.bestLapTicks > 0 ? formatTime(r.bestLapTicks) : '--'}</td></tr>`;
      })
      .join('');
  }
  function showResults(result) {
    if (!result) return;
    // personal stats (local leaderboard)
    const myTicks = finishToRaceTicks(result.playerFinishTick);
    const me = result.table.find((r) => r.isPlayer);
    stats.races++;
    if (result.playerRank === 1 && myTicks >= 0) stats.wins++;
    let newBest = false;
    if (myTicks > 0 && (!stats.bestTicks || myTicks < stats.bestTicks)) {
      newBest = stats.races > 1 || !!stats.bestTicks;
      stats.bestTicks = myTicks;
    }
    if (me && me.bestLapTicks > 0 && (!stats.bestLapTicks || me.bestLapTicks < stats.bestLapTicks)) stats.bestLapTicks = me.bestLapTicks;
    save(K_STATS, stats);
    lastResult = { ...result, _newBest: newBest };
    show('results');
    renderResults(lastResult);
    haptic(result.playerRank <= 3 ? 'success' : 'warning');
  }

  // -------------------------------------------- touch hygiene (no zoom / menus)
  const prevent = (e) => e.preventDefault();
  const onTouchStart = (e) => {
    if (e.touches && e.touches.length > 1 && !e.target.closest?.('.be-scroll')) e.preventDefault();
  };
  wrap.addEventListener('contextmenu', prevent);
  wrap.addEventListener('selectstart', prevent);
  wrap.addEventListener('dblclick', prevent);
  document.addEventListener('gesturestart', prevent, { passive: false });
  document.addEventListener('touchstart', onTouchStart, { passive: false });

  // ------------------------------------------------------------- init
  applyLang();
  renderSettings();
  queueMicrotask(() => {
    // apply persisted settings to audio / renderer
    if (!settings.music) handlers.onToggleMusic?.(false);
    if (!settings.sfx) handlers.onToggleSfx?.(false);
    handlers.onQuality?.(settings.quality);
  });

  return {
    showMenu,
    showGarage,
    showHud,
    hideAll,
    showSettings,
    showLeaderboard,
    showTracks,
    getTrackId: () => trackId,
    setTrackId,
    updateHud,
    showResults,
    getInput: () =>
      paused ? (controls.getInput(), { left: false, right: false, useItem: false, lookBack: false }) : controls.getInput(),
    getLivery: () => ({ ...livery }),
    setLivery: (l) => updateLivery(l, { silent: true }),
    setTrack(tk) {
      track = tk;
      minimap.setTrack(tk);
      R.mini.classList.toggle('is-on', !!tk);
    },
    event(e, playerId = 0) {
      externalEvents = true;
      handleEvent(e, playerId);
    },
    setPreview(fn) {
      previewFn = fn;
      if (screen === 'garage') openPreview();
    },
    getSettings: () => ({ ...settings, lang }),
    setLanguage,
    getLanguage: () => lang,
    toast,
    haptic,
    get screen() {
      return screen;
    },
    /** Show/hide the pause overlay from outside (e.g. tab hidden). Calls handlers.onPause. */
    pause(on = true) {
      if (!!on !== paused) setPaused(!!on);
    },
    get paused() {
      return paused;
    },
    /** Reflect a quality level chosen by the app (auto-detect) without calling onQuality. */
    setQuality(level) {
      if (!['low', 'medium', 'high'].includes(level)) return;
      settings.quality = level;
      save(K_SETTINGS, settings);
      renderSettings();
    },
    dispose() {
      controls.dispose();
      closePreview();
      window.removeEventListener('keydown', onEsc);
      window.removeEventListener('keydown', onGarageKey);
      document.removeEventListener('gesturestart', prevent);
      document.removeEventListener('touchstart', onTouchStart);
      clearInterval(rouletteTimer);
      wrap.remove();
    },
  };
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

const TEMPLATE = /* html */ `
<section class="be-screen be-menu" data-r="menu">
  <div class="be-menu-bg"></div>
  <div class="be-langsw">
    <button data-a="lang" data-lang-btn="ka">ქარ</button><button data-a="lang" data-lang-btn="en">EN</button>
  </div>
  <div class="be-logo">
    <div class="be-flame-wrap" data-r="flame"></div>
    <h1 class="be-title"><span>BURN</span><em>&amp;</em><span>EARN</span></h1>
    <p class="be-tagline" data-t="tagline"></p>
  </div>
  <nav class="be-menu-nav">
    <button class="be-btn be-btn-play" data-a="play"><span data-t="play"></span><i>▶</i></button>
    <div class="be-menu-row">
      <button class="be-btn" data-a="garage" data-t="garage"></button>
      <button class="be-btn" data-a="leaderboard" data-t="leaderboard"></button>
      <button class="be-btn" data-a="settings" data-t="settings"></button>
    </div>
  </nav>
</section>

<section class="be-screen be-panel be-garage" data-r="garage" data-tab="hero">
  <header class="be-head">
    <button class="be-back" data-a="back" aria-label="back">‹</button>
    <h2 data-t="garage"></h2>
    <nav class="be-tabs">
      <button class="be-tab" data-a="tab" data-v="hero" data-t="tab_hero"></button>
      <button class="be-tab" data-a="tab" data-v="kart" data-t="tab_kart"></button>
      <button class="be-tab" data-a="tab" data-v="paint" data-t="tab_paint"></button>
    </nav>
    <button class="be-btn be-btn-play be-btn-sm" data-a="play"><span data-t="next"></span><i>▶</i></button>
  </header>
  <div class="be-garage-body">
    <div class="be-preview" data-r="preview">
      <div class="be-preview-host" data-r="previewHost"></div>
      <div class="be-preview-card" data-r="previewCard"></div>
      <div class="be-preview-label"><b data-r="pvName"></b><span class="be-ticker" data-r="pvTicker"></span><small data-r="pvBody"></small></div>
    </div>
    <div class="be-pickers">
      <div class="be-pane be-pane-hero">
        <div class="be-herocard" data-r="heroCard">
          <button class="be-arrow be-arrow-l" data-a="heroStep" data-d="-1" aria-label="prev">‹</button>
          <div class="be-hero-face" data-r="heroFace"></div>
          <div class="be-hero-txt">
            <div class="be-hero-top"><b class="be-hero-name" data-r="heroName"></b><span class="be-ticker" data-r="heroTicker"></span></div>
            <p class="be-hero-line" data-r="heroLine"></p>
            <p class="be-hero-taunt" data-r="heroTaunt"></p>
            <small class="be-hero-count" data-r="heroCount"></small>
          </div>
          <button class="be-arrow be-arrow-r" data-a="heroStep" data-d="1" aria-label="next">›</button>
        </div>
        <div class="be-strip" data-r="heroStrip"></div>
      </div>
      <div class="be-pane be-pane-kart be-scroll">
        <div class="be-bodies" data-r="bodies"></div>
        <p class="be-body-desc" data-r="bodyDesc"></p>
      </div>
      <div class="be-pane be-pane-paint be-scroll">
        <h3 data-t="colour"></h3>
        <div class="be-swatches" data-r="colors"></div>
        <h3 data-t="coin"></h3>
        <div class="be-coins" data-r="coins"></div>
        <h3 data-t="number"></h3>
        <div class="be-number">
          <button class="be-step" data-step="-1" aria-label="-1">−</button>
          <div class="be-num" data-r="num">1</div>
          <button class="be-step" data-step="1" aria-label="+1">+</button>
          <input class="be-range" data-r="numRange" type="range" min="1" max="99" step="1" value="1" />
        </div>
      </div>
    </div>
  </div>
</section>

<section class="be-screen be-panel be-tracks" data-r="tracks">
  <header class="be-head">
    <button class="be-back" data-a="tracksBack" aria-label="back">‹</button>
    <h2 data-t="tracks"></h2>
    <button class="be-btn be-btn-play be-btn-sm" data-a="start"><span data-t="play"></span><i>▶</i></button>
  </header>
  <div class="be-trackcards" data-r="trackCards"></div>
</section>

<section class="be-screen be-panel be-settings" data-r="settings">
  <header class="be-head"><button class="be-back" data-a="back" aria-label="back">‹</button><h2 data-t="settings"></h2></header>
  <div class="be-rows be-scroll">
    <div class="be-row"><span data-t="music"></span><button class="be-tog" data-a="toggle" data-k="music"><i></i><b class="be-tog-label"></b></button></div>
    <div class="be-row"><span data-t="sfx"></span><button class="be-tog" data-a="toggle" data-k="sfx"><i></i><b class="be-tog-label"></b></button></div>
    <div class="be-row"><span data-t="haptics"></span><button class="be-tog" data-a="toggle" data-k="haptics"><i></i><b class="be-tog-label"></b></button></div>
    <div class="be-row"><span data-t="quality"></span><div class="be-seg">
      <button data-a="quality" data-v="low" data-t="q_low"></button><button data-a="quality" data-v="medium" data-t="q_medium"></button><button data-a="quality" data-v="high" data-t="q_high"></button>
    </div></div>
    <div class="be-row"><span data-t="controls"></span><div class="be-seg">
      <button data-a="controls" data-v="pair" data-t="ctl_pair"></button><button data-a="controls" data-v="split" data-t="ctl_split"></button>
    </div></div>
    <div class="be-row"><span data-t="language"></span><div class="be-seg">
      <button data-a="lang" data-lang-btn="ka">ქართული</button><button data-a="lang" data-lang-btn="en">English</button>
    </div></div>
  </div>
</section>

<section class="be-screen be-panel be-leaderboard" data-r="leaderboard">
  <header class="be-head"><button class="be-back" data-a="back" aria-label="back">‹</button><h2 data-t="lb_title"></h2></header>
  <p class="be-note" data-t="lb_soon"></p>
  <ol class="be-lb be-scroll" data-r="lbList"></ol>
</section>

<section class="be-screen be-hud ctl-pair" data-r="hud">
  <div class="be-flash" data-r="flash"></div>
  <div class="be-hud-tl">
    <div class="be-pos"><b data-r="pos">1</b><sup data-r="posOrd"></sup><span data-r="posTotal">/8</span></div>
    <div class="be-lap"><span data-t="lap"></span> <b data-r="lap">1</b><span data-r="laps">/3</span></div>
  </div>
  <div class="be-hud-tc">
    <div class="be-timer" data-r="timer">0:00.00</div>
    <div class="be-laptime" data-r="lapTime"></div>
    <div class="be-lbtag" data-r="lbTag"><span class="be-lbtag-eye">👁</span><b data-t="looking_back"></b></div>
  </div>
  <div class="be-hud-tr">
    <canvas class="be-mini" data-r="mini"></canvas>
    <button class="be-pausebtn" data-a="pause" aria-label="pause"><i></i><i></i></button>
  </div>
  <div class="be-center" data-r="center"></div>
  <div class="be-banner" data-r="banner"></div>
  <div class="be-toast" data-r="toast"></div>
  <div class="be-wrong" data-r="wrong"><span>⟲</span><b data-t="wrong_way"></b></div>
  <div class="be-speedo">
    <svg viewBox="0 0 120 70" aria-hidden="true">
      <path d="M12 64 A50 50 0 0 1 108 64" class="be-gauge-bg" pathLength="100"/>
      <path d="M12 64 A50 50 0 0 1 108 64" class="be-gauge" data-r="gauge" pathLength="100" stroke-dasharray="0 100"/>
    </svg>
    <div class="be-speed"><b data-r="speed">0</b><small data-t="kmh"></small></div>
  </div>
  <button class="be-steer be-left" data-r="left" aria-label="left"><svg viewBox="0 0 40 40"><path d="M28 5L9 20l19 15z"/></svg></button>
  <button class="be-steer be-right" data-r="right" aria-label="right"><svg viewBox="0 0 40 40"><path d="M12 5l19 15-19 15z"/></svg></button>
  <button class="be-lookback" data-r="lookBack" aria-label="look back">${LOOKBACK_ICON}</button>
  <button class="be-item" data-r="item" aria-label="spell">
    <svg class="be-item-ring" viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" pathLength="100" data-r="itemRing" stroke-dasharray="0 100"/></svg>
    <span class="be-item-q" aria-hidden="true">?</span>
    <span class="be-item-icon" data-r="itemIcon"></span>
    <span class="be-item-name" data-r="itemName"></span>
  </button>
  <div class="be-pause" data-r="pauseOv">
    <div class="be-pause-box">
      <h2 data-t="paused"></h2>
      <button class="be-btn be-btn-play" data-a="resume" data-t="resume"></button>
      <button class="be-btn" data-a="retry" data-t="retry"></button>
      <button class="be-btn" data-a="menu" data-t="quit"></button>
    </div>
  </div>
</section>

<section class="be-screen be-panel be-results" data-r="results">
  <div class="be-res-left">
    <h2 class="be-res-title" data-r="resTitle"></h2>
    <div class="be-res-stats">
      <div><small data-t="time"></small><b data-r="resTime"></b></div>
      <div><small data-t="best_lap"></small><b data-r="resBest"></b></div>
    </div>
    <div class="be-res-new" data-r="resNew" data-t="new_best"></div>
    <div class="be-res-btns">
      <button class="be-btn be-btn-play" data-a="retry"><span data-t="retry"></span><i>↻</i></button>
      <button class="be-btn" data-a="resultsGarage" data-t="garage"></button>
      <button class="be-btn" data-a="menu" data-t="menu"></button>
    </div>
  </div>
  <div class="be-res-right be-scroll"><table class="be-res-table"><tbody data-r="resTable"></tbody></table></div>
</section>

<div class="be-rotate"><div class="be-phone"></div><p data-t="rotate"></p></div>
`;
