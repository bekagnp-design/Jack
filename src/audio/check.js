// Offline audio QA (browser only, dev/audio.html "?check=1"): renders the engine and the music
// into an OfflineAudioContext and measures (a) the engine's spectral energy above 2 kHz
// ("no buzz") and (b) the engine level relative to the music, with the default settings.
// Not imported by the game.

import { makeNoiseBuffer, gainNode } from './synth.js';
import { createPlayerEngine, engineLevel, rpmFromSpeed } from './engine.js';
import { createMusic } from './music.js';
import { DEFAULT_SETTINGS } from './settings.js';

const SR = 44100;

function fftMag(x) {
  // in-place radix-2 on a copy; returns |X[k]|^2 for k < n/2
  const n = x.length;
  const re = Float64Array.from(x);
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k);
        const wi = Math.sin(ang * k);
        const ar = re[i + k + len / 2];
        const ai = im[i + k + len / 2];
        const tr = ar * wr - ai * wi;
        const ti = ar * wi + ai * wr;
        re[i + k + len / 2] = re[i + k] - tr;
        im[i + k + len / 2] = im[i + k] - ti;
        re[i + k] += tr;
        im[i + k] += ti;
      }
  }
  const out = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) out[k] = re[k] * re[k] + im[k] * im[k];
  return out;
}

/** fraction of spectral energy above `hz` (Hann-windowed 4096-point frames) */
export function energyAbove(data, hz = 2000, sr = SR) {
  const N = 4096;
  let hi = 0;
  let all = 0;
  const w = new Float64Array(N);
  for (let i = 0; i < N; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
  const kc = Math.round((hz / sr) * N);
  for (let off = 0; off + N <= data.length; off += N) {
    const fr = new Float64Array(N);
    for (let i = 0; i < N; i++) fr[i] = data[off + i] * w[i];
    const m = fftMag(fr);
    for (let k = 1; k < N / 2; k++) {
      all += m[k];
      if (k >= kc) hi += m[k];
    }
  }
  return all > 0 ? hi / all : 0;
}

export function rms(data) {
  let s = 0;
  for (let i = 0; i < data.length; i++) s += data[i] * data[i];
  return Math.sqrt(s / Math.max(1, data.length));
}
const db = (x) => 20 * Math.log10(Math.max(1e-9, x));

/** scenario: [{at, rpm, throttle, speed, boost}] keyframes */
async function renderEngine(seconds, keys) {
  const ctx = new OfflineAudioContext(1, SR * seconds, SR);
  const noiseBuf = makeNoiseBuffer(ctx, 2);
  const noise = ctx.createBufferSource();
  noise.buffer = noiseBuf;
  noise.loop = true;
  noise.start();
  // same bus gains as the game with default settings: engine bus -> sfx bus
  const bus = gainNode(ctx, DEFAULT_SETTINGS.engine * DEFAULT_SETTINGS.sfx * DEFAULT_SETTINGS.master);
  bus.connect(ctx.destination);
  const eng = createPlayerEngine(ctx, bus, noise);
  for (let t = 0; t < seconds; t += 1 / 30) {
    let a = keys[0];
    let b = keys[keys.length - 1];
    for (let i = 0; i < keys.length - 1; i++) if (keys[i].at <= t && keys[i + 1].at > t) [a, b] = [keys[i], keys[i + 1]];
    const u = b.at > a.at ? Math.min(1, (t - a.at) / (b.at - a.at)) : 0;
    const L = (p) => (a[p] ?? 0) + ((b[p] ?? 0) - (a[p] ?? 0)) * u;
    const speed = L('speed');
    const throttle = L('throttle');
    const rpm = a.rpm != null ? L('rpm') : rpmFromSpeed(speed, throttle);
    const boost = L('boost');
    eng.set(rpm, throttle, 0, boost, engineLevel({ speed, throttle, rpm, boost }), t);
    if (a.crackle && Math.abs(t - a.at) < 1 / 60) eng.crackle(t, 5);
  }
  const buf = await ctx.startRendering();
  return buf.getChannelData(0);
}

async function renderMusic(song, seconds) {
  const ctx = new OfflineAudioContext(1, SR * seconds, SR);
  const noiseBuf = makeNoiseBuffer(ctx, 2);
  const out = gainNode(ctx, DEFAULT_SETTINGS.music * 0.85 * DEFAULT_SETTINGS.master);
  out.connect(ctx.destination);
  const m = createMusic(ctx, out, noiseBuf);
  m.setSong(song);
  m.prime(seconds);
  const buf = await ctx.startRendering();
  return buf.getChannelData(0);
}

export async function runAudioCheck() {
  const res = { engine: {}, music: {} };
  const scenarios = {
    idle_stopped: [{ at: 0, rpm: 2200, throttle: 0, speed: 0 }, { at: 3, rpm: 2200, throttle: 0, speed: 0 }],
    full_gas_sweep: [{ at: 0, throttle: 1, speed: 2 }, { at: 3, throttle: 1, speed: 33 }],
    cruise_top: [{ at: 0, throttle: 1, speed: 30 }, { at: 3, throttle: 1, speed: 30, boost: 1 }],
    lift_off: [{ at: 0, throttle: 0, speed: 30, crackle: 1 }, { at: 3, throttle: 0, speed: 12 }],
  };
  for (const [name, keys] of Object.entries(scenarios)) {
    const d = await renderEngine(3, keys);
    res.engine[name] = { above2k: +energyAbove(d).toFixed(4), rmsDb: +db(rms(d)).toFixed(1) };
  }
  for (const song of ['lake', 'moon', 'city', 'menu']) {
    const d = await renderMusic(song, 12);
    res.music[song] = { rmsDb: +db(rms(d.subarray(SR * 4))).toFixed(1) };
  }
  const musicDb = Math.min(...Object.values(res.music).map((m) => m.rmsDb));
  const meanMusicDb = Object.values(res.music).reduce((a, m) => a + m.rmsDb, 0) / 4;
  const engDb = Math.max(...Object.values(res.engine).map((e) => e.rmsDb)); // loudest engine case
  res.engineUnderQuietestMusicDb = +(musicDb - engDb).toFixed(1);
  res.engineUnderMeanMusicDb = +(meanMusicDb - engDb).toFixed(1);
  res.maxAbove2k = Math.max(...Object.values(res.engine).map((e) => e.above2k));
  // no buzz (< 2 % of energy above 2 kHz), ~18 dB under the music, idle nearly silent
  res.pass = res.maxAbove2k < 0.02 && res.engineUnderMeanMusicDb >= 17 && res.engine.idle_stopped.rmsDb < engDb - 20;
  return res;
}
