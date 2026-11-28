// 2-stroke kart engine voices (100-125 cc single cylinder, fires once per revolution).
//
// Player voice: detuned sawtooth pair + narrow pulse (exhaust rasp) + half-order sub
// (off-throttle "4-stroking" burble) -> drive into a soft clipper (throttle growl) ->
// rpm/throttle-tracked lowpass -> body resonance. Plus band-passed noise amplitude-modulated
// at the firing frequency (intake/exhaust hiss) and a slow pitch wobble.
// Bot voice: saw + pulse -> lowpass -> panner, distance-attenuated, Doppler-shifted.

import { gainNode, filterNode, oscNode, pannerNode, makeDriveCurve, glide } from './synth.js';

export const IDLE_RPM = 2200;
export const MAX_RPM = 14200;
const CLUTCH_RPM = 5200;
const RPM_PER_MS = 430;

/**
 * CVT-like fallback when a snapshot carries no rpm: centrifugal clutch slips at ~clutch rpm
 * until the wheels catch up, then rpm is locked to speed (no gearbox).
 */
export function rpmFromSpeed(speed, throttle = 1) {
  const wheel = Math.abs(speed) * RPM_PER_MS;
  const slipping = IDLE_RPM + (CLUTCH_RPM + 800 - IDLE_RPM) * throttle;
  return Math.min(MAX_RPM, Math.max(wheel, slipping));
}

export function createPlayerEngine(ctx, dest, noiseSrc, pulseWave) {
  const out = gainNode(ctx, 0);
  const body = filterNode(ctx, 'peaking', 160, 1.2, 5);
  const lp = filterNode(ctx, 'lowpass', 900, 2.2);
  const shaper = ctx.createWaveShaper();
  shaper.curve = makeDriveCurve(4);
  shaper.oversample = '2x';
  const pre = gainNode(ctx, 1);
  pre.connect(shaper).connect(lp).connect(body).connect(out).connect(dest);

  const sawA = oscNode(ctx, 'sawtooth', 40);
  const sawB = oscNode(ctx, 'sawtooth', 40);
  sawB.detune.value = 11;
  const pulse = oscNode(ctx, null, 40, pulseWave);
  const sub = oscNode(ctx, 'square', 20);
  const gA = gainNode(ctx, 0.32);
  const gB = gainNode(ctx, 0.24);
  const gP = gainNode(ctx, 0.36);
  const gS = gainNode(ctx, 0);
  sawA.connect(gA).connect(pre);
  sawB.connect(gB).connect(pre);
  pulse.connect(gP).connect(pre);
  sub.connect(gS).connect(pre);

  // combustion jitter: a slow wobble in cents on every oscillator
  const lfo = oscNode(ctx, 'triangle', 5.3);
  const lfoAmt = gainNode(ctx, 7);
  lfo.connect(lfoAmt);
  for (const o of [sawA, sawB, pulse, sub]) lfoAmt.connect(o.detune);

  // exhaust hiss, chopped at the firing frequency
  const nbp = filterNode(ctx, 'bandpass', 1200, 0.9);
  const nam = gainNode(ctx, 0);
  const chop = oscNode(ctx, 'square', 40);
  const chopAmt = gainNode(ctx, 0);
  chop.connect(chopAmt).connect(nam.gain);
  noiseSrc.connect(nbp).connect(nam).connect(out);

  const oscs = [sawA, sawB, pulse, sub, lfo, chop];
  const t0 = ctx.currentTime;
  for (const o of oscs) o.start(t0);

  return {
    /**
     * rpm: engine rpm; throttle 0..1; load 0..1 (sliding / scrubbing / grass);
     * boost 0..1 (turbo); vol 0..1 (bus level handled outside).
     */
    set(rpm, throttle, load, boost, vol, t) {
      const r = Math.min(MAX_RPM * 1.08, Math.max(1500, rpm * (1 + 0.06 * boost)));
      const f = r / 60;
      const k = (r - IDLE_RPM) / (MAX_RPM - IDLE_RPM);
      const tc = 0.035;
      glide(sawA.frequency, f, t, tc);
      glide(sawB.frequency, f, t, tc);
      glide(pulse.frequency, f, t, tc);
      glide(sub.frequency, f / 2, t, tc);
      glide(chop.frequency, f, t, tc);
      // off-throttle at low rpm: uneven firing (half-order) burble
      glide(gS.gain, (1 - throttle) * 0.3 * Math.max(0, 1 - k * 1.6), t, 0.08);
      // throttle growl: drive harder into the clipper; load adds rasp
      glide(pre.gain, 0.55 + throttle * 1.9 + load * 1.1 + boost * 0.8, t, 0.06);
      glide(lp.frequency, Math.min(7000, 380 + f * 5.5 + throttle * 1500 + load * 700 + boost * 1200), t, 0.05);
      glide(lp.Q, 1.6 + load * 3, t, 0.1);
      glide(nbp.frequency, Math.min(5000, 600 + f * 9), t, 0.05);
      const hiss = 0.04 + throttle * 0.14 + boost * 0.1;
      glide(nam.gain, hiss * 0.5, t, 0.05);
      glide(chopAmt.gain, hiss * 0.5, t, 0.05);
      glide(lfo.frequency, 4 + k * 9, t, 0.2);
      glide(out.gain, vol * 0.55 * (0.3 + 0.5 * throttle + 0.2 * k), t, 0.06);
    },
    silence(t) {
      glide(out.gain, 0, t, 0.15);
    },
    stop() {
      for (const o of oscs) {
        try {
          o.stop();
        } catch {}
      }
      out.disconnect();
    },
  };
}

export function createBotEngine(ctx, dest, pulseWave) {
  const pan = pannerNode(ctx);
  const out = gainNode(ctx, 0);
  const lp = filterNode(ctx, 'lowpass', 900, 1.4);
  const saw = oscNode(ctx, 'sawtooth', 40);
  const pulse = oscNode(ctx, null, 40, pulseWave);
  const gS = gainNode(ctx, 0.5);
  const gP = gainNode(ctx, 0.5);
  saw.connect(gS).connect(lp);
  pulse.connect(gP).connect(lp);
  lp.connect(out).connect(pan).connect(dest);
  const detune = ((Math.random() * 2 - 1) * 25) | 0; // each bot's engine is tuned slightly differently
  saw.detune.value = detune;
  pulse.detune.value = detune + 6;
  saw.start();
  pulse.start();
  return {
    kartId: -1,
    set(rpm, throttle, vol, panV, doppler, t) {
      const f = (Math.max(1500, rpm) / 60) * doppler;
      glide(saw.frequency, f, t, 0.05);
      glide(pulse.frequency, f, t, 0.05);
      glide(lp.frequency, Math.min(4000, 300 + f * 4 + throttle * 700), t, 0.08);
      glide(out.gain, vol, t, 0.08);
      glide(pan.pan, panV, t, 0.08);
    },
    silence(t) {
      glide(out.gain, 0, t, 0.12);
    },
    stop() {
      try {
        saw.stop();
        pulse.stop();
      } catch {}
      pan.disconnect();
    },
  };
}
