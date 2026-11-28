// App entry: wires sim + render + UI + audio with a fixed-tick accumulator loop.
// Owned by the INTEGRATION builder. Loop shape: sim at exactly 60 Hz, render at display
// rate with interpolation (alpha), events from EVERY sim tick forwarded to audio, fx
// (renderer.event) and UI (haptics/flashes).
//
// Flow: title -> (garage: driver / kart body / paint) -> track select -> race -> results ->
// retry (same track) / garage / menu.
// Not sim code: Date.now / performance.now / Math.random are fine here.

import { createRace, step, snapshot } from './sim/race.js';
import { buildTrack } from './sim/track.js';
import { trackById } from './sim/tracks/index.js';
import { createRecorder } from './sim/replay.js';
import { botInput } from './sim/ai.js';
import { DT } from './sim/constants.js';
import { createRenderer } from './render/index.js';
import { createKartPreview } from './render/preview.js';
import { createUI } from './ui/index.js';
import { tgUserName } from './ui/telegram.js';
import { createAudio } from './audio/index.js';
import { applyLineup } from './lineup.js';

const MAX_STEPS_PER_FRAME = 5; // avoid a spiral of death on slow phones
const PLAYER_ID = 0;

// quality auto-detect: drop to low if the average frame time is above this over a window
const AUTO_Q_WINDOW_MS = 2000;
const AUTO_Q_LIMIT_MS = 22;
const AUTO_Q_WARMUP_MS = 1000; // ignore shader-compile hiccups right after GO

const K_BEST = (trackId) => `be.best.${trackId}`;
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
let canvas = document.getElementById('game');
const uiRoot = document.getElementById('ui');
// garage track select persists 'be.track' (ui/index.js); unknown ids -> Lake Forest
let track = buildTrack(trackById(loadJSON('be.track')));
const RENDER_OPTS = { maxDpr: 1.75, playerId: PLAYER_ID };
let renderer = createRenderer(canvas, track, { quality: 'medium', ...RENDER_OPTS });
const audio = createAudio();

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

// quality state
let quality = 'medium';
let userPickedQuality = false;
let initDone = false;
let qWinStart = 0;
let qWinFrames = 0;
let qWinTime = 0;
let racingSince = -1;

const ui = createUI(uiRoot, {
  track,
  onStart: (livery, trackId) => startRace(livery, trackId),
  onRestart: () => startRace(ui.getLivery()), // same track
  onMenu: () => goMenu(),
  onToggleMusic: (on) => audio.setMusic(on),
  onToggleSfx: (on) => audio.setSfx(on),
  onQuality: (level) => {
    if (initDone) userPickedQuality = true; // the very first call is the persisted setting
    applyQuality(level);
  },
  onPause: (on) => setPaused(on),
  preview: (host, livery) => {
    try {
      return createKartPreview(host, livery);
    } catch (err) {
      console.warn('[main] 3D preview unavailable', err);
      return null;
    }
  },
});
ui.setTrack(track);

// UI settings are the source of truth for the music/sfx toggles (audio persists its own copy)
{
  const s = ui.getSettings();
  audio.setMusic(s.music !== false);
  audio.setSfx(s.sfx !== false);
}
queueMicrotask(() => {
  initDone = true;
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
    if (avg > AUTO_Q_LIMIT_MS) {
      console.info(`[main] avg frame ${avg.toFixed(1)} ms > ${AUTO_Q_LIMIT_MS} ms: quality -> low`);
      applyQuality('low');
      ui.setQuality?.('low');
    }
    resetQualityWindow();
  }
}

// ------------------------------------------------------------------ flow
function makeIdleScene() {
  const livery = ui.getLivery();
  const idle = applyLineup(createRace({ seed: 1, track, player: { livery } }), livery);
  prevSnap = curSnap = snapshot(idle);
}

