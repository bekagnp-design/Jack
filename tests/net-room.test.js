// Rooms (src/net/room.js) over the LocalTransport (Node has BroadcastChannel built in).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createRoom, electHost, assignGrid, makeRoomCode, normalizeRoomCode, roomCodeFromUrl, roomLink,
  telegramShareUrl, estimateOffset, pingSample, CODE_ALPHABET,
} from '../src/net/room.js';
import { LocalTransport } from '../src/net/transport.js';
import { MSG } from '../src/net/protocol.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 2000, what = 'condition') {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`);
    await wait(10);
  }
}
let roomSalt = 0;
const fastLocal = (extra = {}) => new LocalTransport({ heartbeatMs: 40, timeoutMs: 200, prefix: `test-${process.pid}-${roomSalt}-`, ...extra });
const mkRoom = (name, extra = {}) => createRoom({ transport: fastLocal(extra.transport), profile: { name, hero: 'doge', body: 'classic', color: '#f00', number: 7 }, startLeadMs: 300, ...extra.room });

test('room codes: alphabet, normalisation, links', () => {
  let i = 0;
  const seq = [0, 0.99, 0.5, 0.25, 0.75, 0.1];
  const c = makeRoomCode(() => seq[i++ % seq.length]);
  assert.equal(c.length, 6);
  for (const ch of c) assert.ok(CODE_ALPHABET.includes(ch));
  for (let k = 0; k < 200; k++) {
    const r = makeRoomCode();
    assert.equal(normalizeRoomCode(r), r);
  }
  assert.equal(normalizeRoomCode(' k7qx-2m '), 'K7QX2M');
  assert.equal(normalizeRoomCode('K7QX2'), null);
  assert.equal(normalizeRoomCode('K7QX0M'), null, '0 is not in the alphabet');
  assert.equal(roomCodeFromUrl('?room=k7qx2m&net=local'), 'K7QX2M');
  assert.equal(roomCodeFromUrl('?foo=1'), null);
  assert.equal(roomCodeFromUrl('', 'room_K7QX2M'), 'K7QX2M', 'Telegram start_param');
  const link = roomLink('K7QX2M', 'https://host.example/Jack/?test=1&net=local#x');
  assert.equal(link, 'https://host.example/Jack/?net=local&room=K7QX2M');
  assert.match(telegramShareUrl(link), /^https:\/\/t\.me\/share\/url\?url=https%3A%2F%2Fhost\.example/);
});

test('electHost: earliest settled joiner, ties by id, unsettled only as fallback', () => {
  assert.equal(electHost([]), null);
  const P = (id, joinedAt, v = true) => ({ id, joinedAt, v });
  assert.equal(electHost([P('b', 5), P('a', 9), P('c', 7)]), 'b');
  assert.equal(electHost([P('b', 5), P('a', 5)]), 'a');
  assert.equal(electHost([P('x', 1, false), P('y', 4)]), 'y', 'a not-yet-settled newcomer never steals the host');
  assert.equal(electHost([P('x', 3, false), P('y', 2, false)]), 'y');
  // migration: host leaves -> next earliest
  const list = [P('h', 1), P('p', 2), P('q', 3)];
  assert.equal(electHost(list.filter((p) => p.id !== 'h')), 'p');
});

test('assignGrid: humans on the last slots in join order, bots in front', () => {
  const ps = [{ id: 'c', joinedAt: 3 }, { id: 'a', joinedAt: 1 }, { id: 'b', joinedAt: 2 }];
  const { grid, botSlots } = assignGrid(ps);
  assert.deepEqual(grid, { a: 5, b: 6, c: 7 });
  assert.deepEqual(botSlots, [0, 1, 2, 3, 4]);
  const eight = Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, joinedAt: i }));
  const g8 = assignGrid(eight);
  assert.equal(Object.keys(g8.grid).length, 8);
  assert.deepEqual(g8.botSlots, []);
  assert.equal(g8.grid.p8, undefined);
});

test('clock offset: min-RTT sample wins', () => {
  // host clock 5000 ms ahead; samples with asymmetric delay on the slow one
  const s = [pingSample(0, 5000 + 80, 100), pingSample(200, 5000 + 220, 240), pingSample(400, 5000 + 500, 700)];
  const e = estimateOffset(s);
  assert.equal(e.rtt, 40);
  assert.equal(e.offset, 5000);
  assert.deepEqual(estimateOffset([]), { offset: 0, rtt: -1 });
});

