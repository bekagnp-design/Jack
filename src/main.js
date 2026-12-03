// App entry: wires sim + render + UI + audio with a fixed-tick accumulator loop.
// Owned by the INTEGRATION builder. Loop shape: sim at exactly 60 Hz, render at display
// rate with interpolation (alpha), events from EVERY sim tick forwarded to audio, fx
// (renderer.event) and UI (haptics/flashes).
//
// Flow: title -> (garage: driver / kart body / paint) -> track select -> race -> results ->
// retry (same track) / garage / menu.
// KartCoin quick race (race.html?quick=1&team=PEPE&daily=1&from=site, SITE.md): no title /
// garage; the team's hero, cartoon mode, 1 lap, daily seed + track; start card -> race ->
// quick result card (src/quick/) -> again (same seed, no reload) / share / back to the site.
// Not sim code: Date.now / performance.now / Math.random are fine here.

import { createRace, step, snapshot } from './sim/race.js';
import { buildTrack } from './sim/track.js';
import { trackById } from './sim/tracks/index.js';
import { createRecorder } from './sim/replay.js';
import { botInput } from './sim/ai.js';
import { DT, COUNTDOWN_TICKS } from './sim/constants.js';
import { createRenderer } from './render/index.js';
import { createKartPreview } from './render/preview.js';
import { createUI } from './ui/index.js';
import { tgUserName, getTg } from './ui/telegram.js';
import { createAudio } from './audio/index.js';
import { applyLineup } from './lineup.js';
import { netAvailable } from './net/config.js';
import { roomCodeFromUrl } from './net/room.js';
import { getMode, setMode as storeMode, modeParam, physicsForMode } from './mode.js';
import { parseQuickParams, teamLivery, teamHero, quickRaceOptions, leagueMode } from './quick/params.js';
import { goFullscreen, canFullscreen } from './quick/fullscreen.js';
import { createQuick } from './quick/index.js';
import { submitQuick, loadLeague } from './quick/league-client.js';
import { quickScore } from './kc/daily.js';
import { trackInfo } from './ui/roster.js';

const MAX_STEPS_PER_FRAME = 5; // avoid a spiral of death on slow phones
const PLAYER_ID = 0;

// quality auto-detect: drop to low if the average frame time is above this over a window
const AUTO_Q_WINDOW_MS = 2000;
const AUTO_Q_LIMIT_MS = 22;
const AUTO_Q_LIMIT_REAL_MS = 32; // realistic + governor: only a severe overrun skips the graded steps
const AUTO_Q_WARMUP_MS = 1000; // ignore shader-compile hiccups right after GO

// arcade bests keep the old key; realistic-physics times are ranked separately (REALISM.md 1.3)
const K_BEST = (trackId, physics = 'arcade') => (physics === 'real' ? `be.best.${trackId}.real` : `be.best.${trackId}`);
const loadJSON = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null');
  } catch {
    return null;
  }
};
const saveJSON = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};

// ------------------------------------------------------------------ Telegram
const tg = window.Telegram?.WebApp;
try {
  tg?.ready?.();
  tg?.expand?.();
} catch {}

// ------------------------------------------------------------------ modules
// KartCoin quick race (?quick=1): params + today's race options (seed, track, 1 lap)
const QP = parseQuickParams(location.search);
const QUICK = QP.quick;
// daily options are re-read before each daily start (the page can stay open past UTC midnight)
let quickOpts = QUICK ? quickRaceOptions(QP) : null;
let quick = null; // createQuick() overlay (quick mode only, created at boot)
let quickRun = null; // per quick race: {seed, livery, finishAt, shown, submitted, submitP, card}
let canvas = document.getElementById('game');
const uiRoot = document.getElementById('ui');
// garage track select persists 'be.track' (ui/index.js); unknown ids -> Lake Forest
let track = buildTrack(trackById(QUICK ? quickOpts.trackId : loadJSON('be.track')));
const RENDER_OPTS = { maxDpr: 1.75, playerId: PLAYER_ID, governor: true }; // governor: realistic-mode stepwise auto quality (REALISM.md 3.10)
// graphics / HUD / audio style (REALISM.md 1): ?mode= wins for this page load, else be.mode;
// the quick race is always cartoon (Crazy Chicken Kart feel), without storing it
let curMode = QUICK ? 'cartoon' : modeParam(location.search) ?? getMode();
let renderer = createRenderer(canvas, track, { quality: 'medium', mode: curMode, ...RENDER_OPTS });
const audio = createAudio();
const URLP = new URLSearchParams(location.search);
const TEST_MODE = URLP.get('test') === '1';

let race = null;
let recorder = null;
let prevSnap = null;
let curSnap = null;
let acc = 0;
let last = performance.now();
let running = false; // sim ticking
let paused = false;
let resultShown = false;
let lastReplay = null;
let raceOpts = { physics: 'arcade', laps: 3 }; // options of the race on screen (replay header)

// quality state
let quality = 'medium';
let userPickedQuality = false;
let initDone = false;
let qWinStart = 0;
let qWinFrames = 0;
let qWinTime = 0;
let racingSince = -1;

// ------------------------------------------------------------------ online state
// "Play with friends" (NETCODE.md): src/online.js (lobby + room) is loaded on first use;
// during an online race `net` (race-net.js) drives `race` on the shared race clock.
let onlineMod = null; // dynamic import of ./online.js
let online = null; // createOnline() controller
let net = null; // createNetRace() while an online race runs
let netGo = null; // the room 'start' info of that race
let netLog = []; // QA: recent remote-kart events seen here (window.__game.online())
const NET_ON = netAvailable();

