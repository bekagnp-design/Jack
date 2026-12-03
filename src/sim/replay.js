// Replay recording + verification. A race is fully defined by (seed, track id, player
// livery, input log). The server re-runs it headless (Node) and compares the result.
//
// Input log: one byte per RACING-or-COUNTDOWN tick, starting at tick 1:
//   v1: bit0 = left, bit1 = right, bit2 = useItem, bit3 = lookBack
//   v2: + bit4 = gas, bit5 = brake, bit6 = useSkill, bit7 = reset   (REPLAY_VERSION = 2)
// Encoded as a base64 string for transport (encodeLog/decodeLog).
//
// Replay header: { v, seed, track, livery, log, hash, physics, laps }. A missing `v` means version 1.
// `physics` ('arcade' | 'real', profiles.js) is the race option that selects the physics
// profile; a missing / unknown value means 'arcade', so every old log keeps its physics.
// `laps` (1..9, race.js normalizeLaps) is the race-length option (KartCoin quick race = 1);
// a missing / invalid value means the track's default (3), so every old log keeps its length.
// A v1 log replays as AUTO-GAS (gas held every tick, no brake / skill / reset) under the
// CURRENT rules: result hashes of races recorded before round 3 are not reproduced.

import { createRace, step } from './race.js';
import { MAX_RACE_TICKS } from './constants.js';
import { TRACKS as TRACK_LIST } from './tracks/index.js';
import { buildTrack } from './track.js';
import { normalizePhysics } from './profiles.js';
import { normalizeLaps } from './race.js';

/** Track definitions by id (every registered track can be verified). */
export const TRACKS = Object.freeze(Object.fromEntries(TRACK_LIST.map((t) => [t.id, t])));

export const REPLAY_VERSION = 2;

/** Version of a replay header ({v, seed, track, livery, log, hash}); missing v = 1. */
export function replayVersion(header) {
  return header?.v ?? 1;
}

/** Physics profile id of a replay header (missing / unknown = 'arcade'). */
export function replayPhysics(header) {
  return normalizePhysics(header?.physics);
}

/** Race length of a replay header: 1..9, or undefined (= the track's default, 3 laps). */
export function replayLaps(header) {
  return normalizeLaps(header?.laps, 0) || undefined;
}

/** record() / verify() options for a replay header (version, physics, laps, track, livery). */
export function replayOptions(header) {
  return {
    version: replayVersion(header),
    physics: replayPhysics(header),
    laps: replayLaps(header),
    trackId: header?.track,
    player: header?.livery ? { livery: header.livery } : undefined,
  };
}

/** One byte per tick (always the v2 layout; a v1 reader only looks at bits 0-3). */
export function encodeInput(input) {
  const gas = input.throttle != null ? input.throttle > 0.5 : input.gas === undefined || !!input.gas;
  const brake = input.brake === true || (typeof input.brake === 'number' && input.brake >= 0.5);
  return (
    (input.left ? 1 : 0) |
    (input.right ? 2 : 0) |
    (input.useItem ? 4 : 0) |
    (input.lookBack ? 8 : 0) |
    (gas ? 16 : 0) |
    (brake ? 32 : 0) |
    (input.useSkill ? 64 : 0) |
    (input.reset ? 128 : 0)
  );
}

/**
 * @param {number} b
 * @param {number} [version=REPLAY_VERSION]  1: bits 4-7 are ignored, gas is always on
 */
export function decodeInput(b, version = REPLAY_VERSION) {
  const v1 = version < 2;
  return {
    left: (b & 1) !== 0,
    right: (b & 2) !== 0,
    useItem: (b & 4) !== 0,
    lookBack: (b & 8) !== 0,
    gas: v1 ? true : (b & 16) !== 0,
    brake: v1 ? false : (b & 32) !== 0,
    useSkill: v1 ? false : (b & 64) !== 0,
    reset: v1 ? false : (b & 128) !== 0,
  };
}

