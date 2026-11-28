// Online wire format (src/net/protocol.js) and transport selection / Supabase adapter.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MSG, MAX_MESSAGE_BYTES, KART_RECORD_BYTES, EV, HIT_KIND, toB64, fromB64, packKartState, unpackKartState,
  packBotStates, unpackBotStates, encodeEvent, decodeEvent, encodeStateMsg, decodeStateMsg, decodeEventList,
  encodeResults, decodeResults, messageBytes, readEnvelope,
} from '../src/net/protocol.js';
import {
  netAvailable, transportKind, createTransport, SupabaseTransport, parsePresenceState, NetError, localOptsFromUrl,
} from '../src/net/transport.js';
import { SUPABASE_URL, SUPABASE_KEY } from '../src/net/config.js';
import { PF, PF2 } from '../src/sim/puppet.js';

const ID = 'abc123'; // peer ids are 6 characters
const S = {
  x: -311.4, z: 457.9, y: 9.53, heading: -3.1, speed: 31.27, steer: -0.5, slip: 0.21, lap: 3, progress: 2950.3,
  item: 'ball', flags: PF.SPIN | PF.SHIELD | PF.GAS, flags2: PF2.RESET | PF2.DRIFT_R | PF2.RAM,
};

test('base64url round-trips every length', () => {
  for (let n = 0; n < 40; n++) {
    const b = new Uint8Array(n).map((_, i) => (i * 37 + n) & 255);
    const s = toB64(b);
    assert.match(s, /^[A-Za-z0-9_-]*$/);
    assert.deepEqual([...fromB64(s)], [...b]);
  }
  assert.throws(() => fromB64('a'));
  assert.throws(() => fromB64('ab$d'));
});

test('kart state packs into 19 bytes / 26 chars and round-trips within quantization', () => {
  const str = packKartState(12345, S);
  assert.equal(str.length, 26);
  assert.equal(KART_RECORD_BYTES, 17);
  const r = unpackKartState(str);
  assert.equal(r.tick, 12345);
  assert.ok(Math.abs(r.x - S.x) <= 1 / 64 + 1e-9);
  assert.ok(Math.abs(r.z - S.z) <= 1 / 64 + 1e-9);
  assert.ok(Math.abs(r.y - S.y) <= 0.005 + 1e-9);
  assert.ok(Math.abs(r.heading - S.heading) < 1e-4);
  assert.ok(r.heading >= -Math.PI && r.heading < Math.PI);
  assert.ok(Math.abs(r.speed - S.speed) <= 0.005 + 1e-9);
  assert.ok(Math.abs(r.steer - S.steer) < 0.01);
  assert.ok(Math.abs(r.slip - S.slip) < 0.006);
  assert.ok(Math.abs(r.progress - S.progress) <= 1 / 8 + 1e-9);
  assert.equal(r.lap, 3);
  assert.equal(r.item, 'ball');
  assert.equal(r.flags, S.flags);
  assert.equal(r.flags2, S.flags2);
  // grid: negative progress, lap 0, no item; ticks wrap at 16 bits
  const g = unpackKartState(packKartState(70000, { ...S, progress: -12.5, lap: 0, item: null, heading: 1, flags: 0, flags2: 0 }));
  assert.equal(g.tick, 70000 & 0xffff);
  assert.equal(g.progress, -12.5);
  assert.equal(g.lap, 0);
  assert.equal(g.item, null);
  assert.equal(g.flags2, 0);
  // out-of-range values clamp instead of wrapping
  const c = unpackKartState(packKartState(1, { ...S, x: 5000, z: -5000, progress: 1e6 }));
  assert.ok(c.x > 1000 && c.z < -1000 && c.progress > 16000);
  // garbage is rejected
  assert.equal(unpackKartState('xx'), null);
  assert.equal(unpackKartState(42), null);
});

test('bot batch: 7 bots in one message under the size budget', () => {
  const bots = [6, 0, 1, 2, 3, 4, 5].map((slot) => ({ slot, state: { ...S, x: slot * 10 } }));
  const str = packBotStates(999, bots);
  const r = unpackBotStates(str);
  assert.equal(r.tick, 999);
  assert.deepEqual(r.bots.map((b) => b.slot), [0, 1, 2, 3, 4, 5, 6]);
  for (const b of r.bots) assert.ok(Math.abs(b.state.x - b.slot * 10) < 0.02);
  const bytes = messageBytes(MSG.BOTS, ID, str);
  assert.ok(bytes < MAX_MESSAGE_BYTES, `bots message ${bytes} B`);
  assert.equal(unpackBotStates(str.slice(0, -4)), null, 'truncated batch rejected');
  assert.deepEqual(unpackBotStates(packBotStates(5, [])).bots, []);
});