const ui = createUI(uiRoot, {
  track,
  mode: curMode,
  onMode: (m) => applyMode(m),
  netAvailable: NET_ON,
  onFriends: () => openOnline(),
  onNetLobby: () => netBackToLobby(),
  onNetLeave: () => leaveOnline(),
  quick: QUICK, // quick race: no GAS / BRAKE / look-back hints in the HUD
  onLanguage: () => {
    online?.applyLang();
    quick?.refreshLang();
    // keep the KartCoin site (index.html) in the same language as the quick race
    if (QUICK) try { localStorage.setItem('kc.lang', ui.getLanguage()); } catch {}
  },
  onStart: (livery, trackId) => startRace(livery, trackId),
  onRestart: () => (QUICK ? quickAgain() : startRace(ui.getLivery())), // same track (quick: same seed)
  onMenu: () => (QUICK ? quickBack() : net ? leaveOnline() : goMenu()),
  onToggleMusic: (on) => audio.setMusic(on),
  onToggleSfx: (on) => audio.setSfx(on),
  onToggleAutoGas: (on) => {
    autoGasOn = !!on;
  },
  volumes: { engine: audio.getSettings?.().engine ?? 0.35 },
  onVolume: (name, v) => audio.setVolume?.(name, v),
  onVolumeCommit: () => audio.ui?.('toggle'),
  onQuality: (level) => {
    if (initDone) userPickedQuality = true; // the very first call is the persisted setting
    applyQuality(level);
  },
  onPause: (on) => setPaused(on),
  onCamera: (mode) => {
    renderer?.setViewMode?.(mode);
    audio.setCamera?.(mode);
  }, // render-only view (chase | close | helmet)
  preview: (host, livery, opts) => {
    try {
      return createKartPreview(host, livery, { mode: opts?.mode ?? curMode });
    } catch (err) {
      console.warn('[main] 3D preview unavailable', err);
      return null;
    }
  },
});
ui.setTrack(track);

// ?lang=ka | ?lang=en forces the UI language (QA screenshots, shared links)
{
  const l = URLP.get('lang');
  if (l === 'ka' || l === 'en') ui.setLanguage(l);
  // KartCoin is Georgian first: the quick race follows the site's language (localStorage kc.lang,
  // src/site/i18n.js), else Georgian unless a game language was chosen
  else if (QUICK) {
    let siteLang = null;
    try { siteLang = localStorage.getItem('kc.lang'); } catch {}
    if (siteLang === 'ka' || siteLang === 'en') ui.setLanguage(siteLang);
    else if (!(loadJSON('be.settings') || {}).lang) ui.setLanguage('ka');
  }
}
// auto-gas is applied inside ui.getInput() (gas = !brake); main only mirrors the flag for QA
let autoGasOn = !!ui.getSettings().autoGas;

// UI click sounds: one delegated listener on the UI root (capture, before the screen
// changes), mapped from the button's action name
const UI_SOUND_OF = {
  back: 'back', tracksBack: 'back', menu: 'back', resume: 'back',
  toggle: 'toggle', lang: 'toggle', langToggle: 'toggle', quality: 'toggle', pause: 'toggle',
  hero: 'select', heroStep: 'select', body: 'select', color: 'select', coin: 'select', tab: 'select', track: 'select',
};
uiRoot.addEventListener(
  'click',
  (e) => {
    const el = e.target?.closest?.('[data-a], .be-back');
    if (!el || !uiRoot.contains(el)) return;
    audio.unlock?.();
    audio.ui?.(UI_SOUND_OF[el.dataset.a] || 'click');
  },
  true
);

audio.setMode?.(curMode);
audio.setBody?.(ui.getLivery().body);

/**
 * The settings row / garage toggle (menus only: the HUD greys it). Hot switch: the renderer swaps
 * materials / lights / post / karts in place, audio changes the engine voice. The sim physics of
 * the NEXT offline race follows (physicsForMode); a race already created never changes.
 */
function applyMode(m) {
  m = storeMode(m);
  if (m === curMode) return;
  curMode = m;
  audio.setMode?.(m);
  ui.setMode?.(m);
  try {
    const p = renderer.setMode?.(m);
    p?.catch?.((err) => console.warn('[main] realistic textures failed', err));
  } catch (err) {
    console.warn('[main] mode switch failed in the renderer', err);
  }
  renderer.resize?.();
}

// UI settings are the source of truth for the music/sfx toggles (audio persists its own copy)
{
  const s = ui.getSettings();
  audio.setMusic(s.music !== false);
  audio.setSfx(s.sfx !== false);
}
queueMicrotask(() => {
  initDone = true;
  // the governor's last stable tier from a previous session (REALISM.md 3.10); only downward,
  // and only while the player has not picked a quality
  try {
    const g = localStorage.getItem('be.gov');
    const rank = { low: 0, medium: 1, high: 2 };
    if (curMode === 'realistic' && !userPickedQuality && g in rank && rank[g] < rank[quality]) {
      applyQuality(g);
      ui.setQuality?.(g);
    }
  } catch {
    /* private mode */
  }
});

function applyQuality(level) {
  if (!['low', 'medium', 'high'].includes(level)) return;
  quality = level;
  renderer.setQuality(level);
  resetQualityWindow();
}

function resetQualityWindow() {
  qWinStart = 0;
  qWinFrames = 0;
  qWinTime = 0;
}

function sampleFrameTime(now, frameMs) {
  if (userPickedQuality || quality === 'low' || !running || paused || document.hidden) return resetQualityWindow();
  if (!race || race.phase !== 'racing') return;
  if (racingSince < 0) racingSince = now;
  if (now - racingSince < AUTO_Q_WARMUP_MS) return;
  if (frameMs > 1000) return; // a tab switch / debugger stop is not a frame
  if (!qWinStart) qWinStart = now;
  qWinFrames++;
  qWinTime += frameMs;
  if (now - qWinStart >= AUTO_Q_WINDOW_MS) {
    const avg = qWinTime / Math.max(1, qWinFrames);
    // realistic mode: the stepwise governor (render/world/realism.js) owns the tier; this coarse
    // drop stays only as the emergency brake for a really slow device
    const limit = renderer.mode === 'realistic' && renderer.governor?.enabled ? AUTO_Q_LIMIT_REAL_MS : AUTO_Q_LIMIT_MS;
    if (avg > limit) {
      console.info(`[main] avg frame ${avg.toFixed(1)} ms > ${limit} ms: quality -> low`);
      applyQuality('low');
      ui.setQuality?.('low');
    }
    resetQualityWindow();
  }
}