test('lobby over LocalTransport: create, join, host, config, ready, start, migration', async (t) => {
  roomSalt++;
  const host = mkRoom('Host');
  const code = await host.create();
  assert.equal(code.length, 6);
  await until(() => host.state().isHost, 1000, 'creator becomes host');

  await wait(5); // distinct joinedAt
  // guest B has a clock 5 s AHEAD of the host; guest C is 60 s BEHIND (must not become host)
  const b = mkRoom('B', { room: { now: () => Date.now() + 5000 } });
  const c = mkRoom('C', { room: { now: () => Date.now() - 60000 } });
  await b.join(code.toLowerCase());
  await until(() => host.state().players.length === 2, 1000, 'B visible');
  await c.join(code);
  t.after(async () => {
    for (const r of [host, b, c]) await r.leave();
  });
  const all = [host, b, c];
  await until(() => all.every((r) => r.state().players.length === 3), 2000, 'everybody sees 3 players');
  for (const r of all) assert.equal(r.state().hostId, host.id, 'same host everywhere');
  const order = host.state().players.map((p) => p.name);
  assert.deepEqual(order, ['Host', 'B', 'C']);
  assert.deepEqual(b.state().players.map((p) => p.name), order, 'same join order everywhere');
  assert.equal(b.state().players[0].isHost, true);

  // host config reaches guests through presence
  assert.equal(b.setConfig({ track: 'moon' }), false, 'guests cannot configure');
  host.setConfig({ track: 'city', laps: 2 });
  await until(() => b.state().cfg.track === 'city' && c.state().cfg.laps === 2, 1000, 'cfg propagates');

  // ready flags
  b.setReady(true);
  c.setReady(true);
  await until(() => host.state().allReady, 1000, 'all ready');

  // clock sync: B is 5 s ahead => offset (host - B) ~ -5000; C ~ +60000
  await until(() => b.state().clock.rtt >= 0 && c.state().clock.rtt >= 0, 2000, 'pongs');
  assert.ok(Math.abs(b.state().clock.offset + 5000) < 50, `B offset ${b.state().clock.offset}`);
  assert.ok(Math.abs(c.state().clock.offset - 60000) < 50, `C offset ${c.state().clock.offset}`);

  // start: everybody gets the same seed / grid and the same wall-clock start moment
  const starts = new Map();
  for (const r of all) r.on('start', (g) => starts.set(r.id, g));
  assert.equal(b.start(), null, 'guests cannot start');
  const go = host.start();
  assert.ok(go);
  await until(() => starts.size === 3, 1000, 'start everywhere');
  const gs = all.map((r) => starts.get(r.id));
  for (const g of gs) {
    assert.equal(g.seed, go.seed);
    assert.equal(g.track, 'city');
    assert.equal(g.laps, 2);
    assert.deepEqual(g.grid, go.grid);
  }
  assert.deepEqual(gs.map((g) => g.mySlot), [5, 6, 7]);
  // startAtLocal is in each client's own clock: convert back to real time
  const realStart = [gs[0].startAtLocal, gs[1].startAtLocal - 5000, gs[2].startAtLocal + 60000];
  for (const r of realStart) assert.ok(Math.abs(r - realStart[0]) < 50, `start skew ${r - realStart[0]} ms`);
  await until(() => b.state().hostPhase === 'racing', 1000, 'host phase racing');

  // back to lobby
  let lobbies = 0;
  b.on('lobby', () => lobbies++);
  host.backToLobby();
  await until(() => lobbies === 1 && b.state().phase === 'lobby', 1000, 'lobby');

  // host migration: host leaves -> B (next joiner) becomes host everywhere, cfg kept
  const migrated = [];
  b.on('host', (id) => migrated.push(id));
  await host.leave();
  await until(() => b.state().players.length === 2 && c.state().players.length === 2, 1000, 'host gone');
  assert.equal(b.state().hostId, b.id);
  assert.equal(c.state().hostId, b.id);
  assert.equal(b.state().isHost, true);
  assert.deepEqual(migrated, [b.id]);
  assert.equal(c.state().cfg.track, 'city', 'new host keeps the config');
  // new host can start; C re-synced its clock to B (C is 65 s behind B)
  await until(() => Math.abs(c.state().clock.offset - 65000) < 50, 2000, 'C re-syncs to the new host');
  assert.ok(b.start());
});

test('a silent member (crashed tab) times out and the host migrates', async (t) => {
  roomSalt++;
  const h = mkRoom('H');
  const code = await h.create();
  await wait(5);
  const g = mkRoom('G');
  await g.join(code);
  t.after(async () => {
    await g.leave();
  });
  await until(() => g.state().players.length === 2, 1000, 'joined');
  assert.equal(g.state().hostId, h.id);
  // simulate a crash: stop heartbeats without a bye
  const tr = h.transport;
  clearInterval(tr._timer);
  tr.joined = false;
  await until(() => g.state().players.length === 1, 2000, 'timeout');
  assert.equal(g.state().isHost, true);
  tr.ch.close();
});

