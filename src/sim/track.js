// Track model: closed Catmull-Rom centerline through control points {x, z, y, w, r}.
//   x, z : plan position (m)          y : road surface height (m)
//   w    : road half-width (m)        r : run-off (grass) width beyond the kerb (m), default 10
// buildTrack() resamples the spline every ~1 m into flat typed arrays.
// Sample 0 is the start/finish line (control point def.startCp). Distance s grows in the
// racing direction. Everything here is deterministic (only + - * / sqrt).
//
// Conventions (see ARCHITECTURE.md): tangent t = racing direction, normal n = RIGHT of
// travel = (-t.z, t.x). lateral > 0 means right of centerline. heading of tangent =
// atan2(t.z, t.x).

import { atan2, clamp, q } from './math.js';

export const KERB_WIDTH = 1.2; // m, painted kerb strip just outside the road edge
export const DEFAULT_RUNOFF = 10; // m of grass beyond the kerb before the wall/trees
export const CHECKPOINT_COUNT = 8;
export const DENSE_SUBDIV = 64; // spline evaluations per control segment when measuring

/**
 * @typedef {Object} ControlPoint
 * @property {number} x
 * @property {number} z
 * @property {number} y   road height
 * @property {number} w   half-width
 * @property {number} [r] run-off width (grass) beyond kerb, default DEFAULT_RUNOFF
 */

/**
 * @typedef {Object} TrackDef
 * @property {string} id
 * @property {string} name
 * @property {ControlPoint[]} points  closed loop, do not repeat the first point
 * @property {number} startCp         control point index of the start/finish line
 * @property {number} [laps]
 * @property {{cpFrom:number, cpTo:number}[]} [bridges] bridge spans between control points
 * @property {{u:number}[]} [boxRows]  item box rows at lap fraction u (0..1 from start line)
 * @property {{u:number, side:1|-1, coin:string, offset?:number}[]} [banners]
 * @property {Object} [scenery]        free-form data for the renderer (lake, trees, stream...)
 */

/**
 * @typedef {Object} Track
 * @property {string} id
 * @property {string} name
 * @property {number} laps
 * @property {number} length   lap length (m)
 * @property {number} n        sample count
 * @property {number} spacing  distance between samples (length / n)
 * @property {Float64Array} px @property {Float64Array} pz @property {Float64Array} py
 * @property {Float64Array} pw half-width     @property {Float64Array} pr run-off width
 * @property {Float64Array} tx @property {Float64Array} tz  unit tangent
 * @property {Float64Array} nx @property {Float64Array} nz  unit right normal
 * @property {Float64Array} dist  cumulative distance of sample i (= i * spacing)
 * @property {Float64Array} curv  signed curvature (1/m, >0 = right-hand bend)
 * @property {Float64Array} heading tangent heading per sample
 * @property {Uint8Array} bridge   1 if sample lies on a bridge
 * @property {number[]} cpS        distance s of every control point
 * @property {{x:number,z:number,y:number,heading:number,slot:number,i:number}[]} grid  8 start slots, slot 0 = pole
 * @property {{x:number,z:number,y:number,row:number,col:number,i:number}[]} boxes
 * @property {number[]} checkpoints  s of each checkpoint, checkpoints[0] = 0 (start/finish)
 * @property {{i0:number,i1:number,s0:number,s1:number}[]} bridges
 * @property {{x:number,z:number,y:number,heading:number,side:number,coin:string,i:number}[]} banners
 * @property {Object} scenery
 * @property {TrackDef} def
 */

function wrapIndex(i, n) {
  return ((i % n) + n) % n;
}

/** Uniform Catmull-Rom scalar */
function cr(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}
function crd(p0, p1, p2, p3, t) {
  const t2 = t * t;
  return 0.5 * ((-p0 + p2) + 2 * (2 * p0 - 5 * p1 + 4 * p2 - p3) * t + 3 * (-p0 + 3 * p1 - 3 * p2 + p3) * t2);
}
function smooth(a, b, t) {
  const s = t * t * (3 - 2 * t);
  return a + (b - a) * s;
}

/** Evaluate the closed spline at segment seg (control point index) and t in [0,1]. */
function evalSpline(pts, seg, t) {
  const n = pts.length;
  const a = pts[wrapIndex(seg - 1, n)];
  const b = pts[wrapIndex(seg, n)];
  const c = pts[wrapIndex(seg + 1, n)];
  const d = pts[wrapIndex(seg + 2, n)];
  return {
    x: cr(a.x, b.x, c.x, d.x, t),
    z: cr(a.z, b.z, c.z, d.z, t),
    y: cr(a.y, b.y, c.y, d.y, t),
    w: smooth(b.w, c.w, t),
    r: smooth(b.r ?? DEFAULT_RUNOFF, c.r ?? DEFAULT_RUNOFF, t),
    dx: crd(a.x, b.x, c.x, d.x, t),
    dz: crd(a.z, b.z, c.z, d.z, t),
  };
}

