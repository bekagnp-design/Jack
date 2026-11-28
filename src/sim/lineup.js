// Race line-up: which hero + kart body each bot drives. Pure and deterministic from the race
// seed and the player's pick (own mulberry stream, NOT state.rng, so it never shifts item
// rolls). Since round 3 the sim knows the hero (skills), so createRace applies this itself;
// src/lineup.js re-exports it for the client.
//
//   pickBotLineup(seed, playerSel, count=7) -> [{character, body, name}] (bot ids 1..count)

import { HERO_IDS, HERO_NAMES } from './skills.js';

/** Same ids / order as render/kart-bodies.js KART_BODY_IDS (a test asserts equality). */
export const KART_BODY_IDS = Object.freeze(['classic', 'rocket', 'bathtub', 'banana', 'barrel', 'cart', 'sofa', 'chair']);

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
    const t = a[i];
    a[i] = a[j];
    a[j] = t;
  }
  return a;
}

/**
 * @param {number|string} seed
 * @param {{character?:string, body?:string}} [playerSel]
 * @param {number} [count=7]
 * @returns {{character:string, body:string, name:string}[]}
 */
export function pickBotLineup(seed, playerSel = {}, count = 7) {
  const sel = playerSel || {};
  const rnd = mulberry(seedNum(seed) ^ 0x5eed1e);
  const heroes = shuffled(HERO_IDS.filter((id) => id !== sel.character), rnd);
  // the 7 bodies the player is not driving first, so the field shows every body
  const others = shuffled(KART_BODY_IDS.filter((id) => id !== sel.body), rnd);
  const bodies = others.length >= count ? others : others.concat(shuffled(KART_BODY_IDS, rnd));
  const out = [];
  for (let i = 0; i < count; i++) {
    const character = heroes[i % heroes.length];
    out.push({ character, body: bodies[i % bodies.length], name: HERO_NAMES[character] || character });
  }
  return out;
}
