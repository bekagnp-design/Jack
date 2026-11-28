// App entry: wires sim + render + UI + audio with a fixed-tick accumulator loop.
// Owned by the INTEGRATION builder. Keep the loop shape: sim at exactly 60 Hz, render at
// display rate with interpolation (alpha), events from every sim tick forwarded to audio.

import { createRace, step, snapshot } from './sim/race.js';
import { buildTrack } from './sim/track.js';
import { lakeForest } from './sim/tracks/lake.js';
import { createRecorder } from './sim/replay.js';
import { DT } from './sim/constants.js';
import { createRenderer } from './render/index.js';
import { createUI } from './ui/index.js';
import { createAudio } from './audio/index.js';

const MAX_STEPS_PER_FRAME = 5; // avoid spiral of death on slow phones / tab switches

const tg = window.Telegram?.WebApp;
try {
  tg?.ready();
  tg?.expand();
} catch {}

const canvas = document.getElementById('game');
const uiRoot = document.getElementById('ui');
const track = buildTrack(lakeForest);
const renderer = createRenderer(canvas, track, { quality: 'medium' });
const audio = createAudio();

let race = null;
let recorder = null;
let prevSnap = null;
let curSnap = null;
let acc = 0;
let last = 0;
let running = false;
let resultShown = false;
const playerId = 0;

const ui = createUI(uiRoot, {
  onStart: (livery) => startRace(livery),
  onRestart: () => startRace(ui.getLivery()),
  onMenu: () => {
    running = false;
    ui.showMenu();
  },
  onToggleMusic: (on) => audio.setMusic(on),
  onToggleSfx: (on) => audio.setSfx(on),
});

function startRace(livery) {
  audio.unlock();
  // seed: a server-provided seed in the future; any integer works offline
  const seed = (Date.now() & 0x7fffffff) >>> 0; // OK here: main.js is NOT sim code
  race = createRace({ seed, track, player: { livery }, botCount: 7 });
  recorder = createRecorder();
  prevSnap = curSnap = snapshot(race);
  acc = 0;
  last = performance.now();
  running = true;
  resultShown = false;
  ui.showHud();
}

function frame(now) {
  requestAnimationFrame(frame);
  if (running && race) {
    acc += Math.min(0.25, (now - last) / 1000);
    last = now;
    let steps = 0;
    while (acc >= DT && steps < MAX_STEPS_PER_FRAME) {
      const input = ui.getInput();
      recorder.push(input);
      step(race, input);
      prevSnap = curSnap;
      curSnap = snapshot(race);
      for (const e of curSnap.events) audio.event(e);
      acc -= DT;
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) acc = 0;
    ui.updateHud(curSnap, playerId);
    audio.update(curSnap, playerId);
    if (race.phase === 'finished' && !resultShown) {
      resultShown = true;
      ui.showResults(race.result);
    }
  }
  if (curSnap) renderer.setState(prevSnap, curSnap, Math.min(1, acc / DT), playerId);
}

window.addEventListener('resize', () => renderer.resize());
window.addEventListener('orientationchange', () => setTimeout(() => renderer.resize(), 200));

// idle scene behind the menu
race = createRace({ seed: 1, track, player: { livery: ui.getLivery() } });
prevSnap = curSnap = snapshot(race);
race = null;
ui.showMenu();
requestAnimationFrame(frame);

// debug handle
window.__BE = { get race() { return race; }, track };
