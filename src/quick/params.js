// KartCoin quick race: URL parameters, team -> hero livery, race options, coins counter,
// share link. Pure (no DOM), importable in Node (tests/quick.test.js).
//
//   parseQuickParams(search)  -> {quick, team, daily, fromSite, track, lang}
//   teamHero(ticker)          -> hero record from the 20 heroes, or null
//   teamLivery(team, saved)   -> full livery {character, body, color, coin, number}
//   quickRaceOptions(p, {now, random}) -> {seed, trackId, laps, daily, key}
//   createCoinCounter(pid)    -> {event(e), count}  (item boxes + hits on rivals)
//   shareLink(base, p)        -> absolute race.html?quick=1&daily=1&team=... link

import { CHARACTERS } from '../render/characters.js';
import { COINS } from '../sim/liveries.js';
import { QUICK_LAPS } from '../sim/constants.js';
import { DAILY_TRACKS, dailyKey, dailySeed, dailyTrack } from '../kc/daily.js';

/** A nice kart body per hero (the hero's flavour: DOGE to the moon, PEPE in a pond tub...). */
export const TEAM_BODY = Object.freeze({
  doge: 'rocket', shib: 'classic', pepe: 'bathtub', bonk: 'barrel', wif: 'sofa',
  floki: 'classic', brett: 'sofa', popcat: 'cart', mog: 'chair', mew: 'cart',
  turbo: 'rocket', fwog: 'banana', neiro: 'banana', pnut: 'barrel', moodeng: 'bathtub',
  pengu: 'classic', goat: 'chair', not: 'barrel', dogs: 'cart', fart: 'rocket',
});
export const DEFAULT_TEAM = 'PEPE';

const TICKER_RE = /^[A-Z0-9]{2,10}$/;

/** Normalise a ticker-ish string ('pepe', '$PEPE ') -> 'PEPE', or '' when unusable. */
export function normalizeTicker(t) {
  const s = String(t ?? '').trim().replace(/^\$/, '').toUpperCase();
  return TICKER_RE.test(s) ? s : '';
}

/** Hero of a team ticker ('PEPE' -> pepe), or null for an unknown team. */
export function teamHero(ticker) {
  const t = normalizeTicker(ticker);
  return (t && CHARACTERS.find((c) => c.ticker === t)) || null;
}

/** The team's coin record (sticker colour), or null. */
export function teamCoin(ticker) {
  const t = normalizeTicker(ticker);
  return (t && COINS.find((c) => c.id === t)) || null;
}

/**
 * Query params of race.html. `quick` needs quick=1; everything else is optional.
 * @param {string} search location.search
 */
export function parseQuickParams(search = '') {
  let q;
  try {
    q = new URLSearchParams(search || '');
  } catch {
    q = new URLSearchParams('');
  }
  const on = (k) => ['1', 'true', 'yes'].includes(String(q.get(k) || '').toLowerCase());
  const team = normalizeTicker(q.get('team'));
  const track = q.get('track');
  const lang = q.get('lang');
  return {
    quick: on('quick'),
    team: teamHero(team) ? team : '',
    daily: on('daily'),
    fromSite: q.get('from') === 'site',
    track: DAILY_TRACKS.includes(track) ? track : null,
    lang: lang === 'ka' || lang === 'en' ? lang : null,
  };
}

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * The quick-race livery: the team's hero in its flavour kart, painted in the team colour with
 * the team's sticker. A saved garage livery for the SAME hero keeps the player's own body /
 * colour / number. Unknown team -> the saved hero (or PEPE).
 * @param {string} team ticker
 * @param {Object} [saved] the garage livery (be.livery), may be null
 */
export function teamLivery(team, saved = null) {
  const s = saved && typeof saved === 'object' ? saved : {};
  let hero = teamHero(team);
  if (!hero && typeof s.character === 'string') hero = CHARACTERS.find((c) => c.id === s.character) || null;
  if (!hero) hero = teamHero(DEFAULT_TEAM);
  const coin = teamCoin(hero.ticker);
  const own = s.character === hero.id;
  const number = Math.round(Number(s.number));
  return {
    character: hero.id,
    body: own && typeof s.body === 'string' && s.body ? s.body : TEAM_BODY[hero.id] || 'classic',
    color: own && HEX.test(s.color || '') ? s.color.toLowerCase() : (coin?.color || hero.colors.main).toLowerCase(),
    coin: coin ? coin.id : hero.ticker,
    number: number >= 1 && number <= 99 ? number : 1,
  };
}

/**
 * Race options of a quick race. Daily: today's UTC seed + track (the same race for everyone).
 * Otherwise a random seed on today's track (or ?track=).
 * @param {{daily?:boolean, track?:string|null}} p parseQuickParams()
 * @param {{now?:Date, random?:() => number}} [env]
 */
export function quickRaceOptions(p = {}, { now = new Date(), random = Math.random } = {}) {
  const key = dailyKey(now);
  if (p.daily) return { seed: dailySeed(key), trackId: dailyTrack(key), laps: QUICK_LAPS, daily: true, key };
  const seed = (Math.floor(random() * 0xffffffff) ^ (now.getTime() & 0x7fffffff)) >>> 0 || 1;
  return { seed, trackId: p.track || dailyTrack(key), laps: QUICK_LAPS, daily: false, key };
}

/** Race mode string sent to the league ('daily' | 'quick'). */
export const leagueMode = (opts) => (opts && opts.daily ? 'daily' : 'quick');

/**
 * "Coins" of the quick score: every item box the player picks up (+1) and every rival the
 * player knocks with an item or skill (+2). Fed with every sim event of the race.
 */
export function createCoinCounter(playerId = 0) {
  let count = 0;
  // every landed knock emits exactly one 'hit' (rocket, bomb, ball, skill, trap) or 'oil_spin'
  const hitTypes = new Set(['hit', 'oil_spin']);
  return {
    event(e) {
      if (!e) return;
      if (e.type === 'item_pickup' && e.kartId === playerId) count += 1;
      else if (hitTypes.has(e.type) && e.by === playerId && e.kartId !== playerId) count += 2;
    },
    get count() {
      return count;
    },
    reset() {
      count = 0;
    },
  };
}

/**
 * Share link to today's quick race for a team, next to the current page (race.html).
 * @param {string} href the current page URL (location.href)
 * @param {{team?:string, daily?:boolean}} p
 */
export function shareLink(href, { team = '', daily = true } = {}) {
  let u;
  try {
    u = new URL('race.html', href);
  } catch {
    u = new URL('https://example.invalid/race.html');
  }
  u.search = '';
  u.hash = '';
  u.searchParams.set('quick', '1');
  if (daily) u.searchParams.set('daily', '1');
  const t = normalizeTicker(team);
  if (t) u.searchParams.set('team', t);
  return u.toString();
}
