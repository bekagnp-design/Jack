// Track surface meshes: asphalt ribbon, red/white kerbs on corner apexes, grass verge
// (run-off) with a skirt that tucks under the terrain, start/finish checker + grid marks.
import * as THREE from 'three';
import { KERB_WIDTH } from '../../sim/track.js';
import { grassTint } from './terrain.js';
import { makeToonMaterial } from '../toon.js';

const ASPHALT_REPEAT = 12; // m of road per asphalt texture tile
const KERB_STRIPE = 3; // m per red+white pair

/** Smoothed signed curvature per sample. */
export function smoothCurvature(track, radius = 6) {
  const n = track.n;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let o = -radius; o <= radius; o++) s += track.curv[(i + o + n) % n];
    out[i] = s / (2 * radius + 1);
  }
  return out;
}

/** Per-sample kerb flags for the left (-1) and right (+1) side. */
export function kerbFlags(track, curvS) {
  const n = track.n;
  const L = new Uint8Array(n);
  const R = new Uint8Array(n);
  const raw = (arr, i, v) => {
    if (!track.bridge[i]) arr[i] = v;
  };
  for (let i = 0; i < n; i++) {
    const c = curvS[i];
    const a = Math.abs(c);
    if (a > 1 / 75) raw(c > 0 ? R : L, i, 1); // inside of the bend (apex)
    if (a > 1 / 32) raw(c > 0 ? L : R, i, 1); // outside on tight corners (exit kerb)
  }
  // grow flags a few metres so kerbs start before and end after the apex
  const grow = (arr) => {
    const src = arr.slice();
    for (let i = 0; i < n; i++) {
      if (!src[i]) continue;
      for (let o = -7; o <= 7; o++) {
        const j = (i + o + n) % n;
        if (!track.bridge[j]) arr[j] = 1;
      }
    }
  };
  grow(L);
  grow(R);
  return { L, R };
}

/** Max lateral offset (m) on a side before the strip would fold over or hit another part of the track. */
export function outerLimits(track, curvS, want) {
  const n = track.n;
  const lim = [new Float32Array(n), new Float32Array(n)]; // [left, right]
  for (let i = 0; i < n; i++) {
    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? -1 : 1;
      let off = want(i);
      const c = curvS[i];
      if (c * side > 0) off = Math.min(off, 0.85 / Math.abs(c)); // inside of the bend
      // shrink until the point is clear of every other part of the circuit
      for (let it = 0; it < 12; it++) {
        const x = track.px[i] + track.nx[i] * off * side;
        const z = track.pz[i] + track.nz[i] * off * side;
        let ok = true;
        for (let j = 0; j < n; j += 2) {
          let di = Math.abs(j - i);
          di = Math.min(di, n - di);
          if (di < 40) continue;
          const dx = track.px[j] - x;
          const dz = track.pz[j] - z;
          const r = track.pw[j] + KERB_WIDTH + 1;
          if (dx * dx + dz * dz < r * r) {
            ok = false;
            break;
          }
        }
        if (ok) break;
        off = Math.max(track.pw[i] + 0.3, off - 1.5);
      }
      lim[si][i] = off;
    }
  }
  return lim;
}

