// Online puppets: karts that another client simulates (remote humans, and the host's bots
// on every non-host client). See NETCODE.md. Sim-only code (no DOM, no clocks), but the
// values written here come from the network, so a race with puppets is NOT replayable.
// Single-player races never call this module and stay bit-for-bit deterministic.
//
// Contract with race.step (race.js) when kart.puppet is truthy ('human' | 'bot'):
//   - no input / useItem / useSkill / stepKart / reset: the pose comes from setPuppetState
//     (called by the net layer BEFORE step, with an interpolated remote state)
//   - track projection still runs (s / lateral / trackIndex for rockets and the minimap),
//     checkpoints / laps do not: lap and progress are the reported values
//   - collisions: only the local kart is pushed (kart.js collidePuppet)
//   - items, boxes and skills never hit / give anything to a puppet locally; the owning
//     client decides and broadcasts, applyNetHit / applyNetPickup mirror it here
//   - a reported finish (setPuppetFinished) counts once and ranks by finishTick
//   - the local grace timer after the player finishes waits for unfinished human puppets
//     unless kart.puppetGone (disconnected)
//   - race.step's timer pass also counts the puppets' shield / spin / boost / skill timers
//
// After step the net layer calls stepPuppets(state): it pushes the events derived from the
// state stream (reset lift / drop / land, bounce landing) and applies the effects of remote
// SKILLS on LOCAL karts (smash wind-up, ram contacts, bounce splash): victims decide.

import { ITEM_TYPES } from './constants.js';
import { cos, q, sin, wrapAngle } from './math.js';
import { CHECKPOINT_COUNT } from './track.js';
import { quantizeKart } from './kart.js';
import { RESET_GHOST_TICKS, RESET_TOTAL_TICKS } from './reset.js';
import {
  BALL_ARM_TICKS,
  BALL_MAX,
  BALL_SPIN_TICKS,
  BALL_TTL,
  BOMB_FUSE,
  BOX_RESPAWN,
  HIT_SPIN,
  OIL_MAX,
  OIL_SPIN_TICKS,
  OIL_TTL,
  ROCKET_SPEED,
  ROCKET_TTL,
  SHIELD_DURATION,
  TURBO_DURATION,
  explode,
  hitKart,
  untouchable,
} from './items.js';
import {
  BOUNCE_HIT_SPEED,
  BOUNCE_MAX_TICKS,
  BOUNCE_RADIUS,
  BOUNCE_SLOW,
  BURST_TICKS,
  GRAPPLE_MISS_TICKS,
  GRAPPLE_SLOW,
  GRAPPLE_TICKS,
  MAGNET_TICKS,
  RAM_RADIUS,
  RAM_TICKS,
  SKILLS,
  SKILL_SPIN_TICKS,
  SMASH_PUSH_RADIUS,
  SMASH_PUSH_SLOW,
  SMASH_PUSH_SPEED,
  SMASH_SPIN_RADIUS,
  SMASH_TICKS,
  SMASH_WINDUP,
  TRAP_ARM_TICKS,
  TRAP_BOOST,
  TRAP_OWNER_TICKS,
  TRAP_TTL,
  heroOf,
  skillOf,
} from './skills.js';

/** Bit flags of the compact kart state, byte 1 (shared with src/net/protocol.js). */
export const PF = Object.freeze({
  FINISHED: 1,
  LOOK_BACK: 2,
  SHIELD: 4,
  SPIN: 8,
  BOOST: 16,
  AIR: 32, // not on the ground
  SLOW: 64,
  GAS: 128,
});

/** Byte 2: round 3 states (reset parachute, pedals, drift, RAM skills). */
export const PF2 = Object.freeze({
  RESET: 1, // hanging under the reset parachute (resetTicks > 0)
  GHOST: 2, // blinking after a reset (ghostTicks > 0)
  BRAKE: 4,
  REVERSE: 8,
  DRIFT_L: 16,
  DRIFT_R: 32,
  BOUNCE: 64, // bounce-skill jump in the air (bounceAir)
  RAM: 128, // ram / bounce skill active (ramTicks > 0)
});

