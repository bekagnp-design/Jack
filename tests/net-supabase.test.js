// SupabaseTransport against a fake supabase-js client: subscribe errors / timeouts, leave()
// during a join, late replies, presence throttling, rejoin backoff, a room on top of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseTransport, NetError, isRefusal } from '../src/net/transport.js';
import { createRoom } from '../src/net/room.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Fake of the supabase-js v2 surface SupabaseTransport uses. `subscribe(n, ch)` decides the
 * n-th subscribe: 'ok' | 'never' | 'timeout' | 'closed' | {error: message} | {delay, then}.
 * `trackDelay` delays presence publication (ms, or 'never').
 */
function fakeSupabase(behave = {}) {
  const bus = { channels: [], subscribes: 0, removed: 0, clients: 0, tracks: 0, loads: 0 };
  const sync = (name) => {
    for (const c of bus.channels) if (c.name === name) c.fire('presence', { event: 'sync' });
  };
  const createClient = () => {
    bus.clients++;
    return {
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
            let mode = typeof behave.subscribe === 'function' ? behave.subscribe(n, this) : behave.subscribe || 'ok';
            let delay = 1;
            if (mode && mode.delay) {
              delay = mode.delay;
              mode = mode.then || 'ok';
            }
            const fire = () => {
              if (mode === 'ok') cb('SUBSCRIBED');
              else if (mode === 'timeout') cb('TIMED_OUT');
              else if (mode === 'closed') cb('CLOSED');
              else if (mode && mode.error) cb('CHANNEL_ERROR', new Error(mode.error));
            };
            if (mode !== 'never') setTimeout(fire, delay);
            return this;
          },
          track(meta) {
            bus.tracks++;
            const d = behave.trackDelay ?? 0;
            if (d === 'never') return new Promise(() => {});
            return new Promise((resolve) => {
              setTimeout(() => {
                if (!bus.channels.includes(this)) return resolve('error');
                this.tracked = { ...meta };
                sync(name);
                resolve('ok');
              }, d);
            });
          },
          async untrack() {
            this.tracked = null;
            sync(name);
          },
          presenceState() {
            const st = {};
            for (const c of bus.channels) if (c.name === name && c.tracked) st[c.opts.config.presence.key] = [{ ...c.tracked, presence_ref: 'r' }];
            return st;
          },
          send(msg) {
            this.sent.push(msg);
            for (const c of bus.channels) if (c !== this && c.name === name) c.fire('broadcast', { event: msg.event }, { payload: msg.payload });
            return Promise.resolve('ok');
          },
          fire(kind, filter, arg) {
            for (const l of this.listeners) if (l.kind === kind && l.filter.event === filter.event) l.cb(arg);
          },
        };
        bus.channels.push(ch);
        return ch;
      },
      async removeChannel(ch) {
        bus.removed++;
        const i = bus.channels.indexOf(ch);
        if (i >= 0) bus.channels.splice(i, 1);
        ch.tracked = null;
        sync(ch.name);
      },
    };
  };
  const loadClient = async () => {
    bus.loads++;
    if (behave.loadDelay) await wait(behave.loadDelay);
    return { createClient };
  };
  return { bus, loadClient };
}

const mk = (fake, extra = {}) => new SupabaseTransport({ url: 'https://x.supabase.co', key: 'k', loadClient: fake.loadClient, presenceWaitMs: 20, ...extra });

test('subscribe never answers: unreachable after the join timeout, channel removed, retry on the same transport works', async () => {
  const fake = fakeSupabase({ subscribe: (n) => (n === 0 ? 'never' : 'ok') });
  const t = mk(fake, { joinTimeoutMs: 30 });
  const statuses = [];
  t.on('status', (s) => statuses.push(s.status + (s.error ? ':' + s.error : '')));
  const t0 = Date.now();
  await assert.rejects(t.join('ABCDEF', { id: 'aaaaaa' }), (e) => e instanceof NetError && e.code === 'unreachable');
  assert.ok(Date.now() - t0 < 500, 'rejects at the join timeout');
  assert.equal(fake.bus.channels.length, 0, 'the half-open channel is removed');
  assert.deepEqual(statuses, ['connecting', 'offline:unreachable']);
  assert.equal(t.send('st', 'A'), false);
  // Try again (the lobby's retry button reuses a fresh transport, but the same must work)
  await t.join('ABCDEF', { id: 'aaaaaa' });
  assert.equal(t.status, 'online');
  assert.equal(fake.bus.clients, 1, 'one client for both attempts');
  assert.deepEqual(t.presence().map((p) => p.id), ['aaaaaa']);
  await t.leave();
});

