// Headless online races (src/net/race-net.js) over the in-memory transport with a virtual
// clock: 3 clients, simulated latency / jitter / 20 % loss, bots on the host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryHub } from '../src/net/memory.js';
import { createNetRace, pickRates, roomEventsPerSec, roomFits, botLooks } from '../src/net/race-net.js';
import { assignGrid, electHost } from '../src/net/room.js';
import { botInput } from '../src/sim/ai.js';
import { MAX_MESSAGE_BYTES } from '../src/net/protocol.js';

const PROFILES = [
  { id: 'aaaaaa', name: 'Ann', hero: 'pepe', body: 'rocket', color: '#ff0000', number: 7, joinedAt: 1, v: true },
  { id: 'bbbbbb', name: 'Bob', hero: 'bonk', body: 'sofa', color: '#00ff00', number: 8, joinedAt: 2, v: true },
  { id: 'cccccc', name: 'Cat', hero: 'moodeng', body: 'cart', color: '#0000ff', number: 9, joinedAt: 3, v: true },
];

async function setup({ loss = 0.2, latencyMs = 60, jitterMs = 40, laps = 1, seed = 4242, hz = 15 } = {}) {
  const hub = createMemoryHub({ loss, latencyMs, jitterMs, seed: 99 });
  const transports = PROFILES.map(() => hub.transport());
  for (let i = 0; i < PROFILES.length; i++) await transports[i].join('RACE01', PROFILES[i]);
  hub.advance(200);
  const { grid } = assignGrid(PROFILES);
  const go = { seed, track: 'lake', laps, grid, hz, hostId: electHost(PROFILES), startAtLocal: hub.now() + 100 };
  const nets = PROFILES.map((p, i) =>
    createNetRace({ transport: transports[i], start: { ...go }, players: PROFILES, selfId: p.id, now: hub.now }),
  );
  // the local karts drive themselves (bot brain on the player's kart)
  for (const n of nets) n.race.karts[n.race.playerId].botSkill = 0.85;
  return { hub, transports, nets, go };
}

/** Advance the virtual clock frame by frame, every client on its own shared-clock schedule. */
function run(hub, nets, { until, maxMs = 400000, onFrame } = {}) {
  const fired = { items: 0 };
  for (let t = 0; t < maxMs; t += 1000 / 60) {
    hub.advance(1000 / 60);
    for (const n of nets) {
      if (n.disposed) continue;
      const due = n.ticksDue(hub.now());
      if (n.race.phase === 'finished') n.poll();
      for (let i = 0; i < due; i++) {
        const me = n.race.karts[n.race.playerId];
        n.step(botInput(n.race, me));
        for (const e of n.race.events) if (e.type === 'rocket_fire' || e.type === 'ball_throw' || e.type === 'oil_drop' || e.type === 'bomb_drop') fired.items++;
      }
    }
    if (onFrame) onFrame(t);
    if (until()) return fired;
  }
  throw new Error('race did not settle');
}

const key = (st) => st.rows.map((r) => `${r.slot}:${r.finishTick}:${r.estimated ? 'e' : 'f'}`).join(' ');

