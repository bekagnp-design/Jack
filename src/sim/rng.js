// Seeded deterministic PRNG (mulberry32). The ONLY source of randomness allowed in src/sim.
// Math.imul and >>> are exactly specified, so the sequence is identical in every engine.

/**
 * @typedef {Object} Rng
 * @property {() => number} next        float in [0, 1)
 * @property {(a:number, b:number) => number} range  float in [a, b)
 * @property {(n:number) => number} int  integer in [0, n)
 * @property {() => boolean} bool
 * @property {<T>(arr:T[]) => T} pick
 * @property {(salt:number) => Rng} fork  independent child stream (stable per salt)
 * @property {() => number} getState     current internal 32-bit state (for snapshots)
 * @property {(s:number) => void} setState
 */

/**
 * Hash a string or number into a 32-bit unsigned seed (FNV-1a for strings).
 * Safe integers map to themselves mod 2^32 (so uint32 seeds are used as-is); other numbers
 * (fractions, huge values, NaN/Infinity) are hashed via their canonical string form so e.g.
 * 1.25 does not silently collide with 1, nor 2^40 + 0.5 with 0.
 */
export function hashSeed(v) {
  if (typeof v === 'number' && Number.isSafeInteger(v) && Math.abs(v) <= 0xffffffff) return v >>> 0;
  let h = 0x811c9dc5;
  const s = String(v);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Create a mulberry32 generator.
 * @param {number|string} seed
 * @returns {Rng}
 */
export function createRng(seed) {
  let a = hashSeed(seed);
  const rng = {
    next() {
      a = (a + 0x6d2b79f5) | 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(lo, hi) {
      return lo + (hi - lo) * rng.next();
    },
    int(n) {
      return Math.floor(rng.next() * n);
    },
    bool() {
      return rng.next() < 0.5;
    },
    pick(arr) {
      return arr[Math.floor(rng.next() * arr.length)];
    },
    fork(salt) {
      return createRng((Math.imul(a ^ hashSeed(salt), 0x9e3779b1) ^ 0x5bd1e995) >>> 0);
    },
    getState() {
      return a >>> 0;
    },
    setState(s) {
      a = s | 0;
    },
  };
  return rng;
}

export default createRng;