// ------------------------------------------------------------------ flow
function makeIdleScene() {
  const livery = ui.getLivery();
  const idle = applyLineup(createRace({ seed: 1, track, player: { livery }, physics: physicsForMode(curMode) }), livery);
  prevSnap = curSnap = snapshot(idle);
}

function goMenu() {
  disposeNet();
  ui.setOnline(false);
  running = false;
  paused = false;
  race = null;
  renderer.reset?.();
  makeIdleScene();
  renderer.setCameraMode?.('orbit');
  ui.showMenu();
  audio.setScene?.('menu');
}

// Track select: rebuild the track + renderer (on a fresh canvas / WebGL context) only when
// the chosen track differs from the loaded one. Falls back to Lake Forest if a theme fails.
function switchTrack(id) {
  const def = trackById(id);
  if (!def || def.id === track.id) return;
  const make = (d) => {
    const tk = buildTrack(d);
    try {
      renderer.dispose();
      renderer.renderer?.forceContextLoss?.();
    } catch {}
    const fresh = document.createElement('canvas');
    fresh.id = canvas.id;
    fresh.className = canvas.className;
    canvas.replaceWith(fresh);
    canvas = fresh;
    renderer = createRenderer(canvas, tk, { quality, mode: curMode, ...RENDER_OPTS });
    track = tk;
  };
  try {
    make(def);
  } catch (err) {
    console.warn(`[main] track "${def.id}" failed to load, falling back to Lake Forest`, err);
    make(trackById('lake'));
  }
  ui.setTrack(track);
  renderer.resize?.();
}

/**
 * @param {Object} [o] quick race: {seed, laps, hold}; hold = build the grid, wait for the start tap
 */
