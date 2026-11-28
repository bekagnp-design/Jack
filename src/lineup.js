// Race line-up (cosmetic): which hero + kart body each bot drives. Owned by INTEGRATION.
// Deterministic from the race seed and the player's pick, so a replay / retry with the same
// seed shows the same field. Purely visual: the sim never reads livery.character/body.
//
//   pickBotLineup(seed, playerSel, count=7) -> [{character, body, name}] (bot ids 1..count)
//   applyLineup(race, playerSel)            -> patches race.karts[1..] livery + name in place

import { CHARACTERS } from './render/characters.js';
import { KART_BODY_IDS } from './render/kart-bodies.js';

const HERO_IDS = CHARACTERS.map((c) => c.id);

function mulberry(seed) {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedNum(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) return seed >>> 0;
  let h = 0x811c9dc5;
  for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193);
  return h >>> 0;
}

function shuffled(list, rnd) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * @param {number|string} seed
 * @param {{character?:string, body?:string}} [playerSel]
 * @param {number} [count=7]
 */
export function pickBotLineup(seed, playerSel = {}, count = 7) {
  const rnd = mulberry(seedNum(seed) ^ 0x5eed1e);
  const heroes = shuffled(HERO_IDS.filter((id) => id !== playerSel.character), rnd);
  // the 7 bodies the player is not driving first, so the field shows every body
  const others = shuffled(KART_BODY_IDS.filter((id) => id !== playerSel.body), rnd);
  const bodies = others.length >= count ? others : others.concat(shuffled(KART_BODY_IDS, rnd));
  const out = [];
  for (let i = 0; i < count; i++) {
    const character = heroes[i % heroes.length];
    const hero = CHARACTERS.find((c) => c.id === character);
    out.push({ character, body: bodies[i % bodies.length], name: hero ? hero.name : character });
  }
  return out;
}

/** Give every bot of a freshly created race its hero, body and hero name (in place). */
export function applyLineup(race, playerSel = {}) {
  const bots = race.karts.filter((k) => !k.isPlayer);
  const lineup = pickBotLineup(race.seed, playerSel, bots.length);
  bots.forEach((k, i) => {
    const l = lineup[i];
    k.livery = { ...k.livery, character: l.character, body: l.body };
    k.name = l.name;
  });
  return race;
}
