// Terrain heightfield around the track. A tensor-product grid (fine near the circuit,
// growing coarser towards the horizon) whose height is "natural" hills + lake / pond /
// stream carving, flattened to just under the road surface near the track so the road
// ribbon and its grass verge never float or get buried (no gaps).
import * as THREE from 'three';
import { KERB_WIDTH } from '../../sim/track.js';
import { fbm, smooth01 } from './noise.js';
import { backdropMountains } from './mountains.js';

const _tint = [0, 0, 0];
const ROAD_SINK = 0.14; // terrain sits this far under the road/verge surface
const FLAT_EXTRA = 9; // m of flattened ground beyond the wall line (> a grid cell diagonal)
const BLEND = 34; // m over which the flattened band blends into the hills

function axis(min, max, step, outer, grow) {
  const core = [];
  for (let v = min; v <= max + 1e-6; v += step) core.push(v);
  const lo = [];
  let s = step;
  let v = min;
  while (v > min - outer) {
    s *= grow;
    v -= s;
    lo.unshift(v);
  }
  const hi = [];
  s = step;
  v = core[core.length - 1];
  while (v < max + outer) {
    s *= grow;
    v += s;
    hi.push(v);
  }
  return Float64Array.from([...lo, ...core, ...hi]);
}

function lowerBound(a, v) {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m] < v) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** Distance from (x, z) to a polyline; also returns the fraction along it in out.f. */
function polyDist(pts, x, z, out) {
  let best = Infinity;
  let bestF = 0;
  let total = 0;
  const lens = [];
  for (let k = 0; k < pts.length - 1; k++) {
    const l = Math.hypot(pts[k + 1].x - pts[k].x, pts[k + 1].z - pts[k].z);
    lens.push(l);
    total += l;
  }
  let accLen = 0;
  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const l2 = dx * dx + dz * dz || 1;
    let t = ((x - a.x) * dx + (z - a.z) * dz) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = a.x + dx * t - x;
    const pz = a.z + dz * t - z;
    const d = Math.sqrt(px * px + pz * pz);
    if (d < best) {
      best = d;
      bestF = (accLen + t * lens[k]) / total;
    }
    accLen += lens[k];
  }
  if (out) out.f = bestF;
  return best;
}

/** Stream water height along its course (fraction f from the source). */
export function streamWaterY(stream, f) {
  // source in the mountains ~3 m above the bridge level, flattening downstream
  const top = stream.y + 3.2;
  const fb = 0.78; // roughly where the bridge is along the polyline
  if (f <= fb) return top + (stream.y - top) * (f / fb);
  return stream.y - 0.3 * ((f - fb) / (1 - fb));
}

export function pondWaterY(stream) {
  return Math.min(stream.pond?.y ?? stream.y, stream.y - 0.3);
}

/**
 * Build the heightfield.
 * @returns {{xs, zs, h, heightAt(x,z), roadDist, roadIdx, nx, nz}}
 */
