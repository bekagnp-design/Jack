// Remote kart smoothing (see NETCODE.md "Puppets"). Pure, clock-free: everything is in
// RACE TICKS (the shared race clock, 60 per second from the common start time), so no
// per-peer clock offset is needed once the race runs.
//
//   const buf = createPuppetBuffer();
//   buf.push(msg.tick, state)        // every received state (15 Hz; out of order is fine)
//   const s = buf.sample(race.tick)  // before each local step: pose ~DELAY_TICKS behind,
//                                    // extrapolated over gaps, smoothed / snapped on jumps
//   setPuppetState(kart, s)          // sim/puppet.js
//
// Received ticks are 16-bit on the wire: unwrapTick() maps them near the local tick.

import { lerpAngle, wrapAngle } from '../sim/math.js';
import { PF2 } from '../sim/puppet.js';

export const DELAY_TICKS = 7; // render remote karts ~100 ms in the past (15 Hz senders)
export const MAX_EXTRAP_TICKS = 15; // then hold (250 ms of extrapolation at most)
export const SNAP_DIST = 6; // m: larger corrections jump instead of blending
export const BLEND = 0.25; // per tick share of a small correction
export const BUFFER_SIZE = 12;
/** Two samples further apart than this (m, plus 60 m/s of travel) are a teleport (reset). */
export const TELEPORT_DIST = 8;
/** Adaptive delay: at most this many ticks on top of the base delay (0.6 s). */
export const MAX_EXTRA_DELAY = 36;
const LATE_WINDOW = 20; // arrival lateness samples kept
/** Extrapolation turn rate: at most this (rad per tick, ~3.6 rad/s), from samples <= 3 x this many ticks apart. */
const MAX_TURN_RATE = 0.06;
const MAX_TURN_GAP = 10;

/** Interpolation delay for a sender interval (ticks between its states): 1.5 intervals + 1. */
export function delayFor(intervalTicks) {
  return Math.ceil(intervalTicks * 1.5) + 1;
}

/** Did the kart jump between these two samples (reset teleport) instead of driving? */
export function isTeleport(a, b) {
  if ((b.s.flags2 & PF2.RESET) && !(a.s.flags2 & PF2.RESET)) return true;
  const dx = b.s.x - a.s.x;
  const dz = b.s.z - a.s.z;
  const lim = TELEPORT_DIST + (60 * Math.abs(b.tick - a.tick)) / 60;
  return dx * dx + dz * dz > lim * lim;
}

/** Restore a 16-bit wire tick to the full tick closest to `ref`. */
export function unwrapTick(t16, ref) {
  const base = ref - (ref & 0xffff);
  let t = base + (t16 & 0xffff);
  if (t - ref > 0x8000) t -= 0x10000;
  else if (ref - t > 0x8000) t += 0x10000;
  return t;
}

/**
 * The base delay (1.5 send intervals) assumes states arrive quickly. On a slow link (states
 * arriving several ticks after the tick they describe) the buffer would run dry and the
 * puppet would extrapolate, hold and snap. So push(tick, s, arrivalTick) records how late
 * each state arrives, and the delay actually used grows to cover most of that lateness
 * (80th percentile + 2 ticks, at most MAX_EXTRA_DELAY extra), slowly: +1 tick every 4th
 * sample (a short 25 % slow-motion), -1 every 12th when the link gets faster again.
 * @param {{delay?:number, maxExtrap?:number, snapDist?:number, blend?:number, adaptive?:boolean}} [opts]
 */
