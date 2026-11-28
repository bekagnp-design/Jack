// Soft cartoon kart engine (round 3 founder feedback: no buzz).
//
// Player voice: triangle fundamental + quiet sine 2nd harmonic + sine sub, a very mild
// soft-clip, then TWO lowpass stages (cutoff ~600-1200 Hz, rising gently with rpm) so almost
// nothing reaches 2 kHz; a "putter" amplitude wobble (strong at idle, fading with rpm) and a
// gentle vibrato. No sawtooth/square oscillators anywhere. Idle at standstill is almost
// silent. All nodes are created once and reused: lift-off crackle pops and the reverse beep
// re-envelope persistent gains.
// Bot voice: triangle -> lowpass 500 Hz -> panner, nearly inaudible unless close.

import { gainNode, filterNode, oscNode, pannerNode, makeDriveCurve, glide } from './synth.js';

export const IDLE_RPM = 2200;
export const MAX_RPM = 14200;
const CLUTCH_RPM = 5200;
const RPM_PER_MS = 430;
export const ENGINE_MAX_CUTOFF = 1200;

/** CVT-like fallback when a snapshot carries no rpm. */
export function rpmFromSpeed(speed, throttle = 1) {
  const wheel = Math.abs(speed) * RPM_PER_MS;
  const slipping = IDLE_RPM + (CLUTCH_RPM + 800 - IDLE_RPM) * throttle;
  return Math.min(MAX_RPM, Math.max(wheel, slipping));
}

/** rpm -> voice pitch (Hz). Pitched up from the real firing rate so phone speakers carry it. */
export function engineHz(rpm) {
  const k = Math.max(0, Math.min(1.1, (rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM)));
  return 58 + k * 140;
}

/** Output level of the player voice: almost silent standing without gas, gas adds body. */
export function engineLevel({ speed = 0, throttle = 0, rpm = IDLE_RPM, boost = 0, resetting = false }) {
  const k = Math.max(0, Math.min(1, (rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM)));
  const moving = Math.min(1, Math.abs(speed) / 4);
  return 0.45 * (0.012 + moving * 0.05 + throttle * 0.08 + k * 0.05 + boost * 0.03) * (resetting ? 0.5 : 1);
}

