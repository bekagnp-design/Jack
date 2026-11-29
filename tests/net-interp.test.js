// Remote kart smoothing (src/net/interp.js) and puppets (src/sim/puppet.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPuppetBuffer, unwrapTick, delayFor, DELAY_TICKS, SNAP_DIST } from '../src/net/interp.js';
import { createRace, step, snapshot } from '../src/sim/race.js';
import { trackById } from '../src/sim/tracks/index.js';
import { buildTrack } from '../src/sim/track.js';
import {
  PF, PF2, makePuppet, setPuppetState, stepPuppets, kartFlags, kartFlags2, spawnNetItem, applyNetHit,
  applyNetSkill, explodeNetItem, findNetItem, claimNewItems, releasePuppet, setPuppetFinished,
} from '../src/sim/puppet.js';

const S = (x, extra = {}) => ({ x, z: 0, y: 0, heading: 0, speed: 30, steer: 0, slip: 0, lap: 1, progress: x, item: null, flags: 0, flags2: 0, ...extra });

test('unwrapTick restores 16-bit ticks near the local tick', () => {
  assert.equal(unwrapTick(100, 120), 100);
  assert.equal(unwrapTick(65530, 65536 + 3), 65530);
  assert.equal(unwrapTick(2, 65534), 65538);
  assert.equal(delayFor(4), 7);
  assert.equal(DELAY_TICKS, delayFor(4));
});

test('interpolates ~delay ticks behind, extrapolates over gaps, holds after maxExtrap', () => {
  const buf = createPuppetBuffer({ delay: 7, maxExtrap: 12 });
  assert.equal(buf.sample(10), null);
  // 30 m/s = 0.5 m per tick, states every 4 ticks
  for (let t = 0; t <= 40; t += 4) buf.push(t, S(t * 0.5));
  const a = buf.sample(27); // render tick 20 -> x = 10
  assert.ok(Math.abs(a.x - 10) < 1e-9, `x ${a.x}`);
  buf.sample(28);
  const b = buf.sample(29); // render 22, between samples 20 and 24 (sampled once per tick)
  assert.ok(Math.abs(b.x - 11) < 0.3);
  // out-of-order / duplicate arrival is fine
  buf.push(36, S(18));
  buf.push(32, S(16));
  assert.equal(buf.size(), 11);
  // gap: newest = 40 (x 20); render tick 46 -> extrapolated 6 ticks at 30 m/s
  let s;
  for (let t = 30; t <= 53; t++) s = buf.sample(t);
  assert.ok(Math.abs(buf.target(46).x - 23) < 1e-9);
  // render tick 53 - 7 = 46 ... further: capped at 12 ticks of extrapolation (x 26)
  assert.ok(Math.abs(buf.target(70).x - 26) < 1e-9);
  assert.ok(s.x > 20 && s.x < 26.5);
  assert.equal(buf.age(53), 13);
});

test('small corrections blend in, big jumps snap, reset teleports never smear', () => {
  const buf = createPuppetBuffer({ delay: 4 });
  for (let t = 0; t <= 20; t += 4) buf.push(t, S(t * 0.5));
  for (let t = 4; t <= 20; t++) buf.sample(t);
  // a correction of 2 m appears: shown pose moves toward it over a few ticks, not at once
  buf.push(24, S(14));
  const s1 = buf.sample(28);
  assert.ok(s1.x < 14 && s1.x > 10, `blend ${s1.x}`);
  // a jump beyond SNAP_DIST snaps
  buf.push(28, S(14 + SNAP_DIST + 40));
  buf.push(32, S(14 + SNAP_DIST + 42));
  const s2 = buf.sample(36);
  assert.ok(s2.x > 14 + SNAP_DIST + 30, `snap ${s2.x}`);
  // reset: the record with the RESET flag sits at the drop point; between it and the
  // previous sample the pose holds, then jumps (no flight across the infield)
  const r = createPuppetBuffer({ delay: 0 });
  r.push(0, S(0));
  r.push(4, S(1, { z: 3, flags2: PF2.RESET }));
  assert.equal(r.target(2).x, 0);
  assert.equal(r.target(4).flags2, PF2.RESET);
  assert.equal(r.target(4).z, 3);
  // under the parachute there is no horizontal extrapolation
  assert.equal(r.target(12).x, 1);
});