/** Recorder used by the client during a race. */
export function createRecorder() {
  const bytes = [];
  return {
    version: REPLAY_VERSION,
    push(input) {
      bytes.push(encodeInput(input));
    },
    get length() {
      return bytes.length;
    },
    toArray() {
      return Uint8Array.from(bytes);
    },
    toBase64() {
      return encodeLog(bytes);
    },
  };
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** @param {ArrayLike<number>} bytes */
export function encodeLog(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

/** @returns {Uint8Array} */
export function decodeLog(str) {
  const clean = str.replace(/=+$/, '');
  const out = [];
  for (let i = 0; i < clean.length; i += 4) {
    const n =
      (B64.indexOf(clean[i]) << 18) |
      (B64.indexOf(clean[i + 1] || 'A') << 12) |
      (B64.indexOf(clean[i + 2] || 'A') << 6) |
      B64.indexOf(clean[i + 3] || 'A');
    out.push((n >> 16) & 255);
    if (i + 2 < clean.length) out.push((n >> 8) & 255);
    if (i + 3 < clean.length) out.push(n & 255);
  }
  return Uint8Array.from(out);
}

/**
 * Re-run a race headless from seed + input log. After the log ends the player input is
 * "no buttons" until the race finishes (or MAX_RACE_TICKS).
 * @param {number|string} seed
 * @param {ArrayLike<number>|string} inputLog bytes or base64
 * @param {{version?:number, physics?:'arcade'|'real', trackId?:string, track?:Object, player?:Object, botCount?:number, playerGridSlot?:number, laps?:number}} [opts]
 *   version: replay version of the log (default REPLAY_VERSION; pass replayVersion(header))
 *   physics: physics profile of the race (pass replayPhysics(header)); default 'arcade'
 *   laps: race length (pass replayLaps(header)); default = the track's laps (3)
 * @returns {import('./race.js').RaceResult}
 */
export function record(seed, inputLog, opts = {}) {
  const log = typeof inputLog === 'string' ? decodeLog(inputLog) : inputLog;
  let track = opts.track;
  if (!track) {
    const def = TRACKS[opts.trackId || 'lake'];
    if (!def) throw new Error(`replay: unknown track id ${opts.trackId}`);
    track = buildTrack(def);
  }
  const state = createRace({
    seed,
    track,
    player: opts.player,
    botCount: opts.botCount,
    playerGridSlot: opts.playerGridSlot,
    laps: opts.laps,
    physics: opts.physics,
  });
  let t = 0;
  const version = opts.version ?? REPLAY_VERSION;
  const idle = decodeInput(0, version); // v1: auto-gas, no buttons; v2: nothing pressed
  while (state.phase !== 'finished' && state.tick < MAX_RACE_TICKS) {
    const input = t < log.length ? decodeInput(log[t], version) : idle;
    t++;
    step(state, input);
  }
  return state.result;
}

/** Alias with a clearer name for server code. */
export const run = record;

/**
 * Verify a claimed result.
 * @returns {{ok:boolean, result:import('./race.js').RaceResult, reason?:string}}
 */
export function verify(seed, inputLog, claimed, opts = {}) {
  // a claim that names its physics must match the profile the log is replayed with
  // (the header's profile decides; a mismatch is a mismatch, never silently re-simulated)
  const result = record(seed, inputLog, opts);
  if (!claimed) return { ok: true, result };
  if (claimed.physics != null && normalizePhysics(claimed.physics) !== result.physics)
    return { ok: false, result, reason: 'physics mismatch' };
  if (claimed.hash && claimed.hash !== result.hash) return { ok: false, result, reason: 'hash mismatch' };
  if (claimed.playerFinishTick != null && claimed.playerFinishTick !== result.playerFinishTick)
    return { ok: false, result, reason: 'finish tick mismatch' };
  if (claimed.playerRank != null && claimed.playerRank !== result.playerRank)
    return { ok: false, result, reason: 'rank mismatch' };
  return { ok: true, result };
}