/**
 * Build the sampled track from a definition.
 * @param {TrackDef} def
 * @param {{spacing?:number}} [opts]
 * @returns {Track}
 */
export function buildTrack(def, opts = {}) {
  const spacingTarget = opts.spacing ?? 1;
  const pts = def.points;
  const m = pts.length;
  const start = def.startCp | 0;

  // 1) dense polyline for arc length, starting at the start/finish control point
  const denseCount = m * DENSE_SUBDIV;
  const dSeg = new Int32Array(denseCount + 1);
  const dT = new Float64Array(denseCount + 1);
  const dS = new Float64Array(denseCount + 1);
  const cpSRel = new Array(m).fill(0); // s of control point (start-relative order)
  let px = 0;
  let pz = 0;
  let acc = 0;
  for (let k = 0; k <= denseCount; k++) {
    const segRel = Math.floor(k / DENSE_SUBDIV);
    const sub = k - segRel * DENSE_SUBDIV;
    const seg = wrapIndex(start + segRel, m);
    const t = sub / DENSE_SUBDIV;
    const p = evalSpline(pts, seg, t);
    if (k > 0) {
      const dx = p.x - px;
      const dz = p.z - pz;
      acc += Math.sqrt(dx * dx + dz * dz);
    }
    if (sub === 0 && segRel < m) cpSRel[seg] = acc;
    dSeg[k] = seg;
    dT[k] = t;
    dS[k] = acc;
    px = p.x;
    pz = p.z;
  }
  // last dense point equals first point (closed); fix its seg/t for interpolation
  const length = acc;
  const n = Math.max(16, Math.round(length / spacingTarget));
  const spacing = length / n;

  const track = {
    id: def.id,
    name: def.name,
    laps: def.laps ?? 3,
    length: q(length),
    n,
    spacing,
    px: new Float64Array(n),
    pz: new Float64Array(n),
    py: new Float64Array(n),
    pw: new Float64Array(n),
    pr: new Float64Array(n),
    tx: new Float64Array(n),
    tz: new Float64Array(n),
    nx: new Float64Array(n),
    nz: new Float64Array(n),
    dist: new Float64Array(n),
    curv: new Float64Array(n),
    heading: new Float64Array(n),
    bridge: new Uint8Array(n),
    cpS: cpSRel.map(q),
    grid: [],
    boxes: [],
    checkpoints: [],
    bridges: [],
    banners: [],
    scenery: def.scenery || {},
    def,
  };

  // 2) resample at uniform arc length
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = i * spacing;
    while (j < denseCount - 1 && dS[j + 1] < s) j++;
    const s0 = dS[j];
    const s1 = dS[j + 1];
    const f = s1 > s0 ? (s - s0) / (s1 - s0) : 0;
    // parameter interpolation within the dense step (same segment unless at a boundary)
    let seg = dSeg[j];
    let t = dT[j] + f / DENSE_SUBDIV;
    if (t >= 1) {
      t -= 1;
      seg = wrapIndex(seg + 1, m);
    }
    const p = evalSpline(pts, seg, t);
    const dl = Math.sqrt(p.dx * p.dx + p.dz * p.dz) || 1;
    const tx = p.dx / dl;
    const tz = p.dz / dl;
    track.px[i] = q(p.x);
    track.pz[i] = q(p.z);
    track.py[i] = q(p.y);
    track.pw[i] = q(p.w);
    track.pr[i] = q(p.r);
    track.tx[i] = q(tx);
    track.tz[i] = q(tz);
    track.nx[i] = q(-tz);
    track.nz[i] = q(tx);
    track.dist[i] = q(s);
    track.heading[i] = q(atan2(tz, tx));
  }
  // signed curvature from tangent change between neighbours
  for (let i = 0; i < n; i++) {
    const a = wrapIndex(i - 1, n);
    const b = wrapIndex(i + 1, n);
    const cross = track.tx[a] * track.tz[b] - track.tz[a] * track.tx[b];
    track.curv[i] = q(cross / (2 * spacing));
  }

  // 3) checkpoints
  for (let k = 0; k < CHECKPOINT_COUNT; k++) track.checkpoints.push(q((k * length) / CHECKPOINT_COUNT));

  // 4) bridges
  for (const b of def.bridges || []) {
    const s0 = track.cpS[b.cpFrom];
    const s1 = track.cpS[b.cpTo];
    const i0 = wrapIndex(Math.floor(s0 / spacing), n);
    const i1 = wrapIndex(Math.ceil(s1 / spacing), n);
    track.bridges.push({ i0, i1, s0, s1 });
    for (let i = i0; i !== wrapIndex(i1 + 1, n); i = wrapIndex(i + 1, n)) track.bridge[i] = 1;
  }

  // 5) start grid: 8 slots, 2 per row, staggered, behind the line
  const GRID_FIRST = 6; // m behind the line for the pole row
  const GRID_ROW = 7; // m between rows
  const GRID_STAGGER = 2.5; // right column sits a bit further back
  for (let slot = 0; slot < 8; slot++) {
    const row = slot >> 1;
    const col = slot & 1; // 0 = left, 1 = right
    const back = GRID_FIRST + row * GRID_ROW + col * GRID_STAGGER;
    const s = length - back;
    const c = sampleAt(track, s);
    const lat = (col === 0 ? -0.42 : 0.42) * c.w;
    track.grid.push({
      slot,
      x: q(c.x + c.nx * lat),
      z: q(c.z + c.nz * lat),
      y: q(c.y),
      heading: q(atan2(c.tz, c.tx)),
      i: c.i,
    });
  }

  // 6) item boxes: rows of 4 across the road
  (def.boxRows || []).forEach((row, r) => {
    const s = row.u * length;
    const c = sampleAt(track, s);
    const cols = row.count ?? 4;
    for (let k = 0; k < cols; k++) {
      const lat = ((k + 0.5) / cols - 0.5) * 2 * 0.72 * c.w;
      track.boxes.push({ row: r, col: k, x: q(c.x + c.nx * lat), z: q(c.z + c.nz * lat), y: q(c.y), i: c.i });
    }
  });

  // 7) banners (trackside, facing the road)
  for (const b of def.banners || []) {
    const s = b.u * length;
    const c = sampleAt(track, s);
    const off = c.w + KERB_WIDTH + (b.offset ?? 2.5);
    const side = b.side >= 0 ? 1 : -1;
    track.banners.push({
      x: q(c.x + c.nx * off * side),
      z: q(c.z + c.nz * off * side),
      y: q(c.y),
      heading: q(atan2(c.tz, c.tx)),
      side,
      coin: b.coin,
      i: c.i,
    });
  }

  // convenience bound methods
  track.nearestSample = (hint, x, z) => nearestSample(track, hint, x, z);
  track.project = (x, z, hint, out) => project(track, x, z, hint, out);
  track.progressAt = (x, z, hint) => progressAt(track, x, z, hint);
  track.surfaceAt = (x, z, hint, out) => surfaceAt(track, x, z, hint, out);
  track.sampleAt = (s) => sampleAt(track, s);
  return track;
}

