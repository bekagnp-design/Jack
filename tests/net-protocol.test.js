// Online wire format (src/net/protocol.js) and transport selection / Supabase adapter.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MSG, MAX_MESSAGE_BYTES, KART_RECORD_BYTES, toB64, fromB64, packKartState, unpackKartState,
  packBotStates, unpackBotStates, encodeFire, decodeFire, encodeHit, decodeHit, encodeBoom,
  decodeBoom, encodePick, decodePick, encodeFinish, decodeFinish, encodeResults, decodeResults,
  messageBytes, readEnvelope,
} from '../src/net/protocol.js';
import { netAvailable, transportKind, createTransport, SupabaseTransport, parsePresenceState } from '../src/net/transport.js';
import { PF } from '../src/sim/puppet.js';

const ID = 'abc123'; // peer ids are 6 characters
const S = { x: -311.4, z: 457.9, y: 9.53, heading: -3.1, speed: 31.27, steer: -0.5, slip: 0.21, lap: 3, progress: 2950.3, item: 'bomb', flags: PF.SPIN | PF.SHIELD };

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
  assert.ok(Math.abs(r.progress - S.progress) <= 1 / 32);
  assert.equal(r.lap, 3);
  assert.equal(r.item, 'bomb');
  assert.equal(r.flags, S.flags);
  // grid: negative progress, lap 0, no item; ticks wrap at 16 bits
  const g = unpackKartState(packKartState(70000, { ...S, progress: -12.5, lap: 0, item: null, heading: 1, flags: 0 }));
  assert.equal(g.tick, 70000 & 0xffff);
  assert.equal(g.progress, -12.5);
  assert.equal(g.lap, 0);
  assert.equal(g.item, null);
  // out-of-range values clamp instead of wrapping
  const c = unpackKartState(packKartState(1, { ...S, x: 5000, z: -5000 }));
  assert.ok(c.x > 1000 && c.z < -1000);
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

test('event codecs round-trip and every message stays under 200 bytes', () => {
  const fire = { slot: 7, type: 'rocket', target: 3, x: -311.25, z: 457.875, heading: -2.5, speed: 57.3, dir: -1, seq: 41, tick: 21000 };
  const f = decodeFire(encodeFire(fire));
  assert.deepEqual({ ...f, heading: Math.round(f.heading * 1000) / 1000 }, fire);
  assert.equal(decodeFire([1, 99, 0, 0, 0, 0, 0, 1, 0, 0]), null);
  assert.equal(decodeFire('nope'), null);

  const hit = { victim: 2, by: 7, cause: 'bomb', blocked: true, net: { o: 7, s: 41 }, tick: 21010 };
  assert.deepEqual(decodeHit(encodeHit(hit)), hit);
  assert.deepEqual(decodeHit(encodeHit({ victim: 1, by: -1, cause: 'oil', tick: 5 })), { victim: 1, by: -1, cause: 'oil', blocked: false, net: null, tick: 5 });

  const boom = { net: { o: 0, s: 3 }, x: 10.5, z: -20.25, tick: 100 };
  assert.deepEqual(decodeBoom(encodeBoom(boom)), boom);
  assert.deepEqual(decodePick(encodePick({ slot: 4, box: 11, tick: 900 })), { slot: 4, box: 11, tick: 900 });
  assert.deepEqual(decodeFinish(encodeFinish({ slot: 5, finishTick: 8123, bestLapTicks: 2501 })), { slot: 5, finishTick: 8123, bestLapTicks: 2501 });
  const rows = [0, 1, 2, 3, 4, 5, 6, 7].map((slot) => ({ slot, finishTick: slot === 7 ? -1 : 20000 + slot, bestLapTicks: 6000 + slot }));
  assert.deepEqual(decodeResults(encodeResults(rows)), rows);
  assert.equal(decodeResults([[1, 2]]), null);

  const go = { at: 1764340000000 + 2500, seed: 4294967295, track: 'moon', laps: 3, grid: Object.fromEntries(['a1b2c3', 'd4e5f6', 'g7h8i9', 'j0k1l2', 'm3n4o5', 'p6q7r8', 's9t0u1', 'v2w3x4'].map((id, i) => [id, i])) };
  const sizes = {
    st: messageBytes(MSG.STATE, ID, packKartState(21600, S)),
    fi: messageBytes(MSG.FIRE, ID, encodeFire(fire)),
    hi: messageBytes(MSG.HIT, ID, encodeHit(hit)),
    bm: messageBytes(MSG.BOOM, ID, encodeBoom(boom)),
    pk: messageBytes(MSG.PICK, ID, encodePick({ slot: 4, box: 11, tick: 21600 })),
    fn: messageBytes(MSG.FINISH, ID, encodeFinish({ slot: 5, finishTick: 21600, bestLapTicks: 7000 })),
    rs: messageBytes(MSG.RESULTS, ID, encodeResults(rows)),
    pi: messageBytes(MSG.PING, ID, { to: 'd4e5f6', t0: 1764340000000 }),
    po: messageBytes(MSG.PONG, ID, { to: 'd4e5f6', t0: 1764340000000, th: 1764340000123 }),
    go: messageBytes(MSG.GO, ID, go),
  };
  for (const [k, n] of Object.entries(sizes)) assert.ok(n < MAX_MESSAGE_BYTES, `${k}: ${n} B`);
  assert.ok(sizes.st <= 60, `state ${sizes.st} B`);
});

test('envelopes from the network are validated', () => {
  assert.equal(readEnvelope(null), null);
  assert.equal(readEnvelope({ t: 1, f: 'a' }), null);
  assert.equal(readEnvelope({ t: 'st', f: 'x'.repeat(40) }), null);
  assert.ok(readEnvelope({ t: 'st', f: ID, d: 'AAAA' }));
});

test('transport selection: empty config -> online unavailable; ?net=local -> LocalTransport', () => {
  assert.equal(netAvailable('', { url: '', key: '' }), false);
  assert.equal(transportKind('?room=ABCDEF', { url: '', key: '' }), null);
  assert.equal(createTransport({ search: '', url: '', key: '' }), null);
  assert.equal(transportKind('?net=local', { url: '', key: '' }), 'local');
  assert.equal(transportKind('', { url: 'https://x.supabase.co', key: 'sb_publishable_x' }), 'supabase');
  const t = createTransport({ search: '?net=local' });
  assert.equal(t.kind, 'local');
});

/** Minimal fake of the supabase-js v2 Realtime channel API used by SupabaseTransport. */
function fakeSupabase() {
  const bus = { channels: [] };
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
          setTimeout(() => cb('SUBSCRIBED'), 1);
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
