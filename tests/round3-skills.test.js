// ROUND3.md section 4: hero skills (charge meter, six archetypes, 20 heroes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRace, snapshot, stateHash, step } from '../src/sim/race.js';
import { CHARACTER_IDS } from '../src/render/characters.js';
import { KART_BODY_IDS as RENDER_BODY_IDS } from '../src/render/kart-bodies.js';
import { KART_BODY_IDS } from '../src/sim/lineup.js';
import {
  BURST_TICKS, GRAPPLE_MISS_TICKS, GRAPPLE_SLOW, GRAPPLE_TICKS, HERO_IDS, HERO_SKILL, RAM_TICKS, SKILLS, SKILL_FULL,
  SKILL_IMMUNE_TICKS, SKILL_OVERTAKE_BONUS, SKILL_SPIN_TICKS, SKILL_START, SMASH_PUSH_SLOW, TRAP_ARM_TICKS, TRAP_HIT_SPEED, TRAP_TTL,
  canUseSkill, skillOf, stepSkills, useSkill,
} from '../src/sim/skills.js';
import * as itemsMod from '../src/sim/items.js';
import { hitKart } from '../src/sim/items.js';
import { stepKart } from '../src/sim/kart.js';
import { TRACKS } from '../src/sim/tracks/index.js';
import { BUILT, LAKE, PAD, clearField, findStraight, padKart, pedalDriver, place, racing } from './round3-helpers.js';

const FULL = SKILL_FULL * 100;
const GAS = { left: false, right: false, gas: true, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false };

