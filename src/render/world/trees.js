// Pine forest via InstancedMesh: 3 detailed variants near the camera + 1 cheap far LOD,
// re-bucketed by distance and frustum every few frames. Rocks are a static InstancedMesh.
import * as THREE from 'three';
import { KERB_WIDTH, nearestSample } from '../../sim/track.js';
import { prng, fbm } from './noise.js';

function coneInto(pos, col, y0, h, r, seg, cBottom, cTop, rot = 0) {
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2 + rot;
    const a1 = ((k + 1) / seg) * Math.PI * 2 + rot;
    const p0 = [Math.cos(a0) * r, y0, Math.sin(a0) * r];
    const p1 = [Math.cos(a1) * r, y0, Math.sin(a1) * r];
    const t = [0, y0 + h, 0];
    pos.push(...p0, ...t, ...p1);
    col.push(...cBottom, ...cTop, ...cBottom);
    // underside (seen from below on slopes)
    pos.push(...p0, ...p1, 0, y0 + h * 0.15, 0);
    col.push(...cBottom.map((v) => v * 0.6), ...cBottom.map((v) => v * 0.6), ...cBottom.map((v) => v * 0.5));
  }
}
function trunkInto(pos, col, h, r, c) {
  const seg = 5;
  for (let k = 0; k < seg; k++) {
    const a0 = (k / seg) * Math.PI * 2;
    const a1 = ((k + 1) / seg) * Math.PI * 2;
    const p0 = [Math.cos(a0) * r, -0.3, Math.sin(a0) * r];
    const p1 = [Math.cos(a1) * r, -0.3, Math.sin(a1) * r];
    const q0 = [p0[0] * 0.7, h, p0[2] * 0.7];
    const q1 = [p1[0] * 0.7, h, p1[2] * 0.7];
    pos.push(...p0, ...q0, ...q1, ...p0, ...q1, ...p1);
    for (let i = 0; i < 6; i++) col.push(...c);
  }
}
function geo(pos, col) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/** Tree variants, ~1 unit = 1 m at scale 1. */
export function treeGeometries() {
  const bark = [0.32, 0.22, 0.14];
  const variants = [];
  // 0: tall Caucasian spruce (narrow, many tiers)
  {
    const pos = [];
    const col = [];
    trunkInto(pos, col, 2.2, 0.28, bark);
    const tiers = [[1.4, 4.2, 2.5], [3.4, 3.8, 2.0], [5.3, 3.4, 1.55], [7.1, 3.0, 1.1], [8.7, 2.6, 0.7]];
    tiers.forEach(([y, h, r], i) => coneInto(pos, col, y, h, r, 7, [0.1, 0.22 + i * 0.01, 0.12], [0.2, 0.36, 0.2], i * 0.5));
    variants.push(geo(pos, col));
  }
  // 1: fir (wider, 3 tiers)
  {
    const pos = [];
    const col = [];
    trunkInto(pos, col, 1.6, 0.3, bark);
    const tiers = [[1.0, 4.0, 3.0], [3.0, 3.6, 2.3], [4.9, 3.2, 1.5]];
    tiers.forEach(([y, h, r], i) => coneInto(pos, col, y, h, r, 8, [0.12, 0.26, 0.13], [0.24, 0.42, 0.22], i * 0.4));
    variants.push(geo(pos, col));
  }
  // 2: young pine (light green, 2 tiers)
  {
    const pos = [];
    const col = [];
    trunkInto(pos, col, 1.6, 0.18, bark);
    const tiers = [[0.9, 3.2, 1.9], [2.6, 2.8, 1.3]];
    tiers.forEach(([y, h, r], i) => coneInto(pos, col, y, h, r, 6, [0.2, 0.36, 0.16], [0.36, 0.52, 0.26], i * 0.7));
    variants.push(geo(pos, col));
  }
  // far LOD: single cone
  const pos = [];
  const col = [];
  coneInto(pos, col, 0.4, 9.6, 2.3, 5, [0.11, 0.22, 0.12], [0.2, 0.34, 0.19]);
  const far = geo(pos, col);
  const heights = [11.3, 8.1, 5.4];
  return { variants, far, heights };
}

