// Shared helpers for the round-3 sim tests (not a test file itself).
import { createRace } from '../src/sim/race.js';
import { buildTrack, sampleAt } from '../src/sim/track.js';
import { createKart } from '../src/sim/kart.js';
import { TRACKS } from '../src/sim/tracks/index.js';
import { straightAhead } from '../src/sim/ai.js';
import { atan2, angleDiff } from '../src/sim/math.js';
import { createRng, hashSeed } from '../src/sim/rng.js';
import { COUNTDOWN_TICKS } from '../src/sim/constants.js';

export const BUILT = Object.fromEntries(TRACKS.map((t) => [t.id, buildTrack(t)]));
export const LAKE = BUILT.lake;

function ring(radius, w, r = 10) {
  const pts = [];
  for (let a = 0; a < 360; a += 15) {
    const t = (a * Math.PI) / 180;
    pts.push({ x: radius * Math.cos(t), z: radius * Math.sin(t), y: 0, w, r });
  }
  return buildTrack({ id: 'ring', name: 'ring', points: pts, startCp: 0 });
}
/** Huge flat area that is all road (half-width 450 m around a 600 m ring). */
export const PAD = ring(600, 450);

/** A free kart on the pad, heading +x, in the middle of the road band. */
export function padKart(speed = 0, heading = 0) {
  const k = createKart({ id: 0, x: 300, z: 0, y: 0, heading, isPlayer: true });
  k.vx = Math.cos(heading) * speed;
  k.vz = Math.sin(heading) * speed;
  k.speed = speed;
  k._ps = speed;
  return k;
}

/** First lap distance (>= from) where the next `len` metres are straight. */
export function findStraight(track, len = 80, from = 60) {
  for (let s = from; s < track.length - len - 20; s += 5) if (straightAhead(track, s, len)) return s;
  throw new Error('no straight');
}

/** A race that is already in the racing phase (no countdown, no rocket-start draws). */
export function racing(seed = 1, opts = {}) {
  const s = createRace({ seed, track: LAKE, ...opts });
  s.phase = 'racing';
  s.tick = COUNTDOWN_TICKS;
  s.countdownTicks = 0;
  for (const k of s.karts) k._startDone = true;
  return s;
}

/** Put a kart on the track at lap distance sAlong (lap 1), consistent with checkpoints. */
export function place(state, kart, sAlong, lateral = 0, speed = 0) {
  const track = state.track;
  const c = sampleAt(track, sAlong);
  const h = atan2(c.tz, c.tx);
  kart.x = c.x + c.nx * lateral;
  kart.z = c.z + c.nz * lateral;
  kart.y = c.y;
  kart._gy = c.y;
  kart.heading = h;
  kart.vx = c.tx * speed;
  kart.vz = c.tz * speed;
  kart.vy = 0;
  kart.speed = speed;
  kart._ps = speed;
  kart.yawRate = 0;
  kart.steer = 0;
  kart.onGround = true;
  kart.surface = 'road';
  kart.s = sAlong;
  kart.safeS = sAlong;
  kart.trackIndex = c.i;
  kart.lateral = lateral;
  kart.lap = 1;
  let cp = 0;
  track.checkpoints.forEach((v, i) => {
    if (v <= sAlong) cp = i;
  });
  kart.lastCheckpoint = cp;
  kart.progress = sAlong;
  return kart;
}

/** Move every kart except `keep` far away (spread along the back of the lap, parked). */
export function clearField(state, keep = []) {
  let n = 0;
  for (const k of state.karts) {
    if (keep.includes(k)) continue;
    place(state, k, state.track.length * 0.55 + 12 * n++, 0, 0);
    k.finished = true; // parked: no AI, no hits
    k.finishTick = 1;
  }
  state.finishedCount = n;
}

/** Signed heading error (rad) of a kart to the track direction where it is. */
export function headingError(state, kart) {
  const c = sampleAt(state.track, kart.s);
  return angleDiff(atan2(c.tz, c.tx), kart.heading);
}

/** Reference pedal driver: aims at the centerline ahead, gas always, uses item + skill. */
export function pedalDriver(state, extra = {}) {
  const k = state.karts[state.playerId];
  const c = sampleAt(state.track, k.s + 5 + Math.abs(k.speed) * 0.45);
  const e = angleDiff(k.heading, atan2(c.z - k.z, c.x - k.x));
  return { left: e < -0.06, right: e > 0.06, gas: true, brake: false, useItem: k.item != null, useSkill: state.tick % 2 === 0, lookBack: false, reset: false, ...extra };
}

/** Random pedal masher: every button of the v2 input contract, deterministic per seed. */
export function pedalMasher(seed) {
  const r = createRng(hashSeed(seed) ^ 0x51f00d);
  let cur = { left: false, right: false, gas: true, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false };
  return () => {
    if (r.next() < 0.04) {
      cur = {
        left: r.bool(),
        right: r.bool(),
        gas: r.next() < 0.8,
        brake: r.next() < 0.3,
        useItem: r.next() < 0.3,
        useSkill: r.next() < 0.3,
        lookBack: r.next() < 0.1,
        reset: r.next() < 0.05,
      };
    }
    return cur;
  };
}
