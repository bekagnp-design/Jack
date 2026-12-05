// FROZEN CONTRACT + IMPLEMENTATION (scaffold). Canonical binary encoding.
//
// One value has exactly one encoding; decode(encode(v)) == v; decode rejects every
// non-canonical input (unsorted/duplicate keys, non-minimal varints, trailing bytes).
//
// Tags:
//   0x00 null | 0x01 false | 0x02 true
//   0x03 number >= 0        varint(n)
//   0x04 number < 0         varint(-n)
//   0x05 bigint >= 0        varint(len) || big-endian magnitude (minimal; 0n = len 0)
//   0x06 bigint < 0         varint(len) || big-endian magnitude of -n (len >= 1)
//   0x07 string             varint(byteLen) || UTF-8
//   0x08 bytes (Uint8Array) varint(len) || raw
//   0x09 array              varint(count) || items
//   0x0a object             varint(count) || (varint(keyLen) || keyUTF8 || value)*  keys sorted bytewise, unique
// varint = unsigned LEB128, minimal, value <= Number.MAX_SAFE_INTEGER.
// Numbers must be safe integers (no floats, NaN, Infinity). -0 encodes as 0.
// Object values that are `undefined` are skipped (absent). Only plain objects are allowed
// (no Map/Set/Date/class instances): convert Maps to sorted arrays before encoding.
import { LIMITS } from '../constants.js';
import { compareBytes, utf8Decode, utf8Encode } from '../bytes.js';
import { EncodingError } from '../errors.js';

export type CanonicalValue =
  | null
  | boolean
  | number
  | bigint
  | string
  | Uint8Array
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue | undefined };

const T_NULL = 0x00;
const T_FALSE = 0x01;
const T_TRUE = 0x02;
const T_UINT = 0x03;
const T_NINT = 0x04;
const T_BIGPOS = 0x05;
const T_BIGNEG = 0x06;
const T_STR = 0x07;
const T_BYTES = 0x08;
const T_ARR = 0x09;
const T_OBJ = 0x0a;

class Writer {
  private buf = new Uint8Array(256);
  private len = 0;
  private ensure(n: number): void {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const nb = new Uint8Array(cap);
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
  }
  byte(b: number): void {
    this.ensure(1);
    this.buf[this.len++] = b;
  }
  bytes(b: Uint8Array): void {
    this.ensure(b.length);
    this.buf.set(b, this.len);
    this.len += b.length;
  }
  varint(n: number): void {
    if (!Number.isSafeInteger(n) || n < 0) throw new EncodingError('varint out of range');
    // Use division (not bit ops) to stay correct above 2^31.
    while (n >= 0x80) {
      this.byte((n % 0x80) | 0x80);
      n = Math.floor(n / 0x80);
    }
    this.byte(n);
  }
  result(): Uint8Array {
    return this.buf.slice(0, this.len);
  }
}