const EVENTS = [
  { kind: 'fire', seq: 41, age: 3, slot: 7, type: 'rocket', net: 12, x: -311.25, z: 457.875, y: 9.5, heading: -2.5, speed: 57.3, dir: -1, target: 3 },
  { kind: 'fire', seq: 42, age: 0, slot: 2, type: 'ball', net: 50013, x: 1.5, z: 2.25, y: -1.2, heading: 0.75, speed: 41.2, dir: 1, target: -1 },
  { kind: 'fire', seq: 43, age: 0, slot: 2, type: 'trap', net: 50014, x: 1.5, z: 2.25, y: 0, heading: 0.75, speed: 0, dir: 1, target: -1 },
  { kind: 'use', seq: 44, age: 1, slot: 0, type: 'turbo' },
  { kind: 'pick', seq: 45, age: 2, slot: 4, box: 11 },
  { kind: 'hit', seq: 46, age: 0, victim: 2, by: 7, cause: 'ball', hitKind: HIT_KIND.HIT, net: { o: 7, s: 12 } },
  { kind: 'hit', seq: 47, age: 0, victim: 1, by: -1, cause: 'skill', hitKind: HIT_KIND.SLOWED, net: null },
  { kind: 'boom', seq: 48, age: 5, net: { o: 0, s: 3 }, x: 10.5, z: -20.25 },
  { kind: 'skill', seq: 49, age: 0, slot: 5, target: 4 },
  { kind: 'finish', seq: 50, age: 0, slot: 5, finishTick: 8123, bestLapTicks: 2501 },
];

test('event tuples round-trip; malformed tuples are rejected', () => {
  for (const e of EVENTS) {
    const d = decodeEvent(encodeEvent(e));
    assert.ok(d, e.kind);
    assert.deepEqual({ ...d, ...(d.heading !== undefined ? { heading: Math.round(d.heading * 1000) / 1000 } : {}) }, e);
  }
  assert.equal(encodeEvent(EVENTS[0])[0], EV.FIRE);
  assert.equal(decodeEvent([EV.FIRE, 1, 0, 9, 1, 0, 0, 0, 0, 0, 1, -1, 0]), null, 'slot 9');
  assert.equal(decodeEvent([EV.FIRE, 1, 0, 1, 3, 0, 0, 0, 0, 0, 1, -1, 0]), null, 'turbo is not a world item');
  assert.equal(decodeEvent([EV.PICK, 1, 0, 1]), null, 'short');
  assert.equal(decodeEvent([EV.HIT, 1, 0, 1, 2, 99, 0, -1, -1]), null, 'bad cause');
  assert.equal(decodeEvent([99, 1, 0]), null);
  assert.equal(decodeEvent([EV.PICK, 1, 0, 1, 1.5]), null, 'floats');
  assert.equal(decodeEvent('nope'), null);
  assert.deepEqual(decodeEventList([encodeEvent(EVENTS[4]), [1, 2], 'x']).map((e) => e.kind), ['pick']);
});

test('state message: state + piggybacked events, every message under 200 bytes', () => {
  const st = packKartState(21600, S);
  const d = encodeStateMsg(st, [encodeEvent(EVENTS[0]), encodeEvent(EVENTS[5]), encodeEvent(EVENTS[9])]);
  const m = decodeStateMsg(d);
  assert.equal(m.state.tick, 21600);
  assert.deepEqual(m.events.map((e) => e.kind), ['fire', 'hit', 'finish']);
  assert.equal(decodeStateMsg([42]), null);
  assert.equal(decodeStateMsg('x'), null);

  const rows = [0, 1, 2, 3, 4, 5, 6, 7].map((slot) => ({ slot, finishTick: 20000 + slot * 77, bestLapTicks: 6000 + slot, estimated: slot === 7 }));
  const r = decodeResults(encodeResults(rows, 21599));
  assert.equal(r.endTick, 21599);
  assert.deepEqual(r.rows, rows);
  assert.equal(decodeResults([[1, 2], 3]), null);
  assert.equal(decodeResults([[1, 2, 3, 0], [1, 5, 6, 0], 9]), null, 'duplicate slot');

  const go = { at: 1764340000000 + 2500, seed: 4294967295, track: 'moon', laps: 3, hz: 15, grid: Object.fromEntries(['a1b2c3', 'd4e5f6', 'g7h8i9', 'j0k1l2', 'm3n4o5', 'p6q7r8', 's9t0u1', 'v2w3x4'].map((id, i) => [id, i])) };
  const sizes = {
    st: messageBytes(MSG.STATE, ID, [st]),
    stWithEvents: messageBytes(MSG.STATE, ID, d),
    ev: messageBytes(MSG.EVENTS, ID, [21600, ...EVENTS.slice(0, 4).map(encodeEvent)]),
    rs: messageBytes(MSG.RESULTS, ID, encodeResults(rows, 21599)),
    pi: messageBytes(MSG.PING, ID, { to: 'd4e5f6', t0: 1764340000000 }),
    po: messageBytes(MSG.PONG, ID, { to: 'd4e5f6', t0: 1764340000000, th: 1764340000123 }),
    go: messageBytes(MSG.GO, ID, go),
  };
  for (const [k, n] of Object.entries(sizes)) assert.ok(n < MAX_MESSAGE_BYTES, `${k}: ${n} B`);
  assert.ok(sizes.st <= 64, `bare state ${sizes.st} B`);
});