const RESET_LAND_AT = 26; // reset.js timeline: touchdown when resetTicks reaches 26

/**
 * Turn a kart into a puppet. Keeps id / gridSlot; optional cosmetics (livery.character
 * sets the hero, and with it the skill).
 * @param {import('./race.js').RaceState} state
 * @param {number} kartId
 * @param {{kind?:'human'|'bot', name?:string, livery?:Object, botSkill?:number}} [opts]
 */
export function makePuppet(state, kartId, opts = {}) {
  const k = state.karts[kartId];
  if (!k) throw new Error(`no kart ${kartId}`);
  if (k.id === state.playerId) throw new Error('the local player cannot be a puppet');
  k.puppet = opts.kind === 'bot' ? 'bot' : 'human';
  k.puppetGone = false;
  k.bestLapTicks = -1;
  k._botSkill = opts.botSkill ?? (k.botSkill || 0.75);
  k.botSkill = 0;
  k._startDone = true;
  if (opts.name) k.name = opts.name;
  if (opts.livery) setKartLook(k, opts.livery);
  return k;
}

/** Apply cosmetics (and the hero / skill they imply) to any kart. */
export function setKartLook(k, livery) {
  k.livery = { ...k.livery, ...livery };
  k.hero = heroOf(k.livery.character);
  k.skill = skillOf(k.hero).id;
}

/**
 * Turn a puppet into a locally simulated bot (the host takes over a disconnected human, or
 * a new host takes over the bots). Rebuilds the checkpoint state from the reported lap / s.
 */
export function releasePuppet(state, kartId, botSkill) {
  const k = state.karts[kartId];
  if (!k || !k.puppet) return k;
  k.puppet = false;
  k.puppetGone = false;
  k.botSkill = botSkill ?? k._botSkill ?? 0.75;
  k.vy = 0;
  k._ps = k.speed;
  k._startDone = true;
  k.resetTicks = 0;
  k.skillWindup = 0;
  k.safeS = k.s;
  const cps = state.track.checkpoints;
  if (k.lap <= 0) k.lastCheckpoint = CHECKPOINT_COUNT - 1;
  else {
    let last = 0;
    for (let i = 0; i < cps.length; i++) if (cps[i] <= k.s) last = i;
    k.lastCheckpoint = last;
  }
  return k;
}

/**
 * Write a (remote, interpolated) pose into a puppet. Call before step(). Edges in the
 * flags (reset start, bounce landing) are queued and turned into events by stepPuppets.
 * @param {Object} k  puppet kart
 * @param {{x:number,z:number,y:number,heading:number,speed:number,steer?:number,slip?:number,
 *          lap:number,progress:number,item?:string|null,flags?:number,flags2?:number}} s
 */
