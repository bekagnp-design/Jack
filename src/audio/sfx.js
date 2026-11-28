// One-shot synthesized sound effects. Every function takes (ctx, out, noiseBuf, opts) where
// out is a destination node (usually a per-shot panner -> sfx bus). opts.vol scales level.

import { gainNode, filterNode, oscNode, envelope, midiHz } from './synth.js';

function tone(ctx, out, t, { type = 'sine', f0, f1 = f0, dur, vol, attack = 0.005, glideT = dur }) {
  const o = oscNode(ctx, type, f0);
  const g = gainNode(ctx, 0);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + glideT);
  envelope(g.gain, t, vol, attack, dur);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + attack + dur + 0.05);
}

function noise(ctx, out, buf, t, { type = 'bandpass', f0, f1 = f0, Q = 1, dur, vol, attack = 0.005 }) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  const f = filterNode(ctx, type, f0, Q);
  if (f1 !== f0) f.frequency.exponentialRampToValueAtTime(Math.max(10, f1), t + dur);
  const g = gainNode(ctx, 0);
  envelope(g.gain, t, vol, attack, dur);
  s.connect(f).connect(g).connect(out);
  s.start(t, Math.random() * 1.5);
  s.stop(t + attack + dur + 0.05);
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

export const SFX = {
  beep(ctx, out, buf, { n = 3, vol = 1 } = {}) {
    const t = ctx.currentTime;
    if (n > 0) tone(ctx, out, t, { type: 'square', f0: 440, dur: 0.22, vol: 0.16 * vol });
    else {
      tone(ctx, out, t, { type: 'square', f0: 880, dur: 0.7, vol: 0.14 * vol });
      tone(ctx, out, t, { type: 'sawtooth', f0: 1320, dur: 0.6, vol: 0.06 * vol });
    }
  },
  pickup(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    [84, 88, 91, 96].forEach((m, i) =>
      tone(ctx, out, t + i * 0.045, { type: 'triangle', f0: midiHz(m), dur: 0.22, vol: 0.13 * vol }),
    );
    tone(ctx, out, t, { type: 'sine', f0: 2400, f1: 4200, dur: 0.18, vol: 0.04 * vol });
  },
  rocket(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 500, f1: 3500, Q: 1.5, dur: 0.75, vol: 0.4 * vol, attack: 0.03 });
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 300, f1: 120, Q: 0.7, dur: 0.4, vol: 0.35 * vol });
    tone(ctx, out, t, { type: 'sawtooth', f0: 180, f1: 900, dur: 0.5, vol: 0.05 * vol, attack: 0.02 });
  },
  explosion(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    tone(ctx, out, t, { type: 'sine', f0: 140, f1: 32, dur: 0.6, vol: 0.9 * vol, glideT: 0.35 });
    noise(ctx, out, buf, t, { type: 'lowpass', f0: 3200, f1: 90, Q: 0.8, dur: 1.2, vol: 0.85 * vol });
    noise(ctx, out, buf, t + 0.02, { type: 'bandpass', f0: 900, f1: 200, Q: 0.6, dur: 0.5, vol: 0.4 * vol });
  },
  thump(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    tone(ctx, out, t, { type: 'sine', f0: 110, f1: 45, dur: 0.18, vol: 0.7 * vol, glideT: 0.1 });
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 700, f1: 250, Q: 1.2, dur: 0.12, vol: 0.45 * vol });
    tone(ctx, out, t, { type: 'square', f0: 260, f1: 180, dur: 0.06, vol: 0.06 * vol }); // plastic bodywork clack
  },
  splat(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 900, f1: 300, Q: 2, dur: 0.22, vol: 0.5 * vol });
    tone(ctx, out, t, { type: 'sine', f0: 320, f1: 70, dur: 0.25, vol: 0.4 * vol, glideT: 0.15 });
    tone(ctx, out, t + 0.07, { type: 'sine', f0: 180, f1: 60, dur: 0.18, vol: 0.25 * vol });
  },
  spin(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 2600, f1: 1500, Q: 9, dur: 1.0, vol: 0.5 * vol, attack: 0.03 });
    tone(ctx, out, t, { type: 'sine', f0: 700, f1: 260, dur: 0.9, vol: 0.08 * vol }); // "whoa" wobble
  },
  drop(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    tone(ctx, out, t, { type: 'square', f0: 160, f1: 90, dur: 0.12, vol: 0.18 * vol });
    tone(ctx, out, t + 0.1, { type: 'sine', f0: 1800, dur: 0.05, vol: 0.08 * vol }); // arming tick
    tone(ctx, out, t + 0.25, { type: 'sine', f0: 1800, dur: 0.05, vol: 0.08 * vol });
  },
  shield(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    tone(ctx, out, t, { type: 'sine', f0: 220, f1: 660, dur: 0.5, vol: 0.2 * vol, attack: 0.04, glideT: 0.3 });
    tone(ctx, out, t, { type: 'triangle', f0: 330, f1: 990, dur: 0.5, vol: 0.1 * vol, attack: 0.04, glideT: 0.3 });
  },
  block(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    for (const [f, v] of [[1480, 0.2], [2220, 0.12], [3700, 0.06]])
      tone(ctx, out, t, { type: 'sine', f0: f, f1: f * 0.97, dur: 0.6, vol: v * vol });
    noise(ctx, out, buf, t, { type: 'highpass', f0: 4000, dur: 0.08, vol: 0.2 * vol });
  },
  turbo(ctx, out, buf, { vol = 1 } = {}) {
    const t = ctx.currentTime;
    noise(ctx, out, buf, t, { type: 'bandpass', f0: 250, f1: 2400, Q: 0.9, dur: 1.4, vol: 0.55 * vol, attack: 0.05 });
    tone(ctx, out, t, { type: 'sawtooth', f0: 70, f1: 420, dur: 1.3, vol: 0.12 * vol, attack: 0.05 });
    tone(ctx, out, t + 0.05, { type: 'square', f0: midiHz(72), f1: midiHz(96), dur: 0.9, vol: 0.04 * vol }); // "to the moon"
  },
  lap(ctx, out, buf, { vol = 1, final = false } = {}) {
    const t = ctx.currentTime;
    if (final) notes(ctx, out, t, [79, 79, 79, [84, 88]], { step: 0.11, len: 0.2, vol: 0.14 * vol });
    else notes(ctx, out, t, [72, 76, 79, 84], { step: 0.08, len: 0.16, vol: 0.12 * vol });
  },
  finish(ctx, out, buf, { vol = 1, rank = 1 } = {}) {
    const t = ctx.currentTime;
    if (rank <= 3)
      notes(ctx, out, t, [72, 76, 79, 84, null, 79, [84, 88, 91], null, null, null], { step: 0.12, len: 0.5, vol: 0.15 * vol });
    else notes(ctx, out, t, [69, 72, 76, null, [74, 77, 81]], { type: 'triangle', step: 0.14, len: 0.5, vol: 0.15 * vol });
  },
};
