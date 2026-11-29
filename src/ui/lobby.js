// Online lobby screens ("Play with friends", NETCODE.md integration checklist 1-2).
// Pure view: it renders what the online controller (src/online.js) tells it and reports
// taps through `handlers`; it never talks to the network itself. One screen section with
// sub-views (data-view): home (name + create / join), join (6-char code), busy
// (connecting), error (friendly NetError text + retry), lobby (room code, share, player
// cards, ready, host settings, start). Georgian + English (ui/i18n.js `net_*`), all text
// >= 14 px.
//
//   const lobby = createLobby(ui, handlers)   // ui = createUI(...) (tr, addScreen, showScreen)
//   lobby.showHome({name}) / showJoin({code, error}) / showBusy(textKey) / showError(code, retry)
//   lobby.showLobby(view) / update(view)       // view: see renderLobby()
//   lobby.status(s) ('online'|'reconnecting'|'offline'|...)  lobby.toast(text)
//   lobby.confirm(textKey, yesKey) -> Promise<boolean>
//   lobby.applyLang()
//   handlers: onBack, onCreate, onJoin(code), onName(name), onHero(step), onReady(on),
//             onTrack(id), onLaps(n), onPhysics('arcade'|'real'), onStart(), onShare(kind 'share'|'tg'|'copy'),
//             onRetry(), onLeave()

// styles: ./lobby.css (imported by ui/index.js: the title button / online HUD need them early)
import { HEROES, TRACK_LIST, trackInfo } from './roster.js';
import { heroFace, trackArt } from './art.js';

export const NAME_MAX = 14;
const CODE_LEN = 6;
const CODE_CHARS = /[^ABCDEFGHJKLMNPQRSTUVWXYZ23456789]/g;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Clean a display name: trimmed, single spaces, no control chars, max NAME_MAX chars. */
export function cleanName(raw) {
  const s = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...s].slice(0, NAME_MAX).join('');
}

/** Room code as typed: upper case, only code characters (0 -> O style typos dropped), max 6. */
export function cleanCodeInput(raw) {
  return String(raw ?? '')
    .toUpperCase()
    .replace(CODE_CHARS, '')
    .slice(0, CODE_LEN);
}

const CROWN = `<svg class="be-crown" viewBox="0 0 24 18" aria-hidden="true"><path d="M2 16 L3 5 L8 10 L12 2 L16 10 L21 5 L22 16 Z" fill="#ffd23f" stroke="#1b1030" stroke-width="2.2" stroke-linejoin="round"/></svg>`;
const TICK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5 L10 18 L20 6" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const SHARE_IC = `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M5 12v7h14v-7"/></g></svg>`;
const TG_IC = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 20.5 4.5 17.5 20 11.5 15.5 9 18.5 9.3 14 17 7.5 7.5 13 3 11.5Z" fill="currentColor"/></svg>`;
const COPY_IC = `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.6" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/></g></svg>`;