function onlineRace() {
  const track = buildTrack(trackById('lake'));
  const race = createRace({ seed: 5, track, botCount: 7, laps: 1 });
  const p = makePuppet(race, 3, { kind: 'human', name: 'Remote', livery: { character: 'bonk', body: 'sofa' } });
  return { race, p };
}

test('puppets: pose and flags from the wire, reset FX derived, not simulated by step', () => {
  const { race, p } = onlineRace();
  assert.equal(p.hero, 'bonk');
  assert.equal(p.skill, 'bonk_bat');
  while (race.phase !== 'racing') step(race, { gas: true });
  const me = race.karts[0];
  setPuppetState(p, { ...S(me.x + 40), z: me.z, y: me.y, lap: 1, progress: 99, flags: PF.SPIN | PF.GAS, flags2: PF2.DRIFT_L });
  step(race, { gas: true });
  stepPuppets(race);
  assert.equal(p.spinTicks > 0, true);
  assert.equal(p.gas, true);
  assert.equal(p.drift, -1);
  assert.equal(p.progress, 99);
  const x0 = p.x;
  step(race, { gas: true });
  assert.equal(p.x, x0, 'step does not move a puppet');
  // reset edge: lift / drop events, parachute timer counts down to the landing
  setPuppetState(p, { ...S(x0 + 1), z: me.z + 2, y: me.y + 4, flags2: PF2.RESET });
  step(race, { gas: true });
  stepPuppets(race);
  const types = race.events.map((e) => e.type);
  assert.ok(types.includes('reset_start') && types.includes('reset_drop') && types.includes('reset_lift'));
  assert.equal(race.events.find((e) => e.type === 'reset_lift').x, x0);
  let landed = false;
  for (let i = 0; i < 60; i++) {
    setPuppetState(p, { ...S(x0 + 1), z: me.z + 2, y: me.y, flags2: PF2.RESET });
    step(race, { gas: true });
    stepPuppets(race);
    if (race.events.some((e) => e.type === 'reset_land' && e.kartId === p.id)) landed = true;
  }
  assert.ok(landed);
  assert.equal(snapshot(race).karts[p.id].puppet, 'human');
  // flags of a local kart round-trip through the puppet setter
  me.drift = 1;
  me.resetTicks = 5;
  me.shieldTicks = 3;
  assert.equal(kartFlags2(me) & PF2.DRIFT_R, PF2.DRIFT_R);
  assert.equal(kartFlags2(me) & PF2.RESET, PF2.RESET);
  assert.equal(kartFlags(me) & PF.SHIELD, PF.SHIELD);
});

