// Hero skills (ROUND3.md section 4). Pure data + deterministic logic.
//
// Every hero owns ONE skill on its own button. It charges over time (SKILL_FULL points,
// 1 point per racing tick, faster at the back / while drifting / on overtakes) and is spent
// in one press. Six archetypes with identical numbers inside an archetype, so heroes stay
// fair; the 20 skills differ in name and visuals (render/skills-fx.js), not in strength.
//
//   BURST            3.0 s SUPER-boost (stronger thrust, 46 m/s cap, +40 % grip: corners on it)
//   SMASH  spin      8-tick wind-up, then karts within 4.5 m spin (skill hit)
//   SMASH  push      8-tick wind-up, then karts within 6.5 m are shoved away + slowed, enemy
//                    rockets / balls / bombs in range pop
//   GRAPPLE          tether to the kart ahead (6..45 m): self boost + pull, target slowed
//                    1.2 s; when the line lets go a 1.5 s super-boost slings the kart past
//   TRAP   skin      drops a trap behind (2.5 m, first kart to touch it spins) + 1 s boost
//   RAM    ram       1.6 s immune charge, karts touched (2.2 m) spin
//   RAM    bounce    jump over everything, slows karts around the landing spot
//   MAGNET           steals the held item of the nearest kart in 40 m (or rolls one) + boost
// Balance pass (round 3 integration): the weak ones were strengthened, the strong ones left
// alone; numbers in ROUND3.md 4.3 (balance table).
//
// Kart fields used: hero, skill, skillCharge (1/100 points), skillTicks, skillWindup,
// ramTicks, tetherTo, skillImmuneTicks, overtakeCd, bounceAir, _ramHit, _pp (previous place).
//
// DETERMINISM: no RNG except rollItem (state.rng) for a MAGNET with nobody to rob; karts are
// always visited in id order; distances with + - * / only.

import { cos, sin, q } from './math.js';
import { ITEM_COOLDOWN_TICKS } from './constants.js';
import { hitKart, rollItem, untouchable } from './items.js';
import { quantizeKart } from './kart.js';

/** The 20 hero ids, same order as render/characters.js CHARACTERS (a test asserts it). */
export const HERO_IDS = Object.freeze([
  'doge', 'shib', 'pepe', 'bonk', 'wif', 'floki', 'brett', 'popcat', 'mog', 'mew',
  'turbo', 'fwog', 'neiro', 'pnut', 'moodeng', 'pengu', 'goat', 'not', 'dogs', 'fart',
]);

/** Driver names (same as render/characters.js; bots are shown under their hero's name). */
export const HERO_NAMES = Object.freeze({
  doge: 'Biscuit', shib: 'Kenji', pepe: 'Lippo', bonk: 'Bonko', wif: 'Wiffy',
  floki: 'Bjorn Barkson', brett: 'Blu', popcat: 'Popper', mog: 'Mogsy', mew: 'Mewlet',
  turbo: 'Turbo Tad', fwog: 'Fwoggy', neiro: 'Mochi', pnut: 'Nutty', moodeng: 'Boing',
  pengu: 'Waddles', goat: 'Sir Gruff', not: 'Coinboy', dogs: 'Sketch', fart: 'Puff',
});

export const DEFAULT_HERO = 'doge';
const HERO_ALIASES = { frogo: 'pepe' };

/** Normalise any livery.character value to a known hero id ('doge' when unknown). */
export function heroOf(id) {
  if (HERO_ALIASES[id]) return HERO_ALIASES[id];
  return HERO_IDS.includes(id) ? id : DEFAULT_HERO;
}

// ---- charge ----------------------------------------------------------------------------
export const SKILL_FULL = 1200; // charge points; 1 point per racing tick = 20 s
export const SKILL_START = 300; // every kart starts 25 % charged
export const SKILL_PLACE_BONUS = 0.04; // + per place behind the leader (last of 8: +28 %)
export const SKILL_DRIFT_BONUS = 2; // extra points per drifting tick
export const SKILL_OVERTAKE_BONUS = 150; // per position gained on track
export const SKILL_OVERTAKE_CD = 120; // ticks between two overtake bonuses of one kart
const FULL100 = SKILL_FULL * 100;