/**
 * Scatter tree positions over scenery.trees zones, keeping the road + run-off, water,
 * paddock and stream clear. Returns arrays of {x, y, z, s (scale), rot, v (variant), tint}.
 */
export function scatterTrees(track, heightAt, { extraFar = true } = {}) {
  const sc = track.scenery || {};
  const rand = prng(20240611);
  const out = [];
  const lake = sc.lake;
  const st = sc.stream;
  const pad = sc.paddock;
  const clear = (x, z, r) => {
    const j = nearestSample(track, -1, x, z);
    const d = Math.hypot(x - track.px[j], z - track.pz[j]);
    if (d < track.pw[j] + KERB_WIDTH + track.pr[j] + r + 3) return false;
    if (lake && Math.hypot((x - lake.cx) / (lake.rx + 6), (z - lake.cz) / (lake.rz + 6)) < 1.05) return false;
    if (st?.pond && Math.hypot(x - st.pond.x, z - st.pond.z) < st.pond.r + 5) return false;
    if (st?.points) {
      for (let k = 0; k < st.points.length - 1; k++) {
        const a = st.points[k];
        const b = st.points[k + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        let t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz);
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < (st.width || 6) / 2 + 5) return false;
      }
    }
    if (pad && Math.abs(x - pad.x) < pad.w / 2 + 12 && Math.abs(z - pad.z) < pad.d / 2 + 22) return false;
    return true;
  };
  for (const zone of sc.trees || []) {
    const target = Math.round(zone.density * Math.PI * zone.r * zone.r);
    let placed = 0;
    for (let tries = 0; tries < target * 4 && placed < target; tries++) {
      const a = rand() * Math.PI * 2;
      const rr = Math.sqrt(rand()) * zone.r;
      const x = zone.x + Math.cos(a) * rr;
      const z = zone.z + Math.sin(a) * rr;
      // clumping: thin out where the noise is low, denser at the zone centre
      const clump = fbm(x / 35, z / 35, 2, 9) * 0.5 + 0.5;
      if (rand() > clump * 1.35 * (1.15 - (rr / zone.r) * 0.5)) continue;
      if (!clear(x, z, 2)) continue;
      const v = rand() < 0.5 ? 0 : rand() < 0.6 ? 1 : 2;
      const s = 0.75 + rand() * 0.6;
      out.push({ x, z, y: heightAt(x, z), s, sy: s * (0.9 + rand() * 0.25), rot: rand() * Math.PI * 2, v, tint: 0.82 + rand() * 0.3, far: false });
      placed++;
    }
  }
  if (extraFar) {
    // forest band on the foothills (only ever drawn with the far LOD)
    const b = sc.bounds || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    for (let k = 0; k < 900; k++) {
      const a = rand() * Math.PI * 2;
      const d = 470 + rand() * 330;
      const x = cx + Math.cos(a) * d * 1.1;
      const z = cz + Math.sin(a) * d;
      if (fbm(x / 80, z / 80, 2, 4) < -0.1) continue;
      if (lake && Math.hypot((x - lake.cx) / (lake.rx + 10), (z - lake.cz) / (lake.rz + 10)) < 1.05) continue;
      const s = 0.9 + rand() * 0.7;
      out.push({ x, z, y: heightAt(x, z), s, sy: s, rot: rand() * Math.PI * 2, v: 0, tint: 0.8 + rand() * 0.25, far: true });
    }
  }
  return out;
}

const QUALITY = {
  low: { frac: 0.45, near: 70, max: 380 },
  medium: { frac: 0.75, near: 120, max: 520 },
  high: { frac: 1, near: 180, max: 700 },
};