function goMenu() {
  running = false;
  paused = false;
  race = null;
  renderer.reset?.();
  makeIdleScene();
  renderer.setCameraMode?.('orbit');
  ui.showMenu();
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
    renderer = createRenderer(canvas, tk, { quality, ...RENDER_OPTS });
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

function startRace(livery, trackId) {
  audio.unlock();
  if (trackId) switchTrack(trackId);
  const seed = (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0; // future: server seed
  livery = livery || ui.getLivery();
  race = createRace({ seed, track, player: { livery, name: tgUserName() || undefined }, botCount: 7 });
  // bots: 7 other heroes + varied kart bodies, picked from the seed (cosmetic only)
  applyLineup(race, livery);
  recorder = createRecorder();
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
  ui.showHud();
}

function setPaused(on) {
  if (!race || !running) return;
  paused = !!on;
  acc = 0;
  last = performance.now();
}

function finishIfDone() {
  if (race.phase !== 'finished' || resultShown) return;
  resultShown = true;
  const result = race.result;
  lastReplay = {
    seed: race.seed,
    track: track.id,
    livery: race.karts[PLAYER_ID].livery,
    log: recorder.toBase64(),
    hash: result?.hash,
  };
  // best time per track (local)
  if (result && result.playerFinishTick >= 0) {
    const best = loadJSON(K_BEST(track.id)) || {};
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
    if (changed) saveJSON(K_BEST(track.id), best);
  }
  running = false;
  ui.showResults(result);
}

// ------------------------------------------------------------------ loop
let autopilot = false; // QA only (?test=1): the bot brain drives the player in the real loop

function botPlayerInput(useItems) {
  const b = botInput(race, race.karts[PLAYER_ID]);
  return { left: !!b.left, right: !!b.right, useItem: useItems && !!b.useItem, lookBack: !!b.lookBack };
}

// QA autopilot: the bot drives, but a held look-back button / Q / B still applies
function autopilotInput() {
  const b = botPlayerInput(true);
  if (ui.getInput().lookBack) b.lookBack = true;
  return b;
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
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  const frameMs = now - last;
  last = now;
  if (running && race && !paused) {
    sampleFrameTime(now, frameMs);
    acc += Math.min(0.25, frameMs / 1000);
    let steps = 0;
    while (acc >= DT && steps < MAX_STEPS_PER_FRAME && race.phase !== 'finished') {
      simTick(autopilot ? autopilotInput() : ui.getInput());
      acc -= DT;
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) acc = 0;
    if (race.phase === 'finished') acc = 0;
    ui.updateHud(curSnap, PLAYER_ID);
    if (race.phase !== 'finished') audio.update(curSnap, PLAYER_ID);
    finishIfDone();
  }
  // the garage has its own small 3D preview: skip the big scene there (one GPU view at a time)
  if (curSnap && ui.screen !== 'garage') {
    const alpha = running && !paused ? Math.min(1, acc / DT) : 1;
    renderer.setState(prevSnap, curSnap, alpha, PLAYER_ID);
  }
}

// ------------------------------------------------------------------ platform events
window.addEventListener('resize', () => renderer.resize());
window.addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 200));

function autoPause() {
  if (running && race && race.phase !== 'finished' && !paused && ui.screen === 'hud') ui.pause(true);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) autoPause();
  else last = performance.now();
});
window.addEventListener('pagehide', autoPause);
try {
  tg?.onEvent?.('deactivated', autoPause);
} catch {}

// ------------------------------------------------------------------ boot
makeIdleScene();
renderer.setCameraMode?.('orbit');
ui.showMenu();
requestAnimationFrame(frame);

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
  bestTime: () => loadJSON(K_BEST(track.id)),
  /** Debug/QA only: what the bot brain would steer for the player right now (-1 left .. 1 right). */
  steerHint() {
    if (!race) return 0;
    const b = botInput(race, race.karts[PLAYER_ID]);
    return b.right ? 1 : b.left ? -1 : 0;
  },
  /** Debug/QA only: let the bot brain drive the player and run the sim to the end now. */
  autoFinish(maxTicks = 40000) {
    if (!race || !running) return false;
    for (let n = 0; n < maxTicks && race.phase !== 'finished'; n++) {
      const b = botInput(race, race.karts[PLAYER_ID]);
      const input = { left: !!b.left, right: !!b.right, useItem: !!b.useItem };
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
      const b = botInput(race, race.karts[PLAYER_ID]);
      const input = { left: !!b.left, right: !!b.right, useItem: false };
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
if (new URLSearchParams(location.search).get('test') === '1') {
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
    /** Start a race directly (skips menus). */
    start(trackId = 'lake') {
      startRace(ui.getLivery(), trackId);
      return this.state();
    },
    /** Let the bot brain drive the player inside the normal real-time loop. */
    autopilot(on = true) {
      autopilot = !!on;
    },
    /** Lock the render quality (stops the auto-drop on slow software GPUs). */
    lockQuality(level = 'medium') {
      userPickedQuality = true;
      applyQuality(level);
    },
    /** Run n sim ticks right now with the bot driving (or a fixed `input`) and events
     *  forwarded (fx, HUD, audio). `input` = {left, right, useItem, lookBack}. */
    tick(n = 60, input = null) {
      if (!race || !running) return this.state();
      for (let i = 0; i < n && race.phase !== 'finished'; i++) simTick(input ? { left: !!input.left, right: !!input.right, useItem: !!input.useItem, lookBack: !!input.lookBack } : botPlayerInput(true));
      ui.updateHud(curSnap, PLAYER_ID);
      finishIfDone();
      return this.state();
    },
  };
}
