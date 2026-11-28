// Touch + keyboard input. Multi-touch safe (pointer events, one record per pointerId).
// Each steer pointer is assigned to the nearest steer button by x, so sliding a thumb from
// ◀ to ▶ switches direction without lifting. The item button is an edge trigger.

export function createControls({ leftBtn, rightBtn, itemBtn, onItemPress, isActive }) {
  const pointers = new Map(); // pointerId -> 'left' | 'right'
  const keys = { left: false, right: false };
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
  const onKeyDown = (e) => {
    if (!isActive()) return;
    if (KEYMAP[e.code]) {
      keys[KEYMAP[e.code]] = true;
      e.preventDefault();
      refresh();
    } else if (ITEM_KEYS.has(e.code)) {
      e.preventDefault();
      if (!e.repeat) pressItem();
    }
  };
  const onKeyUp = (e) => {
    if (KEYMAP[e.code]) {
      keys[KEYMAP[e.code]] = false;
      refresh();
    }
  };
  const releaseAll = () => {
    pointers.clear();
    keys.left = keys.right = false;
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
      return { left: l, right: r, useItem };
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
