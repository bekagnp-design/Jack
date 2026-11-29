// One-shot synthesized sound effects. Every function takes (ctx, out, noiseBuf, opts) where
// out is a destination node (a per-shot panner or the sfx bus). opts.vol scales the level,
// opts.delay (s) starts it later. Cartoon style: boings, bonks, whooshes, tiny animal voices.

import { gainNode, filterNode, oscNode, envelope, midiHz } from './synth.js';

/**
 * Oscillator voice. curve: array of Hz spread over glideT (setValueCurveAtTime);
 * vib: vibrato depth in Hz at vibRate; am: amplitude wobble rate (amDepth 0..1);
 * lp / bp: route through a lowpass / bandpass (bp1 = bandpass sweep target).
 */
function tone(ctx, out, t, o) {
  const { type = 'sine', f0, f1 = f0, dur, vol, attack = 0.005, glideT = dur, curve, vib = 0, vibRate = 6, am = 0, amDepth = 0.6, lp = 0, bp = 0, bp1 = bp, bpQ = 2 } = o;
  const end = t + attack + dur + 0.08;
  const osc = oscNode(ctx, type, curve ? curve[0] : f0);
  if (curve) osc.frequency.setValueCurveAtTime(Float32Array.from(curve), t, glideT);
  else if (f1 !== f0) {
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + glideT);
  }
  if (vib) {
    const l = oscNode(ctx, 'sine', vibRate);
    const lg = gainNode(ctx, vib);
    l.connect(lg).connect(osc.frequency);
    l.start(t);
    l.stop(end);
  }
  const g = gainNode(ctx, 0);
  envelope(g.gain, t, vol, attack, dur);
  let dst = out;
  if (lp) {
    const f = filterNode(ctx, 'lowpass', lp, 0.7);
    f.connect(dst);
    dst = f;
  }
  if (bp) {
    const f = filterNode(ctx, 'bandpass', bp, bpQ);
    if (bp1 !== bp) {
      f.frequency.setValueAtTime(bp, t);
      f.frequency.exponentialRampToValueAtTime(bp1, t + dur);
    }
    f.connect(dst);
    dst = f;
  }
  if (am) {
    const a = gainNode(ctx, 1 - amDepth / 2);
    const l = oscNode(ctx, 'sine', am);
    const lg = gainNode(ctx, amDepth / 2);
    l.connect(lg).connect(a.gain);
    l.start(t);
    l.stop(end);
    a.connect(dst);
    dst = a;
  }
  osc.connect(g).connect(dst);
  osc.start(t);
  osc.stop(end);
}

function noise(ctx, out, buf, t, { type = 'bandpass', f0, f1 = f0, Q = 1, dur, vol, attack = 0.005 }) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  const f = filterNode(ctx, type, f0, Q);
  if (f1 !== f0) {
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
  }
  const g = gainNode(ctx, 0);
  envelope(g.gain, t, vol, attack, dur);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random() * 1.5);
  s.stop(t + attack + dur + 0.08);
}

function notes(ctx, out, t, seq, { type = 'square', step = 0.09, len = 0.14, vol = 0.12, lp = 3500 } = {}) {
  const f = filterNode(ctx, 'lowpass', lp, 0.7);
  f.connect(out);
  seq.forEach((m, i) => {
    if (m == null) return;
    const ms = Array.isArray(m) ? m : [m];
    for (const n of ms) tone(ctx, f, t + i * step, { type, f0: midiHz(n), dur: len, vol: vol / ms.length });
    tone(ctx, f, t + i * step, { type: 'triangle', f0: midiHz(ms[0] - 12), dur: len, vol: vol * 0.6 });
  });
}

