// Shared helpers of the realistic-physics tests (not a test file).
import { createRace, step } from '../src/sim/race.js';
import { botInput } from '../src/sim/ai.js';
import { buildTrack } from '../src/sim/track.js';
import { TRACKS } from '../src/sim/tracks/index.js';
import { MAX_RACE_TICKS } from '../src/sim/constants.js';

export const BUILT = Object.fromEntries(TRACKS.map((t) => [t.id, buildTrack(t)]));
export const TRACK_IDS = TRACKS.map((t) => t.id);

/**
 * Run a whole race with the bot AI driving every kart (the player kart too: it uses botInput
 * with skill 0.8). Collects per-kart statistics: lap times, off-track ticks, self spins,
 * resets, slowest crawl.
 * @returns {{state:Object, stats:Object[], ticks:number}}
 */
export function runBotRace({ trackId, seed = 1, physics = 'arcade', laps = 3, maxTicks = MAX_RACE_TICKS, botCount, noItems = false }) {
  const track = BUILT[trackId];
  const state = createRace({ seed, track, physics, laps, botCount });
  const n = state.karts.length;
  if (noItems) for (const b of state.boxes) b.activeAtTick = 1e9; // pure driving: nobody picks up an item
  const stats = state.karts.map((k) => ({
    id: k.id,
    offTicks: 0,
    offTicksByLap: [0, 0, 0, 0, 0, 0],
    spins: 0,
    _sliding: false,
    maxSlipDeg: 0,
    stuck: 0,
    maxStall: 0,
    _stall: 0,
    wallTicks: 0,
    _lastHit: -1000,
    incidents: [],
  }));
  let guard = 0;
  while (state.phase !== 'finished' && state.tick < maxTicks) {
    const player = state.karts[0];
    const inp = player.finished || state.phase !== 'racing' ? { left: false, right: false } : botInput(state, player);
    step(state, inp);
    if (state.phase !== 'racing') continue;
    for (const e of state.events) {
      if (e.type === 'collide') {
        stats[e.a]._lastHit = state.tick;
        if (e.b >= 0) stats[e.b]._lastHit = state.tick;
      } else if (e.type === 'hit' || e.type === 'oil_spin' || e.type === 'skill_hit' || e.type === 'ball_hit') {
        const id = e.kartId;
        if (stats[id]) stats[id]._lastHit = state.tick;
      }
    }
    for (let i = 0; i < n; i++) {
      const k = state.karts[i];
      const st = stats[i];
      if (k.spinTicks > 0 || k.resetTicks > 0) st._lastHit = state.tick;
      if (k.finished) continue;
      if (k.surface === 'grass' || k.surface === 'gravel' || k.surface === 'wall') {
        st.offTicks++;
        st.offTicksByLap[Math.min(5, Math.max(0, k.lap - 1))]++;
      }
      if (k.surface === 'wall') st.wallTicks++;
      const slipDeg = Math.abs(k.slip) * 57.29578;
      if (slipDeg > st.maxSlipDeg) st.maxSlipDeg = slipDeg;
      const sp = Math.sqrt(k.vx * k.vx + k.vz * k.vz);
      const sliding = sp > 8 && k.spinTicks === 0 && slipDeg > 50;
      // a self spin: not within 4 s of a hit / collision / scripted spin / reset (those are not the driver's fault)
      if (sliding && !st._sliding && state.tick - st._lastHit > 240) {
        st.spins++;
        st.incidents.push(`spin t${state.tick} s${k.s.toFixed(0)} v${sp.toFixed(1)} ${k.surface}`);
      }
      st._sliding = sliding;
      if (sp < 1.5 && k.resetTicks === 0 && k.spinTicks === 0) {
        if (++st._stall > st.maxStall) st.maxStall = st._stall;
      } else st._stall = 0;
    }
    guard++;
  }
  for (let i = 0; i < n; i++) {
    stats[i].resets = state.karts[i].resetCount;
    stats[i].finished = state.karts[i].finished;
    stats[i].laps = state.karts[i].lapTicks.slice(1).map((t, j) => (t - state.karts[i].lapTicks[j]) / 60);
  }
  return { state, stats, ticks: state.tick };
}