test('envelopes from the network are validated', () => {
  assert.equal(readEnvelope(null), null);
  assert.equal(readEnvelope({ t: 1, f: 'a' }), null);
  assert.equal(readEnvelope({ t: 'st', f: 'x'.repeat(40) }), null);
  assert.ok(readEnvelope({ t: 'st', f: ID, d: 'AAAA' }));
});

test('transport selection: Supabase configured; ?net=local -> LocalTransport with loss / lag', () => {
  assert.match(SUPABASE_URL, /^https:\/\/zdtphgtnzpvwdcizzctt\.supabase\.co$/);
  assert.match(SUPABASE_KEY, /^sb_publishable_/);
  assert.equal(netAvailable(''), true);
  assert.equal(netAvailable('', { url: '', key: '' }), false);
  assert.equal(netAvailable('?net=off'), false);
  assert.equal(transportKind('?room=ABCDEF', { url: '', key: '' }), null);
  assert.equal(createTransport({ search: '', url: '', key: '' }), null);
  assert.equal(transportKind('?net=local', { url: '', key: '' }), 'local');
  assert.equal(transportKind(''), 'supabase');
  assert.equal(createTransport({ search: '' }).kind, 'supabase');
  const t = createTransport({ search: '?net=local&netloss=0.2&netlag=120' });
  assert.equal(t.kind, 'local');
  assert.equal(t.loss, 0.2);
  assert.equal(t.latencyMs, 120);
  assert.deepEqual(localOptsFromUrl('?netloss=5'), { loss: 0.9 });
});

/** Minimal fake of the supabase-js v2 Realtime channel API used by SupabaseTransport. */
function fakeSupabase(behave = {}) {
  const bus = { channels: [], subscribes: 0 };
  const createClient = (url, key) => ({
    url,
    key,
    channel(name, opts) {
      const ch = {
        name,
        opts,
        listeners: [],
        tracked: null,
        sent: [],
        on(kind, filter, cb) {
          this.listeners.push({ kind, filter, cb });
          return this;
        },
        subscribe(cb) {
          this.cb = cb;
          const n = bus.subscribes++;
          const mode = typeof behave.subscribe === 'function' ? behave.subscribe(n) : behave.subscribe || 'ok';
          if (mode === 'ok') setTimeout(() => cb('SUBSCRIBED'), 1);
          else if (mode === 'error') setTimeout(() => cb('CHANNEL_ERROR', new Error('too_many_connections')), 1);
          return this;
        },
        async track(meta) {
          this.tracked = { ...meta };
          for (const c of bus.channels) c.fire('presence', { event: 'sync' });
          return 'ok';
        },
        async untrack() {
          this.tracked = null;
          bus.channels.splice(bus.channels.indexOf(this), 1);
          for (const c of bus.channels) c.fire('presence', { event: 'sync' });
        },
        presenceState() {
          const st = {};
          for (const c of bus.channels) if (c.name === name && c.tracked) st[c.opts.config.presence.key] = [{ ...c.tracked, presence_ref: 'r' }];
          return st;
        },
        send(msg) {
          this.sent.push(msg);
          for (const c of bus.channels) if (c !== this && c.name === name) c.fire('broadcast', { event: msg.event }, { type: 'broadcast', event: msg.event, payload: msg.payload });
          return Promise.resolve('ok');
        },
        fire(kind, filter, arg) {
          for (const l of this.listeners) if (l.kind === kind && l.filter.event === filter.event) l.cb(arg);
        },
      };
      bus.channels.push(ch);
      return ch;
    },
    async removeChannel() {},
  });
  return { bus, loadClient: async () => ({ createClient }) };
}

