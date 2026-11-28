// Original parody meme-coin catalogue + default liveries. Pure data, shared by sim (bot
// liveries), render (logo drawing) and UI (garage). All names/logos are invented; do not
// add real coin names or logos.

/**
 * @typedef {Object} Coin
 * @property {string} id        livery.coin value
 * @property {string} ticker    text shown on stickers/banners
 * @property {string} name
 * @property {string} color     primary colour (CSS hex)
 * @property {string} accent    secondary colour
 * @property {string} glyph     hint for the procedural logo painter:
 *   'frog' | 'dog' | 'cat-moon' | 'flame' | 'diamond-hands' | 'moon' | 'frog-crown' | 'rocket'
 */

/** @type {Coin[]} */
export const COINS = [
  { id: 'PEPU', ticker: '$PEPU', name: 'Pepu', color: '#3fbf4a', accent: '#1d5e24', glyph: 'frog' },
  { id: 'DOGO', ticker: '$DOGO', name: 'Dogo', color: '#f2b233', accent: '#7a4e0f', glyph: 'dog' },
  { id: 'MOONCAT', ticker: '$MCAT', name: 'MoonCat', color: '#8a5cf6', accent: '#f5e663', glyph: 'cat-moon' },
  { id: 'BURNZ', ticker: '$BURNZ', name: 'Burnz', color: '#ff5a1f', accent: '#ffd23f', glyph: 'flame' },
  { id: 'HODLR', ticker: '$HODL', name: 'Hodlr', color: '#2fb8e0', accent: '#0b3a5c', glyph: 'diamond-hands' },
  { id: 'GMOON', ticker: '$GM', name: 'GoodMoon', color: '#f0f0f0', accent: '#2a2a3a', glyph: 'moon' },
  { id: 'FROGZ', ticker: '$FROGZ', name: 'Frog King', color: '#9be15d', accent: '#c99a2e', glyph: 'frog-crown' },
  { id: 'LAMBRO', ticker: '$LAMBRO', name: 'Lambro', color: '#e8304a', accent: '#111111', glyph: 'rocket' },
];

export const COIN_IDS = COINS.map((c) => c.id);

export function coinById(id) {
  return COINS.find((c) => c.id === id) || COINS[0];
}

/** Garage colour palette (kart body colours). */
export const KART_COLORS = [
  '#e8304a', '#ff7a1a', '#ffd23f', '#3fbf4a', '#2fb8e0', '#3a5cff', '#8a5cf6', '#ff5ab4',
  '#f0f0f0', '#222428',
];

/** Bot names + liveries (id 1..7). Deterministic, used by createRace. */
export const BOT_PROFILES = [
  { name: 'Nino', livery: { color: '#2fb8e0', coin: 'HODLR', number: 7 }, skill: 0.92 },
  { name: 'Levan', livery: { color: '#ffd23f', coin: 'DOGO', number: 11 }, skill: 0.88 },
  { name: 'Mari', livery: { color: '#8a5cf6', coin: 'MOONCAT', number: 3 }, skill: 0.85 },
  { name: 'Giorgi', livery: { color: '#ff7a1a', coin: 'BURNZ', number: 21 }, skill: 0.82 },
  { name: 'Ana', livery: { color: '#3fbf4a', coin: 'PEPU', number: 9 }, skill: 0.78 },
  { name: 'Dato', livery: { color: '#f0f0f0', coin: 'GMOON', number: 42 }, skill: 0.74 },
  { name: 'Tamar', livery: { color: '#ff5ab4', coin: 'FROGZ', number: 69 }, skill: 0.7 },
];

export const DEFAULT_PLAYER_LIVERY = { color: '#e8304a', coin: 'LAMBRO', number: 1 };