function startRace(livery, trackId, o = {}) {
  audio.unlock();
  if (trackId) switchTrack(trackId);
  const seed = o.seed ?? (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0; // future: server seed
  livery = livery || ui.getLivery();
  const physics = physicsForMode(curMode); // offline races follow the mode; carried in the replay header
  race = createRace({ seed, track, player: { livery, name: tgUserName() || undefined }, botCount: 7, physics, laps: o.laps });
  raceOpts = { physics, laps: race.laps };
  ui.setRacePhysics?.(physics);
  audio.setBody?.(livery.body);
  audio.setCamera?.(ui.getCameraMode?.());
  // bots: 7 other heroes + varied kart bodies, picked from the seed (cosmetic only)
  applyLineup(race, livery);
  recorder = createRecorder();
  ap.tick = -1;
  prevSnap = curSnap = snapshot(race);
  acc = 0;
  last = performance.now();
  running = true;
  paused = false;
  resultShown = false;
  racingSince = -1;
  resetQualityWindow();
  renderer.reset?.();
  renderer.setCameraMode?.('chase');
  audio.setTrack?.(track.id);
  if (QUICK) quickRaceCreated(livery, seed);
  if (o.hold) {
    // quick race: the grid behind the start card; quickBegin() starts the clock
    running = false;
    ui.hideAll();
    audio.setScene?.('menu');
    return;
  }
  ui.showHud();
  audio.setScene?.('race', { restart: true });
}

function setPaused(on) {
  if (!race || !running) return;
  if (net) {
    // online: the shared race clock cannot stop; the overlay only blocks the controls
    paused = false;
    return;
  }
  paused = !!on;
  quick?.setPaused(paused);
  acc = 0;
  last = performance.now();
  if (race.phase !== 'finished') audio.setScene?.(paused ? 'pause' : 'race');
}

function finishIfDone() {
  if (race.phase !== 'finished' || resultShown) return;
  resultShown = true;
  const result = race.result;
  lastReplay = {
    v: recorder.version ?? 2,
    seed: race.seed,
    track: track.id,
    livery: race.karts[PLAYER_ID].livery,
    log: recorder.toBase64(),
    hash: result?.hash,
    physics: raceOpts.physics,
    laps: raceOpts.laps,
  };
  if (QUICK) {
    running = false;
    quickRaceEnded();
    return;
  }
  // best time per track and physics (local)
  if (result && result.playerFinishTick >= 0) {
    const best = loadJSON(K_BEST(track.id, raceOpts.physics)) || {};
    const me = result.table.find((r) => r.isPlayer);
    let changed = false;
    if (!(best.finishTick > 0) || result.playerFinishTick < best.finishTick) {
      best.finishTick = result.playerFinishTick;
      best.at = Date.now();
      changed = true;
    }
    if (me && me.bestLapTicks > 0 && (!(best.lapTicks > 0) || me.bestLapTicks < best.lapTicks)) {
      best.lapTicks = me.bestLapTicks;
      changed = true;
    }
    if (changed) saveJSON(K_BEST(track.id, raceOpts.physics), best);
  }
  running = false;
  ui.showResults(result);
  audio.setScene?.('results');
}

// ------------------------------------------------------------------ quick race (KartCoin)
const QUICK_CARD_DELAY_MS = 1500; // the FINISH banner plays before the result card
const K_QBEST = (key) => `kc.best.${key}`; // best daily score per UTC day (local)

/** startRace() hook: a fresh quick race on screen (the same seed again for AGAIN). */
function quickRaceCreated(livery, seed) {
  quickRun = { seed, livery, opts: quickOpts, finishAt: -1, shown: false, submitted: false, submitP: null, card: null };
  quick.raceStarted();
}

// the team's hero in its flavour kart; a livery the player saved in the garage for the same
// hero keeps its own body / paint (the raw be.livery: never the garage's defaults)
// no ?team= (e.g. the installed home-screen app): the league team picked on the site
// (kc.player, src/kc/league.js) before the garage hero
const quickTeam = () => QP.team || (teamHero(String(loadJSON('kc.player')?.team || '').toUpperCase()) ? String(loadJSON('kc.player').team).toUpperCase() : '');
const quickLivery = () => teamLivery(quickTeam(), loadJSON('be.livery'));

/** Daily race: a new UTC day since the options were made -> today's seed + track. */
function refreshQuickOpts() {
  if (!quickOpts?.daily) return false;
  const fresh = quickRaceOptions(QP);
  if (fresh.key === quickOpts.key) return false;
  quickOpts = fresh;
  return true;
}

function quickPrepare() {
  refreshQuickOpts();
  const livery = quickLivery();
  startRace(livery, quickOpts.trackId, { seed: quickOpts.seed, laps: quickOpts.laps, hold: true });
  quick.showStart({ livery, opts: quickOpts });
  // the league client (supabase-js) loads while the start card is up, not mid-race
  setTimeout(() => loadLeague(), 1200);
}

/** Start tap: the clock runs (the countdown 3-2-1-GO stays). */
function quickBegin() {
  if (!race || running || race.phase === 'finished') return;
  if (refreshQuickOpts()) {
    // the start card sat past UTC midnight: race today's daily race, not yesterday's
    startRace(quickRun?.livery || quickLivery(), quickOpts.trackId, { seed: quickOpts.seed, laps: quickOpts.laps });
    return;
  }
  audio.unlock?.();
  acc = 0;
  last = performance.now();
  running = true;
  paused = false;
  ui.showHud();
  audio.setScene?.('race', { restart: true });
}

/** Per frame while a quick race is on screen: ⚡ button, hints, the result card after the finish. */
function quickFrame() {
  if (!quick || !race || !quickRun || !curSnap) return;
  quick.update(curSnap, PLAYER_ID);
  const k = race.karts[PLAYER_ID];
  if (k.finished && quickRun.finishAt < 0) quickRun.finishAt = performance.now();
  if (!quickRun.shown && quickRun.finishAt >= 0 && performance.now() - quickRun.finishAt > QUICK_CARD_DELAY_MS) quickShowResult();
}

function quickCard() {
  const k = race.karts[PLAYER_ID];
  const finished = !!k.finished;
  const place = finished ? k.place : race.result?.playerRank ?? k.place;
  const finishTicks = finished ? k.finishTick - COUNTDOWN_TICKS : -1;
  const coins = quick.coins;
  const score = quickScore({ place, finishTicks, coins, laps: race.laps });
  const team = quickRun.livery.coin;
  const opts = quickRun.opts || quickOpts; // the options this race was started with
  let best = 0;
  let newBest = false;
  if (opts.daily) {
    const prev = loadJSON(K_QBEST(opts.key)) || {};
    best = finished ? Math.max(score, prev.score | 0) : prev.score | 0; // a DNF is not a daily best
    newBest = finished && score > (prev.score | 0) && (prev.score | 0) > 0;
    if (finished && score > (prev.score | 0)) saveJSON(K_QBEST(opts.key), { score, team, at: Date.now() });
  }
  // device totals for the site's "Me" screen (src/site/store.js localStats reads kc.stats {races, best})
  const stats = loadJSON('kc.stats') || {};
  stats.races = (Number(stats.races) || 0) + 1;
  if (finished) stats.best = Math.max(Number(stats.best) || 0, score);
  saveJSON('kc.stats', stats);
  return {
    finished, place, finishTicks, coins, score, team, best, newBest,
    daily: opts.daily,
    livery: quickRun.livery,
    trackName: trackInfo(ui.getLanguage?.() || 'ka', track.id).name,
  };
}

function quickShowResult() {
  if (!quickRun || quickRun.shown) return;
  quickRun.shown = true;
  quickRun.card = quickCard();
  ui.hideAll();
  quick.showResult({ ...quickRun.card, submit: quickRun.submitted ? quickRun.submitState || 'saving' : 'saving' });
  if (!quickRun.card.finished) quick.setSubmit('error', quick.tr('dnf'));
  audio.setScene?.('results');
}

/** The race is over (naturally or fast-forwarded): replay header ready -> submit once. */
function quickRaceEnded() {
  if (!quickRun) return;
  if (!quickRun.shown) quickShowResult();
  quickSubmit();
}

function quickSubmit() {
  const run = quickRun;
  if (!run || run.submitted || !run.card) return;
  run.submitted = true;
  if (!run.card.finished) return; // a DNF is not a league result
  const c = run.card;
  run.submitP = submitQuick({
    team: c.team,
    score: c.score,
    place: c.place,
    finishMs: Math.round((c.finishTicks * 1000) / 60),
    hash: lastReplay?.hash || race?.result?.hash || '',
    mode: leagueMode(run.opts || quickOpts),
  }).then((r) => {
    run.submitState = r.state;
    if (quickRun === run && quick.state === 'result') quick.setSubmit(r.state, r.error);
    else if (r.state === 'saved') quick.toast(quick.tr('saved'));
    return r;
  });
}

/** Finish the race on screen at once (headless, no fx): the result + hash are needed now. */
function quickFinalize() {
  if (!race || !quickRun) return;
  if (race.phase !== 'finished' && quickRun.finishAt >= 0) {
    while (race.phase !== 'finished') {
      const idle = { left: false, right: false, gas: true, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false };
      recorder.push(idle);
      step(race, idle);
    }
    prevSnap = curSnap = snapshot(race);
    finishIfDone();
  }
}

/** AGAIN: the same seed, same track, no reload (< 1 s). */
function quickAgain() {
  quickFinalize();
  quick.hideResult();
  refreshQuickOpts();
  startRace(quickRun?.livery || quickLivery(), quickOpts.daily ? quickOpts.trackId : track.id, { seed: quickOpts.seed, laps: quickOpts.laps });
}

/** BACK TO SITE: finish + submit first (up to 2.5 s), then leave. */
async function quickBack() {
  quickFinalize();
  const p = quickRun?.submitP;
  if (p) await Promise.race([p, new Promise((r) => setTimeout(r, 2500))]);
  location.href = './';
}

// ------------------------------------------------------------------ online
async function loadOnline() {
  if (online) return online;
  onlineMod = onlineMod || (await import('./online.js'));
  if (!online) {
    online = onlineMod.createOnline({
      ui,
      hooks: {
        onRaceStart: (go, ctx) => startOnlineRace(go, ctx),
        onLobby: () => {
          // the host took everybody back to the lobby (also emitted on the host itself)
          if (net || ui.screen === 'results' || ui.screen === 'hud') leaveNetRace();
          online.showLobby();
        },
        onExit: () => goMenu(),
        onStatus: (s) => netStatusNote(s),
        onHost: (name, me) => {
          if (!net) return;
          ui.toast(ui.tr('net_new_host', { name: me ? ui.tr('net_you') : name }));
          ui.setOnline(true, { isHost: online.room?.state().isHost });
        },
      },
    });
  }
  return online;
}

async function openOnline(code = null) {
  audio.unlock?.();
  try {
    await loadOnline();
  } catch (err) {
    console.warn('[main] online module failed to load', err);
    ui.toast(ui.tr('net_err_unavailable'));
    return;
  }
  // the lobby sits over the idle track scene
  if (!net) {
    running = false;
    renderer.setCameraMode?.('orbit');
  }
  if (code) online.autoJoin(code);
  else online.open();
  audio.setScene?.('menu');
}

function startOnlineRace(go, ctx) {
  disposeNet();
  audio.unlock?.();
  try {
    switchTrack(go.track);
  } catch (err) {
    console.warn('[main] online track switch failed', err);
  }
  const livery = ui.getLivery();
  net = onlineMod.createNetRace({ transport: ctx.transport, start: go, players: go.players, player: { livery, name: online.name } });
  netGo = go;
  netLog = [];
  race = net.race;
  // the room's profile rules physics no matter my own mode; graphics stay mine
  raceOpts = { physics: race.physics === 'real' ? 'real' : 'arcade' };
  ui.setRacePhysics?.(raceOpts.physics);
  audio.setBody?.(livery.body);
  audio.setCamera?.(ui.getCameraMode?.());
  recorder = null;
  net.onEvent((type, data) => onNetEvent(type, data));
  ap.tick = -1;
  prevSnap = curSnap = snapshot(race);
  acc = 0;
  last = performance.now();
  running = true;
  paused = false;
  resultShown = false;
  racingSince = -1;
  resetQualityWindow();
  renderer.reset?.();
  renderer.setCameraMode?.('chase');
  ui.setOnline(true, { isHost: net.isHost() });
  ui.showHud();
  ui.netNote(ui.tr('net_get_ready'), 'big');
  audio.setTrack?.(track.id);
  audio.setScene?.('race', { restart: true });
}

/** One online sim tick (net.step = beforeTick + step + afterTick) with the usual fan-out. */
function netSimTick(input) {
  net.step(input);
  prevSnap = curSnap;
  curSnap = snapshot(race);
  for (const e of curSnap.events) {
    audio.event(e);
    renderer.event(e);
    ui.event(e, PLAYER_ID);
    if (TEST_MODE && e.kartId !== undefined && race.karts[e.kartId]?.puppet) {
      netLog.push({ tick: curSnap.tick, type: e.type, kartId: e.kartId, slot: net.slotOf(e.kartId), remote: !!e.remote });
      if (netLog.length > 400) netLog.splice(0, 100);
    }
  }
}

/** Online frame: run the ticks the shared clock asks for; returns the render alpha. */
function netFrame() {
  const t = Date.now();
  const ms = net.msToStart(t);
  if (race.phase === 'finished') {
    net.poll();
    prevSnap = curSnap = snapshot(race);
  } else {
    // a page that was hidden (no frames) catches up quickly, otherwise <= 8 ticks per frame
    const behind = net.ticksDue(t, 1e6);
    let n = net.ticksDue(t, behind > 30 ? 240 : 8);
    while (n-- > 0 && race.phase !== 'finished') netSimTick(liveInput());
  }
  if (ms > 0) {
    ui.netNote(`${ui.tr('net_get_ready')} ${Math.ceil(ms / 1000)}`, 'big');
    ui.drawMap?.(curSnap, PLAYER_ID);
    return 1;
  }
  if (ui.screen === 'hud') {
    ui.updateHud(curSnap, PLAYER_ID);
    netStatusNote(online?.transport?.status);
  }
  if (race.phase !== 'finished') audio.update(curSnap, PLAYER_ID);
  else if (!resultShown && ui.screen === 'hud') audio.setScene?.('results');
  const target = ((t - netGo.startAtLocal) * 60) / 1000;
  return Math.max(0, Math.min(1, target - race.tick));
}

function netStatusNote(status) {
  if (!net || ui.screen !== 'hud') return;
  if (status === 'reconnecting' || status === 'connecting') ui.netNote(ui.tr('net_reconnecting'), 'warn');
  else if (status === 'offline' || status === 'closed') ui.netNote(ui.tr('net_lost'), 'warn');
  else if (race?.karts[PLAYER_ID]?.finished && !resultShown) ui.netNote(ui.tr('net_wait_results'));
  else if (net.msToStart() <= 0) ui.netNote('');
}

function onNetEvent(type, data) {
  if (!net) return;
  if (type === 'results') {
    resultShown = true;
    ui.netNote('');
    ui.setOnline(true, { isHost: net.isHost() });
    ui.showResults(net.result());
    audio.setScene?.('results');
  } else if (type === 'left') {
    const k = race.karts[data.kartId];
    ui.toast(ui.tr('net_left', { name: k?.name || '?' }));
  } else if (type === 'status') {
    netStatusNote(data?.status);
  }
}

function disposeNet() {
  if (!net) return;
  try {
    net.dispose();
  } catch {}
  net = null;
  netGo = null;
}

/** End the online race screen (results / HUD) and show the idle track behind the lobby. */
function leaveNetRace() {
  disposeNet();
  running = false;
  paused = false;
  race = null;
  ui.setOnline(false);
  renderer.reset?.();
  makeIdleScene();
  renderer.setCameraMode?.('orbit');
  audio.setScene?.('menu');
}

function netBackToLobby() {
  leaveNetRace();
  online?.backToLobby();
}

function leaveOnline() {
  leaveNetRace();
  if (online) online.exit();
  else goMenu();
}

// ------------------------------------------------------------------ loop
let qaNoRender = false; // QA only (?test=1): skip the 3D render (several pages on one software GPU)
let autopilot = false; // QA only (?test=1): the bot brain drives the player in the real loop

// The bot brain's analog pedals as the player's boolean input (ROUND3.md 8): the same
// 8 fields a real thumb produces, so replays / tests see a real v2 input stream.
// The bot brain rate-limits its pedal from kart.throttle (the resolved pedal of the last
// tick); with on/off pedals that would read back 0 or 1 and lock it. So the autopilot keeps
// its own analog pedal (`ap`) and the brain sees it through a read-only view of the kart;
// the analog value is turned into on/off presses by error diffusion (like a thumb tapping).
const ap = { throttle: 0, gasAcc: 0, brakeAcc: 0, tick: -1 };
function botPlayerInput(useItems = true) {
  const kart = race.karts[PLAYER_ID];
  if (race.tick < ap.tick || ap.tick < 0) Object.assign(ap, { throttle: kart.throttle ?? 0, gasAcc: 0, brakeAcc: 0 });
  ap.tick = race.tick;
  const view = Object.create(kart, { throttle: { value: ap.throttle } });
  const b = botInput(race, view);
  const thr = b.throttle ?? (b.gas ? 1 : 0);
  const brk = typeof b.brake === 'number' ? b.brake : b.brake ? 1 : 0;
  ap.throttle = thr;
  ap.gasAcc += thr;
  ap.brakeAcc += brk;
  const brake = ap.brakeAcc >= 0.5;
  if (brake) ap.brakeAcc -= 1;
  // gas + brake = brake anyway in the sim; holding both would start a hop / drift
  const gas = !brake && ap.gasAcc >= 0.5;
  if (ap.gasAcc >= 0.5) ap.gasAcc -= 1;
  return {
    left: !!b.left,
    right: !!b.right,
    gas,
    brake,
    useItem: useItems && !!b.useItem,
    useSkill: useItems && !!b.useSkill,
    lookBack: !!b.lookBack,
    reset: !!b.reset,
  };
}

/** Normalise any input-like object to the full 8-field shape (missing gas = auto-gas). */
function fullInput(i = {}) {
  return {
    left: !!i.left,
    right: !!i.right,
    gas: i.gas === undefined ? !i.brake : !!i.gas,
    brake: !!i.brake,
    useItem: !!i.useItem,
    useSkill: !!i.useSkill,
    lookBack: !!i.lookBack,
    reset: !!i.reset,
  };
}
let pendingPress = null; // __game.press(name): one-tick edge on the next real-time tick

// QA autopilot: the bot drives, but a held look-back button / Q / B still applies
function autopilotInput() {
  const b = botPlayerInput(true);
  const u = ui.getInput();
  if (u.lookBack) b.lookBack = true;
  if (u.useItem) b.useItem = true;
  if (u.useSkill) b.useSkill = true;
  if (u.reset) b.reset = true;
  return b;
}

function liveInput() {
  const i = autopilot ? autopilotInput() : QUICK ? quick.getInput(ui.getInput()) : ui.getInput();
  if (pendingPress) {
    i[pendingPress] = true;
    pendingPress = null;
  }
  return i;
}

// one sim tick with the full event fan-out (audio, fx, UI): used by the loop and test hooks
function simTick(input) {
  recorder.push(input);
  step(race, input);
  prevSnap = curSnap;
  curSnap = snapshot(race);
  for (const e of curSnap.events) {
    audio.event(e);
    renderer.event(e);
    ui.event(e, PLAYER_ID);
    quick?.event(e);
  }
}

let booted = 0; // frames drawn (the boot splash of race.html fades after the first ones)
function frame(now) {
  requestAnimationFrame(frame);
  const frameMs = now - last;
  last = now;
  let netAlpha = -1;
  if (running && race && net) {
    sampleFrameTime(now, frameMs);
    netAlpha = netFrame();
  } else if (running && race && !paused) {
    sampleFrameTime(now, frameMs);
    acc += Math.min(0.25, frameMs / 1000);
    let steps = 0;
    while (acc >= DT && steps < MAX_STEPS_PER_FRAME && race.phase !== 'finished') {
      simTick(liveInput());
      acc -= DT;
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) acc = 0;
    if (race.phase === 'finished') acc = 0;
    ui.updateHud(curSnap, PLAYER_ID);
    if (race.phase !== 'finished') audio.update(curSnap, PLAYER_ID);
    finishIfDone();
  }
  if (QUICK) quickFrame();
  // the garage has its own small 3D preview: skip the big scene there (one GPU view at a time)
  if (curSnap && ui.screen !== 'garage' && !qaNoRender) {
    const alpha = netAlpha >= 0 ? netAlpha : running && !paused ? Math.min(1, acc / DT) : 1;
    renderer.setState(prevSnap, curSnap, alpha, PLAYER_ID);
  }
  if (booted < 3 && ++booted === 3) document.getElementById('boot')?.classList.add('is-gone');
}

// ------------------------------------------------------------------ platform events
window.addEventListener('resize', () => renderer.resize());
window.addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 200));

