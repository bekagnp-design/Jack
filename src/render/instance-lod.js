// Per-frame culling for the big static meshes of a world, and "near only" outlines.
//
//   const lod = createInstanceLod(root, {minCount?, outlinePx?, cell?})
//   lod.update(camera, farDistance?)   call right before renderer.render (no allocations)
//   lod.stats() -> {meshes, merged, instances, drawn, outlined, cells, cellsDrawn}
//   lod.dispose()                      restores every mesh to its full geometry / instance set
//
// Why: three.js frustum-culls a mesh by ONE bounding sphere. A tyre wall that runs round the
// whole circuit (an InstancedMesh), or the one merged "props" mesh of a theme, is therefore
// always drawn in full -- and so is its inverted-hull outline -- even though most of it is
// behind the camera.
//
// 1. Static InstancedMeshes (tyres, rails, crowds, flowers, rocks): every frame the instances
//    inside a (widened) view cone and the fog distance are packed to the front of the mesh's
//    own instance buffers (original order kept, so shaders that hash instanceMatrix look the
//    same) and mesh.count is set.
// 2. Big merged Meshes (props, terrain, mountains, sidewalks): their triangles are sorted
//    once into ground cells (~`cell` m); the index buffer then holds only the cells in view
//    (rewritten only when that set changes) via drawRange.
// Outline hulls of both get their own instance buffer / index holding only what is near the
// camera: a 0.03-0.06 m ink line is under ~1/3 px further away, so far hulls only cost
// vertex work. Vertex-shader animation (aAnim bob / wave / sway) is added to the bounds.
//
// Per-mesh options (userData): lodFar = {geometry, distance} draws instances past `distance`
// with a cheaper geometry (same material, +1 draw call); lodMaxDistance drops instances past
// it (small ground decor); noInstanceLod opts a mesh out.
//
// Only meshes that look static are managed (StaticDrawUsage matrices, no extra per-instance
// attributes, geometry not shared, not a ShaderMaterial). If anything else writes the
// instance matrices later (version changes behind our back) the mesh is handed back intact.
import * as THREE from 'three';

const _inv = new THREE.Matrix4();
const _cam = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const BASE_ATTRS = new Set(['position', 'normal', 'color', 'uv', 'outlineNormal']);

function instancedEligible(o, minCount) {
  if (!o.isInstancedMesh || o.userData.isOutline || o.userData.noInstanceLod) return false;
  if (o.count < minCount) return false;
  if (o.instanceMatrix.usage !== THREE.StaticDrawUsage) return false;
  for (const a of Object.values(o.geometry.attributes)) if (a.isInstancedBufferAttribute) return false;
  return true;
}

function triCount(g) {
  return (g.index ? g.index.count : g.attributes.position?.count || 0) / 3;
}

function mergedEligible(o, geoUse, minTris, minRadius) {
  if (!o.isMesh || o.isInstancedMesh || o.userData.isOutline || o.userData.noInstanceLod) return false;
  const g = o.geometry;
  if (!g?.attributes?.position || geoUse.get(g) > 1 || g.drawRange.start !== 0 || g.groups.length) return false;
  if (Array.isArray(o.material) || o.material?.isShaderMaterial) return false;
  if (triCount(g) < minTris) return false;
  if (!g.boundingSphere) g.computeBoundingSphere();
  return g.boundingSphere.radius >= minRadius;
}

/** Max vertex-shader displacement of vertex i (LIFE_CHUNK: bob*hype + wave + sway). */
function animReach(an, i) {
  if (!an) return 0;
  return Math.abs(an.getY(i)) * 2 + Math.abs(an.getZ(i)) * 1.2 + Math.abs(an.getW(i)) * 1.4;
}

/**
 * @param {THREE.Object3D} root world root to scan (karts / fx are never in it)
 * @param {{minCount?: number, outlinePx?: number, cell?: number}} [opts]
 *   outlinePx: hulls are drawn while the outline is at least about this many pixels wide
 */