// ---- effects ---------------------------------------------------------------------------
export const SKILL_SPIN_TICKS = 48; // 0.8 s (half an item hit)
export const SKILL_HIT_SPEED = 0.6;
export const SKILL_IMMUNE_TICKS = 120; // no second skill hit for 2 s (no chain stuns)
export const BURST_TICKS = 180; // 3.0 s (round 3 balance pass: was 1.8 s at the item turbo's power)
export const BURST_SUPER = 180; // ... all of it as a skill super-boost (kart.js superForce / superTopSpeed)
export const SMASH_WINDUP = 8;
export const SMASH_TICKS = 24;
export const SMASH_SPIN_RADIUS = 4.5;
export const SMASH_PUSH_RADIUS = 6.5;
export const SMASH_PUSH_SPEED = 8; // m/s away from the user
export const SMASH_PUSH_SLOW = 60;
export const GRAPPLE_MIN_GAP = 6;
export const GRAPPLE_MAX_GAP = 45;
export const GRAPPLE_MAX_DIST = 50;
export const GRAPPLE_TICKS = 84;
export const GRAPPLE_SLOW = 72;
export const GRAPPLE_RELEASE = 3; // m: tether ends when this close
export const GRAPPLE_MISS_TICKS = 72;
export const GRAPPLE_RELEASE_BOOST = 90; // ticks of super-boost when the line lets go (slingshot past the target)
export const GRAPPLE_PULL_TOP = 36; // m/s: the line stops adding speed here (the driver brakes: no pull)
export const GRAPPLE_PULL_STOP = 8; // m: no extra pull this close (the boost still carries it)
export const GRAPPLE_PULL = 0.15; // m/s per tick along the nose while reeling in (9 m/s^2; tuned for balance)
export const TRAP_RADIUS = 2.5; // round 3 balance pass: was 2.0
export const TRAP_ARM_TICKS = 20;
export const TRAP_TTL = 720;
export const TRAP_OWNER_TICKS = 60;
export const TRAP_HIT_SPEED = 0.65; // was 0.75
export const TRAP_BOOST = 90; // self super-boost after the drop (balance pass: was a 30-tick boost)
export const TRAP_DROP_BACK = 2.4;
export const RAM_TICKS = 96;
export const RAM_BOOST = 60;
export const RAM_RADIUS = 2.2;
export const BOUNCE_VY = 4.95; // m/s: apex 1.25 m, ~60 ticks of airtime on flat ground
export const BOUNCE_MAX_TICKS = 150; // fail-safe when the ground falls away under the jump
export const BOUNCE_RADIUS = 3.5;
export const BOUNCE_SLOW = 60;
export const BOUNCE_HIT_SPEED = 0.7;
export const MAGNET_RADIUS = 40; // round 3 balance pass: was 30
export const MAGNET_TICKS = 30;
export const MAGNET_BOOST = 60; // "yoink dash": a normal boost after the steal / roll (balance pass)
export const MAGNET_SLOW = 60; // the robbed kart fumbles: slowTicks (balance pass)

export const ARCHETYPES = Object.freeze(['burst', 'smash', 'grapple', 'trap', 'ram', 'magnet']);

function def(id, hero, name, archetype, variant, icon, color) {
  return Object.freeze({ id, hero, name, archetype, variant, icon, color });
}