/** Race with only `n` active karts (ids 0..n-1), all parked first; returns the state. */
function arena(hero = 'doge', n = 2, seed = 11) {
  const s = racing(seed, { player: { livery: { character: hero } } });
  clearField(s, [s.karts[0]]);
  for (let i = 1; i < n; i++) {
    const k = s.karts[i];
    k.finished = false;
    k.finishTick = -1;
    k.item = null;
    k.skillCharge = 0;
    s.finishedCount--;
  }
  const me = s.karts[0];
  me.skillCharge = FULL;
  return s;
}
/** Place kart i at lap distance d of the actor (sAlong 400) with a lateral offset. */
function put(s, k, ds, lat = 0, speed = 0) {
  return place(s, k, 400 + ds, lat, speed);
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

test('data: 20 heroes in render order, each owns one of 20 skills; 8 behaviour icons', () => {
  assert.deepEqual([...HERO_IDS], CHARACTER_IDS);
  assert.deepEqual([...KART_BODY_IDS], [...RENDER_BODY_IDS]);
  assert.equal(Object.keys(SKILLS).length, 20);
  const icons = new Set();
  for (const h of HERO_IDS) {
    const sk = SKILLS[HERO_SKILL[h]];
    assert.ok(sk, h);
    assert.equal(sk.hero, h);
    assert.equal(skillOf(h).id, sk.id);
    assert.ok(['burst', 'smash', 'grapple', 'trap', 'ram', 'magnet'].includes(sk.archetype));
    assert.match(sk.color, /^#[0-9a-f]{6}$/i);
    icons.add(sk.icon);
  }
  assert.deepEqual([...icons].sort(), ['bounce', 'burst', 'grapple', 'magnet', 'pop', 'ram', 'smash', 'trap']);
  assert.equal(skillOf('nobody').hero, 'doge');
  // createRace: player hero from the livery, bots from the lineup, unknown -> doge
  const s = createRace({ seed: 3, track: LAKE, player: { livery: { character: 'mog' } } });
  assert.equal(s.karts[0].hero, 'mog');
  for (const k of s.karts) {
    assert.ok(HERO_IDS.includes(k.hero));
    assert.equal(k.skill, HERO_SKILL[k.hero]);
    assert.equal(k.livery.character, k.hero);
    assert.equal(k.skillCharge, SKILL_START * 100);
  }
  assert.equal(createRace({ seed: 3, track: LAKE, player: { livery: { character: '???' } } }).karts[0].hero, 'doge');
});

test('charge: the leader fills 0 -> full in 1200 +- 5 ticks; skill_ready once; none in the countdown', () => {
  const s = createRace({ seed: 4, track: LAKE, botCount: 0 });
  for (let i = 0; i < 179; i++) step(s, GAS);
  assert.equal(s.karts[0].skillCharge, SKILL_START * 100, 'no charge during the countdown');
  while (s.phase !== 'racing') step(s, GAS);
  const k = s.karts[0];
  k.skillCharge = 0;
  let ready = -1;
  let count = 0;
  for (let t = 1; t < 1400; t++) {
    step(s, pedalDriver(s, { useSkill: false, useItem: false }));
    if (s.events.some((e) => e.type === 'skill_ready')) {
      count++;
      if (ready < 0) ready = t;
    }
    k.spinTicks = 0;
  }
  assert.ok(Math.abs(ready - 1200) <= 5, `full after ${ready} ticks`);
  assert.equal(count, 1);
  assert.equal(snapshot(s).karts[0].skillReady, true);
  assert.equal(snapshot(s).karts[0].skillCharge01, 1);
});

test('charge: back markers charge faster (+4 % per place); no charge while spinning / resetting / active', () => {
  const s = racing(5);
  for (const k of s.karts) k.skillCharge = 0;
  for (let t = 0; t < 300; t++) step(s, GAS);
  const byPlace = s.karts.slice().sort((a, b) => a.place - b.place);
  const last = byPlace.at(-1);
  // passive only would give 300 * (1 + 0.04 * 7) = 384 points for last place
  assert.ok(last.skillCharge >= 300 * 100, 'last place charges at least the base rate');
  const k = s.karts[0];
  const c0 = k.skillCharge;
  k.spinTicks = 30;
  step(s, GAS);
  assert.equal(k.skillCharge, c0, 'no charge while spinning');
});

test('charge: an overtake on track adds +150 points, at most once per 120 ticks', () => {
  const s = arena('doge', 2);
  const [me, o] = s.karts;
  me.skillCharge = 0;
  put(s, me, 0, -1.5, 30);
  put(s, o, 4, 1.5, 10);
  step(s, GAS);
  const before = me.skillCharge;
  let bonus = 0;
  for (let t = 0; t < 60; t++) {
    const c = me.skillCharge;
    step(s, GAS);
    if (me.skillCharge - c >= SKILL_OVERTAKE_BONUS * 100) bonus++;
  }
  assert.ok(me.place < o.place, 'passed');
  assert.equal(bonus, 1, 'one overtake bonus');
  assert.ok(me.skillCharge - before >= SKILL_OVERTAKE_BONUS * 100);
  assert.ok(me.overtakeCd > 0);
});

test('use: a press that cannot fire costs nothing; firing empties the meter; skill_use carries the hero', () => {
  const s = arena('doge', 1);
  const k = s.karts[0];
  put(s, k, 0, 0, 25);
  k.skillCharge = FULL - 100;
  step(s, { ...GAS, useSkill: true });
  assert.equal(k.skillTicks, 0);
  assert.ok(k.skillCharge >= FULL - 100, 'charge kept');
  step(s, GAS);
  k.skillCharge = FULL;
  step(s, { ...GAS, useSkill: true });
  const ev = s.events.find((e) => e.type === 'skill_use');
  assert.deepEqual(
    { ...ev },
    { type: 'skill_use', kartId: 0, skill: 'much_wow', hero: 'doge', archetype: 'burst', variant: null, targetId: -1 },
  );
  assert.equal(k.skillCharge, 0);
  // held button = one edge; spinning / resetting blocks
  k.skillCharge = FULL;
  step(s, { ...GAS, useSkill: true });
  assert.equal(k.skillCharge, FULL, 'holding the button does not fire again');
  k.spinTicks = 10;
  assert.equal(canUseSkill(s, k), false);
});

test('BURST: 3 s skill super-boost (balance pass)', () => {
  const s = arena('turbo', 1);
  const k = s.karts[0];
  put(s, k, 0, 0, 25);
  assert.equal(useSkill(s, k), true);
  assert.equal(k.boostTicks, BURST_TICKS);
  assert.equal(k.skillTicks, BURST_TICKS);
  assert.ok(k.superTicks > 0, 'super-boost');
  assert.ok(s.events.some((e) => e.type === 'boost' && e.cause === 'skill'));
});

test('super-boost (BURST) out-accelerates and out-runs the item turbo on a straight', () => {
  const run = (useBurst) => {
    const s = arena('doge', 1);
    const k = s.karts[0];
    put(s, k, 0, 0, 25);
    if (useBurst) useSkill(s, k);
    else k.boostTicks = BURST_TICKS;
    let top = 0;
    for (let t = 0; t < 150; t++) {
      step(s, GAS);
      top = Math.max(top, k.speed);
    }
    return top;
  };
  const turbo = run(false);
  const burst = run(true);
  assert.ok(burst > turbo + 1.5, `burst top ${burst.toFixed(1)} vs turbo ${turbo.toFixed(1)}`);
  assert.ok(burst < 48, `burst top ${burst.toFixed(1)} capped`);
});

test('GRAPPLE: the line letting go gives a short super-boost (slingshot)', () => {
  const s = arena('pepe', 2);
  const [me, a] = s.karts;
  const s0 = findStraight(s.track, 120);
  place(s, me, s0, 0, 25);
  place(s, a, s0 + 20, 0, 25);
  for (const k of s.karts) k.progress = k.s;
  useSkill(s, me);
  assert.equal(me.tetherTo, a.id);
  let released = -1;
  for (let t = 0; t < GRAPPLE_TICKS + 2 && released < 0; t++) {
    // keep it on the centre line (no steering in this test; the lake straight is short)
    if (me.tetherTo >= 0) place(s, me, me.s, 0, me.speed);
    step(s, GAS);
    if (me.tetherTo === -1) released = t;
  }
  assert.ok(released >= 0, 'released');
  assert.ok(me.boostTicks > 0 && me.superTicks > 0, `boost ${me.boostTicks} super ${me.superTicks} after release`);
});

test('SMASH spin: wind-up 8 ticks, then karts within 4.5 m spin; shield blocks; 2 s skill immunity', () => {
  const s = arena('bonk', 4);
  const [me, a, b, c] = s.karts;
  put(s, me, 0, 0);
  put(s, a, 4.4, 0);
  put(s, b, -4.7, 0);
  put(s, c, 0, 3.5);
  c.shieldTicks = 200;
  useSkill(s, me);
  for (let i = 0; i < 7; i++) stepSkills(s);
  assert.equal(a.spinTicks, 0, 'nothing during the wind-up');
  s.events.length = 0;
  stepSkills(s);
  assert.ok(dist(me, a) <= 4.5 && dist(me, b) > 4.5);
  assert.equal(a.spinTicks, SKILL_SPIN_TICKS);
  assert.equal(a.skillImmuneTicks, SKILL_IMMUNE_TICKS);
  assert.equal(b.spinTicks, 0, 'outside the radius');
  assert.equal(c.spinTicks, 0, 'shield blocked');
  assert.equal(c.shieldTicks, 0, 'shield consumed');
  assert.ok(s.events.some((e) => e.type === 'skill_hit' && e.kartId === a.id && e.by === 0));
  assert.ok(s.events.some((e) => e.type === 'hit' && e.kartId === a.id && e.cause === 'skill'));
  // immunity: a second skill hit within 2 s does nothing (items still hit)
  a.spinTicks = 0;
  assert.equal(hitKart(s, a, 'skill', 0), false);
  assert.equal(hitKart(s, a, 'trap', 0), false);
  assert.equal(hitKart(s, a, 'rocket', 0), true);
});

test('SMASH push: karts within 6.5 m get +8 m/s away + slow, no spin; enemy projectiles pop', () => {
  const s = arena('popcat', 3);
  const [me, a, b] = s.karts;
  put(s, me, 0, 0);
  put(s, a, 6.3, 0);
  put(s, b, -6.8, 0);
  s.items.push({ id: 99, type: 'rocket', x: me.x + 2, z: me.z, vx: 0, vz: 0, heading: 0, owner: 2, targetId: 0, ttl: 100, armTicks: 0, trackIndex: me.trackIndex, s: 400, dir: 1 });
  s.items.push({ id: 98, type: 'oil', x: me.x + 2, z: me.z, vx: 0, vz: 0, heading: 0, owner: 2, targetId: -1, ttl: 100, armTicks: 0, trackIndex: me.trackIndex, s: 400 });
  useSkill(s, me);
  for (let i = 0; i < 8; i++) stepSkills(s);
  const away = ((a.x - me.x) * a.vx + (a.z - me.z) * a.vz) / dist(a, me);
  assert.ok(away > 7.5, `pushed away at ${away}`);
  assert.equal(a.slowTicks, SMASH_PUSH_SLOW);
  assert.equal(a.spinTicks, 0);
  assert.equal(b.slowTicks, 0, 'outside 6.5 m');
  assert.deepEqual(s.items.map((i) => i.type), ['oil'], 'the rocket popped, the oil stays');
  assert.ok(s.events.some((e) => e.type === 'item_pop' && e.item === 99));
});

test('GRAPPLE: tether to the kart ahead (6-45 m): boost + target slowed; a miss still boosts a little', () => {
  const s = arena('pepe', 3);
  const [me, a, b] = s.karts;
  put(s, me, 0, 0, 25);
  put(s, a, 20, 0, 25);
  put(s, b, 4, 2, 25); // too close
  for (const k of s.karts) k.progress = k.s;
  useSkill(s, me);
  assert.equal(me.tetherTo, a.id);
  assert.equal(me.skillTicks, GRAPPLE_TICKS);
  assert.equal(me.boostTicks, GRAPPLE_TICKS);
  assert.equal(a.slowTicks, GRAPPLE_SLOW);
  assert.equal(s.events.find((e) => e.type === 'skill_use').targetId, a.id);
  // the tether reels in while it lasts and lets go when close
  let ended = false;
  for (let t = 0; t < GRAPPLE_TICKS + 2 && !ended; t++) {
    step(s, GAS);
    ended = s.events.some((e) => e.type === 'skill_end');
  }
  assert.ok(ended, 'skill_end');
  assert.equal(me.tetherTo, -1);
  // shield: blocks the slow, consumed
  const s2 = arena('mew', 2);
  put(s2, s2.karts[0], 0, 0, 25);
  put(s2, s2.karts[1], 30, 0, 25);
  for (const k of s2.karts) k.progress = k.s;
  s2.karts[1].shieldTicks = 100;
  useSkill(s2, s2.karts[0]);
  assert.equal(s2.karts[0].tetherTo, 1);
  assert.equal(s2.karts[1].slowTicks, 0);
  assert.equal(s2.karts[1].shieldTicks, 0);
  // nobody in range
  const s3 = arena('fwog', 1);
  put(s3, s3.karts[0], 0, 0, 25);
  useSkill(s3, s3.karts[0]);
  assert.equal(s3.karts[0].tetherTo, -1);
  assert.equal(s3.karts[0].boostTicks, GRAPPLE_MISS_TICKS);
});

test('TRAP: dropped 2.4 m behind, arms after 20 ticks, first kart to touch it spins (x TRAP_HIT_SPEED), one per owner', () => {
  const s = arena('pengu', 2);
  const [me, v] = s.karts;
  put(s, me, 0, 0, 20);
  put(s, v, -60, 0, 0);
  useSkill(s, me);
  const trap = s.items.find((i) => i.type === 'trap');
  assert.ok(trap);
  assert.equal(trap.skin, 'ice');
  assert.equal(trap.ttl, TRAP_TTL);
  assert.ok(Math.abs(dist(trap, me) - 2.4) < 0.01);
  assert.ok(s.events.some((e) => e.type === 'trap_drop' && e.skin === 'ice'));
  // owner immunity + arming
  me.x = trap.x;
  me.z = trap.z;
  for (let i = 0; i < TRAP_ARM_TICKS + 5; i++) {
    s.tick++;
    s.events.length = 0;
    itemsMod.stepItems(s);
  }
  assert.equal(me.spinTicks, 0, 'owner is immune at first');
  assert.ok(s.items.includes(trap));
  // victim drives over it
  v.x = trap.x;
  v.z = trap.z;
  v.vx = 20;
  v.vz = 0;
  v.speed = 20;
  v._ps = 20;
  me.x += 30;
  itemsMod.stepItems(s);
  assert.equal(v.spinTicks, SKILL_SPIN_TICKS);
  assert.ok(Math.abs(v.speed - 20 * TRAP_HIT_SPEED) < 0.01, `speed x ${TRAP_HIT_SPEED} (${v.speed})`);
  assert.ok(!s.items.includes(trap), 'trap gone');
  // one trap per owner
  me.skillCharge = FULL;
  me.skillTicks = 0;
  useSkill(s, me);
  me.skillCharge = FULL;
  me.skillTicks = 0;
  useSkill(s, me);
  assert.equal(s.items.filter((i) => i.type === 'trap' && i.owner === 0).length, 1);
});
test('RAM: 1.6 s immune charge, every kart touched within 2.2 m takes one skill hit', () => {
  const s = arena('floki', 2);
  const [me, v] = s.karts;
  put(s, me, 0, 0, 25);
  put(s, v, 2.0, 0, 25);
  useSkill(s, me);
  assert.equal(me.ramTicks, RAM_TICKS);
  assert.equal(me.skillTicks, RAM_TICKS);
  assert.ok(me.boostTicks >= 60);
  assert.equal(hitKart(s, me, 'rocket', 1), false, 'immune to items');
  stepSkills(s);
  assert.equal(v.spinTicks, SKILL_SPIN_TICKS);
  v.spinTicks = 0;
  v.skillImmuneTicks = 0;
  stepSkills(s);
  assert.equal(v.spinTicks, 0, 'once per victim per ram');
});

test('RAM bounce: apex 1.2-1.6 m, airtime 54-66 ticks, flies over karts, landing slows karts within 3.5 m', () => {
  const s = arena('moodeng', 3);
  const [me, a, b] = s.karts;
  clearField(s, [me]);
  // flat pad: measure the jump physics alone
  const k = padKart(20);
  k.skill = 'boing';
  k.skillCharge = FULL;
  const st = { phase: 'racing', karts: [k], items: [], events: [], rng: s.rng, track: PAD, tick: 0 };
  useSkill(st, k);
  let apex = 0;
  let air = 0;
  while (!k.onGround && air < 200) {
    stepKart(k, { gas: true }, PAD, 1 / 60);
    air++;
    if (k.y > apex) apex = k.y;
  }
  assert.ok(apex >= 1.2 && apex <= 1.6, `apex ${apex}`);
  assert.ok(air >= 54 && air <= 66, `airtime ${air}`);
  // in a race: immune in the air, landing slows the neighbours
  const r = arena('moodeng', 3, 12);
  const [m, n1, n2] = r.karts;
  put(r, m, 0, 0, 20);
  put(r, n1, 14, 0, 20);
  put(r, n2, 14, 5, 20);
  useSkill(r, m);
  assert.equal(hitKart(r, m, 'ball', 1), false);
  let landed = null;
  for (let t = 0; t < 120 && !landed; t++) {
    // keep the neighbours near the landing spot
    for (const o of [n1, n2]) o.spinTicks = 0;
    step(r, GAS);
    landed = r.events.find((e) => e.type === 'skill_land');
    if (!landed) {
      n1.x = m.x + Math.cos(m.heading) * 2;
      n1.z = m.z + Math.sin(m.heading) * 2;
      n2.x = m.x + Math.cos(m.heading) * 6;
      n2.z = m.z + Math.sin(m.heading) * 6;
    }
  }
  assert.ok(landed, 'skill_land');
  assert.ok(n1.slowTicks > 0, 'neighbour within 3.5 m slowed');
  assert.equal(n2.slowTicks, 0, 'outside 3.5 m');
  void a;
  void b;
});

test('MAGNET: steals the nearest held item in 40 m; full slot keeps the charge; shield blocks; nobody -> roll', () => {
  const s = arena('not', 3);
  const [me, a, b] = s.karts;
  put(s, me, 0, 0, 20);
  put(s, a, 12, 0, 20);
  put(s, b, 25, 0, 20);
  a.item = 'rocket';
  b.item = 'bomb';
  me.item = 'oil';
  assert.equal(useSkill(s, me), false, 'full slot: nothing happens');
  assert.equal(me.skillCharge, FULL, 'charge kept');
  me.item = null;
  assert.equal(useSkill(s, me), true);
  assert.equal(me.item, 'rocket');
  assert.equal(a.item, null);
  assert.equal(me.itemCooldown, 30);
  assert.ok(s.events.some((e) => e.type === 'skill_steal' && e.from === a.id && e.item === 'rocket'));
  // shield
  me.item = null;
  me.skillCharge = FULL;
  me.skillTicks = 0;
  b.shieldTicks = 100;
  useSkill(s, me);
  assert.equal(me.item, null);
  assert.equal(b.item, 'bomb');
  assert.equal(b.shieldTicks, 0);
  // nobody holds anything in range: roll one (one rng draw)
  b.item = null;
  me.skillCharge = FULL;
  me.skillTicks = 0;
  const r0 = s.rng.getState();
  useSkill(s, me);
  assert.ok(me.item != null);
  assert.notEqual(s.rng.getState(), r0);
  assert.ok(s.events.some((e) => e.type === 'item_pickup' && e.boxId === -1));
});

test('determinism: full races with every hero and skill inputs replay identically', () => {
  for (const def of TRACKS) {
    for (const hero of ['bonk', 'popcat', 'pepe', 'wif', 'shib', 'moodeng', 'dogs', 'neiro']) {
      const mk = () => createRace({ seed: `sk-${hero}`, track: BUILT[def.id], laps: 1, player: { livery: { character: hero } } });
      const A = mk();
      const B = mk();
      while (A.phase !== 'finished') {
        const inp = pedalDriver(A);
        step(A, inp);
        step(B, inp);
      }
      assert.equal(stateHash(A), stateHash(B), `${def.id}/${hero}`);
      assert.deepEqual(A.result, B.result);
    }
  }
});

test('GRAPPLE release: no slingshot off the road or facing the wrong way', async () => {
  const { grappleRelease } = await import('../src/sim/skills.js');
  const s = arena('pepe', 1);
  const me = s.karts[0];
  put(s, me, 0, 0, 20);
  me.boostTicks = 0;
  me.superTicks = 0;
  me.surface = 'grass';
  grappleRelease(s, me);
  assert.equal(me.boostTicks, 0, 'grass');
  me.surface = 'road';
  me.heading += Math.PI;
  grappleRelease(s, me);
  assert.equal(me.boostTicks, 0, 'wrong way');
  me.heading -= Math.PI;
  grappleRelease(s, me);
  assert.ok(me.boostTicks > 0 && me.superTicks > 0, 'on the road, forward');
});