const TEMPLATE = /* html */ `
<header class="be-head">
  <button class="be-back" data-l="back" aria-label="back">‹</button>
  <h2 data-t="net_title" data-lr="title"></h2>
  <div class="be-lb-share" data-lr="share">
    <button class="be-btn be-lb-sbtn" data-l="share" data-v="share">${SHARE_IC}<span data-t="net_share"></span></button>
    <button class="be-btn be-lb-sbtn be-lb-tg" data-l="share" data-v="tg">${TG_IC}<span data-t="net_tg"></span></button>
    <button class="be-btn be-lb-sbtn" data-l="share" data-v="copy">${COPY_IC}<span data-t="net_copy"></span></button>
  </div>
</header>
<div class="be-lb-banner" data-lr="banner"></div>

<div class="be-lb-view be-lb-home" data-view="home">
  <label class="be-lb-namebox"><span data-t="net_your_name"></span>
    <input class="be-lb-name" data-lr="homeName" type="text" maxlength="24" autocomplete="nickname" spellcheck="false" enterkeyhint="done" /></label>
  <div class="be-lb-bigbtns">
    <button class="be-btn be-btn-play" data-l="create"><span data-t="net_create"></span><i>▶</i></button>
    <button class="be-btn be-lb-joinbtn" data-l="toJoin"><span data-t="net_join"></span></button>
  </div>
  <p class="be-lb-hint" data-t="net_bots_fill"></p>
</div>

<div class="be-lb-view be-lb-joinv" data-view="join">
  <p class="be-lb-hint" data-t="net_code_hint"></p>
  <div class="be-lb-coderow">
    <input class="be-lb-codein" data-lr="codeIn" type="text" inputmode="text" autocapitalize="characters" autocomplete="off"
      autocorrect="off" spellcheck="false" maxlength="9" placeholder="ABC234" aria-label="room code" enterkeyhint="go" />
    <button class="be-btn be-btn-play" data-l="join" data-lr="joinBtn"><span data-t="net_join_btn"></span><i>▶</i></button>
  </div>
  <p class="be-lb-err" data-lr="joinErr"></p>
</div>

<div class="be-lb-view be-lb-busy" data-view="busy">
  <div class="be-lb-spin" aria-hidden="true"></div>
  <p data-lr="busyText"></p>
</div>

<div class="be-lb-view be-lb-errv" data-view="error">
  <div class="be-lb-errface" aria-hidden="true">!</div>
  <p class="be-lb-errtext" data-lr="errText"></p>
  <div class="be-lb-bigbtns">
    <button class="be-btn be-btn-play" data-l="retry"><span data-t="net_retry"></span><i>↻</i></button>
    <button class="be-btn" data-l="back" data-t="back"></button>
  </div>
</div>

<div class="be-lb-view be-lb-room" data-view="lobby">
  <div class="be-lb-left">
    <div class="be-lb-codecard"><small data-t="net_room"></small><b data-lr="code"></b></div>
    <div class="be-lb-players be-scroll" data-lr="players"></div>
  </div>
  <div class="be-lb-right">
    <div class="be-lb-me">
      <div class="be-lb-herostep">
        <button class="be-arrow" data-l="hero" data-v="-1" aria-label="previous hero">‹</button>
        <span class="be-lb-myface" data-lr="myFace"></span>
        <button class="be-arrow" data-l="hero" data-v="1" aria-label="next hero">›</button>
      </div>
      <input class="be-lb-name" data-lr="roomName" type="text" maxlength="24" autocomplete="nickname" spellcheck="false" enterkeyhint="done" aria-label="name" />
    </div>
    <div class="be-lb-cfg" data-lr="cfg">
      <div class="be-lb-tracks" data-lr="tracks"></div>
      <div class="be-lb-phys" data-lr="phys" role="group"><span data-t="net_physics"></span>
        <button class="be-lb-physbtn" data-l="physics" data-v="arcade" data-lr="physArcade"><span></span></button><button class="be-lb-physbtn" data-l="physics" data-v="real" data-lr="physReal"><span></span></button></div>
      <div class="be-lb-laps"><span data-t="net_laps"></span>
        <button class="be-step" data-l="laps" data-v="-1" aria-label="-1">−</button><b data-lr="laps">3</b>
        <button class="be-step" data-l="laps" data-v="1" aria-label="+1">+</button></div>
    </div>
    <div class="be-lb-actions">
      <button class="be-btn be-lb-ready" data-l="ready" data-lr="readyBtn"><i class="be-lb-box">${TICK}</i><span data-t="net_im_ready"></span></button>
      <button class="be-btn be-btn-play be-lb-start" data-l="start" data-lr="startBtn"><span data-lr="startLabel"></span><i>▶</i></button>
      <p class="be-lb-waithost" data-lr="waitHost"></p>
    </div>
  </div>
</div>

<div class="be-lb-confirm" data-lr="confirm">
  <div class="be-lb-confirm-box">
    <p data-lr="confirmText"></p>
    <div class="be-lb-bigbtns">
      <button class="be-btn be-btn-play" data-l="yes"><span data-lr="yesText"></span></button>
      <button class="be-btn" data-l="no" data-t="net_no"></button>
    </div>
  </div>
</div>
<div class="be-lb-toast" data-lr="toast"></div>
`;

