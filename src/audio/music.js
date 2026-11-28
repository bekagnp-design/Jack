// Original procedural driving loop: 132 bpm, A minor (Am F C G), four-on-the-floor drums,
// rolling octave bass, 16th arpeggio through a dotted-8th delay, a lead hook every other pass.
// Lookahead scheduler: call tick() every ~25-50 ms; it schedules notes ~0.2 s ahead.

import { gainNode, filterNode, oscNode, envelope, midiHz } from './synth.js';

const BPM = 132;
const STEP = 60 / BPM / 4; // 16th note
const LOOKAHEAD = 0.2;
// bars of the 8-bar loop: [bass root midi, chord tones]
const BARS = [
  [45, [57, 60, 64]], // Am
  [41, [57, 60, 65]], // F
  [48, [55, 60, 64]], // C
  [43, [55, 59, 62]], // G
  [45, [57, 60, 64]],
  [41, [57, 60, 65]],
  [48, [55, 60, 64]],
  [43, [55, 59, 62, 67]],
];
const BASS = [0, null, 12, 0, null, 0, 12, null, 0, null, 12, 0, null, 7, 12, null];
const ARP = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1, 2, 3];
// 2-bar hook (A natural minor), null = rest; repeated 4x over the 8 bars
const HOOK = [76, null, null, 74, null, null, 72, null, 76, null, 79, null, 76, null, 74, null,
  72, null, null, 69, null, null, 72, null, 74, null, null, 72, 71, null, null, null];

export function createMusic(ctx, out, noiseBuf) {
  const bus = gainNode(ctx, 0.9);
  bus.connect(out);
  // dotted-8th echo for the arp/lead
  const delay = ctx.createDelay(1);
  delay.delayTime.value = STEP * 3;
  const fb = gainNode(ctx, 0.32);
  const wet = gainNode(ctx, 0.35);
  const echoLp = filterNode(ctx, 'lowpass', 2500, 0.5);
  delay.connect(echoLp).connect(fb).connect(delay);
  echoLp.connect(wet).connect(bus);
  const arpLp = filterNode(ctx, 'lowpass', 1400, 4);
  arpLp.connect(bus);
  arpLp.connect(delay);

  let playing = false;
  let next = 0;
  let step = 0; // absolute 16th counter

  function hit(dest, { type = 'square', f0, f1 = f0, glideT = 0.05, dur, vol, attack = 0.003 }, t) {
    const o = oscNode(ctx, type, f0);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + glideT);
    const g = gainNode(ctx, 0);
    envelope(g.gain, t, vol, attack, dur);
    o.connect(g).connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  function nz(type, freq, dur, vol, t, Q = 0.8) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = filterNode(ctx, type, freq, Q);
    const g = gainNode(ctx, 0);
    envelope(g.gain, t, vol, 0.002, dur);
    s.connect(f).connect(g).connect(bus);
    s.start(t, (step % 16) * 0.09);
    s.stop(t + dur + 0.05);
  }

  function schedule(t, n) {
    const s = n % 16;
    const bar = Math.floor(n / 16) % 8;
    const pass = Math.floor(n / 128);
    const [root, chord] = BARS[bar];
    const fill = bar === 7 && s >= 12;
    // drums
    if (s % 4 === 0) hit(bus, { type: 'sine', f0: 150, f1: 42, glideT: 0.09, dur: 0.32, vol: 0.85 }, t);
    if (s === 4 || s === 12 || (fill && s > 12)) {
      nz('bandpass', 1900, fill ? 0.09 : 0.16, fill ? 0.3 : 0.42, t, 0.7);
      hit(bus, { type: 'triangle', f0: 200, f1: 150, dur: 0.1, vol: 0.18 }, t);
    }
    if (s % 4 === 2) nz('highpass', 7500, bar % 4 === 3 && s === 14 ? 0.22 : 0.05, 0.16, t);
    else if (s % 2 === 1) nz('highpass', 9000, 0.025, 0.06, t);
    // bass
    const b = BASS[s];
    if (b != null) {
      const f = midiHz(root + b);
      const lp = filterNode(ctx, 'lowpass', 300, 6);
      lp.frequency.setValueAtTime(1300, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + 0.12);
      lp.connect(bus);
      hit(lp, { type: 'sawtooth', f0: f, dur: 0.16, vol: 0.32 }, t);
      hit(bus, { type: 'sine', f0: f, dur: 0.16, vol: 0.18 }, t);
    }
    // arp (enters after the first 2 bars), filter opens over the loop
    if (n >= 32) {
      const i = ARP[s];
      const m = chord[i % chord.length] + 12 * Math.floor(i / chord.length) + 12;
      if (s === 0) arpLp.frequency.setTargetAtTime(900 + bar * 380, t, 0.3);
      hit(arpLp, { type: 'square', f0: midiHz(m), dur: 0.09, vol: 0.07 }, t);
    }
    // lead hook on odd passes
    if (pass % 2 === 1) {
      const h = HOOK[(bar % 2) * 16 + s];
      if (h != null) {
        hit(arpLp, { type: 'sawtooth', f0: midiHz(h), dur: 0.3, vol: 0.06, attack: 0.01 }, t);
        hit(arpLp, { type: 'square', f0: midiHz(h + 12) * 1.003, dur: 0.22, vol: 0.025 }, t);
      }
    }
  }

  return {
    get playing() {
      return playing;
    },
    start() {
      if (playing) return;
      playing = true;
      next = ctx.currentTime + 0.08;
      step = 0;
      bus.gain.cancelScheduledValues(ctx.currentTime);
      bus.gain.setTargetAtTime(0.9, ctx.currentTime, 0.05);
    },
    stop() {
      if (!playing) return;
      playing = false;
      bus.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
    },
    tick() {
      if (!playing) return;
      const now = ctx.currentTime;
      if (next < now - 0.5) next = now + 0.05; // resumed after a stall: don't burst
      while (next < now + LOOKAHEAD) {
        schedule(next, step);
        next += STEP;
        step++;
      }
    },
  };
}
