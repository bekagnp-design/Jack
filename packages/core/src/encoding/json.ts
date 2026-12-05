// FROZEN CONTRACT + IMPLEMENTATION (scaffold). JSON wire format.
//
// The JSON shape of every type is the TS shape with:
//   bigint     -> decimal string ("1000000000")
//   Uint8Array -> lowercase hex string
//   Map        -> NOT allowed on the wire (RPC uses view types without Maps)
// Absent optional fields stay absent. Typed, validating parsers (JSON -> TS) live in
// src/validate (parseSignedTx, parseBlock, ...), owned by the core-chain agent.
import { toHex } from '../bytes.js';
import { ValidationError } from '../errors.js';

/** Type-level JSON mapping of T (bigint -> string, Uint8Array -> string). */
export type Jsonify<T> = T extends bigint
  ? string
  : T extends Uint8Array
    ? string
    : T extends string | number | boolean | null
      ? T
      : T extends Map<unknown, unknown>
        ? never
        : T extends readonly (infer U)[]
          ? Jsonify<U>[]
          : T extends object
            ? { [K in keyof T]: Jsonify<T[K]> }
            : never;

export type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };

/** Convert a value to its JSON-safe wire form. Throws on Map/Set/function/non-finite numbers. */
export function toJson<T>(value: T): Jsonify<T> {
  return convert(value, 0) as Jsonify<T>;
}

function convert(v: unknown, depth: number): JsonValue {
  if (depth > 64) throw new ValidationError('json', 'too deep');
  if (v === null) return null;
  switch (typeof v) {
    case 'boolean':
    case 'string':
      return v;
    case 'number':
      if (!Number.isFinite(v)) throw new ValidationError('json', 'non-finite number');
      return v;
    case 'bigint':
      return v.toString(10);
    case 'object': {
      if (v instanceof Uint8Array) return toHex(v);
      if (v instanceof Map || v instanceof Set) throw new ValidationError('json', 'Map/Set not allowed on the wire');
      if (Array.isArray(v)) return v.map((x) => convert(x, depth + 1));
      const out: { [k: string]: JsonValue } = {};
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (val === undefined) continue;
        out[k] = convert(val, depth + 1);
      }
      return out;
    }
    default:
      throw new ValidationError('json', `cannot serialize ${typeof v}`);
  }
}

/** JSON.stringify(toJson(value)). */
export function stringifyJson(value: unknown): string {
  return JSON.stringify(convert(value, 0));
}

const AMOUNT_RE = /^(0|[1-9][0-9]{0,29})$/;

/** Strict non-negative decimal amount string -> bigint (max 30 digits). */
export function parseAmount(s: unknown, field = 'amount'): bigint {
  if (typeof s !== 'string' || !AMOUNT_RE.test(s)) throw new ValidationError(field, 'must be a non-negative decimal string');
  return BigInt(s);
}

/** Format base units as a decimal STE string, e.g. 1500000000n -> "1.5". Display only. */
export function formatSte(amount: bigint, maxDecimals = 9): string {
  const neg = amount < 0n;
  const a = neg ? -amount : amount;
  const whole = a / 1_000_000_000n;
  let frac = (a % 1_000_000_000n).toString().padStart(9, '0').slice(0, Math.max(0, Math.min(9, maxDecimals)));
  frac = frac.replace(/0+$/, '');
  return (neg ? '-' : '') + whole.toString() + (frac ? '.' + frac : '');
}

const STE_RE = /^(0|[1-9][0-9]{0,9})(\.[0-9]{1,9})?$/;

/** Parse a user-typed STE string ("12.5") into base units. Strict; throws ValidationError. */
export function parseSte(s: string, field = 'amount'): bigint {
  if (typeof s !== 'string' || !STE_RE.test(s)) throw new ValidationError(field, 'invalid STE amount');
  const [w, f = ''] = s.split('.');
  return BigInt(w as string) * 1_000_000_000n + BigInt((f + '000000000').slice(0, 9));
}