export function setPuppetState(k, s) {
  const f = s.flags || 0;
  const f2 = s.flags2 || 0;
  const resetOn = !!(f2 & PF2.RESET);
  if (resetOn && !k._pReset) {
    // the record that first carries RESET already sits at the drop point (startReset
    // teleports at once): lift FX at the old place, parachute at the new one
    const reason = 'remote';
    (k._pev ||= []).push(
      { type: 'reset_start', kartId: k.id, reason, auto: false, fromX: k.x, fromY: k.y, fromZ: k.z, x: s.x, y: s.y, z: s.z },
      { type: 'reset_lift', kartId: k.id, reason, auto: false, x: k.x, y: k.y, z: k.z },
      { type: 'reset_drop', kartId: k.id, x: s.x, y: s.y, z: s.z },
    );
    k.resetTicks = RESET_TOTAL_TICKS;
  } else if (!resetOn && k.resetTicks > 0) {
    k.resetTicks = 0;
    k.ghostTicks = Math.max(k.ghostTicks || 0, 8);
  }
  k._pReset = resetOn;
  const bounce = !!(f2 & PF2.BOUNCE);
  if (!bounce && k.bounceAir) k._pLand = true;
  k.bounceAir = bounce;
  const ram = !!(f2 & PF2.RAM);
  if (ram && !(k.ramTicks > 0)) k._ramHit = 0;
  k.ramTicks = ram ? Math.max(k.ramTicks || 0, 8) : 0;

  k.x = q(s.x);
  k.z = q(s.z);
  k.y = q(s.y);
  k.heading = q(wrapAngle(s.heading));
  k.speed = q(s.speed);
  // velocity along the heading (slip ignored): enough for soft contacts and extrapolation
  k.vx = q(cos(k.heading) * k.speed);
  k.vz = q(sin(k.heading) * k.speed);
  k.steer = q(s.steer || 0);
  k.slip = q(s.slip || 0);
  k.gas = !!(f & PF.GAS);
  k.throttle = k.gas ? 1 : 0;
  k.brake = f2 & PF2.BRAKE ? 1 : 0;
  k.reverse = !!(f2 & PF2.REVERSE);
  const drift = f2 & PF2.DRIFT_L ? -1 : f2 & PF2.DRIFT_R ? 1 : 0;
  if (drift !== k.drift) k.driftTicks = 0;
  k.drift = drift;
  k.rpm = 2000 + Math.min(1, Math.abs(k.speed) / 30) * 6000;
  if (!k.finished) {
    k.lap = s.lap;
    k.progress = s.progress;
  }
  k.item = s.item || null;
  k.lookBack = !!(f & PF.LOOK_BACK);
  k.onGround = !(f & PF.AIR);
  // timers are display-only for puppets: keep them alive while the flag is set
  k.shieldTicks = f & PF.SHIELD ? Math.max(k.shieldTicks, 8) : 0;
  k.spinTicks = f & PF.SPIN ? Math.max(k.spinTicks, 8) : 0;
  k.boostTicks = f & PF.BOOST ? Math.max(k.boostTicks, 8) : 0;
  k.slowTicks = f & PF.SLOW ? Math.max(k.slowTicks, 8) : 0;
  k.ghostTicks = f2 & PF2.GHOST ? Math.max(k.ghostTicks || 0, 8) : k.resetTicks > 0 ? 0 : Math.min(k.ghostTicks || 0, 8);
}

/** Flags byte 1 of a local kart for the compact state (inverse of setPuppetState). */
export function kartFlags(k) {
  return (
    (k.finished ? PF.FINISHED : 0) |
    (k.lookBack ? PF.LOOK_BACK : 0) |
    (k.shieldTicks > 0 ? PF.SHIELD : 0) |
    (k.spinTicks > 0 ? PF.SPIN : 0) |
    (k.boostTicks > 0 ? PF.BOOST : 0) |
    (k.onGround === false ? PF.AIR : 0) |
    (k.slowTicks > 0 ? PF.SLOW : 0) |
    (k.gas || (k.throttle ?? 0) > 0.5 ? PF.GAS : 0)
  );
}

/** Flags byte 2 of a local kart. */
export function kartFlags2(k) {
  return (
    (k.resetTicks > 0 ? PF2.RESET : 0) |
    (k.ghostTicks > 0 ? PF2.GHOST : 0) |
    ((k.brake ?? 0) >= 0.5 ? PF2.BRAKE : 0) |
    (k.reverse ? PF2.REVERSE : 0) |
    (k.drift < 0 ? PF2.DRIFT_L : 0) |
    (k.drift > 0 ? PF2.DRIFT_R : 0) |
    (k.bounceAir ? PF2.BOUNCE : 0) |
    (k.ramTicks > 0 ? PF2.RAM : 0)
  );
}

