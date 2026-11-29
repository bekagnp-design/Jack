// Audio (Web Audio API, all sounds synthesized procedurally, no files). Not sim code.
//
// CONTRACT (ARCHITECTURE.md, ROUND3.md 7.4):
//   createAudio() -> {
//     unlock(),                    // from a user gesture; also auto-called on first touch/key (iOS-safe)
//     update(snapshot, playerId),  // once per rendered frame: engine (gas/brake/reverse), tyres,
//                                  // brake squeal, drift sizzle, parachute flutter, bot engines
//     event(e),                    // one sim event (constants.js EVENT_TYPES); unknown types ignored
//     setMusic(on), setSfx(on),    // persisted toggles
//     dispose()
//   }
// Extras:
//   setVolume('master'|'sfx'|'engine'|'music', 0..1)  persisted ('be.audio'); getSettings()
//   setTrack(themeOrTrackId)     'lake' | 'moon' | 'city' (falls back to localStorage 'be.track')
//   setScene('menu'|'race'|'results'|'pause', {restart?})  explicit music control (restart: new race); without it the music
//                                follows update()/events (race loop at GO, jingle at the finish,
//                                menu theme after 4 s without update()).
//   setMode('cartoon'|'realistic')  REALISM.md 6: realistic engine voice (combustion / electric),
//                                kerb rumble, gravel, wind, lock-up chirp, duller hits, no hero voices
//                                (persisted by main via be.mode, not here). setBody(bodyId) picks the
//                                electric voice (sofa / barrel / electric); setCamera('helmet'|...) wind x1.6.
//   ui(name)                     'click' | 'select' | 'back' | 'toggle' | 'error' | 'coin'
//   play(name, opts)             any SFX name (dev page), e.g. play('voice', {hero:'pepe'})
//   playSong(name)               dev: 'lake' | 'moon' | 'city' | 'menu' | null
//   jingle('win'|'lose')         dev
//   isUnlocked(), context
// Silent no-op when Web Audio is unavailable (Node, old browsers). Never throws.
//
// Graph: engine bus -> sfx bus ┐
//        one-shots  -> sfx bus ├-> compressor -> master -> destination
//        music -> duck gain ---┘

import { loadSettings, saveSettings, clamp01 } from './settings.js';
import { makeNoiseBuffer, gainNode, filterNode, oscNode, pannerNode, glide } from './synth.js';
import { createPlayerEngine, createBotEngine, rpmFromSpeed, engineLevel, IDLE_RPM, MAX_RPM, REAL_MAX_RPM } from './engine.js';
import { SFX, SFX_DUR } from './sfx.js';
import { createMusic } from './music.js';
import { SKILLS, HERO_SKILL } from '../sim/skills.js';

const BOT_VOICES = 2;
const BOT_RANGE = 28; // m: bots are only heard close by
const HEAR_RANGE = 80; // m, events farther than this are skipped
const SOUND_SPEED = 343;
const WATCHDOG = 0.3; // s without update() -> fade the engine/tyres (menu, results, pause)
const MENU_AFTER = 4; // s without update() -> menu music (when setScene is not used)
const MAX_SHOTS = 14; // concurrent one-shot sounds (phone CPU)
const THEMES = { lake: 'lake', moon: 'moon', city: 'city' };
const REAL_TOP_SPEED = 30; // m/s: wind scale in the realistic profile
const ELECTRIC_BODIES = ['electric', 'sofa', 'barrel']; // realistic electric kart (and its cartoon aliases)
const UI_SOUNDS = ['click', 'select', 'back', 'toggle', 'error', 'coin'];

/** e.archetype/variant (or hero) -> one of the 8 skill behaviours */
export function skillKind(e) {
  let arch = e.archetype;
  let variant = e.variant;
  if (!arch) {
    const sk = SKILLS[e.skill] || SKILLS[HERO_SKILL[e.hero]];
    if (sk) return { kind: sk.icon, variant: sk.variant };
    return { kind: 'burst', variant: null };
  }
  if (arch === 'smash' && variant === 'push') return { kind: 'pop', variant };
  if (arch === 'ram' && variant === 'bounce') return { kind: 'bounce', variant };
  return { kind: arch, variant };
}

function themeFromStorage() {
  try {
    const id = JSON.parse(localStorage.getItem('be.track'));
    return THEMES[id] || 'lake';
  } catch {
    return 'lake';
  }
}