export function median(a) {
  const s = a.slice().sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

// ---------------------------------------------------------------------------
// Physics measurements (REALISM.md 2.8 tuning table). All headless via stepKart on the
// huge flat all-road pad of round3-helpers.
// ---------------------------------------------------------------------------
import { padKart, PAD } from './round3-helpers.js';
import { stepKart, maxSteerAngle } from '../src/sim/kart.js';
import { getProfile } from '../src/sim/profiles.js';

const DT = 1 / 60;
export { padKart, PAD };

/** Top speed (m/s) of a flat full-throttle run. */
export function measureTopSpeed(prof) {
  const k = padKart(0);
  for (let i = 0; i < 60 * 16; i++) stepKart(k, { gas: true, steer: 0 }, PAD, DT, prof);
  return { speed: k.speed, rpm: k.rpm };
}

/** Seconds from standstill to 60 km/h (16.667 m/s). */
export function measureZeroTo60(prof) {
  const k = padKart(0);
  for (let i = 0; i < 60 * 12; i++) {
    stepKart(k, { gas: true, steer: 0 }, PAD, DT, prof);
    if (k.speed >= 16.667) return (i + 1) / 60;
  }
  return Infinity;
}

/** 100 km/h (27.78 m/s) to standstill, straight, brake pedal. */
export function measureBraking(prof) {
  const k = padKart(27.78);
  let dist = 0;
  let lockMax = 0;
  for (let i = 0; i < 60 * 8; i++) {
    stepKart(k, { gas: false, brake: true, steer: 0 }, PAD, DT, prof);
    dist += k.speed * DT;
    if (k.lock > lockMax) lockMax = k.lock;
    if (k.speed < 0.2) return { t: (i + 1) / 60, dist, lockMax, g: 27.78 / ((i + 1) / 60) / 9.81 };
  }
  return { t: Infinity, dist, lockMax, g: 0 };
}

/**
 * Skidpad: hold radius R with a steering controller while the speed creeps up; stop when the
 * kart can no longer hold the radius. Returns the best steady lateral g, the inner rear unload
 * (`lift`) there and the speed.
 */
export function measureSkidpad(prof, R = 20, forceSurface = null, startSpeed = 8) {
  const k = padKart(startSpeed);
  let sp = startSpeed;
  let best = 0;
  let bestLift = 0;
  let bestSpeed = 0;
  for (let i = 0; i < 60 * 120; i++) {
    const v = Math.max(k.speed, 3);
    const err = v / R - k.yawRate;
    const steer = Math.max(-1, Math.min(1, (0.5 * v * v) / R / 9.81 + err * 1.5));
    const thr = Math.max(0, Math.min(1, (sp - k.speed) * 1.0 + 0.15));
    if (forceSurface) k.surface = forceSurface;
    stepKart(k, { gas: true, throttle: thr, steer }, PAD, DT, prof);
    if (i % 20 === 0) sp += 0.12;
    const r = k.speed / Math.max(Math.abs(k.yawRate), 1e-3);
    if (i > 300 && (r > R * 1.35 || Math.abs(k.slip) > 0.6)) break;
    const g = Math.abs(k.latG);
    if (g > best) {
      best = g;
      bestLift = Math.abs(k.lift);
      bestSpeed = k.speed;
    }
  }
  return { g: best, lift: bestLift, speed: bestSpeed };
}

/** Yaw-rate 90 % rise time (s, relative to the peak) at 15 m/s for a full steering step (~0.2 rad). */
export function measureYawRise(prof) {
  const k = padKart(15);
  const rs = [];
  for (let i = 0; i < 90; i++) {
    stepKart(k, { gas: true, steer: 1 }, PAD, DT, prof);
    rs.push(k.yawRate);
  }
  const pk = Math.max(...rs);
  return { t90: (rs.findIndex((r) => r >= 0.9 * pk) + 1) / 60, peak: pk, delta: maxSteerAngle(15) };
}

/** Trail braking at 22 m/s: full brake + steer. Returns lock and the heading error (deg) after 1 s. */
export function measureTrailBrake(prof, steer = 1) {
  const k = padKart(22);
  let lockMax = 0;
  for (let i = 0; i < 60; i++) {
    stepKart(k, { gas: false, brake: true, steer }, PAD, DT, prof);
    if (k.lock > lockMax) lockMax = k.lock;
  }
  const vd = Math.atan2(k.vz, k.vx);
  let e = k.heading - vd;
  e = Math.abs(((e + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
  return { lock: lockMax, headingErrDeg: (e * 180) / Math.PI };
}

/** Gain in steady speed (m/s) from sitting 5 m behind a leader holding top speed, after 6 s. */
export function measureDraft(prof, gap = 5) {
  const solo = padKart(0);
  const lead = padKart(0);
  const foll = padKart(0);
  lead.x = 300 + 1.9 + gap + 0.0;
  foll.x = 300;
  solo.z = 40;
  for (let i = 0; i < 60 * 24; i++) {
    stepKart(solo, { gas: true, steer: 0 }, PAD, DT, prof);
    stepKart(lead, { gas: true, steer: 0 }, PAD, DT, prof);
    // keep the follower inside the cone: the draft target is what race.js would compute
    foll._draftTarget = gap < 14 ? draftAt(lead.x - foll.x - 1.9) : 0;
    stepKart(foll, { gas: true, steer: 0 }, PAD, DT, prof);
    // hold the gap with a P controller on the leader's position (it is faster than the follower
    // only by the tow, so just re-place it)
    lead.x = foll.x + 1.9 + gap;
    lead.vx = foll.vx;
    lead.speed = foll.speed;
    lead._ps = lead.speed;
  }
  return { solo: solo.speed, tow: foll.speed, gain: foll.speed - solo.speed };
}
import { draftStrength } from '../src/sim/race.js';
function draftAt(gap) {
  return draftStrength(gap);
}

export { getProfile };

/** Peak lateral g in a hard steering step at 14 m/s on a forced surface (coasting). */
export function measurePeakLateral(prof, surface) {
  const k = padKart(14);
  let best = 0;
  for (let i = 0; i < 40; i++) {
    k.surface = surface;
    stepKart(k, { gas: false, throttle: 0, steer: 1 }, PAD, DT, prof);
    const g = Math.abs(k.latG);
    if (g > best) best = g;
  }
  return best;
}