/** @type {Record<string, {id:string, hero:string, name:string, archetype:string, variant:string|null, icon:string, color:string}>} */
export const SKILLS = Object.freeze({
  much_wow: def('much_wow', 'doge', 'Much Wow', 'burst', null, 'burst', '#ff6b3d'),
  leg_day: def('leg_day', 'turbo', 'Leg Day Launch', 'burst', null, 'burst', '#ff3b3b'),
  zoomies: def('zoomies', 'neiro', 'Zoomies', 'burst', null, 'burst', '#ff8fab'),
  gas_gas: def('gas_gas', 'fart', 'Gas Gas Gas', 'burst', null, 'burst', '#6a3dff'),
  bonk_bat: def('bonk_bat', 'bonk', 'Bonk Bat', 'smash', 'spin', 'smash', '#c4823f'),
  headbutt: def('headbutt', 'goat', 'GOAT Headbutt', 'smash', 'spin', 'smash', '#ffc83d'),
  nut_cracker: def('nut_cracker', 'pnut', 'Nut Cracker', 'smash', 'spin', 'smash', '#e8c07a'),
  sonic_pop: def('sonic_pop', 'popcat', 'Sonic Pop', 'smash', 'push', 'pop', '#ff4d6d'),
  mog_stare: def('mog_stare', 'mog', 'Mog Stare', 'smash', 'push', 'pop', '#61f3ff'),
  tongue_grapple: def('tongue_grapple', 'pepe', 'Tongue Grapple', 'grapple', null, 'grapple', '#ff6f91'),
  sticky_lick: def('sticky_lick', 'fwog', 'Sticky Lick', 'grapple', null, 'grapple', '#ffb3c7'),
  yarn_hook: def('yarn_hook', 'mew', 'Yarn Hook', 'grapple', null, 'grapple', '#7cc7ff'),
  ice_slide: def('ice_slide', 'pengu', 'Ice Slide', 'trap', 'ice', 'trap', '#ff9f1c'),
  chill_puddle: def('chill_puddle', 'brett', 'Chill Puddle', 'trap', 'goo', 'trap', '#ff9f1c'),
  hat_trap: def('hat_trap', 'wif', 'Hat Trap', 'trap', 'hat', 'trap', '#ff8fc0'),
  viking_ram: def('viking_ram', 'floki', 'Viking Ram', 'ram', 'ram', 'ram', '#9aa3b5'),
  samurai_dash: def('samurai_dash', 'shib', 'Samurai Dash', 'ram', 'ram', 'ram', '#e23b3b'),
  boing: def('boing', 'moodeng', 'Boing Bounce', 'ram', 'bounce', 'bounce', '#ffd21f'),
  coin_magnet: def('coin_magnet', 'not', 'Coin Magnet', 'magnet', null, 'magnet', '#3a8bff'),
  fetch: def('fetch', 'dogs', 'Fetch!', 'magnet', null, 'magnet', '#38b6ff'),
});

/** hero id -> skill id */
export const HERO_SKILL = Object.freeze(Object.fromEntries(Object.values(SKILLS).map((s) => [s.hero, s.id])));

/** Skill definition of a hero (unknown hero -> doge's). */
export function skillOf(heroId) {
  return SKILLS[HERO_SKILL[heroOf(heroId)]];
}

/** 0..1 charge for HUD / snapshot. */
export function charge01(kart) {
  const c = (kart.skillCharge || 0) / FULL100;
  return c > 1 ? 1 : c < 0 ? 0 : c;
}

export function skillReady(kart) {
  return (kart.skillCharge || 0) >= FULL100;
}

/**
 * Add charge points (may be fractional down to 1/100). Pushes skill_ready on the tick the
 * meter fills.
 */
export function addCharge(state, kart, points) {
  if (kart.skillCharge >= FULL100) return;
  kart.skillCharge += Math.round(points * 100);
  if (kart.skillCharge >= FULL100) {
    kart.skillCharge = FULL100;
    state.events.push({ type: 'skill_ready', kartId: kart.id });
  }
}

/** May this kart charge right now? (race.step only calls chargeSkills while racing) */
function charging(k) {
  return !k.finished && !k.puppet && !(k.resetTicks > 0) && k.spinTicks === 0 && k.skillTicks === 0;
}

