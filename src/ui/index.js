// UI (DOM overlay): title menu, garage, settings, leaderboard (stub), HUD with touch
// controls, countdown / toasts / wrong-way / final-lap, minimap, pause, results,
// rotate-device prompt, Telegram WebApp integration. Georgian + English.
//
// CONTRACT (ARCHITECTURE.md "UI contract"), plus optional extras:
//   createUI(root, handlers) -> {
//     showMenu(), showGarage(), showHud(), hideAll(),
//     updateHud(snapshot, playerId),        // call once per rendered frame
//     showResults(result),                  // RaceResult from sim/race.js makeResult
//     getInput() -> {left, right, gas, brake, useItem, useSkill, lookBack, reset}
//                            // polled once per sim tick; useItem / useSkill / reset = edges,
//                            // the rest held; all false while paused (ROUND3.md 1.3)
//     layoutRects(w, h)      // HUD boxes for a w x h safe area (ROUND3.md 6.1, layout.js)
//     getLivery(), setLivery(l),
//     // extras
//     showSettings(), showLeaderboard(),
//     setTrack(track)        // enables the minimap + heading-based wrong-way warning
//     event(e, playerId)     // forward EVERY sim event (haptics/flash). If never called,
//                            // updateHud() reads snapshot.events (last tick only).
//     setPreview(fn)         // garage 3D preview hook, see handlers.preview
//     getSettings(), setLanguage('ka'|'en'), getLanguage(), toast(text), haptic(kind), dispose()
//     showTracks(), getTrackId(), setTrackId(id)   // track select (lake | moon | city)
//     online: tr(key, vars), addScreen(name, el, back), showScreen(name),
//             setOnline(on, {isHost, note}), netNote(text, kind)   (src/online.js, ui/lobby.js)
//   }
//   handlers: { onStart(livery, trackId), onRestart(), onMenu(), onToggleMusic(on), onToggleSfx(on),
//     onQuality?(level), onLanguage?(lang), onPause?(paused), onLiveryChange?(livery),
//     onToggleAutoGas?(on), volumes?: {engine: 0..1}, onVolume?(name, v), onVolumeCommit?(name, v),
//     onTrackChange?(trackId), track?,
//     netAvailable?: bool, onFriends?(), onNetLobby?(), onNetLeave?(),
//     quick?: bool  (KartCoin one-thumb quick race: no GAS / BRAKE / look-back coach or hints),
//     preview?(hostElement, livery) -> {update(livery), dispose()} | void }
//   livery = garage selection {character, body, color, coin, number} (roster.js
//   sanitizeSelection); persisted in localStorage 'be.livery', the track in 'be.track'.
//   Flow: menu RACE -> track select -> race; garage (driver carousel / kart body / paint)
//   -> NEXT -> track select. If no preview is given (or it throws / returns nothing), a flat
//   2D hero + kart card is shown instead.

import './ui.css';
import './lobby.css';
import './real.css';
import { COINS, coinById } from '../sim/liveries.js';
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
import { ITEM_ICONS, SKILL_ICONS, RESET_ICON, FLAME_LOGO, LOOKBACK_ICON, CAMERA_ICONS, coinSticker } from './icons.js';
import { layoutRects, layoutK } from './layout.js';
import {
  normalizeMode, physicsForMode, normalizePhysics, REAL_BODY_CARDS, realBodyOf, RPM_MAX_DEFAULT,
  drawRevArc, createGDot, createLapDelta, formatDelta, deltaClass, lapProfKey,
} from './realhud.js';
import { skillById, skillForHero, skillText } from './skills.js';
import { ITEM_COOLDOWN_TICKS } from '../sim/constants.js';
import { initTelegram, haptic as rawHaptic, tgLanguageCode, tgUserName } from './telegram.js';
import { createControls } from './controls.js';
import { createMinimap } from './minimap.js';
import {
  HEROES, HERO_IDS, BODIES, TRACK_LIST, heroInfo, bodyInfo, trackInfo, sanitizeSelection, sanitizeTrackId, stepIndex,
} from './roster.js';
import { heroFace, bodyIcon, trackArt, garageFallback, realBodyIcon, helmetFace } from './art.js';

const K_LIVERY = 'be.livery';
const K_SETTINGS = 'be.settings';
const K_STATS = 'be.stats';
const K_MODE = 'be.mode'; // REALISM.md 1.1: 'cartoon' | 'realistic' (single source of truth)
const K_TELEMETRY = 'be.telemetry';
const K_TRACK = 'be.track';
const K_BEST = (id) => `be.best.${id}`; // written by main.js (best finish per track)
const GARAGE_TABS = ['hero', 'kart', 'paint'];
const K_CAM = 'be.cam'; // camera view: chase | close | helmet
const K_REVHINT = 'be.revhint'; // how many times the "hold BRAKE to reverse" hint was shown (max 3)
const CAM_MODES = ['chase', 'close', 'helmet'];
const K_COACH = 'be.coach'; // set once the first-race coach card has been dismissed
const ITEM_ORDER = ['rocket', 'oil', 'turbo', 'shield', 'bomb', 'ball'];
const SPEED_MAX_KMH = 140;
const RESET_COOLDOWN_TICKS = 180; // sim/reset.js (ROUND3.md 3)
const RESET_REASON_KEY = { stuck: 'reset_stuck', wall: 'reset_stuck', flipped: 'reset_stuck', wrong_way: 'reset_wrong_way', out: 'reset_out' };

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
/** be.mode accepts both the JSON ("realistic") and a raw unquoted string; a ?mode= URL param wins for this load. */
function loadMode() {
  try {
    const q = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('mode') : null;
    if (q === 'realistic' || q === 'cartoon') return q;
    const raw = localStorage.getItem(K_MODE);
    if (raw == null) return 'cartoon';
    try {
      return normalizeMode(JSON.parse(raw));
    } catch {
      return normalizeMode(raw);
    }
  } catch {
    return 'cartoon';
  }
}