function autoPause() {
  if (net) return; // online races keep running (shared clock); the page catches up on return
  if (running && race && race.phase !== 'finished' && !paused && ui.screen === 'hud') ui.pause(true);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) autoPause();
  else last = performance.now();
});
window.addEventListener('pagehide', autoPause);
// turned to portrait mid-race: the rotate prompt hides the track, so pause (the 1-lap quick race
// would otherwise be lost, and still scored, behind it)
try {
  const portrait = window.matchMedia('(orientation: portrait) and (max-width: 900px)');
  const onPortrait = () => {
    if (portrait.matches) autoPause();
  };
  portrait.addEventListener?.('change', onPortrait);
  window.addEventListener('orientationchange', () => setTimeout(onPortrait, 50));
} catch {}
// leaving the page leaves the room (the others see a bot take over)
window.addEventListener('pagehide', (e) => {
  if (!e.persisted && online?.inRoom) online.room?.leave().catch(() => {});
});
try {
  tg?.onEvent?.('deactivated', autoPause);
} catch {}

// Rotate prompt: on Android (auto-rotate off) the page only turns with Fullscreen +
// orientation lock, which need a tap. iPhone Safari / Telegram keep the plain prompt.
function addRotateFullscreen() {
  if (getTg() || !canFullscreen()) return;
  const box = document.querySelector('.be-rotate');
  if (!box || box.querySelector('.be-rotate-fs')) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'be-rotate-fs';
  b.innerHTML = '<span lang="ka">სრულ ეკრანზე</span><small lang="en">Full screen</small>';
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    goFullscreen().catch(() => {});
  });
  box.append(b);
}