test('TIMED_OUT / CLOSED / CHANNEL_ERROR on the first subscribe map to friendly errors', async () => {
  for (const [mode, code] of [
    ['timeout', 'unreachable'],
    ['closed', 'unreachable'],
    [{ error: 'socket error' }, 'unreachable'],
    [{ error: 'TooManyConnections' }, 'refused'],
    [{ error: 'Too many channels' }, 'refused'],
    [{ error: 'tenant_events: rate limit reached' }, 'refused'],
    [{ error: 'ChannelRateLimitReached' }, 'refused'],
  ]) {
    const fake = fakeSupabase({ subscribe: mode });
    const t = mk(fake);
    await assert.rejects(t.join('ABCDEF', { id: 'aaaaaa' }), (e) => e instanceof NetError && e.code === code && e.message.length > 10, JSON.stringify(mode));
    assert.equal(t.status, 'offline');
    assert.equal(fake.bus.channels.length, 0);
  }
  assert.equal(isRefusal({ reason: 'too_many_joins' }), true);
  assert.equal(isRefusal(new Error('network down')), false);
  assert.equal(isRefusal(undefined), false);
});

test('a SUBSCRIBED arriving after the join timed out is ignored', async () => {
  const fake = fakeSupabase({ subscribe: { delay: 60, then: 'ok' } });
  const t = mk(fake, { joinTimeoutMs: 20 });
  await assert.rejects(t.join('ABCDEF', { id: 'aaaaaa' }), (e) => e.code === 'unreachable');
  await wait(80);
  assert.equal(t.status, 'offline');
  assert.equal(t.joined, false);
  assert.equal(fake.bus.tracks, 0, 'no ghost presence in the room');
});

test('leave() while the library loads: no connection is made, the join ends with "closed"', async () => {
  const fake = fakeSupabase({ loadDelay: 30 });
  const t = mk(fake);
  const j = t.join('ABCDEF', { id: 'aaaaaa' });
  await wait(5);
  await t.leave();
  await assert.rejects(j, (e) => e.code === 'closed');
  assert.equal(fake.bus.clients, 0);
  assert.equal(fake.bus.channels.length, 0);
  assert.equal(t.status, 'closed');
});

test('leave() while subscribing: the join settles at once, no presence is left behind', async () => {
  const fake = fakeSupabase({ subscribe: 'never' });
  const t = mk(fake, { joinTimeoutMs: 10000 });
  const j = t.join('ABCDEF', { id: 'aaaaaa' });
  await wait(10);
  assert.equal(t.status, 'connecting');
  const t0 = Date.now();
  await t.leave();
  await assert.rejects(j, (e) => e.code === 'closed');
  assert.ok(Date.now() - t0 < 200, 'does not wait for the 10 s timeout');
  assert.equal(fake.bus.channels.length, 0);
  assert.equal(t.status, 'closed');

  // the subscribe answers just after leave(): still nothing is tracked
  const late = fakeSupabase({ subscribe: { delay: 15, then: 'ok' } });
  const t2 = mk(late);
  const j2 = t2.join('ABCDEF', { id: 'bbbbbb' });
  await wait(2);
  const left = t2.leave();
  await assert.rejects(j2, (e) => e.code === 'closed');
  await left;
  await wait(30);
  assert.equal(late.bus.tracks, 0);
  assert.equal(t2.joined, false);
});

test('leave() during the presence wait ends the join (cleared timers must not hang it)', async () => {
  const fake = fakeSupabase({ trackDelay: 'never' });
  const t = mk(fake, { presenceWaitMs: 5000, joinTimeoutMs: 5000 });
  const j = t.join('ABCDEF', { id: 'aaaaaa' });
  await wait(20);
  const res = await Promise.race([t.leave().then(() => j.then(() => 'resolved', (e) => e.code)), wait(500).then(() => 'hung')]);
  assert.ok(res === 'closed' || res === 'resolved', `join settled (${res})`);
});

test('a track that never answers fails the join with the join timeout, not forever', async () => {
  const fake = fakeSupabase({ trackDelay: 'never' });
  const t = mk(fake, { joinTimeoutMs: 40 });
  await assert.rejects(t.join('ABCDEF', { id: 'aaaaaa' }), (e) => e.code === 'unreachable');
  assert.equal(fake.bus.channels.length, 0);
});

test('presence always lists me, also before my (re)tracked entry is synced', async () => {
  const fake = fakeSupabase({ trackDelay: 30 });
  const a = mk(fake);
  const b = mk(fake);
  await a.join('ABCDEF', { id: 'aaaaaa', n: 'A' });
  await wait(40);
  const lists = [];
  b.on('presence', (l) => lists.push(l.map((p) => p.id).join(',')));
  await b.join('ABCDEF', { id: 'bbbbbb', n: 'B' });
  // b's first syncs come from a's entry while b's own track is still in flight
  assert.ok(lists.length > 0);
  for (const l of lists) assert.ok(l.split(',').includes('bbbbbb'), `b is in its own list: ${l}`);
  await wait(40);
  assert.deepEqual(a.presence().map((p) => p.id), ['aaaaaa', 'bbbbbb']);
  // my own changes show at once in my list
  b.track({ ready: true });
  assert.equal(b.presence().find((p) => p.id === 'bbbbbb').ready, true);
  await a.leave();
  await b.leave();
});

