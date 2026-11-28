// City buildings: boulevard neon towers (from track.scenery.neonTowers), block fillers
// (scenery.blocks, kept clear of every part of the circuit), a landmark tower with a
// spinning coin, and a far skyline ring. All towers are 3 InstancedMeshes sharing one
// window shader (near box towers, near octagon towers, far skyline); neon trim (crowns,
// corner strips, roof outlines, beacons) goes into the shared NeonBuilder, signs into the
// SignBuilder, and every sign close to the road drops a wet reflection streak (GlowBuilder).
import * as THREE from 'three';
import { prng } from '../../noise.js';
import { hex } from '../../builder.js';
import { themePalette } from '../../../toon.js';
import { createTowerMaterial } from './materials.js';
import { SIGN_TEXTS, SIGN_ICONS } from './textures.js';

const P = themePalette('city');
export const GLOW = {
  pink: P.neonPink,
  cyan: P.neonCyan,
  yellow: P.neonGold,
  gold: P.neonGold,
  purple: '#a66cff',
  lime: P.neonLime,
};
const NEON_KEYS = ['pink', 'cyan', 'yellow', 'purple', 'lime'];
const BODY = ['#2a2150', '#1d1838', '#33285e', '#2b1f4f', '#3a2a66', '#24305e', '#40255a', '#283a6e', '#4a2d6e', '#1f2a52'];
const TAPER = 0.06;

function boxGeometry() {
  const g = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    if (p.getY(i) > 0.5) {
      p.setX(i, p.getX(i) * (1 - TAPER));
      p.setZ(i, p.getZ(i) * (1 - TAPER));
    }
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

function octGeometry() {
  const g = new THREE.CylinderGeometry(0.5 * (1 - TAPER), 0.5, 1, 8, 1).rotateY(Math.PI / 8).translate(0, 0.5, 0).toNonIndexed();
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  g.computeVertexNormals(); // flat per face
  return g;
}

/** Collects tower instances per kind and builds the InstancedMeshes. */
function towerSet(geo, material, name) {
  const list = [];
  return {
    list,
    add(t) {
      list.push(t);
    },
    build() {
      if (!list.length) return null;
      const g = geo.clone();
      const aT = new Float32Array(list.length * 4);
      const mesh = new THREE.InstancedMesh(g, material, list.length);
      const m4 = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const c = new THREE.Color();
      list.forEach((t, k) => {
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.yaw || 0);
        m4.compose(new THREE.Vector3(t.x, t.y, t.z), q, new THREE.Vector3(t.w, t.h, t.d));
        mesh.setMatrixAt(k, m4);
        mesh.setColorAt(k, c.set(t.color));
        aT.set([t.seed, t.lit, t.style, t.ink ? 1 : 0], k * 4);
      });
      g.setAttribute('aTower', new THREE.InstancedBufferAttribute(aT, 4));
      mesh.name = name;
      mesh.computeBoundingSphere();
      return mesh;
    },
  };
}

/**
 * @returns {{group, seats, streakSpots, stats, boulevardTowers, landmark}}
 */
