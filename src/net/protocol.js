// Wire format for online rooms (see NETCODE.md "Messages"). Pure functions, no DOM, so
// they run in Node tests. Every message is one Realtime broadcast whose JSON payload is an
// envelope {t: type, f: sender id, d: data}; the JSON text of the envelope must stay under
// MAX_MESSAGE_BYTES. Kart states are packed into bytes and base64url-encoded (17 bytes per
// kart record); race events are short JSON arrays of integers that ride along with the
// state messages.
//
// Kart identity on the wire is the GRID SLOT (0..7), identical on every client. World item
// ids on the wire are {o: owner slot, s: sequence number chosen by the owning client}.

import { ITEM_CODE } from '../sim/constants.js';

export const MAX_MESSAGE_BYTES = 200;

/** Message types (short: they are sent up to ~20 times a second). */
export const MSG = Object.freeze({
  STATE: 'st', // own kart state + piggybacked events: [packKartState, ...eventTuples]
  BOTS: 'bt', // host: bot states: string (packBotStates)
  EVENTS: 'ev', // overflow events only: [...eventTuples]
  RESULTS: 'rs', // host: final standings: encodeResults
  PING: 'pi', // clock sync request {to: host id, t0}
  PONG: 'po', // clock sync reply   {to: requester id, t0, th}
  GO: 'go', // host: race start {at, seed, track, laps, grid, hz}
  LOBBY: 'lb', // host: back to the lobby after a race {}
  BYE: 'by', // leaving on purpose (presence notices too, but slower) {}
});

/** Held item codes (3 bits in the kart record): same numbers as sim/constants.js ITEM_CODE. */
export const ITEM_CODES = ['', 'rocket', 'oil', 'turbo', 'shield', 'bomb', 'ball'];
for (let i = 1; i < ITEM_CODES.length; i++) if (ITEM_CODE[ITEM_CODES[i]] !== i) throw new Error('ITEM_CODE drift');
/** World / used item codes in FIRE events (held codes + trap). */
export const WORLD_CODES = [...ITEM_CODES, 'trap'];
/** Hit causes (HIT events). */
export const CAUSE_CODES = ['rocket', 'oil', 'bomb', 'ball', 'skill', 'trap'];
/** HIT kinds. */
export const HIT_KIND = Object.freeze({ HIT: 0, BLOCKED: 1, SLOWED: 2 });

const itemCode = (t) => Math.max(0, ITEM_CODES.indexOf(t || ''));

// ------------------------------------------------------------------ base64url
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64_INV = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64_INV[B64.charCodeAt(i)] = i;

/** @param {Uint8Array} bytes @returns {string} base64url without padding */
export function toB64(bytes) {
  let s = '';
  let i = 0;
  for (; i + 2 < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    s += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63] + B64[n & 63];
  }
  const r = bytes.length - i;
  if (r === 1) {
    const n = bytes[i] << 16;
    s += B64[n >> 18] + B64[(n >> 12) & 63];
  } else if (r === 2) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8);
    s += B64[n >> 18] + B64[(n >> 12) & 63] + B64[(n >> 6) & 63];
  }
  return s;
}

/** @param {string} s @returns {Uint8Array} (throws on bad input) */
export function fromB64(s) {
  if (typeof s !== 'string' || s.length % 4 === 1) throw new Error('bad base64');
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let o = 0;
  let acc = 0;
  let bits = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const v = c < 128 ? B64_INV[c] : -1;
    if (v < 0) throw new Error('bad base64');
    acc = ((acc << 6) | v) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >> bits) & 255;
    }
  }
  return out;
}

// ------------------------------------------------------------------ kart state
// Record layout (little endian), 17 bytes:
//   0 x i16 (1/32 m, +-1024 m) | 2 z i16 | 4 y i16 (1/100 m) | 6 heading u16 (2pi/65536)
//   8 speed i16 (1/100 m/s) | 10 steer i8 (1/127) | 11 slip i8 (1/100 rad)
//   12 progress u16 (1/4 m, offset -64 m: -64 .. 16319 m)
//   14 lap (bits 0-3, 0..15) + held item code (bits 4-6) u8
//   15 flags u8 (sim/puppet.js PF) | 16 flags2 u8 (PF2)
export const KART_RECORD_BYTES = 17;
const TAU = 6.283185307179586;
const XZ = 32;
const PROG = 4;
const PROG_OFF = 64;