export function stripGeometry(track, cols, opts) {
  // cols: array of functions (i) -> [lateral, dy, u]; builds a strip with cols.length verts across
  const n = track.n;
  const m = cols.length;
  const pos = new Float32Array((n + 1) * m * 3);
  const uv = new Float32Array((n + 1) * m * 2);
  const color = opts.color ? new Float32Array((n + 1) * m * 3) : null;
  const tint = [0, 0, 0];
  for (let r = 0; r <= n; r++) {
    const i = r % n;
    const s = r * track.spacing;
    for (let c = 0; c < m; c++) {
      const [lat, dy, u] = cols[c](i);
      const k = r * m + c;
      const x = track.px[i] + track.nx[i] * lat;
      const z = track.pz[i] + track.nz[i] * lat;
      pos[k * 3] = x;
      pos[k * 3 + 1] = track.py[i] + dy;
      pos[k * 3 + 2] = z;
      if (opts.worldUV) {
        uv[k * 2] = x / opts.worldUV;
        uv[k * 2 + 1] = z / opts.worldUV;
      } else {
        uv[k * 2] = u;
        uv[k * 2 + 1] = s / opts.vRepeat;
      }
      if (color) {
        grassTint(x, z, tint);
        color[k * 3] = tint[0];
        color[k * 3 + 1] = tint[1];
        color[k * 3 + 2] = tint[2];
      }
    }
  }
  const idx = [];
  for (let r = 0; r < n; r++) {
    if (opts.include && !opts.include(r % n, (r + 1) % n)) continue;
    for (let c = 0; c < m - 1; c++) {
      const a = r * m + c;
      const b = a + 1;
      const d = a + m;
      const e = d + 1;
      // lateral grows to the right; racing direction forward: (a, d, b) faces up
      idx.push(a, b, d, b, e, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (color) g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/**
 * @returns {THREE.Group} road, kerbs, verge, markings
 */
export function buildRoad(track, { asphaltMap, kerbMap, grassMap, curvS, limits }) {
  const group = new THREE.Group();
  group.name = 'road';
  const flags = kerbFlags(track, curvS);

  // asphalt
  const roadGeo = stripGeometry(track, [(i) => [-track.pw[i], 0, 0], (i) => [0, 0.015, 0.5], (i) => [track.pw[i], 0, 1]], {
    vRepeat: ASPHALT_REPEAT,
  });
  const road = new THREE.Mesh(roadGeo, makeToonMaterial({ map: asphaltMap, rim: 0, shared: false, name: 'asphalt' }));
  road.receiveShadow = true;
  road.name = 'asphalt';
  group.add(road);

  // kerbs: two strips (left/right), only where flagged
  const kerbMat = makeToonMaterial({ map: kerbMap, rim: 0, shared: false, name: 'kerbs' });
  kerbMat.polygonOffset = true;
  kerbMat.polygonOffsetFactor = -1;
  kerbMat.polygonOffsetUnits = -2;
  const K = KERB_WIDTH;
  const kr = stripGeometry(
    track,
    [(i) => [track.pw[i] - 0.05, 0.012, 0], (i) => [track.pw[i] + K * 0.55, 0.11, 0.55], (i) => [track.pw[i] + K, 0.02, 1]],
    { vRepeat: KERB_STRIPE, include: (a, b) => flags.R[a] && flags.R[b] },
  );
  const kl = stripGeometry(
    track,
    [(i) => [-track.pw[i] - K, 0.02, 1], (i) => [-track.pw[i] - K * 0.55, 0.11, 0.55], (i) => [-track.pw[i] + 0.05, 0.012, 0]],
    { vRepeat: KERB_STRIPE, include: (a, b) => flags.L[a] && flags.L[b] },
  );
  const kerbGeo = mergeGeos([kr, kl]);
  const kerbs = new THREE.Mesh(kerbGeo, kerbMat);
  kerbs.receiveShadow = true;
  kerbs.name = 'kerbs';
  group.add(kerbs);

  // verge: from the road edge to just past the wall line, then a skirt under the terrain
  const vergeMat = makeToonMaterial({ map: grassMap, vertexColors: true, rim: 0, shared: false, name: 'verge' });
  const vr = stripGeometry(
    track,
    [
      (i) => [track.pw[i] - 0.1, -0.03, 0],
      (i) => [Math.min(limits[1][i], track.pw[i] + K + 2), -0.035, 0],
      (i) => [limits[1][i], -0.05, 0],
      (i) => [limits[1][i] + 1.2, -1.0, 0],
    ],
    { worldUV: 7, color: true, include: (a, b) => !(track.bridge[a] && track.bridge[b]) },
  );
  const vl = stripGeometry(
    track,
    [
      (i) => [-limits[0][i] - 1.2, -1.0, 0],
      (i) => [-limits[0][i], -0.05, 0],
      (i) => [-Math.min(limits[0][i], track.pw[i] + K + 2), -0.035, 0],
      (i) => [-track.pw[i] + 0.1, -0.03, 0],
    ],
    { worldUV: 7, color: true, include: (a, b) => !(track.bridge[a] && track.bridge[b]) },
  );
  const verge = new THREE.Mesh(mergeGeos([vr, vl]), vergeMat);
  verge.receiveShadow = true;
  verge.name = 'verge';
  group.add(verge);

  group.add(buildMarkings(track));
  return group;
}

/** Merge non-indexed or indexed geometries with identical attribute sets. */
export function mergeGeos(geos) {
  const names = Object.keys(geos[0].attributes);
  let vCount = 0;
  let iCount = 0;
  for (const g of geos) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  for (const nm of names) {
    const size = geos[0].attributes[nm].itemSize;
    const arr = new Float32Array(vCount * size);
    let o = 0;
    for (const g of geos) {
      const a = g.attributes[nm];
      for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) arr[o++] = a.array[i * size + c];
    }
    out.setAttribute(nm, new THREE.BufferAttribute(arr, size));
  }
  const idx = new (vCount > 65535 ? Uint32Array : Uint16Array)(iCount);
  let o = 0;
  let base = 0;
  for (const g of geos) {
    if (g.index) for (let i = 0; i < g.index.count; i++) idx[o++] = g.index.array[i] + base;
    else for (let i = 0; i < g.attributes.position.count; i++) idx[o++] = i + base;
    base += g.attributes.position.count;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  for (const g of geos) g.dispose();
  out.computeBoundingSphere();
  return out;
}

/** Start/finish checker line + grid slot brackets, painted as vertex-coloured quads. */
function buildMarkings(track) {
  const pos = [];
  const col = [];
  const quad = (cx, cz, cy, tx, tz, along, across, c) => {
    // rectangle centred at (cx, cz): `along` metres along t, `across` along n
    const nx = -tz;
    const nz = tx;
    const ha = along / 2;
    const hc = across / 2;
    const p = [
      [cx - tx * ha - nx * hc, cz - tz * ha - nz * hc],
      [cx + tx * ha - nx * hc, cz + tz * ha - nz * hc],
      [cx + tx * ha + nx * hc, cz + tz * ha + nz * hc],
      [cx - tx * ha + nx * hc, cz - tz * ha + nz * hc],
    ];
    for (const k of [0, 2, 1, 0, 3, 2]) {
      pos.push(p[k][0], cy, p[k][1]);
      col.push(c[0], c[1], c[2]);
    }
  };
  // checker: 2 rows of squares across the road at s = 0
  const s0 = track.sampleAt(0);
  const w = s0.w;
  const sq = 0.7;
  const nAcross = Math.max(2, Math.round((2 * w) / sq));
  const size = (2 * w) / nAcross;
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < nAcross; k++) {
      const lat = -w + (k + 0.5) * size;
      const al = (r - 1) * size;
      const white = (k + r) % 2 === 0;
      const c = white ? [0.98, 0.95, 0.87] : [0.012, 0.006, 0.03];
      quad(s0.x + s0.nx * lat + s0.tx * al, s0.z + s0.nz * lat + s0.tz * al, s0.y + 0.03, s0.tx, s0.tz, size, size, c);
    }
  }
  // grid brackets
  const white = [0.92, 0.92, 0.9];
  for (const g of track.grid) {
    const tx = Math.cos(g.heading);
    const tz = Math.sin(g.heading);
    const nx = -tz;
    const nz = tx;
    const fx = g.x + tx * 1.3;
    const fz = g.z + tz * 1.3;
    quad(fx, fz, g.y + 0.03, tx, tz, 0.18, 1.7, white);
    for (const sd of [-1, 1]) quad(fx - tx * 0.6 + nx * 0.85 * sd, fz - tz * 0.6 + nz * 0.85 * sd, g.y + 0.03, tx, tz, 1.2, 0.16, white);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = makeToonMaterial({ vertexColors: true, rim: 0, shared: false, name: 'markings' });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -4;
  const m = new THREE.Mesh(geo, mat);
  m.name = 'markings';
  m.receiveShadow = true;
  return m;
}
