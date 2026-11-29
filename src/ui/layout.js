// HUD layout (ROUND3.md section 6.1): the exact boxes for the two reference phones as data,
// and layoutRects(w, h) that anchors every box to its screen edge and interpolates between
// the two columns by height. Pure (no DOM), importable in Node; tests/ui-layout.test.js
// asserts that no two boxes intersect.
//
//   HUD_REF            {name: {ax, ay, kind, big:[x,y,w,h] @844x390, small:[x,y,w,h] @740x360}}
//   layoutRects(w, h, {autoGas}) -> {name: {x, y, w, h}}   (px inside the safe area)
//   layoutK(h)         0 at 360 px height .. 1 at 390 px (font sizes interpolate with it)
//   rectsIntersect(a, b), TOUCH_CONTROLS, MIN_TOUCH

export const REF_BIG = Object.freeze({ w: 844, h: 390 });
export const REF_SMALL = Object.freeze({ w: 740, h: 360 });
export const MIN_TOUCH = 48;

// ax: 'l' left edge, 'r' right edge, 'c' screen centre. ay: 't' top, 'b' bottom.
// kind: 'touch' (finger target), 'info' (text / panel), 'zone' (area an overlay stays inside).
const C = (wBig, wSmall) => [(REF_BIG.w - wBig) / 2, (REF_SMALL.w - wSmall) / 2];
const [stX, stXs] = C(200, 200);
const [wrX, wrXs] = C(240, 240);
const [toX, toXs] = C(300, 280);

export const HUD_REF = Object.freeze({
  pos: { ax: 'l', ay: 't', kind: 'info', big: [10, 8, 96, 56], small: [8, 8, 88, 52] },
  lap: { ax: 'l', ay: 't', kind: 'info', big: [10, 68, 96, 26], small: [8, 64, 88, 24] },
  timer: { ax: 'c', ay: 't', kind: 'info', big: [356, 8, 132, 30], small: [310, 8, 120, 28] },
  lapTime: { ax: 'c', ay: 't', kind: 'info', big: [372, 42, 100, 18], small: [320, 40, 100, 18] },
  status: { ax: 'c', ay: 't', kind: 'info', big: [stX, 64, 200, 24], small: [stXs, 60, 200, 22] },
  reset: { ax: 'r', ay: 't', kind: 'touch', big: [622, 8, 48, 48], small: [536, 8, 48, 48] },
  camera: { ax: 'r', ay: 't', kind: 'touch', big: [732, 112, 48, 48], small: [630, 102, 48, 48] },
  pause: { ax: 'r', ay: 't', kind: 'touch', big: [680, 8, 44, 44], small: [592, 8, 44, 44] },
  minimap: { ax: 'r', ay: 't', kind: 'info', big: [738, 8, 96, 96], small: [644, 8, 88, 88] },
  lookBack: { ax: 'r', ay: 't', kind: 'touch', big: [786, 112, 48, 48], small: [684, 102, 48, 48] },
  item: { ax: 'r', ay: 'b', kind: 'touch', big: [748, 168, 84, 84], small: [650, 156, 80, 80] },
  skill: { ax: 'r', ay: 'b', kind: 'touch', big: [648, 198, 76, 76], small: [558, 180, 72, 72] },
  brake: { ax: 'r', ay: 'b', kind: 'touch', big: [636, 284, 84, 96], small: [548, 264, 78, 88] },
  gas: { ax: 'r', ay: 'b', kind: 'touch', big: [730, 260, 104, 120], small: [636, 244, 96, 108] },
  left: { ax: 'l', ay: 'b', kind: 'touch', big: [10, 284, 96, 96], small: [8, 264, 88, 88] },
  right: { ax: 'l', ay: 'b', kind: 'touch', big: [120, 284, 96, 96], small: [108, 264, 88, 88] },
  speedo: { ax: 'c', ay: 'b', kind: 'info', big: [366, 318, 112, 62], small: [318, 296, 104, 58] },
  wrong: { ax: 'c', ay: 't', kind: 'info', big: [wrX, 150, 240, 36], small: [wrXs, 138, 240, 32] },
  toast: { ax: 'c', ay: 't', kind: 'info', big: [toX, 96, 300, 32], small: [toXs, 90, 280, 30] },
  center: { ax: 'c', ay: 't', kind: 'zone', big: [240, 70, 364, 180], small: [210, 64, 320, 166] },
});

