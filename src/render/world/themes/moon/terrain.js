// Moon Base ground: grey-lilac cartoon regolith heightfield with crater bowls + raised rims
// (scenery craters and procedural ones), a cratered skyline ridge far out, flattened under
// the road and under every pad / dome, painted with vertex colours (mare patches, dark crater
// floors, bright rims, ejecta rays) over a speckled regolith texture. Small craters are
// terrain-conforming decals (one mesh, one atlas texture).
import * as THREE from 'three';
import { KERB_WIDTH } from '../../../../sim/track.js';
import { fbm, smooth01, prng } from '../../noise.js';
import { makeCanvas, canvasTexture } from '../../textures.js';
import { makeToonMaterial, themePalette } from '../../../toon.js';

const P = themePalette('moon');
const lin = (h) => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
};
const C_REG = lin(P.grass); // regolith
const C_REG_DARK = lin(P.grassDark);
const C_REG_LIGHT = lin('#d4d0e4');
const C_RIM = lin('#dcd8ee');
const C_FLOOR = lin(P.crater);
const C_ROCK = lin(P.rock);
const C_MARE = lin('#9d98b8');
const C_RIDGE_TOP = lin('#cfcae4');
const C_PATH = lin('#a9a5bf');

const ROAD_SINK = 0.14;
const FLAT_EXTRA = 9;
const BLEND = 34;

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

/** Cartoon crater profile (relative height) at normalised distance u = d / r. */
export function craterProfile(u, depth, rim) {
  if (u < 1) {
    // flat-ish floor, steep wall up to the rim crest
    const w = Math.pow(u, 3.2);
    return -depth + (depth + rim) * w;
  }
  const t = 1 - smooth01(1, 1.75, u);
  return rim * t * t;
}

/**
 * Visible ground height for decals: the terrain, or the regolith verge strip (laid at road
 * level from the kerb out past the wall line) where that is on top.
 */
export function decalGroundFn(track, heightAt) {
  let hint = -1;
  return (x, z) => {
    const h = heightAt(x, z);
    const i = track.nearestSample(hint, x, z);
    hint = i;
    const lat = Math.abs((x - track.px[i]) * track.nx[i] + (z - track.pz[i]) * track.nz[i]);
    if (lat < track.pw[i] + KERB_WIDTH + track.pr[i] + 2.4) return Math.max(h, track.py[i] - 0.03);
    return h;
  };
}

/** Distance (m) from (x, z) to the kerb edge of the nearest part of the circuit. */
function roadEdgeClearance(track) {
  return (x, z) => {
    let best = Infinity;
    for (let i = 0; i < track.n; i += 3) {
      const d = Math.hypot(track.px[i] - x, track.pz[i] - z) - (track.pw[i] + KERB_WIDTH);
      if (d < best) best = d;
    }
    return best;
  };
}

/** Distance (m) from (x, z) to the wall line of the nearest part of the circuit. */
function clearanceFn(track) {
  return (x, z) => {
    let best = Infinity;
    for (let i = 0; i < track.n; i += 3) {
      const d = Math.hypot(track.px[i] - x, track.pz[i] - z) - (track.pw[i] + KERB_WIDTH + track.pr[i]);
      if (d < best) best = d;
    }
    return best;
  };
}

/**
 * Crater list: scenery craters (kept as given) + procedural ones that stay clear of the
 * track. {x, z, r, depth, rim, rays, big}. Also returns small decal craters.
 */