const clampI = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function writeRec(dv, o, s) {
  dv.setInt16(o, clampI(Math.round(s.x * XZ), -32768, 32767), true);
  dv.setInt16(o + 2, clampI(Math.round(s.z * XZ), -32768, 32767), true);
  dv.setInt16(o + 4, clampI(Math.round((s.y || 0) * 100), -32768, 32767), true);
  let h = (s.heading || 0) % TAU;
  if (h < 0) h += TAU;
  dv.setUint16(o + 6, Math.round((h / TAU) * 65536) & 0xffff, true);
  dv.setInt16(o + 8, clampI(Math.round((s.speed || 0) * 100), -32768, 32767), true);
  dv.setInt8(o + 10, clampI(Math.round((s.steer || 0) * 127), -127, 127));
  dv.setInt8(o + 11, clampI(Math.round((s.slip || 0) * 100), -127, 127));
  dv.setUint16(o + 12, clampI(Math.round(((s.progress || 0) + PROG_OFF) * PROG), 0, 65535), true);
  dv.setUint8(o + 14, clampI(s.lap | 0, 0, 15) | (itemCode(s.item) << 4));
  dv.setUint8(o + 15, (s.flags | 0) & 255);
  dv.setUint8(o + 16, (s.flags2 | 0) & 255);
  return o + KART_RECORD_BYTES;
}

function readRec(dv, o) {
  let h = (dv.getUint16(o + 6, true) / 65536) * TAU;
  if (h >= Math.PI) h -= TAU; // sim convention: wrapAngle -> [-PI, PI)
  const li = dv.getUint8(o + 14);
  return {
    x: dv.getInt16(o, true) / XZ,
    z: dv.getInt16(o + 2, true) / XZ,
    y: dv.getInt16(o + 4, true) / 100,
    heading: h,
    speed: dv.getInt16(o + 8, true) / 100,
    steer: dv.getInt8(o + 10) / 127,
    slip: dv.getInt8(o + 11) / 100,
    progress: dv.getUint16(o + 12, true) / PROG - PROG_OFF,
    lap: li & 15,
    item: ITEM_CODES[(li >> 4) & 7] || null,
    flags: dv.getUint8(o + 15),
    flags2: dv.getUint8(o + 16),
  };
}

/**
 * Own kart state. tick = sender's race tick (shared race clock, see NETCODE.md).
 * @param {number} tick
 * @param {{x,z,y,heading,speed,steer,slip,lap,progress,item,flags,flags2}} s
 * @returns {string} 26 characters
 */
export function packKartState(tick, s) {
  const b = new Uint8Array(2 + KART_RECORD_BYTES);
  const dv = new DataView(b.buffer);
  dv.setUint16(0, tick & 0xffff, true);
  writeRec(dv, 2, s);
  return toB64(b);
}

/** @returns {{tick:number, x,z,y,heading,speed,steer,slip,lap,progress,item,flags,flags2}|null} */
export function unpackKartState(str) {
  try {
    const b = fromB64(str);
    if (b.length !== 2 + KART_RECORD_BYTES) return null;
    const dv = new DataView(b.buffer);
    return { tick: dv.getUint16(0, true), ...readRec(dv, 2) };
  } catch {
    return null;
  }
}

/**
 * Host's bots (MSG.BOTS): one message for up to 8 slots. Header: tick u16 + slot mask u8,
 * then one record per set bit in slot order. 7 bots = 122 bytes = 163 characters.
 * @param {number} tick
 * @param {{slot:number, state:Object}[]} bots
 */
export function packBotStates(tick, bots) {
  const bySlot = new Map();
  for (const b of bots) if (b.slot >= 0 && b.slot < 8 && !bySlot.has(b.slot)) bySlot.set(b.slot, b);
  let mask = 0;
  for (const s of bySlot.keys()) mask |= 1 << s;
  const bytes = new Uint8Array(3 + bySlot.size * KART_RECORD_BYTES);
  const dv = new DataView(bytes.buffer);
  dv.setUint16(0, tick & 0xffff, true);
  dv.setUint8(2, mask);
  let o = 3;
  for (let s = 0; s < 8; s++) if (mask & (1 << s)) o = writeRec(dv, o, bySlot.get(s).state);
  return toB64(bytes);
}