// cartoon building blocks
function boing(ctx, out, t, f, dur, vol) {
  tone(ctx, out, t, { type: 'triangle', curve: [f * 0.7, f * 2, f * 1.3, f * 1.6, f * 1.4, f * 1.5], glideT: dur * 0.8, dur, vol, vib: f * 0.08, vibRate: 11, lp: 2200 });
}
function bonk(ctx, out, buf, t, vol, f = 620) {
  tone(ctx, out, t, { type: 'triangle', f0: f, f1: f * 0.55, glideT: 0.08, dur: 0.12, vol: 0.45 * vol, bp: f * 1.4, bpQ: 2.5 });
  tone(ctx, out, t, { type: 'sine', f0: 140, f1: 55, glideT: 0.1, dur: 0.18, vol: 0.45 * vol });
  noise(ctx, out, buf, t, { type: 'bandpass', f0: 1800, Q: 1.5, dur: 0.03, vol: 0.25 * vol });
}
function whoosh(ctx, out, buf, t, f0, f1, dur, vol) {
  noise(ctx, out, buf, t, { type: 'bandpass', f0, f1, Q: 1.6, dur, vol, attack: dur * 0.35 });
}
function sparkle(ctx, out, t, vol, base = 84) {
  [0, 4, 7, 12].forEach((m, i) => tone(ctx, out, t + i * 0.045, { type: 'sine', f0: midiHz(base + m), dur: 0.18, vol: 0.06 * vol }));
}

// ---------------------------------------------------------------- hero voices
// [kind, pitch]. Original tiny synthesized animal/character blips.
export const HERO_VOICE = {
  doge: ['bark', 1], shib: ['bark', 0.88], bonk: ['bark', 1.1], floki: ['bark', 0.75],
  wif: ['yip', 1], neiro: ['yip', 1.15], dogs: ['yip', 0.9],
  pepe: ['ribbit', 1], fwog: ['ribbit', 1.3], turbo: ['ribbit', 0.75], brett: ['ribbit', 1.12],
  popcat: ['meow', 1.1], mog: ['meow', 0.8], mew: ['meow', 1.3],
  pnut: ['squeak', 1], moodeng: ['grunt', 1], pengu: ['honk', 1], goat: ['bleat', 1],
  not: ['chirp', 1], fart: ['brap', 1],
};