export function buildHeightfield(track, { step = 5 } = {}) {
  const sc = track.scenery || {};
  const b = sc.bounds || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
  const xs = axis(b.minX - 60, b.maxX + 60, step, 1700, 1.28);
  const zs = axis(b.minZ - 60, b.maxZ + 60, step, 1700, 1.28);
  const NX = xs.length;
  const NZ = zs.length;
  const N = NX * NZ;
  const flatExtra = Math.max(FLAT_EXTRA, step * 1.6);
  const h = new Float32Array(N);
  const rd = new Float32Array(N).fill(1e9);
  const ri = new Int32Array(N).fill(-1);

  // 1) nearest road sample (stamped disks, cheap)
  const n = track.n;
  for (let i = 0; i < n; i++) {
    const wl = track.pw[i] + KERB_WIDTH + track.pr[i];
    const R = wl + flatExtra + BLEND + 4;
    const x = track.px[i];
    const z = track.pz[i];
    const x0 = lowerBound(xs, x - R);
    const x1 = lowerBound(xs, x + R);
    const z0 = lowerBound(zs, z - R);
    const z1 = lowerBound(zs, z + R);
    for (let iz = z0; iz < z1 && iz < NZ; iz++) {
      const dz = zs[iz] - z;
      for (let ix = x0; ix < x1 && ix < NX; ix++) {
        const dx = xs[ix] - x;
        const d = dx * dx + dz * dz;
        const k = iz * NX + ix;
        if (d < rd[k]) {
          rd[k] = d;
          ri[k] = i;
        }
      }
    }
  }
  for (let k = 0; k < N; k++) rd[k] = Math.sqrt(rd[k]);

  // bridge factor per sample (0 = solid ground, 1 = mid-bridge ravine)
  const bf = new Float32Array(n);
  for (const br of track.bridges || []) {
    const len = (br.i1 - br.i0 + n) % n;
    for (let k = 0; k <= len; k++) {
      const i = (br.i0 + k) % n;
      const e = Math.min(k, len - k);
      bf[i] = smooth01(1, 9, e);
    }
  }

  const lake = sc.lake;
  const stream = sc.stream;
  const pond = stream?.pond;
  const mountains = backdropMountains(track).near;
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const pd = {};

  const natural = (x, z) => {
    let y = 2.0 + fbm(x / 210, z / 210, 3, 11) * 8 + fbm(x / 55, z / 55, 3, 23) * 1.8;
    // foothills rising towards the horizon
    const dc = Math.hypot((x - cx) / 1.1, z - cz);
    y += smooth01(380, 1100, dc) * (45 + fbm(x / 300, z / 300, 2, 5) * 25);
    for (const m of mountains) {
      const d = Math.hypot(x - m.x, z - m.z);
      if (d < m.r * 1.6) y += m.h * 0.22 * (1 - smooth01(0, m.r * 1.6, d));
    }
    return y;
  };

  for (let iz = 0; iz < NZ; iz++) {
    const z = zs[iz];
    for (let ix = 0; ix < NX; ix++) {
      const x = xs[ix];
      const k = iz * NX + ix;
      let y = natural(x, z);
      // lake bowl
      if (lake) {
        const e = Math.hypot((x - lake.cx) / lake.rx, (z - lake.cz) / lake.rz);
        if (e < 1.4) {
          if (e < 1) y = lake.y - 0.5 - 4.5 * smooth01(1.0, 0.55, e);
          else {
            const t = smooth01(1.0, 1.35, e);
            y = (lake.y - 0.5) * (1 - t) + Math.max(y, lake.y + 0.6) * t;
          }
        }
      }
      // infield pond
      if (pond) {
        const d = Math.hypot(x - pond.x, z - pond.z);
        const py = pondWaterY(stream);
        if (d < pond.r + 14) {
          const bottom = py - 0.6 - 2 * smooth01(pond.r, 0, d);
          const t = smooth01(pond.r * 0.95, pond.r + 14, d);
          y = Math.min(y, bottom * (1 - t) + Math.max(y, py + 0.4) * t);
        }
      }
      // road flatten
      const i = ri[k];
      let roadW = 0;
      if (i >= 0) {
        const wl = track.pw[i] + KERB_WIDTH + track.pr[i];
        const target = track.py[i] - ROAD_SINK - bf[i] * 4.8;
        const t = smooth01(wl + flatExtra, wl + flatExtra + BLEND, rd[k]);
        y = target * (1 - t) + y * t;
        roadW = (1 - t) * (1 - bf[i]);
      }
      // stream channel (only lowers; never cuts through the solid road band)
      if (stream && stream.points?.length > 1) {
        const ds = polyDist(stream.points, x, z, pd);
        const hw = (stream.width || 6) * 0.5;
        if (ds < hw + 6) {
          const wy = streamWaterY(stream, pd.f);
          const bed = wy - 0.7;
          const t = smooth01(hw * 0.7, hw + 6, ds);
          const carved = bed * (1 - t) + Math.max(y, wy + 0.6) * t;
          const keep = smooth01(0.0, 0.6, roadW);
          y = Math.min(y, carved * (1 - keep) + y * keep);
        }
      }
      h[k] = y;
    }
  }

  function heightAt(x, z) {
    let ix = lowerBound(xs, x) - 1;
    let iz = lowerBound(zs, z) - 1;
    ix = Math.max(0, Math.min(NX - 2, ix));
    iz = Math.max(0, Math.min(NZ - 2, iz));
    const fx = Math.max(0, Math.min(1, (x - xs[ix]) / (xs[ix + 1] - xs[ix])));
    const fz = Math.max(0, Math.min(1, (z - zs[iz]) / (zs[iz + 1] - zs[iz])));
    const k = iz * NX + ix;
    // match the mesh triangulation (diagonal from (ix,iz+1) to (ix+1,iz))
    const a = h[k];
    const bb = h[k + 1];
    const c = h[k + NX];
    const d = h[k + NX + 1];
    if (fx + fz <= 1) return a + (bb - a) * fx + (c - a) * fz;
    return d + (c - d) * (1 - fx) + (bb - d) * (1 - fz);
  }

  return { xs, zs, h, nx: NX, nz: NZ, roadDist: rd, roadIdx: ri, heightAt, natural };
}

