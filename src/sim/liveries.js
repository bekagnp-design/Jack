// Coin catalogue: 20 hero coins, each with an ORIGINAL emblem (see src/emblems.js; no official
// logos or mascot art). Pure data, shared by sim (bot liveries), render (decals, banners) and
// UI (garage). `glyph` selects the emblem symbol; `color` is the badge face, `accent` the dark
// rim / ticker ribbon colour. Ids are stable: the 8 older parody ids stay valid as aliases that
// resolve to a hero emblem (banners, bot liveries and saved garage selections keep working).

/**
 * @typedef {Object} Coin
 * @property {string} id        livery.coin value (the hero ticker, upper case)
 * @property {string} ticker    text shown on stickers/banners
 * @property {string} name
 * @property {string} color     badge face colour (CSS hex)
 * @property {string} accent    dark rim / ribbon colour
 * @property {string} glyph     emblem symbol key (src/emblems.js), the hero id
 */

/** @type {Coin[]} */
export const COINS = [
  { id: 'DOGE', ticker: 'DOGE', name: 'Doge', color: '#f2b233', accent: '#7a4a0a', glyph: 'doge' },
  { id: 'SHIB', ticker: 'SHIB', name: 'Shib', color: '#e8452a', accent: '#7a1a0c', glyph: 'shib' },
  { id: 'PEPE', ticker: 'PEPE', name: 'Pepe', color: '#3fae3a', accent: '#155a1c', glyph: 'pepe' },
  { id: 'BONK', ticker: 'BONK', name: 'Bonk', color: '#ff8a1f', accent: '#8a3a00', glyph: 'bonk' },
  { id: 'WIF', ticker: 'WIF', name: 'Wif', color: '#35c4b8', accent: '#0f5c5a', glyph: 'wif' },
  { id: 'FLOKI', ticker: 'FLOKI', name: 'Floki', color: '#5b7fd0', accent: '#1f2f6e', glyph: 'floki' },
  { id: 'BRETT', ticker: 'BRETT', name: 'Brett', color: '#4a8cf5', accent: '#17368f', glyph: 'brett' },
  { id: 'POPCAT', ticker: 'POPCAT', name: 'Popcat', color: '#ff7aa8', accent: '#a01a55', glyph: 'popcat' },
  { id: 'MOG', ticker: 'MOG', name: 'Mog', color: '#5a4aa8', accent: '#251a55', glyph: 'mog' },
  { id: 'MEW', ticker: 'MEW', name: 'Mew', color: '#d9b8ff', accent: '#6a3a9e', glyph: 'mew' },
  { id: 'TURBO', ticker: 'TURBO', name: 'Turbo', color: '#34365e', accent: '#15163a', glyph: 'turbo' },
  { id: 'FWOG', ticker: 'FWOG', name: 'Fwog', color: '#bdf08f', accent: '#3f7a22', glyph: 'fwog' },
  { id: 'NEIRO', ticker: 'NEIRO', name: 'Neiro', color: '#ffe3a8', accent: '#b4521e', glyph: 'neiro' },
  { id: 'PNUT', ticker: 'PNUT', name: 'Pnut', color: '#a85a2a', accent: '#4a2410', glyph: 'pnut' },
  { id: 'MOODENG', ticker: 'MOODENG', name: 'Moodeng', color: '#ffd21f', accent: '#8a5f00', glyph: 'moodeng' },
  { id: 'PENGU', ticker: 'PENGU', name: 'Pengu', color: '#9fdcff', accent: '#1a5f94', glyph: 'pengu' },
  { id: 'GOAT', ticker: 'GOAT', name: 'Goat', color: '#d6364e', accent: '#7a1128', glyph: 'goat' },
  { id: 'NOT', ticker: 'NOT', name: 'Not', color: '#3a46c8', accent: '#161c70', glyph: 'not' },
  { id: 'DOGS', ticker: 'DOGS', name: 'Dogs', color: '#38b6ff', accent: '#0d4f80', glyph: 'dogs' },
  { id: 'FART', ticker: 'FART', name: 'Fart', color: '#7a4dff', accent: '#321a8a', glyph: 'fart' },
];

/** Older parody coin ids (banner defs, bot liveries, saved selections) -> the hero emblem they now show. */
export const LEGACY_COIN_ALIAS = {
  LAMBRO: 'PEPE',
  HODLR: 'PENGU',
  DOGO: 'DOGE',
  MOONCAT: 'POPCAT',
  BURNZ: 'BONK',
  PEPU: 'FWOG',
  GMOON: 'MEW',
  FROGZ: 'GOAT',
};

/** Every valid livery.coin value (current + legacy aliases). */
export const COIN_IDS = [...COINS.map((c) => c.id), ...Object.keys(LEGACY_COIN_ALIAS)];

export function coinById(id) {
  const key = String(id ?? '');
  const hit = COINS.find((c) => c.id === key);
  if (hit) return hit;
  const alias = LEGACY_COIN_ALIAS[key];
  if (alias) return { ...COINS.find((c) => c.id === alias), id: key };
  const up = key.toUpperCase().replace(/^\$/, '');
  return COINS.find((c) => c.id === up) || COINS[0];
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