const VOICES = {
  bark(ctx, out, buf, t, p, v) {
    for (const d of [0, 0.15]) {
      tone(ctx, out, t + d, { type: 'triangle', f0: 560 * p, f1: 300 * p, glideT: 0.07, dur: 0.09, vol: 0.4 * v, bp: 950 * p, bpQ: 1.4 });
      noise(ctx, out, buf, t + d, { type: 'bandpass', f0: 1400 * p, Q: 1.2, dur: 0.05, vol: 0.14 * v });
    }
  },
  yip(ctx, out, buf, t, p, v) {
    tone(ctx, out, t, { type: 'triangle', f0: 950 * p, f1: 620 * p, glideT: 0.06, dur: 0.08, vol: 0.32 * v, bp: 1500 * p, bpQ: 1.5 });
    tone(ctx, out, t + 0.11, { type: 'triangle', f0: 1050 * p, f1: 700 * p, glideT: 0.05, dur: 0.07, vol: 0.28 * v, bp: 1600 * p, bpQ: 1.5 });
  },
  ribbit(ctx, out, buf, t, p, v) {
    tone(ctx, out, t, { type: 'triangle', f0: 250 * p, f1: 200 * p, dur: 0.09, vol: 0.75 * v, am: 48 * p, amDepth: 0.9, bp: 700 * p, bpQ: 2 });
    tone(ctx, out, t + 0.12, { type: 'triangle', f0: 330 * p, f1: 260 * p, dur: 0.08, vol: 0.7 * v, am: 52 * p, amDepth: 0.9, bp: 800 * p, bpQ: 2 });
  },
  meow(ctx, out, buf, t, p, v) {
    tone(ctx, out, t, { type: 'triangle', curve: [520 * p, 820 * p, 900 * p, 720 * p, 480 * p], glideT: 0.34, dur: 0.34, vol: 0.32 * v, attack: 0.02, vib: 10, vibRate: 7, bp: 900 * p, bp1: 650 * p, bpQ: 2.5 });
    tone(ctx, out, t, { type: 'sine', curve: [1040 * p, 1640 * p, 1800 * p, 1440 * p, 960 * p], glideT: 0.34, dur: 0.3, vol: 0.06 * v, attack: 0.02 });
  },
  grunt(ctx, out, buf, t, p, v) {
    tone(ctx, out, t, { type: 'triangle', f0: 135 * p, f1: 95 * p, dur: 0.2, vol: 0.55 * v, am: 28, amDepth: 0.8, lp: 650 });
    tone(ctx, out, t + 0.24, { type: 'triangle', f0: 160 * p, f1: 110 * p, dur: 0.16, vol: 0.5 * v, am: 30, amDepth: 0.8, lp: 700 });
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 450, dur: 0.16, vol: 0.1 * v });
  },
  bleat(ctx, out, buf, t, p, v) {
    tone(ctx, out, t, { type: 'triangle', f0: 400 * p, f1: 360 * p, dur: 0.42, vol: 0.45 * v, attack: 0.02, vib: 38 * p, vibRate: 11, bp: 1100 * p, bpQ: 1.8 });
    tone(ctx, out, t, { type: 'sine', f0: 800 * p, f1: 720 * p, dur: 0.36, vol: 0.06 * v, vib: 70, vibRate: 11 });
  },
  squeak(ctx, out, buf, t, p, v) {
    for (const d of [0, 0.1]) tone(ctx, out, t + d, { type: 'sine', curve: [1500 * p, 2300 * p, 1700 * p], glideT: 0.08, dur: 0.08, vol: 0.18 * v });
  },
  honk(ctx, out, buf, t, p, v) {
    for (const d of [0, 0.17])
      tone(ctx, out, t + d, { type: 'triangle', f0: 310 * p, f1: 285 * p, dur: 0.13, vol: 1.1 * v, bp: 760 * p, bpQ: 3 });
  },
  brap(ctx, out, buf, t, p, v) {
    tone(ctx, out, t, { type: 'triangle', f0: 95 * p, f1: 70 * p, dur: 0.36, vol: 0.5 * v, am: 31, amDepth: 0.95, lp: 480 });
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 350, dur: 0.3, vol: 0.12 * v });
  },
  chirp(ctx, out, buf, t, p, v) {
    tone(ctx, out, t, { type: 'sine', f0: 1320 * p, dur: 0.06, vol: 0.14 * v });
    tone(ctx, out, t + 0.07, { type: 'sine', f0: 1980 * p, dur: 0.16, vol: 0.12 * v });
    tone(ctx, out, t + 0.07, { type: 'triangle', f0: 990 * p, dur: 0.14, vol: 0.06 * v });
  },
};
export const VOICE_KINDS = Object.keys(VOICES);