/**
 * @param {Object} ui  createUI() instance (tr, addScreen, showScreen, haptic)
 * @param {Object} handlers  see the file header
 */
export function createLobby(ui, handlers = {}) {
  const el = document.createElement('section');
  el.className = 'be-screen be-panel be-lobby';
  el.dataset.r = 'lobby';
  el.dataset.view = 'home';
  el.innerHTML = TEMPLATE;
  const $ = (r) => el.querySelector(`[data-lr="${r}"]`);
  const tr = (k, v) => ui.tr(k, v);
  let view = 'home';
  let last = null; // last lobby view model
  let confirmResolve = null;
  let toastTimer = 0;
  let statusNow = 'online';
  let errRetry = true;
  let errCode = '';
  let busyKey = 'net_connecting';

  ui.addScreen('lobby', el, () => handlers.onBack?.());

  // ------------------------------------------------------------- input fields
  const homeName = $('homeName');
  const roomName = $('roomName');
  const codeIn = $('codeIn');
  const commitName = (input) => {
    const n = cleanName(input.value);
    if (n) {
      input.value = n;
      handlers.onName?.(n);
    } else if (last?.myName) input.value = last.myName;
  };
  for (const inp of [homeName, roomName]) {
    inp.addEventListener('change', () => commitName(inp));
    inp.addEventListener('blur', () => commitName(inp));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') inp.blur();
    });
  }
  codeIn.addEventListener('input', () => {
    const v = cleanCodeInput(codeIn.value);
    if (codeIn.value !== v) codeIn.value = v;
    $('joinBtn').classList.toggle('is-off', v.length !== CODE_LEN);
    setText($('joinErr'), '');
  });
  codeIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') act.join();
  });

  // ------------------------------------------------------------------ actions
  const act = {
    back: () => {
      if (view === 'join') return showHome();
      handlers.onBack?.();
    },
    toJoin: () => showJoin(),
    create: () => {
      commitName(homeName);
      handlers.onCreate?.();
    },
    join: () => {
      const v = cleanCodeInput(codeIn.value);
      if (v.length !== CODE_LEN) {
        setText($('joinErr'), tr('net_err_bad_code'));
        codeIn.focus();
        return;
      }
      codeIn.blur();
      handlers.onJoin?.(v);
    },
    retry: () => handlers.onRetry?.(),
    share: (b) => handlers.onShare?.(b.dataset.v),
    hero: (b) => handlers.onHero?.(Number(b.dataset.v) || 1),
    ready: () => handlers.onReady?.(!(last && last.meReady)),
    track: (b) => last?.isHost && handlers.onTrack?.(b.dataset.v),
    laps: (b) => last?.isHost && handlers.onLaps?.(Math.max(1, Math.min(5, (last.cfg?.laps || 3) + (Number(b.dataset.v) || 0)))),
    physics: (b) => last?.isHost && handlers.onPhysics?.(b.dataset.v === 'real' ? 'real' : 'arcade'),
    start: () => handlers.onStart?.(),
    yes: () => closeConfirm(true),
    no: () => closeConfirm(false),
  };
  el.addEventListener('click', (e) => {
    const b = e.target.closest('[data-l]');
    if (!b || !el.contains(b) || b.disabled) return;
    const fn = act[b.dataset.l];
    if (fn) {
      ui.haptic?.('select');
      fn(b);
    }
  });

  // ------------------------------------------------------------------ helpers
  const cache = new WeakMap();
  function setText(node, v) {
    v = String(v ?? '');
    if (cache.get(node) !== v) {
      cache.set(node, v);
      node.textContent = v;
    }
  }
  function setHTML(node, v) {
    if (cache.get(node) !== v) {
      cache.set(node, v);
      node.innerHTML = v;
    }
  }
  function setView(v, show = true) {
    view = v;
    el.dataset.view = v;
    for (const n of el.querySelectorAll('[data-view]')) n.classList.toggle('is-on', n.dataset.view === v);
    setText($('title'), tr('net_title'));
    if (show && ui.screen !== 'lobby') ui.showScreen('lobby');
    renderBanner();
  }

  function showHome({ name } = {}) {
    if (name != null && document.activeElement !== homeName) homeName.value = name;
    setView('home');
  }
  function showJoin({ code = '', error = '' } = {}) {
    codeIn.value = cleanCodeInput(code);
    $('joinBtn').classList.toggle('is-off', codeIn.value.length !== CODE_LEN);
    setText($('joinErr'), error ? tr(error) : '');
    setView('join');
    // focus only on a real user flow (keyboard pops up on phones)
    setTimeout(() => view === 'join' && !codeIn.value && codeIn.focus({ preventScroll: true }), 60);
  }
  function showBusy(key = 'net_connecting') {
    busyKey = key;
    setText($('busyText'), tr(key));
    setView('busy');
  }
  /** Friendly error: NetError code (unavailable / unreachable / refused / offline / ...). */
  function showError(code, retry = true) {
    errCode = code || 'generic';
    errRetry = retry;
    renderError();
    setView('error');
  }
  function renderError() {
    const key = 'net_err_' + errCode;
    const txt = tr(key);
    setText($('errText'), txt === key ? tr('net_err_generic') : txt);
    el.querySelector('[data-l="retry"]').style.display = errRetry ? '' : 'none';
  }

  // ------------------------------------------------------------------- lobby
  /**
   * view = {code, isHost, cfg:{track, laps, physics ('arcade'|'real', default arcade)}, players:[{id, name, hero, color, ready, isHost,
   *   isMe, lag ('good'|'ok'|'bad'|'')}], meReady, myName, myHero, allReady, waiting,
   *   bigRoom, humans}
   */
  function renderLobby(v) {
    last = v;
    setText($('code'), v.code || '');
    // player cards (8 seats: humans first, then free seats)
    const cards = [];
    for (const p of v.players) {
      const h = HEROES.find((x) => x.id === p.hero) || HEROES[0];
      cards.push(`<div class="be-lb-card${p.isMe ? ' is-me' : ''}${p.ready || p.isHost ? ' is-ready' : ''}" data-id="${esc(p.id)}" style="--c:${esc(p.color || h.colors?.main || '#888')}">
        <span class="be-lb-face">${heroFace(h, 'be-face')}${p.isHost ? CROWN : ''}</span>
        <span class="be-lb-who"><b>${esc(p.name)}</b><small>${p.isHost ? tr('net_host') : p.ready ? tr('net_ready') : tr('net_not_ready')}${p.isMe ? ' · ' + tr('net_you') : ''}</small></span>
        <i class="be-lb-dot ${p.lag || 'good'}" aria-hidden="true"></i>
        <span class="be-lb-tick${p.ready || p.isHost ? ' is-on' : ''}">${TICK}</span></div>`);
    }
    const free = Math.max(0, Math.min(8, 8) - v.players.length);
    if (free > 0) cards.push(`<div class="be-lb-card is-free"><span class="be-lb-free">+</span><span class="be-lb-who"><b>${esc(tr('net_empty_slot'))}</b><small>${esc(tr('net_invite'))}</small></span></div>`);
    setHTML($('players'), cards.join(''));
    // up to 3 players: one wide card per row (names and status are not cut); more: 2 columns
    $('players').classList.toggle('is-few', v.players.length <= 3);
    // me
    const myH = HEROES.find((x) => x.id === v.myHero) || HEROES[0];
    setHTML($('myFace'), heroFace(myH, 'be-face'));
    if (document.activeElement !== roomName) roomName.value = v.myName || '';
    // config
    setHTML(
      $('tracks'),
      TRACK_LIST.map((t) => {
        const info = trackInfo(ui.getLanguage(), t.id);
        return `<button class="be-lb-track be-th-${t.theme}${t.id === v.cfg.track ? ' is-on' : ''}" data-l="track" data-v="${t.id}" style="--ta:${t.colors.a};--tg:${t.colors.glow}"${v.isHost ? '' : ' disabled'}>
          <span class="be-lb-trackart">${trackArt(t.theme)}</span><b>${esc(info.name)}</b></button>`;
      }).join('')
    );
    setText($('laps'), v.cfg.laps);
    {
      // REALISM.md 1.5: the host picks the physics, guests see it as a chip ("REAL PHYSICS" / "ARCADE PHYSICS")
      const phys = v.cfg.physics === 'real' ? 'real' : 'arcade';
      const box = $('phys');
      box.dataset.phys = phys;
      box.classList.toggle('is-guest', !v.isHost);
      for (const b of [$('physArcade'), $('physReal')]) {
        b.classList.toggle('is-on', b.dataset.v === phys);
        b.disabled = !v.isHost;
      }
      $('physReal').title = $('physArcade').title = tr(phys === 'real' ? 'physics_real' : 'physics_arcade');
      setText($('physArcade').firstChild, tr(v.isHost ? 'phys_arcade_s' : 'physics_arcade'));
      setText($('physReal').firstChild, tr(v.isHost ? 'phys_real_s' : 'physics_real'));
    }
    $('cfg').classList.toggle('is-guest', !v.isHost);
    // ready / start
    const rb = $('readyBtn');
    rb.classList.toggle('is-on', !!v.meReady);
    rb.style.display = v.isHost ? 'none' : '';
    const sb = $('startBtn');
    sb.style.display = v.isHost ? '' : 'none';
    const readyN = v.players.filter((p) => p.ready || p.isHost).length;
    setText($('startLabel'), v.humans < 2 ? tr('net_start_bots') : tr('net_start'));
    sb.classList.toggle('is-dim', v.humans >= 2 && !v.allReady);
    sb.dataset.state = v.humans < 2 ? 'bots' : v.allReady ? 'go' : 'wait';
    setText($('waitHost'), v.isHost ? (v.humans >= 2 ? tr('net_n_ready', { n: readyN, m: v.humans }) : tr('net_bots_fill')) : v.waiting ? '' : tr('net_wait_host'));
    renderBanner();
  }
  function showLobby(v) {
    renderLobby(v);
    setView('lobby');
  }

  function renderBanner() {
    const b = $('banner');
    let text = '';
    let cls = '';
    if (statusNow === 'reconnecting' || statusNow === 'connecting') {
      if (view === 'lobby') {
        text = tr('net_reconnecting');
        cls = 'warn';
      }
    } else if (statusNow === 'offline' && view === 'lobby') {
      text = tr('net_lost');
      cls = 'bad';
    } else if (view === 'lobby' && last?.waiting) {
      text = tr('net_waiting');
      cls = 'info';
    } else if (view === 'lobby' && last?.bigRoom) {
      text = tr('net_big_room');
      cls = 'warn';
    }
    setText(b, text);
    b.className = 'be-lb-banner' + (text ? ' is-on ' + cls : '');
    $('share').style.display = view === 'lobby' ? '' : 'none';
  }

  function status(s) {
    statusNow = s || 'online';
    renderBanner();
  }

  function toast(text, ms = 2400) {
    const t = $('toast');
    setText(t, text);
    t.classList.remove('is-on');
    void t.offsetWidth;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-on'), ms);
  }

  function confirm(textKey, yesKey = 'net_yes') {
    closeConfirm(false);
    setText($('confirmText'), tr(textKey));
    setText($('yesText'), tr(yesKey));
    $('confirm').classList.add('is-on');
    return new Promise((r) => (confirmResolve = r));
  }
  function closeConfirm(v) {
    $('confirm').classList.remove('is-on');
    const r = confirmResolve;
    confirmResolve = null;
    r?.(v);
  }

  function applyLang() {
    for (const n of el.querySelectorAll('[data-t]')) n.textContent = tr(n.dataset.t);
    if (view === 'busy') setText($('busyText'), tr(busyKey));
    if (view === 'error') renderError();
    if (last) renderLobby(last);
    setView(view, false);
  }

  return {
    el,
    showHome,
    showJoin,
    showBusy,
    showError,
    showLobby,
    update(v) {
      if (view === 'lobby') renderLobby(v);
      else last = v;
    },
    status,
    toast,
    confirm,
    closeConfirm: () => closeConfirm(false),
    applyLang,
    get view() {
      return view;
    },
  };
}