export function createUI(root, handlers = {}) {
  let settings = sanitizeSettings(load(K_SETTINGS));
  let mode = normalizeMode(handlers.mode ?? loadMode()); // graphics / HUD / audio style (REALISM.md 1)
  settings.mode = mode;
  settings.telemetry = load(K_TELEMETRY) === true;
  let racePhysics = null; // physics of the race on screen ('arcade'|'real'); null = follow the mode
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
  const quickMode = !!handlers.quick;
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
  wrap.classList.toggle('net-off', !handlers.netAvailable);
  wrap.dataset.mode = mode;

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
    setText($('rotateAlt'), t(lang === 'ka' ? 'en' : 'ka', 'rotate')); // both languages on the rotate prompt
    for (const n of wrap.querySelectorAll('[data-lang-btn]')) n.classList.toggle('is-on', n.dataset.langBtn === lang);
    renderItemName();
    renderHudLang();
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
  const extraBacks = {};
  function show(name) {
    if (screen === 'garage' && name !== 'garage') closePreview();
    screen = name;
    for (const [k, el] of Object.entries(screens)) el.classList.toggle('is-on', k === name);
    wrap.dataset.screen = name || 'none';
    renderMode();
    const back = extraBacks[name] || { garage: showMenu, tracks: () => tracksBackFn(), settings: showMenu, leaderboard: showMenu, results: () => handlers.onMenu ? handlers.onMenu() : showMenu() }[name];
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
    body: (el) => {
      // REALISTIC mode shows 4 bodies: keep a stored cartoon body that already maps to the tapped one
      if (mode === 'realistic' && realBodyOf(livery.body) === el.dataset.r) return renderGarage();
      updateLivery({ body: el.dataset.v });
    },
    mode: (el) => setMode(el.dataset.v),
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
      if (k === 'telemetry') {
        save(K_TELEMETRY, settings.telemetry);
        applyHudLayout();
        handlers.onTelemetry?.(settings.telemetry);
      }
      if (k === 'music') handlers.onToggleMusic?.(settings.music);
      if (k === 'sfx') handlers.onToggleSfx?.(settings.sfx);
      if (k === 'haptics' && settings.haptics) rawHaptic('medium');
      if (k === 'autoGas') {
        applyAutoGas();
        handlers.onToggleAutoGas?.(settings.autoGas);
      }
      renderSettings();
    },
    quality: (el) => {
      settings.quality = el.dataset.v;
      save(K_SETTINGS, settings);
      handlers.onQuality?.(settings.quality);
      renderSettings();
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
    friends: () => {
      if (!handlers.netAvailable) return toast(tr('friends_soon'));
      tgc.requestBrowserFullscreen();
      handlers.onFriends?.();
    },
    netLobby: () => handlers.onNetLobby?.(),
    netLeave: () => handlers.onNetLeave?.(),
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
    (c) => `<button class="be-coinbtn" data-a="coin" data-v="${c.id}" aria-label="${c.name}">${coinSticker(c.id, { withTicker: false })}</button>`
  ).join('');
  const heroStrip = $('heroStrip');
  // driver portraits: cartoon faces, or flat helmets in REALISTIC mode (REALISM.md 5.2)
  const portrait = (h) => (mode === 'realistic' ? helmetFace(h, 'be-face be-helm') : heroFace(h, 'be-face'));
  function buildHeroStrip() {
    heroStrip.innerHTML = HEROES.map(
      (h) => `<button class="be-chip" data-a="hero" data-v="${h.id}" style="--hc:${h.colors.main};--hc2:${h.colors.accent}"
        aria-label="${escapeHtml(h.name)}">${portrait(h)}</button>`
    ).join('');
  }
  buildHeroStrip();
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
      $('heroFace').innerHTML = portrait(heroRec);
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
    const sk = skillForHero(hero.id);
    const skTxt = skillText(lang, sk);
    const skIcon = $('heroSkillIcon');
    if (skIcon.dataset.icon !== sk.icon) {
      skIcon.dataset.icon = sk.icon;
      skIcon.innerHTML = SKILL_ICONS[sk.icon] || '';
    }
    setText($('heroSkillName'), skTxt.name);
    setText($('heroSkillDesc'), skTxt.desc);
    for (const b of heroStrip.children) b.classList.toggle('is-on', b.dataset.v === hero.id);

    // kart bodies (icons follow the paint colour)
    const realKart = mode === 'realistic';
    if (bodiesEl.dataset.key !== livery.color + lang + mode) {
      bodiesEl.dataset.key = livery.color + lang + mode;
      bodiesEl.classList.toggle('is-real', realKart);
      bodiesEl.innerHTML = realKart
        ? REAL_BODY_CARDS.map(
            (b) => `<button class="be-bodycard" data-a="body" data-v="${b.canon}" data-r="${b.id}" title="${escapeHtml(tr('real_' + b.id + '_d'))}">
          ${realBodyIcon(b.id, livery.color)}<b>${escapeHtml(tr('real_' + b.id))}</b></button>`
          ).join('')
        : BODIES.map((b) => {
            const info = bodyInfo(lang, b.id);
            return `<button class="be-bodycard" data-a="body" data-v="${b.id}" title="${escapeHtml(info.description)}">
          ${bodyIcon(b.id, livery.color)}<b>${escapeHtml(info.name)}</b></button>`;
          }).join('');
    }
    for (const b of bodiesEl.children) {
      const on = realKart ? realBodyOf(livery.body) === b.dataset.r : b.dataset.v === livery.body;
      if (on && prev && prev.body !== livery.body) restartAnim(b, 'is-pop');
      b.classList.toggle('is-on', on);
    }
    setText($('bodyDesc'), realKart ? tr('real_' + realBodyOf(livery.body) + '_d') : body.description);

    // paint
    for (const b of colorsEl.children) b.classList.toggle('is-on', b.dataset.v.toLowerCase() === livery.color.toLowerCase());
    {
      const picked = coinById(livery.coin).ticker;
      for (const b of coinsEl.children) b.classList.toggle('is-on', coinById(b.dataset.v).ticker === picked);
    }
    // the sticker art's own ticker is tiny: name the picked coin next to the heading
    setText($('coinTicker'), coinById(livery.coin).ticker);
    setText($('num'), livery.number);
    $('numRange').value = String(livery.number);

    // preview
    setText($('pvName'), hero.name);
    setText($('pvTicker'), hero.ticker);
    setText($('pvBody'), realKart ? tr('real_' + realBodyOf(livery.body)) : body.name);
    $('preview').style.setProperty('--hc', hero.colors.main);
    if (previewInst) schedulePreview();
    else $('previewCard').innerHTML = garageFallback(livery, heroRec, realKart ? { portrait: portrait(heroRec), icon: realBodyIcon(realBodyOf(livery.body), livery.color) } : null);
    renderMode();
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
        previewInst = previewFn(host, previewLivery(), { mode }) || null;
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
      const best = load(mode === 'realistic' ? `${K_BEST(b.dataset.v)}.real` : K_BEST(b.dataset.v));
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

  // volume sliders (settings): values live in the audio module (handlers.volumes / onVolume)
  const volumes = { engine: 0.35, ...(handlers.volumes || {}) };
  function renderVolumes() {
    const v = Math.round(Math.max(0, Math.min(1, +volumes.engine || 0)) * 100);
    $('engineVol').value = String(v);
    setText($('engineVolVal'), `${v}%`);
  }
  $('engineVol').addEventListener('input', (e) => {
    volumes.engine = Number(e.target.value) / 100;
    setText($('engineVolVal'), `${Math.round(volumes.engine * 100)}%`);
    handlers.onVolume?.('engine', volumes.engine);
  });
  $('engineVol').addEventListener('change', () => handlers.onVolumeCommit?.('engine', volumes.engine));
  renderVolumes();

  // -------------------------------------------------------- settings
  function renderSettings() {
    for (const b of wrap.querySelectorAll('[data-a="toggle"]')) {
      const on = !!settings[b.dataset.k];
      b.classList.toggle('is-on', on);
      b.querySelector('.be-tog-label').textContent = on ? tr('on') : tr('off');
    }
    for (const b of wrap.querySelectorAll('[data-a="quality"]')) b.classList.toggle('is-on', b.dataset.v === settings.quality);
    renderMode();
    renderVolumes();
  }

  // ----------------------------------------------- graphics style / physics (REALISM.md 1, 5)
  /** Switch is blocked while a race (or the pause menu) is on screen: it applies to the next race. */
  const modeLocked = () => screen === 'hud';
  function renderMode() {
    wrap.dataset.mode = mode;
    wrap.classList.toggle('mode-locked', modeLocked());
    for (const b of wrap.querySelectorAll('[data-a="mode"]')) {
      b.classList.toggle('is-on', b.dataset.v === mode);
      b.setAttribute('aria-pressed', String(b.dataset.v === mode));
      b.disabled = modeLocked();
    }
    const phys = racePhysics || physicsForMode(mode);
    setText($('physChipText'), tr(phys === 'real' ? 'physics_real' : 'physics_arcade'));
    $('physChip').dataset.phys = phys;
  }
  function setMode(m, { silent = false, force = false } = {}) {
    m = normalizeMode(m);
    if (m === mode) return mode;
    if (!force && modeLocked()) {
      toast(tr('mode_next_race'));
      return mode;
    }
    const prev = mode;
    mode = m;
    settings.mode = m;
    save(K_MODE, m);
    save(K_SETTINGS, settings);
    haptic('select');
    applyModeUi();
    if (!silent) handlers.onMode?.(m, prev);
    return mode;
  }
  function applyModeUi() {
    renderMode();
    hud.classList.toggle('is-real', mode === 'realistic');
    buildHeroStrip();
    $('heroCard').dataset.id = '';
    bodiesEl.dataset.key = '';
    if (screen === 'garage') openPreview(); // the 3D card follows the style (calls renderGarage)
    else renderGarage();
    applyHudLayout();
    if (screen === 'results' && lastResult) renderResults(lastResult);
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
    camera: $('camera'),
    cameraIcon: $('cameraIcon'),
    status: $('status'),
    statusText: $('statusText'),
    skill: $('skill'),
    skillIcon: $('skillIcon'),
    skillFace: $('skillFace'),
    skillRing: $('skillRing'),
    reset: $('reset'),
    resetRing: $('resetRing'),
    gas: $('gas'),
    brake: $('brake'),
    brakeLabel: $('brakeLabel'),
    resetBanner: $('resetBanner'),
    resetWhy: $('resetWhy'),
    coach: $('coach'),
    center: $('center'),
    banner: $('banner'),
    toast: $('toast'),
    wrong: $('wrong'),
    flash: $('flash'),
    mini: $('mini'),
    pauseOv: $('pauseOv'),
    netNote: $('netNote'),
    rev: $('rev'),
    gdot: $('gdot'),
    delta: $('delta'),
    deltaText: $('deltaText'),
  };
  hud.classList.toggle('is-real', mode === 'realistic');
  const controls = createControls({
    leftBtn: $('left'),
    rightBtn: $('right'),
    gasBtn: R.gas,
    brakeBtn: R.brake,
    itemBtn: R.item,
    skillBtn: R.skill,
    resetBtn: R.reset,
    backBtn: R.lookBack,
    cameraBtn: R.camera,
    onCameraPress: () => cycleCamera(),
    onLookBack: (on) => {
      hud.classList.toggle('is-lookback', on);
      renderHudLang();
      if (on) {
        lookedBack = true;
        R.lookBack.classList.remove('is-hint');
        haptic('light');
      }
    },
    isActive: () => screen === 'hud' && !paused,
    onItemPress: () => curItem && haptic('medium'),
    onSkillPress: () => {
      if (hs && hs.skillReady) haptic('medium');
      else restartAnim(R.skill, 'is-nope');
    },
    onResetPress: () => haptic('medium'),
    onPedal: (which, down) => {
      if (!down) return;
      haptic('light');
      dismissCoach();
    },
  });
  // ---- camera view (render-only; chase -> close -> helmet, remembered in localStorage)
  let camMode = CAM_MODES.includes(load(K_CAM)) ? load(K_CAM) : 'chase';
  function applyCamera(announce) {
    R.cameraIcon.innerHTML = CAMERA_ICONS[camMode];
    R.camera.dataset.mode = camMode;
    R.camera.setAttribute('aria-label', tr('cam_' + camMode));
    hud.classList.toggle('is-helmet', camMode === 'helmet');
    handlers.onCamera?.(camMode);
    if (announce) toast(tr('cam_' + camMode), 'cam');
  }
  function cycleCamera() {
    camMode = CAM_MODES[(CAM_MODES.indexOf(camMode) + 1) % CAM_MODES.length];
    save(K_CAM, camMode);
    haptic('light');
    applyCamera(true);
  }
  const minimap = createMinimap(R.mini);
  if (track) minimap.setTrack(track);

  let hs = null; // per-race HUD state
  // ---- REALISTIC HUD: rev arc (inside the speedometer box), G-dot, lap delta pill (REALISM.md 5.3)
  const revG = R.rev.getContext ? R.rev.getContext('2d') : null;
  const gdotG = R.gdot.getContext ? R.gdot.getContext('2d') : null;
  const gdot = createGDot();
  const cvs = { rw: 0, rh: 0, gw: 0, gh: 0 };
  function fitCanvas(c, g, w, h) {
    if (!g || !(w > 0) || !(h > 0)) return;
    const dpr = Math.min(2, (typeof devicePixelRatio === 'number' && devicePixelRatio) || 1);
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
    c.style.width = w + 'px';
    c.style.height = h + 'px';
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  function sizeRealCanvases(rects) {
    const sp = rects.speedo;
    const gd = rects.gdot;
    if (sp && (cvs.rw !== sp.w || cvs.rh !== sp.h)) {
      cvs.rw = sp.w;
      cvs.rh = sp.h;
      fitCanvas(R.rev, revG, sp.w, sp.h);
      if (hs) {
        hs.revKey = -1;
        if (hs.rpm > 0 && revG) drawRevArc(revG, sp.w, sp.h, hs.rpm, hs.rpmMax); // a resize clears the canvas
      }
    }
    if (gd && (cvs.gw !== gd.w || cvs.gh !== gd.h)) {
      cvs.gw = gd.w;
      cvs.gh = gd.h;
      fitCanvas(R.gdot, gdotG, gd.w, gd.h);
      if (hs && settings.telemetry) gdot.draw(gdotG, gd.w, gd.h, { gripUse: hs.grip, lock: hs.lock });
    }
  }
  const approxRpm = (speed, thr) => Math.min(RPM_MAX_DEFAULT, Math.max(2200 + 3000 * thr, Math.abs(speed) * 430));

  // ---- HUD layout: every [data-h] box is placed from layout.js (ROUND3.md 6.1)
  const hboxes = [...hud.querySelectorAll('[data-h]')];
  const safeProbe = $('safe');
  function safeArea() {
    let l = 0, r = 0, tp = 0, b = 0;
    try {
      const cs = getComputedStyle(safeProbe);
      l = parseFloat(cs.paddingLeft) || 0;
      r = parseFloat(cs.paddingRight) || 0;
      tp = parseFloat(cs.paddingTop) || 0;
      b = parseFloat(cs.paddingBottom) || 0;
    } catch {}
    const box = wrap.getBoundingClientRect();
    return { l, t: tp, w: Math.max(0, box.width - l - r), h: Math.max(0, box.height - tp - b) };
  }
  function applyHudLayout() {
    const sa = safeArea();
    if (!sa.w || !sa.h) return;
    const real = mode === 'realistic';
    const rects = layoutRects(sa.w, sa.h, { autoGas: settings.autoGas, real });
    for (const el of hboxes) {
      const q = rects[el.dataset.h];
      el.hidden = !q || (el.dataset.h === 'gdot' && !settings.telemetry);
      if (!q) continue;
      el.style.left = sa.l + q.x + 'px';
      el.style.top = sa.t + q.y + 'px';
      el.style.width = q.w + 'px';
      el.style.height = q.h + 'px';
    }
    hud.style.setProperty('--k', layoutK(sa.h).toFixed(3));
    if (real) sizeRealCanvases(rects);
    // coach card: the free strip between the steer pair and the right-thumb cluster
    const x0 = rects.right.x + rects.right.w + 10;
    const x1 = Math.min(rects.skill.x, rects.brake.x) - 10;
    R.coach.style.left = sa.l + x0 + 'px';
    R.coach.style.width = Math.max(200, x1 - x0) + 'px';
    R.coach.style.bottom = `calc(${Math.round(sa.h - (rects.left.y + rects.left.h))}px + var(--sb))`;
    R.coach.style.maxHeight = Math.max(80, rects.left.y + rects.left.h - (rects.center.y + rects.center.h) - 6) + 'px';
  }
  function applyAutoGas() {
    controls.setAutoGas(settings.autoGas);
    hud.classList.toggle('is-autogas', settings.autoGas);
    applyHudLayout();
  }
  const onResize = () => screen === 'hud' && applyHudLayout();
  window.addEventListener('resize', onResize);
  applyAutoGas();

  // ---- first-race coach card (GAS, BRAKE = reverse when stopped, RESET), dismissed by GAS
  let coachDone = !!load(K_COACH);
  function showCoach() {
    hud.classList.toggle('is-coach', !coachDone && !quickMode);
  }
  function dismissCoach() {
    if (coachDone || screen !== 'hud' || !hud.classList.contains('is-coach')) return;
    coachDone = true;
    save(K_COACH, 1);
    hud.classList.remove('is-coach');
  }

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
      skillId: null,
      skillRing: null,
      skillReady: false,
      skillActive: false,
      skillMax: 0,
      resetRing: null,
      resetting: false,
      resetWhy: '',
      pendingWhy: '',
      reverse: false,
      moved: false,
      stillTicks: -1,
      revHinted: false,
      status: '',
      // realistic extras
      revKey: -1,
      rpm: 0,
      grip: 0,
      lock: 0,
      rpmMax: RPM_MAX_DEFAULT,
      gTick: -1,
      ld: null,
      ldKey: '',
      ldClosed: -1,
      draft: false,
      surf: 'road',
      surfAt: -9999,
      deltaTxt: '',
      prevBestTicks: 0,
    };
    gdot.reset();
    R.delta.className = 'be-hbox be-delta';
    setText(R.deltaText, '');
    hud.classList.remove('is-lookback', 'is-resetting', 'is-reverse');
    applyCamera(false);
    R.skill.classList.remove('is-ready', 'is-active');
    R.reset.classList.remove('is-cool');
    R.skillRing.setAttribute('stroke-dasharray', '0 100');
    R.resetRing.setAttribute('stroke-dasharray', '0 100');
    applyHudLayout();
    showCoach();
    renderHudLang();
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
  // texts that depend on the language and on HUD state (brake label, status tag)
  function renderHudLang() {
    const rev = !!(hs && hs.reverse);
    setText(R.brakeLabel, rev ? 'R' : tr('brake'));
    R.brake.classList.toggle('is-reverse', rev);
    const look = hud.classList.contains('is-lookback');
    let st = look ? 'looking_back' : rev ? 'reverse' : '';
    let cls = look ? 'look' : 'rev';
    if (!st && mode === 'realistic' && hs && hs.draft) {
      st = 'draft_chip'; // slipstream cue (REALISM.md 5.3)
      cls = 'draft';
    }
    setText(R.statusText, st ? tr(st) : '');
    R.status.className = 'be-hbox be-status' + (st ? ' is-on ' + cls : '');
    if (hs) setText(R.resetWhy, hs.resetWhy ? tr(hs.resetWhy) : '');
  }
  // ---- REALISTIC extras per HUD frame (<= 30 Hz, no allocations)
  function ensureLd(snap) {
    const tk = getTrack();
    if (!tk || !(tk.length > 0)) return null;
    const phys = normalizePhysics(snap.physics ?? racePhysics ?? physicsForMode(mode));
    const key = lapProfKey(tk.id ?? trackId, phys);
    if (hs.ld && hs.ldKey === key) return hs.ld;
    hs.ld = createLapDelta({ length: tk.length, best: load(key) });
    hs.ldKey = key;
    hs.prevBestTicks = hs.ld.bestTicks;
    hs.ld.startLap();
    return hs.ld;
  }
  function closeLapReal(snap, lapNo, ticks) {
    if (hs.ldClosed === lapNo) return;
    hs.ldClosed = lapNo;
    const ld = ensureLd(snap);
    const rec = ld && ld.finishLap(ticks);
    if (rec) save(hs.ldKey, rec);
  }
  function updateReal(snap, me) {
    const rpmMax = me.rpmMax > 0 ? me.rpmMax : RPM_MAX_DEFAULT;
    const rpm = me.rpm > 0 ? me.rpm : approxRpm(me.speed || 0, me.throttle ?? (me.gas ? 1 : 0));
    hs.rpm = rpm;
    hs.rpmMax = rpmMax;
    const key = Math.round(rpm / 60) + rpmMax * 1000;
    if (key !== hs.revKey && revG && cvs.rw > 0) {
      hs.revKey = key;
      drawRevArc(revG, cvs.rw, cvs.rh, rpm, rpmMax);
    }
    // G-dot telemetry
    if (settings.telemetry && gdotG && cvs.gw > 0 && snap.tick !== hs.gTick) {
      const dt = hs.gTick >= 0 ? Math.min(0.25, Math.max(0, (snap.tick - hs.gTick) / 60)) : 1 / 60;
      hs.gTick = snap.tick;
      hs.grip = me.gripUse || 0;
      hs.lock = me.lock || 0;
      gdot.push(me.latG || 0, me.longG || 0, dt);
      if ((hs.frame & 1) === 0) gdot.draw(gdotG, cvs.gw, cvs.gh, { gripUse: me.gripUse || 0, lock: me.lock || 0 });
    }
    // slipstream chip
    const dr = (me.draft || 0) > 0.3;
    if (dr !== hs.draft) {
      hs.draft = dr;
      renderHudLang();
    }
    // wet / gravel entry toast (once per entry, throttled)
    const surf = me.surface || 'road';
    if (surf !== hs.surf) {
      hs.surf = surf;
      if ((surf === 'wet' || surf === 'gravel') && snap.tick - hs.surfAt > 90) {
        hs.surfAt = snap.tick;
        toast(tr(surf === 'wet' ? 'surf_wet' : 'surf_gravel'), 'warn');
      }
    }
    // lap delta vs the best lap on this track + physics
    const racing = snap.phase === 'racing' && !me.finished && me.lap >= 1 && hs.lapStartTick >= 0 && !(me.resetTicks > 0);
    const ld = ensureLd(snap);
    let txt = '';
    let cls = '';
    if (ld && racing) {
      const lapT = snap.tick - hs.lapStartTick;
      const moved = ld.sample(me.s, lapT);
      if (ld.hasBest && (moved || !hs.deltaTxt)) {
        const d = ld.delta(me.s, lapT);
        txt = formatDelta(d);
        cls = deltaClass(d);
      } else {
        txt = hs.deltaTxt;
        cls = hs.deltaCls || '';
      }
    } else if (ld && ld.hasBest && me.finished) {
      txt = hs.deltaTxt;
      cls = hs.deltaCls || '';
    }
    if (txt !== hs.deltaTxt || cls !== hs.deltaCls) {
      hs.deltaTxt = txt;
      hs.deltaCls = cls;
      setText(R.deltaText, txt);
      R.delta.className = 'be-hbox be-delta' + (txt ? ' is-on ' + cls : '');
    }
  }
  let lastMe = null;
  function playerSkill(me) {
    return (me && skillById(me.skill)) || skillForHero((me && (me.hero || me.livery?.character)) || livery.character);
  }
  let toastTimer = 0;
  function toast(text, kind = '') {
    R.toast.textContent = text;
    R.toast.className = 'be-toast ' + kind;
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
          toast(tr('hit'), 'warn');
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
      case 'ball_throw':
      case 'trap_drop':
        if (e.kartId === pid) haptic('medium');
        break;
      case 'skill_ready':
        if (e.kartId === pid) {
          haptic('success');
          restartAnim(R.skill, 'is-pop');
          toast(`${skillText(lang, playerSkill(lastMe)).name}: ${tr('ready')}`, 'skill');
        }
        break;
      case 'skill_use':
        if (e.kartId === pid) {
          const s = skillById(e.skill) || skillForHero(e.hero);
          toast(skillText(lang, s).name, 'skill');
          flash('gold');
          haptic('heavy');
        } else if (e.targetId === pid) {
          toast('! ' + tr('skill_warn'), 'warn');
          haptic('warning');
        }
        break;
      case 'skill_steal':
        if (e.from === pid) {
          toast(tr('item_stolen'), 'warn');
          haptic('warning');
        }
        break;
      case 'reset_start':
        if (e.kartId === pid && hs) {
          hs.pendingWhy = e.auto ? RESET_REASON_KEY[e.reason] || 'reset_stuck' : '';
          haptic('medium');
        }
        break;
      case 'reset_land':
        if (e.kartId === pid) haptic('heavy');
        break;
      case 'hop':
      case 'skill_land':
        if (e.kartId === pid) haptic('light');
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
    lastMe = me;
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
    const pct = Math.min(1, kmh / SPEED_MAX_KMH).toFixed(3);
    if (R.gauge.dataset.p !== pct) {
      R.gauge.dataset.p = pct;
      R.gauge.style.transform = `scaleX(${pct})`;
    }

    // lap tracking
    if (mode === 'realistic' && me.lap > hs.lap && hs.lap >= 1 && hs.lapStartTick >= 0) closeLapReal(snap, hs.lap, snap.tick - hs.lapStartTick);
    if (me.lap !== hs.lap) {
      if (me.lap >= 1) {
        hs.lapStartTick = snap.tick;
        hs.ld?.startLap();
      }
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

    // hero skill: icon + accent colour, charge ring (drains while the skill is active)
    const sk = playerSkill(me);
    if (sk.id !== hs.skillId) {
      hs.skillId = sk.id;
      R.skillIcon.innerHTML = SKILL_ICONS[sk.icon] || '';
      R.skill.dataset.icon = sk.icon;
      R.skill.style.setProperty('--sc', heroInfo(lang, sk.hero).colors?.accent || '#ff9f1c');
      const heroRec = HEROES.find((h) => h.id === sk.hero);
      R.skillFace.innerHTML = heroRec ? heroFace(heroRec, 'be-face') : '';
      R.skill.setAttribute('aria-label', skillText(lang, sk).name);
    }
    const skTicks = me.skillTicks | 0;
    const active = skTicks > 0;
    hs.skillMax = active ? Math.max(hs.skillMax, skTicks) : 0;
    const charge = Math.max(0, Math.min(1, Number(me.skillCharge01) || 0));
    const skReady = !active && snap.phase === 'racing' && !me.finished && (me.skillReady ?? charge >= 1);
    const ringV = (active ? (skTicks / hs.skillMax) * 100 : skReady ? 100 : charge * 100).toFixed(1);
    if (ringV !== hs.skillRing) {
      hs.skillRing = ringV;
      R.skillRing.setAttribute('stroke-dasharray', `${ringV} 100`);
    }
    if (skReady !== hs.skillReady || active !== hs.skillActive) {
      hs.skillReady = skReady;
      hs.skillActive = active;
      R.skill.classList.toggle('is-ready', skReady);
      R.skill.classList.toggle('is-active', active);
    }

    // reset: cooldown ring + the parachute banner while the kart is being dropped
    const resetting = (me.resetTicks | 0) > 0;
    const rcd = Math.max(0, Math.min(RESET_COOLDOWN_TICKS, me.resetCooldown | 0));
    const rRing = ((rcd / RESET_COOLDOWN_TICKS) * 100).toFixed(1);
    if (rRing !== hs.resetRing) {
      hs.resetRing = rRing;
      R.resetRing.setAttribute('stroke-dasharray', `${rRing} 100`);
      R.reset.classList.toggle('is-cool', rcd > 0 || resetting);
    }
    if (resetting !== hs.resetting) {
      hs.resetting = resetting;
      hs.resetWhy = resetting ? hs.pendingWhy || '' : '';
      hs.pendingWhy = '';
      R.reset.classList.toggle('is-cool', rcd > 0 || resetting);
      hud.classList.toggle('is-resetting', resetting);
      if (resetting) restartAnim(R.resetBanner, 'is-anim');
      renderHudLang();
    }

    // reverse gear: brake label "R" + status tag
    const reverse = !!me.reverse && !resetting && !me.finished;
    if (reverse !== hs.reverse) {
      hs.reverse = reverse;
      hud.classList.toggle('is-reverse', reverse);
      renderHudLang();
    }
    // first time the player stops: tell them how to reverse (hold BRAKE), max 3 times ever
    if (!quickMode && snap.phase === 'racing' && !me.finished && !resetting && (me.spinTicks | 0) <= 0) {
      if (Math.abs(me.speed) > 4) {
        hs.moved = true;
        hs.stillTicks = -1;
      } else if (hs.moved && Math.abs(me.speed) < 0.6 && !me.reverse && !me.brake) {
        if (hs.stillTicks < 0) hs.stillTicks = snap.tick; // tick the stop began
        if (snap.tick - hs.stillTicks >= 45 && !hs.revHinted) {
          const n = load(K_REVHINT) | 0;
          if (n < 3) {
            hs.revHinted = true;
            save(K_REVHINT, n + 1);
            toast(tr('rev_hint'), 'warn');
            restartAnim(R.brake, 'is-hint');
            setTimeout(() => R.brake.classList.remove('is-hint'), 3200);
          }
        }
      } else hs.stillTicks = -1;
    }

    // rear-view hint: the first time a kart sits close behind, point at the look-back button
    if (!quickMode && !rearHintShown && !lookedBack && snap.phase === 'racing' && !me.finished && me.lap >= 1) {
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
      if (mode === 'realistic' && hs.lapStartTick >= 0) closeLapReal(snap, hs.lap, (me.finishTick >= 0 ? me.finishTick : snap.tick) - hs.lapStartTick);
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
    if (mode === 'realistic') updateReal(snap, me);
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
    {
      const phys = normalizePhysics(result.physics ?? racePhysics ?? physicsForMode(mode));
      const box = $('resPhys');
      box.dataset.phys = phys;
      box.classList.toggle('is-on', mode === 'realistic' || phys === 'real');
      setText($('resPhysText'), tr(phys === 'real' ? 'physics_real' : 'physics_arcade'));
      const prev = hs && hs.prevBestTicks > 0 ? hs.prevBestTicks : 0;
      const dEl = $('resDelta');
      if (mode === 'realistic' && prev && me && me.bestLapTicks > 0) {
        const d = (me.bestLapTicks - prev) / 60;
        setText(dEl, `${tr('res_vs_best')}: ${formatDelta(d)}`);
        dEl.className = 'is-' + deltaClass(d);
      } else {
        setText(dEl, '');
        dEl.className = '';
      }
    }
    $('resTable').innerHTML = result.table
      .map((r) => {
        const time = r.finishTick >= 0 ? formatTime(finishToRaceTicks(r.finishTick)) : tr('dnf');
        return `<tr class="${r.isPlayer ? 'is-you' : ''}${r.isHuman && !r.isPlayer ? ' is-human' : ''}">
          <td><span class="be-rank r${r.rank}">${r.rank}</span></td>
          <td class="be-res-kart">${resultPortrait(r)}</td>
          <td class="be-res-name">${escapeHtml(r.isPlayer ? (result.online ? r.name : tgUserName() || (r.name === 'You' ? '' : r.name)) || tr('lb_you') : r.name)} <small>${r.isHuman && !r.isPlayer ? '' : '#' + (r.livery?.number ?? '')}</small></td>
          <td class="be-res-time">${time}${r.estimated ? ` <small>${tr('est')}</small>` : ''}</td>
          <td class="be-res-best">${r.bestLapTicks > 0 ? formatTime(r.bestLapTicks) : '--'}</td></tr>`;
      })
      .join('');
  }
  function showResults(result) {
    if (!result) return;
    if (result.online) {
      // online races are not replayable: no personal stats / best times from them
      lastResult = { ...result, _newBest: false };
      show('results');
      renderResults(lastResult);
      haptic(result.playerRank <= 3 ? 'success' : 'warning');
      return;
    }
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
      paused
        ? (controls.getInput(),
          { left: false, right: false, gas: false, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false })
        : controls.getInput(),
    /** HUD boxes (ROUND3.md 6.1) for a w x h safe area: {name: {x, y, w, h}}. */
    layoutRects: (w, h) => layoutRects(w, h, { autoGas: settings.autoGas, real: mode === 'realistic' }),
    /** Graphics style: 'cartoon' | 'realistic'. setMode() from outside never calls handlers.onMode. */
    getMode: () => mode,
    setMode: (m) => setMode(m, { silent: true, force: true }),
    /** Physics of the race on screen ('arcade'|'real', e.g. an online room's); null = follow the mode. */
    setRacePhysics(p) {
      racePhysics = p == null ? null : normalizePhysics(p);
      renderMode();
    },
    getPhysics: () => racePhysics || physicsForMode(mode),
    getLivery: () => ({ ...livery }),
    setLivery: (l) => updateLivery(l, { silent: true }),
    /** Draw only the minimap (online "Get ready" wait: the HUD is not updated yet, the map should not be empty). */
    drawMap(snap, playerId = 0) {
      const tk = getTrack();
      if (tk && !minimap.hasTrack) {
        minimap.setTrack(tk);
        R.mini.classList.add('is-on');
      }
      if (minimap.hasTrack && snap) minimap.draw(snap, playerId);
    },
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
    getSettings: () => ({ ...settings, mode, lang, engineVolume: volumes.engine }),
    /** Set a slider value from outside (0..1); only 'engine' has a slider today. */
    setVolume(name, v) {
      if (name !== 'engine') return;
      volumes.engine = Math.max(0, Math.min(1, +v || 0));
      renderVolumes();
    },
    setLanguage,
    getLanguage: () => lang,
    /** Translate a UI string in the current language. */
    tr: (key, vars) => tr(key, vars),
    /** Add an extra screen (e.g. the online lobby): shown with showScreen(name). */
    addScreen(name, el, back) {
      screens[name] = el;
      if (back) extraBacks[name] = back;
      wrap.insertBefore(el, wrap.querySelector('.be-rotate'));
      for (const n of el.querySelectorAll('[data-t]')) n.textContent = tr(n.dataset.t);
    },
    showScreen: (name) => show(name),
    /** Online mode: hides retry / garage, shows lobby / leave on the results. */
    setOnline(on, { isHost = false, note = '' } = {}) {
      wrap.classList.toggle('is-online', !!on);
      const lbl = $('netLobbyLabel');
      lbl.dataset.t = isHost ? 'net_lobby' : 'net_to_lobby';
      setText(lbl, tr(lbl.dataset.t));
      setText($('resNet'), note || '');
    },
    /** Persistent small note on the HUD (get ready / reconnecting / waiting); '' hides it. */
    netNote(text, kind = '') {
      const el = R.netNote;
      setText(el, text || '');
      el.className = 'be-netnote' + (text ? ' is-on' : '') + (kind ? ' ' + kind : '');
    },
    toast,
    haptic,
    /** Camera view: 'chase' | 'close' | 'helmet' (persisted). Render-only. */
    getCameraMode: () => camMode,
    setCameraMode(m) {
      if (!CAM_MODES.includes(m)) return;
      camMode = m;
      save(K_CAM, m);
      applyCamera(false);
    },
    cycleCamera,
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
      window.removeEventListener('resize', onResize);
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

const FRIENDS_ICON = `<svg class="be-friends-ic" viewBox="0 0 48 32" aria-hidden="true"><g stroke="#1b1030" stroke-width="3" stroke-linejoin="round">
<circle cx="16" cy="11" r="7" fill="#ffd23f"/><path d="M3 30c0-8 6-12 13-12s13 4 13 12z" fill="#ffd23f"/>
<circle cx="33" cy="10" r="6" fill="#fff"/><path d="M24 29c1-7 5-10 10-10s11 3 11 10z" fill="#fff"/></g></svg>`;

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
    <button class="be-btn be-btn-friends" data-a="friends" data-r="friendsBtn">${FRIENDS_ICON}<span data-t="friends"></span><small class="be-soon" data-t="friends_soon"></small></button>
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
    <div class="be-modesw" data-r="modeSw" role="group">
      <button data-a="mode" data-v="cartoon"><span data-t="mode_cartoon"></span></button><button data-a="mode" data-v="realistic"><span data-t="mode_realistic"></span></button>
    </div>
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
      <div class="be-physchip" data-r="physChip"><b data-r="physChipText"></b><small data-t="times_separate"></small></div>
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
          <div class="be-hero-skill">
            <span class="be-hero-skill-icon" data-r="heroSkillIcon"></span>
            <span class="be-hero-skill-txt"><b><i data-t="hero_skill"></i><span data-r="heroSkillName"></span></b><small data-r="heroSkillDesc"></small></span>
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
        <h3 class="be-coinhead"><span data-t="coin"></span><span class="be-ticker" data-r="coinTicker"></span></h3>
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
    <div class="be-row be-row-vol"><span data-t="engine_vol"></span><input class="be-range be-vol" data-r="engineVol" type="range" min="0" max="100" step="5" value="35" aria-label="engine volume" /><b class="be-vol-val" data-r="engineVolVal">35%</b></div>
    <div class="be-row"><span data-t="haptics"></span><button class="be-tog" data-a="toggle" data-k="haptics"><i></i><b class="be-tog-label"></b></button></div>
    <div class="be-row be-row-wide be-row-hint"><span><span data-t="auto_gas"></span><small data-t="auto_gas_hint"></small></span><button class="be-tog" data-a="toggle" data-k="autoGas"><i></i><b class="be-tog-label"></b></button></div>
    <div class="be-row be-row-wide"><span data-t="quality"></span><div class="be-seg">
      <button data-a="quality" data-v="low" data-t="q_low"></button><button data-a="quality" data-v="medium" data-t="q_medium"></button><button data-a="quality" data-v="high" data-t="q_high"></button>
    </div></div>
    <div class="be-row be-row-wide be-row-hint be-row-mode"><span><span data-t="mode_label"></span><small data-t="mode_hint"></small><small class="be-mode-lock" data-r="modeLock" data-t="mode_next_race"></small></span><div class="be-seg be-seg-mode" data-r="modeSeg">
      <button data-a="mode" data-v="cartoon" data-t="mode_cartoon"></button><button data-a="mode" data-v="realistic" data-t="mode_realistic"></button>
    </div></div>
    <div class="be-row be-row-wide be-row-hint be-row-real"><span><span data-t="telemetry"></span><small data-t="telemetry_hint"></small></span><button class="be-tog" data-a="toggle" data-k="telemetry"><i></i><b class="be-tog-label"></b></button></div>
    <div class="be-row be-row-wide"><span data-t="language"></span><div class="be-seg">
      <button data-a="lang" data-lang-btn="ka">ქართული</button><button data-a="lang" data-lang-btn="en">English</button>
    </div></div>
  </div>
</section>

<section class="be-screen be-panel be-leaderboard" data-r="leaderboard">
  <header class="be-head"><button class="be-back" data-a="back" aria-label="back">‹</button><h2 data-t="lb_title"></h2></header>
  <p class="be-note" data-t="lb_soon"></p>
  <ol class="be-lb be-scroll" data-r="lbList"></ol>
</section>

<section class="be-screen be-hud" data-r="hud">
  <div class="be-safe" data-r="safe"></div>
  <div class="be-flash" data-r="flash"></div>
  <div class="be-hbox be-pos" data-h="pos"><b data-r="pos">1</b><span class="be-pos-side"><i data-r="posOrd"></i><em data-r="posTotal">/8</em></span></div>
  <div class="be-hbox be-lap" data-h="lap"><span data-t="lap"></span><b data-r="lap">1</b><i data-r="laps">/3</i></div>
  <div class="be-hbox be-timer" data-h="timer" data-r="timer">0:00.00</div>
  <div class="be-hbox be-laptime" data-h="lapTime" data-r="lapTime"></div>
  <div class="be-hbox be-status" data-h="status" data-r="status"><b data-r="statusText"></b></div>
  <button class="be-hbox be-hbtn be-resetbtn" data-h="reset" data-r="reset" aria-label="reset">${RESET_ICON}<svg class="be-ring " viewBox="0 0 100 100" aria-hidden="true"><circle class="be-ring-bg" cx="50" cy="50" r="44"/><circle class="be-ring-fg" cx="50" cy="50" r="44" pathLength="100" data-r="resetRing" stroke-dasharray="0 100"/></svg></button>
  <button class="be-hbox be-hbtn be-pausebtn" data-h="pause" data-a="pause" aria-label="pause"><i></i><i></i></button>
  <div class="be-hbox be-miniwrap" data-h="minimap"><canvas class="be-mini" data-r="mini"></canvas></div>
  <button class="be-hbox be-hbtn be-camera" data-h="camera" data-r="camera" aria-label="camera"><span class="be-cam-icon" data-r="cameraIcon"></span></button>
  <button class="be-hbox be-hbtn be-lookback" data-h="lookBack" data-r="lookBack" aria-label="look back">${LOOKBACK_ICON}</button>
  <button class="be-hbox be-hbtn be-item" data-h="item" data-r="item" aria-label="item">
    <span class="be-item-slot" aria-hidden="true"></span>
    <span class="be-item-icon" data-r="itemIcon"></span>
    <svg class="be-ring " viewBox="0 0 100 100" aria-hidden="true"><circle class="be-ring-bg" cx="50" cy="50" r="44"/><circle class="be-ring-fg" cx="50" cy="50" r="44" pathLength="100" data-r="itemRing" stroke-dasharray="0 100"/></svg>
    <span class="be-pill be-item-name" data-r="itemName"></span>
  </button>
  <button class="be-hbox be-hbtn be-skill" data-h="skill" data-r="skill" aria-label="skill">
    <span class="be-skill-icon" data-r="skillIcon"></span>
    <span class="be-skill-face" data-r="skillFace" aria-hidden="true"></span>
    <svg class="be-ring " viewBox="0 0 100 100" aria-hidden="true"><circle class="be-ring-bg" cx="50" cy="50" r="44"/><circle class="be-ring-fg" cx="50" cy="50" r="44" pathLength="100" data-r="skillRing" stroke-dasharray="0 100"/></svg>
    <span class="be-pill be-skill-ready" data-t="ready"></span>
  </button>
  <button class="be-hbox be-pedal be-brake" data-h="brake" data-r="brake" aria-label="brake"><span class="be-pedal-grip" aria-hidden="true"></span><b data-r="brakeLabel"></b></button>
  <button class="be-hbox be-pedal be-gas" data-h="gas" data-r="gas" aria-label="gas"><span class="be-pedal-grip" aria-hidden="true"></span><b data-t="gas"></b></button>
  <button class="be-hbox be-hbtn be-steer be-left" data-h="left" data-r="left" aria-label="left"><svg viewBox="0 0 40 40"><path d="M28 5L9 20l19 15z"/></svg></button>
  <button class="be-hbox be-hbtn be-steer be-right" data-h="right" data-r="right" aria-label="right"><svg viewBox="0 0 40 40"><path d="M12 5l19 15-19 15z"/></svg></button>
  <div class="be-hbox be-gdot" data-h="gdot"><canvas data-r="gdot"></canvas></div>
  <div class="be-hbox be-delta" data-h="delta" data-r="delta"><b data-r="deltaText"></b></div>
  <div class="be-hbox be-speedo" data-h="speedo">
    <canvas class="be-rev" data-r="rev"></canvas>
    <div class="be-speed"><i class="be-gear" data-r="gear" aria-hidden="true">R</i><b data-r="speed">0</b><small data-t="kmh"></small></div>
    <div class="be-speedbar"><i data-r="gauge"></i></div>
  </div>
  <div class="be-hbox be-zone" data-h="center">
    <div class="be-center" data-r="center"></div>
    <div class="be-banner" data-r="banner"></div>
    <div class="be-resetbanner" data-r="resetBanner">${RESET_ICON}<span><b data-t="reset"></b><small data-r="resetWhy"></small></span></div>
  </div>
  <div class="be-netnote" data-r="netNote"></div>
  <div class="be-hbox be-toastbox" data-h="toast"><span class="be-toast" data-r="toast"></span></div>
  <div class="be-hbox be-wrong" data-h="wrong" data-r="wrong"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5a7 7 0 1 1-6.6 4.7" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><path d="M2 5.5l3.5 6 5-4.5z" fill="currentColor"/></svg><b data-t="wrong_way"></b></div>
  <div class="be-coach" data-r="coach">
    <h4 data-t="coach_title"></h4>
    <p class="g"><i></i><span data-t="coach_gas"></span></p>
    <p class="b"><i></i><span data-t="coach_brake"></span></p>
    <p class="r"><i></i><span data-t="coach_reset"></span></p>
  </div>
  <div class="be-pause" data-r="pauseOv">
    <div class="be-pause-box">
      <h2 data-t="paused"></h2>
      <button class="be-btn be-btn-play" data-a="resume" data-t="resume"></button>
      <div class="be-pause-row">
        <button class="be-btn" data-a="retry" data-t="retry"></button>
        <button class="be-btn" data-a="menu" data-t="quit"></button>
      </div>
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
    <div class="be-res-phys" data-r="resPhys"><b data-r="resPhysText"></b><span data-r="resDelta"></span></div>
    <div class="be-res-btns">
      <button class="be-btn be-btn-play" data-a="retry"><span data-t="retry"></span><i>↻</i></button>
      <button class="be-btn" data-a="resultsGarage" data-t="garage"></button>
      <button class="be-btn" data-a="menu" data-t="menu"></button>
      <button class="be-btn be-btn-play be-net-only" data-a="netLobby"><span data-r="netLobbyLabel" data-t="net_lobby"></span></button>
      <button class="be-btn be-net-only" data-a="netLeave" data-t="net_leave"></button>
    </div>
    <div class="be-res-net be-net-only" data-r="resNet"></div>
  </div>
  <div class="be-res-right be-scroll"><table class="be-res-table"><tbody data-r="resTable"></tbody></table></div>
</section>

<div class="be-rotate"><div class="be-phone"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 15l2.2-4.6A2 2 0 0 1 8 9.3h6.4a2 2 0 0 1 1.6.8L19 14h1v3H4z" fill="currentColor"/><circle cx="8" cy="17.5" r="2.4" fill="currentColor"/><circle cx="17" cy="17.5" r="2.4" fill="currentColor"/></svg></div><p data-t="rotate"></p><p class="be-rotate-alt" data-r="rotateAlt"></p></div>
`;