/** A remote client reports that its kart finished (finishTick on the shared race clock). */
export function setPuppetFinished(state, k, finishTick, bestLapTicks = -1) {
  if (k.finished) return;
  k.finished = true;
  k.finishTick = finishTick;
  k.lap = state.laps;
  if (bestLapTicks > 0) k.bestLapTicks = bestLapTicks;
  // race.step counts it (finishedCount, 'finish' event) on its next tick
}

// ------------------------------------------------------------------ after step
function dist2(a, b) {
  const dx = a.x - b.x;
  const dz = a.z - b.z;
  return dx * dx + dz * dz;
}

function blockedByShield(state, o) {
  if (o.shieldTicks > 0) {
    o.shieldTicks = 0;
    state.events.push({ type: 'shield_block', kartId: o.id, cause: 'skill' });
    return true;
  }
  return false;
}

function skillHit(state, victim, by, sk) {
  if (!hitKart(state, victim, 'skill', by.id)) return false;
  state.events.push({ type: 'skill_hit', kartId: victim.id, by: by.id, skill: sk.id });
  return true;
}

/** Remote smash after its wind-up: affects LOCAL karts only (this client is the victim's). */
function puppetSmash(state, k, sk) {
  const push = sk.variant === 'push';
  const r = push ? SMASH_PUSH_RADIUS : SMASH_SPIN_RADIUS;
  for (const o of state.karts) {
    if (o.id === k.id || untouchable(o)) continue;
    const d2 = dist2(o, k);
    if (d2 > r * r) continue;
    if (!push) {
      skillHit(state, o, k, sk);
      continue;
    }
    if (blockedByShield(state, o)) continue;
    let nx = cos(k.heading);
    let nz = sin(k.heading);
    if (d2 >= 1e-9) {
      const d = Math.sqrt(d2);
      nx = (o.x - k.x) / d;
      nz = (o.z - k.z) / d;
    }
    const pushV = SMASH_PUSH_SPEED * (state.profile ? state.profile.speedScale : 1);
    o.vx += nx * pushV;
    o.vz += nz * pushV;
    o.speed = o.vx * cos(o.heading) + o.vz * sin(o.heading);
    quantizeKart(o);
    o._ps = o.speed;
    o.slowTicks = Math.max(o.slowTicks, SMASH_PUSH_SLOW);
    state.events.push({ type: 'skill_hit', kartId: o.id, by: k.id, skill: sk.id });
  }
  if (push) {
    // projectiles of others in range pop here too (each client pops its own copies)
    const keep = [];
    for (const it of state.items) {
      const poppable = it.type === 'rocket' || it.type === 'ball' || it.type === 'bomb';
      if (it.owner !== k.id && poppable && dist2(it, k) <= r * r) {
        state.events.push({ type: 'item_pop', item: it.id, x: it.x, z: it.z, remote: true });
        continue;
      }
      keep.push(it);
    }
    state.items = keep;
  }
}

/**
 * Call right after step(): events derived from puppet states, reset timers, and the
 * effects of remote skills on local karts. Pushes into state.events.
 * @param {import('./race.js').RaceState} state
 */
