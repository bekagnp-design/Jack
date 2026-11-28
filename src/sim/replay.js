// Replay recording + verification. A race is fully defined by (seed, track id, player
// livery, input log). The server re-runs it headless (Node) and compares the result.
//
// Input log: one byte per RACING-or-COUNTDOWN tick, starting at tick 1:
//   bit0 = left, bit1 = right, bit2 = useItem, bit3 = lookBack (added later: logs written
//   before it never set bit3, so they decode with lookBack = false and replay unchanged).
// Encoded as a base64 string for transport (encodeLog/decodeLog).

import { createRace, step } from './race.js';
import { MAX_RACE_TICKS } from './constants.js';
import { TRACKS as TRACK_LIST } from './tracks/index.js';
import { buildTrack } from './track.js';

/** Track definitions by id (every registered track can be verified). */
export const TRACKS = Object.freeze(Object.fromEntries(TRACK_LIST.map((t) => [t.id, t])));

export function encodeInput(input) {
  return (input.left ? 1 : 0) | (input.right ? 2 : 0) | (input.useItem ? 4 : 0) | (input.lookBack ? 8 : 0);
}

export function decodeInput(b) {
  return { left: (b & 1) !== 0, right: (b & 2) !== 0, useItem: (b & 4) !== 0, lookBack: (b & 8) !== 0 };
}

/** Recorder used by the client during a race. */
export function createRecorder() {
  const bytes = [];
  return {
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
 * @param {{trackId?:string, track?:Object, player?:Object, botCount?:number, playerGridSlot?:number}} [opts]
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
  });
  let t = 0;
  const idle = { left: false, right: false, useItem: false, lookBack: false };
  while (state.phase !== 'finished' && state.tick < MAX_RACE_TICKS) {
    const input = t < log.length ? decodeInput(log[t]) : idle;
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
  const result = record(seed, inputLog, opts);
  if (!claimed) return { ok: true, result };
  if (claimed.hash && claimed.hash !== result.hash) return { ok: false, result, reason: 'hash mismatch' };
  if (claimed.playerFinishTick != null && claimed.playerFinishTick !== result.playerFinishTick)
    return { ok: false, result, reason: 'finish tick mismatch' };
  if (claimed.playerRank != null && claimed.playerRank !== result.playerRank)
    return { ok: false, result, reason: 'rank mismatch' };
  return { ok: true, result };
}