test('SupabaseTransport: broadcast routing, presence parsing, no self echo', async () => {
  const fake = fakeSupabase();
  const mk = () => new SupabaseTransport({ url: 'https://x.supabase.co', key: 'k', loadClient: fake.loadClient });
  const a = mk();
  const b = mk();
  await a.join('ABCDEF', { id: 'aaaaaa', name: 'A' });
  await b.join('ABCDEF', { id: 'bbbbbb', name: 'B' });
  assert.equal(fake.bus.channels[0].name, 'be:ABCDEF');
  assert.deepEqual(fake.bus.channels[0].opts.config.broadcast, { self: false, ack: false });
  assert.deepEqual(a.presence().map((p) => p.id), ['aaaaaa', 'bbbbbb']);
  assert.equal(a.presence()[0].presence_ref, undefined);
  const got = [];
  b.on('st', (d, from) => got.push([d, from]));
  a.on('st', () => assert.fail('self echo'));
  assert.equal(a.send('st', 'AAAA'), true);
  assert.deepEqual(got, [['AAAA', 'aaaaaa']]);
  assert.deepEqual(fake.bus.channels[0].sent[0], { type: 'broadcast', event: 'm', payload: { t: 'st', f: 'aaaaaa', d: 'AAAA' } });
  b.track({ ready: true });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(a.presence().find((p) => p.id === 'bbbbbb').ready, true);
  await b.leave();
  assert.deepEqual(a.presence().map((p) => p.id), ['aaaaaa']);
  assert.equal(b.send('st', 'AAAA'), false, 'send after leave');
  await a.leave();
});

test('SupabaseTransport refuses to join without config; rate cap drops excess sends', async () => {
  const t = new SupabaseTransport({ url: '', key: '' });
  await assert.rejects(t.join('ABCDEF', { id: 'x' }));
  const fake = fakeSupabase();
  let clock = 0;
  const c = new SupabaseTransport({ url: 'u', key: 'k', loadClient: fake.loadClient, maxPerSec: 5, now: () => clock });
  await c.join('ABCDEF', { id: 'cccccc' });
  let ok = 0;
  for (let i = 0; i < 8; i++) ok += c.send('st', 'A') ? 1 : 0;
  assert.equal(ok, 5);
  assert.equal(c.stats().dropped, 3);
  clock = 1000;
  assert.equal(c.send('st', 'A'), true);
  await c.leave();
});

test('parsePresenceState keeps the newest meta per key', () => {
  const list = parsePresenceState({ k1: [{ id: 'k1', n: 1 }, { id: 'k1', n: 2 }], k2: [{ name: 'no id' }], k3: [] });
  assert.deepEqual(list, [{ id: 'k1', n: 2 }, { id: 'k2', name: 'no id' }]);
});

test('SupabaseTransport: friendly errors when unreachable / refused / library missing', async () => {
  const never = fakeSupabase({ subscribe: 'never' });
  const statuses = [];
  const t1 = new SupabaseTransport({ url: 'u', key: 'k', loadClient: never.loadClient, joinTimeoutMs: 30 });
  t1.on('status', (s) => statuses.push(s.status));
  await assert.rejects(t1.join('ABCDEF', { id: 'aaaaaa' }), (e) => e instanceof NetError && e.code === 'unreachable' && /reach/.test(e.message));
  assert.deepEqual(statuses, ['connecting', 'offline']);
  assert.equal(t1.send('st', 'A'), false);

  const busy = fakeSupabase({ subscribe: 'error' });
  const t2 = new SupabaseTransport({ url: 'u', key: 'k', loadClient: busy.loadClient });
  await assert.rejects(t2.join('ABCDEF', { id: 'aaaaaa' }), (e) => e.code === 'refused');

  const t3 = new SupabaseTransport({ url: 'u', key: 'k', loadClient: async () => { throw new Error('chunk load failed'); } });
  await assert.rejects(t3.join('ABCDEF', { id: 'aaaaaa' }), (e) => e.code === 'unavailable');
});

test('SupabaseTransport: reconnect states and manual rejoin after CLOSED', async () => {
  const fake = fakeSupabase();
  const t = new SupabaseTransport({ url: 'u', key: 'k', loadClient: fake.loadClient, backoffMs: [5, 5], giveUpMs: 40, presenceWaitMs: 5 });
  const statuses = [];
  t.on('status', (s) => statuses.push(s.status));
  await t.join('ABCDEF', { id: 'aaaaaa' });
  const ch = fake.bus.channels[0];
  // supabase-js retrying by itself
  ch.cb('CHANNEL_ERROR', new Error('socket'));
  assert.equal(t.status, 'reconnecting');
  ch.cb('SUBSCRIBED');
  await new Promise((r) => setTimeout(r, 2));
  assert.equal(t.status, 'online');
  // retries that never succeed -> offline after giveUpMs
  ch.cb('TIMED_OUT');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(t.status, 'offline');
  ch.cb('SUBSCRIBED');
  await new Promise((r) => setTimeout(r, 2));
  // the channel closes under us: a new channel is created and subscribed
  ch.cb('CLOSED');
  assert.equal(t.status, 'reconnecting');
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(t.status, 'online');
  assert.ok(fake.bus.subscribes >= 2);
  assert.equal(t.send('st', 'A'), true);
  assert.ok(statuses.includes('reconnecting') && statuses.includes('offline'));
  await t.leave();
  assert.equal(t.status, 'closed');
});