export function createForest(track, heightAt, quality = 'medium') {
  const { variants, far, heights } = treeGeometries();
  const all = scatterTrees(track, heightAt);
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const group = new THREE.Group();
  group.name = 'forest';
  const cap = all.length;
  const nearMeshes = variants.map((g) => {
    const m = new THREE.InstancedMesh(g, mat, cap);
    m.frustumCulled = false;
    m.count = 0;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    group.add(m);
    return m;
  });
  const farMesh = new THREE.InstancedMesh(far, mat, cap);
  farMesh.frustumCulled = false;
  farMesh.count = 0;
  farMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  farMesh.setColorAt(0, new THREE.Color(1, 1, 1));
  group.add(farMesh);

  // precomputed per-tree matrices (column-major) and colours
  const mats = new Float32Array(cap * 16);
  const cols = new Float32Array(cap * 3);
  const rad = new Float32Array(cap);
  const keep = new Uint8Array(cap);
  all.forEach((t, k) => {
    const c = Math.cos(t.rot) * t.s;
    const s = Math.sin(t.rot) * t.s;
    const o = k * 16;
    mats.set([c, 0, -s, 0, 0, t.sy, 0, 0, s, 0, c, 0, t.x, t.y, t.z, 1], o);
    cols[k * 3] = t.tint * 0.95;
    cols[k * 3 + 1] = t.tint;
    cols[k * 3 + 2] = t.tint * 0.9;
    rad[k] = heights[t.v] * t.sy;
  });

  let q = QUALITY[quality] || QUALITY.medium;
  const applyQuality = () => {
    // deterministic thinning: keep a stable subset (by hash of index)
    for (let k = 0; k < cap; k++) {
      const h = ((Math.imul(k + 1, 2654435761) >>> 0) % 1000) / 1000;
      keep[k] = h < q.frac || (all[k].far && h < Math.min(1, q.frac + 0.2)) ? 1 : 0;
    }
  };
  applyQuality();

  const frustum = new THREE.Frustum();
  const pm = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const last = new THREE.Vector3(1e9, 0, 0);
  const lastDir = new THREE.Vector3();
  const dir = new THREE.Vector3();
  let frames = 0;

  function update(camera, force = false) {
    frames++;
    camera.getWorldDirection(dir);
    const moved = last.distanceToSquared(camera.position) > 4 || dir.dot(lastDir) < 0.9985;
    if (!force && !moved && frames % 15 !== 0) return;
    if (!force && frames % 2 !== 0 && !moved) return;
    last.copy(camera.position);
    lastDir.copy(dir);
    camera.updateMatrixWorld();
    pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(pm);
    const cx = camera.position.x;
    const cz = camera.position.z;
    const near2 = q.near * q.near;
    const max2 = q.max * q.max;
    const counts = [0, 0, 0];
    let farCount = 0;
    const nm = nearMeshes.map((m) => m.instanceMatrix.array);
    const nc = nearMeshes.map((m) => m.instanceColor.array);
    const fm = farMesh.instanceMatrix.array;
    const fc = farMesh.instanceColor.array;
    for (let k = 0; k < cap; k++) {
      if (!keep[k]) continue;
      const t = all[k];
      const dx = t.x - cx;
      const dz = t.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > max2 && !t.far) continue;
      sphere.center.set(t.x, t.y + rad[k] * 0.5, t.z);
      sphere.radius = rad[k] * 0.6 + 6;
      if (!frustum.intersectsSphere(sphere)) continue;
      if (d2 < near2 && !t.far) {
        const v = t.v;
        const i = counts[v]++;
        nm[v].set(mats.subarray(k * 16, k * 16 + 16), i * 16);
        nc[v].set(cols.subarray(k * 3, k * 3 + 3), i * 3);
      } else {
        const i = farCount++;
        fm.set(mats.subarray(k * 16, k * 16 + 16), i * 16);
        fc.set(cols.subarray(k * 3, k * 3 + 3), i * 3);
        // far cone height is ~10 m: rescale to match the variant height
        const f = heights[t.v] / 10;
        fm[i * 16 + 5] *= f;
        fm[i * 16] *= Math.sqrt(f);
        fm[i * 16 + 2] *= Math.sqrt(f);
        fm[i * 16 + 8] *= Math.sqrt(f);
        fm[i * 16 + 10] *= Math.sqrt(f);
      }
    }
    nearMeshes.forEach((m, v) => {
      m.count = counts[v];
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
    });
    farMesh.count = farCount;
    farMesh.instanceMatrix.needsUpdate = true;
    farMesh.instanceColor.needsUpdate = true;
  }

  function setQuality(level) {
    q = QUALITY[level] || QUALITY.medium;
    applyQuality();
    last.set(1e9, 0, 0);
  }

  return {
    group,
    update,
    setQuality,
    count: all.length,
    trees: all,
    stats: () => ({ near: nearMeshes.map((m) => m.count), far: farMesh.count }),
  };
}

