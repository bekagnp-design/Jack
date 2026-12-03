// KartCoin daily race + quick-race score (SITE.md "Shared modules"). Owner: game agent.
// Pure functions, no imports: the site (index.html, no three.js) and the game both use it,
// and Node tests import it directly.
//
//   dailyKey(date = new Date())  -> 'YYYY-MM-DD' (UTC day: everybody shares the same daily race)
//   dailySeed(key)               -> uint32 race seed for that day (same for everyone)
//   dailyTrack(key)              -> 'lake' | 'moon' | 'city' (rotates the 3 tracks day by day)
//   dailyNumber(key)             -> 1-based day number since the KartCoin launch ("Meme Cup: day N")
//   msToNextDay(date = new Date()) -> ms until the next UTC midnight (daily race countdown)
//   quickScore({place, finishTicks, coins, laps}) -> integer 0..2000 (SCORE_MAX)
//   scoreParts(...)              -> {place, time, coins, total} (the breakdown on the result card)

/** Track ids in daily rotation order (must match src/sim/tracks/index.js ids). */
export const DAILY_TRACKS = Object.freeze(['lake', 'moon', 'city']);
/** First KartCoin daily race (day 1). */
export const DAILY_EPOCH = '2026-12-01';
export const SCORE_MAX = 2000;

const DAY_MS = 86400000;
const KEY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** UTC calendar day of `date` as 'YYYY-MM-DD'. Invalid dates fall back to now. */
export function dailyKey(date = new Date()) {
  let d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) d = new Date();
  return d.toISOString().slice(0, 10);
}

/** Whole UTC days since 1970-01-01 for a daily key (NaN for a malformed key). */
function dayIndex(key) {
  const m = KEY_RE.exec(String(key));
  if (!m) return NaN;
  return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / DAY_MS);
}

/** FNV-1a 32-bit + a final avalanche (murmur3 fmix32), so consecutive days look unrelated. */
function hash32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Race seed of a daily key: a stable uint32, never 0. */
export function dailySeed(key = dailyKey()) {
  return hash32(`kartcoin-daily:${key}`) || 0x9e3779b9;
}

/** Track id of a daily key: the 3 tracks in turn, one per UTC day. */
export function dailyTrack(key = dailyKey()) {
  const d = dayIndex(key);
  if (!Number.isFinite(d)) return DAILY_TRACKS[0];
  const n = DAILY_TRACKS.length;
  return DAILY_TRACKS[((d % n) + n) % n];
}

/** 1-based number of the daily race since DAILY_EPOCH (0 or less before the launch). */
export function dailyNumber(key = dailyKey()) {
  return dayIndex(key) - dayIndex(DAILY_EPOCH) + 1;
}

/** Milliseconds until the next UTC midnight (when the daily race changes). */
export function msToNextDay(date = new Date()) {
  const t = (date instanceof Date ? date : new Date(date)).getTime();
  if (!Number.isFinite(t)) return 0;
  return DAY_MS - (((t % DAY_MS) + DAY_MS) % DAY_MS);
}

// ---------------------------------------------------------------- score
/** Points for the finishing place 1..8 (max 1000). */
export const PLACE_POINTS = Object.freeze([1000, 850, 720, 600, 490, 390, 300, 220]);
/** Lap time (s) that earns the full / zero time bonus (1 lap is ~41-53 s for good bots). */
export const LAP_PAR_FAST = 38;
export const LAP_PAR_SLOW = 75;
export const TIME_POINTS = 800;
/** Coins: item boxes + hits on rivals during the race, 10 points each, max 20 count. */
export const COIN_POINTS = 10;
export const COIN_CAP = 20;

const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/**
 * Score breakdown of a quick race.
 * @param {{place:number, finishTicks:number, coins?:number, laps?:number}} r
 *   place: 1..8; finishTicks: race-clock ticks (60 Hz) from GO to the finish line, < 0 / missing = did not finish;
 *   coins: pickups + hits; laps: laps raced (default 1)
 */
export function scoreParts({ place, finishTicks, coins = 0, laps = 1 } = {}) {
  const p = Math.min(PLACE_POINTS.length, Math.max(1, Math.round(num(place, PLACE_POINTS.length))));
  const ft = num(finishTicks, -1);
  const finished = ft > 0;
  const placePts = finished ? PLACE_POINTS[p - 1] : Math.round(PLACE_POINTS[p - 1] / 2);
  let timePts = 0;
  if (finished) {
    const lapS = ft / 60 / Math.max(1, Math.round(num(laps, 1)));
    const f = (LAP_PAR_SLOW - lapS) / (LAP_PAR_SLOW - LAP_PAR_FAST);
    timePts = Math.round(TIME_POINTS * Math.min(1, Math.max(0, f)));
  }
  const coinPts = Math.min(COIN_CAP, Math.max(0, Math.floor(num(coins)))) * COIN_POINTS;
  const total = Math.min(SCORE_MAX, Math.max(0, placePts + timePts + coinPts));
  return { place: placePts, time: timePts, coins: coinPts, total };
}

/** Quick-race score: integer 0..SCORE_MAX (2000). */
export function quickScore(r) {
  return scoreParts(r).total;
}