// ---------------------------------------------------------------- skill stingers (8 behaviours)
const STINGERS = {
  burst(ctx, out, buf, t, v) {
    whoosh(ctx, out, buf, t, 300, 3000, 0.6, 0.4 * v);
    tone(ctx, out, t, { type: 'triangle', f0: 220, f1: 880, glideT: 0.4, dur: 0.5, vol: 0.16 * v, lp: 2400 });
    sparkle(ctx, out, t + 0.12, v, 84);
  },
  smash(ctx, out, buf, t, v) {
    whoosh(ctx, out, buf, t, 500, 2200, 0.14, 0.3 * v); // wind-up swing (8 ticks)
    bonk(ctx, out, buf, t + 0.14, 1.1 * v, 700);
    noise(ctx, out, buf, t + 0.14, { type: 'lowpass', f0: 1800, f1: 200, dur: 0.3, vol: 0.25 * v });
  },
  pop(ctx, out, buf, t, v) {
    tone(ctx, out, t + 0.13, { type: 'sine', f0: 380, f1: 1500, glideT: 0.035, dur: 0.06, vol: 0.4 * v });
    tone(ctx, out, t + 0.14, { type: 'sine', f0: 190, f1: 55, glideT: 0.4, dur: 0.5, vol: 0.4 * v });
    noise(ctx, out, buf, t + 0.14, { type: 'lowpass', f0: 1600, f1: 180, dur: 0.45, vol: 0.3 * v });
  },
  grapple(ctx, out, buf, t, v) {
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 2000, f1: 700, Q: 2, dur: 0.1, vol: 0.25 * v });
    tone(ctx, out, t, { type: 'sine', f0: 1200, f1: 300, glideT: 0.14, dur: 0.15, vol: 0.18 * v });
    tone(ctx, out, t + 0.15, { type: 'triangle', f0: 200, f1: 420, glideT: 0.35, dur: 0.4, vol: 0.2 * v, vib: 50, vibRate: 13, lp: 1600 });
  },
  trap(ctx, out, buf, t, v, variant) {
    if (variant === 'ice') {
      [2637, 3136, 3520, 2794].forEach((f, i) => tone(ctx, out, t + i * 0.05, { type: 'sine', f0: f, dur: 0.25, vol: 0.07 * v }));
      noise(ctx, out, buf, t, { type: 'highpass', f0: 5000, dur: 0.15, vol: 0.1 * v });
      tone(ctx, out, t, { type: 'sine', f0: 600, f1: 300, dur: 0.2, vol: 0.12 * v });
    } else if (variant === 'hat') {
      whoosh(ctx, out, buf, t, 1500, 500, 0.25, 0.25 * v);
      tone(ctx, out, t + 0.22, { type: 'sine', f0: 160, f1: 70, dur: 0.15, vol: 0.35 * v }); // soft flop
      tone(ctx, out, t + 0.22, { type: 'triangle', f0: 880, f1: 1320, dur: 0.1, vol: 0.08 * v });
    } else {
      tone(ctx, out, t, { type: 'sine', curve: [200, 620, 150], glideT: 0.22, dur: 0.25, vol: 0.8 * v, bp: 500, bpQ: 1 });
      [0.18, 0.27, 0.33].forEach((d, i) => tone(ctx, out, t + d, { type: 'sine', f0: 500 + i * 200, f1: 1200 + i * 300, glideT: 0.03, dur: 0.04, vol: 0.1 * v }));
    }
  },
  ram(ctx, out, buf, t, v) {
    // two-note charge horn "ba-DAAH" (filtered, not raw)
    for (const [d, ms, len] of [[0, [55, 62], 0.12], [0.14, [60, 67], 0.45]])
      for (const m of ms) tone(ctx, out, t + d, { type: 'sawtooth', f0: midiHz(m), dur: len, vol: 0.09 * v, attack: 0.02, vib: 3, vibRate: 6, lp: 1400 });
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 300, dur: 0.8, vol: 0.3 * v, attack: 0.1 });
  },
  bounce(ctx, out, buf, t, v) {
    tone(ctx, out, t, { type: 'sine', f0: 120, f1: 50, dur: 0.15, vol: 0.4 * v });
    boing(ctx, out, t + 0.02, 210, 0.55, 0.35 * v);
  },
  magnet(ctx, out, buf, t, v) {
    tone(ctx, out, t, { type: 'sine', f0: 300, f1: 900, glideT: 0.45, dur: 0.5, vol: 0.16 * v, vib: 80, vibRate: 14 });
    tone(ctx, out, t + 0.3, { type: 'sine', f0: 600, f1: 2000, glideT: 0.12, dur: 0.15, vol: 0.12 * v }); // "yoink"
  },
};
export const STINGER_KINDS = Object.keys(STINGERS);

const T = (ctx, o) => ctx.currentTime + (o.delay || 0);