/**
 * Step 8 of the tick (after ranking): overtake bonus + passive charge for every kart.
 * @param {import('./race.js').RaceState} state
 */
export function chargeSkills(state) {
  const ks = state.karts;
  for (const k of ks) {
    if (!charging(k)) continue;
    // overtakes: karts that were ahead a tick ago and are behind now
    if (k.overtakeCd === 0 && k._pp > k.place) {
      let gained = 0;
      for (const o of ks) {
        if (o.id === k.id || o.finished || o.resetTicks > 0) continue;
        if (o._pp < k._pp && o.place > k.place) gained++;
      }
      if (gained > 0) {
        addCharge(state, k, SKILL_OVERTAKE_BONUS * gained);
        k.overtakeCd = SKILL_OVERTAKE_CD;
      }
    }
    // passive, in 1/100 points: 100 + 4 per place behind the leader (+ drift bonus)
    let c = 100 + Math.round(SKILL_PLACE_BONUS * 100) * (k.place - 1);
    if (k.drift) c += SKILL_DRIFT_BONUS * 100;
    addCharge(state, k, c / 100);
  }
  for (const k of ks) k._pp = k.place;
}

/** Can the skill fire on this tick? (MAGNET additionally needs an empty item slot.) */
export function canUseSkill(state, kart) {
  if (state.phase !== 'racing' || kart.finished || kart.puppet) return false;
  if (kart.skillCharge < FULL100 || kart.skillTicks > 0 || kart.skillWindup > 0) return false;
  if (kart.spinTicks > 0 || kart.resetTicks > 0) return false;
  const sk = SKILLS[kart.skill];
  if (!sk) return false;
  if (sk.archetype === 'magnet' && kart.item != null) return false;
  return true;
}