test('3 clients + 5 host bots, 20 % loss: every client ends with identical final standings', async () => {
  const { hub, nets } = await setup();
  const [host, b, c] = nets;
  assert.equal(host.isHost(), true);
  assert.equal(b.isHost(), false);
  assert.deepEqual([host.mySlot, b.mySlot, c.mySlot], [5, 6, 7]);
  // canonical looks: the same names / heroes on every client, humans from their profile
  for (let s = 0; s < 8; s++) {
    const names = nets.map((n) => n.race.karts[n.kartOf(s)].name);
    const heroes = nets.map((n) => n.race.karts[n.kartOf(s)].hero);
    assert.equal(new Set(names).size, 1, `slot ${s} names ${names}`);
    assert.equal(new Set(heroes).size, 1, `slot ${s} heroes ${heroes}`);
  }
  assert.equal(b.race.karts[b.kartOf(5)].name, 'Ann');
  assert.equal(b.race.karts[b.kartOf(5)].hero, 'pepe');
  assert.equal(b.race.karts[b.kartOf(5)].puppet, 'human');
  assert.equal(b.race.karts[b.kartOf(0)].puppet, 'bot');
  assert.ok(!host.race.karts[host.kartOf(0)].puppet, 'host simulates the bots');

  // mid-race: B sees the host's bots and C's kart close to where they really are
  let checked = 0;
  const err = [];
  const fired = run(hub, nets, {
    until: () => nets.every((n) => n.standings().final),
    onFrame: () => {
      if (host.race.tick > 1200 && host.race.tick < 2000 && host.race.tick % 97 === 0 && b.race.phase === 'racing') {
        for (const s of [0, 3, 7]) {
          const real = (s === 7 ? c : host).race.karts[(s === 7 ? c : host).kartOf(s)];
          const seen = b.race.karts[b.kartOf(s)];
          if (real.resetTicks > 0 || real.finished) continue;
          err.push(Math.hypot(real.x - seen.x, real.z - seen.z));
          checked++;
        }
      }
    },
  });
  assert.ok(checked > 5);
  err.sort((x, y) => x - y);
  const median = err[err.length >> 1];
  // ~13 ticks (bots) / ~7 ticks (humans) + latency behind at ~35 m/s
  assert.ok(median < 12, `median puppet lag ${median.toFixed(1)} m`);
  assert.ok(fired.items > 0, 'items were used');

  const st = nets.map((n) => n.standings());
  for (const s of st) assert.equal(s.final, true);
  assert.equal(key(st[1]), key(st[0]), 'B == host');
  assert.equal(key(st[2]), key(st[0]), 'C == host');
  assert.equal(st[0].rows.length, 8);
  // every human finished, with the finish tick its own client measured
  for (const n of nets) {
    const me = n.race.karts[n.race.playerId];
    assert.equal(me.finished, true);
    const row = st[0].rows.find((r) => r.slot === n.mySlot);
    assert.equal(row.finishTick, me.finishTick);
    assert.equal(row.estimated, false);
    assert.equal(n.standings().rows.find((r) => r.isMe).slot, n.mySlot);
  }
  // results object for the UI (local kart ids)
  const res = b.result();
  assert.equal(res.online, true);
  assert.equal(res.table.length, 8);
  assert.equal(res.table.find((r) => r.isPlayer).id, 0);
  // budgets
  for (const n of nets) {
    const s = n.stats();
    for (const [k, v] of Object.entries(s.maxBytes)) assert.ok(v < MAX_MESSAGE_BYTES, `${k} ${v} B`);
    assert.ok(s.dropped === 0, `rate cap dropped ${s.dropped}`);
    assert.ok(s.peakPerSec < 25, `${n.selfId} peaked at ${s.peakPerSec} msgs/s`);
  }
  for (const n of nets) n.dispose();
});

test('host leaves mid-race: the next joiner takes over the bots and publishes the results', async () => {
  const { hub, nets, transports } = await setup({ loss: 0.05, seed: 777 });
  const [host, b, c] = nets;
  let hostEvents = 0;
  b.onEvent((type, d) => {
    if (type === 'host') {
      hostEvents++;
      assert.equal(d.hostId, 'bbbbbb');
    }
  });
  let left = false;
  run(hub, nets, {
    until: () => [b, c].every((n) => n.standings().final),
    onFrame: () => {
      if (!left && host.race.tick >= 1500) {
        left = true;
        host.disposed = true;
        host.dispose();
        transports[0].leave();
      }
    },
  });
  assert.equal(hostEvents, 1);
  assert.equal(b.isHost(), true);
  assert.equal(c.hostId, 'bbbbbb');
  // bots kept racing on B: they are simulated there now, and finished
  const bot = b.race.karts[b.kartOf(0)];
  assert.ok(!bot.puppet);
  // the departed human became a bot driven by B
  const ann = b.race.karts[b.kartOf(5)];
  assert.ok(!ann.puppet);
  assert.equal(key(c.standings()), key(b.standings()));
  for (const n of [b, c]) assert.equal(n.race.karts[n.race.playerId].finished, true);
  for (const n of [b, c]) n.dispose();
});

test('shared clock: ticksDue follows the start time; rates fit the Supabase budget', async () => {
  const { hub, nets, go } = await setup({ loss: 0 });
  const n = nets[1];
  assert.equal(n.ticksDue(go.startAtLocal - 50), 0);
  assert.equal(n.ticksDue(go.startAtLocal + 1000 / 60 + 1), 1);
  assert.equal(n.ticksDue(go.startAtLocal + 5000), 8, 'catch-up is capped per frame');
  assert.ok(n.msToStart(go.startAtLocal - 50) === 50);
  assert.equal(pickRates(3, 'local'), 15);
  assert.equal(pickRates(1), 15);
  for (const humans of [2, 3, 4]) {
    const hz = pickRates(humans);
    assert.ok(hz >= 3 && hz <= 15);
    if (hz > 3) assert.ok(roomEventsPerSec(humans, hz) <= 100, `${humans} humans at ${hz} Hz`);
  }
  assert.ok(pickRates(2) >= 10, 'two friends stay smooth on the free plan');
  assert.equal(roomFits(4), true);
  assert.equal(roomFits(8), false, 'a full room of humans needs a paid plan');
  assert.equal(roomFits(8, 'supabase', 2000), true);
  assert.equal(roomFits(8, 'local'), true);
  const looks = botLooks(1, ['pepe', 'bonk'], 6);
  assert.equal(looks.length, 6);
  assert.ok(!looks.some((l) => l.livery.character === 'pepe' || l.livery.character === 'bonk'));
  for (const x of nets) x.dispose();
  hub.advance(10);
});