test('puppets: remote items spawn once, hit only local karts, remote hits / skills mirror', () => {
  const { race, p } = onlineRace();
  while (race.phase !== 'racing') step(race, { gas: true });
  const me = race.karts[0];
  const net = { o: 6, s: 1 };
  const it = spawnNetItem(race, { type: 'ball', owner: p.id, x: me.x + 20, z: me.z, y: me.y, heading: 0, speed: 30, net, age: 2 });
  assert.ok(it && it.type === 'ball' && it.ttl < 360);
  assert.equal(spawnNetItem(race, { type: 'ball', owner: p.id, x: 0, z: 0, heading: 0, net }), null, 'duplicate');
  assert.ok(race.events.some((e) => e.type === 'ball_throw'));
  // a remote hit naming the item removes it and plays the hit on the puppet
  applyNetHit(race, p.id, 'ball', 0, { net });
  assert.equal(findNetItem(race, net), null);
  assert.ok(p.spinTicks > 0);
  assert.ok(race.events.some((e) => e.type === 'ball_hit' && e.kartId === p.id));
  // a remote bomb explodes here on BOOM and hits the local kart; its event is marked remote
  const bnet = { o: 6, s: 2 };
  spawnNetItem(race, { type: 'bomb', owner: p.id, x: me.x + 1, z: me.z, heading: 0, net: bnet, age: 20 });
  me.ghostTicks = 0;
  me.shieldTicks = 0;
  race.events.length = 0;
  assert.equal(explodeNetItem(race, bnet, me.x + 1, me.z), true);
  assert.ok(race.events.some((e) => e.type === 'bomb_explode' && e.remote));
  assert.ok(race.events.some((e) => e.type === 'hit' && e.kartId === 0 && e.cause === 'bomb'));
  // a remote GRAPPLE on the local kart slows it (the victim's client applies it)
  const g = makePuppet(race, 4, { kind: 'human', livery: { character: 'pepe' } });
  me.slowTicks = 0;
  applyNetSkill(race, g, 0);
  assert.ok(me.slowTicks > 0);
  assert.equal(g.tetherTo, 0);
  assert.ok(race.events.some((e) => e.type === 'skill_use' && e.kartId === g.id && e.skill === 'tongue_grapple'));
  // a remote SMASH spins local karts in range after the wind-up
  me.spinTicks = 0;
  me.skillImmuneTicks = 0;
  setPuppetState(p, { ...S(me.x + 2), z: me.z, y: me.y });
  applyNetSkill(race, p, -1);
  for (let i = 0; i < 8; i++) stepPuppets(race);
  assert.ok(me.spinTicks > 0, 'smash spun the local kart');
  // local items get a network id once
  race.items.push({ id: race.nextItemId++, type: 'oil', x: 0, z: 0, vx: 0, vz: 0, heading: 0, owner: 0, ttl: 10, armTicks: 0 });
  const claimed = claimNewItems(race, (k) => !k.puppet, () => ({ o: 7, s: 9 }));
  assert.equal(claimed.length, 1);
  assert.equal(claimNewItems(race, (k) => !k.puppet, () => ({ o: 7, s: 10 })).length, 0);
  // finish report + release back to a local bot
  setPuppetFinished(race, g, 4000, 3000);
  step(race, { gas: true });
  assert.ok(race.events.some((e) => e.type === 'finish' && e.kartId === g.id));
  releasePuppet(race, p.id, 0.8);
  assert.ok(!p.puppet);
  assert.equal(p.botSkill, 0.8);
});

test('extrapolation follows the turn of the last two samples (arc, not a straight line)', async () => {
  const { createPuppetBuffer: mk } = await import('../src/net/interp.js');
  const R = 30;
  const v = 24; // m/s
  const w = v / 60 / R; // rad per tick
  const at = (t) => ({ x: R * Math.sin(w * t), z: R - R * Math.cos(w * t), y: 0, heading: w * t, speed: v, steer: 0, slip: 0, lap: 1, progress: (v / 60) * t, flags: 0, flags2: 0 });
  const buf = mk({ delay: 7, maxExtrap: 24 });
  buf.push(0, at(0));
  buf.push(4, at(4));
  const p = buf.target(4 + 20); // 20 ticks past the newest state
  const truth = at(24);
  assert.ok(Math.hypot(p.x - truth.x, p.z - truth.z) < 0.05, `on the arc (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
  assert.ok(Math.abs(p.heading - truth.heading) < 1e-6);
  // a straight run stays straight; a teleport between the samples gives no turn
  const s = mk({ delay: 7, maxExtrap: 24 });
  s.push(0, { ...at(0), heading: 0 });
  s.push(4, { ...at(0), x: 1.6, heading: 0 });
  const q = s.target(14);
  assert.ok(Math.abs(q.z - 0) < 1e-9 && Math.abs(q.x - (1.6 + 4)) < 1e-6);
});