export function createAudio() {
  const settings = loadSettings();
  const hasWindow = typeof window !== 'undefined';
  const AC = hasWindow ? window.AudioContext || window.webkitAudioContext : null;

  let ctx = null;
  let master, comp, sfxBus, engineBus, musicDuck, noiseBuf, noiseSrc;
  let engine = null;
  let bots = [];
  let loops = null;
  let music = null;
  let timer = 0;
  let lastUpdate = -1;
  let last = null; // last snapshot seen by update()
  let lastPid = 0;
  const rate = new Map(); // dedupe / rate limits: key -> last time
  const shotEnds = [];
  const listeners = [];

  // music state
  let theme = null; // explicit via setTrack
  let raceTheme = 'lake';
  let scene = 'menu';
  let manualScene = false;
  let raceGo = false;
  let finished = false;
  let devSong; // playSong() override (undefined = none)
  let lastTick = -1;

  // REALISTIC mode (setMode): voice kind, camera view, edge detectors
  let mode = 'cartoon';
  let bodyId = null;
  let engineKind = null; // null = cartoon voice, else 'combustion' | 'electric'
  let camera = 'chase';
  let prevDraft = 0;
  let prevSurf = 'road';

  // engine state
  let prevThr = 0;
  let wasRev = false;
  let nextBeep = 0;
  let smoothRpm = IDLE_RPM;

  function levelSfx() {
    return settings.sfxOn ? settings.sfx : 0;
  }
  function levelMusic() {
    return settings.musicOn ? settings.music * 0.85 : 0;
  }
  function wantedSong() {
    if (devSong !== undefined) return devSong;
    if (!settings.musicOn) return null;
    if (scene === 'race') return raceGo && !finished ? raceTheme : null;
    if (scene === 'pause') return music?.song ?? null;
    return 'menu';
  }
  function syncMusic() {
    if (!music || ctx.state !== 'running') return;
    const w = wantedSong();
    if (music.song !== w) music.setSong(w);
  }
  function applyLevels() {
    if (!ctx) return;
    const t = ctx.currentTime;
    glide(master.gain, settings.master, t, 0.03);
    glide(sfxBus.gain, levelSfx(), t, 0.03);
    glide(engineBus.gain, settings.engine, t, 0.03);
    musicDuck.gain.cancelScheduledValues(t); // drop a pending duck release
    glide(musicDuck.gain, levelMusic(), t, 0.05);
    syncMusic();
  }

  function buildLoops() {
    // continuous layers, built once and only re-levelled per frame
    const mk = (type, f, Q) => {
      const g = gainNode(ctx, 0);
      noiseSrc.connect(filterNode(ctx, type, f, Q)).connect(g).connect(sfxBus);
      return g;
    };
    const squeal = gainNode(ctx, 0); // cornering tyre squeal
    const sq1 = filterNode(ctx, 'bandpass', 1900, 9);
    noiseSrc.connect(sq1).connect(squeal).connect(sfxBus);

    const rumble = gainNode(ctx, 0); // grass / kerb
    const rlp = filterNode(ctx, 'lowpass', 200, 1.5);
    const kerbOsc = oscNode(ctx, 'sine', 30);
    const kerbAmt = gainNode(ctx, 0);
    kerbOsc.connect(kerbAmt).connect(rumble.gain);
    noiseSrc.connect(rlp).connect(rumble).connect(sfxBus);

    const wind = gainNode(ctx, 0);
    const windBp = filterNode(ctx, 'bandpass', 800, 0.4);
    noiseSrc.connect(windBp).connect(wind).connect(sfxBus);
    const roar = gainNode(ctx, 0); // turbo
    const roarBp = filterNode(ctx, 'bandpass', 700, 0.8);
    noiseSrc.connect(roarBp).connect(roar).connect(sfxBus);

    const brakeSq = gainNode(ctx, 0); // brake squeal
    const bsq = filterNode(ctx, 'bandpass', 2300, 14);
    noiseSrc.connect(bsq).connect(brakeSq).connect(sfxBus);

    const sizzle = gainNode(ctx, 0); // drift sizzle
    const szf = filterNode(ctx, 'bandpass', 3200, 1.2);
    noiseSrc.connect(szf).connect(sizzle).connect(sfxBus);

    const flutter = gainNode(ctx, 0); // parachute flutter
    const flAm = gainNode(ctx, 0.5);
    const flLfo = oscNode(ctx, 'sine', 17);
    const flAmt = gainNode(ctx, 0.5);
    flLfo.connect(flAmt).connect(flAm.gain);
    noiseSrc.connect(filterNode(ctx, 'bandpass', 380, 1)).connect(flAm).connect(flutter).connect(sfxBus);

    const hum = gainNode(ctx, 0); // shield
    const h1 = oscNode(ctx, 'sine', 220);
    const trem = oscNode(ctx, 'sine', 7);
    const tremAmt = gainNode(ctx, 0);
    trem.connect(tremAmt).connect(hum.gain);
    h1.connect(hum).connect(sfxBus);

    // REALISTIC extras: gravel / grass scrub, lock-up chirp, slipstream whoosh (idle at gain 0 in cartoon)
    const gravel = mk('bandpass', 1500, 0.7);
    const lockc = mk('bandpass', 2400, 4);
    const whoosh = mk('bandpass', 600, 0.9);

    const oscs = [kerbOsc, flLfo, h1, trem];
    for (const o of oscs) o.start();
    return { windBp, gravel, lockc, whoosh, squeal, sq1, rumble, rlp, kerbOsc, kerbAmt, wind, roar, roarBp, brakeSq, bsq, sizzle, szf, flutter, hum, tremAmt, oscs };
  }

  function makeEngine() {
    return createPlayerEngine(ctx, engineBus, noiseSrc, mode === 'realistic' ? { kind: engineKind || 'combustion' } : undefined);
  }
  /** swap the player voice (mode change / body change); the old one fades out first */
  function rebuildEngine() {
    if (!ctx || !engine) return;
    const old = engine;
    old.silence(ctx.currentTime);
    setTimeout(() => {
      try {
        old.stop();
      } catch {}
    }, 250);
    engine = makeEngine();
  }
  const isElectric = (id) => ELECTRIC_BODIES.includes(id);
  function wantKind(me) {
    if (mode !== 'realistic') return null;
    const id = me?.body ?? me?.livery?.body ?? bodyId;
    return isElectric(id) ? 'electric' : 'combustion';
  }

  function init() {
    ctx = new AC({ latencyHint: 'interactive' });
    master = gainNode(ctx, settings.master);
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 10;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.2;
    comp.connect(master).connect(ctx.destination);
    sfxBus = gainNode(ctx, levelSfx());
    sfxBus.connect(comp);
    engineBus = gainNode(ctx, settings.engine);
    engineBus.connect(sfxBus);
    musicDuck = gainNode(ctx, levelMusic());
    musicDuck.connect(comp);

    noiseBuf = makeNoiseBuffer(ctx, 2);
    noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;
    noiseSrc.start();

    engine = makeEngine();
    const botBus = gainNode(ctx, 1);
    botBus.connect(engineBus);
    for (let i = 0; i < BOT_VOICES; i++) bots.push(createBotEngine(ctx, botBus));
    loops = buildLoops();
    music = createMusic(ctx, musicDuck, noiseBuf);
    music.setRealistic(mode === 'realistic');
    timer = setInterval(tick, 40);
  }

  function tick() {
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    if (lastUpdate >= 0 && now - lastUpdate > WATCHDOG && !loops._quiet) silenceLoops();
    if (!manualScene && scene === 'race' && lastUpdate >= 0 && now - lastUpdate > MENU_AFTER) {
      scene = 'menu';
      lastUpdate = -1;
    }
    syncMusic();
    music.tick();
  }

  function silenceLoops() {
    if (!ctx) return;
    const t = ctx.currentTime;
    engine.silence(t);
    for (const b of bots) {
      b.silence(t);
      b.kartId = -1;
    }
    for (const k of ['squeal', 'rumble', 'wind', 'roar', 'brakeSq', 'sizzle', 'flutter', 'hum', 'kerbAmt', 'tremAmt', 'gravel', 'lockc', 'whoosh'])
      glide(loops[k].gain, 0, t, 0.1);
    loops._quiet = true;
  }

  function unlock() {
    if (!AC) return;
    try {
      if (!ctx) init();
      try {
        if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iOS: play with the mute switch on
      } catch {}
      if (ctx.state !== 'running') {
        const p = ctx.resume();
        if (p && p.then) p.then(applyLevels, () => {});
      }
      // iOS needs a sound started inside the gesture
      const s = ctx.createBufferSource();
      s.buffer = ctx.createBuffer(1, 1, 22050);
      s.connect(ctx.destination);
      s.start(0);
      applyLevels();
    } catch {
      /* keep silent */
    }
  }

  if (hasWindow && AC) {
    const onGesture = () => {
      if (!ctx || ctx.state !== 'running') unlock(); // also recovers iOS 'interrupted'
    };
    const onVis = () => {
      if (!ctx) return;
      try {
        if (document.hidden) ctx.suspend();
        else ctx.resume().then(applyLevels, () => {});
      } catch {}
    };
    for (const ev of ['pointerdown', 'touchend', 'keydown', 'click']) {
      window.addEventListener(ev, onGesture, { capture: true, passive: true });
      listeners.push([window, ev, onGesture, true]);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
      listeners.push([document, 'visibilitychange', onVis, false]);
    }
  }

  // --- positional helpers -------------------------------------------------
  function spatial(x, z) {
    // -> {vol, pan} relative to the player's kart in the last snapshot
    const me = last?.karts?.[lastPid];
    if (!me || x == null) return { vol: 1, pan: 0 };
    const dx = x - me.x;
    const dz = z - me.z;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > HEAR_RANGE) return null;
    const rx = -Math.sin(me.heading);
    const rz = Math.cos(me.heading);
    const pan = d > 0.5 ? Math.max(-1, Math.min(1, ((dx * rx + dz * rz) / d) * 0.85)) : 0;
    return { vol: 1 / (1 + (d * d) / 150), pan };
  }
  function kartSpatial(id) {
    if (id === lastPid || id == null) return { vol: 1, pan: 0 };
    const k = last?.karts?.[id];
    return k ? spatial(k.x, k.z) : { vol: 0.5, pan: 0 };
  }
  /** true at most once per `gap` seconds for a key (dedupe of twin events, rate limits) */
  function once(key, gap) {
    const now = ctx.currentTime;
    if (now - (rate.get(key) ?? -9) < gap) return false;
    rate.set(key, now);
    if (rate.size > 256) rate.clear();
    return true;
  }

  function play(name, opts = {}, sp = { vol: 1, pan: 0 }) {
    if (!ctx || ctx.state !== 'running' || !settings.sfxOn || !sp || !SFX[name]) return;
    const vol = (opts.vol ?? 1) * sp.vol;
    if (vol < 0.02) return;
    try {
      const now = ctx.currentTime;
      while (shotEnds.length && shotEnds[0] <= now) shotEnds.shift();
      // voice limit: drop quiet / far sounds first when busy
      if (shotEnds.length >= MAX_SHOTS && !(opts.prio || vol > 0.6)) return;
      const end = now + (opts.delay || 0) + (SFX_DUR[name] ?? 0.4);
      shotEnds.push(end);
      shotEnds.sort((a, b) => a - b);
      let out = sfxBus;
      if (sp.pan) {
        out = pannerNode(ctx);
        out.pan.value = sp.pan;
        out.connect(sfxBus);
      }
      SFX[name](ctx, out, noiseBuf, { ...opts, vol });
      if (opts.duck !== false && vol > 0.3 && opts.duckAmt) duck(opts.duckAmt);
    } catch {}
  }

  function duck(amount) {
    const t = ctx.currentTime;
    const p = musicDuck.gain;
    const base = levelMusic();
    p.cancelScheduledValues(t);
    p.setTargetAtTime(base * amount, t, 0.02);
    p.setTargetAtTime(base, t + 0.35, 0.35);
  }

  // --- per-frame update ---------------------------------------------------
  function enterRace(snap) {
    scene = 'race';
    finished = false;
    raceTheme = theme || themeFromStorage();
    raceGo = snap.phase === 'racing';
  }

  function update(snap, playerId = 0) {
    if (!ctx || !snap?.karts) return;
    last = snap;
    lastPid = playerId;
    const me = snap.karts[playerId];
    if (!me || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    lastUpdate = t;
    loops._quiet = false;
    try {
      const restarted = Number.isFinite(snap.tick) && snap.tick < lastTick;
      lastTick = Number.isFinite(snap.tick) ? snap.tick : lastTick;
      if (!manualScene && (scene !== 'race' || restarted) && snap.phase !== 'finished' && !me.finished) enterRace(snap);
      else if (manualScene && restarted && scene === 'race') enterRace(snap);
      if (scene === 'race' && snap.phase === 'racing' && !raceGo) raceGo = true;

      const speed = Math.abs(me.speed ?? Math.sqrt((me.vx || 0) ** 2 + (me.vz || 0) ** 2));
      const resetting = (me.resetTicks || 0) > 0;
      const gas = me.gas ?? (me.throttle ?? 0) > 0.5;
      const throttle = clamp01(me.throttle ?? (gas ? 1 : 0));
      const brake = clamp01(me.brake ?? 0);
      const rev = !!me.reverse;
      let rpm = Number.isFinite(me.rpm) && me.rpm > 0 ? me.rpm : rpmFromSpeed(speed, throttle);
      if (rev) rpm = IDLE_RPM + speed * 900 + throttle * 1500;
      if (resetting) rpm = IDLE_RPM + 1500; // wheels spin free in the air
      smoothRpm += (rpm - smoothRpm) * 0.35;
      const k = Math.max(0, Math.min(1, (smoothRpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM)));
      const level = engineLevel({ speed, throttle, rpm: smoothRpm, boost: (me.boostTicks || 0) > 0 ? 1 : 0, resetting });
      const slip = Math.abs(me.slip || 0);
      const spinning = (me.spinTicks || 0) > 0;
      const surf = me.surface || 'road';
      const offroad = surf === 'grass' ? 1 : 0;
      const sv = Math.min(1, speed / 8);
      const slide = Math.min(1, Math.max(0, (slip - 0.08) / 0.25)) * sv;
      const boost = (me.boostTicks || 0) > 0 ? 1 : 0;
      const load = Math.min(1, slide * 0.8 + offroad * 0.5 * sv + (spinning ? 0.6 : 0));
      const real = mode === 'realistic';
      if (real) {
        const kind = wantKind(me);
        if (kind !== engineKind) {
          engineKind = kind;
          rebuildEngine();
        }
        engine.set(smoothRpm, throttle, load, boost, level, t, rev, speed, me.rpmMax || REAL_MAX_RPM);
      } else engine.set(smoothRpm, throttle, load, boost, level, t, rev);

      // lift-off crackle (decel pops) at high revs
      if (prevThr > 0.6 && throttle < 0.3 && smoothRpm > 6500 && !rev && once('crackle', 0.5)) engine.crackle(t, 3 + Math.floor(k * 4));
      else if (throttle < 0.2 && smoothRpm > 8000 && Math.random() < 0.015) engine.crackle(t, 1);
      prevThr = throttle;
      // reverse: whirr on engage, soft beep-beep while reversing
      if (rev && !wasRev) {
        play('reverse_on', { vol: 0.8 });
        nextBeep = t + 0.12;
      }
      if (rev && t >= nextBeep) {
        engine.beep(t);
        nextBeep = t + 0.55;
      }
      wasRev = rev;

      // tyres: squeal on tarmac/kerb only
      const sq = (surf === 'grass' ? 0.15 : 1) * Math.max(slide, spinning ? 0.7 * sv : 0);
      glide(loops.squeal.gain, sq * 0.12, t, 0.05);
      glide(loops.sq1.frequency, 1700 + slide * 500 + speed * 6, t, 0.08);
      // brake squeal: hard pedal at speed
      const bs = !rev && brake > 0.6 && speed > 8 && me.onGround !== false ? Math.min(1, (speed - 8) / 10) : 0;
      glide(loops.brakeSq.gain, bs * 0.06, t, bs ? 0.04 : 0.08);
      glide(loops.bsq.frequency, 2100 + speed * 12, t, 0.1);
      // drift sizzle (brighter with the mini-turbo tier)
      const drift = me.drift ? 1 : 0;
      const tier = (me.driftTicks || 0) >= 132 ? 2 : (me.driftTicks || 0) >= 66 ? 1 : 0;
      glide(loops.sizzle.gain, drift * (0.03 + tier * 0.015), t, 0.05);
      glide(loops.szf.frequency, 2600 + tier * 700, t, 0.1);
      // parachute flutter while falling after a reset
      glide(loops.flutter.gain, (me.resetTicks || 0) > 26 ? 0.14 : 0, t, 0.06);
      // rumble: grass = low noise; kerb = chattering pulses at speed
      const kerb = surf === 'kerb' ? 1 : 0;
      if (real) updateRealLayers(me, t, speed, surf, offroad, kerb);
      else {
        glide(loops.rumble.gain, offroad * Math.min(1, speed / 12) * 0.4 + kerb * sv * 0.15, t, 0.06);
        glide(loops.kerbAmt.gain, kerb * sv * 0.15, t, 0.06);
        glide(loops.kerbOsc.frequency, 8 + speed * 2.2, t, 0.05);
        glide(loops.rlp.frequency, 140 + speed * 6 + kerb * 220, t, 0.1);
        const w = Math.min(1, speed / 32);
        glide(loops.wind.gain, w * w * 0.08, t, 0.1);
      }
      glide(loops.roar.gain, boost * 0.2, t, boost ? 0.04 : 0.25);
      glide(loops.roarBp.frequency, 500 + speed * 30, t, 0.1);
      const sh = (me.shieldTicks || 0) > 0 ? 1 : 0;
      glide(loops.hum.gain, sh * 0.03, t, 0.1);
      glide(loops.tremAmt.gain, sh * 0.02, t, 0.1);

      updateBots(snap, playerId, me, t);
    } catch {
      /* never break the game loop */
    }
  }

  /**
   * REALISTIC layers (REALISM.md 6.2-6.4): kerb rumble (low-passed noise at 90 Hz, chopped at
   * speed / 0.35 Hz), gravel / grass scrub with stone ticks, wind (x1.6 in helmet view), the
   * slipstream whoosh on a draft rising edge and the lock-up chirp. Only glides, no new nodes.
   */
  function updateRealLayers(me, t, speed, surf, offroad, kerb) {
    const sp = Math.min(1, speed / REAL_TOP_SPEED);
    const spK = Math.min(1, speed / 20);
    glide(loops.rumble.gain, offroad * Math.min(1, speed / 12) * 0.3 + kerb * spK * 0.18, t, kerb ? 0.08 : 0.06);
    glide(loops.kerbAmt.gain, kerb * spK * 0.18, t, 0.08);
    glide(loops.kerbOsc.frequency, Math.min(90, Math.max(2, speed / 0.35)), t, 0.05);
    glide(loops.rlp.frequency, kerb ? 90 : 140 + speed * 6, t, 0.08);
    if (kerb && prevSurf !== 'kerb' && speed > 4 && once('kerbbump', 0.25)) play('thump_real', { vol: 0.15 + 0.35 * sp });
    const gravel = surf === 'gravel' ? 1 : offroad * 0.5;
    glide(loops.gravel.gain, gravel * Math.min(1, speed / 15) * 0.11, t, 0.08);
    if (surf === 'gravel' && speed > 6 && Math.random() < 0.06 * Math.min(1, speed / 20)) play('stone', { pitch: Math.random(), vol: 0.5 }); // render-time RNG only
    glide(loops.wind.gain, 0.12 * sp * sp * (camera === 'helmet' ? 1.6 : 1), t, 0.1);
    glide(loops.windBp.frequency, 400 + 1400 * sp, t, 0.1);
    const lock = me.lock || 0;
    glide(loops.lockc.gain, lock > 0.3 ? 0.1 * Math.min(1, lock) * Math.min(1, speed / 6) : 0, t, 0.04);
    const dr = me.draft || 0;
    if (dr > 0.3 && prevDraft <= 0.3 && speed > 8) {
      const g = loops.whoosh.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(0.0001, t);
      g.linearRampToValueAtTime(0.1 * dr + 0.04, t + 0.1);
      g.setTargetAtTime(0.0001, t + 0.1, 0.18);
    }
    prevDraft = dr;
    prevSurf = surf;
  }

  function updateBots(snap, pid, me, t) {
    const rx = -Math.sin(me.heading);
    const rz = Math.cos(me.heading);
    const cand = [];
    for (const k of snap.karts) {
      if (!k || k.id === pid) continue;
      const dx = k.x - me.x;
      const dz = k.z - me.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < BOT_RANGE * BOT_RANGE) cand.push({ k, dx, dz, d: Math.sqrt(d2) });
    }
    cand.sort((a, b) => a.d - b.d || a.k.id - b.k.id);
    const chosen = cand.slice(0, BOT_VOICES);
    const free = bots.filter((v) => !chosen.some((c) => c.k.id === v.kartId));
    for (const c of chosen) {
      let v = bots.find((b) => b.kartId === c.k.id);
      if (!v) {
        v = free.shift();
        v.kartId = c.k.id;
      }
      const d = Math.max(c.d, 0.5);
      const rvx = (c.k.vx || 0) - (me.vx || 0);
      const rvz = (c.k.vz || 0) - (me.vz || 0);
      const closing = -(rvx * c.dx + rvz * c.dz) / d;
      const doppler = Math.max(0.9, Math.min(1.1, SOUND_SPEED / (SOUND_SPEED - closing)));
      const fade = 1 - c.d / BOT_RANGE;
      const thr = clamp01(c.k.throttle ?? (c.k.gas ? 1 : 0.6));
      const vol = (0.09 * fade * fade * (0.4 + 0.6 * thr)) / (1 + (c.d * c.d) / 25);
      const pan = Math.max(-0.9, Math.min(0.9, ((c.dx * rx + c.dz * rz) / d) * 0.9));
      const rpm = Number.isFinite(c.k.rpm) && c.k.rpm > 0 ? c.k.rpm : rpmFromSpeed(c.k.speed || 0, thr);
      v.set(rpm, thr, vol, pan, doppler, t);
    }
    for (const v of free) {
      v.kartId = -1;
      v.silence(t);
    }
  }

  // --- events ---------------------------------------------------------------
  function heroOfKart(id) {
    return last?.karts?.[id]?.hero;
  }

  function event(e) {
    if (!ctx || !e || ctx.state !== 'running') return;
    try {
      const pid = lastPid;
      const me = e.kartId === pid;
      switch (e.type) {
        case 'countdown':
          play('beep', { n: e.n, prio: true });
          if (e.n === 0) {
            if (!manualScene && scene !== 'race') enterRace(last || {});
            raceGo = true;
            syncMusic();
          }
          break;
        case 'item_pickup':
          if (me) play('pickup');
          break;
        case 'rocket_fire':
          play('rocket', {}, kartSpatial(e.kartId));
          break;
        case 'oil_drop':
          play('splat', { vol: 0.8 }, spatial(e.x, e.z));
          break;
        case 'bomb_drop':
          play('drop', {}, spatial(e.x, e.z));
          break;
        case 'turbo':
        case 'boost': {
          // items emit turbo + boost together: one sound per kart per 0.3 s
          if (!once(`boost:${e.kartId}`, 0.3)) break;
          const sp = kartSpatial(e.kartId);
          if (e.cause === 'start') play('start_boost', { prio: me }, sp);
          else if (e.cause === 'drift') play('mini_turbo', {}, sp);
          else if (e.cause === 'skill') break; // the skill stinger covers it
          else play('turbo', {}, sp);
          break;
        }
        case 'shield_on':
          play('shield', {}, kartSpatial(e.kartId));
          break;
        case 'shield_block':
          play('block', {}, kartSpatial(e.kartId));
          break;
        case 'hit': {
          const sp = kartSpatial(e.kartId);
          if (mode === 'realistic') {
            // plastic crack + thud, no cartoon boom / spin whistle / hero voice
            if (e.cause === 'trap') play('splat', {}, sp);
            else if (e.cause === 'rocket' || e.cause == null) play('crack', { vol: 0.9, duckAmt: 0.35, prio: true }, sp);
            if (me) play('thump_real', { vol: 0.7, delay: 0.05 });
            break;
          }
          // bombs emit bomb_explode, balls ball_hit, skills skill_hit on the same tick
          if (e.cause === 'rocket' || e.cause == null) play('explosion', { vol: 0.9, duckAmt: 0.35, prio: true }, sp);
          else if (e.cause === 'trap') play('splat', {}, sp);
          if (me) {
            play('spin', { vol: 0.7, delay: 0.05 });
            const h = heroOfKart(pid);
            if (h && once('ouch', 1)) play('voice', { hero: h, pitch: 0.85, vol: 0.6, delay: 0.25 });
          }
          break;
        }
        case 'bomb_explode':
          if (mode === 'realistic') play('crack', { duckAmt: 0.3, prio: true }, spatial(e.x, e.z));
          else play('explosion', { duckAmt: 0.3, prio: true }, spatial(e.x, e.z));
          break;
        case 'oil_spin':
          play('spin', {}, kartSpatial(e.kartId));
          break;
        case 'collide': {
          if (e.a !== pid && e.b !== pid) {
            const sp = kartSpatial(e.a);
            if (!sp || sp.vol < 0.15) break;
          }
          if (!once(`col:${e.a * 16 + e.b}`, 0.15)) break;
          const v = Math.min(1, (e.impulse || 1) / 6);
          play(mode === 'realistic' ? 'thump_real' : 'thump', { vol: 0.25 + 0.75 * v }, kartSpatial(e.a === pid ? pid : e.a));
          break;
        }
        case 'lap':
          if (me && e.lap > 1) play('lap', { final: e.lap === (last?.laps ?? 3), prio: true });
          break;
        case 'finish':
          if (me) {
            const win = (e.rank ?? 9) <= 3;
            finished = true;
            if (!manualScene) scene = 'results';
            if (music && settings.musicOn && devSong === undefined) music.jingle(win ? 'win' : 'lose', 'menu');
            else play('finish', { rank: e.rank });
            play('cheer', { vol: win ? 1 : 0.6, prio: true });
            const h = heroOfKart(pid);
            if (h && mode !== 'realistic') play('voice', { hero: h, vol: 0.8, delay: 0.5, pitch: win ? 1.1 : 0.9 });
          } else {
            const sp = kartSpatial(e.kartId);
            if (sp && sp.vol > 0.2) play('cheer', { vol: 0.3 }, sp);
          }
          break;

        // ---- round 3: reset
        case 'reset_start':
        case 'reset_lift': {
          if (!once(`lift:${e.kartId}`, 0.2)) break;
          const sp = e.type === 'reset_lift' && e.x != null ? spatial(e.x, e.z) : spatial(e.fromX ?? e.x, e.fromZ ?? e.z);
          play('reset_lift', { prio: me }, me ? undefined : sp);
          if (e.type === 'reset_start' && once(`drop:${e.kartId}`, 0.2)) play('reset_drop', { delay: 0.12 }, me ? undefined : spatial(e.x, e.z));
          break;
        }
        case 'reset_drop':
          if (once(`drop:${e.kartId}`, 0.2)) play('reset_drop', { delay: 0.12 }, me ? undefined : spatial(e.x, e.z));
          break;
        case 'reset_land':
          play('reset_land', { prio: me, duckAmt: me ? 0.6 : 0 }, me ? undefined : spatial(e.x, e.z));
          break;

        // ---- round 3: skills
        case 'skill_ready':
          if (me) play('skill_ready', { prio: true });
          break;
        case 'skill_use': {
          const { kind, variant } = skillKind(e);
          const sp = kartSpatial(e.kartId);
          play('skill', { kind, variant, prio: me, duckAmt: me ? 0.5 : 0 }, sp);
          const hero = e.hero || heroOfKart(e.kartId);
          if (hero && mode !== 'realistic') play('voice', { hero, delay: 0.06, vol: me ? 0.9 : 0.7 }, sp);
          break;
        }
        case 'skill_hit':
          play('bonk', { vol: 0.8 }, kartSpatial(e.kartId));
          if (me) play('spin', { vol: 0.6, delay: 0.05 });
          break;
        case 'skill_end':
          if (me) play('skill_end');
          break;
        case 'skill_land':
          play('skill_land', {}, spatial(e.x, e.z));
          break;
        case 'skill_steal':
          if (me || e.from === pid) play('kaching', { prio: true });
          else play('kaching', { vol: 0.5 }, kartSpatial(e.kartId));
          break;
        case 'item_pop':
          play('item_pop', {}, spatial(e.x, e.z));
          break;
        case 'trap_drop':
          play('trap_drop', { skin: e.skin }, spatial(e.x, e.z));
          break;

        // ---- round 3: pedals, drift, ball
        case 'hop':
          if (me) play('hop');
          break;
        case 'drift_end':
          break; // mini-turbo arrives as boost {cause:'drift'}
        case 'brake_skid':
          if (me) {
            if (once('skid', 0.25)) play('skid', { vol: Math.min(1, 0.5 + (e.speed || 10) / 30) });
          } else {
            const sp = kartSpatial(e.kartId);
            if (sp && sp.vol > 0.3 && once(`skid:${e.kartId}`, 0.4)) play('skid', { vol: 0.5 }, sp);
          }
          break;
        case 'reverse':
          break; // handled continuously in update() (whirr + beeps)
        case 'ball_throw':
          play('ball_throw', {}, kartSpatial(e.kartId));
          break;
        case 'ball_bounce':
          if (once('ball_bounce', 0.08)) play('ball_bounce', {}, spatial(e.x, e.z));
          break;
        case 'ball_hit':
          play('ball_hit', { prio: true, duckAmt: me ? 0.5 : 0 }, e.x != null ? spatial(e.x, e.z) : kartSpatial(e.kartId));
          if (me) play('spin', { vol: 0.6, delay: 0.1 });
          break;
        default:
          break;
      }
    } catch {}
  }

  return {
    unlock,
    update,
    event,
    play: (name, opts) => play(name, opts),
    ui(name = 'click', opts = {}) {
      if (UI_SOUNDS.includes(name)) play(name, { ...opts, prio: true });
    },
    /** REALISM.md 6: 'cartoon' | 'realistic' (persisted by main via be.mode). */
    setMode(m) {
      const next = m === 'realistic' ? 'realistic' : 'cartoon';
      if (next === mode) return mode;
      mode = next;
      engineKind = wantKind(last?.karts?.[lastPid]);
      prevDraft = 0;
      prevSurf = 'road';
      if (ctx) {
        rebuildEngine();
        music?.setRealistic(mode === 'realistic');
      }
      return mode;
    },
    getMode: () => mode,
    /** kart body id of the player (livery.body): electric / sofa / barrel pick the electric voice */
    setBody(id) {
      bodyId = id || null;
      if (mode === 'realistic') {
        const k = wantKind(last?.karts?.[lastPid]);
        if (k !== engineKind) {
          engineKind = k;
          rebuildEngine();
        }
      }
    },
    /** camera view ('chase' | 'close' | 'helmet'): wind is louder in the helmet view */
    setCamera(m) {
      camera = m;
    },
    setTrack(x) {
      const th = THEMES[x] || THEMES[x?.theme] || THEMES[x?.id];
      if (!th) return;
      theme = th;
      raceTheme = th;
      if (ctx) syncMusic();
    },
    setScene(name, { restart = false } = {}) {
      if (!['menu', 'race', 'results', 'pause'].includes(name)) return;
      manualScene = true;
      // restart: a new race (retry from the pause menu) even if a race scene is running
      if (name === 'race' && (restart || (scene !== 'race' && scene !== 'pause'))) {
        finished = false;
        raceGo = !!last && last.phase === 'racing';
        raceTheme = theme || themeFromStorage();
      }
      scene = name;
      if (ctx) syncMusic();
    },
    playSong(name) {
      devSong = name === undefined ? undefined : name;
      if (ctx) syncMusic();
    },
    jingle(kind = 'win') {
      if (music && ctx.state === 'running') music.jingle(kind, wantedSong());
    },
    setMusic(on) {
      settings.musicOn = !!on;
      saveSettings(settings);
      applyLevels();
    },
    setSfx(on) {
      settings.sfxOn = !!on;
      saveSettings(settings);
      applyLevels();
    },
    setVolume(name, v) {
      if (!['master', 'sfx', 'engine', 'music'].includes(name)) return;
      settings[name] = clamp01(+v || 0);
      saveSettings(settings);
      applyLevels();
    },
    getSettings: () => ({ ...settings }),
    isUnlocked: () => !!ctx && ctx.state === 'running',
    get scene() {
      return scene;
    },
    get song() {
      return music?.song ?? null;
    },
    get context() {
      return ctx;
    },
    dispose() {
      clearInterval(timer);
      for (const [tgt, ev, fn, cap] of listeners) tgt.removeEventListener(ev, fn, cap);
      listeners.length = 0;
      try {
        engine?.stop();
        for (const b of bots) b.stop();
        for (const o of loops?.oscs || []) o.stop();
        ctx?.close();
      } catch {}
      ctx = null;
      bots = [];
    },
  };
}
