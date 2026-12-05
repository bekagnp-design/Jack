// OWNER: core-chain agent. A tiny strict schema DSL used by the validate/ parsers.
//
// Every schema runs in one of two modes:
//   json = true   input is the JSON wire form (bigint as decimal string), output is the TS form
//   json = false  input is already the TS form (bigint as bigint), output is a fresh copy
// Objects are rebuilt key by key from an allow-list (unknown keys, `__proto__`, non-plain objects
// and accessors are rejected), so a parsed value never shares structure with untrusted input.
import { ValidationError } from '../errors.js';
import { isHex, utf8Encode } from '../bytes.js';
import { isValidAddress } from '../crypto/index.js';

export type Schema<T> = (v: unknown, path: string, json: boolean) => T;

const fail = (path: string, msg: string): never => {
  throw new ValidationError(path || '(root)', msg);
};

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

export function int(min: number, max: number = Number.MAX_SAFE_INTEGER): Schema<number> {
  return (v, path) => {
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) return fail(path, 'must be a safe integer');
    if (v < min || v > max) return fail(path, `must be in [${min}, ${max}]`);
    return v === 0 ? 0 : v; // normalize -0
  };
}

const AMOUNT_RE = /^(0|[1-9][0-9]{0,39})$/;

/** bigint amount in [min, max]; JSON: strict decimal string. */
export function amount(max: bigint, min = 0n): Schema<bigint> {
  return (v, path, json) => {
    let n: bigint;
    if (json) {
      if (typeof v !== 'string' || !AMOUNT_RE.test(v)) return fail(path, 'must be a non-negative decimal string');
      n = BigInt(v);
    } else {
      if (typeof v !== 'bigint') return fail(path, 'must be a bigint');
      n = v;
    }
    if (n < min || n > max) return fail(path, `must be in [${min}, ${max}]`);
    return n;
  };
}

export const bool: Schema<boolean> = (v, path) => (typeof v === 'boolean' ? v : fail(path, 'must be a boolean'));

/** String with a UTF-8 byte-length bound and optional regex. */
export function str(maxBytes: number, re?: RegExp, minBytes = 0): Schema<string> {
  return (v, path) => {
    if (typeof v !== 'string') return fail(path, 'must be a string');
    if (v.length > maxBytes) return fail(path, `longer than ${maxBytes} bytes`); // UTF-16 units <= UTF-8 bytes
    let bytes: number;
    try {
      bytes = utf8Encode(v).length;
    } catch {
      return fail(path, 'invalid unicode');
    }
    if (bytes > maxBytes || bytes < minBytes) return fail(path, `must be ${minBytes}..${maxBytes} UTF-8 bytes`);
    if (re && !re.test(v)) return fail(path, 'invalid format');
    return v;
  };
}

export function hex(bytes: number): Schema<string> {
  return (v, path) => (isHex(v, bytes) ? v : fail(path, `must be ${bytes}-byte lowercase hex`));
}

export const address: Schema<string> = (v, path) => (isValidAddress(v) ? v : fail(path, 'must be a valid ste1 address'));

export function oneOf<const T extends readonly (string | number)[]>(values: T): Schema<T[number]> {
  return (v, path) =>
    (values as readonly unknown[]).includes(v) ? (v as T[number]) : fail(path, `must be one of ${values.join(', ')}`);
}

export function nullable<T>(s: Schema<T>): Schema<T | null> {
  return (v, path, json) => (v === null ? null : s(v, path, json));
}

export function array<T>(item: Schema<T>, maxLen: number, minLen = 0): Schema<T[]> {
  return (v, path, json) => {
    if (!Array.isArray(v)) return fail(path, 'must be an array');
    if (v.length > maxLen || v.length < minLen) return fail(path, `length must be ${minLen}..${maxLen}`);
    const out: T[] = [];
    for (let i = 0; i < v.length; i++) {
      if (!Object.prototype.hasOwnProperty.call(v, i)) return fail(`${path}[${i}]`, 'hole in array');
      out.push(item(v[i], `${path}[${i}]`, json));
    }
    return out;
  };
}

type Shape = Record<string, Schema<unknown>>;
type Out<S extends Shape> = { [K in keyof S]: S[K] extends Schema<infer T> ? T : never };

/**
 * Exact-key object. `optional` keys may be absent (or `undefined` in TS mode); unknown keys are
 * rejected. `check` runs on the built object for cross-field rules.
 */
export function object<R extends Shape, O extends Shape = Record<never, never>>(
  required: R,
  optional?: O,
  check?: (o: Out<R> & Partial<Out<O>>, path: string) => void,
): Schema<Out<R> & Partial<Out<O>>> {
  return (v, path, json) => {
    if (!isPlainObject(v)) return fail(path, 'must be a plain object');
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v)) {
      if (!Object.prototype.hasOwnProperty.call(required, k) && !(optional && Object.prototype.hasOwnProperty.call(optional, k))) {
        return fail(path ? `${path}.${k}` : k, 'unknown field');
      }
      const d = Object.getOwnPropertyDescriptor(v, k);
      if (!d || !('value' in d)) return fail(path ? `${path}.${k}` : k, 'accessor properties are not allowed');
    }
    for (const k of Object.keys(required)) {
      const p = path ? `${path}.${k}` : k;
      if (!Object.prototype.hasOwnProperty.call(v, k)) return fail(p, 'missing');
      out[k] = (required[k] as Schema<unknown>)(v[k], p, json);
    }
    if (optional) {
      for (const k of Object.keys(optional)) {
        if (!Object.prototype.hasOwnProperty.call(v, k) || v[k] === undefined) continue;
        out[k] = (optional[k] as Schema<unknown>)(v[k], path ? `${path}.${k}` : k, json);
      }
    }
    const o = out as Out<R> & Partial<Out<O>>;
    if (check) check(o, path);
    return o;
  };
}

/** Discriminated union on `key` (each variant schema must include `key` itself). */
export function tagged<T>(key: string, variants: Record<string, Schema<unknown>>): Schema<T> {
  return (v, path, json) => {
    if (!isPlainObject(v)) return fail(path, 'must be a plain object');
    const tag = v[key];
    if (typeof tag !== 'string' || !Object.prototype.hasOwnProperty.call(variants, tag)) {
      return fail(path ? `${path}.${key}` : key, 'unknown variant');
    }
    return (variants[tag] as Schema<unknown>)(v, path, json) as T;
  };
}

export { fail as schemaFail };
