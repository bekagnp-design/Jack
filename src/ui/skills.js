// Hero skill metadata for the UI (ROUND3.md 4.3 / 4.4): which skill a hero has, its
// behaviour icon and the i18n keys of its name + one-line effect. Pure data (no DOM).
// The sim owns the rules in src/sim/skills.js; this table mirrors its ids so the UI works
// stand-alone (dev page, tests) and is checked against the sim table in tests/ui-hud.test.js.
//
//   UI_SKILLS            {skillId: {id, hero, name, archetype, variant, icon}}
//   HERO_SKILL_UI        {heroId: skillId}
//   skillForHero(heroId) -> skill record (unknown hero -> doge's)
//   skillById(id)        -> skill record | null
//   skillText(lang, s)   -> {name, desc}

import { t } from './i18n.js';

const row = (hero, id, name, archetype, variant, icon) => ({ id, hero, name, archetype, variant, icon });

const LIST = [
  row('doge', 'much_wow', 'Much Wow', 'burst', null, 'burst'),
  row('turbo', 'leg_day', 'Leg Day Launch', 'burst', null, 'burst'),
  row('neiro', 'zoomies', 'Zoomies', 'burst', null, 'burst'),
  row('fart', 'gas_gas', 'Gas Gas Gas', 'burst', null, 'burst'),
  row('bonk', 'bonk_bat', 'Bonk Bat', 'smash', 'spin', 'smash'),
  row('goat', 'headbutt', 'GOAT Headbutt', 'smash', 'spin', 'smash'),
  row('pnut', 'nut_cracker', 'Nut Cracker', 'smash', 'spin', 'smash'),
  row('popcat', 'sonic_pop', 'Sonic Pop', 'smash', 'push', 'pop'),
  row('mog', 'mog_stare', 'Mog Stare', 'smash', 'push', 'pop'),
  row('pepe', 'tongue_grapple', 'Tongue Grapple', 'grapple', null, 'grapple'),
  row('fwog', 'sticky_lick', 'Sticky Lick', 'grapple', null, 'grapple'),
  row('mew', 'yarn_hook', 'Yarn Hook', 'grapple', null, 'grapple'),
  row('pengu', 'ice_slide', 'Ice Slide', 'trap', 'ice', 'trap'),
  row('brett', 'chill_puddle', 'Chill Puddle', 'trap', 'goo', 'trap'),
  row('wif', 'hat_trap', 'Hat Trap', 'trap', 'hat', 'trap'),
  row('floki', 'viking_ram', 'Viking Ram', 'ram', 'ram', 'ram'),
  row('shib', 'samurai_dash', 'Samurai Dash', 'ram', 'ram', 'ram'),
  row('moodeng', 'boing', 'Boing Bounce', 'ram', 'bounce', 'bounce'),
  row('not', 'coin_magnet', 'Coin Magnet', 'magnet', null, 'magnet'),
  row('dogs', 'fetch', 'Fetch!', 'magnet', null, 'magnet'),
];

export const UI_SKILLS = Object.freeze(Object.fromEntries(LIST.map((s) => [s.id, Object.freeze(s)])));
export const HERO_SKILL_UI = Object.freeze(Object.fromEntries(LIST.map((s) => [s.hero, s.id])));
export const SKILL_BEHAVIOURS = Object.freeze(['burst', 'smash', 'pop', 'grapple', 'trap', 'ram', 'bounce', 'magnet']);

export function skillById(id) {
  return UI_SKILLS[id] || null;
}

export function skillForHero(heroId) {
  return UI_SKILLS[HERO_SKILL_UI[heroId]] || UI_SKILLS.much_wow;
}

/** i18n key of the one-line effect: skilldesc_<archetype>[_variant] (8 behaviours). */
export function skillDescKey(s) {
  if (s.archetype === 'smash') return 'skilldesc_smash_' + (s.variant === 'push' ? 'push' : 'spin');
  if (s.archetype === 'ram') return 'skilldesc_ram_' + (s.variant === 'bounce' ? 'bounce' : 'ram');
  return 'skilldesc_' + s.archetype;
}

export function skillText(lang, s) {
  return { name: t(lang, 'skill_' + s.id), desc: t(lang, skillDescKey(s)) };
}