/** @returns {{tick:number, bots:{slot:number, state:Object}[]}|null} */
export function unpackBotStates(str) {
  try {
    const b = fromB64(str);
    if (b.length < 3) return null;
    const dv = new DataView(b.buffer);
    const mask = dv.getUint8(2);
    const bots = [];
    let o = 3;
    for (let s = 0; s < 8; s++) {
      if (!(mask & (1 << s))) continue;
      if (o + KART_RECORD_BYTES > b.length) return null;
      bots.push({ slot: s, state: readRec(dv, o) });
      o += KART_RECORD_BYTES;
    }
    if (o !== b.length) return null;
    return { tick: dv.getUint16(0, true), bots };
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ events
// Tuple: [code, seq, age, ...fields]. seq = per-sender sequence (receivers drop repeats: a
// tuple is sent twice for loss tolerance), age = ticks between the event and the tick of
// the message that carries it (0..255).
export const EV = Object.freeze({ FIRE: 1, USE: 2, PICK: 3, HIT: 4, BOOM: 5, SKILL: 6, FINISH: 7 });
const EV_LEN = { 1: 13, 2: 5, 3: 5, 4: 9, 5: 7, 6: 5, 7: 6 };

const isInt = (v) => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) < 1e9;
const slotOk = (s) => s >= -1 && s < 8;
const mrad = (h) => Math.round((h || 0) * 1000);

/**
 * @param {Object} e  {kind:'fire'|'use'|'pick'|'hit'|'boom'|'skill'|'finish', seq, age, ...}
 *   fire   {slot, type:'rocket'|'oil'|'bomb'|'ball'|'trap', net (seq number), x, z, y,
 *           heading, speed, dir, target}
 *   use    {slot, type:'turbo'|'shield'}
 *   pick   {slot, box}
 *   hit    {victim, by, cause, hitKind (HIT_KIND), net: {o, s}|null}
 *   boom   {net: {o, s}, x, z}
 *   skill  {slot, target}
 *   finish {slot, finishTick, bestLapTicks}
 * @returns {number[]}
 */
export function encodeEvent(e) {
  const h = [0, e.seq | 0, clampI(e.age | 0, 0, 255)];
  switch (e.kind) {
    case 'fire':
      h[0] = EV.FIRE;
      return h.concat([
        e.slot,
        Math.max(0, WORLD_CODES.indexOf(e.type)),
        e.net | 0,
        Math.round((e.x || 0) * XZ),
        Math.round((e.z || 0) * XZ),
        mrad(e.heading),
        Math.round((e.speed || 0) * 10),
        e.dir === -1 ? -1 : 1,
        e.target ?? -1,
        Math.round((e.y || 0) * 10),
      ]);
    case 'use':
      h[0] = EV.USE;
      return h.concat([e.slot, Math.max(0, WORLD_CODES.indexOf(e.type))]);
    case 'pick':
      h[0] = EV.PICK;
      return h.concat([e.slot, e.box]);
    case 'hit':
      h[0] = EV.HIT;
      return h.concat([e.victim, e.by ?? -1, Math.max(0, CAUSE_CODES.indexOf(e.cause)), e.hitKind | 0, e.net ? e.net.o : -1, e.net ? e.net.s : -1]);
    case 'boom':
      h[0] = EV.BOOM;
      return h.concat([e.net.o, e.net.s, Math.round(e.x * XZ), Math.round(e.z * XZ)]);
    case 'skill':
      h[0] = EV.SKILL;
      return h.concat([e.slot, e.target ?? -1]);
    case 'finish':
      h[0] = EV.FINISH;
      return h.concat([e.slot, e.finishTick, e.bestLapTicks ?? -1]);
    default:
      throw new Error(`unknown event kind ${e.kind}`);
  }
}

/** Inverse of encodeEvent; null for anything malformed (network input is untrusted). */
export function decodeEvent(d) {
  if (!Array.isArray(d) || d.length < 3 || !d.every(isInt)) return null;
  const code = d[0];
  if (EV_LEN[code] !== d.length) return null;
  const base = { seq: d[1], age: clampI(d[2], 0, 255) };
  switch (code) {
    case EV.FIRE: {
      const type = WORLD_CODES[d[4]];
      if (!slotOk(d[3]) || d[3] < 0 || !['rocket', 'oil', 'bomb', 'ball', 'trap'].includes(type) || !slotOk(d[11])) return null;
      return {
        kind: 'fire', ...base, slot: d[3], type, net: d[5], x: d[6] / XZ, z: d[7] / XZ,
        heading: d[8] / 1000, speed: d[9] / 10, dir: d[10] === -1 ? -1 : 1, target: d[11], y: d[12] / 10,
      };
    }
    case EV.USE: {
      const type = WORLD_CODES[d[4]];
      if (!slotOk(d[3]) || d[3] < 0 || (type !== 'turbo' && type !== 'shield')) return null;
      return { kind: 'use', ...base, slot: d[3], type };
    }
    case EV.PICK:
      if (!slotOk(d[3]) || d[3] < 0 || d[4] < 0 || d[4] > 255) return null;
      return { kind: 'pick', ...base, slot: d[3], box: d[4] };
    case EV.HIT:
      if (!slotOk(d[3]) || d[3] < 0 || !slotOk(d[4]) || !CAUSE_CODES[d[5]] || d[6] < 0 || d[6] > 2) return null;
      return { kind: 'hit', ...base, victim: d[3], by: d[4], cause: CAUSE_CODES[d[5]], hitKind: d[6], net: d[7] >= 0 ? { o: d[7], s: d[8] } : null };
    case EV.BOOM:
      if (!slotOk(d[3]) || d[3] < 0) return null;
      return { kind: 'boom', ...base, net: { o: d[3], s: d[4] }, x: d[5] / XZ, z: d[6] / XZ };
    case EV.SKILL:
      if (!slotOk(d[3]) || d[3] < 0 || !slotOk(d[4])) return null;
      return { kind: 'skill', ...base, slot: d[3], target: d[4] };
    case EV.FINISH:
      if (!slotOk(d[3]) || d[3] < 0 || d[4] < 0) return null;
      return { kind: 'finish', ...base, slot: d[3], finishTick: d[4], bestLapTicks: d[5] };
    default:
      return null;
  }
}

/** Kart state message payload (MSG.STATE): [stateString, ...eventTuples]. */
export function encodeStateMsg(stateStr, events = []) {
  return [stateStr, ...events];
}
/** @returns {{state:Object, events:Object[]}|null} */
export function decodeStateMsg(d) {
  if (!Array.isArray(d) || d.length < 1 || d.length > 12 || typeof d[0] !== 'string') return null;
  const state = unpackKartState(d[0]);
  if (!state) return null;
  return { state, events: decodeEventList(d.slice(1)) };
}
/** Events list (MSG.EVENTS payload, or the tail of a state message); bad tuples skipped. */
export function decodeEventList(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const t of list.slice(0, 12)) {
    const e = decodeEvent(t);
    if (e) out.push(e);
  }
  return out;
}