/**
 * Terrain mesh from the heightfield: grass texture tinted by vertex colours
 * (lush near the road, darker forest floor, rock on steep slopes, mud at the shore).
 */
export function buildTerrainMesh(track, hf, { grassMap, forestZones = [] } = {}) {
  const { xs, zs, h, nx: NX, nz: NZ } = hf;
  const N = NX * NZ;
  const pos = new Float32Array(N * 3);
  const uv = new Float32Array(N * 2);
  const col = new Float32Array(N * 3);
  const lake = track.scenery?.lake;
  const UVS = 1 / 7;
  for (let iz = 0; iz < NZ; iz++) {
    for (let ix = 0; ix < NX; ix++) {
      const k = iz * NX + ix;
      const x = xs[ix];
      const z = zs[iz];
      const y = h[k];
      pos[k * 3] = x;
      pos[k * 3 + 1] = y;
      pos[k * 3 + 2] = z;
      uv[k * 2] = x * UVS;
      uv[k * 2 + 1] = z * UVS;
      // slope from neighbours
      const kx0 = iz * NX + Math.max(0, ix - 1);
      const kx1 = iz * NX + Math.min(NX - 1, ix + 1);
      const kz0 = Math.max(0, iz - 1) * NX + ix;
      const kz1 = Math.min(NZ - 1, iz + 1) * NX + ix;
      const gx = (h[kx1] - h[kx0]) / (xs[Math.min(NX - 1, ix + 1)] - xs[Math.max(0, ix - 1)]);
      const gz = (h[kz1] - h[kz0]) / (zs[Math.min(NZ - 1, iz + 1)] - zs[Math.max(0, iz - 1)]);
      const slope = Math.sqrt(gx * gx + gz * gz);
      // base grass tint
      grassTint(x, z, _tint);
      let r = _tint[0];
      let g = _tint[1];
      let bl = _tint[2];
      // forest floor
      let forest = 0;
      for (const f of forestZones) {
        const d = Math.hypot(x - f.x, z - f.z);
        forest = Math.max(forest, 1 - smooth01(f.r * 0.6, f.r * 1.05, d));
      }
      const near = 1 - smooth01(20, 45, hf.roadDist[k]);
      forest *= 1 - near;
      r += (0.3 - r) * forest * 0.7;
      g += (0.4 - g) * forest * 0.7;
      bl += (0.18 - bl) * forest * 0.7;
      // rock on steep slopes and high up
      const rock = Math.max(smooth01(0.45, 0.9, slope), smooth01(45, 80, y) * 0.8);
      r += (0.55 - r) * rock;
      g += (0.53 - g) * rock;
      bl += (0.5 - bl) * rock;
      // wet mud / pebbles at the lake shore and in channels
      if (lake && y < lake.y + 0.9) {
        const m = smooth01(lake.y + 0.9, lake.y + 0.1, y);
        r += (0.5 - r) * m;
        g += (0.46 - g) * m;
        bl += (0.36 - bl) * m;
      }
      col[k * 3] = r;
      col[k * 3 + 1] = g;
      col[k * 3 + 2] = bl;
    }
  }
  const idx = new (N > 65535 ? Uint32Array : Uint16Array)((NX - 1) * (NZ - 1) * 6);
  let o = 0;
  for (let iz = 0; iz < NZ - 1; iz++) {
    for (let ix = 0; ix < NX - 1; ix++) {
      const a = iz * NX + ix;
      const b = a + 1;
      const c = a + NX;
      const d = c + 1;
      // triangles (a, c, b) and (b, c, d): diagonal c-b, matches heightAt
      idx[o++] = a;
      idx[o++] = c;
      idx[o++] = b;
      idx[o++] = b;
      idx[o++] = c;
      idx[o++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({ map: grassMap, vertexColors: true });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  mesh.receiveShadow = true;
  return mesh;
}

/** Grass tint shared by terrain and verge so they match at the seam. */
export function grassTint(x, z, out = [0, 0, 0]) {
  const v = fbm(x / 40, z / 40, 2, 3);
  out[0] = 0.42 + v * 0.05;
  out[1] = 0.6 + v * 0.06;
  out[2] = 0.26;
  return out;
}