export const SFX = {
  // ---- race flow
  beep(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    if ((o.n ?? 3) > 0) tone(ctx, out, t, { type: 'triangle', f0: 660, dur: 0.22, vol: 0.25 * vol });
    else {
      tone(ctx, out, t, { type: 'triangle', f0: 1320, dur: 0.6, vol: 0.22 * vol });
      tone(ctx, out, t, { type: 'sine', f0: 660, dur: 0.6, vol: 0.18 * vol });
    }
  },
  lap(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    if (o.final) notes(ctx, out, t, [79, 79, 79, [84, 88]], { type: 'triangle', step: 0.11, len: 0.2, vol: 0.2 * vol });
    else notes(ctx, out, t, [72, 76, 79, 84], { type: 'triangle', step: 0.08, len: 0.16, vol: 0.18 * vol });
  },
  finish(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    if ((o.rank ?? 1) <= 3) notes(ctx, out, t, [72, 76, 79, 84, null, 79, [84, 88, 91]], { type: 'triangle', step: 0.12, len: 0.5, vol: 0.2 * vol });
    else notes(ctx, out, t, [69, 72, 76, null, [74, 77, 81]], { type: 'triangle', step: 0.14, len: 0.5, vol: 0.18 * vol });
  },
  cheer(ctx, out, buf, o = {}) {
    // crowd: swelling vocal-band noise + whistles + scattered claps
    const t = T(ctx, o);
    const v = o.vol ?? 1;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 900, f1: 1300, Q: 0.8, dur: 2.4, vol: 0.22 * v, attack: 0.35 });
    noise(ctx, out, buf, t + 0.1, { type: 'bandpass', f0: 2200, f1: 1800, Q: 1.2, dur: 2.0, vol: 0.1 * v, attack: 0.3 });
    tone(ctx, out, t + 0.3, { type: 'sine', f0: 1500, f1: 2600, glideT: 0.25, dur: 0.35, vol: 0.06 * v, vib: 30, vibRate: 9 });
    tone(ctx, out, t + 0.9, { type: 'sine', curve: [1800, 2600, 1900], glideT: 0.4, dur: 0.45, vol: 0.05 * v });
    for (let i = 0; i < 14; i++) noise(ctx, out, buf, t + 0.15 + Math.random() * 1.6, { type: 'bandpass', f0: 1200 + Math.random() * 900, Q: 1.5, dur: 0.03, vol: 0.12 * v });
  },

  // ---- items
  pickup(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    [84, 88, 91, 96].forEach((m, i) => tone(ctx, out, t + i * 0.045, { type: 'triangle', f0: midiHz(m), dur: 0.2, vol: 0.13 * vol }));
    tone(ctx, out, t, { type: 'sine', f0: 1600, f1: 3200, dur: 0.15, vol: 0.035 * vol });
  },
  rocket(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 400, f1: 2800, Q: 1.4, dur: 0.7, vol: 0.38 * vol, attack: 0.03 });
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 300, f1: 120, Q: 0.7, dur: 0.4, vol: 0.3 * vol });
    tone(ctx, out, t, { type: 'triangle', f0: 180, f1: 900, dur: 0.5, vol: 0.08 * vol, attack: 0.02 });
  },
  explosion(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'sine', f0: 140, f1: 32, dur: 0.6, vol: 0.6 * vol, glideT: 0.35 });
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 2600, f1: 90, Q: 0.8, dur: 1.1, vol: 0.55 * vol });
    noise(ctx, out, buf, t + 0.02, { type: 'bandpass', f0: 900, f1: 200, Q: 0.6, dur: 0.5, vol: 0.35 * vol });
  },
  thump(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'sine', f0: 110, f1: 45, dur: 0.18, vol: 0.7 * vol, glideT: 0.1 });
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 700, f1: 250, Q: 1.2, dur: 0.12, vol: 0.4 * vol });
    tone(ctx, out, t, { type: 'triangle', f0: 300, f1: 200, dur: 0.06, vol: 0.08 * vol }); // bodywork clack
  },
  splat(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 900, f1: 300, Q: 2, dur: 0.22, vol: 0.45 * vol });
    tone(ctx, out, t, { type: 'sine', f0: 320, f1: 70, dur: 0.25, vol: 0.4 * vol, glideT: 0.15 });
    tone(ctx, out, t + 0.07, { type: 'sine', f0: 180, f1: 60, dur: 0.18, vol: 0.25 * vol });
  },
  spin(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    // cartoon "wheee" spin: wobbling falling whistle + soft tyre scrub
    tone(ctx, out, t, { type: 'sine', f0: 900, f1: 300, dur: 0.8, vol: 0.12 * vol, vib: 60, vibRate: 9 });
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 1800, f1: 1100, Q: 5, dur: 0.8, vol: 0.25 * vol, attack: 0.03 });
  },
  drop(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'triangle', f0: 200, f1: 90, dur: 0.12, vol: 0.3 * vol });
    tone(ctx, out, t + 0.12, { type: 'sine', f0: 1600, dur: 0.05, vol: 0.08 * vol }); // arming ticks
    tone(ctx, out, t + 0.27, { type: 'sine', f0: 1600, dur: 0.05, vol: 0.08 * vol });
  },
  shield(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'sine', f0: 220, f1: 660, dur: 0.5, vol: 0.2 * vol, attack: 0.04, glideT: 0.3 });
    tone(ctx, out, t, { type: 'triangle', f0: 330, f1: 990, dur: 0.5, vol: 0.1 * vol, attack: 0.04, glideT: 0.3 });
  },
  block(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    for (const [f, v] of [[1480, 0.18], [2220, 0.1], [3700, 0.04]]) tone(ctx, out, t, { type: 'sine', f0: f, f1: f * 0.97, dur: 0.6, vol: v * vol });
    noise(ctx, out, buf, t, { type: 'highpass', f0: 4000, dur: 0.06, vol: 0.15 * vol });
  },
  turbo(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    whoosh(ctx, out, buf, t, 250, 2400, 1.3, 0.5 * vol);
    tone(ctx, out, t, { type: 'triangle', f0: 80, f1: 420, dur: 1.2, vol: 0.16 * vol, attack: 0.05, lp: 1500 });
    tone(ctx, out, t + 0.05, { type: 'sine', f0: midiHz(72), f1: midiHz(96), dur: 0.9, vol: 0.05 * vol }); // "to the moon"
  },
  mini_turbo(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    whoosh(ctx, out, buf, t, 600, 2500, 0.45, 0.32 * vol);
    sparkle(ctx, out, t + 0.05, vol * 0.8, 88);
  },
  start_boost(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    SFX.turbo(ctx, out, buf, o);
    notes(ctx, out, t, [79, 84, 88], { type: 'triangle', step: 0.06, len: 0.14, vol: 0.12 * vol });
  },
  item_pop(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'sine', f0: 500, f1: 1600, glideT: 0.03, dur: 0.05, vol: 0.3 * vol });
    noise(ctx, out, buf, t, { type: 'highpass', f0: 2500, dur: 0.04, vol: 0.12 * vol });
  },
  kaching(ctx, out, buf, o = {}) {
    // stolen item: cash-register blip
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 3000, Q: 2, dur: 0.05, vol: 0.18 * vol });
    tone(ctx, out, t + 0.06, { type: 'sine', f0: 1760, dur: 0.5, vol: 0.12 * vol });
    tone(ctx, out, t + 0.06, { type: 'sine', f0: 2637, dur: 0.4, vol: 0.07 * vol });
    tone(ctx, out, t + 0.14, { type: 'sine', f0: 2093, dur: 0.5, vol: 0.1 * vol });
  },
  trap_drop(ctx, out, buf, o = {}) {
    STINGERS.trap(ctx, out, buf, T(ctx, o), (o.vol ?? 1) * 0.7, o.skin || o.variant);
  },

  // ---- ball
  ball_throw(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    whoosh(ctx, out, buf, t, 400, 1800, 0.25, 0.3 * vol);
    tone(ctx, out, t + 0.02, { type: 'triangle', f0: 300, f1: 520, glideT: 0.06, dur: 0.1, vol: 0.14 * vol });
  },
  ball_bounce(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    const r = 0.85 + Math.random() * 0.3;
    tone(ctx, out, t, { type: 'sine', curve: [220 * r, 500 * r, 360 * r], glideT: 0.12, dur: 0.16, vol: 0.28 * vol });
    tone(ctx, out, t, { type: 'sine', f0: 100, f1: 50, dur: 0.07, vol: 0.3 * vol });
  },
  ball_hit(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    bonk(ctx, out, buf, t, vol, 560);
    boing(ctx, out, t + 0.05, 180, 0.5, 0.25 * vol);
  },
  bonk(ctx, out, buf, o = {}) {
    bonk(ctx, out, buf, T(ctx, o), (o.vol ?? 1) * 0.8, 650);
  },

  // ---- pedals / tyres
  skid(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 1100, f1: 700, Q: 3, dur: 0.35, vol: 0.55 * vol, attack: 0.01 });
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 2000, f1: 1700, Q: 7, dur: 0.3, vol: 0.2 * vol, attack: 0.01 });
  },
  hop(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    tone(ctx, out, t, { type: 'triangle', f0: 300, f1: 640, glideT: 0.06, dur: 0.08, vol: 0.14 * (o.vol ?? 1) });
  },
  reverse_on(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    tone(ctx, out, t, { type: 'triangle', f0: 260, f1: 180, glideT: 0.15, dur: 0.18, vol: 0.12 * (o.vol ?? 1), lp: 900 }); // gear whirr
  },

  // ---- reset (lift / parachute / landing)
  reset_lift(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'sine', f0: 900, f1: 260, glideT: 0.04, dur: 0.05, vol: 0.2 * vol }); // balloon pop / hook
    tone(ctx, out, t + 0.03, { type: 'sine', f0: 350, f1: 1500, glideT: 0.45, dur: 0.5, vol: 0.18 * vol, vib: 18, vibRate: 7 }); // slide whistle up
    whoosh(ctx, out, buf, t, 500, 2000, 0.4, 0.22 * vol);
  },
  reset_drop(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 1400, f1: 300, Q: 0.7, dur: 0.25, vol: 0.35 * vol }); // chute "fwump"
    for (const d of [0.09, 0.15]) noise(ctx, out, buf, t + d, { type: 'bandpass', f0: 500, Q: 1, dur: 0.04, vol: 0.12 * vol });
  },
  reset_land(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'sine', f0: 110, f1: 40, glideT: 0.12, dur: 0.25, vol: 0.7 * vol });
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 700, dur: 0.15, vol: 0.3 * vol });
    boing(ctx, out, t + 0.04, 170, 0.45, 0.25 * vol);
  },

  // ---- skills
  skill_ready(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    [1047, 1319, 1568, 2093].forEach((f, i) => tone(ctx, out, t + i * 0.06, { type: 'sine', f0: f, dur: 0.4, vol: 0.08 * vol }));
    tone(ctx, out, t, { type: 'triangle', f0: 523, dur: 0.5, vol: 0.06 * vol });
  },
  skill(ctx, out, buf, o = {}) {
    const fn = STINGERS[o.kind] || STINGERS.burst;
    fn(ctx, out, buf, T(ctx, o), o.vol ?? 1, o.variant);
  },
  skill_land(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'sine', f0: 100, f1: 38, glideT: 0.15, dur: 0.3, vol: 0.7 * vol });
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 1500, f1: 250, dur: 0.4, vol: 0.3 * vol }); // splash ring
    boing(ctx, out, t + 0.03, 140, 0.4, 0.2 * vol);
  },
  skill_end(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    tone(ctx, out, t, { type: 'sine', f0: 700, f1: 350, dur: 0.15, vol: 0.06 * (o.vol ?? 1) });
  },
  voice(ctx, out, buf, o = {}) {
    const [kind, pitch] = HERO_VOICE[o.hero] || [o.kind || 'bark', 1];
    const fn = VOICES[o.kind || kind] || VOICES.bark;
    fn(ctx, out, buf, T(ctx, o), (o.pitch ?? 1) * pitch, o.vol ?? 1);
  },

  // ---- UI
  click(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'sine', f0: 1250, f1: 900, glideT: 0.03, dur: 0.035, vol: 0.14 * vol });
    noise(ctx, out, buf, t, { type: 'highpass', f0: 3000, dur: 0.012, vol: 0.06 * vol });
  },
  select(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'triangle', f0: 660, dur: 0.07, vol: 0.14 * vol });
    tone(ctx, out, t + 0.06, { type: 'triangle', f0: 990, dur: 0.12, vol: 0.14 * vol });
  },
  back(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'triangle', f0: 880, dur: 0.07, vol: 0.12 * vol });
    tone(ctx, out, t + 0.06, { type: 'triangle', f0: 587, dur: 0.12, vol: 0.12 * vol });
  },
  toggle(ctx, out, buf, o = {}) {
    tone(ctx, out, T(ctx, o), { type: 'sine', f0: o.on === false ? 600 : 900, dur: 0.05, vol: 0.12 * (o.vol ?? 1) });
  },
  error(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    for (const d of [0, 0.11]) tone(ctx, out, t + d, { type: 'triangle', f0: 220, dur: 0.08, vol: 0.16 * (o.vol ?? 1) });
  },
  // ---- REALISTIC mode hits (REALISM.md 6.5): duller, shorter, plastic
  thump_real(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    tone(ctx, out, t, { type: 'sine', f0: 120, f1: 55, glideT: 0.08, dur: 0.12, vol: 0.55 * vol });
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 180, Q: 1.2, dur: 0.09, vol: 0.5 * vol });
  },
  stone(ctx, out, buf, o = {}) {
    noise(ctx, out, buf, T(ctx, o), { type: 'bandpass', f0: 2400 + (o.pitch ?? 0) * 800, Q: 2, dur: 0.025, vol: 0.12 * (o.vol ?? 1) });
  },
  crack(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    const vol = o.vol ?? 1;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 2600, f1: 1400, Q: 1.2, dur: 0.05, vol: 0.32 * vol }); // plastic crack
    noise(ctx, out, buf, t + 0.01, { type: 'bandpass', f0: 180, Q: 1, dur: 0.16, vol: 0.5 * vol }); // thud
    tone(ctx, out, t, { type: 'sine', f0: 95, f1: 45, glideT: 0.14, dur: 0.2, vol: 0.55 * vol });
  },
  coin(ctx, out, buf, o = {}) {
    const t = T(ctx, o);
    tone(ctx, out, t, { type: 'triangle', f0: midiHz(83), dur: 0.06, vol: 0.12 * (o.vol ?? 1) });
    tone(ctx, out, t + 0.06, { type: 'triangle', f0: midiHz(88), dur: 0.3, vol: 0.12 * (o.vol ?? 1) });
  },
};

/** approximate lengths (s) for the voice limiter */
export const SFX_DUR = {
  cheer: 2.6, turbo: 1.4, start_boost: 1.4, explosion: 1.2, finish: 1.4, spin: 0.9, rocket: 0.8, skill: 0.7,
  thump_real: 0.2, stone: 0.05, crack: 0.3, reset_lift: 0.6, reset_land: 0.6, ball_hit: 0.6, block: 0.7, kaching: 0.7, lap: 0.6, voice: 0.45,
};