test('rapid track() calls are coalesced (presence budget), the newest meta wins', async () => {
  const fake = fakeSupabase();
  const a = mk(fake, { trackGapMs: 60 });
  const b = mk(fake, { trackGapMs: 60 });
  await a.join('ABCDEF', { id: 'aaaaaa' });
  await b.join('ABCDEF', { id: 'bbbbbb' });
  await wait(10);
  const before = fake.bus.tracks;
  for (let i = 0; i < 20; i++) b.track({ ready: i % 2 === 0, n: i });
  await wait(20);
  assert.ok(fake.bus.tracks - before <= 2, `at most a leading track (${fake.bus.tracks - before})`);
  await wait(80);
  assert.ok(fake.bus.tracks - before <= 3);
  const seen = a.presence().find((p) => p.id === 'bbbbbb');
  assert.equal(seen.n, 19);
  assert.equal(seen.ready, false);
  await a.leave();
  await b.leave();
});

test('rejoins after CLOSED back off and end offline when every attempt fails', async () => {
  const fake = fakeSupabase({ subscribe: (n) => (n === 0 ? 'ok' : { error: 'socket error' }) });
  const t = mk(fake, { backoffMs: [5, 5, 5] });
  const statuses = [];
  t.on('status', (s) => statuses.push(s.status));
  await t.join('ABCDEF', { id: 'aaaaaa' });
  fake.bus.channels[0].cb('CLOSED');
  assert.equal(t.status, 'reconnecting');
  assert.equal(t.send('st', 'A'), false, 'no sends while closed');
  await wait(80);
  assert.equal(t.status, 'offline');
  assert.equal(fake.bus.subscribes, 4, '1 join + 3 rejoins');
  assert.ok(fake.bus.channels.length <= 1, 'old channels are removed');
  assert.deepEqual(statuses.filter((s, i) => s !== statuses[i - 1]), ['connecting', 'online', 'reconnecting', 'offline']);
  await t.leave();
  assert.equal(t.status, 'closed');
});

test('a rejoin that times out is retried; leave() stops the backoff', async () => {
  const fake = fakeSupabase({ subscribe: (n) => (n === 0 ? 'ok' : n === 1 ? 'never' : 'ok') });
  const t = mk(fake, { backoffMs: [5, 5], joinTimeoutMs: 20 });
  await t.join('ABCDEF', { id: 'aaaaaa' });
  fake.bus.channels[0].cb('CLOSED');
  await wait(80);
  assert.equal(t.status, 'online');
  assert.equal(t.send('st', 'A'), true);
  fake.bus.channels[fake.bus.channels.length - 1].cb('CLOSED');
  assert.equal(t.status, 'reconnecting');
  await t.leave();
  const n = fake.bus.subscribes;
  await wait(40);
  assert.equal(fake.bus.subscribes, n, 'no rejoin after leave');
  assert.equal(t.status, 'closed');
});

test('rooms over SupabaseTransport: host election, ready, config and GO', async () => {
  const fake = fakeSupabase({ trackDelay: 3 });
  const host = createRoom({ transport: mk(fake, { trackGapMs: 10 }), profile: { name: 'A' }, id: 'aaaaaa', startLeadMs: 50 });
  const code = await host.create('K7QX2M');
  assert.equal(code, 'K7QX2M');
  await wait(20);
  assert.equal(host.state().isHost, true, 'alone: host at once');
  assert.equal(host.setConfig({ track: 'moon', laps: 2 }), true);
  const guest = createRoom({ transport: mk(fake, { trackGapMs: 10 }), profile: { name: 'B' }, id: 'bbbbbb' });
  await guest.join('k7qx-2m');
  await wait(40);
  assert.equal(guest.state().hostId, 'aaaaaa');
  assert.deepEqual(guest.state().cfg, { track: 'moon', laps: 2, physics: 'arcade' });
  for (let i = 0; i < 9; i++) guest.setReady(i % 2 === 0);
  await wait(60);
  assert.equal(host.state().players.find((p) => p.id === 'bbbbbb').ready, true);
  assert.equal(host.state().allReady, true);
  const got = new Promise((r) => guest.on('start', r));
  host.start({ hz: 12 });
  const go = await got;
  assert.equal(go.track, 'moon');
  assert.equal(go.hz, 12);
  assert.equal(go.mySlot, 7);
  await guest.leave();
  await wait(20);
  assert.deepEqual(host.state().players.map((p) => p.id), ['aaaaaa']);
  await host.leave();
});
