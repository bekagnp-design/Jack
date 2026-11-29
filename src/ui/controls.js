// Touch + keyboard input (ROUND3.md 6.2). Multi-touch safe: pointer events, every control
// keeps its own pointer ids, so holding GAS with one finger while another finger taps
// ITEM / SKILL / RESET or steers always works.
//
//   steer pair   a pointer is assigned to the nearer of the two buttons by x: sliding a
//                thumb from one to the other switches direction without lifting
//   pedal pair   GAS / BRAKE share one pointer logic the same way (slide to switch)
//   thumb roll   a pointer that is holding GAS and moves onto ITEM or SKILL fires that
//                button once and keeps the gas held; it fires again only after leaving
//                the button rect and coming back
//   edges        ITEM, SKILL, RESET fire on pointerdown (one poll each)
//   held         LOOK-BACK
//   edge (view)  CAMERA button / key C: onCameraPress (render-only view cycle, never in getInput)
//   keyboard     Up/W gas, Down/S brake, Left Right/A D steer, Space/E item,
//                Shift/F skill, R reset, Q/B look back
//
// getInput() -> {left, right, gas, brake, useItem, useSkill, lookBack, reset}; with
// setAutoGas(true) the UI sends gas = !brake (the sim does not know about the assist).
// `env` = {window, document} can be injected (tests run without a DOM).

export const KEY_HELD = Object.freeze({
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake', KeyQ: 'back', KeyB: 'back',
});
export const KEY_EDGE = Object.freeze({
  Space: 'item', KeyE: 'item', ShiftLeft: 'skill', ShiftRight: 'skill', KeyF: 'skill', KeyR: 'reset', KeyC: 'camera',
});

const inside = (r, x, y, slop = 0) => x >= r.left - slop && x <= r.right + slop && y >= r.top - slop && y <= r.bottom + slop;