/** Scattered boulders: lake shore, stream banks and forest floor. One InstancedMesh. */
export function createRocks(track, heightAt, trees) {
  const sc = track.scenery || {};
  const rand = prng(777);
  const base = new THREE.IcosahedronGeometry(1, 0);
  const p = base.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const f = 0.75 + ((Math.imul(i + 3, 2246822519) >>> 0) % 1000) / 2000;
    p.setXYZ(i, p.getX(i) * f, p.getY(i) * f * 0.7, p.getZ(i) * f);
  }
  const geo = base.index ? base.toNonIndexed() : base;
  geo.computeVertexNormals();
  const spots = [];
  const ok = (x, z, r) => {
    const j = nearestSample(track, -1, x, z);
    const d = Math.hypot(x - track.px[j], z - track.pz[j]);
    return d > track.pw[j] + KERB_WIDTH + track.pr[j] + r + 1;
  };
  const lake = sc.lake;
  if (lake) {
    for (let k = 0; k < 160; k++) {
      const a = rand() * Math.PI * 2;
      const e = 0.97 + rand() * 0.14;
      const x = lake.cx + Math.cos(a) * lake.rx * e;
      const z = lake.cz + Math.sin(a) * lake.rz * e;
      const s = 0.4 + rand() * rand() * 2.4;
      if (ok(x, z, s)) spots.push([x, z, s]);
    }
  }
  const st = sc.stream;
  if (st?.points) {
    for (let k = 0; k < 70; k++) {
      const seg = Math.floor(rand() * (st.points.length - 1));
      const a = st.points[seg];
      const b = st.points[seg + 1];
      const t = rand();
      const side = rand() < 0.5 ? -1 : 1;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const l = Math.hypot(dx, dz);
      const off = ((st.width || 6) / 2 + 1 + rand() * 4) * side;
      const x = a.x + dx * t + (-dz / l) * off;
      const z = a.z + dz * t + (dx / l) * off;
      const s = 0.3 + rand() * 1.2;
      if (ok(x, z, s)) spots.push([x, z, s]);
    }
  }
  for (let k = 0; k < 90 && trees.length; k++) {
    const t = trees[Math.floor(rand() * trees.length)];
    if (t.far) continue;
    const x = t.x + (rand() - 0.5) * 10;
    const z = t.z + (rand() - 0.5) * 10;
    const s = 0.3 + rand() * 1.4;
    if (ok(x, z, s)) spots.push([x, z, s]);
  }
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
  const m4 = new THREE.Matrix4();
  const qt = new THREE.Quaternion();
  const e = new THREE.Euler();
  const c = new THREE.Color();
  spots.forEach(([x, z, s], i) => {
    e.set((rand() - 0.5) * 0.5, rand() * Math.PI * 2, (rand() - 0.5) * 0.5);
    qt.setFromEuler(e);
    m4.compose(new THREE.Vector3(x, heightAt(x, z) + s * 0.15, z), qt, new THREE.Vector3(s * (0.8 + rand() * 0.6), s, s * (0.8 + rand() * 0.6)));
    mesh.setMatrixAt(i, m4);
    const g = 0.42 + rand() * 0.2;
    c.setRGB(g, g * 0.98, g * 0.95);
    mesh.setColorAt(i, c);
  });
  mesh.count = spots.length;
  mesh.name = 'rocks';
  mesh.computeBoundingSphere?.();
  return mesh;
}
