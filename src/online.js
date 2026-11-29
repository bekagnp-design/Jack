// Online play controller ("Play with friends", NETCODE.md integration checklist).
// Owns the transport + room for one visit to the lobby, drives the lobby view
// (ui/lobby.js) and hands race starts / returns to main.js through hooks. main.js owns the
// race loop (createNetRace + ticksDue / step) and the HUD / results.
//
//   const online = createOnline({ ui, hooks: { onRaceStart(go), onLobby(), onExit(), onStatus(s), onHost(name) } })
//   online.open()                 menu "Play with friends"
//   online.autoJoin(code)         ?room=CODE / Telegram start_param
//   online.room / online.transport / online.inRoom
//   online.backToLobby()          results: host -> everybody back; guest -> local lobby
//   online.showLobby()            after a race (also on the room 'lobby' event)
//   online.leave()                exit online play completely (menu)
//
// Not sim code: Date.now / Math.random are fine here.

import { createTransport, netAvailable } from './net/transport.js';
import { createRoom, telegramShareUrl } from './net/room.js';
import { pickRates, roomFits } from './net/race-net.js';
import { createLobby, cleanName } from './ui/lobby.js';
import { tgUserName } from './ui/telegram.js';
import { HERO_IDS } from './ui/roster.js';

const K_NAME = 'be.netname';
const K_LAPS = 'be.netlaps';

const load = (k) => {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null');
  } catch {
    return null;
  }
};
const save = (k, v) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {}
};

/** Saved display name, else the Telegram first name, else "Player1234" (saved). */
export function defaultName() {
  const saved = cleanName(load(K_NAME) || '');
  if (saved) return saved;
  const n = cleanName(tgUserName() || '') || `Player${1000 + Math.floor(Math.random() * 9000)}`;
  save(K_NAME, n);
  return n;
}

/** Map anything a join / create can throw to a lobby error code. */
export function errorCode(err) {
  if (!err) return 'generic';
  if (err.code && typeof err.code === 'string') return err.code;
  if (/room code/i.test(err.message || '')) return 'bad_code';
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'unreachable';
  return 'generic';
}

export { createNetRace } from './net/race-net.js';