export function createPlayerEngine(ctx, dest, noiseSrc) {
  const out = gainNode(ctx, 0);
  const putt = gainNode(ctx, 1);
  const lp2 = filterNode(ctx, 'lowpass', 1500, 0.5);
  const lp1 = filterNode(ctx, 'lowpass', 700, 0.8);
  const shaper = ctx.createWaveShaper();
  shaper.curve = makeDriveCurve(1.2);
  const pre = gainNode(ctx, 0.7);
  pre.connect(shaper).connect(lp1).connect(lp2).connect(putt).connect(out).connect(dest);

  const tri = oscNode(ctx, 'triangle', 60);
  const h2 = oscNode(ctx, 'sine', 120);
  const sub = oscNode(ctx, 'sine', 30);
  const gT = gainNode(ctx, 0.6);
  const gH = gainNode(ctx, 0.12);
  const gS = gainNode(ctx, 0.2);
  tri.connect(gT).connect(pre);
  h2.connect(gH).connect(pre);
  sub.connect(gS).connect(pre);

  // gentle vibrato (cents) and the putter (amplitude wobble)
  const vib = oscNode(ctx, 'sine', 5.5);
  const vibAmt = gainNode(ctx, 8);
  vib.connect(vibAmt);
  for (const o of [tri, h2, sub]) vibAmt.connect(o.detune);
  const puttLfo = oscNode(ctx, 'sine', 12);
  const puttAmt = gainNode(ctx, 0.3);
  puttLfo.connect(puttAmt).connect(putt.gain);
  putt.gain.value = 0.7;

  // lift-off crackle: band-passed noise, re-enveloped per pop (soft, low-mid)
  const popBp = filterNode(ctx, 'bandpass', 900, 1.4);
  const popLp = filterNode(ctx, 'lowpass', 1600, 0.7);
  const popG = gainNode(ctx, 0);
  noiseSrc.connect(popBp).connect(popLp).connect(popG).connect(dest);

  // reverse beep (soft sine)
  const beepO = oscNode(ctx, 'sine', 880);
  const beepG = gainNode(ctx, 0);
  beepO.connect(beepG).connect(dest);

  const oscs = [tri, h2, sub, vib, puttLfo, beepO];
  const t0 = ctx.currentTime;
  for (const o of oscs) o.start(t0);

  return {
    /**
     * rpm; throttle 0..1; load 0..1 (sliding / grass); boost 0..1; level = output gain
     * (decided by the caller: near 0 at a standstill without gas); rev = reversing.
     */
    set(rpm, throttle, load, boost, level, t, rev = false) {
      const f = engineHz(rpm) * (rev ? 1.12 : 1) * (1 + 0.05 * boost);
      const k = Math.max(0, Math.min(1, (rpm - IDLE_RPM) / (MAX_RPM - IDLE_RPM)));
      const tc = 0.045;
      glide(tri.frequency, f, t, tc);
      glide(h2.frequency, f * 2, t, tc);
      glide(sub.frequency, f / 2, t, tc);
      // throttle on: rounder-but-fuller (more 2nd harmonic, a touch more drive, brighter)
      glide(gH.gain, 0.1 + throttle * 0.16 + load * 0.06, t, 0.08);
      glide(gS.gain, 0.12 + (1 - throttle) * 0.16 * (1 - k), t, 0.1);
      glide(pre.gain, 0.6 + throttle * 0.35 + boost * 0.15, t, 0.08);
      const cut = Math.min(ENGINE_MAX_CUTOFF, 600 + k * 450 + throttle * 120 + boost * 60);
      glide(lp1.frequency, cut, t, 0.08);
      glide(lp2.frequency, cut * 1.5, t, 0.08);
      // putter: deep at idle / off-throttle, faint at full revs
      const depth = Math.min(0.45, 0.1 + 0.32 * (1 - k) + (1 - throttle) * 0.1);
      glide(puttAmt.gain, depth, t, 0.1);
      glide(putt.gain, 1 - depth, t, 0.1);
      glide(puttLfo.frequency, Math.max(8, Math.min(26, f * 0.17)), t, 0.1);
      glide(vib.frequency, 4.5 + k * 3, t, 0.3);
      glide(out.gain, level, t, 0.07);
    },
    /** n soft exhaust pops over ~0.5 s (lift-off at high revs). */
    crackle(t, n = 4) {
      const g = popG.gain;
      g.cancelScheduledValues(t);
      let at = t + 0.03;
      for (let i = 0; i < n; i++) {
        const v = 0.05 + Math.random() * 0.05;
        g.setValueAtTime(0.0001, at);
        g.linearRampToValueAtTime(v, at + 0.004);
        g.setTargetAtTime(0.0001, at + 0.004, 0.012);
        at += 0.05 + Math.random() * 0.11;
      }
      glide(popBp.frequency, 700 + Math.random() * 400, t, 0.01);
    },
    beep(t, vol = 0.07) {
      const g = beepG.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(0.0001, t);
      g.linearRampToValueAtTime(vol, t + 0.01);
      g.setValueAtTime(vol, t + 0.16);
      g.linearRampToValueAtTime(0.0001, t + 0.2);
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
      popG.disconnect();
      beepG.disconnect();
    },
  };
}

export function createBotEngine(ctx, dest) {
  const pan = pannerNode(ctx);
  const out = gainNode(ctx, 0);
  const lp = filterNode(ctx, 'lowpass', 500, 0.7);
  const tri = oscNode(ctx, 'triangle', 60);
  const h2 = oscNode(ctx, 'sine', 120);
  const gH = gainNode(ctx, 0.2);
  tri.connect(lp);
  h2.connect(gH).connect(lp);
  lp.connect(out).connect(pan).connect(dest);
  const detune = ((Math.random() * 2 - 1) * 40) | 0; // each bot slightly different
  tri.detune.value = detune;
  h2.detune.value = detune;
  tri.start();
  h2.start();
  return {
    kartId: -1,
    set(rpm, throttle, vol, panV, doppler, t) {
      const f = engineHz(rpm) * doppler;
      glide(tri.frequency, f, t, 0.06);
      glide(h2.frequency, f * 2, t, 0.06);
      glide(lp.frequency, 380 + throttle * 220, t, 0.1);
      glide(out.gain, vol, t, 0.1);
      glide(pan.pan, panV, t, 0.1);
    },
    silence(t) {
      glide(out.gain, 0, t, 0.12);
    },
    stop() {
      try {
        tri.stop();
        h2.stop();
      } catch {}
      pan.disconnect();
    },
  };
}