export function stepPuppets(state) {
  const racing = state.phase === 'racing';
  for (const k of state.karts) {
    if (!k.puppet) continue;
    if (k._pev) {
      for (const e of k._pev) state.events.push(e);
      k._pev = null;
    }
    if (k.resetTicks > 0) {
      k.resetTicks--;
      if (k.resetTicks === RESET_LAND_AT) state.events.push({ type: 'reset_land', kartId: k.id, x: k.x, z: k.z });
      if (k.resetTicks === 0) k.ghostTicks = RESET_GHOST_TICKS;
    }
    if (k.drift) k.driftTicks = (k.driftTicks || 0) + 1;
    const sk = SKILLS[k.skill];
    if (!sk || !racing) {
      k._pLand = false;
      continue;
    }
    if (k.skillWindup > 0) {
      if (k.spinTicks > 0 || k.resetTicks > 0 || k.finished) k.skillWindup = 0;
      else if (--k.skillWindup === 0) puppetSmash(state, k, sk);
    }
    if (k._pLand) {
      k._pLand = false;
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
    } else if (k.ramTicks > 0 && !k.bounceAir && sk.variant === 'ram' && k.spinTicks === 0) {
      for (const o of state.karts) {
        if (o.id === k.id || untouchable(o)) continue;
        const bit = 1 << (o.id & 31);
        if ((k._ramHit || 0) & bit) continue;
        if (dist2(o, k) > RAM_RADIUS * RAM_RADIUS) continue;
        if (skillHit(state, o, k, sk) || o.shieldTicks === 0) k._ramHit = (k._ramHit || 0) | bit;
      }
    }
  }
}

// ------------------------------------------------------------------ remote events
/**
 * A remote kart fired its hero skill (targetId = local kart id or -1). Sets the puppet's
 * skill state for FX; GRAPPLE / MAGNET effects on a LOCAL target are applied here (the
 * target's client decides), SMASH / RAM / BOUNCE land later in stepPuppets.
 */
export function applyNetSkill(state, k, targetId = -1) {
  const sk = SKILLS[k.skill];
  if (!sk) return;
  const t = targetId >= 0 ? state.karts[targetId] : null;
  const localTarget = t && !t.puppet && !untouchable(t) ? t : null;
  switch (sk.archetype) {
    case 'burst':
      k.skillTicks = BURST_TICKS;
      break;
    case 'smash':
      k.skillWindup = SMASH_WINDUP;
      k.skillTicks = SMASH_TICKS;
      break;
    case 'grapple':
      if (t) {
        k.tetherTo = t.id;
        k.skillTicks = GRAPPLE_TICKS;
        if (localTarget && !blockedByShield(state, localTarget)) localTarget.slowTicks = Math.max(localTarget.slowTicks, GRAPPLE_SLOW);
      } else k.skillTicks = GRAPPLE_MISS_TICKS;
      break;
    case 'trap':
      k.skillTicks = TRAP_BOOST; // the trap itself arrives as a FIRE event
      break;
    case 'ram':
      k._ramHit = 0;
      k.skillTicks = sk.variant === 'bounce' ? BOUNCE_MAX_TICKS : RAM_TICKS;
      break;
    case 'magnet':
      k.skillTicks = MAGNET_TICKS;
      if (localTarget && localTarget.item != null && !blockedByShield(state, localTarget)) {
        state.events.push({ type: 'skill_steal', kartId: k.id, from: localTarget.id, item: localTarget.item });
        localTarget.item = null;
      }
      break;
    default:
      break;
  }
  state.events.push({
    type: 'skill_use',
    kartId: k.id,
    skill: sk.id,
    hero: k.hero,
    archetype: sk.archetype,
    variant: sk.variant,
    targetId: t ? t.id : -1,
  });
}

/** A remote kart used turbo / shield (no world item): FX + display timers. */
export function applyNetUse(state, k, type) {
  if (type === 'turbo') {
    k.boostTicks = TURBO_DURATION;
    state.events.push({ type: 'turbo', kartId: k.id }, { type: 'boost', kartId: k.id });
  } else if (type === 'shield') {
    k.shieldTicks = SHIELD_DURATION;
    state.events.push({ type: 'shield_on', kartId: k.id });
  }
}

/**
 * Spawn a world item another client created (its sim made the same item on its side) and
 * push the matching event for audio / FX. `age` = ticks since it was made there (latency
 * catch-up: moves projectiles forward, burns ttl / arming).
 * @param {{type:'rocket'|'oil'|'bomb'|'ball'|'trap', owner:number, targetId?:number, x:number,
 *          z:number, y?:number, heading:number, speed?:number, dir?:number,
 *          net:{o:number, s:number}, age?:number}} d
 * @returns {Object|null} the world item (null for unknown types / duplicates)
 */
