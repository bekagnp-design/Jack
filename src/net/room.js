// Room lifecycle on top of a transport (see NETCODE.md "Rooms"). Not sim code: wall clocks
// and Math.random are fine here.
//
//   const room = createRoom({ transport, profile: {name, hero, body, color, number} });
//   const code = await room.create();      // or await room.join('K7QX2M')
//   room.on('change', (s) => ...)          // lobby state changed (see state())
//   room.on('start', (go) => ...)          // race starts: {startAtLocal, seed, track, laps, hz,
//                                          //   grid: {peerId: slot}, mySlot, hostId, players}
//   room.on('full' | 'host' | 'lobby' | 'waiting' | 'clock' | 'unready', ...)
//                                          // 'unready': the host changed track / laps after
//                                          // I was ready; my ready was reset
//                                          // 'waiting': a race is running that I am not in
//                                          // (joined late): spectate the lobby until it ends
//   room.setReady(true); room.setProfile({...}); room.setConfig({track, laps}) (host)
//   room.start() (host); room.backToLobby() (host); room.hostNow(); await room.leave()
//
// Lobby data lives in PRESENCE metas (no separate state messages, so late joiners see it
// at once): {id, name, hero, body, color, number, ready, joinedAt, v, and for the host
// also cfg: {track, laps} and phase: 'lobby'|'racing'}.

import { ROOM_MAX_PLAYERS } from './config.js';
import { MSG } from './protocol.js';

export const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
export const CODE_LENGTH = 6;
export const START_LEAD_MS = 2500; // GO message -> sim tick 0 (covers slow mobile links)
export const PING_COUNT = 5;
export const PING_GAP_MS = 150;
export const PING_REFRESH_MS = 10000;
export const DEFAULT_CFG = Object.freeze({ track: 'lake', laps: 3, physics: 'arcade' });
const normPhys = (v) => (v === 'real' ? 'real' : 'arcade');
/** GO and LOBBY are re-sent at these delays (ms) so one lost broadcast cannot strand a guest. */
export const REPEAT_MS = Object.freeze([350, 900]);

/** Random room code, e.g. "K7QX2M". */
export function makeRoomCode(rand = Math.random) {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[Math.floor(rand() * CODE_ALPHABET.length) % CODE_ALPHABET.length];
  return s;
}

/** Normalise user input ("k7qx-2m ") to a code, or null when invalid. */
export function normalizeRoomCode(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length !== CODE_LENGTH) return null;
  for (const ch of s) if (!CODE_ALPHABET.includes(ch)) return null;
  return s;
}

/** Room code from a page URL / search string (?room=CODE, or Telegram start_param room_CODE). */
export function roomCodeFromUrl(search = typeof location !== 'undefined' ? location.search : '', tgStartParam = null) {
  let code = null;
  try {
    code = normalizeRoomCode(new URLSearchParams(search || '').get('room') || '');
  } catch {}
  if (!code && typeof tgStartParam === 'string') {
    const m = /^room_?([A-Za-z0-9]{6})$/.exec(tgStartParam);
    if (m) code = normalizeRoomCode(m[1]);
  }
  return code;
}

/** Share link for a room: same page with ?room=CODE (other params kept, except test/mode). */
export function roomLink(code, href = typeof location !== 'undefined' ? location.href : 'https://example.invalid/') {
  const u = new URL(href);
  u.hash = '';
  u.searchParams.delete('test');
  u.searchParams.delete('mode'); // graphics mode is personal: a shared link must not force the host's
  u.searchParams.set('room', code);
  return u.toString();
}