// ------------------------------------------------------------------ boot
addRotateFullscreen();
if (QUICK) {
  quick = createQuick({
    root: uiRoot,
    params: QP,
    getLang: () => ui.getLanguage?.() || 'ka',
    setLang: (l) => ui.setLanguage(l),
    hooks: { onStart: () => quickBegin(), onAgain: () => quickAgain(), onBack: () => quickBack() },
  });
  quickPrepare();
} else {
  makeIdleScene();
  renderer.setCameraMode?.('orbit');
  ui.showMenu();
  audio.setScene?.('menu');
}
requestAnimationFrame(frame);

// ?room=CODE or the Telegram start_param room_CODE: straight into that room's lobby
{
  let startParam = null;
  try {
    startParam = tg?.initDataUnsafe?.start_param || null;
  } catch {}
  const code = NET_ON && !QUICK ? roomCodeFromUrl(location.search, startParam) : null;
  if (code) openOnline(code);
}

// debug handle
window.__BE = {
  get race() {
    return race;
  },
  get snapshot() {
    return curSnap;
  },
  get quality() {
    return quality;
  },
  get lastReplay() {
    return lastReplay;
  },
  bestTime: () => loadJSON(K_BEST(track.id, raceOpts.physics)),
  /** Debug/QA only: what the bot brain would steer for the player right now (-1 left .. 1 right). */
  steerHint() {
    if (!race) return 0;
    const b = botInput(race, race.karts[PLAYER_ID]);
    return b.right ? 1 : b.left ? -1 : 0;
  },
  /** Debug/QA only: the bot brain's analog steer for the player (-1..1). */
  steerAnalog() {
    return race ? botInput(race, race.karts[PLAYER_ID]).steer ?? 0 : 0;
  },
  /** Debug/QA only: the bot brain's on/off buttons for the player (what a thumb would press). */
  pedals() {
    if (!race) return { gas: false, brake: false, left: false, right: false };
    const i = botPlayerInput(false);
    return { gas: i.gas, brake: i.brake, left: i.left, right: i.right };
  },
  /** Debug/QA only: let the bot brain drive the player and run the sim to the end now. */
  autoFinish(maxTicks = 40000) {
    if (!race || !running) return false;
    for (let n = 0; n < maxTicks && race.phase !== 'finished'; n++) {
      const input = botPlayerInput(true);
      recorder.push(input);
      step(race, input);
    }
    prevSnap = curSnap = snapshot(race);
    return race.phase === 'finished';
  },
  /** Debug/QA only: let the bot brain drive the player for n ticks right now (screenshots). */
  fastForward(n = 600) {
    if (!race || !running) return false;
    for (let i = 0; i < n && race.phase !== 'finished'; i++) {
      const input = { ...botPlayerInput(false), lookBack: false };
      recorder.push(input);
      step(race, input);
    }
    prevSnap = curSnap = snapshot(race);
    return race.tick;
  },
  get track() {
    return track;
  },
  get renderer() {
    return renderer;
  },
  audio,
  ui,
};