export function spawnNetItem(state, d) {
  if (!ITEM_TYPES.includes(d.type) && d.type !== 'trap') return null;
  if (d.type === 'turbo' || d.type === 'shield') return null;
  if (findNetItem(state, d.net)) return null; // duplicate delivery
  const owner = state.karts[d.owner];
  const age = Math.max(0, Math.min(30, d.age | 0));
  const dir = d.dir === -1 ? -1 : 1;
  const heading = q(wrapAngle(d.heading));
  let x = d.x;
  let z = d.z;
  let vx = 0;
  let vz = 0;
  const countOf = (type) => state.items.reduce((n, it) => n + (it.type === type ? 1 : 0), 0);
  if (d.type === 'rocket' || d.type === 'ball') {
    const sp = d.speed || (state.profile ? state.profile.rocketSpeed : ROCKET_SPEED);
    vx = cos(heading) * sp;
    vz = sin(heading) * sp;
    x += (vx * age) / 60;
    z += (vz * age) / 60;
  }
  if (d.type === 'oil' && countOf('oil') >= OIL_MAX) state.items.splice(state.items.findIndex((it) => it.type === 'oil'), 1);
  if (d.type === 'ball' && countOf('ball') >= BALL_MAX) state.items.splice(state.items.findIndex((it) => it.type === 'ball'), 1);
  if (d.type === 'trap') state.items = state.items.filter((it) => !(it.type === 'trap' && it.owner === d.owner));
  const TTL = { rocket: ROCKET_TTL, oil: OIL_TTL, bomb: BOMB_FUSE, ball: BALL_TTL, trap: TRAP_TTL };
  const ARM = { rocket: 4, oil: 24, bomb: 12, ball: BALL_ARM_TICKS, trap: TRAP_ARM_TICKS };
  const it = {
    id: state.nextItemId++,
    type: d.type,
    x: q(x),
    z: q(z),
    vx: q(vx),
    vz: q(vz),
    heading,
    owner: d.owner,
    targetId: d.targetId ?? -1,
    ttl: Math.max(1, TTL[d.type] - age),
    armTicks: Math.max(0, ARM[d.type] - age),
    trackIndex: owner ? owner.trackIndex : -1,
    s: owner ? owner.s : 0,
    dir,
    net: { o: d.net.o, s: d.net.s },
  };
  if (d.type === 'ball') {
    it.y = q(d.y ?? (owner ? owner.y : 0));
    it.bounces = 0;
  }
  if (d.type === 'trap') {
    const sk = owner ? SKILLS[owner.skill] : null;
    it.ownerTicks = Math.max(0, TRAP_OWNER_TICKS - age);
    it.skin = sk ? sk.variant : 'goo';
    it.skill = sk ? sk.id : null;
  }
  state.items.push(it);
  if (d.type === 'rocket') {
    const e = { type: 'rocket_fire', kartId: d.owner, targetId: it.targetId };
    if (dir === -1) e.backward = true;
    state.events.push(e);
  } else if (d.type === 'ball') {
    state.events.push({ type: 'ball_throw', kartId: d.owner, backward: dir === -1, item: it.id });
  } else if (d.type === 'trap') {
    state.events.push({ type: 'trap_drop', kartId: d.owner, x: it.x, z: it.z, skin: it.skin, item: it.id });
  } else {
    state.events.push({ type: d.type === 'oil' ? 'oil_drop' : 'bomb_drop', kartId: d.owner, x: it.x, z: it.z });
  }
  return it;
}

/** World item by network id {o: owner slot, s: sequence}. */
export function findNetItem(state, net) {
  if (!net) return null;
  for (const it of state.items) if (it.net && it.net.o === net.o && it.net.s === net.s) return it;
  return null;
}