/** Telegram share URL (opens the chat picker with the link and a text). */
export function telegramShareUrl(link, text = 'Race me in Burn & Earn!') {
  return `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
}

/**
 * Join order (total, identical on every client): members whose join time is settled
 * (v: true) first, then joinedAt, then id.
 */
export function byJoinOrder(a, b) {
  return (a.v ? 0 : 1) - (b.v ? 0 : 1) || (a.joinedAt || 0) - (b.joinedAt || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Host = earliest joiner among members whose join time is settled (v: true); if nobody is
 * settled yet, the earliest of all. Pure: every client computes the same host from the
 * same presence list.
 * @param {{id:string, joinedAt:number, v?:boolean}[]} players
 * @returns {string|null}
 */
export function electHost(players) {
  if (!players || players.length === 0) return null;
  return players.slice().sort(byJoinOrder)[0].id;
}

/**
 * Grid for a race: humans in join order on the LAST slots (like single-player, where the
 * player starts last), bots fill the front. Max ROOM_MAX_PLAYERS humans.
 * @returns {{grid: Object<string, number>, botSlots: number[]}}
 */
export function assignGrid(players, slots = 8) {
  const humans = players.slice().sort(byJoinOrder).slice(0, Math.min(ROOM_MAX_PLAYERS, slots));
  const first = slots - humans.length;
  const grid = {};
  humans.forEach((p, i) => (grid[p.id] = first + i));
  const botSlots = [];
  for (let s = 0; s < first; s++) botSlots.push(s);
  return { grid, botSlots };
}

/**
 * Clock offset estimate (host clock - local clock) from ping/pong samples: the sample with
 * the smallest round trip wins (NTP-style), offset = th - (t0 + t1) / 2.
 */
export function estimateOffset(samples) {
  let best = null;
  for (const s of samples) if (!best || s.rtt < best.rtt) best = s;
  return best ? { offset: best.offset, rtt: best.rtt } : { offset: 0, rtt: -1 };
}

export function pingSample(t0, th, t1) {
  return { rtt: t1 - t0, offset: th - (t0 + t1) / 2 };
}

const randId = (rand) => {
  let s = '';
  const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 6; i++) s += a[Math.floor(rand() * a.length) % a.length];
  return s;
};

/**
 * @param {{transport:Object, profile?:Object, id?:string, now?:()=>number,
 *          rand?:()=>number, startLeadMs?:number}} opts
 */
export function createRoom(opts) {
  const transport = opts.transport;
  if (!transport) throw new Error('createRoom: no transport (online play unavailable)');
  const now = opts.now || (() => Date.now());
  const rand = opts.rand || Math.random;
  const startLeadMs = opts.startLeadMs ?? START_LEAD_MS;
  const handlers = new Map();
  const unsubs = [];
  const id = opts.id || randId(rand);
  const me = {
    id,
    name: 'Racer',
    hero: null,
    body: null,
    color: null,
    number: 0,
    ...(opts.profile || {}),
    ready: false,
    joinedAt: 0,
    v: false,
  };
  let code = null;
  let players = [];
  let hostId = null;
  let cfg = { ...DEFAULT_CFG };
  let phase = 'idle'; // idle | lobby | racing | left | full
  let samples = [];
  let clock = { offset: 0, rtt: -1 };
  let pingTimers = [];
  let lastGo = null;
  let joined = false; // transport.join resolved (it waits for the first member list)
  let waiting = false; // joined while the host races: wait for the next race
  let lastWaitGo = '';
  let hostSeenRacing = false; // host presence said 'racing' during my current race
  let cfgSeen = false; // the current host's config has arrived (later changes un-ready me)
  let repeatTimers = [];
  /** Send now and again after REPEAT_MS (a newer repeat series cancels the older one). */
  function sendRepeated(type, d) {
    for (const t of repeatTimers) clearTimeout(t);
    repeatTimers = [];
    transport.send(type, d);
    for (const ms of REPEAT_MS) {
      const t = setTimeout(() => {
        if (phase !== 'left' && hostId === id) transport.send(type, d);
      }, ms);
      t.unref?.();
      repeatTimers.push(t);
    }
  }

  const emit = (type, ...a) => {
    for (const fn of handlers.get(type) || []) {
      try {
        fn(...a);
      } catch (err) {
        console.error('[room]', type, err);
      }
    }
  };

  function state() {
    return {
      code,
      phase,
      me: id,
      hostId,
      isHost: hostId === id,
      cfg: { ...cfg },
      players: players.map((p) => ({
        id: p.id,
        name: p.name,
        hero: p.hero,
        body: p.body,
        color: p.color,
        number: p.number,
        ready: !!p.ready,
        isHost: p.id === hostId,
        isMe: p.id === id,
        joinedAt: p.joinedAt,
      })),
      // what the host says: 'racing' while a race runs (late joiners wait for the next one)
      hostPhase: (players.find((p) => p.id === hostId) || {}).phase || 'lobby',
      allReady: players.length > 0 && players.every((p) => p.ready || p.id === hostId),
      // joined while a race runs: not in it, the lobby says "race in progress, you are next"
      waiting: waiting || (phase === 'lobby' && hostId !== id && ((players.find((p) => p.id === hostId) || {}).phase === 'racing')),
      clock: { ...clock },
    };
  }

  function onPresence(list) {
    if (phase === 'left' || phase === 'full' || !joined) return;
    const sorted = list.slice().sort(byJoinOrder);
    // settle my join time once: a newcomer always ranks after everybody already there,
    // even when its clock is behind (host election must not flip to a newcomer)
    if (!me.v) {
      const others = sorted.filter((p) => p.id !== id);
      const maxOther = others.reduce((m, p) => Math.max(m, p.joinedAt || 0), 0);
      me.v = true;
      if (me.joinedAt <= maxOther) me.joinedAt = maxOther + 1;
      transport.track({ joinedAt: me.joinedAt, v: true });
      return; // track() republishes and calls back with the updated list
    }
    // room full: the latest joiners beyond the limit leave
    const rank = sorted.findIndex((p) => p.id === id);
    if (rank >= ROOM_MAX_PLAYERS) {
      phase = 'full';
      emit('full', state());
      transport.leave();
      return;
    }
    players = sorted.slice(0, ROOM_MAX_PLAYERS);
    const prevHost = hostId;
    hostId = electHost(players);
    const host = players.find((p) => p.id === hostId);
    if (hostId === id) {
      // (new) host: publish the config it inherited, keep the phase
      if (prevHost !== id) {
        transport.track({ cfg, phase: phase === 'racing' ? 'racing' : 'lobby' });
        samples = [];
        clock = { offset: 0, rtt: 0 };
      }
    } else if (host) {
      if (prevHost !== hostId) cfgSeen = false;
      if (host.cfg && typeof host.cfg.track === 'string') {
        const next = { track: host.cfg.track, laps: host.cfg.laps | 0 || DEFAULT_CFG.laps, physics: normPhys(host.cfg.physics) };
        const changed = next.track !== cfg.track || next.laps !== cfg.laps || next.physics !== cfg.physics;
        cfg = next;
        // the host changed track / laps after I said ready: ready again for the new race
        if (changed && cfgSeen && me.ready && phase === 'lobby') {
          me.ready = false;
          transport.track({ ready: false });
          emit('unready', { ...cfg });
        }
        cfgSeen = true;
      }
      if (prevHost !== hostId) startPings();
    }
    if (prevHost && prevHost !== hostId) emit('host', hostId, prevHost);
    // a lost LOBBY broadcast: the host's presence went racing -> lobby during my race
    // (only a change seen during this race counts: GO may overtake the host's 'racing')
    if (phase === 'racing' && host && host.phase === 'racing') hostSeenRacing = true;
    if (phase === 'racing' && hostSeenRacing && hostId !== id && host && host.phase === 'lobby' && prevHost === hostId && lastGo && now() - lastGo.startAtLocal > 5000) {
      phase = 'lobby';
      waiting = false;
      emit('lobby', state());
    }
    emit('change', state());
  }

  function startPings() {
    for (const t of pingTimers) clearTimeout(t);
    pingTimers = [];
    samples = [];
    for (let i = 0; i < PING_COUNT; i++) pingTimers.push(setTimeout(sendPing, i * PING_GAP_MS));
    const refresh = setInterval(sendPing, PING_REFRESH_MS);
    pingTimers.push(refresh);
    for (const t of pingTimers) t.unref?.();
  }

  function sendPing() {
    // no clock pings during a race (message budget); the race clock is fixed at GO
    if (!hostId || hostId === id || phase === 'left' || phase === 'racing') return;
    transport.send(MSG.PING, { to: hostId, t0: now() });
  }

  function onPing(d, from) {
    if (hostId !== id || !d || d.to !== id || typeof d.t0 !== 'number') return;
    transport.send(MSG.PONG, { to: from, t0: d.t0, th: now() });
  }

  function onPong(d, from) {
    if (!d || d.to !== id || from !== hostId || typeof d.t0 !== 'number' || typeof d.th !== 'number') return;
    const t1 = now();
    if (t1 - d.t0 < 0 || t1 - d.t0 > 10000) return;
    samples.push(pingSample(d.t0, d.th, t1));
    if (samples.length > 12) samples.shift();
    clock = estimateOffset(samples);
    emit('clock', { ...clock });
  }

  function onGo(d, from) {
    if (from !== hostId || !d || typeof d.at !== 'number' || !d.grid || typeof d.grid !== 'object') return;
    // repeated GO (loss tolerance): already started this one
    if (lastGo && lastGo.seed === d.seed >>> 0 && lastGo.startAtHost === d.at) return;
    if (waiting && lastWaitGo === `${d.seed}:${d.at}`) return;
    const mySlot = d.grid[id];
    if (!Number.isInteger(mySlot)) {
      // joined after the start: politely wait for the next race
      waiting = true;
      lastWaitGo = `${d.seed}:${d.at}`;
      emit('waiting', state());
      emit('change', state());
      return;
    }
    waiting = false;
    phase = 'racing';
    hostSeenRacing = false;
    me.ready = false;
    lastGo = {
      startAtLocal: d.at - clock.offset,
      startAtHost: d.at,
      seed: d.seed >>> 0,
      track: typeof d.track === 'string' ? d.track : cfg.track,
      laps: d.laps | 0 || cfg.laps,
      physics: d.px === 1 ? 'real' : d.px === 0 ? 'arcade' : normPhys(d.physics ?? cfg.physics),
      grid: { ...d.grid },
      hz: d.hz | 0 || 0,
      mySlot,
      hostId,
      players: state().players,
    };
    // after lastGo / phase are set: track() can call onPresence synchronously
    transport.track({ ready: false });
    emit('start', { ...lastGo });
    emit('change', state());
  }

  function onLobby(_d, from) {
    if (from !== hostId) return;
    if (phase === 'lobby' && !waiting) return; // repeated LOBBY
    phase = 'lobby';
    waiting = false;
    emit('lobby', state());
    emit('change', state());
  }

  async function enter(roomCode) {
    if (phase !== 'idle') throw new Error('room already used; create a new one');
    code = roomCode;
    me.joinedAt = now();
    phase = 'lobby';
    unsubs.push(
      transport.on('presence', onPresence),
      transport.on(MSG.PING, onPing),
      transport.on(MSG.PONG, onPong),
      transport.on(MSG.GO, onGo),
      transport.on(MSG.LOBBY, onLobby),
    );
    await transport.join(roomCode, { ...me });
    joined = true;
    onPresence(transport.presence());
    return code;
  }

  const api = {
    id,
    get code() {
      return code;
    },
    state,
    on(type, fn) {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type).add(fn);
      return () => handlers.get(type)?.delete(fn);
    },
    /** Create a new room (random code) and join it as host. */
    create(roomCode = makeRoomCode(rand)) {
      return enter(roomCode);
    },
    /** Join an existing room by code (any case / separators). */
    join(raw) {
      const c = normalizeRoomCode(raw);
      if (!c) return Promise.reject(new Error('bad room code'));
      return enter(c);
    },
    link(href) {
      return roomLink(code, href);
    },
    setReady(ready) {
      me.ready = !!ready;
      transport.track({ ready: me.ready });
    },
    setProfile(patch) {
      const p = {};
      for (const k of ['name', 'hero', 'body', 'color', 'number']) if (k in patch) p[k] = patch[k];
      Object.assign(me, p);
      transport.track(p);
    },
    /** Host only: track id and laps (1..9). */
    setConfig(next) {
      if (hostId !== id) return false;
      cfg = { track: next.track ?? cfg.track, laps: Math.max(1, Math.min(9, next.laps ?? cfg.laps)), physics: normPhys(next.physics ?? cfg.physics) };
      transport.track({ cfg });
      emit('change', state());
      return true;
    },
    /**
     * Host only: broadcast GO. Returns the go info (also emitted as 'start' locally).
     * @param {{hz?:number}} [opts]  state send rate for this race (race-net pickRates)
     */
    start(opts = {}) {
      if (hostId !== id || phase !== 'lobby') return null;
      const { grid } = assignGrid(players);
      const at = now() + startLeadMs;
      const seed = Math.floor(rand() * 0x100000000) >>> 0;
      const hz = opts.hz | 0;
      const d = { at, seed, track: cfg.track, laps: cfg.laps, grid };
      if (cfg.physics === 'real') d.px = 1; // short key: GO must stay inside MAX_MESSAGE_BYTES
      if (hz) d.hz = hz;
      phase = 'racing';
      me.ready = false;
      transport.track({ phase: 'racing', ready: false });
      sendRepeated(MSG.GO, d);
      lastGo = { startAtLocal: at, startAtHost: at, seed, track: cfg.track, laps: cfg.laps, physics: cfg.physics, grid: { ...grid }, hz, mySlot: grid[id], hostId: id, players: state().players };
      emit('start', { ...lastGo });
      emit('change', state());
      return { ...lastGo };
    },
    /** Host only: everybody back to the lobby (after results). */
    backToLobby() {
      if (hostId !== id) return false;
      phase = 'lobby';
      transport.track({ phase: 'lobby' });
      sendRepeated(MSG.LOBBY, {});
      emit('lobby', state());
      emit('change', state());
      return true;
    },
    /** Local clock -> host clock. */
    hostNow() {
      return now() + clock.offset;
    },
    lastStart() {
      return lastGo ? { ...lastGo } : null;
    },
    async leave() {
      if (phase === 'left') return;
      for (const t of pingTimers) clearTimeout(t);
      for (const t of repeatTimers) clearTimeout(t);
      pingTimers = [];
      repeatTimers = [];
      if (phase !== 'full') transport.send(MSG.BYE, {});
      phase = 'left';
      for (const u of unsubs) u();
      await transport.leave();
    },
    transport,
  };
  return api;
}