export function createPuppetBuffer(opts = {}) {
  const delay = opts.delay ?? DELAY_TICKS;
  const maxExtrap = opts.maxExtrap ?? MAX_EXTRAP_TICKS;
  const snapDist = opts.snapDist ?? SNAP_DIST;
  const blend = opts.blend ?? BLEND;
  /** @type {{tick:number, s:Object}[]} sorted by tick */
  const buf = [];
  let shown = null;
  let lastRecv = -Infinity;
  const adaptive = opts.adaptive !== false;
  const late = [];
  let cur = delay; // delay in use (ticks)
  let want = delay;
  let calls = 0;

  function push(tick, s, arrival) {
    if (!Number.isFinite(tick)) return;
    if (adaptive && Number.isFinite(arrival)) {
      late.push(Math.max(0, arrival - tick));
      if (late.length > LATE_WINDOW) late.shift();
      const sorted = late.slice().sort((a, b) => a - b);
      const p80 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.8))];
      want = Math.max(delay, Math.min(delay + MAX_EXTRA_DELAY, Math.ceil(p80) + 2));
    }
    let i = buf.length;
    while (i > 0 && buf[i - 1].tick > tick) i--;
    if (i > 0 && buf[i - 1].tick === tick) buf[i - 1] = { tick, s };
    else buf.splice(i, 0, { tick, s });
    while (buf.length > BUFFER_SIZE) buf.shift();
    if (tick > lastRecv) lastRecv = tick;
  }

  /** Raw target pose at render tick t (no smoothing). */
  function target(t) {
    if (buf.length === 0) return null;
    if (t <= buf[0].tick) return { ...buf[0].s };
    for (let i = buf.length - 1; i > 0; i--) {
      const a = buf[i - 1];
      const b = buf[i];
      if (t >= a.tick && t <= b.tick) {
        const u = b.tick === a.tick ? 1 : (t - a.tick) / (b.tick - a.tick);
        // never smear a reset teleport across the map: hold, then jump
        if (isTeleport(a, b)) return { ...(u < 1 ? a.s : b.s) };
        return mix(a.s, b.s, u);
      }
    }
    // past the newest sample: extrapolate at the reported speed along an arc that keeps
    // the turn rate of the last two samples (a straight line drifts off on curves, and
    // the correction when the next state arrives after a loss burst becomes a snap)
    const n = buf[buf.length - 1];
    const k = Math.min(t - n.tick, maxExtrap);
    const out = { ...n.s };
    if (n.s.flags2 & PF2.RESET) return out; // under the parachute: falls straight down
    const step = n.s.speed / 60; // m per tick
    let w = 0;
    if (buf.length >= 2) {
      const m = buf[buf.length - 2];
      const gap = n.tick - m.tick;
      if (gap > 0 && gap <= 3 * MAX_TURN_GAP && !isTeleport(m, n)) w = wrapAngle(n.s.heading - m.s.heading) / gap;
      w = Math.max(-MAX_TURN_RATE, Math.min(MAX_TURN_RATE, w));
    }
    const h0 = n.s.heading;
    if (Math.abs(w) < 1e-5) {
      out.x = n.s.x + Math.cos(h0) * step * k;
      out.z = n.s.z + Math.sin(h0) * step * k;
    } else {
      out.x = n.s.x + (step / w) * (Math.sin(h0 + w * k) - Math.sin(h0));
      out.z = n.s.z - (step / w) * (Math.cos(h0 + w * k) - Math.cos(h0));
      out.heading = wrapAngle(h0 + w * k);
    }
    out.progress = n.s.progress + step * k;
    return out;
  }

  /** Smoothed pose to show at local tick `now` (null until the first state). */
  function sample(now) {
    calls++;
    if (want > cur && calls % 4 === 0) cur++;
    else if (want < cur && calls % 12 === 0) cur--;
    if (!shown) cur = want; // nothing shown yet: start at the right delay
    const t = target(now - cur);
    if (!t) return null;
    if (!shown) {
      shown = t;
      return { ...t };
    }
    // move with the target's own motion (measured on the current buffer, so a fresh sample
    // that corrects the extrapolation does not count as motion), then blend out the error
    const p = target(now - cur - 1);
    let x = shown.x + (t.x - p.x);
    let z = shown.z + (t.z - p.z);
    const ex = t.x - x;
    const ez = t.z - z;
    if (ex * ex + ez * ez > snapDist * snapDist) {
      x = t.x;
      z = t.z;
    } else {
      x += ex * blend;
      z += ez * blend;
    }
    shown = { ...t, x, z };
    return { ...shown };
  }

  return {
    /** base delay (ticks) */
    delay,
    /** delay in use now (base + adaptive extra for late arrivals) */
    currentDelay: () => cur,
    push,
    sample,
    target,
    /** ticks since the newest received state (for "connection lost" icons / timeouts) */
    age(now) {
      return now - lastRecv;
    },
    newest() {
      return buf.length ? { tick: buf[buf.length - 1].tick, ...buf[buf.length - 1].s } : null;
    },
    size: () => buf.length,
    reset() {
      buf.length = 0;
      shown = null;
      lastRecv = -Infinity;
      late.length = 0;
      cur = want = delay;
    },
  };
}

function mix(a, b, u) {
  return {
    ...b,
    x: a.x + (b.x - a.x) * u,
    z: a.z + (b.z - a.z) * u,
    y: a.y + (b.y - a.y) * u,
    heading: wrapAngle(lerpAngle(a.heading, b.heading, u)),
    speed: a.speed + (b.speed - a.speed) * u,
    steer: (a.steer || 0) + ((b.steer || 0) - (a.steer || 0)) * u,
    slip: (a.slip || 0) + ((b.slip || 0) - (a.slip || 0)) * u,
    progress: a.progress + (b.progress - a.progress) * u,
    lap: u < 1 ? a.lap : b.lap,
    item: u < 1 ? a.item : b.item,
    flags: u < 1 ? a.flags : b.flags,
    flags2: u < 1 ? a.flags2 : b.flags2,
  };
}