test('a guest reconnecting mid-race stays human; one gone longer becomes a bot and is human again on return', async () => {
  const { hub, nets, transports } = await setup({ loss: 0.05, seed: 2024 });
  const [host, b, c] = nets;
  const cSlot = c.mySlot;
  const kind = (n) => n.remoteKarts().find((r) => r.slot === cSlot);
  const left = [];
  const back = [];
  host.onEvent((type, d) => (type === 'left' ? left.push(d.slot) : type === 'back' ? back.push(d.slot) : null));
  let phase = 0;
  let at = 0;
  const drop = () => {
    transports[2].leave();
    transports[2].room = null;
  };
  const rejoin = () => transports[2].join('RACE01', PROFILES[2]);
  const seen = [];
  run(hub, nets, {
    until: () => [host, b, c].every((n) => n.standings().final),
    onFrame: (t) => {
      const tick = host.race.tick;
      if (phase === 0 && tick >= 600) {
        phase = 1;
        at = t;
        drop(); // a short reconnect (1.2 s, under LEAVE_GRACE_MS)
      } else if (phase === 1 && t - at >= 1200) {
        phase = 2;
        rejoin();
      } else if (phase === 2 && t - at >= 3000) {
        phase = 3;
        seen.push(['short', kind(host).kind, kind(host).simulatedHere, kind(b).kind]);
        at = t;
        drop(); // a long drop (5 s): a bot takes over
      } else if (phase === 3 && t - at >= 5000) {
        phase = 4;
        seen.push(['long', kind(host).kind, kind(host).simulatedHere, kind(b).kind]);
        rejoin();
        at = t;
      } else if (phase === 4 && t - at >= 1500) {
        phase = 5;
        seen.push(['back', kind(host).kind, kind(host).simulatedHere, kind(b).kind]);
      }
    },
  });
  assert.deepEqual(seen, [
    ['short', 'human', false, 'human'],
    ['long', 'bot', true, 'bot'],
    ['back', 'human', false, 'human'],
  ]);
  assert.deepEqual(left, [cSlot]);
  assert.deepEqual(back, [cSlot]);
  // C never stopped driving its own kart and finished; everyone agrees on the standings
  assert.equal(c.race.karts[c.race.playerId].finished, true);
  assert.equal(key(b.standings()), key(host.standings()));
  assert.equal(key(c.standings()), key(host.standings()));
  for (const n of nets) n.dispose();
});

test('the host losing sight of everybody for a while hands the bots back when the room reappears', async () => {
  const { hub, nets, transports } = await setup({ loss: 0.05, seed: 31337 });
  const [host, b, c] = nets;
  const hosts = [];
  b.onEvent((type, d) => type === 'host' && hosts.push(d.hostId));
  let phase = 0;
  let at = 0;
  run(hub, nets, {
    until: () => [host, b, c].every((n) => n.standings().final),
    onFrame: (t) => {
      if (phase === 0 && host.race.tick >= 600) {
        phase = 1;
        at = t;
        // B is cut off (its socket reconnects for 5 s): it sees nobody, everybody misses it
        transports[1].leave();
        transports[1].room = null;
        transports[1].list = [transports[1].me];
        transports[1]._emit('presence', [{ ...transports[1].me }]);
      } else if (phase === 1 && t - at >= 5000) {
        phase = 2;
        assert.equal(b.isHost(), true, 'alone, B simulates the bots');
        transports[1].join('RACE01', PROFILES[1]);
      }
    },
  });
  assert.equal(phase, 2);
  assert.equal(b.isHost(), false);
  assert.deepEqual(hosts, ['bbbbbb', 'aaaaaa']);
  const bot = b.race.karts[b.kartOf(0)];
  assert.ok(bot.puppet === 'bot' || bot.finished, 'bots are the host\'s puppets again on B');
  assert.equal(key(b.standings()), key(host.standings()));
  assert.equal(key(c.standings()), key(host.standings()));
  for (const n of nets) n.dispose();
});