export function buildCityBuildings(track, { placer, structure, nb, signs, glow, tape, atlas, quality = 'medium', reserved = [], groundY = -0.05 }) {
  const sc = track.scenery || {};
  const r = prng(20261128);
  const group = new THREE.Group();
  group.name = 'city-buildings';
  const nearMat = createTowerMaterial({ fogMax: 1 });
  const farMat = createTowerMaterial({ fogMax: 0.62 });
  const boxes = towerSet(boxGeometry(), nearMat, 'towers-box');
  const octs = towerSet(octGeometry(), nearMat, 'towers-oct');
  const far = towerSet(boxGeometry(), farMat, 'skyline');
  const placed = [...reserved];
  const seats = [];
  const low = quality === 'low';
  const n = track.n;

  const overlaps = (a, pad = 1.5) => placed.some((b) => a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.z0 < b.z1 + pad && a.z1 > b.z0 - pad);
  const clearance = (a) => {
    let best = Infinity;
    const pts = [];
    const nx = Math.max(2, Math.ceil((a.x1 - a.x0) / 6));
    const nz = Math.max(2, Math.ceil((a.z1 - a.z0) / 6));
    for (let k = 0; k <= nx; k++) for (const z of [a.z0, a.z1]) pts.push([a.x0 + ((a.x1 - a.x0) * k) / nx, z]);
    for (let k = 1; k < nz; k++) for (const x of [a.x0, a.x1]) pts.push([x, a.z0 + ((a.z1 - a.z0) * k) / nz]);
    pts.push([(a.x0 + a.x1) / 2, (a.z0 + a.z1) / 2]);
    for (const [x, z] of pts) best = Math.min(best, placer.trackClearance(x, z));
    return best;
  };
  /** nearest centerline sample to a point (global search; fine for scenery placement) */
  const nearest = (x, z) => {
    let bi = 0;
    let bd = Infinity;
    for (let i = 0; i < n; i += 2) {
      const d = (track.px[i] - x) ** 2 + (track.pz[i] - z) ** 2;
      if (d < bd) {
        bd = d;
        bi = i;
      }
    }
    return { i: bi, d: Math.sqrt(bd) };
  };
  /** face of an axis-aligned rect looking at the road: {fx, fz, x, z, half} (point on the face centre) */
  const roadFace = (a) => {
    const cx = (a.x0 + a.x1) / 2;
    const cz = (a.z0 + a.z1) / 2;
    const { i } = nearest(cx, cz);
    const dx = track.px[i] - cx;
    const dz = track.pz[i] - cz;
    if (Math.abs(dx) > Math.abs(dz)) {
      const s = Math.sign(dx);
      return { fx: s, fz: 0, x: s > 0 ? a.x1 : a.x0, z: cz, half: (a.z1 - a.z0) / 2, i };
    }
    const s = Math.sign(dz);
    return { fx: 0, fz: s, x: cx, z: s > 0 ? a.z1 : a.z0, half: (a.x1 - a.x0) / 2, i };
  };
  /** wet streak on the road in front of a light at (x, z) with colour hex */
  const streakFor = (x, z, color, strength = 0.75, len = 18, width = 1.4) => {
    const { i, d } = nearest(x, z);
    if (track.bridge[i] || d > 45) return;
    const lat = (x - track.px[i]) * track.nx[i] + (z - track.pz[i]) * track.nz[i];
    const along = (x - track.px[i]) * track.tx[i] + (z - track.pz[i]) * track.tz[i];
    const cl = Math.max(-track.pw[i] + 1.2, Math.min(track.pw[i] - 1.2, lat * 0.6));
    const c = new THREE.Color(color).multiplyScalar(strength);
    glow.add(track.px[i] + track.nx[i] * cl + track.tx[i] * along, track.py[i] + 0.03, track.pz[i] + track.nz[i] * cl + track.tz[i] * along, [c.r, c.g, c.b], len, width, 0, r());
  };

  // neon trim helpers ------------------------------------------------------------------
  const crown = (t, col, mode, phase, oct = false) => {
    nb.fx = [phase, mode];
    const c = hex(col);
    for (const [yf, th] of [[0.985, 0.32], [0.94, 0.16]]) {
      const y = t.y + t.h * yf;
      const k = 1 - TAPER * yf;
      if (oct) {
        const R = 0.5 * k * Math.cos(Math.PI / 8) + 0.06 / Math.min(t.w, t.d);
        for (let s = 0; s < 8; s++) {
          const a = (s / 8) * Math.PI * 2 + Math.PI / 8 + Math.PI / 8;
          const fx = Math.cos(a);
          const fz = Math.sin(a);
          const side = 0.5 * k * 2 * Math.tan(Math.PI / 8);
          nb.box(t.x + fx * R * t.w, y, t.z + fz * R * t.d, a + Math.PI / 2, (side * t.w) / 2, th / 2, 0.05, c);
        }
      } else {
        const hw = (t.w / 2) * k + 0.07;
        const hd = (t.d / 2) * k + 0.07;
        nb.box(t.x, y, t.z + hd, 0, hw, th / 2, 0.05, c);
        nb.box(t.x, y, t.z - hd, 0, hw, th / 2, 0.05, c);
        nb.box(t.x + hw, y, t.z, Math.PI / 2, hd, th / 2, 0.05, c);
        nb.box(t.x - hw, y, t.z, Math.PI / 2, hd, th / 2, 0.05, c);
      }
    }
  };
  const cornerStrips = (t, col, fx, fz, phase) => {
    // two vertical strips on the corners of the face looking at (fx, fz)
    nb.fx = [phase, 4];
    const c = hex(col);
    const hw = t.w / 2 + 0.08;
    const hd = t.d / 2 + 0.08;
    const corners = fx !== 0 ? [[fx * hw, hd], [fx * hw, -hd]] : [[hw, fz * hd], [-hw, fz * hd]];
    const y0 = t.y + 3.5;
    const y1 = t.y + t.h * 0.93;
    for (const [ox, oz] of corners) {
      const k0 = 1 - TAPER * (3.5 / t.h);
      const k1 = 1 - TAPER * 0.93;
      nb.beam(t.x + ox * k0, y0, t.z + oz * k0, t.x + ox * k1, y1, t.z + oz * k1, 0.09, c);
    }
  };
  const beacon = (x, y, z, phase) => {
    structure.box(x, y - 1.5, z, 0, 0.12, 1.5, 0.12, hex('#8c86b0'));
    nb.fx = [phase, 3];
    nb.box(x, y + 0.15, z, 0.78, 0.28, 0.28, 0.28, hex('#ff3b4a'));
  };
  const roofOutline = (t, col, phase) => {
    nb.fx = [phase, 0];
    const c = hex(col);
    const k = 1 - TAPER;
    const hw = (t.w / 2) * k + 0.05;
    const hd = (t.d / 2) * k + 0.05;
    const y = t.y + t.h + 0.05;
    nb.box(t.x, y, t.z + hd, 0, hw + 0.05, 0.06, 0.06, c);
    nb.box(t.x, y, t.z - hd, 0, hw + 0.05, 0.06, 0.06, c);
    nb.box(t.x + hw, y, t.z, Math.PI / 2, hd, 0.06, 0.06, c);
    nb.box(t.x - hw, y, t.z, Math.PI / 2, hd, 0.06, 0.06, c);
  };
  /** LED ticker band wrapped round a box tower at height y (band height bh) */
  const tapeBand = (t, y, bh, speed) => {
    const k = 1 - TAPER * ((y - t.y) / t.h);
    const hw = (t.w / 2) * k + 0.1;
    const hd = (t.d / 2) * k + 0.1;
    const unit = bh * 16;
    let u = 0;
    // faces counter-clockwise seen from above, each seen from outside
    const faces = [
      [[t.x - hw, t.z + hd], [t.x + hw, t.z + hd]],
      [[t.x + hw, t.z + hd], [t.x + hw, t.z - hd]],
      [[t.x + hw, t.z - hd], [t.x - hw, t.z - hd]],
      [[t.x - hw, t.z - hd], [t.x - hw, t.z + hd]],
    ];
    for (const [[ax, az], [bx, bz]] of faces) {
      const L = Math.hypot(bx - ax, bz - az);
      tape.quad([ax, y - bh / 2, az], [bx, y - bh / 2, bz], [bx, y + bh / 2, bz], [ax, y + bh / 2, az], u, u + L / unit, speed);
      u += L / unit;
    }
  };

  // 1) boulevard neon towers ----------------------------------------------------------
  const boulevard = [];
  const setback = sc.neonTowerSetback ?? 20;
  (sc.neonTowers || []).forEach((nt, k) => {
    const w = 15 + r() * 4;
    const d = 14 + r() * 4;
    let zf = setback;
    let rect;
    for (let it = 0; it < 12; it++) {
      const zc = nt.side * (zf + d / 2);
      rect = { x0: nt.x - w / 2, x1: nt.x + w / 2, z0: zc - d / 2, z1: zc + d / 2 };
      if (!overlaps(rect, 1) && clearance(rect) > 3) break;
      zf += 2;
    }
    if (overlaps(rect, 1)) return;
    placed.push(rect);
    const oct = k % 3 === 1;
    const t = {
      x: nt.x, y: groundY, z: (rect.z0 + rect.z1) / 2, w, h: nt.h, d,
      color: BODY[(k * 3) % BODY.length], seed: r(), lit: 0.35 + r() * 0.3, style: k % 4, ink: !oct,
    };
    (oct ? octs : boxes).add(t);
    const col = GLOW[nt.glow] || P.neonPink;
    crown(t, col, k % 2 ? 2 : 0, r(), oct);
    beacon(t.x, t.y + t.h + 3.2, t.z, r());
    const fz = -nt.side; // face looking at the boulevard
    if (!oct) cornerStrips(t, col, 0, fz, r());
    // big sign + icon on the road-facing facade
    const faceZ = nt.side > 0 ? rect.z0 : rect.z1;
    const txt = SIGN_TEXTS[k % SIGN_TEXTS.length];
    const sh = 3.2;
    const sy = t.y + Math.min(nt.h * 0.42, 22);
    signs.add(atlas.text(txt.id), t.x, sy, faceZ + fz * 0.35, 0, fz, sh, { w: Math.min(w - 1.5, sh * 4.1), phase: r(), mode: k % 3 === 0 ? 1 : 0 });
    const icon = SIGN_ICONS[k % SIGN_ICONS.length];
    signs.add(atlas.icon(icon), t.x, sy + 6.5, faceZ + fz * 0.35, 0, fz, 6, { phase: r(), mode: 2 });
    streakFor(t.x, faceZ, txt.color, 0.8, 24, 1.8);
    streakFor(t.x + (r() - 0.5) * w * 0.6, faceZ, col, 0.6, 20, 1.1);
    if (!oct && k % 2 === 0) tapeBand(t, t.y + 8.5, 1.5, 0.8 + r() * 0.6);
    boulevard.push({ ...t, color: col, faceZ, fz });
  });

  // 2) landmark: a tall tower with a spinning gold coin on top --------------------------
  let landmark = null;
  {
    const lx = 34;
    const lz = -102;
    const rect = { x0: lx - 13, x1: lx + 13, z0: lz - 13, z1: lz + 13 };
    if (!overlaps(rect) && clearance(rect) > 6) {
      placed.push(rect);
      const t = { x: lx, y: groundY, z: lz, w: 26, h: 128, d: 26, color: '#33285e', seed: 0.77, lit: 0.55, style: 2, ink: false };
      octs.add(t);
      const t2 = { x: lx, y: groundY + 128, z: lz, w: 14, h: 18, d: 14, color: '#4a2d6e', seed: 0.31, lit: 0.7, style: 0, ink: false };
      octs.add(t2);
      crown(t, P.neonGold, 2, 0.2, true);
      crown(t2, P.neonCyan, 4, 0.5, true);
      structure.box(lx, groundY + 146 + 4, lz, 0, 0.5, 4, 0.5, hex('#8c86b0'));
      landmark = { x: lx, y: groundY + 146 + 16, z: lz, r: 8 };
    }
  }

  // 3) chart billboards on rooftops (scenery.billboards): a building under each ---------
  const rooftopBoards = [];
  for (const bb of sc.billboards || []) {
    const w = 18;
    const d = 14;
    const rect = { x0: bb.x - w / 2, x1: bb.x + w / 2, z0: bb.z - d / 2, z1: bb.z + d / 2 };
    if (overlaps(rect) || clearance(rect) < 3) continue;
    placed.push(rect);
    const h = Math.max(10, bb.h - 9);
    const t = { x: bb.x, y: groundY, z: bb.z, w, h, d, color: BODY[rooftopBoards.length % BODY.length], seed: r(), lit: 0.4, style: 1, ink: true };
    boxes.add(t);
    const face = roadFace(rect);
    rooftopBoards.push({ x: bb.x, y: groundY + h, z: bb.z, fx: face.fx, fz: face.fz, w: 16, h: 9 });
    roofOutline(t, GLOW[NEON_KEYS[rooftopBoards.length % NEON_KEYS.length]], r());
  }

  // 4) block fillers -------------------------------------------------------------------
  let shopSigns = 0;
  let roofParties = 0;
  const maxParties = low ? 3 : 7;
  for (const bl of sc.blocks || []) {
    for (let x = bl.minX; x < bl.maxX - 8; ) {
      const lw = Math.min(bl.maxX - x, 12 + r() * 14);
      for (let z = bl.minZ; z < bl.maxZ - 8; ) {
        const ld = Math.min(bl.maxZ - z, 12 + r() * 14);
        let rect = { x0: x, x1: x + lw, z0: z, z1: z + ld };
        let clr = clearance(rect);
        if (clr < 3.5) {
          rect = { x0: x + 3, x1: x + lw - 3, z0: z + 3, z1: z + ld - 3 };
          clr = rect.x1 - rect.x0 > 6 && rect.z1 - rect.z0 > 6 ? clearance(rect) : -1;
        }
        z += ld + 4;
        if (clr < 3.5 || overlaps(rect)) continue;
        if (low && clr > 60 && r() < 0.4) continue;
        placed.push(rect);
        const w = rect.x1 - rect.x0;
        const d = rect.z1 - rect.z0;
        const near = clr < 16;
        let h = bl.hMin + (bl.hMax - bl.hMin) * Math.pow(r(), 1.4);
        const party = near && roofParties < maxParties && r() < 0.35;
        if (party) h = 8 + r() * 4;
        else if (near) h = Math.max(bl.hMin, h * 0.8);
        const oct = !party && r() < 0.14 && Math.abs(w - d) < 6;
        const t = {
          x: (rect.x0 + rect.x1) / 2, y: groundY, z: (rect.z0 + rect.z1) / 2, w, h, d,
          color: BODY[Math.floor(r() * BODY.length)], seed: r(), lit: 0.22 + r() * 0.4, style: Math.floor(r() * 4), ink: !oct,
        };
        (oct ? octs : boxes).add(t);
        const neonCol = GLOW[NEON_KEYS[Math.floor(r() * NEON_KEYS.length)]];
        if (oct) crown(t, neonCol, r() < 0.5 ? 0 : 2, r(), true);
        else if (near || r() < 0.25) roofOutline(t, neonCol, r());
        if (!oct && !party && h > 34 && r() < 0.35) {
          // stepped tower: a slimmer tier on top
          const t2 = { ...t, y: t.y + h, w: w * 0.62, d: d * 0.62, h: h * 0.38, seed: r(), style: Math.floor(r() * 4) };
          boxes.add(t2);
          if (r() < 0.6) crown(t2, neonCol, 2, r());
          if (r() < 0.5) beacon(t2.x, t2.y + t2.h + 3, t2.z, r());
        } else if (!party && h > 40 && r() < 0.4) beacon(t.x, t.y + h + 3, t.z, r());
        if (near && !party && h > 18 && r() < 0.3) {
          const f = roadFace(rect);
          cornerStrips(t, neonCol, f.fx, f.fz, r());
        }
        // shop sign at street level looking at the road
        if (near && (!low || shopSigns < 14)) {
          const f = roadFace(rect);
          const useIcon = r() < 0.35;
          const rect2 = useIcon ? atlas.icon(SIGN_ICONS[Math.floor(r() * SIGN_ICONS.length)]) : atlas.text(SIGN_TEXTS[Math.floor(r() * SIGN_TEXTS.length)].id);
          const sh = useIcon ? 3.2 : 2.2;
          const sw = useIcon ? sh : Math.min(f.half * 1.6, sh * 4.1);
          const sy = groundY + 4.6 + r() * 2.5;
          signs.add(rect2, f.x + f.fx * 0.3, sy, f.z + f.fz * 0.3, f.fx, f.fz, sh, { w: sw, phase: r(), mode: r() < 0.3 ? 1 : 0 });
          // the sign's colour, roughly: sample the atlas cell centre colour family
          streakFor(f.x, f.z, neonCol, 0.55, 14, 1.0);
          shopSigns++;
        }
        if (party) {
          roofParties++;
          const f = roadFace(rect);
          // seats on the roof edge facing the road, two rows
          for (let row = 0; row < 2; row++) {
            const inset = 1.2 + row * 1.3;
            for (let a = -f.half + 1; a <= f.half - 1; a += 1.05) {
              const sx = f.fx !== 0 ? f.x - f.fx * inset : t.x + a;
              const sz = f.fx !== 0 ? t.z + a : f.z - f.fz * inset;
              seats.push({ x: sx, y: t.y + h, z: sz, fx: f.fx, fz: f.fz });
            }
          }
          // party railing in neon + rooftop speaker stacks
          roofOutline(t, P.neonPink, r());
          structure.box(t.x - f.fz * (f.half - 1), t.y + h + 1, t.z + f.fx * (f.half - 1), 0, 0.6, 1, 0.6, hex('#1b1030'));
          structure.box(t.x + f.fz * (f.half - 1), t.y + h + 1, t.z - f.fx * (f.half - 1), 0, 0.6, 1, 0.6, hex('#1b1030'));
        }
      }
      x += lw + 4;
    }
  }

  // 5) skyline ring ---------------------------------------------------------------------
  const sk = sc.skyline || { radius: 520, count: 48, hMin: 60, hMax: 180 };
  const bnd = sc.bounds || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
  const ccx = (bnd.minX + bnd.maxX) / 2;
  const ccz = (bnd.minZ + bnd.maxZ) / 2;
  const count = low ? Math.round(sk.count * 0.6) : sk.count;
  for (let k = 0; k < count; k++) {
    for (const ring of [0, 1]) {
      if (ring && (low || k % 2)) continue;
      const a = (k / count) * Math.PI * 2 + r() * 0.08 + ring * 0.05;
      const rad = sk.radius * (ring ? 0.78 : 1) + (r() - 0.5) * 60;
      const w = 22 + r() * 30;
      const t = {
        x: ccx + Math.cos(a) * rad, y: groundY, z: ccz + Math.sin(a) * rad, w, h: sk.hMin + (sk.hMax - sk.hMin) * r() * (ring ? 0.7 : 1), d: 20 + r() * 26,
        yaw: 0, color: BODY[k % BODY.length], seed: r(), lit: 0.3 + r() * 0.3, style: Math.floor(r() * 4), ink: true,
      };
      far.add(t);
      if (r() < 0.3) crown(t, GLOW[NEON_KEYS[k % NEON_KEYS.length]], 2, r());
      if (t.h > 140) beacon(t.x, t.y + t.h + 4, t.z, r());
    }
  }

  const meshes = [boxes.build(), octs.build(), far.build()].filter(Boolean);
  for (const m of meshes) group.add(m);
  return {
    group,
    near: meshes.filter((m) => m.name !== 'skyline'),
    seats,
    rooftopBoards,
    boulevard,
    landmark,
    placed,
    stats: { boxes: boxes.list.length, octs: octs.list.length, skyline: far.list.length, shopSigns, roofParties },
  };
}