/**
 * REALISTIC mode extras (REALISM.md 5.3): the G-dot telemetry above the speedometer and the
 * lap-delta pill under the lap box. layoutRects(w, h, {real: true}) adds them (cartoon keeps
 * the exact round 3 set). They never intersect another box.
 */
export const HUD_REF_REAL = Object.freeze({
  gdot: { ax: 'c', ay: 'b', kind: 'info', big: [392, 252, 60, 60], small: [340, 232, 60, 60] },
  delta: { ax: 'l', ay: 't', kind: 'info', big: [10, 98, 96, 22], small: [8, 92, 88, 22] },
});

export const TOUCH_CONTROLS = Object.freeze(Object.keys(HUD_REF).filter((k) => HUD_REF[k].kind === 'touch'));

/** 0 at 360 px height (and below), 1 at 390 px (and above). */
export function layoutK(h) {
  const k = (h - REF_SMALL.h) / (REF_BIG.h - REF_SMALL.h);
  return k < 0 ? 0 : k > 1 ? 1 : k;
}

// [dx, dy, w, h]: offsets from the anchored edges for one reference column
function offsets(def, col, ref) {
  const [x, y, w, h] = def[col];
  const dx = def.ax === 'l' ? x : def.ax === 'r' ? ref.w - x - w : x + w / 2 - ref.w / 2;
  const dy = def.ay === 't' ? y : ref.h - y - h;
  return [dx, dy, w, h];
}

const round = (v) => Math.round(v * 2) / 2;

/**
 * Boxes for a `w` x `h` safe area. Exactly the reference table at 844x390 and 740x360;
 * between the two heights everything interpolates, above 390 the big column stays anchored
 * to the edges, below 360 the small column is scaled by h/360 (touch targets never go
 * under MIN_TOUCH; the pause button keeps its 44 px).
 * `autoGas`: the GAS pedal is hidden and BRAKE takes its box (6.3).
 */
export function layoutRects(w, h, { autoGas = false, real = false } = {}) {
  const k = layoutK(h);
  const s = h < REF_SMALL.h ? Math.max(0.6, h / REF_SMALL.h) : 1;
  const out = {};
  const table = real ? { ...HUD_REF, ...HUD_REF_REAL } : HUD_REF;
  for (const name of Object.keys(table)) {
    const def = table[name];
    const a = offsets(def, 'small', REF_SMALL);
    const b = offsets(def, 'big', REF_BIG);
    let [dx, dy, bw, bh] = a.map((v, i) => (v + (b[i] - v) * k) * s);
    if (def.kind === 'touch' && s < 1) {
      const min = Math.min(MIN_TOUCH, a[2], a[3]);
      bw = Math.max(bw, min);
      bh = Math.max(bh, min);
    }
    const x = def.ax === 'l' ? dx : def.ax === 'r' ? w - dx - bw : w / 2 + dx - bw / 2;
    const y = def.ay === 't' ? dy : h - dy - bh;
    out[name] = { x: round(x), y: round(y), w: round(bw), h: round(bh) };
  }
  // narrow phones: the centre zone stays clear of the skill button (kept centred)
  const half = Math.min(out.center.w / 2, out.skill.x - 8 - w / 2);
  if (half * 2 < out.center.w) out.center = { ...out.center, x: round(w / 2 - half), w: round(half * 2) };
  if (autoGas) {
    out.brake = { ...out.gas };
    delete out.gas;
  }
  return out;
}

export function rectsIntersect(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Gap between two boxes (0 when they touch or overlap). */
export function rectGap(a, b) {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.max(dx, dy);
}