export function moonCraters(track, flats = []) {
  const sc = track.scenery || {};
  const b = sc.bounds || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
  const clr = clearanceFn(track);
  const rand = prng(5150);
  const list = (sc.craters || []).map((c) => ({ ...c, rays: c.r > 30, big: true }));
  const inFlat = (x, z, r) => flats.some((f) => Math.hypot(x - f.x, z - f.z) < f.r + r + 4);
  // medium craters around the circuit (bumps)
  for (let k = 0; k < 260 && list.length < 70; k++) {
    const x = b.minX - 120 + rand() * (b.maxX - b.minX + 240);
    const z = b.minZ - 120 + rand() * (b.maxZ - b.minZ + 240);
    const r = 7 + rand() * rand() * 20;
    if (clr(x, z) < r * 1.75 + 3) continue;
    if (inFlat(x, z, r * 1.5)) continue;
    list.push({ x, z, r, depth: r * (0.16 + rand() * 0.08), rim: r * (0.05 + rand() * 0.04), rays: rand() < 0.25, big: false });
  }
  // huge far craters that notch the skyline
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2 + rand() * 0.3;
    const d = 560 + rand() * 520;
    const r = 70 + rand() * 90;
    list.push({ x: cx + Math.cos(a) * d * 1.1, z: cz + Math.sin(a) * d, r, depth: r * 0.22, rim: r * 0.12, rays: rand() < 0.4, big: true });
  }
  // decal craters (painted only, no bump): small and plentiful. Near-track ones come first
  // (the quality budget trims the list from the end), so the chase view always sees some.
  const decals = [];
  const step = Math.max(1, Math.round(7 / (track.spacing || 1)));
  const edgeClr = roadEdgeClearance(track);
  for (let i = 0; i < track.n; i += step) {
    for (const side of [-1, 1]) {
      if (rand() > 0.68) continue;
      // painted only (no bump): they may sit in the run-off between the kerb and the wall
      const edge = track.pw[i] + KERB_WIDTH;
      const r = 1.0 + rand() * rand() * 3.0;
      const off = (edge + r + 1.0 + rand() * (track.pr[i] + 10)) * side;
      const x = track.px[i] + track.nx[i] * off + track.tx[i] * (rand() - 0.5) * 6;
      const z = track.pz[i] + track.nz[i] * off + track.tz[i] * (rand() - 0.5) * 6;
      if (edgeClr(x, z) < r + 0.8) continue;
      if (inFlat(x, z, r)) continue;
      decals.push({ x, z, r, v: Math.floor(rand() * 4), rot: rand() * Math.PI * 2 });
    }
  }
  const nearCount = decals.length;
  for (let k = 0; k < 900 && decals.length < nearCount + 160; k++) {
    const x = b.minX - 80 + rand() * (b.maxX - b.minX + 160);
    const z = b.minZ - 80 + rand() * (b.maxZ - b.minZ + 160);
    const r = 1.6 + rand() * rand() * 6.5;
    if (clr(x, z) < r + 1.5) continue;
    if (inFlat(x, z, r)) continue;
    decals.push({ x, z, r, v: Math.floor(rand() * 4), rot: rand() * Math.PI * 2 });
  }
  return { craters: list, decals };
}

/**
 * Heightfield for the moon: base undulation + craters + far ridges, flattened under the road
 * (same seam rules as the lake terrain) and under flat discs (pads, domes, habs).
 * flats: [{x, z, r, blend?}]
 */