function dist2(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

/**
 * GRAPPLE target: nearest racing kart ahead with a track gap of 6..45 m and a straight
 * distance below 50 m. Returns its id or -1.
 */
export function grappleTarget(state, kart) {
  let best = -1;
  let bestD = GRAPPLE_MAX_DIST * GRAPPLE_MAX_DIST;
  for (const o of state.karts) {
    if (o.id === kart.id || o.finished || o.resetTicks > 0) continue;
    const gap = o.progress - kart.progress;
    if (gap < GRAPPLE_MIN_GAP || gap > GRAPPLE_MAX_GAP) continue;
    const d = dist2(o, kart);
    if (d < bestD) {
      bestD = d;
      best = o.id;
    }
  }
  return best;
}

/** MAGNET victim: nearest racing kart within 30 m that holds an item, or -1. */
export function magnetTarget(state, kart) {
  let best = -1;
  let bestD = MAGNET_RADIUS * MAGNET_RADIUS;
  for (const o of state.karts) {
    if (o.id === kart.id || o.item == null || untouchable(o)) continue;
    const d = dist2(o, kart);
    if (d <= bestD) {
      if (d === bestD && best >= 0) continue; // tie: lower id
      bestD = d;
      best = o.id;
    }
  }
  return best;
}

/**
 * Fire the kart's skill. Caller checks the input edge; this checks everything else.
 * A press that cannot fire costs nothing. Returns true when the skill fired.
 * @param {import('./race.js').RaceState} state
 * @param {import('./kart.js').Kart} kart
 */
export function useSkill(state, kart) {
  if (!canUseSkill(state, kart)) return false;
  const sk = SKILLS[kart.skill];
  kart.skillCharge = 0;
  kart._ramHit = 0;
  let targetId = -1;
  const boostEv = () => state.events.push({ type: 'boost', kartId: kart.id, cause: 'skill' });
  switch (sk.archetype) {
    case 'burst':
      kart.boostTicks = Math.max(kart.boostTicks, BURST_TICKS);
      kart.superTicks = Math.max(kart.superTicks || 0, BURST_SUPER);
      kart.skillTicks = BURST_TICKS;
      boostEv();
      break;
    case 'smash':
      kart.skillWindup = SMASH_WINDUP;
      kart.skillTicks = SMASH_TICKS;
      break;
    case 'grapple': {
      targetId = grappleTarget(state, kart);
      if (targetId >= 0) {
        const t = state.karts[targetId];
        kart.tetherTo = targetId;
        kart.skillTicks = GRAPPLE_TICKS;
        kart.boostTicks = Math.max(kart.boostTicks, GRAPPLE_TICKS);
        if (!untouchable(t)) {
          if (t.shieldTicks > 0) {
            t.shieldTicks = 0;
            state.events.push({ type: 'shield_block', kartId: t.id, cause: 'skill' });
          } else {
            t.slowTicks = Math.max(t.slowTicks, GRAPPLE_SLOW);
          }
        }
      } else {
        kart.skillTicks = GRAPPLE_MISS_TICKS;
        kart.boostTicks = Math.max(kart.boostTicks, GRAPPLE_MISS_TICKS);
        kart.superTicks = Math.max(kart.superTicks || 0, GRAPPLE_MISS_TICKS);
      }
      boostEv();
      break;
    }
    case 'trap': {
      const fx = cos(kart.heading);
      const fz = sin(kart.heading);
      const x = q(kart.x - fx * TRAP_DROP_BACK);
      const z = q(kart.z - fz * TRAP_DROP_BACK);
      // one trap per owner: a new one replaces the old
      state.items = state.items.filter((it) => !(it.type === 'trap' && it.owner === kart.id));
      const id = state.nextItemId++;
      state.items.push({
        id,
        type: 'trap',
        x,
        z,
        vx: 0,
        vz: 0,
        heading: q(kart.heading),
        owner: kart.id,
        targetId: -1,
        ttl: TRAP_TTL,
        armTicks: TRAP_ARM_TICKS,
        ownerTicks: TRAP_OWNER_TICKS,
        skin: sk.variant,
        skill: sk.id,
        trackIndex: kart.trackIndex,
        s: q(kart.s),
      });
      kart.boostTicks = Math.max(kart.boostTicks, TRAP_BOOST);
      kart.superTicks = Math.max(kart.superTicks || 0, TRAP_BOOST); // the slide away grips (balance pass)
      kart.skillTicks = TRAP_BOOST;
      state.events.push({ type: 'trap_drop', kartId: kart.id, x, z, skin: sk.variant, item: id });
      break;
    }
    case 'ram':
      if (sk.variant === 'bounce') {
        kart.onGround = false;
        kart.vy = kart.vy > BOUNCE_VY ? kart.vy : BOUNCE_VY;
        kart.bounceAir = true;
        kart.ramTicks = BOUNCE_MAX_TICKS;
        kart.skillTicks = BOUNCE_MAX_TICKS;
      } else {
        kart.ramTicks = RAM_TICKS;
        kart.skillTicks = RAM_TICKS;
        kart.boostTicks = Math.max(kart.boostTicks, RAM_BOOST);
        boostEv();
      }
      break;
    case 'magnet': {
      targetId = magnetTarget(state, kart);
      if (targetId >= 0) {
        const t = state.karts[targetId];
        if (t.shieldTicks > 0) {
          t.shieldTicks = 0;
          state.events.push({ type: 'shield_block', kartId: t.id, cause: 'skill' });
        } else {
          kart.item = t.item;
          t.item = null;
          t.slowTicks = Math.max(t.slowTicks, MAGNET_SLOW);
          kart.itemCooldown = MAGNET_TICKS;
          state.events.push({ type: 'skill_steal', kartId: kart.id, from: t.id, item: kart.item });
        }
      } else {
        kart.item = rollItem(state, kart);
        kart.itemCooldown = MAGNET_TICKS;
        state.events.push({ type: 'item_pickup', kartId: kart.id, item: kart.item, boxId: -1 });
      }
      kart.skillTicks = MAGNET_TICKS;
      kart.boostTicks = Math.max(kart.boostTicks, MAGNET_BOOST);
      state.events.push({ type: 'boost', kartId: kart.id, cause: 'skill' });
      break;
    }
    default:
      break;
  }
  state.events.push({
    type: 'skill_use',
    kartId: kart.id,
    skill: sk.id,
    hero: kart.hero,
    archetype: sk.archetype,
    variant: sk.variant,
    targetId,
  });
  return true;
}

/** Stop whatever the skill is doing (reset, forced end). Pushes skill_end if it was active. */
export function cancelSkill(state, kart) {
  const active = kart.skillTicks > 0;
  kart.skillTicks = 0;
  kart.skillWindup = 0;
  kart.ramTicks = 0;
  kart.tetherTo = -1;
  kart.bounceAir = false;
  if (active) state.events.push({ type: 'skill_end', kartId: kart.id, skill: kart.skill });
}

/** A landed skill hit: spin via hitKart + the skill_hit event. */
function skillHit(state, victim, by, sk) {
  if (!hitKart(state, victim, 'skill', by.id)) return false;
  state.events.push({ type: 'skill_hit', kartId: victim.id, by: by.id, skill: sk.id });
  return true;
}

function blockedByShield(state, k) {
  if (k.shieldTicks > 0) {
    k.shieldTicks = 0;
    state.events.push({ type: 'shield_block', kartId: k.id, cause: 'skill' });
    return true;
  }
  return false;
}

function addVel(k, dvx, dvz) {
  k.vx += dvx;
  k.vz += dvz;
  k.speed = k.vx * cos(k.heading) + k.vz * sin(k.heading);
  quantizeKart(k);
  k._ps = k.speed;
}

function smash(state, kart, sk) {
  const push = sk.variant === 'push';
  const r = push ? SMASH_PUSH_RADIUS : SMASH_SPIN_RADIUS;
  for (const o of state.karts) {
    if (o.id === kart.id || untouchable(o)) continue;
    const d2 = dist2(o, kart);
    if (d2 > r * r) continue;
    if (!push) {
      skillHit(state, o, kart, sk);
      continue;
    }
    if (blockedByShield(state, o)) continue;
    let nx;
    let nz;
    if (d2 < 1e-9) {
      nx = cos(kart.heading);
      nz = sin(kart.heading);
    } else {
      const d = Math.sqrt(d2);
      nx = (o.x - kart.x) / d;
      nz = (o.z - kart.z) / d;
    }
    const pushV = SMASH_PUSH_SPEED * (state.profile ? state.profile.speedScale : 1);
    addVel(o, nx * pushV, nz * pushV);
    o.slowTicks = Math.max(o.slowTicks, SMASH_PUSH_SLOW);
    state.events.push({ type: 'skill_hit', kartId: o.id, by: kart.id, skill: sk.id });
  }
  if (push) {
    // enemy projectiles in range pop (a bomb does not explode)
    const keep = [];
    for (const it of state.items) {
      const mine = it.owner === kart.id;
      const poppable = it.type === 'rocket' || it.type === 'ball' || it.type === 'bomb';
      if (!mine && poppable && dist2(it, kart) <= r * r) {
        state.events.push({ type: 'item_pop', item: it.id, x: it.x, z: it.z });
        continue;
      }
      keep.push(it);
    }
    state.items = keep;
  }
}

/**
 * GRAPPLE line released (reeled in, or its time ran out): a short super-boost slings the
 * kart past the slowed target. Called by stepSkills and by race.js when skillTicks ends.
 */
export function grappleRelease(state, kart) {
  kart.tetherTo = -1;
  // only a kart on the road pointing down the track (within ~60 degrees) is slung forward:
  // a release in the infield or facing the wrong way would rocket it the wrong way
  if (kart.surface !== 'road' && kart.surface !== 'kerb') return;
  const tr = state.track;
  const i = kart.trackIndex;
  if (tr?.tx && i >= 0 && cos(kart.heading) * tr.tx[i] + sin(kart.heading) * tr.tz[i] < 0.5) return;
  kart.boostTicks = Math.max(kart.boostTicks, GRAPPLE_RELEASE_BOOST);
  kart.superTicks = Math.max(kart.superTicks || 0, GRAPPLE_RELEASE_BOOST);
}

function endSoon(kart) {
  // race.step's timer pass (right after stepSkills) takes it to 0 and emits skill_end
  if (kart.skillTicks > 1) kart.skillTicks = 1;
}

/**
 * Step 6 of the tick: wind-ups, tether, ram contacts, bounce landing. Karts in id order.
 * @param {import('./race.js').RaceState} state
 */
export function stepSkills(state) {
  for (const k of state.karts) {
    if (k.puppet) continue;
    const sk = SKILLS[k.skill];
    if (!sk) continue;

    if (k.skillWindup > 0) {
      if (k.spinTicks > 0 || k.resetTicks > 0 || k.finished) k.skillWindup = 0; // fizzles
      else if (--k.skillWindup === 0) smash(state, k, sk);
    }

    if (k.tetherTo >= 0) {
      const t = state.karts[k.tetherTo];
      const d2 = t ? dist2(t, k) : 0;
      if (!t || t.finished || t.resetTicks > 0 || k.spinTicks > 0 || d2 < GRAPPLE_RELEASE * GRAPPLE_RELEASE) {
        // the line lets go: slingshot (a short super-boost) unless the kart is spinning or the
        // target vanished (reset / finish)
        if (t && !t.finished && t.resetTicks === 0 && k.spinTicks === 0) grappleRelease(state, k);
        else k.tetherTo = -1;
        endSoon(k);
      } else if (k.onGround && d2 > GRAPPLE_PULL_STOP * GRAPPLE_PULL_STOP && k.brake < 0.1 && k.speed < GRAPPLE_PULL_TOP * (state.profile ? state.profile.speedScale : 1)) {
        // the line reels the kart in along its own nose (pulling straight at the target
        // would drag it across the infield on every corner)
        const pull = GRAPPLE_PULL * (state.profile ? state.profile.speedScale : 1);
        addVel(k, cos(k.heading) * pull, sin(k.heading) * pull);
      }
    }

    if (k.bounceAir) {
      if (k.onGround) {
        // touchdown: splash slows everybody around
        k.bounceAir = false;
        k.ramTicks = 0;
        endSoon(k);
        state.events.push({ type: 'skill_land', kartId: k.id, x: k.x, z: k.z });
        for (const o of state.karts) {
          if (o.id === k.id || untouchable(o)) continue;
          if (dist2(o, k) > BOUNCE_RADIUS * BOUNCE_RADIUS) continue;
          if (blockedByShield(state, o)) continue;
          o.slowTicks = Math.max(o.slowTicks, BOUNCE_SLOW);
          o.speed = q(o.speed * BOUNCE_HIT_SPEED);
          o.vx = q(o.vx * BOUNCE_HIT_SPEED);
          o.vz = q(o.vz * BOUNCE_HIT_SPEED);
          o._ps = o.speed;
          state.events.push({ type: 'skill_hit', kartId: o.id, by: k.id, skill: sk.id });
        }
      }
    } else if (k.ramTicks > 0 && sk.variant === 'ram' && k.spinTicks === 0) {
      for (const o of state.karts) {
        if (o.id === k.id || untouchable(o)) continue;
        const bit = 1 << (o.id & 31);
        if (k._ramHit & bit) continue;
        if (dist2(o, k) > RAM_RADIUS * RAM_RADIUS) continue;
        if (skillHit(state, o, k, sk) || o.shieldTicks === 0) k._ramHit |= bit;
      }
    }
  }
}
