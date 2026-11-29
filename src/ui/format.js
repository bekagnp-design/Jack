// Pure UI helpers (no DOM): time formatting, settings/livery sanitising, leaderboard stub,
// wrong-way detector, countdown label. Importable in Node for tests.

import { TICK_RATE, COUNTDOWN_TICKS } from '../sim/constants.js';
import { normalizeMode } from './realhud.js';
import { COINS, KART_COLORS, DEFAULT_PLAYER_LIVERY } from '../sim/liveries.js';

/** Garage colour choices: the first 8 kart colours. */
export const GARAGE_COLORS = KART_COLORS.slice(0, 8);

/** ticks -> "m:ss.cc" (or "--:--.--" for negative / invalid). */
export function formatTime(ticks) {
  if (!(ticks >= 0) || !Number.isFinite(ticks)) return '--:--.--';
  const cs = Math.floor((ticks * 100) / TICK_RATE + 1e-6);
  const m = Math.floor(cs / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

/** Race clock in ticks for a kart snapshot (0 before GO, frozen at the finish). */
export function raceClockTicks(snapTick, kart) {
  const end = kart && kart.finished && kart.finishTick >= 0 ? kart.finishTick : snapTick;
  return Math.max(0, end - COUNTDOWN_TICKS);
}

/** Race finish tick (absolute sim tick) -> race time ticks. */
export function finishToRaceTicks(finishTick) {
  return finishTick >= 0 ? Math.max(0, finishTick - COUNTDOWN_TICKS) : -1;
}

/** Countdown overlay label: '3' | '2' | '1' | null. */
export function countdownLabel(phase, countdownTicks) {
  if (phase !== 'countdown') return null;
  const n = Math.ceil(countdownTicks / TICK_RATE);
  return n >= 1 && n <= 3 ? String(n) : null;
}

export const DEFAULT_SETTINGS = Object.freeze({
  music: true,
  sfx: true,
  haptics: true,
  quality: 'medium',
  autoGas: false, // assist: the UI sends gas = !brake (ROUND3.md 6.6); an old `controls` value is ignored
  lang: null, // null = auto-detect
  mode: 'cartoon', // 'cartoon' | 'realistic' (REALISM.md 1.1; be.mode is the source of truth)
  telemetry: false, // realistic HUD: G-dot + grip bar (be.telemetry)
});

export function sanitizeSettings(s) {
  const o = { ...DEFAULT_SETTINGS };
  if (s && typeof s === 'object') {
    for (const k of ['music', 'sfx', 'haptics', 'autoGas']) if (typeof s[k] === 'boolean') o[k] = s[k];
    if (['low', 'medium', 'high'].includes(s.quality)) o.quality = s.quality;
    if (['ka', 'en'].includes(s.lang)) o.lang = s.lang;
    o.mode = normalizeMode(s.mode);
    if (typeof s.telemetry === 'boolean') o.telemetry = s.telemetry;
  }
  return o;
}

export function sanitizeLivery(l) {
  const o = { ...DEFAULT_PLAYER_LIVERY };
  if (l && typeof l === 'object') {
    if (typeof l.color === 'string' && /^#[0-9a-f]{6}$/i.test(l.color)) o.color = l.color.toLowerCase();
    if (COINS.some((c) => c.id === l.coin)) o.coin = l.coin;
    const n = Math.round(Number(l.number));
    if (n >= 1 && n <= 99) o.number = n;
  }
  return o;
}

/** Clamp/wrap a race number into 1..99. */
export function wrapNumber(n) {
  n = Math.round(n);
  return ((((n - 1) % 99) + 99) % 99) + 1;
}

const LB_NAMES = [
  'SatoshiSlide', 'GioDrift', 'MoonBoi', 'Nutsa_GG', 'PepuPilot', 'Kazbek', 'HodlHank',
  'DogoDasha', 'LambroLasha', 'Tamuna_X',
];

/**
 * Stub leaderboard (until the online one exists): fixed fake entries + the player's best.
 * @param {{bestTicks?:number, name?:string}} me
 * @returns {{name:string, ticks:number, isYou:boolean, rank:number}[]}
 */
export function leaderboardStub(me = {}) {
  const rows = LB_NAMES.map((name, i) => ({ name, ticks: 6900 + i * 233 + ((i * 97) % 61), isYou: false }));
  if (me.bestTicks > 0) rows.push({ name: me.name || 'You', ticks: me.bestTicks, isYou: true });
  rows.sort((a, b) => a.ticks - b.ticks || (a.isYou ? -1 : b.isYou ? 1 : 0));
  return rows.map((r, i) => ({ ...r, rank: i + 1 }));
}

/**
 * Wrong-way detector. Feed it once per HUD update; returns true while the warning should show.
 * Uses the heading against the track direction when `trackDot` is given (dot of the kart's
 * forward with the track tangent, -1..1), else falls back to the progress going backwards.
 */
export function createWrongWay({ holdTicks = 40 } = {}) {
  let bad = 0;
  let lastProgress = null;
  let lastTick = -1;
  return {
    update({ tick, speed, progress, trackDot, racing }) {
      if (!racing) {
        bad = 0;
        lastProgress = progress;
        lastTick = tick;
        return false;
      }
      const dtTicks = lastTick >= 0 ? Math.max(0, tick - lastTick) : 0;
      let wrong;
      if (trackDot != null) wrong = trackDot < -0.35 && Math.abs(speed) > 1.5;
      else wrong = lastProgress != null && progress < lastProgress - 0.02 * dtTicks && Math.abs(speed) > 1.5;
      lastProgress = progress;
      lastTick = tick;
      bad = wrong ? bad + dtTicks : Math.max(0, bad - 2 * dtTicks);
      if (bad > holdTicks * 2) bad = holdTicks * 2;
      return bad >= holdTicks;
    },
    reset() {
      bad = 0;
      lastProgress = null;
      lastTick = -1;
    },
  };
}
