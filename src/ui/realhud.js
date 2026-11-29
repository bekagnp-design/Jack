// REALISTIC mode HUD helpers (REALISM.md 5.3). Pure logic + small canvas painters; no DOM
// creation, importable in Node (painters take any 2D-context-like object).
//
//   REV_ZONES, revColor(rpm, rpmMax)         white -> amber (9000) -> red (11500)
//   drawRevArc(g, w, h, rpm, rpmMax)         240 degree arc, open at the bottom
//   createGDot() -> { push(lat, long, dt), draw(g, w, h, {gripUse, lock}), reset() }
//   createLapDelta({length, step, best}) -> { sample, finishLap, delta, ... }   (lap delta pill)
//   formatDelta(seconds) -> '+0.42' | '-0.18' | '0.00', deltaClass(seconds) -> 'pos'|'neg'|'zero'
//   normalizeMode / physicsForMode / normalizePhysics   (mirror of src/mode.js, no import cycle)
//   REAL_BODY_CARDS                          the 4 realistic garage bodies (ids -> cartoon canon id)

export const MODES = ['cartoon', 'realistic'];
export const normalizeMode = (v) => (v === 'realistic' ? 'realistic' : 'cartoon');
export const physicsForMode = (m) => (m === 'realistic' ? 'real' : 'arcade');
export const normalizePhysics = (p) => (p === 'real' ? 'real' : 'arcade');

export const RPM_MAX_DEFAULT = 12600;
export const RPM_AMBER = 9000;
export const RPM_RED = 11500;

/** The 4 realistic bodies; `canon` is the cartoon id stored in livery.body, `from` the ids mapped to it. */
export const REAL_BODY_CARDS = Object.freeze([
  { id: 'open', canon: 'rocket', from: ['rocket', 'banana'] },
  { id: 'rental', canon: 'classic', from: ['classic', 'bathtub'] },
  { id: 'sprint', canon: 'chair', from: ['chair', 'cart'] },
  { id: 'electric', canon: 'sofa', from: ['sofa', 'barrel'] },
]);
export const realBodyOf = (cartoonId) => REAL_BODY_CARDS.find((b) => b.from.includes(cartoonId))?.id || 'rental';

export function revColor(rpm, rpmMax = RPM_MAX_DEFAULT) {
  const k = rpmMax / RPM_MAX_DEFAULT; // other limiters scale the zones
  if (rpm >= RPM_RED * k) return '#ff3b30';
  if (rpm >= RPM_AMBER * k) return '#ffb020';
  return '#f2f5f8';
}

// arc runs 150 deg -> 390 deg (canvas angles: 0 = east, clockwise), the gap sits at the bottom
const A0 = (150 * Math.PI) / 180;
const A1 = (390 * Math.PI) / 180;

/** Rev arc painter. `g` = 2D context of a w x h canvas (CSS px, already scaled). */
export function drawRevArc(g, w, h, rpm, rpmMax = RPM_MAX_DEFAULT) {
  g.clearRect(0, 0, w, h);
  const cx = w / 2;
  const r = Math.min(w, h) / 2 - 4;
  const cy = h / 2;
  const k = Math.max(0, Math.min(1, (rpm || 0) / rpmMax));
  const at = (f) => A0 + (A1 - A0) * f;
  g.lineCap = 'butt';
  g.lineWidth = 6;
  // dim track in the three zone colours
  const zA = RPM_AMBER / RPM_MAX_DEFAULT;
  const zR = RPM_RED / RPM_MAX_DEFAULT;
  const seg = (f0, f1, col) => {
    g.strokeStyle = col;
    g.beginPath();
    g.arc(cx, cy, r, at(f0), at(f1));
    g.stroke();
  };
  seg(0, zA, 'rgba(242,245,248,0.22)');
  seg(zA, zR, 'rgba(255,176,32,0.30)');
  seg(zR, 1, 'rgba(255,59,48,0.34)');
  // lit part
  if (k > 0.004) {
    seg(0, Math.min(k, zA), '#f2f5f8');
    if (k > zA) seg(zA, Math.min(k, zR), '#ffb020');
    if (k > zR) seg(zR, k, '#ff3b30');
  }
  // needle tick
  const a = at(k);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(cx + Math.cos(a) * (r - 6), cy + Math.sin(a) * (r - 6));
  g.lineTo(cx + Math.cos(a) * (r + 4), cy + Math.sin(a) * (r + 4));
  g.stroke();
}