test('room is capped at 8 players: the 9th joiner gets "full" and leaves', async (t) => {
  roomSalt++;
  const rooms = [];
  const first = mkRoom('P0');
  const code = await first.create();
  rooms.push(first);
  for (let i = 1; i < 9; i++) {
    await wait(3);
    const r = mkRoom(`P${i}`);
    await r.join(code);
    rooms.push(r);
  }
  t.after(async () => {
    for (const r of rooms) await r.leave();
  });
  let full = false;
  rooms[8].on('full', () => (full = true));
  await until(() => full || rooms[8].state().phase === 'full', 2000, '9th sees full');
  await until(() => rooms.slice(0, 8).every((r) => r.state().players.length === 8), 2000, 'others see 8');
  assert.ok(!first.state().players.some((p) => p.name === 'P8'));
});

test('LocalTransport: messages route by type, never echo, latency option delays', async (t) => {
  roomSalt++;
  const a = fastLocal();
  const b = fastLocal({ latencyMs: 60 });
  await a.join('ROOMAA', { id: 'aaaaaa' });
  await b.join('ROOMAA', { id: 'bbbbbb' });
  t.after(async () => {
    await a.leave();
    await b.leave();
  });
  await until(() => a.presence().length === 2 && b.presence().length === 2, 1000, 'presence');
  const got = [];
  a.on(MSG.STATE, () => assert.fail('self echo'));
  b.on(MSG.STATE, (d, from) => got.push({ d, from, at: Date.now() }));
  const sentAt = Date.now();
  assert.equal(a.send(MSG.STATE, 'AAAA'), true);
  await until(() => got.length === 1, 1000, 'delivery');
  assert.equal(got[0].from, 'aaaaaa');
  assert.ok(got[0].at - sentAt >= 50, 'latency applied');
  // unsubscribe works
  const off = b.on(MSG.FIRE, () => assert.fail('unsubscribed handler called'));
  off();
  a.send(MSG.FIRE, [1]);
  await wait(100);
});

test('late joiner during a race waits politely for the next one; GO carries the send rate', async (t) => {
  roomSalt++;
  const h = mkRoom('H');
  const code = await h.create();
  await wait(5);
  const g = mkRoom('G');
  await g.join(code);
  await until(() => h.state().players.length === 2, 1000, 'joined');
  let go = null;
  g.on('start', (d) => (go = d));
  const mine = h.start({ hz: 12 });
  assert.equal(mine.hz, 12);
  assert.equal(mine.players.length, 2);
  await until(() => go, 1000, 'start');
  assert.equal(go.hz, 12);
  assert.equal(go.players.find((p) => p.isHost).name, 'H');
  // a third player arrives mid-race
  await wait(5);
  const late = mkRoom('L');
  let waited = 0;
  late.on('waiting', () => waited++);
  await late.join(code);
  t.after(async () => {
    for (const r of [h, g, late]) await r.leave();
  });
  await until(() => late.state().waiting, 1000, 'waiting flag');
  assert.equal(late.state().phase, 'lobby');
  assert.equal(late.lastStart(), null);
  h.backToLobby();
  await until(() => !late.state().waiting, 1000, 'race over');
  assert.equal(waited, 0, 'no GO was seen by the late joiner');
});

test('the host changing track / laps un-readies the guests (once), not on join', async (t) => {
  roomSalt++;
  const host = mkRoom('Host');
  const g = mkRoom('Guest');
  t.after(async () => {
    await g.leave();
    await host.leave();
  });
  await host.create();
  host.setConfig({ track: 'moon', laps: 2 });
  await g.join(host.code);
  await until(() => g.state().cfg.track === 'moon', 2000, 'guest sees the config');
  const unready = [];
  g.on('unready', (c) => unready.push(c.track));
  g.setReady(true);
  await until(() => host.state().allReady, 2000, 'guest ready on the host');
  assert.deepEqual(unready, [], 'joining / readying is no config change');
  host.setConfig({ laps: 2 }); // same config: nothing happens
  await wait(150);
  assert.equal(g.state().players.find((p) => p.isMe).ready, true);
  host.setConfig({ track: 'city' });
  await until(() => g.state().cfg.track === 'city', 2000, 'new track');
  await until(() => !host.state().allReady, 2000, 'host sees the guest not ready');
  assert.equal(g.state().players.find((p) => p.isMe).ready, false);
  assert.deepEqual(unready, ['city']);
  // not ready: a further change does not fire again
  host.setConfig({ laps: 4 });
  await until(() => g.state().cfg.laps === 4, 2000, 'laps');
  assert.deepEqual(unready, ['city']);
});