/** Wrap a lap distance into [0, length). */
export function wrapS(track, s) {
  const L = track.length;
  if (s >= 0 && s < L) return s;
  return s - L * Math.floor(s / L);
}

/**
 * Interpolated centerline data at lap distance s.
 * @returns {{x:number,z:number,y:number,w:number,r:number,tx:number,tz:number,nx:number,nz:number,i:number}}
 */
export function sampleAt(track, s) {
  const n = track.n;
  const ss = wrapS(track, s);
  const f = ss / track.spacing;
  const i = Math.floor(f) % n;
  const t = f - Math.floor(f);
  const k = (i + 1) % n;
  let tx = track.tx[i] + (track.tx[k] - track.tx[i]) * t;
  let tz = track.tz[i] + (track.tz[k] - track.tz[i]) * t;
  const l = Math.sqrt(tx * tx + tz * tz) || 1;
  tx /= l;
  tz /= l;
  return {
    x: track.px[i] + (track.px[k] - track.px[i]) * t,
    z: track.pz[i] + (track.pz[k] - track.pz[i]) * t,
    y: track.py[i] + (track.py[k] - track.py[i]) * t,
    w: track.pw[i] + (track.pw[k] - track.pw[i]) * t,
    r: track.pr[i] + (track.pr[k] - track.pr[i]) * t,
    tx,
    tz,
    nx: -tz,
    nz: tx,
    i,
  };
}

/**
 * Nearest sample index to (x, z). With a valid hint (>= 0) only a local window around the
 * hint is searched (fast, used every tick per kart); with hint < 0 a global search is done.
 * @param {Track} track
 * @param {number} hint  previous sample index or -1
 * @param {number} x @param {number} z
 * @param {number} [window=40] samples searched each way from the hint
 */