// ---------------------------------------------------------------- G-dot
export const GDOT_RANGE = 1.6; // g
export const GDOT_TRAIL = 12;
export const GDOT_SMOOTH = 8; // 1/s

export function createGDot() {
  const tx = new Float32Array(GDOT_TRAIL);
  const ty = new Float32Array(GDOT_TRAIL);
  let x = 0;
  let y = 0;
  let head = 0;
  let n = 0;
  return {
    get x() {
      return x;
    },
    get y() {
      return y;
    },
    reset() {
      x = y = 0;
      head = n = 0;
    },
    /** lat / long in g (screen: right = +lat, up = +long), dt seconds. */
    push(lat, long, dt) {
      const a = 1 - Math.exp(-GDOT_SMOOTH * Math.max(0, Math.min(0.25, dt)));
      x += (clamp(lat, -GDOT_RANGE, GDOT_RANGE) - x) * a;
      y += (clamp(long, -GDOT_RANGE, GDOT_RANGE) - y) * a;
      tx[head] = x;
      ty[head] = y;
      head = (head + 1) % GDOT_TRAIL;
      if (n < GDOT_TRAIL) n++;
    },
    draw(g, w, h, { gripUse = 0, lock = 0 } = {}) {
      g.clearRect(0, 0, w, h);
      const R = Math.min(w, h - 6) / 2 - 2;
      const cx = w / 2;
      const cy = R + 2;
      const sc = R / GDOT_RANGE;
      g.fillStyle = 'rgba(14,18,24,0.62)';
      g.beginPath();
      g.arc(cx, cy, R + 1, 0, Math.PI * 2);
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = 'rgba(255,255,255,0.28)';
      for (const ring of [0.5, 1.0, 1.5]) {
        g.beginPath();
        g.arc(cx, cy, ring * sc, 0, Math.PI * 2);
        g.stroke();
      }
      g.beginPath();
      g.moveTo(cx - R, cy);
      g.lineTo(cx + R, cy);
      g.moveTo(cx, cy - R);
      g.lineTo(cx, cy + R);
      g.stroke();
      const col = lock > 0.3 ? '#ff3b30' : gripUse > 0.9 ? '#ffb020' : '#f2f5f8';
      g.fillStyle = col;
      for (let i = 0; i < n; i++) {
        // oldest first
        const j = (head - n + i + GDOT_TRAIL * 2) % GDOT_TRAIL;
        const f = (i + 1) / n;
        g.globalAlpha = 0.12 + 0.4 * f * f;
        g.beginPath();
        g.arc(cx + tx[j] * sc, cy - ty[j] * sc, 1.5 + 1.5 * f, 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = 1;
      g.beginPath();
      g.arc(cx + x * sc, cy - y * sc, 4.5, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#0e1218';
      g.lineWidth = 1.5;
      g.stroke();
      // grip bar under the circle
      const by = h - 4;
      g.fillStyle = 'rgba(255,255,255,0.2)';
      g.fillRect(2, by, w - 4, 4);
      g.fillStyle = col;
      g.fillRect(2, by, (w - 4) * clamp(gripUse, 0, 1), 4);
    },
  };
}

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

// ---------------------------------------------------------------- lap delta
/** seconds -> '+0.42' / '-0.18' / '0.00' (|d| < 0.005 reads as zero). */
export function formatDelta(sec) {
  if (!Number.isFinite(sec)) return '';
  const r = Math.round(sec * 100) / 100;
  if (r === 0) return '0.00';
  return (r > 0 ? '+' : '-') + Math.abs(r).toFixed(2);
}
export function deltaClass(sec) {
  if (!Number.isFinite(sec)) return '';
  const r = Math.round(sec * 100) / 100;
  return r > 0 ? 'pos' : r < 0 ? 'neg' : 'zero';
}

export const LAP_STEP_M = 10;

/**
 * Best-lap profile: for every 10 m of lap distance the lap tick (ticks since the lap began)
 * at which the kart passed it. delta(s, ticks) = ticks - best(s), in seconds (+ = slower).
 */
export function createLapDelta({ length = 0, step = LAP_STEP_M, tickRate = 60, best = null } = {}) {
  let len = length;
  let n = Math.ceil(len / step) + 1;
  let bestProf = null; // Float32Array-like
  let bestTicks = 0;
  let cur = new Float32Array(n).fill(-1);
  let curMax = -1; // highest filled index
  let lastS = -1;
  let lastT = 0;
  let dirty = false;

  const setBest = (b) => {
    bestProf = null;
    bestTicks = 0;
    if (b && Array.isArray(b.p) && b.p.length === n && b.ticks > 0 && b.p.every((v) => Number.isFinite(v))) {
      bestProf = Float32Array.from(b.p);
      bestTicks = b.ticks;
    }
  };
  setBest(best);

  const api = {
    get hasBest() {
      return !!bestProf;
    },
    get bestTicks() {
      return bestTicks;
    },
    get samples() {
      return n;
    },
    setLength(L) {
      if (L === len) return;
      len = L;
      n = Math.ceil(len / step) + 1;
      cur = new Float32Array(n).fill(-1);
      curMax = -1;
      bestProf = null;
      bestTicks = 0;
    },
    setBest,
    /** A new lap starts (crossing the line, RESET of the HUD state, a restart). */
    startLap() {
      cur.fill(-1);
      curMax = -1;
      lastS = -1;
      lastT = 0;
      dirty = false;
    },
    /**
     * Record the pass-through of lap distance `s` (m) at `lapTicks` since the lap began.
     * Only forward motion of less than 40 m is accepted; anything else (RESET teleport,
     * spin back) marks the lap dirty so it never becomes the best profile.
     */
    sample(s, lapTicks) {
      if (!(len > 0) || !Number.isFinite(s)) return false;
      if (lastS < 0) {
        lastS = s;
        lastT = lapTicks;
        if (s < 2 * step) {
          cur[0] = 0;
          curMax = 0;
        } else dirty = true;
        return false;
      }
      const ds = s - lastS;
      if (ds < -0.5 && ds > -step) return false; // tiny reverse: ignore
      if (ds < -0.5 || ds > 40) {
        dirty = true;
        lastS = s;
        lastT = lapTicks;
        return false;
      }
      if (ds <= 0) return false;
      // fill every 10 m mark crossed between lastS and s by linear time interpolation
      const i0 = Math.floor(lastS / step) + 1;
      const i1 = Math.floor(s / step);
      for (let i = i0; i <= i1 && i < n; i++) {
        const f = (i * step - lastS) / ds;
        cur[i] = lastT + (lapTicks - lastT) * f;
        curMax = Math.max(curMax, i);
      }
      lastS = s;
      lastT = lapTicks;
      return true;
    },
    /** Best profile interpolated at `s` (ticks), or -1. */
    bestAt(s) {
      if (!bestProf) return -1;
      const f = clamp(s / step, 0, n - 1);
      const i = Math.floor(f);
      const j = Math.min(n - 1, i + 1);
      return bestProf[i] + (bestProf[j] - bestProf[i]) * (f - i);
    },
    /** Delta in seconds vs the best lap at `s` (NaN without a best profile). */
    delta(s, lapTicks) {
      const b = api.bestAt(s);
      if (b < 0) return NaN;
      return (lapTicks - b) / tickRate;
    },
    /**
     * The lap was completed in `lapTicks`. Returns the new best record `{ticks, p}` when it
     * beats the stored one (and the profile is complete and clean), else null.
     */
    finishLap(lapTicks) {
      if (!(lapTicks > 0) || dirty) return null;
      if (bestProf && lapTicks >= bestTicks) return null;
      // complete the profile: a missing mark means the sampler skipped (lag): interpolate
      const p = Array.from(cur);
      let last = 0;
      for (let i = 0; i < n; i++) {
        if (p[i] < 0) {
          let j = i + 1;
          while (j < n && p[j] < 0) j++;
          if (j >= n) {
            // tail up to the line: scale to the lap time
            const a = last;
            for (let k = i; k < n; k++) p[k] = a + ((lapTicks - a) * (k - i + 1)) / (n - i);
            break;
          }
          for (let k = i; k < j; k++) p[k] = last + ((p[j] - last) * (k - i + 1)) / (j - i + 1);
          i = j;
        }
        last = p[i];
      }
      const rec = { ticks: lapTicks, p: p.map((v) => Math.round(v * 100) / 100) };
      setBest(rec);
      return rec;
    },
    get dirty() {
      return dirty;
    },
  };
  return api;
}

export const lapProfKey = (trackId, physics) => `be.lapprof.${trackId}.${normalizePhysics(physics)}`;
export const bestKey = (trackId, physics) => `be.best.${trackId}.${normalizePhysics(physics)}`;
