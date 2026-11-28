// Wire format for online rooms (see NETCODE.md "Messages"). Pure functions, no DOM, so
// they run in Node tests. Every message is one Realtime broadcast whose JSON payload is an
// envelope {t: type, f: sender id, d: data}; the JSON text of the envelope must stay under
// MAX_MESSAGE_BYTES. Kart states are packed into bytes and base64url-encoded (17 bytes per
// kart record); events are short JSON arrays (numbers only).
//
// Kart identity on the wire is the GRID SLOT (0..7), identical on every client. Item ids on
// the wire are {o: owner slot, s: owner's sequence number}.

export const MAX_MESSAGE_BYTES = 200;

/** Message types (short: they are sent ~20 times a second). */
export const MSG = Object.freeze({
  STATE: 'st', // own kart state, 15 Hz: string (packKartState)
  BOTS: 'bt', // host: bot states, 7.5 Hz: string (packBotStates)
  FIRE: 'fi', // item used: encodeFire
  HIT: 'hi', // victim's client: item hit / blocked: encodeHit
  BOOM: 'bm', // bomb exploded (contact) on some client: encodeBoom
  PICK: 'pk', // item box broken: encodePick
  FINISH: 'fn', // own kart finished: encodeFinish
  RESULTS: 'rs', // host: final standings: encodeResults
  PING: 'pi', // clock sync request {to: host id, t0}
  PONG: 'po', // clock sync reply   {to: requester id, t0, th}
  GO: 'go', // host: race start {at, seed, track, laps, grid}
  LOBBY: 'lb', // host: back to the lobby after a race {}
  BYE: 'by', // leaving on purpose (presence notices too, but slower) {}
});

export const ITEM_CODES = ['', 'rocket', 'oil', 'turbo', 'shield', 'bomb'];
export const CAUSE_CODES = ['rocket', 'oil', 'bomb'];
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
    acc = (acc << 6) | v;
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
//   x i16 (1/32 m, +-1024 m) | z i16 | y i16 (1/100 m) | heading u16 (2pi/65536)
//   speed i16 (1/100 m/s) | steer i8 (1/127) | slip i8 (1/100 rad)
//   progress i24 (1/16 m, +-524 km) | lap (bits 0-3, 0..15) + item code (bits 4-6) u8
//   flags u8 (sim/puppet.js PF)
export const KART_RECORD_BYTES = 17;
const TAU = 6.283185307179586;
const XZ = 32;
const PROG = 16;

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
  const p = clampI(Math.round((s.progress || 0) * PROG), -0x800000, 0x7fffff) & 0xffffff;
  dv.setUint8(o + 12, p & 255);
  dv.setUint8(o + 13, (p >> 8) & 255);
  dv.setUint8(o + 14, (p >> 16) & 255);
  dv.setUint8(o + 15, clampI(s.lap | 0, 0, 15) | (itemCode(s.item) << 4));
  dv.setUint8(o + 16, (s.flags | 0) & 255);
  return o + KART_RECORD_BYTES;
}

function readRec(dv, o) {
  let h = (dv.getUint16(o + 6, true) / 65536) * TAU;
  if (h >= Math.PI) h -= TAU; // sim convention: wrapAngle -> [-PI, PI)
  let p = dv.getUint8(o + 12) | (dv.getUint8(o + 13) << 8) | (dv.getUint8(o + 14) << 16);
  if (p & 0x800000) p -= 0x1000000;
  const li = dv.getUint8(o + 15);
  return {
    x: dv.getInt16(o, true) / XZ,
    z: dv.getInt16(o + 2, true) / XZ,
    y: dv.getInt16(o + 4, true) / 100,
    heading: h,
    speed: dv.getInt16(o + 8, true) / 100,
    steer: dv.getInt8(o + 10) / 127,
    slip: dv.getInt8(o + 11) / 100,
    progress: p / PROG,
    lap: li & 15,
    item: ITEM_CODES[(li >> 4) & 7] || null,
    flags: dv.getUint8(o + 16),
  };
}

/**
 * Own kart state (MSG.STATE). tick = sender's race tick (shared race clock, see NETCODE.md).
 * @param {number} tick
 * @param {{x,z,y,heading,speed,steer,slip,lap,progress,item,flags}} s
 * @returns {string} 26 characters
 */
export function packKartState(tick, s) {
  const b = new Uint8Array(2 + KART_RECORD_BYTES);
  const dv = new DataView(b.buffer);
  dv.setUint16(0, tick & 0xffff, true);
  writeRec(dv, 2, s);
  return toB64(b);
}

