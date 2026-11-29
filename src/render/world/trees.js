// Cartoon forest via InstancedMesh: cone pines, lollipop trees and round puffy deciduous
// trees (3 near variants with ink outlines + 1 cheap far LOD), colour-varied per instance
// (greens, teal, autumn orange, blossom pink), gently swaying in the vertex shader.
// Re-bucketed by distance and frustum every few frames. Rocks: one outlined InstancedMesh.
import * as THREE from 'three';
import { KERB_WIDTH, nearestSample } from '../../sim/track.js';
import { prng, fbm } from './noise.js';
import { makeToonMaterial, addOutline, themePalette } from '../toon.js';
import { PartBuilder, PRIM, worldTime, makeAnimatedToon, addAnimatedOutline } from './toonfx.js';

const PAL = themePalette('lake');

// sway: tops move, trunks stay planted; phase from the instance position
const SWAY_PARS = 'attribute float aFoliage;\nuniform float uWorldTime;\n';
const SWAY_CHUNK = /* glsl */ `
  {
  #ifdef USE_INSTANCING
    vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
  #else
    vec2 ip = vec2(0.0);
  #endif
    float hgt = max(0.0, position.y - 1.2);
    float sw = hgt * 0.022 * (sin(uWorldTime * 1.6 + ip.x * 0.11 + ip.y * 0.07) + 0.35 * sin(uWorldTime * 3.3 + ip.y * 0.21));
    transformed.x += sw;
    transformed.z += sw * 0.6;
    transformed.y += hgt * 0.006 * sin(uWorldTime * 2.1 + ip.x * 0.3); // squashy breathing
  }
`;
// instance colour tints only the foliage (aFoliage = 1), trunks keep their brown
const FOLIAGE_COLOR = /* glsl */ `
  #if defined( USE_INSTANCING_COLOR ) && defined( USE_COLOR )
    vColor.xyz = color.xyz * mix(vec3(1.0), instanceColor.xyz, aFoliage);
  #endif
`;