export function buildMoonHeightfield(track, { step = 5, craters, flats = [] } = {}) {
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

  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const ridges = sc.mountains || [];
  // crater lookup: brute force is fine (~85 craters x grid)
  const crat = craters;
  const natural = (x, z) => {
    let y = fbm(x / 240, z / 240, 3, 31) * 3.2 + fbm(x / 60, z / 60, 2, 37) * 0.7;
    const dc = Math.hypot((x - cx) / 1.1, z - cz);
    // the plain rises into a cratered highland ring towards the horizon
    y += smooth01(430, 1250, dc) * (40 + fbm(x / 260, z / 260, 3, 41) * 34);
    for (const m of ridges) {
      const d = Math.hypot(x - m.x, z - m.z);
      if (d < m.r * 1.3) {
        const t = 1 - smooth01(0, m.r * 1.3, d);
        y += m.h * 0.55 * Math.pow(t, 1.4) * (0.8 + 0.4 * fbm(x / 70, z / 70, 2, 43));
      }
    }
    for (const c of crat) {
      const dx = x - c.x;
      const dz = z - c.z;
      if (Math.abs(dx) > c.r * 1.8 || Math.abs(dz) > c.r * 1.8) continue;
      const u = Math.sqrt(dx * dx + dz * dz) / c.r;
      if (u < 1.8) y += craterProfile(u, c.depth, c.rim);
    }
    return y;
  };

  for (let iz = 0; iz < NZ; iz++) {
    const z = zs[iz];
    for (let ix = 0; ix < NX; ix++) {
      const x = xs[ix];
      const k = iz * NX + ix;
      let y = natural(x, z);
      const i = ri[k];
      if (i >= 0) {
        const wl = track.pw[i] + KERB_WIDTH + track.pr[i];
        const target = track.py[i] - ROAD_SINK;
        const t = smooth01(wl + flatExtra, wl + flatExtra + BLEND, rd[k]);
        y = target * (1 - t) + y * t;
      }
      h[k] = y;
    }
  }

  function sample(x, z) {
    let ix = lowerBound(xs, x) - 1;
    let iz = lowerBound(zs, z) - 1;
    ix = Math.max(0, Math.min(NX - 2, ix));
    iz = Math.max(0, Math.min(NZ - 2, iz));
    const fx = Math.max(0, Math.min(1, (x - xs[ix]) / (xs[ix + 1] - xs[ix])));
    const fz = Math.max(0, Math.min(1, (z - zs[iz]) / (zs[iz + 1] - zs[iz])));
    const k = iz * NX + ix;
    const a = h[k];
    const bb = h[k + 1];
    const c = h[k + NX];
    const d = h[k + NX + 1];
    if (fx + fz <= 1) return a + (bb - a) * fx + (c - a) * fz;
    return d + (c - d) * (1 - fx) + (bb - d) * (1 - fz);
  }

  // flat discs (pads, domes): level at the height found at the centre (never above the road
  // band, which is already flat), blended over `blend` metres
  for (const f of flats) {
    const fy = f.y ?? sample(f.x, f.z);
    f.y = fy;
    const blend = f.blend ?? 10;
    const R = f.r + blend;
    const x0 = lowerBound(xs, f.x - R);
    const x1 = lowerBound(xs, f.x + R);
    const z0 = lowerBound(zs, f.z - R);
    const z1 = lowerBound(zs, f.z + R);
    for (let iz = z0; iz < z1 && iz < NZ; iz++) {
      for (let ix = x0; ix < x1 && ix < NX; ix++) {
        const k = iz * NX + ix;
        const d = Math.hypot(xs[ix] - f.x, zs[iz] - f.z);
        const t = smooth01(f.r, R, d);
        // keep the road band untouched
        const keep = ri[k] >= 0 ? 1 - smooth01(track.pw[ri[k]] + KERB_WIDTH + track.pr[ri[k]] + flatExtra, track.pw[ri[k]] + KERB_WIDTH + track.pr[ri[k]] + flatExtra + 6, rd[k]) : 0;
        const w = (1 - t) * (1 - keep);
        h[k] = h[k] * (1 - w) + fy * w;
      }
    }
  }

  return { xs, zs, h, nx: NX, nz: NZ, roadDist: rd, roadIdx: ri, heightAt: sample, natural, craters: crat };
}

/** Regolith tint (linear RGB): light grey-lilac with darker "mare" blobs. */
export function regolithTint(x, z, out = [0, 0, 0]) {
  const v = fbm(x / 70, z / 70, 3, 53);
  const mare = smooth01(0.12, 0.2, v);
  const light = smooth01(-0.18, -0.26, v);
  const w = fbm(x / 8, z / 8, 1, 59) * 0.035;
  for (let c = 0; c < 3; c++) {
    let t = C_REG[c];
    t += (C_MARE[c] - t) * mare * 0.75;
    t += (C_REG_LIGHT[c] - t) * light * 0.7;
    out[c] = t * (1 + w);
  }
  return out;
}