/** @returns {{tick:number, x,z,y,heading,speed,steer,slip,lap,progress,item,flags}|null} */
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
  const list = bots.filter((b) => b.slot >= 0 && b.slot < 8).sort((a, b) => a.slot - b.slot);
  let mask = 0;
  for (const b of list) mask |= 1 << b.slot;
  const uniq = [];
  for (let s = 0; s < 8; s++) if (mask & (1 << s)) uniq.push(list.find((b) => b.slot === s));
  const bytes = new Uint8Array(3 + uniq.length * KART_RECORD_BYTES);
  const dv = new DataView(bytes.buffer);
  dv.setUint16(0, tick & 0xffff, true);
  dv.setUint8(2, mask);
  let o = 3;
  for (const b of uniq) o = writeRec(dv, o, b.state);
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
const arr = (d, n) => Array.isArray(d) && d.length === n && d.every((v) => typeof v === 'number' && Number.isFinite(v));
const rad = (h) => Math.round(h * 1000);

/**
 * Item used (MSG.FIRE). Turbo / shield carry no world item (x/z/h 0).
 * @param {{slot, type, target, x, z, heading, speed, dir, seq, tick}} f
 * @returns {number[]} [slot, itemCode, target, x*32, z*32, heading*1000, speed*10, dir, seq, tick]
 */
export function encodeFire(f) {
  return [
    f.slot,
    itemCode(f.type),
    f.target ?? -1,
    Math.round((f.x || 0) * XZ),
    Math.round((f.z || 0) * XZ),
    rad(f.heading || 0),
    Math.round((f.speed || 0) * 10),
    f.dir === -1 ? -1 : 1,
    f.seq,
    f.tick,
  ];
}
export function decodeFire(d) {
  if (!arr(d, 10) || !ITEM_CODES[d[1]]) return null;
  return {
    slot: d[0],
    type: ITEM_CODES[d[1]],
    target: d[2],
    x: d[3] / XZ,
    z: d[4] / XZ,
    heading: d[5] / 1000,
    speed: d[6] / 10,
    dir: d[7] === -1 ? -1 : 1,
    seq: d[8],
    tick: d[9],
  };
}

/**
 * Hit decided by the victim's client (MSG.HIT).
 * @param {{victim, by, cause:'rocket'|'oil'|'bomb', blocked?:boolean, net?:{o,s}|null, tick}} h
 * @returns {number[]} [victim, by, causeCode, blocked, netOwner|-1, netSeq|-1, tick]
 */
export function encodeHit(h) {
  return [h.victim, h.by ?? -1, Math.max(0, CAUSE_CODES.indexOf(h.cause)), h.blocked ? 1 : 0, h.net ? h.net.o : -1, h.net ? h.net.s : -1, h.tick];
}
export function decodeHit(d) {
  if (!arr(d, 7) || !CAUSE_CODES[d[2]]) return null;
  return { victim: d[0], by: d[1], cause: CAUSE_CODES[d[2]], blocked: d[3] === 1, net: d[4] >= 0 ? { o: d[4], s: d[5] } : null, tick: d[6] };
}

/** Bomb exploded on contact (MSG.BOOM): [netOwner, netSeq, x*32, z*32, tick]. */
export function encodeBoom(b) {
  return [b.net.o, b.net.s, Math.round(b.x * XZ), Math.round(b.z * XZ), b.tick];
}
export function decodeBoom(d) {
  if (!arr(d, 5)) return null;
  return { net: { o: d[0], s: d[1] }, x: d[2] / XZ, z: d[3] / XZ, tick: d[4] };
}

/** Item box broken (MSG.PICK): [slot, boxId, tick]. */
export function encodePick(p) {
  return [p.slot, p.box, p.tick];
}
export function decodePick(d) {
  if (!arr(d, 3)) return null;
  return { slot: d[0], box: d[1], tick: d[2] };
}

/** Own finish (MSG.FINISH): [slot, finishTick, bestLapTicks]. */
export function encodeFinish(f) {
  return [f.slot, f.finishTick, f.bestLapTicks ?? -1];
}
export function decodeFinish(d) {
  if (!arr(d, 3)) return null;
  return { slot: d[0], finishTick: d[1], bestLapTicks: d[2] };
}

/** Host's final standings (MSG.RESULTS): [[slot, finishTick (-1 DNF), bestLapTicks], ...] by rank. */
export function encodeResults(rows) {
  return rows.map((r) => [r.slot, r.finishTick, r.bestLapTicks ?? -1]);
}
export function decodeResults(d) {
  if (!Array.isArray(d) || d.length > 8 || !d.every((r) => arr(r, 3))) return null;
  return d.map((r) => ({ slot: r[0], finishTick: r[1], bestLapTicks: r[2] }));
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