/**
 * Host's final standings (MSG.RESULTS), in rank order:
 * [[slot, finishTick, bestLapTicks, estimated 0|1], ...], plus the race end tick last.
 */
export function encodeResults(rows, endTick = 0) {
  return [...rows.map((r) => [r.slot, r.finishTick, r.bestLapTicks ?? -1, r.estimated ? 1 : 0]), endTick | 0];
}
export function decodeResults(d) {
  if (!Array.isArray(d) || d.length < 2 || d.length > 9) return null;
  const end = d[d.length - 1];
  if (!isInt(end)) return null;
  const rows = d.slice(0, -1);
  if (!rows.every((r) => Array.isArray(r) && r.length === 4 && r.every(isInt) && r[0] >= 0 && r[0] < 8)) return null;
  if (new Set(rows.map((r) => r[0])).size !== rows.length) return null;
  return { endTick: end, rows: rows.map((r) => ({ slot: r[0], finishTick: r[1], bestLapTicks: r[2], estimated: r[3] === 1 })) };
}

// ------------------------------------------------------------------ envelope
/** @returns {{t:string, f:string, d:any}} */
export function envelope(type, from, data) {
  return data === undefined ? { t: type, f: from } : { t: type, f: from, d: data };
}

/** Validate an incoming envelope (anything from the network is untrusted). */
export function readEnvelope(m) {
  if (!m || typeof m !== 'object' || typeof m.t !== 'string' || typeof m.f !== 'string') return null;
  if (m.t.length > 8 || m.f.length > 16) return null;
  return m;
}

/** JSON size in bytes of the envelope as sent (UTF-8). */
export function messageBytes(type, from, data) {
  const s = JSON.stringify(envelope(type, from, data));
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xdc00 ? (i++, 4) : 3;
  }
  return n;
}
