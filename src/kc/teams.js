// KartCoin teams: the 20 meme-coin heroes of the kart game, each one a league team.
// Pure data (no three.js), safe for the light site bundle. Ticker / name / colour come from the
// game's coin catalogue (src/sim/liveries.js) so the site and the karts never disagree;
// `hero` is the hero id the game uses (the livery glyph), `cgId` the real CoinGecko coin id
// used for market data. Emojis are generic Unicode symbols, not coin logos.

import { COINS } from '../sim/liveries.js';

/** CoinGecko id + emoji per hero ticker. */
const EXTRA = {
  DOGE: { cgId: 'dogecoin', emoji: '🐕' },
  SHIB: { cgId: 'shiba-inu', emoji: '🦊' },
  PEPE: { cgId: 'pepe', emoji: '🐸' },
  BONK: { cgId: 'bonk', emoji: '🔨' },
  WIF: { cgId: 'dogwifcoin', emoji: '🧢' },
  FLOKI: { cgId: 'floki', emoji: '⚔️' },
  BRETT: { cgId: 'based-brett', emoji: '🔵' },
  POPCAT: { cgId: 'popcat', emoji: '🐱' },
  MOG: { cgId: 'mog-coin', emoji: '😎' },
  MEW: { cgId: 'cat-in-a-dogs-world', emoji: '😼' },
  TURBO: { cgId: 'turbo', emoji: '⚡' },
  FWOG: { cgId: 'fwog', emoji: '🪷' },
  NEIRO: { cgId: 'first-neiro-on-ethereum', emoji: '🐶' },
  PNUT: { cgId: 'peanut-the-squirrel', emoji: '🐿️' },
  MOODENG: { cgId: 'moo-deng', emoji: '🦛' },
  PENGU: { cgId: 'pudgy-penguins', emoji: '🐧' },
  GOAT: { cgId: 'goatseus-maximus', emoji: '🐐' },
  NOT: { cgId: 'notcoin', emoji: '💎' },
  DOGS: { cgId: 'dogs-2', emoji: '🐾' },
  FART: { cgId: 'fartcoin', emoji: '💨' },
};

/**
 * @typedef {Object} Team
 * @property {string} ticker  upper-case hero ticker (also the game's livery.coin id)
 * @property {string} name
 * @property {string} cgId    CoinGecko coin id
 * @property {string} emoji
 * @property {string} color   CSS hex (team colour)
 * @property {string} hero    game hero id (liveries glyph)
 */

/** @type {ReadonlyArray<Readonly<Team>>} */
export const TEAMS = Object.freeze(
  COINS.map((c) =>
    Object.freeze({
      ticker: c.ticker,
      name: c.name,
      cgId: EXTRA[c.ticker].cgId,
      emoji: EXTRA[c.ticker].emoji,
      color: c.color,
      hero: c.glyph,
    }),
  ),
);

const BY_TICKER = new Map(TEAMS.map((t) => [t.ticker, t]));
const BY_CG = new Map(TEAMS.map((t) => [t.cgId, t]));

/** Team by ticker, case-insensitive, leading "$" allowed. Unknown -> null. */
export function teamByTicker(t) {
  const key = String(t ?? '').trim().replace(/^\$/, '').toUpperCase();
  return BY_TICKER.get(key) || null;
}

/** Team by CoinGecko id. Unknown -> null. */
export function teamByCgId(id) {
  return BY_CG.get(String(id ?? '').trim().toLowerCase()) || null;
}
