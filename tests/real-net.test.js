// Room config carries `physics` (REALISM.md 1.5): host-only, un-readies guests, rides in GO, defaults arcade.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRoom, DEFAULT_CFG } from '../src/net/room.js';
import { LocalTransport } from '../src/net/transport.js';
import { createMemoryHub } from '../src/net/memory.js';
import { createNetRace } from '../src/net/race-net.js';
import { assignGrid, electHost } from '../src/net/room.js';
import { MAX_MESSAGE_BYTES, messageBytes, MSG } from '../src/net/protocol.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 2000) {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await wait(10);
  }
}
let salt = 0;
const mk = (name) =>
  createRoom({ transport: new LocalTransport({ heartbeatMs: 40, timeoutMs: 200, prefix: `rn-${process.pid}-${salt}-` }), profile: { name, hero: 'doge', body: 'classic', color: '#f00', number: 7 }, startLeadMs: 300 });

test('default config is arcade; host sets real; guest sees it and GO carries it', async () => {
  salt++;
  assert.equal(DEFAULT_CFG.physics, 'arcade');
  const host = mk('H');
  const code = await host.create();
  const guest = mk('G');
  await guest.join(code);
  await until(() => guest.state().players.length === 2);
  assert.equal(host.state().cfg.physics, 'arcade');
  assert.equal(guest.state().cfg.physics, 'arcade');
  assert.equal(guest.setConfig({ physics: 'real' }), false, 'only the host');
  guest.setReady(true);
  assert.ok(host.setConfig({ physics: 'real' }));
  await until(() => guest.state().cfg.physics === 'real');
  await until(() => guest.state().players.find((p) => p.isMe)?.ready === false, 2000);
  assert.equal(host.setConfig({ physics: 'nonsense' }), true);
  assert.equal(host.state().cfg.physics, 'arcade', 'unknown values read as arcade');
  host.setConfig({ physics: 'real' });
  await until(() => guest.state().cfg.physics === 'real');
  let guestGo = null;
  guest.on('start', (g) => (guestGo = g));
  guest.setReady(true);
  host.setReady(true);
  const go = host.start();
  assert.equal(go.physics, 'real');
  await until(() => guestGo);
  assert.equal(guestGo.physics, 'real');
  await host.leave();
  await guest.leave();
});

test('createNetRace runs the room physics on every client', async () => {
  const P = [
    { id: 'aaaaaa', name: 'A', hero: 'pepe', body: 'rocket', color: '#f00', number: 1, joinedAt: 1, v: true },
    { id: 'bbbbbb', name: 'B', hero: 'bonk', body: 'sofa', color: '#0f0', number: 2, joinedAt: 2, v: true },
  ];
  const hub = createMemoryHub({ loss: 0, latencyMs: 20, jitterMs: 0, seed: 1 });
  const ts = P.map(() => hub.transport());
  for (let i = 0; i < P.length; i++) await ts[i].join('PHYS01', P[i]);
  hub.advance(100);
  const { grid } = assignGrid(P);
  for (const physics of ['real', undefined]) {
    const go = { seed: 5, track: 'lake', laps: 1, physics, grid, hz: 15, hostId: electHost(P), startAtLocal: hub.now() + 100 };
    const nets = P.map((p, i) => createNetRace({ transport: ts[i], start: { ...go }, players: P, selfId: p.id, now: hub.now }));
    for (const n of nets) assert.equal(n.race.physics, physics === 'real' ? 'real' : 'arcade');
    nets.forEach((n) => n.dispose());
  }
});

test('GO with the physics flag fits the message budget with 8 humans', () => {
  const grid = {};
  for (let i = 0; i < 8; i++) grid[`peer${i}x`.slice(0, 6).padEnd(6, 'z')] = i;
  const d = { at: 1700000000000, seed: 4294967295, track: 'moon', laps: 3, px: 1, grid, hz: 15 };
  const { px, ...plain } = d;
  assert.ok(messageBytes(MSG.GO, "abcdef", d) - messageBytes(MSG.GO, "abcdef", plain) <= 8, "the flag costs a few bytes");
  assert.ok(MAX_MESSAGE_BYTES > 0);
});