export function createControls({
  leftBtn, rightBtn, gasBtn, brakeBtn, itemBtn, skillBtn, resetBtn, backBtn, cameraBtn,
  onItemPress, onSkillPress, onResetPress, onCameraPress, onLookBack, onPedal, isActive = () => true, env,
}) {
  const win = env?.window ?? (typeof window !== 'undefined' ? window : null);
  const doc = env?.document ?? (typeof document !== 'undefined' ? document : null);
  const steer = new Map(); // pointerId -> 'left' | 'right'
  const pedals = new Map(); // pointerId -> {pedal: 'gas' | 'brake', over: null | 'item' | 'skill'}
  const backPointers = new Set();
  const keys = { left: false, right: false, gas: false, brake: false, back: false };
  const queued = { item: false, skill: false, reset: false, camera: false };
  const edgeBtn = { item: itemBtn, skill: skillBtn, reset: resetBtn, camera: cameraBtn };
  const edgeCb = { item: () => onItemPress?.(), skill: () => onSkillPress?.(), reset: () => onResetPress?.(), camera: () => onCameraPress?.() };
  let autoGas = false;
  let wasBack = false;
  let wasGas = false;
  let wasBrake = false;

  const held = () => {
    let left = keys.left;
    let right = keys.right;
    let gas = keys.gas;
    let brake = keys.brake;
    for (const s of steer.values()) s === 'left' ? (left = true) : (right = true);
    for (const p of pedals.values()) p.pedal === 'gas' ? (gas = true) : (brake = true);
    return { left, right, gas, brake, back: backPointers.size > 0 || keys.back };
  };

  const refresh = () => {
    const h = held();
    leftBtn.classList.toggle('is-down', h.left);
    rightBtn.classList.toggle('is-down', h.right);
    gasBtn?.classList.toggle('is-down', h.gas);
    brakeBtn?.classList.toggle('is-down', h.brake);
    backBtn?.classList.toggle('is-down', h.back);
    if (h.back !== wasBack) {
      wasBack = h.back;
      onLookBack?.(h.back);
    }
    if (h.gas !== wasGas) {
      wasGas = h.gas;
      onPedal?.('gas', h.gas);
    }
    if (h.brake !== wasBrake) {
      wasBrake = h.brake;
      onPedal?.('brake', h.brake);
    }
  };

  const capture = (e) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
  };

  // ---- steer pair
  const steerSide = (x) => {
    const a = leftBtn.getBoundingClientRect();
    const b = rightBtn.getBoundingClientRect();
    return Math.abs(x - (a.left + a.right) / 2) <= Math.abs(x - (b.left + b.right) / 2) ? 'left' : 'right';
  };
  const steerDown = (e) => {
    e.preventDefault();
    steer.set(e.pointerId, steerSide(e.clientX));
    capture(e);
    refresh();
  };
  const steerMove = (e) => {
    if (!steer.has(e.pointerId)) return;
    const s = steerSide(e.clientX);
    if (s !== steer.get(e.pointerId)) {
      steer.set(e.pointerId, s);
      refresh();
    }
  };
  const steerUp = (e) => {
    if (steer.delete(e.pointerId)) refresh();
  };
  for (const b of [leftBtn, rightBtn]) {
    b.addEventListener('pointerdown', steerDown);
    b.addEventListener('pointermove', steerMove);
    b.addEventListener('pointerup', steerUp);
    b.addEventListener('pointercancel', steerUp);
    b.addEventListener('lostpointercapture', steerUp);
  }

  // ---- edge buttons
  const press = (name) => {
    queued[name] = true;
    const b = edgeBtn[name];
    if (b) {
      b.classList.add('is-down');
      setTimeout(() => b.classList.remove('is-down'), 130);
    }
    edgeCb[name]();
  };
  for (const name of ['item', 'skill', 'reset', 'camera']) {
    edgeBtn[name]?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      press(name);
    });
  }

  // ---- pedal pair (+ thumb roll onto ITEM / SKILL)
  const visible = (el) => !!el && !el.hidden;
  const pedalAt = (x, y) => {
    const g = visible(gasBtn) ? gasBtn.getBoundingClientRect() : null;
    const b = visible(brakeBtn) ? brakeBtn.getBoundingClientRect() : null;
    if (g && inside(g, x, y)) return 'gas';
    if (b && inside(b, x, y)) return 'brake';
    return null;
  };
  const rollAt = (x, y) => {
    for (const name of ['item', 'skill']) {
      const el = edgeBtn[name];
      if (el && inside(el.getBoundingClientRect(), x, y)) return name;
    }
    return null;
  };
  const pedalDown = (e) => {
    e.preventDefault();
    const which = pedalAt(e.clientX, e.clientY) || (e.currentTarget === brakeBtn ? 'brake' : 'gas');
    pedals.set(e.pointerId, { pedal: which, over: null });
    capture(e);
    refresh();
  };
  const pedalMove = (e) => {
    const p = pedals.get(e.pointerId);
    if (!p) return;
    const at = pedalAt(e.clientX, e.clientY);
    if (at) {
      p.over = null;
      if (at !== p.pedal) {
        p.pedal = at;
        refresh();
      }
      return;
    }
    const over = p.pedal === 'gas' ? rollAt(e.clientX, e.clientY) : null;
    if (over !== p.over) {
      p.over = over;
      if (over) press(over);
    }
  };
  const pedalUp = (e) => {
    if (pedals.delete(e.pointerId)) refresh();
  };
  for (const b of [gasBtn, brakeBtn]) {
    if (!b) continue;
    b.addEventListener('pointerdown', pedalDown);
    b.addEventListener('pointermove', pedalMove);
    b.addEventListener('pointerup', pedalUp);
    b.addEventListener('pointercancel', pedalUp);
    b.addEventListener('lostpointercapture', pedalUp);
  }

  // ---- look back (held)
  if (backBtn) {
    backBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      backPointers.add(e.pointerId);
      capture(e);
      refresh();
    });
    const backUp = (e) => {
      if (backPointers.delete(e.pointerId)) refresh();
    };
    backBtn.addEventListener('pointerup', backUp);
    backBtn.addEventListener('pointercancel', backUp);
    backBtn.addEventListener('lostpointercapture', backUp);
  }

  // ---- keyboard
  const onKeyDown = (e) => {
    if (!isActive()) return;
    const h = KEY_HELD[e.code];
    const g = KEY_EDGE[e.code];
    if (h) {
      e.preventDefault();
      keys[h] = true;
      refresh();
    } else if (g) {
      e.preventDefault();
      if (!e.repeat) press(g);
    }
  };
  const onKeyUp = (e) => {
    const h = KEY_HELD[e.code];
    if (h) {
      keys[h] = false;
      refresh();
    }
  };
  const releaseAll = () => {
    steer.clear();
    pedals.clear();
    backPointers.clear();
    for (const k of Object.keys(keys)) keys[k] = false;
    refresh();
  };
  const onVis = () => doc?.hidden && releaseAll();
  win?.addEventListener('keydown', onKeyDown);
  win?.addEventListener('keyup', onKeyUp);
  win?.addEventListener('blur', releaseAll);
  doc?.addEventListener('visibilitychange', onVis);

  return {
    /** Polled once per sim tick. useItem / useSkill / reset are true for exactly one poll. */
    getInput() {
      const h = held();
      const out = {
        left: h.left,
        right: h.right,
        gas: autoGas ? !h.brake : h.gas,
        brake: h.brake,
        useItem: queued.item,
        useSkill: queued.skill,
        lookBack: h.back,
        reset: queued.reset,
      };
      queued.item = queued.skill = queued.reset = queued.camera = false;
      return out;
    },
    /** True while the look-back button / Q / B is held. */
    get lookBack() {
      return held().back;
    },
    setAutoGas(on) {
      autoGas = !!on;
      for (const [id, p] of pedals) if (autoGas && p.pedal === 'gas') pedals.delete(id);
      refresh();
    },
    get autoGas() {
      return autoGas;
    },
    reset() {
      releaseAll();
      queued.item = queued.skill = queued.reset = false;
    },
    dispose() {
      win?.removeEventListener('keydown', onKeyDown);
      win?.removeEventListener('keyup', onKeyUp);
      win?.removeEventListener('blur', releaseAll);
      doc?.removeEventListener('visibilitychange', onVis);
    },
  };
}