/** Terrain mesh: regolith map tinted by vertex colours (craters, rims, rays, ridges). */
export function buildMoonTerrainMesh(track, hf, { map, sunDir }) {
  const { xs, zs, h, nx: NX, nz: NZ, craters } = hf;
  const N = NX * NZ;
  const pos = new Float32Array(N * 3);
  const uv = new Float32Array(N * 2);
  const col = new Float32Array(N * 3);
  const tint = [0, 0, 0];
  const sx = sunDir.x;
  const sz = sunDir.z;
  const sl = Math.hypot(sx, sz) || 1;
  const UVS = 1 / 9;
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
      const kx0 = iz * NX + Math.max(0, ix - 1);
      const kx1 = iz * NX + Math.min(NX - 1, ix + 1);
      const kz0 = Math.max(0, iz - 1) * NX + ix;
      const kz1 = Math.min(NZ - 1, iz + 1) * NX + ix;
      const gx = (h[kx1] - h[kx0]) / (xs[Math.min(NX - 1, ix + 1)] - xs[Math.max(0, ix - 1)]);
      const gz = (h[kz1] - h[kz0]) / (zs[Math.min(NZ - 1, iz + 1)] - zs[Math.max(0, iz - 1)]);
      const slope = Math.sqrt(gx * gx + gz * gz);
      regolithTint(x, z, tint);
      let [r, g, bl] = tint;
      const mix = (c, m) => {
        r += (c[0] - r) * m;
        g += (c[1] - g) * m;
        bl += (c[2] - bl) * m;
      };
      // craters: dark floor, bright rim crest, light ejecta rays
      for (const c of craters) {
        const dx = x - c.x;
        const dz = z - c.z;
        if (Math.abs(dx) > c.r * 2.6 || Math.abs(dz) > c.r * 2.6) continue;
        const d = Math.sqrt(dx * dx + dz * dz);
        const u = d / c.r;
        if (u < 0.9) mix(C_FLOOR, 0.75 * (1 - smooth01(0.6, 0.9, u)));
        // rim crest band; inner wall facing the sun reads bright, the other side darker
        const rim = smooth01(0.82, 0.95, u) * (1 - smooth01(1.05, 1.25, u));
        if (rim > 0) {
          const facing = d > 0 ? -(dx * sx + dz * sz) / (d * sl) : 0;
          mix(facing > 0 ? C_RIM : C_FLOOR, rim * (0.55 + 0.35 * Math.abs(facing)));
        }
        if (c.rays && u > 1.1 && u < 2.6) {
          const a = Math.atan2(dz, dx);
          const ray = Math.pow(Math.max(0, Math.sin(a * 7 + c.x) * Math.sin(a * 3 + c.z)), 3);
          mix(C_REG_LIGHT, ray * 0.7 * (1 - smooth01(1.3, 2.6, u)));
        }
      }
      // the packed "service path" next to the circuit is a touch darker
      const near = 1 - smooth01(14, 26, hf.roadDist[k]);
      mix(C_PATH, near * 0.35);
      // rock on steep slopes, pale tops on the far highlands
      mix(C_ROCK, smooth01(0.55, 0.85, slope) * 0.8);
      mix(C_RIDGE_TOP, smooth01(45, 90, y) * 0.8);
      mix(C_REG_DARK, smooth01(-1, -6, y) * 0.35);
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
      const bq = a + 1;
      const c = a + NX;
      const d = c + 1;
      idx[o++] = a;
      idx[o++] = c;
      idx[o++] = bq;
      idx[o++] = bq;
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
  const mat = makeToonMaterial({ map, vertexColors: true, rim: 0, shared: false, name: 'moon-terrain' });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'terrain';
  mesh.userData.noOutline = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Near-white speckled regolith with little painted pock marks (multiplied by vertex colour). */
export function regolithTexture(aniso) {
  const W = 256;
  const c = makeCanvas(W * 2, W * 2); // painted at 2x: smooth edges, no pixel grain
  const ctx = c.getContext('2d');
  ctx.scale(2, 2);
  const rand = prng(808);
  ctx.fillStyle = '#f4f2fb';
  ctx.fillRect(0, 0, W, W);
  const wrap = (fn) => {
    for (const ox of [-W, 0, W]) for (const oy of [-W, 0, W]) fn(ox, oy);
  };
  for (let i = 0; i < 30; i++) {
    const x = rand() * W;
    const y = rand() * W;
    const r = 10 + rand() * 30;
    const dark = rand() < 0.5;
    wrap((ox, oy) => {
      ctx.beginPath();
      ctx.ellipse(x + ox, y + oy, r, r * (0.6 + rand() * 0.3), rand() * 3, 0, Math.PI * 2);
      ctx.fillStyle = dark ? 'rgba(150,140,190,0.10)' : 'rgba(255,255,255,0.18)';
      ctx.fill();
    });
  }
  // pock marks: dark crescent + light crescent (cartoon mini craters)
  for (let i = 0; i < 55; i++) {
    const x = rand() * W;
    const y = rand() * W;
    const r = 1.8 + rand() * rand() * 7;
    wrap((ox, oy) => {
      ctx.beginPath();
      ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(150,140,190,0.28)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x + ox + r * 0.18, y + oy + r * 0.18, r * 0.8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(120,110,165,0.3)';
      ctx.fill();
      ctx.lineWidth = Math.max(1, r * 0.25);
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.arc(x + ox, y + oy, r, Math.PI * 0.05, Math.PI * 0.95);
      ctx.stroke();
    });
  }
  // a few soft grit dots (round, low contrast: the old 1-px speckle shimmered into noise)
  for (let i = 0; i < 160; i++) {
    const x = rand() * W;
    const y = rand() * W;
    ctx.fillStyle = rand() < 0.5 ? 'rgba(255,255,255,0.3)' : 'rgba(130,120,170,0.22)';
    ctx.beginPath();
    ctx.arc(x, y, 0.9 + rand() * 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvasTexture(c, { aniso });
}

/** 2x2 atlas of painted crater decals (dark bowl, inner shadow crescent, bright rim, rays). */
function craterAtlas() {
  const W = 512;
  const c = makeCanvas(W, W);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, W);
  const rand = prng(4545);
  for (let v = 0; v < 4; v++) {
    const cx = (v % 2) * 256 + 128;
    const cy = Math.floor(v / 2) * 256 + 128;
    const R = 78;
    if (v === 3) {
      // ray splash
      for (let k = 0; k < 9; k++) {
        const a = rand() * Math.PI * 2;
        const l = R * (1.2 + rand() * 0.4);
        ctx.strokeStyle = 'rgba(240,236,255,0.55)';
        ctx.lineWidth = 6 + rand() * 6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
        ctx.lineTo(cx + Math.cos(a) * l, cy + Math.sin(a) * l);
        ctx.stroke();
      }
    }
    // outer soft ejecta ring
    const g = ctx.createRadialGradient(cx, cy, R * 0.9, cx, cy, R * 1.5);
    g.addColorStop(0, 'rgba(225,220,240,0.7)');
    g.addColorStop(1, 'rgba(225,220,240,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.5, 0, Math.PI * 2);
    ctx.fill();
    // rim
    ctx.fillStyle = '#e4e0f2';
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    // bowl
    ctx.fillStyle = '#8580a6';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.82, 0, Math.PI * 2);
    ctx.fill();
    // inner shadow crescent
    ctx.fillStyle = '#5f5a84';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.82, 0, Math.PI * 2);
    ctx.arc(cx + R * 0.22, cy + R * 0.2, R * 0.72, 0, Math.PI * 2, true);
    ctx.fill('evenodd');
    // floor highlight + ink rim line
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath();
    ctx.arc(cx + R * 0.2, cy + R * 0.22, R * 0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(60,50,100,0.55)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.83, 0, Math.PI * 2);
    ctx.stroke();
    if (v === 1) {
      // a baby crater inside the big one
      ctx.fillStyle = '#e4e0f2';
      ctx.beginPath();
      ctx.arc(cx - R * 0.3, cy - R * 0.25, R * 0.25, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#7a7598';
      ctx.beginPath();
      ctx.arc(cx - R * 0.3, cy - R * 0.25, R * 0.19, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const t = canvasTexture(c, { repeat: false });
  return t;
}

/** Terrain-conforming crater decals: one mesh, one transparent toon material. */
export function buildCraterDecals(decals, heightAt, { count = decals.length } = {}) {
  const tex = craterAtlas();
  const G = 4; // grid cells per decal side
  const pos = [];
  const uv = [];
  const idx = [];
  let base = 0;
  for (const d of decals.slice(0, count)) {
    const half = d.r * 1.55;
    const u0 = (d.v % 2) * 0.5;
    const v0 = 0.5 - Math.floor(d.v / 2) * 0.5; // flipY: row 0 is the top half
    const ca = Math.cos(d.rot);
    const sa = Math.sin(d.rot);
    for (let j = 0; j <= G; j++) {
      for (let i = 0; i <= G; i++) {
        const lx = (i / G - 0.5) * 2 * half;
        const lz = (j / G - 0.5) * 2 * half;
        const x = d.x + lx * ca - lz * sa;
        const z = d.z + lx * sa + lz * ca;
        pos.push(x, heightAt(x, z) + 0.06, z);
        uv.push(u0 + (i / G) * 0.5, v0 + (1 - j / G) * 0.5);
      }
    }
    for (let j = 0; j < G; j++) {
      for (let i = 0; i < G; i++) {
        const a = base + j * (G + 1) + i;
        const b = a + 1;
        const c = a + G + 1;
        const e = c + 1;
        idx.push(a, c, b, b, c, e);
      }
    }
    base += (G + 1) * (G + 1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(base > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = makeToonMaterial({ map: tex, transparent: true, rim: 0, shared: false, name: 'crater-decals' });
  mat.depthWrite = false;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -4;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'crater-decals';
  mesh.userData.noOutline = true;
  mesh.renderOrder = 1;
  return mesh;
}

/** Rover tyre-tread texture: two chevron treads across u (transparent elsewhere), v along. */
function treadTexture() {
  const W = 128;
  const H = 128;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  for (const x0 of [6, W - 6 - 34]) {
    ctx.fillStyle = 'rgba(112,104,150,0.55)';
    ctx.fillRect(x0, 0, 34, H);
    ctx.fillStyle = 'rgba(84,76,124,0.7)';
    for (let y = 0; y < H; y += 32) {
      ctx.beginPath();
      ctx.moveTo(x0 + 3, y + 4);
      ctx.lineTo(x0 + 17, y + 14);
      ctx.lineTo(x0 + 31, y + 4);
      ctx.lineTo(x0 + 31, y + 14);
      ctx.lineTo(x0 + 17, y + 24);
      ctx.lineTo(x0 + 3, y + 14);
      ctx.closePath();
      ctx.fill();
    }
    // bright pushed-up regolith lips
    ctx.fillStyle = 'rgba(244,240,255,0.6)';
    ctx.fillRect(x0 - 4, 0, 4, H);
    ctx.fillRect(x0 + 34, 0, 4, H);
  }
  return canvasTexture(c, { repeat: true, aniso: 4 });
}

/**
 * Meandering rover / kart tyre tracks on the regolith beside the circuit (painted strips that
 * follow the ground, one mesh). Each trail starts near the wall line, wanders off and back.
 */
export function buildTyreTracks(track, heightAt, { count = 26, flats = [] } = {}) {
  const rand = prng(9191);
  const clr = roadEdgeClearance(track);
  const pos = [];
  const uv = [];
  const idx = [];
  let base = 0;
  const HW = 0.85; // half width (two treads)
  for (let t = 0; t < count; t++) {
    const i0 = Math.floor(rand() * track.n);
    const side = rand() < 0.5 ? -1 : 1;
    // a kart that ran wide: the trail leaves the kerb, wanders over the run-off and beyond
    let off = track.pw[i0] + KERB_WIDTH + 1.6 + rand() * (track.pr[i0] + 4);
    let x = track.px[i0] + track.nx[i0] * off * side;
    let z = track.pz[i0] + track.nz[i0] * off * side;
    let h = Math.atan2(track.tz[i0], track.tx[i0]) + side * (0.25 + rand() * 0.5) * (rand() < 0.5 ? 1 : -1);
    const len = 30 + rand() * 60;
    const turn = (rand() - 0.5) * 0.06;
    const pts = [];
    for (let d = 0; d <= len; d += 2) {
      if (clr(x, z) < 1.2 || flats.some((f) => Math.hypot(x - f.x, z - f.z) < f.r + 2)) break;
      pts.push([x, z, h]);
      h += turn + Math.sin(d * 0.08 + t) * 0.02;
      x += Math.cos(h) * 2;
      z += Math.sin(h) * 2;
    }
    if (pts.length < 6) continue;
    pts.forEach(([px, pz, ph], k) => {
      const nx = -Math.sin(ph);
      const nz = Math.cos(ph);
      for (const s of [-1, 1]) {
        const vx = px + nx * HW * s;
        const vz = pz + nz * HW * s;
        pos.push(vx, heightAt(vx, vz) + 0.05, vz);
        uv.push(s < 0 ? 0 : 1, k * 2 / 1.6);
      }
      if (k > 0) {
        const a = base + (k - 1) * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    });
    base += pts.length * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = makeToonMaterial({ map: treadTexture(), transparent: true, rim: 0, shared: false, name: 'tyre-tracks' });
  mat.depthWrite = false;
  mat.side = THREE.DoubleSide;
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -2;
  mat.polygonOffsetUnits = -4;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'tyre-tracks';
  mesh.userData.noOutline = true;
  mesh.renderOrder = 1;
  return mesh;
}
