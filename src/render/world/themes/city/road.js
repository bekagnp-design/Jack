// City road surfaces: wet asphalt ribbon, pink/cyan kerbs on corners, raised sidewalks with
// a curb face, start/finish markings, elevated ramps (solid embankment walls) and the
// overpass deck + piers + abutments. Height-aware run-off limits so the boulevard keeps its
// sidewalks under the overpass (the generic outerLimits ignores height).
import * as THREE from 'three';
import { KERB_WIDTH } from '../../../../sim/track.js';
import { kerbFlags, mergeGeos } from '../../road.js';
import { makeToonMaterial } from '../../../toon.js';
import { hex } from '../../builder.js';

const ASPHALT_REPEAT = 14;
const KERB_STRIPE = 3;
export const CURB_H = 0.16;

/** Like road.outerLimits but parts of the circuit >2 m above/below do not count. */
export function cityLimits(track, curvS, want) {
  const n = track.n;
  const lim = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    for (let si = 0; si < 2; si++) {
      const side = si === 0 ? -1 : 1;
      let off = want(i);
      const c = curvS[i];
      if (c * side > 0) off = Math.min(off, 0.85 / Math.abs(c));
      for (let it = 0; it < 12; it++) {
        const x = track.px[i] + track.nx[i] * off * side;
        const z = track.pz[i] + track.nz[i] * off * side;
        let ok = true;
        for (let j = 0; j < n; j += 2) {
          let di = Math.abs(j - i);
          di = Math.min(di, n - di);
          if (di < 40) continue;
          if (Math.abs(track.py[j] - track.py[i]) > 2) continue;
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

/** Strip along the track. cols: (i) -> [lateral, dy, u, color?]. */
function strip(track, cols, { vRepeat = 10, worldUV = 0, include, colors = false } = {}) {
  const n = track.n;
  const m = cols.length;
  const pos = new Float32Array((n + 1) * m * 3);
  const uv = new Float32Array((n + 1) * m * 2);
  const col = colors ? new Float32Array((n + 1) * m * 3) : null;
  for (let r = 0; r <= n; r++) {
    const i = r % n;
    const s = r * track.spacing;
    for (let c = 0; c < m; c++) {
      const [lat, dy, u, cc] = cols[c](i);
      const k = r * m + c;
      const x = track.px[i] + track.nx[i] * lat;
      const z = track.pz[i] + track.nz[i] * lat;
      pos[k * 3] = x;
      pos[k * 3 + 1] = track.py[i] + dy;
      pos[k * 3 + 2] = z;
      if (worldUV) {
        uv[k * 2] = x / worldUV;
        uv[k * 2 + 1] = z / worldUV;
      } else {
        uv[k * 2] = u;
        uv[k * 2 + 1] = s / vRepeat;
      }
      if (col) {
        col[k * 3] = cc[0];
        col[k * 3 + 1] = cc[1];
        col[k * 3 + 2] = cc[2];
      }
    }
  }
  const idx = [];
  for (let r = 0; r < n; r++) {
    if (include && !include(r % n, (r + 1) % n)) continue;
    for (let c = 0; c < m - 1; c++) {
      const a = r * m + c;
      const b = a + 1;
      const d = a + m;
      const e = d + 1;
      idx.push(a, b, d, b, e, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (col) g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function buildCityRoad(track, { asphaltMap, kerbMap, paveMap, curvS, limits }) {
  const group = new THREE.Group();
  group.name = 'road';
  const flags = kerbFlags(track, curvS);
  const K = KERB_WIDTH;

  // asphalt runs under the gutter too (kerbs / sidewalks sit on top)
  const roadGeo = strip(track, [(i) => [-track.pw[i] - 0.02, 0, 0.0], (i) => [0, 0.012, 0.5], (i) => [track.pw[i] + 0.02, 0, 1]], { vRepeat: ASPHALT_REPEAT });
  const road = new THREE.Mesh(roadGeo, makeToonMaterial({ map: asphaltMap, rim: 0, shared: false, name: 'asphalt' }));
  road.name = 'asphalt';
  road.receiveShadow = true;
  group.add(road);

  const kerbMat = makeToonMaterial({ map: kerbMap, rim: 0, shared: false, name: 'kerbs' });
  kerbMat.emissive = new THREE.Color(0xffffff);
  kerbMat.emissiveMap = kerbMap;
  kerbMat.emissiveIntensity = 0.35;
  kerbMat.polygonOffset = true;
  kerbMat.polygonOffsetFactor = -1;
  kerbMat.polygonOffsetUnits = -2;
  const kr = strip(track, [(i) => [track.pw[i] - 0.05, 0.012, 0], (i) => [track.pw[i] + K * 0.55, 0.1, 0.55], (i) => [track.pw[i] + K, 0.03, 1]], {
    vRepeat: KERB_STRIPE,
    include: (a, b) => flags.R[a] && flags.R[b],
  });
  const kl = strip(track, [(i) => [-track.pw[i] - K, 0.03, 1], (i) => [-track.pw[i] - K * 0.55, 0.1, 0.55], (i) => [-track.pw[i] + 0.05, 0.012, 0]], {
    vRepeat: KERB_STRIPE,
    include: (a, b) => flags.L[a] && flags.L[b],
  });
  const kerbs = new THREE.Mesh(mergeGeos([kr, kl]), kerbMat);
  kerbs.name = 'kerbs';
  group.add(kerbs);

  // gutter (dark) -> curb face -> sidewalk tiles -> skirt
  const gutter = hex('#2e2848');
  const curb = hex('#b9b0e0');
  const walk = hex('#6c5f99');
  const walkFar = hex('#5a4d86');
  const skirt = hex('#3a2c62');
  const side = (si) => {
    const s = si === 0 ? -1 : 1;
    const cols = [
      (i) => [s * (track.pw[i] - 0.03), 0.004, 0, gutter],
      (i) => [s * (track.pw[i] + K), 0.004, 0, gutter],
      (i) => [s * (track.pw[i] + K), CURB_H, 0, curb],
      (i) => [s * (track.pw[i] + K + 0.3), CURB_H, 0, curb],
      (i) => [s * (track.pw[i] + K + 0.32), CURB_H, 0, walk],
      (i) => [s * Math.max(track.pw[i] + K + 0.5, limits[si][i]), CURB_H, 0, walkFar],
      (i) => [s * Math.max(track.pw[i] + K + 0.5, limits[si][i]), -0.6, 0, skirt],
    ];
    return strip(track, s < 0 ? cols.slice().reverse() : cols, { worldUV: 4, colors: true });
  };
  const walkGeo = mergeGeos([side(0), side(1)]);
  const walks = new THREE.Mesh(walkGeo, makeToonMaterial({ map: paveMap, vertexColors: true, rim: 0, shared: false, name: 'sidewalks' }));
  walks.name = 'sidewalks';
  walks.receiveShadow = true;
  group.add(walks);

  group.add(buildMarkings(track));
  return group;
}

/** Start/finish checker line + grid slot brackets. */
function buildMarkings(track) {
  const pos = [];
  const col = [];
  const quad = (cx, cz, cy, tx, tz, along, across, c) => {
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
  const s0 = track.sampleAt(0);
  const w = s0.w;
  const nAcross = Math.max(2, Math.round((2 * w) / 0.7));
  const size = (2 * w) / nAcross;
  for (let r = 0; r < 3; r++) {
    for (let k = 0; k < nAcross; k++) {
      const lat = -w + (k + 0.5) * size;
      const al = (r - 1) * size;
      const c = (k + r) % 2 === 0 ? [1.0, 0.97, 0.9] : [0.04, 0.01, 0.08];
      quad(s0.x + s0.nx * lat + s0.tx * al, s0.z + s0.nz * lat + s0.tz * al, s0.y + 0.03, s0.tx, s0.tz, size, size, c);
    }
  }
  const lineCol = hex('#22e6ff');
  for (const g of track.grid) {
    const tx = Math.cos(g.heading);
    const tz = Math.sin(g.heading);
    const nx = -tz;
    const nz = tx;
    const fx = g.x + tx * 1.3;
    const fz = g.z + tz * 1.3;
    quad(fx, fz, g.y + 0.03, tx, tz, 0.18, 1.7, lineCol);
    for (const sd of [-1, 1]) quad(fx - tx * 0.6 + nx * 0.85 * sd, fz - tz * 0.6 + nz * 0.85 * sd, g.y + 0.03, tx, tz, 1.2, 0.16, lineCol);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = makeToonMaterial({ vertexColors: true, rim: 0, shared: false, name: 'markings' });
  mat.emissive = new THREE.Color(0x222244);
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -4;
  const m = new THREE.Mesh(geo, mat);
  m.name = 'markings';
  return m;
}

/**
 * Ramps + overpass into the shared structure GeoBuilder `b`, neon trim into NeonBuilder `nb`.
 * Elevated non-bridge samples get solid embankment walls; the bridge gets a deck slab, fascia
 * with a neon strip, piers outside the boulevard run-off and abutments at both ends.
 */
export function buildElevated(track, limits, b, nb, groundY = -0.2) {
  const n = track.n;
  const wallCol = { top: hex('#8d7fc4'), side: hex('#4b3b7e') };
  const deckCol = { top: hex('#6d5fae'), side: hex('#3c2d6b') };
  const pierCol = { top: hex('#a99be0'), side: hex('#5b4a96') };
  const cyan = hex('#22e6ff');
  const pink = hex('#ff2fb4');
  for (let i = 0; i < n; i += 1) {
    const j = (i + 1) % n;
    const y = (track.py[i] + track.py[j]) / 2;
    if (y < 0.06 && !track.bridge[i]) continue;
    const ax = track.px[i];
    const az = track.pz[i];
    const bx = track.px[j];
    const bz = track.pz[j];
    const heading = Math.atan2(bz - az, bx - ax);
    const segLen = Math.hypot(bx - ax, bz - az) / 2 + 0.02;
    const cx = (ax + bx) / 2;
    const cz = (az + bz) / 2;
    const nx = track.nx[i];
    const nz = track.nz[i];
    for (let si = 0; si < 2; si++) {
      const s = si === 0 ? -1 : 1;
      const off = Math.max(track.pw[i] + KERB_WIDTH + 0.5, limits[si][i]);
      if (track.bridge[i]) {
        // fascia beam with a neon strip facing outwards
        b.box(cx + nx * (off + 0.1) * s, y - 0.35, cz + nz * (off + 0.1) * s, heading, segLen, 0.5, 0.14, deckCol);
        nb.fx = [i * 0.013, 4];
        nb.box(cx + nx * (off + 0.26) * s, y - 0.3, cz + nz * (off + 0.26) * s, heading, segLen, 0.07, 0.03, i % 6 < 3 ? cyan : pink);
      } else {
        const h = y + CURB_H - groundY;
        b.box(cx + nx * (off + 0.12) * s, groundY + h / 2, cz + nz * (off + 0.12) * s, heading, segLen, h / 2, 0.14, wallCol);
        if (i % 4 === 0) {
          nb.fx = [0, 0];
          nb.box(cx + nx * (off + 0.28) * s, y - 0.25, cz + nz * (off + 0.28) * s, heading, segLen * 2, 0.05, 0.03, cyan);
        }
      }
    }
    if (track.bridge[i]) {
      const wl = Math.max(limits[0][i], limits[1][i], track.pw[i] + KERB_WIDTH + 0.5);
      b.box(cx, y - 0.4, cz, heading, segLen, 0.36, wl + 0.2, deckCol);
    }
  }
  // piers + abutments: at both bridge ends, and pier pairs just outside the run-off of any
  // lower road passing underneath
  for (const br of track.bridges || []) {
    for (const [ii, dir] of [[br.i0, -1], [br.i1, 1]]) {
      const i = ii;
      const y = track.py[i];
      const heading = Math.atan2(track.tz[i], track.tx[i]);
      const wl = Math.max(limits[0][i], limits[1][i], track.pw[i] + KERB_WIDTH + 0.5);
      const h = y - groundY;
      b.box(track.px[i] + track.tx[i] * 0.3 * dir, groundY + h / 2 - 0.3, track.pz[i] + track.tz[i] * 0.3 * dir, heading, 0.6, h / 2, wl + 0.3, pierCol);
    }
    // columns: walk the bridge, put a column pair wherever the ground below is clear road-free
    const len = (br.i1 - br.i0 + n) % n;
    for (let k = 2; k < len - 1; k += 3) {
      const i = (br.i0 + k) % n;
      const y = track.py[i];
      const heading = Math.atan2(track.tz[i], track.tx[i]);
      let clear = true;
      for (let j = 0; j < n; j += 2) {
        if (track.bridge[j] || Math.abs(track.py[j] - y) < 2) continue;
        const d = Math.hypot(track.px[j] - track.px[i], track.pz[j] - track.pz[i]);
        if (d < track.pw[j] + KERB_WIDTH + track.pr[j] + 1.2) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;
      for (const s of [-1, 1]) {
        const lat = (track.pw[i] - 0.6) * s;
        const px = track.px[i] + track.nx[i] * lat;
        const pz = track.pz[i] + track.nz[i] * lat;
        b.box(px, (groundY + y - 0.7) / 2, pz, heading, 0.5, (y - 0.7 - groundY) / 2, 0.5, pierCol);
        nb.fx = [k * 0.1, 2];
        nb.box(px - track.nx[i] * 0.52 * s, (groundY + y - 0.7) / 2, pz - track.nz[i] * 0.52 * s, heading, 0.08, (y - 0.7 - groundY) / 2 - 0.2, 0.03, pink);
      }
    }
  }
}

/** Render-side ground height: city floor, raised to the road on ramps (never the overpass deck). */
export function cityHeightAt(track, groundY = -0.05) {
  const n = track.n;
  const elevated = [];
  for (let i = 0; i < n; i++) if (!track.bridge[i] && track.py[i] > 0.05) elevated.push(i);
  return (x, z) => {
    let best = groundY;
    for (const i of elevated) {
      const dx = track.px[i] - x;
      const dz = track.pz[i] - z;
      const r = track.pw[i] + KERB_WIDTH + track.pr[i] + 0.5;
      if (dx * dx + dz * dz < r * r && track.py[i] > best) best = track.py[i];
    }
    return best;
  };
}