/**
 * Tag the local karts' freshly created world items with a network id. Call after step().
 * @param {(kart:Object)=>boolean} isLocal  true for karts this client owns (player, host bots)
 * @param {(it:Object)=>{o:number,s:number}} makeNet
 * @returns {Object[]} newly tagged items (to broadcast as FIRE)
 */
export function claimNewItems(state, isLocal, makeNet) {
  const out = [];
  for (const it of state.items) {
    if (it.net) continue;
    const k = state.karts[it.owner];
    if (!k || k.puppet || !isLocal(k)) continue;
    it.net = makeNet(it);
    out.push(it);
  }
  return out;
}

/** Remove a world item (another client consumed it). Returns it, or null. */
export function removeNetItem(state, net) {
  const it = findNetItem(state, net);
  if (it) state.items.splice(state.items.indexOf(it), 1);
  return it;
}

/**
 * A bomb went off on another client: explode it here too (hits only local karts; puppets
 * are hit by their own clients). x/z = where it exploded there. Its bomb_explode event is
 * marked remote (not to be broadcast again).
 */
export function explodeNetItem(state, net, x, z) {
  const it = removeNetItem(state, net);
  if (!it) return false;
  if (x !== undefined) {
    it.x = q(x);
    it.z = q(z);
  }
  const n = state.events.length;
  explode(state, it);
  for (let i = n; i < state.events.length; i++) if (state.events[i].type === 'bomb_explode') state.events[i].remote = true;
  return true;
}

/**
 * Mirror a hit the victim's client decided (victim = a puppet here). Removes the item the
 * message names (bombs stay until their BOOM arrives, so they still blast local karts).
 * cause: 'rocket'|'oil'|'bomb'|'ball'|'skill'|'trap'; hitKind 0 hit, 1 shield blocked it,
 * 2 slowed only (push / bounce skills).
 */
export function applyNetHit(state, kartId, cause, by, { hitKind = 0, blocked = false, net = null } = {}) {
  const k = state.karts[kartId];
  let item;
  if (net) {
    const it = findNetItem(state, net);
    if (it) {
      item = it.id;
      if (it.type !== 'bomb') removeNetItem(state, net);
    }
  }
  if (!k) return;
  const ev = (e) => {
    if (item !== undefined) e.item = item;
    state.events.push(e);
  };
  const byK = by >= 0 ? state.karts[by] : null;
  const skill = byK ? byK.skill : null;
  if (blocked || hitKind === 1) {
    k.shieldTicks = 0;
    ev({ type: 'shield_block', kartId, cause });
  } else if (hitKind === 2) {
    k.slowTicks = Math.max(k.slowTicks, 8);
    ev({ type: 'skill_hit', kartId, by, skill });
  } else if (cause === 'oil') {
    k.spinTicks = Math.max(k.spinTicks, OIL_SPIN_TICKS);
    ev({ type: 'oil_spin', kartId, by });
  } else {
    const spin = cause === 'ball' ? BALL_SPIN_TICKS : cause === 'skill' || cause === 'trap' ? SKILL_SPIN_TICKS : HIT_SPIN;
    k.spinTicks = Math.max(k.spinTicks, spin);
    k.boostTicks = 0;
    if (cause === 'ball') ev({ type: 'ball_hit', kartId, by, x: k.x, z: k.z });
    ev({ type: 'hit', kartId, by, cause });
    if (cause === 'skill' || cause === 'trap') ev({ type: 'skill_hit', kartId, by, skill });
  }
}

/** Another client broke item box `boxId` (it rolled its own item). */
export function applyNetPickup(state, boxId, kartId = -1) {
  const b = state.boxes[boxId];
  if (!b) return;
  if (b.activeAtTick <= state.tick) b.activeAtTick = state.tick + BOX_RESPAWN;
  if (kartId >= 0) state.events.push({ type: 'item_pickup', kartId, item: null, boxId, remote: true });
}
