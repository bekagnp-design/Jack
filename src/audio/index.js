// Audio (Web Audio API, all sounds synthesized procedurally, no files). Not sim code.
//
// CONTRACT (ARCHITECTURE.md):
//   createAudio() -> {
//     unlock(),                    // from a user gesture; also auto-called on first touch/key (iOS-safe)
//     update(snapshot, playerId),  // once per rendered frame: engine, tyres, rumble, bot engines
//     event(e),                    // one sim event (constants.js EVENT_TYPES)
//     setMusic(on), setSfx(on),    // persisted toggles
//     dispose()
//   }
// Extras: setVolume('master'|'sfx'|'engine'|'music', 0..1), getSettings(), play(name, opts)
//         (dev: beep|pickup|rocket|explosion|thump|splat|spin|drop|shield|block|turbo|lap|finish),
//         isUnlocked(), get context.
// Silent no-op when Web Audio is unavailable (Node, old browsers). Never throws.
//
// Graph: engine bus -> sfx bus ┐
//        one-shots  -> sfx bus ├-> compressor -> master -> destination
//        music -> duck gain ---┘

import { loadSettings, saveSettings, clamp01 } from './settings.js';
import { makeNoiseBuffer, makePulseWave, gainNode, filterNode, oscNode, pannerNode, glide } from './synth.js';
import { createPlayerEngine, createBotEngine, rpmFromSpeed } from './engine.js';
import { SFX } from './sfx.js';
import { createMusic } from './music.js';

const BOT_VOICES = 3;
const BOT_RANGE = 55; // m
const HEAR_RANGE = 80; // m, events farther than this are skipped
const SOUND_SPEED = 343;
const WATCHDOG = 0.3; // s without update() -> fade the engine/tyres (menu, results)