export function createInstanceLod(root, { minCount = 40, outlinePx = 0.35, cell = 48, minTris = 5000, minRadius = 90 } = {}) {
  const entries = [];
  const merged = [];

  // ------------------------------------------------------------------ instanced meshes
  function adoptInstanced(mesh) {
    const n = mesh.count;
    if (!mesh.boundingSphere) mesh.computeBoundingSphere(); // full-set sphere: stays a superset
    if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
    const srcM = mesh.instanceMatrix.array.slice(0, n * 16);
    const srcC = mesh.instanceColor ? mesh.instanceColor.array.slice(0, n * 3) : null;
    const cx = new Float32Array(n);
    const cy = new Float32Array(n);
    const cz = new Float32Array(n);
    const gs = mesh.geometry.boundingSphere;
    const c = gs.center;
    let rad = 0;
    for (let i = 0; i < n; i++) {
      const e = i * 16;
      const s = Math.max(
        Math.hypot(srcM[e], srcM[e + 1], srcM[e + 2]),
        Math.hypot(srcM[e + 4], srcM[e + 5], srcM[e + 6]),
        Math.hypot(srcM[e + 8], srcM[e + 9], srcM[e + 10]),
      );
      cx[i] = srcM[e] * c.x + srcM[e + 4] * c.y + srcM[e + 8] * c.z + srcM[e + 12];
      cy[i] = srcM[e + 1] * c.x + srcM[e + 5] * c.y + srcM[e + 9] * c.z + srcM[e + 13];
      cz[i] = srcM[e + 2] * c.x + srcM[e + 6] * c.y + srcM[e + 10] * c.z + srcM[e + 14];
      rad = Math.max(rad, gs.radius * s);
    }
    // optional far level of detail: mesh.userData.lodFar = {geometry, distance}
    let far = null;
    const lf = mesh.userData.lodFar;
    if (lf?.geometry) {
      far = new THREE.InstancedMesh(lf.geometry, mesh.material, n);
      if (srcC) far.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      far.count = 0;
      far.name = `${mesh.name || 'mesh'}_far`;
      far.frustumCulled = false;
      far.castShadow = mesh.castShadow;
      far.receiveShadow = mesh.receiveShadow;
      far.renderOrder = mesh.renderOrder;
      far.userData.noOutline = true;
      far.userData.noInstanceLod = true;
      far.raycast = () => {};
      mesh.add(far);
    }
    return {
      mesh, n, srcM, srcC, cx, cy, cz,
      rad: rad + 0.5, // + crowd hop / wave
      far,
      farD2: far ? (lf.distance ?? 50) ** 2 : Infinity,
      vis: new Int32Array(n),
      nVis: -1,
      visF: new Int32Array(n),
      nVisF: -1,
      near: new Int32Array(n),
      hulls: new Map(), // hull -> {attr, idx, nNear}
      version: mesh.instanceMatrix.version,
    };
  }

  // ------------------------------------------------------------------ merged meshes
  function adoptMerged(mesh) {
    const g = mesh.geometry;
    const pos = g.attributes.position;
    let src = g.index ? g.index.array : null;
    const nIdx = src ? g.index.count : pos.count;
    if (!src) {
      src = pos.count > 65535 ? new Uint32Array(nIdx) : new Uint16Array(nIdx);
      for (let i = 0; i < nIdx; i++) src[i] = i;
    }
    const an = g.attributes.aAnim || null;
    // at most ~10 x 10 cells: fewer index rewrites for huge meshes (terrain, mountains)
    if (!g.boundingBox) g.computeBoundingBox();
    const bb = g.boundingBox;
    const cs = Math.max(cell, (bb.max.x - bb.min.x) / 10, (bb.max.z - bb.min.z) / 10);
    const unknownAnim = !an && !!Object.keys(g.attributes).find((k) => !BASE_ATTRS.has(k));
    // bucket triangles by the ground cell of their centroid
    const nTri = Math.floor(nIdx / 3);
    const key = new Int32Array(nTri);
    const buckets = new Map();
    for (let t = 0; t < nTri; t++) {
      const a = src[t * 3];
      const b = src[t * 3 + 1];
      const d = src[t * 3 + 2];
      const x = (pos.getX(a) + pos.getX(b) + pos.getX(d)) / 3;
      const z = (pos.getZ(a) + pos.getZ(b) + pos.getZ(d)) / 3;
      const k = (Math.floor(x / cs) + 2048) * 4096 + (Math.floor(z / cs) + 2048);
      key[t] = k;
      let bk = buckets.get(k);
      if (!bk) buckets.set(k, (bk = { tris: 0 }));
      bk.tris++;
    }
    if (buckets.size < 3) return null; // nothing to gain
    const cells = [...buckets.entries()];
    const nC = cells.length;
    const start = new Int32Array(nC);
    const count = new Int32Array(nC);
    const slot = new Map();
    let o = 0;
    cells.forEach(([k, bk], ci) => {
      start[ci] = o;
      count[ci] = bk.tris * 3;
      o += bk.tris * 3;
      slot.set(k, ci);
    });
    const sorted = new src.constructor(nTri * 3);
    const fill = start.slice();
    const mnx = new Float32Array(nC).fill(Infinity);
    const mny = new Float32Array(nC).fill(Infinity);
    const mnz = new Float32Array(nC).fill(Infinity);
    const mxx = new Float32Array(nC).fill(-Infinity);
    const mxy = new Float32Array(nC).fill(-Infinity);
    const mxz = new Float32Array(nC).fill(-Infinity);
    const reach = new Float32Array(nC);
    for (let t = 0; t < nTri; t++) {
      const ci = slot.get(key[t]);
      for (let j = 0; j < 3; j++) {
        const v = src[t * 3 + j];
        sorted[fill[ci]++] = v;
        const x = pos.getX(v);
        const y = pos.getY(v);
        const z = pos.getZ(v);
        if (x < mnx[ci]) mnx[ci] = x;
        if (y < mny[ci]) mny[ci] = y;
        if (z < mnz[ci]) mnz[ci] = z;
        if (x > mxx[ci]) mxx[ci] = x;
        if (y > mxy[ci]) mxy[ci] = y;
        if (z > mxz[ci]) mxz[ci] = z;
        const r = animReach(an, v);
        if (r > reach[ci]) reach[ci] = r;
      }
    }
    const cx = new Float32Array(nC);
    const cy = new Float32Array(nC);
    const cz = new Float32Array(nC);
    const cr = new Float32Array(nC);
    for (let ci = 0; ci < nC; ci++) {
      cx[ci] = (mnx[ci] + mxx[ci]) / 2;
      cy[ci] = (mny[ci] + mxy[ci]) / 2;
      cz[ci] = (mnz[ci] + mxz[ci]) / 2;
      cr[ci] = Math.hypot(mxx[ci] - mnx[ci], mxy[ci] - mny[ci], mxz[ci] - mnz[ci]) / 2 + reach[ci] + (unknownAnim ? 4 : 0.5);
    }
    const original = g.index;
    const live = new THREE.BufferAttribute(new src.constructor(nTri * 3), 1);
    live.setUsage(THREE.DynamicDrawUsage);
    g.setIndex(live);
    g.setDrawRange(0, 0);
    return {
      mesh, g, original, sorted, live, nC, start, count, cx, cy, cz, cr,
      vis: new Int32Array(nC), nVis: -1, near: new Int32Array(nC),
      hulls: new Map(), // hull -> {geo, idx, nNear}
    };
  }

  // ------------------------------------------------------------------ scan
  if (root) {
    const geoUse = new Map();
    root.traverse((o) => {
      if (o.isMesh && !o.userData.isOutline) geoUse.set(o.geometry, (geoUse.get(o.geometry) || 0) + 1);
    });
    root.traverse((o) => {
      if (instancedEligible(o, minCount)) entries.push(adoptInstanced(o));
      else if (mergedEligible(o, geoUse, minTris, minRadius)) {
        const m = adoptMerged(o);
        if (m) merged.push(m);
      }
    });
  }

  function releaseInstanced(en) {
    const { mesh, n, srcM, srcC } = en;
    mesh.instanceMatrix.array.set(srcM);
    mesh.instanceMatrix.needsUpdate = true;
    if (srcC && mesh.instanceColor) {
      mesh.instanceColor.array.set(srcC);
      mesh.instanceColor.needsUpdate = true;
    }
    mesh.count = n;
    if (en.far) {
      mesh.remove(en.far);
      en.far.dispose();
      en.far = null;
    }
    for (const h of en.hulls.keys()) {
      h.instanceMatrix = mesh.instanceMatrix;
      h.count = n;
      h.frustumCulled = mesh.frustumCulled;
      h.onBeforeRender = () => {
        h.count = mesh.count;
      };
      if (h.userData.lodHidden) h.visible = true;
      h.userData.lodHidden = false;
    }
    en.hulls.clear();
    en.released = true;
  }

  function releaseMerged(m) {
    if (m.original) m.g.setIndex(m.original);
    else m.g.setIndex(null);
    m.g.setDrawRange(0, Infinity);
    for (const h of m.hulls.keys()) {
      h.geometry = m.g;
      if (h.userData.lodHidden) h.visible = true;
      h.userData.lodHidden = false;
    }
    m.hulls.clear();
  }

  // hull visibility: respect owners that hide hulls (quality toggles)
  const hullUsable = (hull) => hull.visible || hull.userData.lodHidden;
  const setHullShown = (hull, on) => {
    hull.visible = on;
    hull.userData.lodHidden = !on;
  };

  function syncInstancedHull(en, hull, nearCount) {
    let h = en.hulls.get(hull);
    if (!h) {
      if (!(hull.isInstancedMesh && hull.geometry === en.mesh.geometry) || !hullUsable(hull)) return;
      h = { attr: new THREE.InstancedBufferAttribute(new Float32Array(en.n * 16), 16), idx: new Int32Array(en.n), nNear: -1 };
      hull.instanceMatrix = h.attr;
      hull.onBeforeRender = () => {}; // addOutline's shared-count hook would undo ours
      hull.frustumCulled = false; // only ever holds instances next to the camera
      en.hulls.set(hull, h);
    }
    if (!hullUsable(hull)) return;
    let changed = nearCount !== h.nNear;
    for (let k = 0; k < nearCount && !changed; k++) if (h.idx[k] !== en.near[k]) changed = true;
    if (changed) {
      const a = h.attr.array;
      for (let k = 0; k < nearCount; k++) {
        const i = en.near[k];
        h.idx[k] = i;
        a.set(en.srcM.subarray(i * 16, i * 16 + 16), k * 16);
      }
      h.nNear = nearCount;
      h.attr.needsUpdate = true;
    }
    hull.count = nearCount;
    setHullShown(hull, nearCount > 0);
  }

  function syncMergedHull(m, hull, nearCount) {
    let h = m.hulls.get(hull);
    if (!h) {
      if (hull.geometry !== m.g || !hullUsable(hull)) return;
      const geo = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(m.g.attributes)) geo.setAttribute(k, a);
      const idx = new THREE.BufferAttribute(new m.sorted.constructor(m.sorted.length), 1);
      idx.setUsage(THREE.DynamicDrawUsage);
      geo.setIndex(idx);
      geo.boundingSphere = m.g.boundingSphere;
      geo.setDrawRange(0, 0);
      hull.geometry = geo;
      hull.frustumCulled = false;
      h = { geo, cells: new Int32Array(m.nC), nNear: -1 };
      m.hulls.set(hull, h);
    }
    if (!hullUsable(hull)) return;
    let changed = nearCount !== h.nNear;
    for (let k = 0; k < nearCount && !changed; k++) if (h.cells[k] !== m.near[k]) changed = true;
    if (changed) {
      const n = packCells(m, m.near, nearCount, h.geo.index);
      for (let k = 0; k < nearCount; k++) h.cells[k] = m.near[k];
      h.nNear = nearCount;
      h.geo.setDrawRange(0, n);
    }
    setHullShown(hull, nearCount > 0);
  }

  function packInstances(en, list, n, target) {
    const M = target.instanceMatrix.array;
    const C = en.srcC && target.instanceColor ? target.instanceColor.array : null;
    const S = en.srcM;
    for (let k = 0; k < n; k++) {
      const i = list[k];
      // plain copy: a subarray view per instance allocated hundreds of objects per frame
      const so = i * 16;
      const to = k * 16;
      for (let j = 0; j < 16; j++) M[to + j] = S[so + j];
      if (C) {
        C[k * 3] = en.srcC[i * 3];
        C[k * 3 + 1] = en.srcC[i * 3 + 1];
        C[k * 3 + 2] = en.srcC[i * 3 + 2];
      }
    }
    target.instanceMatrix.needsUpdate = true;
    if (C) target.instanceColor.needsUpdate = true;
  }

  function packCells(m, list, n, attr) {
    const out = attr.array;
    let o = 0;
    for (let k = 0; k < n; k++) {
      const ci = list[k];
      const s = m.start[ci];
      const c = m.count[ci];
      out.set(m.sorted.subarray(s, s + c), o);
      o += c;
    }
    attr.clearUpdateRanges?.();
    if (o > 0) attr.addUpdateRange?.(0, o);
    attr.needsUpdate = true;
    return o;
  }

  let drawn = 0;
  let outlined = 0;
  let cellsDrawn = 0;
  let sinC = 0;
  let cosC = 1;
  let tanV = 1;
  let H = 900;

  /** Sphere (local space centre, radius) vs. widened view cone. */
  function inView(dx, dy, dz, d2, r) {
    const d = Math.sqrt(d2);
    if (d <= r + 6) return true; // always keep what is right around the camera
    const along = dx * _fwd.x + dy * _fwd.y + dz * _fwd.z;
    const perp = Math.sqrt(Math.max(0, d2 - along * along));
    // signed distance to the cone surface is perp*cosC - along*sinC (outside > 0)
    return along * sinC - perp * cosC >= -r;
  }

  function toLocal(camera, mesh) {
    mesh.updateWorldMatrix(true, false);
    _inv.copy(mesh.matrixWorld).invert();
    const e = camera.matrixWorld.elements;
    _cam.set(e[12], e[13], e[14]).applyMatrix4(_inv);
    _fwd.set(-e[8], -e[9], -e[10]).transformDirection(_inv);
  }

  function outlineRadius(mesh) {
    let thick = 0;
    for (const c of mesh.children) if (c.userData.isOutline) thick = Math.max(thick, hullThickness(c));
    return Math.max(12, Math.min(160, (thick * H) / (2 * tanV * outlinePx)));
  }

  function update(camera, far = Infinity) {
    if (!camera || (!entries.length && !merged.length)) return;
    drawn = 0;
    outlined = 0;
    cellsDrawn = 0;
    camera.updateMatrixWorld();
    tanV = Math.tan(THREE.MathUtils.degToRad(camera.fov || 60) / 2);
    const halfDiag = Math.atan(tanV * Math.sqrt(1 + (camera.aspect || 1) ** 2));
    // widened cone so a fast camera swing never shows a missing piece for a frame
    const cone = Math.min(Math.PI * 0.49, halfDiag + 0.22);
    sinC = Math.sin(cone);
    cosC = Math.cos(cone);
    H = camera.userData.viewHeightPx || 900;

    for (const en of entries) {
      if (en.released) continue;
      const { mesh, n } = en;
      if (mesh.instanceMatrix.version !== en.version) {
        releaseInstanced(en); // someone else animates this mesh: hand it back untouched
        continue;
      }
      if (!mesh.visible || !mesh.parent) continue;
      toLocal(camera, mesh);
      const rad = en.rad;
      const fFar = Math.min(fogFar(mesh, far), mesh.userData.lodMaxDistance ?? Infinity);
      const far2 = (fFar + rad) * (fFar + rad);
      const oR = outlineRadius(mesh) + rad;
      const oR2 = oR * oR;
      const { cx, cy, cz, vis, visF, near, far: farMesh, farD2 } = en;
      let nv = 0;
      let nf = 0;
      let nn = 0;
      let same = true;
      let sameF = true;
      for (let i = 0; i < n; i++) {
        const dx = cx[i] - _cam.x;
        const dy = cy[i] - _cam.y;
        const dz = cz[i] - _cam.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > far2 || !inView(dx, dy, dz, d2, rad)) continue;
        if (d2 > farD2) {
          if (sameF && (nf >= en.nVisF || visF[nf] !== i)) sameF = false;
          visF[nf++] = i;
          continue;
        }
        if (same && (nv >= en.nVis || vis[nv] !== i)) same = false;
        vis[nv++] = i;
        if (d2 < oR2) near[nn++] = i;
      }
      if (nv !== en.nVis) same = false;
      if (nf !== en.nVisF) sameF = false;
      if (!same) {
        packInstances(en, vis, nv, mesh);
        en.version = mesh.instanceMatrix.version;
        en.nVis = nv;
      }
      if (farMesh) {
        if (!sameF) {
          packInstances(en, visF, nf, farMesh);
          en.nVisF = nf;
        }
        farMesh.count = nf;
        farMesh.visible = nf > 0;
        drawn += nf;
      }
      mesh.count = nv;
      drawn += nv;
      for (const c of mesh.children) {
        if (!c.userData.isOutline) continue;
        syncInstancedHull(en, c, nn);
        if (c.visible) outlined += c.count;
      }
      for (const h of en.hulls.keys()) if (h.parent !== mesh) en.hulls.delete(h); // re-outlined
    }

    for (const m of merged) {
      const { mesh, nC, cx, cy, cz, cr, vis, near } = m;
      if (!mesh.visible || !mesh.parent) continue;
      toLocal(camera, mesh);
      const oR = outlineRadius(mesh);
      const fFar = fogFar(mesh, far);
      let nv = 0;
      let nn = 0;
      let same = true;
      for (let ci = 0; ci < nC; ci++) {
        const dx = cx[ci] - _cam.x;
        const dy = cy[ci] - _cam.y;
        const dz = cz[ci] - _cam.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        const r = cr[ci];
        if (d2 > (fFar + r) * (fFar + r) || !inView(dx, dy, dz, d2, r)) continue;
        if (same && (nv >= m.nVis || vis[nv] !== ci)) same = false;
        vis[nv++] = ci;
        if (d2 < (oR + r) * (oR + r)) near[nn++] = ci;
      }
      if (nv !== m.nVis) same = false;
      if (!same) {
        m.g.setDrawRange(0, packCells(m, vis, nv, m.live));
        m.nVis = nv;
      }
      cellsDrawn += nv;
      for (const c of mesh.children) if (c.userData.isOutline) syncMergedHull(m, c, nn);
      for (const h of m.hulls.keys()) if (h.parent !== mesh) m.hulls.delete(h);
    }
  }

  return {
    update,
    stats: () => ({
      meshes: entries.filter((e) => !e.released).length,
      merged: merged.length,
      instances: entries.reduce((s, e) => s + (e.released ? 0 : e.n), 0),
      drawn,
      outlined,
      cells: merged.reduce((s, m) => s + m.nC, 0),
      cellsDrawn,
    }),
    dispose() {
      for (const en of entries) if (!en.released) releaseInstanced(en);
      for (const m of merged) releaseMerged(m);
      entries.length = 0;
      merged.length = 0;
    },
    /** test hooks */
    get meshes() {
      return entries.filter((e) => !e.released).map((e) => e.mesh);
    },
    get mergedMeshes() {
      return merged.map((m) => m.mesh);
    },
  };
}

/** Fog hides what is past fog.far, but only for materials that are fogged (mountains are not). */
function fogFar(mesh, far) {
  return mesh.material && mesh.material.fog !== false ? far : Infinity;
}

function hullThickness(hull) {
  const u = hull.userData.thickness || hull.material?.userData?.thickness;
  return u && typeof u.value === 'number' ? u.value : 0.04;
}
