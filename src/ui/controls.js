// Touch + keyboard input. Multi-touch safe (pointer events, one record per pointerId).
// Each steer pointer is assigned to the nearest steer button by x, so sliding a thumb from
// ◀ to ▶ switches direction without lifting. The item (spell) button is an edge trigger.
// The look-back button is held (its own pointer set, so it combines with steering and the
// spell button under several fingers); keyboard: hold Q or B.

export function createControls({ leftBtn, rightBtn, itemBtn, backBtn, onItemPress, onLookBack, isActive }) {
  const pointers = new Map(); // pointerId -> 'left' | 'right'
  const backPointers = new Set(); // pointerIds holding the look-back button
  const keys = { left: false, right: false, back: false };
  let wasBack = false;
  let itemQueued = false;
  const centers = { left: 0, right: 0 };

  const measure = () => {
    const a = leftBtn.getBoundingClientRect();
    const b = rightBtn.getBoundingClientRect();
    centers.left = a.left + a.width / 2;
    centers.right = b.left + b.width / 2;
  };
  const sideOf = (x) => (Math.abs(x - centers.left) <= Math.abs(x - centers.right) ? 'left' : 'right');

  const refresh = () => {
    let l = false;
    let r = false;
    for (const s of pointers.values()) s === 'left' ? (l = true) : (r = true);
    leftBtn.classList.toggle('is-down', l || keys.left);
    rightBtn.classList.toggle('is-down', r || keys.right);
    const back = backPointers.size > 0 || keys.back;
    backBtn?.classList.toggle('is-down', back);
    if (back !== wasBack) {
      wasBack = back;
      onLookBack?.(back);
    }
  };

  const down = (e) => {
    e.preventDefault();
    measure();
    pointers.set(e.pointerId, sideOf(e.clientX));
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    refresh();
  };
  const move = (e) => {
    if (!pointers.has(e.pointerId)) return;
    const s = sideOf(e.clientX);
    if (s !== pointers.get(e.pointerId)) {
      pointers.set(e.pointerId, s);
      refresh();
    }
  };
  const up = (e) => {
    if (pointers.delete(e.pointerId)) refresh();
  };
  for (const b of [leftBtn, rightBtn]) {
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointermove', move);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('lostpointercapture', up);
  }

  if (backBtn) {
    backBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      backPointers.add(e.pointerId);
      try {
        backBtn.setPointerCapture(e.pointerId);
      } catch {}
      refresh();
    });
    const backUp = (e) => {
      if (backPointers.delete(e.pointerId)) refresh();
    };
    backBtn.addEventListener('pointerup', backUp);
    backBtn.addEventListener('pointercancel', backUp);
    backBtn.addEventListener('lostpointercapture', backUp);
  }

  const pressItem = () => {
    itemQueued = true;
    itemBtn.classList.add('is-down');
    setTimeout(() => itemBtn.classList.remove('is-down'), 120);
    onItemPress?.();
  };
  itemBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    pressItem();
  });

  const KEYMAP = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right' };
  const ITEM_KEYS = new Set(['Space', 'ArrowUp', 'KeyW', 'Enter', 'KeyE']);
  const BACK_KEYS = new Set(['KeyQ', 'KeyB']);
  const onKeyDown = (e) => {
    if (!isActive()) return;
    if (KEYMAP[e.code]) {
      keys[KEYMAP[e.code]] = true;
      e.preventDefault();
      refresh();
    } else if (ITEM_KEYS.has(e.code)) {
      e.preventDefault();
      if (!e.repeat) pressItem();
    } else if (BACK_KEYS.has(e.code)) {
      e.preventDefault();
      keys.back = true;
      refresh();
    }
  };
  const onKeyUp = (e) => {
    if (KEYMAP[e.code]) {
      keys[KEYMAP[e.code]] = false;
      refresh();
    } else if (BACK_KEYS.has(e.code)) {
      keys.back = false;
      refresh();
    }
  };
  const releaseAll = () => {
    pointers.clear();
    backPointers.clear();
    keys.left = keys.right = keys.back = false;
    refresh();
  };
  const onVis = () => document.hidden && releaseAll();
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', onVis);

  return {
    getInput() {
      let l = keys.left;
      let r = keys.right;
      for (const s of pointers.values()) s === 'left' ? (l = true) : (r = true);
      const useItem = itemQueued;
      itemQueued = false;
      return { left: l, right: r, useItem, lookBack: backPointers.size > 0 || keys.back };
    },
    /** True while the look-back button / Q / B is held. */
    get lookBack() {
      return backPointers.size > 0 || keys.back;
    },
    reset() {
      releaseAll();
      itemQueued = false;
    },
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
      document.removeEventListener('visibilitychange', onVis);
    },
  };
}