function bigintToBytes(n: bigint): Uint8Array {
  if (n === 0n) return new Uint8Array(0);
  let hex = n.toString(16);
  if (hex.length % 2) hex = '0' + hex;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function isPlainObject(v: object): boolean {
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function encodeInto(w: Writer, v: unknown, depth: number): void {
  if (depth > LIMITS.maxDecodeDepth) throw new EncodingError('max depth exceeded');
  if (v === null) return w.byte(T_NULL);
  switch (typeof v) {
    case 'boolean':
      return w.byte(v ? T_TRUE : T_FALSE);
    case 'number': {
      if (!Number.isSafeInteger(v)) throw new EncodingError(`not a safe integer: ${v}`);
      if (v >= 0) {
        w.byte(T_UINT);
        w.varint(v === 0 ? 0 : v);
      } else {
        w.byte(T_NINT);
        w.varint(-v);
      }
      return;
    }
    case 'bigint': {
      const neg = v < 0n;
      const mag = bigintToBytes(neg ? -v : v);
      w.byte(neg ? T_BIGNEG : T_BIGPOS);
      w.varint(mag.length);
      w.bytes(mag);
      return;
    }
    case 'string': {
      const b = utf8Encode(v);
      w.byte(T_STR);
      w.varint(b.length);
      w.bytes(b);
      return;
    }
    case 'object': {
      if (v instanceof Uint8Array) {
        w.byte(T_BYTES);
        w.varint(v.length);
        w.bytes(v);
        return;
      }
      if (Array.isArray(v)) {
        w.byte(T_ARR);
        w.varint(v.length);
        for (const item of v) {
          if (item === undefined) throw new EncodingError('undefined in array');
          encodeInto(w, item, depth + 1);
        }
        return;
      }
      if (!isPlainObject(v)) throw new EncodingError('only plain objects can be encoded (convert Maps first)');
      const entries: [Uint8Array, unknown][] = [];
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (val === undefined) continue;
        if (k === '__proto__') throw new EncodingError('forbidden key __proto__');
        entries.push([utf8Encode(k), val]);
      }
      entries.sort((a, b) => compareBytes(a[0], b[0]));
      w.byte(T_OBJ);
      w.varint(entries.length);
      for (const [k, val] of entries) {
        w.varint(k.length);
        w.bytes(k);
        encodeInto(w, val, depth + 1);
      }
      return;
    }
    default:
      throw new EncodingError(`cannot encode ${typeof v}`);
  }
}

/** Canonical encoding of `value`. Throws EncodingError on unsupported values. */
export function encode(value: unknown): Uint8Array {
  const w = new Writer();
  encodeInto(w, value, 0);
  return w.result();
}

class Reader {
  pos = 0;
  constructor(private readonly b: Uint8Array) {}
  get remaining(): number {
    return this.b.length - this.pos;
  }
  byte(): number {
    if (this.pos >= this.b.length) throw new EncodingError('unexpected end of input');
    return this.b[this.pos++] as number;
  }
  take(n: number): Uint8Array {
    if (n > this.remaining) throw new EncodingError('length exceeds input');
    const out = this.b.slice(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  varint(): number {
    let result = 0;
    let mul = 1;
    for (let i = 0; ; i++) {
      if (i >= 8) throw new EncodingError('varint too long');
      const byte = this.byte();
      result += (byte & 0x7f) * mul;
      if (!Number.isSafeInteger(result)) throw new EncodingError('varint overflow');
      if ((byte & 0x80) === 0) {
        if (i > 0 && byte === 0) throw new EncodingError('non-minimal varint');
        return result;
      }
      mul *= 0x80;
    }
  }
}

function decodeFrom(r: Reader, depth: number): CanonicalValue {
  if (depth > LIMITS.maxDecodeDepth) throw new EncodingError('max depth exceeded');
  const tag = r.byte();
  switch (tag) {
    case T_NULL:
      return null;
    case T_FALSE:
      return false;
    case T_TRUE:
      return true;
    case T_UINT:
      return r.varint();
    case T_NINT: {
      const n = r.varint();
      if (n === 0) throw new EncodingError('non-canonical negative zero');
      return -n;
    }
    case T_BIGPOS:
    case T_BIGNEG: {
      const len = r.varint();
      const mag = r.take(len);
      if (len > 0 && mag[0] === 0) throw new EncodingError('non-minimal bigint');
      if (tag === T_BIGNEG && len === 0) throw new EncodingError('non-canonical negative zero bigint');
      let n = 0n;
      for (const byte of mag) n = (n << 8n) | BigInt(byte);
      return tag === T_BIGNEG ? -n : n;
    }
    case T_STR: {
      const len = r.varint();
      return utf8Decode(r.take(len));
    }
    case T_BYTES: {
      const len = r.varint();
      return r.take(len);
    }
    case T_ARR: {
      const count = r.varint();
      if (count > r.remaining) throw new EncodingError('array count exceeds input');
      const out: CanonicalValue[] = [];
      for (let i = 0; i < count; i++) out.push(decodeFrom(r, depth + 1));
      return out;
    }
    case T_OBJ: {
      const count = r.varint();
      if (count > r.remaining) throw new EncodingError('object count exceeds input');
      const out: Record<string, CanonicalValue> = {};
      let prev: Uint8Array | null = null;
      for (let i = 0; i < count; i++) {
        const klen = r.varint();
        const kb = r.take(klen);
        if (prev !== null && compareBytes(prev, kb) >= 0) throw new EncodingError('object keys not sorted/unique');
        prev = kb;
        const key = utf8Decode(kb);
        if (key === '__proto__') throw new EncodingError('forbidden key __proto__');
        Object.defineProperty(out, key, { value: decodeFrom(r, depth + 1), enumerable: true, writable: true, configurable: true });
      }
      return out;
    }
    default:
      throw new EncodingError(`unknown tag 0x${tag.toString(16)}`);
  }
}

/** Strict canonical decode. Throws EncodingError on any non-canonical or trailing input. */
export function decode(bytes: Uint8Array): CanonicalValue {
  const r = new Reader(bytes);
  const v = decodeFrom(r, 0);
  if (r.remaining !== 0) throw new EncodingError('trailing bytes');
  return v;
}