export function nearestSample(track, hint, x, z, window = 40) {
  const n = track.n;
  const px = track.px;
  const pz = track.pz;
  let best = -1;
  let bestD = Infinity;
  if (hint == null || hint < 0) {
    for (let i = 0; i < n; i++) {
      const dx = px[i] - x;
      const dz = pz[i] - z;
      const d = dx * dx + dz * dz;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }
  const h = hint % n;
  for (let o = -window; o <= window; o++) {
    const i = (h + o + n) % n;
    const dx = px[i] - x;
    const dz = pz[i] - z;
    const d = dx * dx + dz * dz;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  // fell off the window edge (teleport / respawn): fall back to global search
  if (best === (h - window + n) % n || best === (h + window) % n) return nearestSample(track, -1, x, z);
  return best;
}

/**
 * Project a point onto the centerline.
 * @returns {{i:number, s:number, lateral:number, along:number, halfWidth:number, runoff:number, height:number, tx:number, tz:number, nx:number, nz:number}}
 */
export function project(track, x, z, hint = -1, out = {}) {
  const n = track.n;
  const i = nearestSample(track, hint, x, z);
  const dx = x - track.px[i];
  const dz = z - track.pz[i];
  const along = dx * track.tx[i] + dz * track.tz[i];
  const lateral = dx * track.nx[i] + dz * track.nz[i];
  // interpolate height / width with the neighbour on the side we are on
  let j;
  let t;
  if (along >= 0) {
    j = (i + 1) % n;
    t = clamp(along / track.spacing, 0, 1);
  } else {
    j = (i - 1 + n) % n;
    t = clamp(-along / track.spacing, 0, 1);
  }
  out.i = i;
  out.s = wrapS(track, track.dist[i] + along);
  out.lateral = lateral;
  out.along = along;
  out.halfWidth = track.pw[i] + (track.pw[j] - track.pw[i]) * t;
  out.runoff = track.pr[i] + (track.pr[j] - track.pr[i]) * t;
  out.height = track.py[i] + (track.py[j] - track.py[i]) * t;
  out.tx = track.tx[i];
  out.tz = track.tz[i];
  out.nx = track.nx[i];
  out.nz = track.nz[i];
  return out;
}

/** Lap distance s (0..length) of the closest centerline point. */
export function progressAt(track, x, z, hint = -1) {
  return project(track, x, z, hint).s;
}

/**
 * Surface under (x, z).
 * 'road'  |lateral| <= halfWidth
 * 'kerb'  within KERB_WIDTH beyond the edge
 * 'grass' within run-off beyond the kerb (grip/speed loss)
 * 'wall'  beyond: solid barrier / trees / lake edge; kart must be pushed back
 * @returns {{surface:'road'|'kerb'|'grass'|'wall', height:number, i:number, s:number, lateral:number, edge:number, nx:number, nz:number}}
 *   edge = signed distance past the wall line (>0 means inside the wall) for collision response
 */
export function surfaceAt(track, x, z, hint = -1, out = {}) {
  const p = project(track, x, z, hint, _proj);
  const a = Math.abs(p.lateral);
  const kerbEdge = p.halfWidth + KERB_WIDTH;
  const wallLine = kerbEdge + p.runoff;
  let surface;
  if (a <= p.halfWidth) surface = 'road';
  else if (a <= kerbEdge) surface = 'kerb';
  else if (a <= wallLine) surface = 'grass';
  else surface = 'wall';
  out.surface = surface;
  out.height = p.height;
  out.i = p.i;
  out.s = p.s;
  out.lateral = p.lateral;
  out.edge = a - wallLine;
  out.wallLine = wallLine;
  out.kerbEdge = kerbEdge;
  out.nx = p.nx;
  out.nz = p.nz;
  return out;
}
const _proj = {};

/** Total race distance used for ranking: (lap - 1) * length + s. Negative on the grid. */
export function raceProgress(track, lap, s) {
  return (lap - 1) * track.length + s;
}

/**
 * Checkpoint / lap logic. Call once per tick per kart AFTER moving it, with the kart's
 * current lap distance s. Mutates kart.lastCheckpoint, kart.lap. Returns 'lap' when the
 * kart crosses the start/finish line having passed every checkpoint, else null.
 * Kart starts with lap = 0, lastCheckpoint = CHECKPOINT_COUNT - 1 (sitting on the grid
 * behind the line), so the first crossing makes lap = 1.
 * A checkpoint k counts when s is in [cp_k, cp_k + half a checkpoint interval).
 */
export function updateCheckpoint(track, kart, s) {
  const K = track.checkpoints.length;
  const next = (kart.lastCheckpoint + 1) % K;
  const cp = track.checkpoints[next];
  const win = track.length / K / 2;
  let d = s - cp;
  if (d < 0) d += track.length;
  if (d < win) {
    kart.lastCheckpoint = next;
    if (next === 0) {
      kart.lap += 1;
      return 'lap';
    }
  }
  return null;
}

/** Distance (m) from (x,z) to the centerline, global search. Render helper for scenery placement. */
export function distanceToCenterline(track, x, z) {
  const i = nearestSample(track, -1, x, z);
  const dx = x - track.px[i];
  const dz = z - track.pz[i];
  return Math.sqrt(dx * dx + dz * dz);
}
