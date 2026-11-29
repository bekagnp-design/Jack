// Online play glue: lobby input helpers, error mapping, GO / LOBBY repeats (src/ui/lobby.js,
// src/online.js, src/net/room.js). The lobby DOM itself is covered by the Playwright run
// (NETCODE.md "Testing").
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, cleanCodeInput, NAME_MAX } from '../src/ui/lobby.js';
import { errorCode } from '../src/online.js';
import { createRoom, REPEAT_MS } from '../src/net/room.js';
import { LocalTransport, NetError } from '../src/net/transport.js';
import { MSG } from '../src/net/protocol.js';
import { roomFits } from '../src/net/race-net.js';
import { STRINGS } from '../src/ui/i18n.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms = 3000, what = 'condition') {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error(`timeout waiting for ${what}`);
    await wait(10);
  }
}
const tp = () => new LocalTransport({ heartbeatMs: 40, timeoutMs: 400, prefix: `t-online-${process.pid}-` });
const mk = (name) => createRoom({ transport: tp(), profile: { name, hero: 'doge', body: 'classic', color: '#f00', number: 7 }, startLeadMs: 300 });

test('lobby input helpers: names and room codes', () => {
  assert.equal(cleanName('  Ana   Beka \n'), 'Ana Beka');
  assert.equal(cleanName('<b>x</b>'), 'bx/b');
  assert.equal(cleanName('ა'.repeat(40)).length, NAME_MAX);
  assert.equal(cleanName(''), '');
  assert.equal(cleanCodeInput('k7q-x2m'), 'K7QX2M');
  assert.equal(cleanCodeInput('abc0o1i234567'), 'ABC234', '0 / O / 1 / I are not code characters; max 6');
});

test('errorCode: NetError codes pass through, bad codes are recognised', () => {
  assert.equal(errorCode(new NetError('unreachable', 'x')), 'unreachable');
  assert.equal(errorCode(new NetError('refused', 'x')), 'refused');
  assert.equal(errorCode(new Error('bad room code')), 'bad_code');
  assert.equal(errorCode(null), 'generic');
});

test('every net_* string exists in Georgian and English; free-plan warning for 5+ humans', () => {
  const keys = Object.keys(STRINGS.en).filter((k) => k.startsWith('net_') || k.startsWith('friends'));
  assert.ok(keys.length > 40);
  for (const k of keys) assert.ok(STRINGS.ka[k], `ka missing ${k}`);
  for (const k of ['unavailable', 'unreachable', 'refused', 'offline', 'bad_code', 'full', 'closed']) assert.ok(STRINGS.en['net_err_' + k]);
  assert.equal(roomFits(2, 'supabase'), true);
  assert.equal(roomFits(6, 'supabase'), false);
  assert.equal(roomFits(8, 'local'), true);
});

test('GO and LOBBY are repeated: a lost first broadcast still starts / returns the guest, once', async (t) => {
  const host = mk('Host');
  const guest = mk('Guest');
  t.after(async () => {
    await host.leave();
    await guest.leave();
  });
  const code = await host.create();
  await guest.join(code);
  await until(() => guest.state().hostId === host.id && host.state().players.length === 2, 3000, 'lobby');
  // drop the first GO and the first LOBBY the host sends
  const send = host.transport.send.bind(host.transport);
  const dropped = new Set();
  host.transport.send = (type, d) => {
    if ((type === MSG.GO || type === MSG.LOBBY) && !dropped.has(type)) {
      dropped.add(type);
      return true;
    }
    return send(type, d);
  };
  let starts = 0;
  let lobbies = 0;
  guest.on('start', () => starts++);
  guest.on('lobby', () => lobbies++);
  host.start();
  await until(() => starts === 1, 3000, 'guest start from a repeated GO');
  await wait(REPEAT_MS[REPEAT_MS.length - 1] + 200);
  assert.equal(starts, 1, 'repeats do not start the race twice');
  assert.equal(guest.state().phase, 'racing');
  host.backToLobby();
  await until(() => lobbies === 1, 3000, 'guest lobby from a repeated LOBBY');
  await wait(REPEAT_MS[REPEAT_MS.length - 1] + 200);
  assert.equal(lobbies, 1);
  assert.equal(guest.state().phase, 'lobby');
});

test('puppet buffer: the delay grows to cover late arrivals (no extrapolate-and-snap on a slow link)', async () => {
  const { createPuppetBuffer, delayFor, MAX_EXTRA_DELAY } = await import('../src/net/interp.js');
  const base = delayFor(4);
  const buf = createPuppetBuffer({ delay: base, maxExtrap: 12 });
  const LAG = 12; // states arrive 12 ticks (200 ms) after the tick they describe
  let maxStep = 0;
  let prev = null;
  for (let now = 0; now < 600; now++) {
    const sent = now - LAG;
    if (sent >= 0 && sent % 4 === 0) buf.push(sent, { x: sent * 0.4, z: 0, y: 0, heading: 0, speed: 24, progress: sent * 0.4, flags: 0, flags2: 0 }, now);
    const s = buf.sample(now);
    if (s && prev && now > 200) maxStep = Math.max(maxStep, Math.abs(s.x - prev.x));
    if (s) prev = s;
  }
  assert.ok(buf.currentDelay() > base && buf.currentDelay() <= base + MAX_EXTRA_DELAY, `delay ${buf.currentDelay()}`);
  assert.ok(buf.currentDelay() >= LAG + 2, 'covers the lag');
  assert.ok(maxStep < 0.5, `smooth: max step ${maxStep} m per tick (0.4 expected)`);
  assert.equal(buf.delay, base, 'base delay unchanged (race-net compares it)');
});