function finish(pb) {
  const g = pb.build();
  // aAnim.x carries the foliage flag (PartBuilder anim[0])
  const an = g.getAttribute('aAnim');
  const fol = new Float32Array(an.count);
  for (let i = 0; i < an.count; i++) fol[i] = an.getX(i);
  g.deleteAttribute('aAnim');
  g.setAttribute('aFoliage', new THREE.BufferAttribute(fol, 1));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

const TRUNK = new THREE.Color(PAL.trunk).getHex();
const FOL = [1, 0, 0, 0];
const BARK = [0, 0, 0, 0];
// foliage: white-ish (tinted per instance) with a darker underside for fake AO
const folShade = (cy, r) => (x, y) => 0.72 + 0.28 * Math.min(1, Math.max(0, (y - (cy - r)) / (1.4 * r)));

/** Tree variants, ~1 unit = 1 m at scale 1. Returns {variants[3], far, heights[3]}. */
export function treeGeometries() {
  const variants = [];
  // 0: cone pine: three fat stacked cones with a little tip ball
  {
    const pb = new PartBuilder();
    pb.add(PRIM.cylLo, { pos: [0, 0.6, 0], scale: [0.32, 1.6, 0.32], color: TRUNK, anim: BARK });
    const tiers = [[1.3, 3.4, 2.5], [3.3, 3.0, 1.95], [5.0, 2.6, 1.35]];
    for (const [y, h, r] of tiers) pb.add(PRIM.cone, { pos: [0, y + h / 2, 0], scale: [r, h, r], color: 0xffffff, anim: FOL, shade: folShade(y + h / 2, h / 2) });
    pb.add(PRIM.sphereLo, { pos: [0, 7.7, 0], scale: 0.35, color: 0xffffff, anim: FOL });
    variants.push(finish(pb));
  }
  // 1: lollipop: slim trunk + one big ball (with a smaller side ball for a fun silhouette)
  {
    const pb = new PartBuilder();
    pb.add(PRIM.cylLo, { pos: [0, 1.4, 0], scale: [0.22, 3.0, 0.22], color: TRUNK, anim: BARK });
    pb.add(PRIM.sphere, { pos: [0, 4.4, 0], scale: [1.9, 2.1, 1.9], color: 0xffffff, anim: FOL, shade: folShade(4.4, 2.1) });
    pb.add(PRIM.sphereLo, { pos: [1.2, 3.6, 0.6], scale: 0.9, color: 0xffffff, anim: FOL, shade: folShade(3.6, 0.9) });
    variants.push(finish(pb));
  }
  // 2: round deciduous: cluster of puffs on a short sturdy trunk
  {
    const pb = new PartBuilder();
    pb.add(PRIM.cylLo, { pos: [0, 1.0, 0], scale: [0.35, 2.2, 0.35], color: TRUNK, anim: BARK });
    const puffs = [[0, 3.6, 0, 2.0], [1.4, 3.0, 0.4, 1.4], [-1.2, 3.1, -0.5, 1.5], [0.2, 2.9, -1.3, 1.3], [-0.3, 4.9, 0.3, 1.3]];
    for (const [x, y, z, r] of puffs) pb.add(PRIM.sphereLo, { pos: [x, y, z], scale: r, color: 0xffffff, anim: FOL, shade: folShade(y, r) });
    variants.push(finish(pb));
  }
  // far LOD: one teardrop blob on a stub
  const pb = new PartBuilder();
  pb.add(PRIM.cylLo, { pos: [0, 0.8, 0], scale: [0.4, 1.6, 0.4], color: TRUNK, anim: BARK });
  pb.add(PRIM.cone, { pos: [0, 5.4, 0], scale: [2.3, 7.6, 2.3], color: 0xffffff, anim: FOL, shade: folShade(5.4, 3.8) });
  const far = finish(pb);
  const heights = variants.map((g) => g.boundingBox.max.y);
  return { variants, far, heights, farHeight: far.boundingBox.max.y };
}

const COLORS = [
  // per variant: [hex, weight]
  [[PAL.treeA, 5], ['#23a05e', 3], ['#1f9a7a', 2], ['#3cbf5a', 2]],
  [[PAL.treeB, 4], [PAL.treeC, 2], ['#ff7aa8', 1.5], ['#ffd21f', 1], ['#ff6b4a', 1], [PAL.grass, 2]],
  [[PAL.treeA, 3], [PAL.treeB, 3], ['#a6e04a', 2], [PAL.treeC, 1.5], ['#ff9f3b', 0.8]],
];
function pickColor(v, r) {
  const list = COLORS[v];
  let total = 0;
  for (const [, w] of list) total += w;
  let x = r * total;
  for (const [h, w] of list) {
    x -= w;
    if (x <= 0) return h;
  }
  return list[0][0];
}

/**
 * Scatter tree positions over scenery.trees zones, keeping the road + run-off, water,
 * paddock and stream clear. Returns arrays of {x, y, z, s (scale), rot, v (variant), tint}.
 */
export function scatterTrees(track, heightAt, { extraFar = true, exclude = [] } = {}) {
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
    for (const ex of exclude) if (Math.hypot(x - ex.x, z - ex.z) < ex.r + r) return false;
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
      const rv = rand();
      const v = rv < 0.42 ? 0 : rv < 0.7 ? 1 : 2;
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
  low: { frac: 0.45, near: 70, max: 380, outline: 0 },
  medium: { frac: 0.75, near: 110, max: 520, outline: 0.09 },
  high: { frac: 1, near: 160, max: 700, outline: 0.09 },
};

export function createForest(track, heightAt, quality = 'medium', { exclude = [] } = {}) {
  const { variants, far, heights, farHeight } = treeGeometries();
  const all = scatterTrees(track, heightAt, { exclude });
  const uniforms = { uWorldTime: worldTime };
  const mat = makeAnimatedToon({
    vertexColors: true, rim: 0.3, key: 'tree', pars: SWAY_PARS, chunk: SWAY_CHUNK, colorChunk: FOLIAGE_COLOR, uniforms, name: 'trees',
  });
  const group = new THREE.Group();
  group.name = 'forest';
  const cap = all.length;
  const nearMeshes = variants.map((g, v) => {
    const m = new THREE.InstancedMesh(g, mat, cap);
    m.name = `trees-${v}`;
    m.frustumCulled = false;
    m.count = 0;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.setColorAt(0, new THREE.Color(1, 1, 1));
    m.instanceColor.setUsage(THREE.DynamicDrawUsage);
    group.add(m);
    return m;
  });
  const farMesh = new THREE.InstancedMesh(far, mat, cap);
  farMesh.name = 'trees-far';
  farMesh.frustumCulled = false;
  farMesh.count = 0;
  farMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  farMesh.setColorAt(0, new THREE.Color(1, 1, 1));
  group.add(farMesh);

  let q = QUALITY[quality] || QUALITY.medium;
  let hulls = [];
  const setOutlines = (thickness) => {
    for (const h of hulls) h.parent?.remove(h);
    hulls = [];
    if (!(thickness > 0)) return;
    for (const m of nearMeshes) {
      const h = addAnimatedOutline(m, { thickness, pars: SWAY_PARS, chunk: SWAY_CHUNK, uniforms, key: 'tree' });
      if (h) hulls.push(h);
    }
  };
  setOutlines(q.outline);

  // precomputed per-tree matrices (column-major) and colours
  const mats = new Float32Array(cap * 16);
  const cols = new Float32Array(cap * 3);
  const rad = new Float32Array(cap);
  const keep = new Uint8Array(cap);
  const rc = prng(5150);
  const col = new THREE.Color();
  all.forEach((t, k) => {
    const c = Math.cos(t.rot) * t.s;
    const s = Math.sin(t.rot) * t.s;
    const o = k * 16;
    mats.set([c, 0, -s, 0, 0, t.sy, 0, 0, s, 0, c, 0, t.x, t.y, t.z, 1], o);
    col.set(pickColor(t.v, rc())).multiplyScalar(t.tint);
    cols[k * 3] = col.r;
    cols[k * 3 + 1] = col.g;
    cols[k * 3 + 2] = col.b;
    rad[k] = heights[t.v] * t.sy;
  });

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

  function copyN(dst, d, src, o, n) {
    for (let j = 0; j < n; j++) dst[d + j] = src[o + j];
  }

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
        // plain copies: a subarray view per tree allocated hundreds of objects per update
        copyN(nm[v], i * 16, mats, k * 16, 16);
        copyN(nc[v], i * 3, cols, k * 3, 3);
      } else {
        const i = farCount++;
        copyN(fm, i * 16, mats, k * 16, 16);
        copyN(fc, i * 3, cols, k * 3, 3);
        // far blob: rescale to match the variant height
        const f = heights[t.v] / farHeight;
        const w = Math.sqrt(f) * (t.v === 0 ? 0.9 : 1.15);
        fm[i * 16 + 5] *= f;
        fm[i * 16] *= w;
        fm[i * 16 + 2] *= w;
        fm[i * 16 + 8] *= w;
        fm[i * 16 + 10] *= w;
      }
    }
    nearMeshes.forEach((m, v) => {
      m.count = counts[v];
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
    });
    for (const h of hulls) h.count = h.parent.count;
    farMesh.count = farCount;
    farMesh.instanceMatrix.needsUpdate = true;
    farMesh.instanceColor.needsUpdate = true;
  }

  function setQuality(level) {
    q = QUALITY[level] || QUALITY.medium;
    applyQuality();
    setOutlines(q.outline);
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

/** Chunky cartoon boulders: lake shore, stream banks and forest floor. One InstancedMesh. */
export function createRocks(track, heightAt, trees, { outline = 0.06 } = {}) {
  const sc = track.scenery || {};
  const rand = prng(777);
  const base = new THREE.IcosahedronGeometry(1, 0);
  const p = base.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const f = 0.8 + ((Math.imul(i + 3, 2246822519) >>> 0) % 1000) / 3000;
    p.setXYZ(i, p.getX(i) * f, Math.max(-0.35, p.getY(i)) * f * 0.75, p.getZ(i) * f);
  }
  const geo = base.index ? base.toNonIndexed() : base;
  geo.deleteAttribute('uv');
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
  const mat = makeToonMaterial({ color: 0xffffff, rim: 0.25, shared: false, name: 'rocks' });
  mat.flatShading = true;
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
  const m4 = new THREE.Matrix4();
  const qt = new THREE.Quaternion();
  const e = new THREE.Euler();
  const c = new THREE.Color();
  const tones = ['#9a8f86', '#a99fc4', '#b7a58f', '#8f97b8', '#c2b6a6'];
  spots.forEach(([x, z, s], i) => {
    e.set((rand() - 0.5) * 0.4, rand() * Math.PI * 2, (rand() - 0.5) * 0.4);
    qt.setFromEuler(e);
    m4.compose(new THREE.Vector3(x, heightAt(x, z) + s * 0.1, z), qt, new THREE.Vector3(s * (0.9 + rand() * 0.5), s * (0.8 + rand() * 0.4), s * (0.9 + rand() * 0.5)));
    mesh.setMatrixAt(i, m4);
    c.set(tones[Math.floor(rand() * tones.length)]).multiplyScalar(0.9 + rand() * 0.2);
    mesh.setColorAt(i, c);
  });
  mesh.count = spots.length;
  mesh.name = 'rocks';
  mesh.computeBoundingSphere?.();
  if (outline > 0) addOutline(mesh, { thickness: outline });
  return mesh;
}