export function createAudio() {
  const settings = loadSettings();
  const hasWindow = typeof window !== 'undefined';
  const AC = hasWindow ? window.AudioContext || window.webkitAudioContext : null;

  let ctx = null;
  let master, comp, sfxBus, engineBus, musicDuck, noiseBuf, noiseSrc, pulseWave;
  let engine = null;
  let bots = [];
  let tyres = null;
  let music = null;
  let timer = 0;
  let lastUpdate = -1;
  let last = null; // last snapshot seen by update()
  let lastPid = 0;
  const lastCollide = new Map();
  const lastTurbo = new Map();
  const listeners = [];

  function levelSfx() {
    return settings.sfxOn ? settings.sfx : 0;
  }
  function levelMusic() {
    return settings.musicOn ? settings.music * 0.85 : 0;
  }
  function applyLevels() {
    if (!ctx) return;
    const t = ctx.currentTime;
    glide(master.gain, settings.master, t, 0.03);
    glide(sfxBus.gain, levelSfx(), t, 0.03);
    glide(engineBus.gain, settings.engine, t, 0.03);
    musicDuck.gain.cancelScheduledValues(t); // drop a pending duck release
    glide(musicDuck.gain, levelMusic(), t, 0.05);
    if (music) {
      if (settings.musicOn && ctx.state === 'running') music.start();
      else if (!settings.musicOn) music.stop();
    }
  }

  function buildTyres() {
    // tyre squeal: two resonant bands of noise; grass/kerb rumble; wind; turbo roar; shield hum
    const squeal = gainNode(ctx, 0);
    const sq1 = filterNode(ctx, 'bandpass', 2100, 9);
    const sq2 = filterNode(ctx, 'bandpass', 3300, 12);
    noiseSrc.connect(sq1).connect(squeal);
    noiseSrc.connect(sq2).connect(squeal);
    squeal.connect(sfxBus);

    const rumble = gainNode(ctx, 0);
    const rlp = filterNode(ctx, 'lowpass', 200, 1.5);
    const kerbOsc = oscNode(ctx, 'square', 30);
    const kerbAmt = gainNode(ctx, 0);
    kerbOsc.connect(kerbAmt).connect(rumble.gain);
    noiseSrc.connect(rlp).connect(rumble).connect(sfxBus);

    const wind = gainNode(ctx, 0);
    noiseSrc.connect(filterNode(ctx, 'bandpass', 900, 0.4)).connect(wind).connect(sfxBus);

    const roar = gainNode(ctx, 0);
    const roarBp = filterNode(ctx, 'bandpass', 700, 0.8);
    noiseSrc.connect(roarBp).connect(roar).connect(sfxBus);

    const hum = gainNode(ctx, 0);
    const h1 = oscNode(ctx, 'sine', 110);
    const h2 = oscNode(ctx, 'triangle', 165.5);
    const trem = oscNode(ctx, 'sine', 7);
    const tremAmt = gainNode(ctx, 0);
    trem.connect(tremAmt).connect(hum.gain);
    h1.connect(hum);
    h2.connect(gainNode(ctx, 0.4)).connect(hum);
    hum.connect(sfxBus);
    for (const o of [kerbOsc, h1, h2, trem]) o.start();
    return { squeal, sq1, sq2, rumble, rlp, kerbOsc, kerbAmt, wind, roar, roarBp, hum, tremAmt, oscs: [kerbOsc, h1, h2, trem] };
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
    pulseWave = makePulseWave(ctx, 0.18);

    engine = createPlayerEngine(ctx, engineBus, noiseSrc, pulseWave);
    const botBus = gainNode(ctx, 1);
    botBus.connect(engineBus);
    for (let i = 0; i < BOT_VOICES; i++) bots.push(createBotEngine(ctx, botBus, pulseWave));
    tyres = buildTyres();
    music = createMusic(ctx, musicDuck, noiseBuf);
    timer = setInterval(tick, 40);
  }

  function tick() {
    if (!ctx || ctx.state !== 'running') return;
    if (settings.musicOn && !music.playing) music.start();
    music.tick();
    if (lastUpdate >= 0 && ctx.currentTime - lastUpdate > WATCHDOG) {
      lastUpdate = -1;
      silenceLoops();
    }
  }

  function silenceLoops() {
    if (!ctx) return;
    const t = ctx.currentTime;
    engine.silence(t);
    for (const b of bots) {
      b.silence(t);
      b.kartId = -1;
    }
    for (const g of [tyres.squeal, tyres.rumble, tyres.wind, tyres.roar, tyres.hum, tyres.kerbAmt, tyres.tremAmt])
      glide(g.gain, 0, t, 0.1);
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
      if (!ctx || ctx.state !== 'running') unlock();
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

  function play(name, opts = {}, sp = { vol: 1, pan: 0 }) {
    if (!ctx || ctx.state !== 'running' || !settings.sfxOn || !sp || !SFX[name]) return;
    const vol = (opts.vol ?? 1) * sp.vol;
    if (vol < 0.02) return;
    try {
      let out = sfxBus;
      if (sp.pan) {
        out = pannerNode(ctx);
        out.pan.value = sp.pan;
        out.connect(sfxBus);
      }
      SFX[name](ctx, out, noiseBuf, { ...opts, vol });
      if (opts.duck !== false && vol > 0.3) duck(opts.duckAmt ?? 0.45);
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
  function update(snap, playerId = 0) {
    if (!ctx || !snap?.karts) return;
    last = snap;
    lastPid = playerId;
    const me = snap.karts[playerId];
    if (!me || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    lastUpdate = t;
    try {
      const speed = Math.abs(me.speed ?? Math.sqrt((me.vx || 0) ** 2 + (me.vz || 0) ** 2));
      const throttle = clamp01(me.throttle ?? (snap.phase === 'racing' ? 1 : 0));
      const rpm = Number.isFinite(me.rpm) && me.rpm > 0 ? me.rpm : rpmFromSpeed(speed, throttle);
      const slip = Math.abs(me.slip || 0);
      const spinning = (me.spinTicks || 0) > 0;
      const surf = me.surface || 'road';
      const offroad = surf === 'grass' ? 1 : 0;
      const sv = Math.min(1, speed / 8);
      const slide = Math.min(1, Math.max(0, (slip - 0.08) / 0.25)) * sv;
      const boost = (me.boostTicks || 0) > 0 ? 1 : 0;
      const load = Math.min(1, slide * 0.8 + offroad * 0.5 * sv + (spinning ? 0.6 : 0));
      engine.set(rpm, throttle, load, boost, 1, t);

      // tyres: squeal on tarmac/kerb only
      const sq = (surf === 'grass' ? 0.15 : 1) * Math.max(slide, spinning ? 0.8 * sv : 0);
      glide(tyres.squeal.gain, sq * 0.22, t, 0.05);
      glide(tyres.sq1.frequency, 1900 + slide * 600 + speed * 8, t, 0.08);
      glide(tyres.sq2.frequency, 3000 + slide * 700, t, 0.08);
      // rumble: grass = low noise; kerb = chattering pulses at speed
      const kerb = surf === 'kerb' ? 1 : 0;
      const rumbleBase = offroad * Math.min(1, speed / 12) * 0.5 + kerb * sv * 0.18;
      glide(tyres.rumble.gain, rumbleBase, t, 0.06);
      glide(tyres.kerbAmt.gain, kerb * sv * 0.18, t, 0.06);
      glide(tyres.kerbOsc.frequency, 8 + speed * 2.2, t, 0.05);
      glide(tyres.rlp.frequency, 140 + speed * 6 + kerb * 250, t, 0.1);
      const w = Math.min(1, speed / 32);
      glide(tyres.wind.gain, w * w * 0.12, t, 0.1);
      glide(tyres.roar.gain, boost * 0.3, t, boost ? 0.04 : 0.25);
      glide(tyres.roarBp.frequency, 600 + speed * 40, t, 0.1);
      const sh = (me.shieldTicks || 0) > 0 ? 1 : 0;
      glide(tyres.hum.gain, sh * 0.05, t, 0.1);
      glide(tyres.tremAmt.gain, sh * 0.04, t, 0.1);

      updateBots(snap, playerId, me, t);
    } catch {
      /* never break the game loop */
    }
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
    // keep voices attached to the same kart where possible (no pitch jumps)
    const free = bots.filter((v) => !chosen.some((c) => c.k.id === v.kartId));
    for (const c of chosen) {
      let v = bots.find((b) => b.kartId === c.k.id);
      if (!v) {
        v = free.shift();
        v.kartId = c.k.id;
      }
      const d = Math.max(c.d, 0.5);
      // Doppler from the closing speed along the line of sight
      const rvx = (c.k.vx || 0) - (me.vx || 0);
      const rvz = (c.k.vz || 0) - (me.vz || 0);
      const closing = -(rvx * c.dx + rvz * c.dz) / d;
      const doppler = Math.max(0.85, Math.min(1.15, SOUND_SPEED / (SOUND_SPEED - closing)));
      const fade = 1 - c.d / BOT_RANGE;
      const vol = (0.28 * fade * fade) / (1 + (c.d * c.d) / 120);
      const pan = Math.max(-0.9, Math.min(0.9, ((c.dx * rx + c.dz * rz) / d) * 0.9));
      const thr = clamp01(c.k.throttle ?? 1);
      const rpm = Number.isFinite(c.k.rpm) && c.k.rpm > 0 ? c.k.rpm : rpmFromSpeed(c.k.speed || 0, thr);
      v.set(rpm, thr, vol, pan, doppler, t);
    }
    for (const v of free) {
      v.kartId = -1;
      v.silence(t);
    }
  }

  // --- events ---------------------------------------------------------------
  function event(e) {
    if (!ctx || !e || ctx.state !== 'running') return;
    try {
      const pid = lastPid;
      switch (e.type) {
        case 'countdown':
          play('beep', { n: e.n, duck: false });
          break;
        case 'item_pickup':
          if (e.kartId === pid) play('pickup');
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
          // items emit turbo + boost together: one roar per kart per 0.3 s
          const now = ctx.currentTime;
          if (now - (lastTurbo.get(e.kartId) ?? -1) < 0.3) break;
          lastTurbo.set(e.kartId, now);
          play('turbo', {}, kartSpatial(e.kartId));
          break;
        }
        case 'shield_on':
          play('shield', {}, kartSpatial(e.kartId));
          break;
        case 'shield_block':
          play('block', {}, kartSpatial(e.kartId));
          break;
        case 'hit':
          // bombs also emit bomb_explode at the same tick; avoid a double boom
          if (e.cause !== 'bomb') play('explosion', { vol: 0.9, duckAmt: 0.3 }, kartSpatial(e.kartId));
          if (e.kartId === pid) play('spin', { vol: 0.7, duck: false });
          break;
        case 'bomb_explode':
          play('explosion', { duckAmt: 0.25 }, spatial(e.x, e.z));
          break;
        case 'oil_spin':
          play('spin', {}, kartSpatial(e.kartId));
          break;
        case 'collide': {
          if (e.a !== pid && e.b !== pid) {
            const sp = kartSpatial(e.a);
            if (!sp || sp.vol < 0.15) break;
          }
          const key = e.a * 16 + e.b;
          const now = ctx.currentTime;
          if (now - (lastCollide.get(key) ?? -1) < 0.15) break;
          lastCollide.set(key, now);
          const v = Math.min(1, (e.impulse || 1) / 6);
          play('thump', { vol: 0.25 + 0.75 * v, duck: v > 0.5 }, kartSpatial(e.a === pid ? pid : e.a));
          break;
        }
        case 'lap':
          if (e.kartId === pid && e.lap > 1) play('lap', { final: e.lap === (last?.laps ?? 3) });
          break;
        case 'finish':
          if (e.kartId === pid) play('finish', { rank: e.rank, duckAmt: 0.2 });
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
        ctx?.close();
      } catch {}
      ctx = null;
      bots = [];
    },
  };
}