export function createOnline({ ui, hooks = {} }) {
  let transport = null;
  let room = null;
  let unsubs = [];
  let name = defaultName();
  let lastAction = null; // {kind: 'create'} | {kind: 'join', code}
  let attempt = 0; // cancels stale joins (back pressed while connecting)
  let inRace = false;
  let status = 'idle';
  const trail = []; // QA: recent room events (window.__game.online().trail)
  const note = (ev, extra = '') => {
    trail.push(`${(Date.now() % 1e6) / 1000} ${ev} ${extra}`);
    if (trail.length > 40) trail.shift();
  };

  const lobby = createLobby(ui, {
    onBack: () => (room ? leave() : exit()),
    onCreate: () => connect({ kind: 'create' }),
    onJoin: (code) => connect({ kind: 'join', code }),
    onRetry: () => (lastAction ? connect(lastAction) : lobby.showHome({ name })),
    onName: (n) => {
      name = cleanName(n) || name;
      save(K_NAME, name);
      room?.setProfile({ name });
      refresh();
    },
    onHero: (d) => {
      const l = ui.getLivery();
      const i = HERO_IDS.indexOf(l.character);
      const next = HERO_IDS[(((i + d) % HERO_IDS.length) + HERO_IDS.length) % HERO_IDS.length];
      ui.setLivery({ character: next });
      room?.setProfile({ hero: next });
      refresh();
    },
    onReady: (on) => {
      room?.setReady(on);
      refresh();
    },
    onPhysics: (p) => {
      room?.setConfig({ physics: p === 'real' ? 'real' : 'arcade' });
    },
    onTrack: (id) => {
      room?.setConfig({ track: id });
      ui.setTrackId?.(id);
    },
    onLaps: (n) => {
      save(K_LAPS, n);
      room?.setConfig({ laps: n });
    },
    onStart: () => startRace(),
    onShare: (kind) => share(kind),
  });

  function profile() {
    const l = ui.getLivery();
    return { name, hero: l.character, body: l.body, color: l.color, number: l.number };
  }

  function lagOf(p, s) {
    if (p.isMe && !s.isHost) {
      const rtt = s.clock?.rtt ?? -1;
      if (rtt < 0) return 'good';
      return rtt < 180 ? 'good' : rtt < 450 ? 'ok' : 'bad';
    }
    return status === 'reconnecting' && p.isMe ? 'bad' : 'good';
  }

  function view() {
    const s = room.state();
    const me = s.players.find((p) => p.isMe) || {};
    return {
      code: s.code,
      isHost: s.isHost,
      cfg: s.cfg,
      players: s.players.map((p) => ({ ...p, lag: lagOf(p, s) })),
      meReady: !!me.ready,
      myName: name,
      myHero: ui.getLivery().character,
      allReady: s.allReady,
      waiting: s.waiting,
      humans: s.players.length,
      bigRoom: !roomFits(s.players.length, transport?.kind),
    };
  }
  function refresh() {
    if (room && room.code) lobby.update(view());
  }

  function cleanup() {
    for (const u of unsubs) u();
    unsubs = [];
    const r = room;
    room = null;
    transport = null;
    inRace = false;
    status = 'idle';
    if (r) r.leave().catch(() => {});
  }

  async function connect(action) {
    cleanup();
    lastAction = action;
    const my = ++attempt;
    if (!netAvailable()) return lobby.showError('unavailable', false);
    transport = createTransport();
    if (!transport) return lobby.showError('unavailable', false);
    room = createRoom({ transport, profile: profile() });
    wire();
    lobby.showBusy('net_connecting');
    try {
      if (action.kind === 'create') {
        await room.create();
        if (my !== attempt) return;
        const laps = Math.max(1, Math.min(5, load(K_LAPS) | 0 || 3));
        // the host's default physics follows its own mode; editable in the lobby (REALISM.md 1.5)
        room.setConfig({ track: ui.getTrackId?.() || 'lake', laps, physics: ui.getMode?.() === 'realistic' ? 'real' : 'arcade' });
      } else {
        await room.join(action.code);
        if (my !== attempt) return;
      }
      lastAction = { kind: 'join', code: room.code }; // a retry rejoins the same room
      status = transport.status || 'online';
      lobby.status(status);
      lobby.showLobby(view());
      // joined by code / link but nobody is there: probably a typo or an old link
      // (checked a moment later: on a slow link the others' presence may still be on its way)
      if (action.kind === 'join') {
        const r = room;
        setTimeout(() => {
          if (room === r && !inRace && r.state().players.length < 2) lobby.toast(ui.tr('net_empty_room', { code: r.code }), 4500);
        }, 1500);
      }
    } catch (err) {
      if (my !== attempt) return;
      console.warn('[online] join failed', err);
      const code = errorCode(err);
      cleanup();
      if (code === 'bad_code') lobby.showJoin({ code: action.code, error: 'net_err_bad_code' });
      else lobby.showError(code, code !== 'full');
    }
  }

  function wire() {
    const r = room;
    const t = transport;
    unsubs.push(
      r.on('change', () => {
        if (!inRace) refresh();
      }),
      r.on('start', (go) => {
        note('start', go.seed);
        inRace = true;
        lobby.closeConfirm();
        hooks.onRaceStart?.(go, { room: r, transport: t });
      }),
      r.on('lobby', () => {
        note('lobby', inRace);
        inRace = false;
        // always: main leaves the race / results screen if it is still on one
        hooks.onLobby?.();
        refresh();
      }),
      r.on('waiting', () => refresh()),
      r.on('unready', () => {
        if (!inRace) lobby.toast(ui.tr('net_cfg_changed'));
        refresh();
      }),
      r.on('full', () => {
        cleanup();
        lobby.showError('full', false);
      }),
      r.on('host', (hostId) => {
        const p = r.state().players.find((x) => x.id === hostId);
        if (p) hooks.onHost?.(p.name, hostId === r.id);
        if (p && !inRace) lobby.toast(ui.tr('net_new_host', { name: p.name }));
        refresh();
      }),
      t.on('status', (s) => {
        status = s.status;
        lobby.status(status);
        hooks.onStatus?.(status);
        if (status === 'offline' && !inRace && room === r) {
          cleanup();
          lobby.showError('offline', true);
        }
        refresh();
      }),
    );
  }

  async function startRace() {
    if (!room) return;
    const s = room.state();
    if (!s.isHost || s.phase !== 'lobby') return;
    const humans = s.players.length;
    if (humans < 2) {
      if (!(await lobby.confirm('net_confirm_bots', 'net_start_bots'))) return;
    } else if (!s.allReady) {
      if (!(await lobby.confirm('net_confirm_unready', 'net_yes'))) return;
    }
    if (!room || !room.state().isHost) return;
    room.start({ hz: pickRates(room.state().players.length, transport.kind) });
  }

  async function share(kind) {
    if (!room) return;
    const link = room.link();
    const text = ui.tr('net_title') + ': Burn & Earn ' + room.code;
    if (kind === 'share' && navigator.share) {
      try {
        await navigator.share({ title: 'Burn & Earn', text, url: link });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    if (kind === 'tg') {
      const url = telegramShareUrl(link, `Race me in Burn & Earn! Room ${room.code}`);
      const tg = window.Telegram?.WebApp;
      try {
        if (tg && tg.initData && tg.openTelegramLink) tg.openTelegramLink(url);
        else window.open(url, '_blank', 'noopener');
      } catch {
        window.open(url, '_blank', 'noopener');
      }
      return;
    }
    // copy (also the share fallback)
    let ok = false;
    try {
      await navigator.clipboard.writeText(link);
      ok = true;
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = link;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.append(ta);
        ta.select();
        ok = document.execCommand('copy');
        ta.remove();
      } catch {}
    }
    lobby.toast(ok ? ui.tr('net_copied') : ui.tr('net_copy_fail', { code: room.code }));
  }

  async function leave() {
    attempt++;
    cleanup();
    lastAction = null;
    lobby.showHome({ name });
  }
  function exit() {
    attempt++;
    cleanup();
    lastAction = null;
    hooks.onExit?.();
  }

  return {
    lobby,
    get room() {
      return room;
    },
    get transport() {
      return transport;
    },
    get inRoom() {
      return !!(room && room.code);
    },
    get name() {
      return name;
    },
    trail,
    open() {
      if (room && room.code) return lobby.showLobby(view());
      lobby.showHome({ name });
    },
    autoJoin(code) {
      connect({ kind: 'join', code });
    },
    /** Results: the host brings everybody back; a guest goes to the lobby view locally. */
    backToLobby() {
      note('backToLobby', inRace);
      if (!room) return lobby.showHome({ name });
      if (room.state().isHost) room.backToLobby();
      inRace = false;
      lobby.showLobby(view());
    },
    showLobby() {
      note('showLobby', inRace);
      inRace = false;
      if (room && room.code) lobby.showLobby(view());
      else lobby.showHome({ name });
    },
    /** Leave the room and online play (menu). */
    exit,
    /** Leave the room, stay in the "Play with friends" home. */
    leave,
    setProfile(p) {
      room?.setProfile(p);
    },
    applyLang: () => lobby.applyLang(),
  };
}