// QA/test hook, only with ?test=1 in the URL (Playwright end-to-end runs). Not used by gameplay.
if (TEST_MODE) {
  window.__game = {
    /** Compact state for assertions. */
    state() {
      const k = race?.karts?.[PLAYER_ID];
      return {
        screen: ui.screen,
        track: track.id,
        running,
        paused,
        phase: race?.phase ?? null,
        tick: race?.tick ?? 0,
        lap: k?.lap ?? null,
        laps: race?.laps ?? track.laps ?? null,
        finished: !!resultShown,
        quality,
        mode: curMode,
        rendererMode: renderer.mode,
        physics: race?.physics ?? null,
        autoGas: autoGasOn,
        lang: ui.getLanguage?.() ?? null,
        hero: k?.hero ?? null,
        skill: k?.skill ?? null,
        skillCharge01: curSnap?.karts?.[PLAYER_ID]?.skillCharge01 ?? 0,
        skillReady: !!curSnap?.karts?.[PLAYER_ID]?.skillReady,
        skillTicks: k?.skillTicks ?? 0,
        resetTicks: k?.resetTicks ?? 0,
        resetCooldown: k?.resetCooldown ?? 0,
        item: k?.item ?? null,
        speed: k?.speed ?? 0,
        reverse: !!k?.reverse,
        camera: ui.getCameraMode?.() ?? null,
        place: k?.place ?? null,
        audioScene: audio.scene ?? null,
        result: race?.result
          ? {
              playerRank: race.result.playerRank,
              playerFinishTick: race.result.playerFinishTick,
              finishTicks: race.result.finishTicks,
              hash: race.result.hash,
            }
          : null,
      };
    },
    /** Start a race directly (skips menus). Quick mode: tap the start card (today's race). */
    start(trackId = 'lake') {
      if (QUICK) quick.begin();
      else startRace(ui.getLivery(), trackId);
      return this.state();
    },
    /** Quick race QA only: draw the result card with patched numbers (screenshots of every place). */
    quickPreview(patch = {}) {
      if (!QUICK || !quickRun) return null;
      quickRun.shown = true;
      quickRun.card = { ...quickCard(), ...patch };
      ui.hideAll();
      quick.showResult({ ...quickRun.card, submit: patch.submit || 'saving' });
      return quickRun.card;
    },
    /** Quick race QA: overlay state, steering side, coins, the result card data. */
    quick() {
      return QUICK
        ? { state: quick.state, steer: quick.steer, coins: quick.coins, opts: quickOpts, card: quickRun?.card ?? null, submitted: !!quickRun?.submitted, submitState: quickRun?.submitState ?? null, laps: race?.laps ?? null }
        : null;
    },
    /** Let the bot brain drive the player inside the normal real-time loop. */
    autopilot(on = true) {
      autopilot = !!on;
    },
    /** QA: stop / resume drawing the 3D scene (the sim and UI keep running). */
    render(on = true) {
      qaNoRender = !on;
    },
    /** Lock the render quality (stops the auto-drop on slow software GPUs). */
    lockQuality(level = 'medium') {
      userPickedQuality = true;
      applyQuality(level);
    },
    /** Run n sim ticks right now with the bot driving (or a fixed `input`) and events
     *  forwarded (fx, HUD, audio). `input` = {left, right, useItem, lookBack}. */
    tick(n = 60, input = null) {
      if (!race || !running || net) return this.state(); // online: the shared clock drives the sim
      for (let i = 0; i < n && race.phase !== 'finished'; i++) {
        // edges (useItem / useSkill / reset) only on the first tick of a fixed input
        const fixed = input ? fullInput(i === 0 ? input : { ...input, useItem: false, useSkill: false, reset: false }) : null;
        simTick(fixed || botPlayerInput(true));
      }
      ui.updateHud(curSnap, PLAYER_ID);
      finishIfDone();
      return this.state();
    },
    /** One-tick button edge ('item' | 'skill' | 'reset'): runs one sim tick right now. */
    press(name) {
      const f = { item: 'useItem', skill: 'useSkill', reset: 'reset' }[name];
      if (net) {
        pendingPress = f || null;
        return this.state();
      }
      if (!f || !race || !running) return this.state();
      const i = autopilot ? botPlayerInput(true) : fullInput(ui.getInput());
      i[f] = true;
      simTick(i);
      ui.updateHud(curSnap, PLAYER_ID);
      finishIfDone();
      return this.state();
    },
    /** Queue a one-tick edge for the next real-time tick (keeps the loop's own timing). */
    pressLater(name) {
      pendingPress = { item: 'useItem', skill: 'useSkill', reset: 'reset' }[name] || null;
    },
    /** Fill the player's skill meter (QA screenshots of the skill visuals). */
    chargeSkill() {
      const k = race?.karts?.[PLAYER_ID];
      if (k) k.skillCharge = 1200 * 100;
      return this.state();
    },
    /** Give the player an item (QA: 'rocket' | 'oil' | 'turbo' | 'shield' | 'bomb' | 'ball'). */
    giveItem(item = 'ball') {
      const k = race?.karts?.[PLAYER_ID];
      if (k) {
        k.item = item;
        k.itemCooldown = 0;
      }
      return this.state();
    },
    get lastReplay() {
      return lastReplay;
    },
    /** Online QA: room + race view (null fields when not online). */
    online() {
      const rs = online?.room?.state?.() || null;
      const st = net?.standings?.() || null;
      return {
        available: NET_ON,
        loaded: !!online,
        view: online?.lobby?.view ?? null,
        transport: online?.transport?.kind ?? null,
        status: online?.transport?.status ?? null,
        room: rs && { code: rs.code, phase: rs.phase, isHost: rs.isHost, me: rs.me, hostId: rs.hostId, cfg: rs.cfg, waiting: rs.waiting, allReady: rs.allReady, players: rs.players.map((p) => ({ id: p.id, name: p.name, hero: p.hero, ready: p.ready, isHost: p.isHost })) },
        link: online?.room?.code ? online.room.link() : null,
        racing: !!net,
        mySlot: net?.mySlot ?? null,
        hz: net?.hz ?? null,
        msToStart: net ? net.msToStart() : null,
        remote: net ? net.remoteKarts() : [],
        karts: race && net ? race.karts.map((k) => ({ id: k.id, slot: k.gridSlot, name: k.name, hero: k.hero, puppet: k.puppet || false, x: k.x, z: k.z, lap: k.lap, progress: k.progress, finished: k.finished, place: k.place, shieldTicks: k.shieldTicks, boostTicks: k.boostTicks, skillTicks: k.skillTicks ?? 0 })) : [],
        items: race && net ? race.items.map((it) => ({ id: it.id, type: it.type, owner: it.owner, net: it.net || null })) : [],
        standings: st && { final: st.final, rows: st.rows.map((r) => ({ rank: r.rank, slot: r.slot, name: r.name, isHuman: r.isHuman, finishTick: r.finishTick, estimated: r.estimated })) },
        events: netLog.slice(),
        trail: online?.trail?.slice() ?? [],
        stats: net ? net.stats() : null,
      };
    },
  };
}
