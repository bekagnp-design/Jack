// Moon Base props (render only). planMoonSite() decides where everything goes BEFORE the
// terrain is built (so pads and domes get flattened ground); buildMoonProps() then builds:
//   parts  : one merged toon mesh (+1 outline) for every solid prop: dome frames, tunnel
//            portals + walls, habs, solar panels, antenna masts, radar dishes (spinning in
//            the vertex shader), landing pads, a parked lander, the rover, the big infield
//            rocket, launch towers, the jump flag (waving), space plants and the
//            astronaut-animal crowd (low-gravity hop + waving arms)
//   glass  : one transparent fresnel mesh: dome shells, the tunnel gallery panes, helmets
//   glow   : one unlit mesh: windows, neon strips, glowing dome floors, crystals, plant bulbs
//   lights : light specs (blinking pads, masts, beacons) for fx.createLights
//   rocks  : instanced cartoon moon rocks (+1 outline)
//   launches: background rockets that launch in a loop (instanced, + flames)
import * as THREE from 'three';
import { KERB_WIDTH } from '../../../../sim/track.js';
import { prng } from '../../noise.js';
import { PRIM } from '../../toonfx.js';
import { makeToonMaterial, addOutline, themePalette } from '../../../toon.js';
import { MoonParts, makeMoonToon, addMoonOutline, makeGlassMaterial } from './fx.js';

const P = themePalette('moon');
const TAU = Math.PI * 2;

const LATHE_DISH = (() => {
  const pts = [[0.06, -0.34], [0.62, -0.28], [1.0, -0.04], [1.08, 0.12], [0.98, 0.1], [0.55, -0.1], [0.0, -0.16]].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 14);
  g.deleteAttribute('uv');
  return g;
})();
const OCTA = (() => {
  const g = new THREE.OctahedronGeometry(1, 0);
  g.deleteAttribute('uv');
  return g;
})();
const HEX = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 6, 1);
  g.deleteAttribute('uv');
  return g;
})();
const HELMET = (() => {
  const g = new THREE.SphereGeometry(1, 10, 8);
  g.deleteAttribute('uv');
  return g;
})();
const CONE_LO = (() => {
  const g = new THREE.ConeGeometry(1, 1, 5, 1);
  g.deleteAttribute('uv');
  return g;
})();
const FLAG = (() => {
  const g = new THREE.BoxGeometry(1, 1, 1, 8, 3, 1);
  g.deleteAttribute('uv');
  return g;
})();

/** Clearance (m) from (x, z) to the wall line of the nearest part of the circuit. */
function makeClearance(track) {
  return (x, z) => {
    let best = Infinity;
    for (let i = 0; i < track.n; i += 2) {
      const d = Math.hypot(track.px[i] - x, track.pz[i] - z) - (track.pw[i] + KERB_WIDTH + track.pr[i]);
      if (d < best) best = d;
    }
    return best;
  };
}

/**
 * Where things go. Pure function of the track (deterministic layout every build).
 * @returns {{dome, habs, dishes, antennas, rocket, flag, pads, launchPads, domes, rover, crystals, flats}}
 */
export function planMoonSite(track) {
  const sc = track.scenery || {};
  const clr = makeClearance(track);
  const rand = prng(6060);
  const taken = [];
  const free = (x, z, r) => taken.every((t) => Math.hypot(x - t.x, z - t.z) > t.r + r);
  const take = (x, z, r) => taken.push({ x, z, r });
  const props = sc.props || [];
  const dome = sc.dome ? { ...sc.dome } : null;
  if (dome) take(dome.x, dome.z, dome.r + 4);
  const pad = sc.paddock;
  if (pad) take(pad.x, pad.z, Math.max(pad.w, pad.d) * 0.6);
  const habs = props.filter((p) => p.type === 'hab').map((p) => ({ ...p, r: 8 }));
  const dishes = props.filter((p) => p.type === 'dish').map((p) => ({ ...p, rot: p.rot ?? 0 }));
  const antennas = props.filter((p) => p.type === 'antenna').map((p) => ({ ...p, h: 26 }));
  const rocketP = props.find((p) => p.type === 'rocket');
  const flag = props.find((p) => p.type === 'flag');
  for (const h of habs) take(h.x, h.z, 16);
  for (const d of dishes) take(d.x, d.z, 7);
  for (const a of antennas) take(a.x, a.z, 5);
  if (rocketP) take(rocketP.x, rocketP.z, 14);

  // scan the lap for trackside spots: {x, z, fx, fz (towards the road), s}
  const spotAt = (u, side, extra, r) => {
    const c = track.sampleAt(u * track.length);
    const wl = c.w + KERB_WIDTH + c.r;
    const x = c.x + c.nx * (wl + extra) * side;
    const z = c.z + c.nz * (wl + extra) * side;
    if (clr(x, z) < extra - 0.5 || !free(x, z, r)) return null;
    return { x, z, fx: -c.nx * side, fz: -c.nz * side, s: u * track.length, side };
  };
  const findSpots = (k, extra, r, us) => {
    const out = [];
    for (const u of us) {
      if (out.length >= k) break;
      for (const side of [1, -1]) {
        const sp = spotAt(u, side, extra + r, r);
        if (sp) {
          take(sp.x, sp.z, r + 2);
          out.push({ ...sp, r });
          break;
        }
      }
    }
    return out;
  };

  // more antenna masts near the circuit
  for (const sp of findSpots(3, 6, 3, [0.24, 0.52, 0.81, 0.4])) antennas.push({ x: sp.x, z: sp.z, h: 18 + rand() * 10 });
  // landing pads (one with a parked lander), visible from the road
  const pads = findSpots(3, 5, 7, [0.07, 0.3, 0.64, 0.9, 0.45]).map((p, i) => ({ ...p, lander: i === 0 || i === 2 }));
  // small glowing domes
  const domes = findSpots(3, 6, 7, [0.16, 0.72, 0.95, 0.56]).map((p, i) => ({ ...p, r: 6 + (i % 2) * 3, h: 5 + (i % 2) * 2, glow: ['#2fe0c8', '#ff4dd2', '#ffd21f'][i % 3] }));
  for (const h of habs) domes.push({ x: h.x, z: h.z, r: 8, h: 6, glow: '#61f3ff', hab: true });
  // rover parked by the start straight
  const rover = findSpots(1, 2.5, 2.5, [0.035, 0.06, 0.97])[0] || null;
  // background launch pads, well clear of the circuit
  const b = sc.bounds || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
  const cands = [[b.maxX - 80, b.maxZ - 70], [b.minX + 30, b.maxZ - 110], [b.maxX - 150, b.minZ + 30], [b.minX + 40, b.minZ + 40], [b.maxX + 40, (b.minZ + b.maxZ) / 2]];
  const launchPads = [];
  for (const [x, z] of cands) {
    if (launchPads.length >= 3) break;
    if (clr(x, z) > 60 && free(x, z, 22)) {
      take(x, z, 22);
      launchPads.push({ x, z, r: 14 });
    }
  }
  // crystal clusters in crater floors and the infield
  const crystals = [];
  for (const c of sc.craters || []) {
    const k = c.r > 40 ? 4 : c.r > 25 ? 2 : 0;
    for (let j = 0; j < k; j++) {
      const a = rand() * TAU;
      const d = c.r * (0.15 + rand() * 0.45);
      const x = c.x + Math.cos(a) * d;
      const z = c.z + Math.sin(a) * d;
      if (clr(x, z) > 6 && free(x, z, 2)) crystals.push({ x, z, s: 0.8 + rand() * 0.9, col: ['#ff4dd2', '#61f3ff', '#b6ff2b', '#a66cff'][Math.floor(rand() * 4)] });
    }
  }
  const flats = [];
  if (dome) flats.push({ x: dome.x, z: dome.z, r: dome.r + 2, blend: 8, y: track.py[track.nearestSample(-1, dome.x, dome.z)] - 0.14 });
  for (const d of domes) flats.push({ x: d.x, z: d.z, r: d.r + 3, blend: 8 });
  for (const h of habs) flats.push({ x: h.x, z: h.z, r: 15, blend: 8 });
  for (const d of dishes) flats.push({ x: d.x, z: d.z, r: 5, blend: 6 });
  for (const a of antennas) flats.push({ x: a.x, z: a.z, r: 4, blend: 5 });
  for (const p of pads) flats.push({ x: p.x, z: p.z, r: p.r + 1.5, blend: 7 });
  for (const p of launchPads) flats.push({ x: p.x, z: p.z, r: 20, blend: 14 });
  if (rocketP) flats.push({ x: rocketP.x, z: rocketP.z, r: 12, blend: 10 });
  if (rover) flats.push({ x: rover.x, z: rover.z, r: 4, blend: 4 });
  return { dome, habs, dishes, antennas, rocket: rocketP ? { ...rocketP } : null, flag: flag ? { ...flag } : null, pads, domes, launchPads, rover, crystals, flats, taken, clearance: clr };
}

// ---------------------------------------------------------------------------------------
// geometry helpers

/** Ellipsoid dome shell (world space), triangles where cut(x, y, z) is true are skipped. */
function domeShell(cx, cy, cz, r, h, { segU = 28, segV = 10, cut = null } = {}) {
  const pos = [];
  const nor = [];
  const idx = [];
  for (let v = 0; v <= segV; v++) {
    const th = (v / segV) * (Math.PI / 2);
    for (let u = 0; u <= segU; u++) {
      const ph = (u / segU) * TAU;
      const sx = Math.sin(th) * Math.cos(ph);
      const sz = Math.sin(th) * Math.sin(ph);
      const sy = Math.cos(th);
      pos.push(cx + sx * r, cy + sy * h, cz + sz * r);
      const n = new THREE.Vector3(sx / r, sy / h, sz / r).normalize();
      nor.push(n.x, n.y, n.z);
    }
  }
  const W = segU + 1;
  const P3 = (k) => [pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]];
  for (let v = 0; v < segV; v++) {
    for (let u = 0; u < segU; u++) {
      const a = v * W + u;
      const b = a + 1;
      const c = a + W;
      const d = c + 1;
      for (const tri of [[a, c, b], [b, c, d]]) {
        if (cut) {
          const p = [0, 0, 0];
          for (const k of tri) {
            const q = P3(k);
            p[0] += q[0] / 3;
            p[1] += q[1] / 3;
            p[2] += q[2] / 3;
          }
          if (cut(p[0], p[1], p[2])) continue;
        }
        idx.push(...tri);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

const domePoint = (cx, cy, cz, r, h, th, ph) => [cx + Math.sin(th) * Math.cos(ph) * r, cy + Math.cos(th) * h, cz + Math.sin(th) * Math.sin(ph) * r];

/** Dome frame ribs + base ring (struts in `parts`), skipping segments where cut() is true. */
function domeFrame(parts, cx, cy, cz, r, h, { ribs = 8, rings = [0.45, 0.75], cut = null, color = P.domeFrame, thick = 0.12 } = {}) {
  const segV = 8;
  for (let k = 0; k < ribs; k++) {
    const ph = (k / ribs) * TAU + 0.2;
    for (let v = 0; v < segV; v++) {
      const a = domePoint(cx, cy, cz, r, h, (v / segV) * (Math.PI / 2), ph);
      const b = domePoint(cx, cy, cz, r, h, ((v + 1) / segV) * (Math.PI / 2), ph);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      if (cut && cut(...m)) continue;
      parts.strut(PRIM.cylLo, a, b, thick, color);
    }
  }
  // horizontal rings at height fractions (0 = base ring, chunkier and darker)
  for (const f of [...rings, 0]) {
    const th = Math.acos(Math.min(1, Math.max(0, f)));
    const seg = Math.max(12, Math.round(r * 1.2));
    for (let k = 0; k < seg; k++) {
      const a = domePoint(cx, cy, cz, r, h, th, (k / seg) * TAU);
      const b = domePoint(cx, cy, cz, r, h, th, ((k + 1) / seg) * TAU);
      const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
      if (cut && cut(...m)) continue;
      parts.strut(PRIM.cylLo, a, b, f === 0 ? thick * 2.2 : thick, f === 0 ? '#8c88a3' : color);
    }
  }
}

/** Lattice mast: 3 legs + zigzag braces. Returns the top position. */
function mast(parts, x, y, z, H, { w = 1.2, color = '#e8e8f4', r = 0.08 } = {}) {
  const legs = [0, 1, 2].map((k) => {
    const a = (k / 3) * TAU;
    return [Math.cos(a) * w, Math.sin(a) * w];
  });
  const top = 0.35;
  for (const [lx, lz] of legs) parts.strut(PRIM.cylLo, [x + lx, y, z + lz], [x + lx * top, y + H, z + lz * top], r * 1.4, color);
  const step = 2.2;
  let flip = 0;
  for (let hh = 0; hh < H - step * 0.5; hh += step) {
    const f0 = 1 - (1 - top) * (hh / H);
    const f1 = 1 - (1 - top) * ((hh + step) / H);
    for (let k = 0; k < 3; k++) {
      const [ax, az] = legs[k];
      const [bx, bz] = legs[(k + 1) % 3];
      const lo = flip ? [x + ax * f0, y + hh, z + az * f0] : [x + bx * f0, y + hh, z + bz * f0];
      const hi = flip ? [x + bx * f1, y + hh + step, z + bz * f1] : [x + ax * f1, y + hh + step, z + az * f1];
      parts.strut(PRIM.cylLo, lo, hi, r, k === 0 ? '#ff8c1a' : color);
    }
    flip ^= 1;
  }
  return [x, y + H, z];
}

/** Cartoon rocket in local space (height ~26 m, base at y = 0) appended to a MoonParts. */
function rocketParts(b, { x = 0, y = 0, z = 0, s = 1, body = '#fffaf0', trim = '#ff4d6d', accent = '#ff8c1a' } = {}) {
  const at = (px, py, pz) => [x + px * s, y + py * s, z + pz * s];
  b.add(PRIM.cone, { pos: at(0, 1.6, 0), rot: [Math.PI, 0, 0], scale: [1.7 * s, 2.4 * s, 1.7 * s], color: '#4a4766' });
  b.add(PRIM.cyl, { pos: at(0, 10.5, 0), scale: [2.2 * s, 15 * s, 2.2 * s], color: body });
  b.add(PRIM.cyl, { pos: at(0, 5.2, 0), scale: [2.26 * s, 1.0 * s, 2.26 * s], color: accent });
  b.add(PRIM.cyl, { pos: at(0, 16.6, 0), scale: [2.26 * s, 1.3 * s, 2.26 * s], color: trim });
  b.add(PRIM.cone, { pos: at(0, 21.5, 0), scale: [2.2 * s, 7 * s, 2.2 * s], color: trim });
  b.add(PRIM.sphereLo, { pos: at(0, 25.1, 0), scale: 0.45 * s, color: '#ffd21f' });
  // porthole
  b.add(PRIM.cyl, { pos: at(2.1, 12.5, 0), rot: [0, 0, Math.PI / 2], scale: [1.0 * s, 0.3 * s, 1.0 * s], color: '#e8e8f4' });
  b.add(PRIM.cyl, { pos: at(2.25, 12.5, 0), rot: [0, 0, Math.PI / 2], scale: [0.72 * s, 0.1 * s, 0.72 * s], color: '#61f3ff' });
  // fins
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * TAU + Math.PI / 6;
    b.add(PRIM.box, { pos: at(Math.cos(a) * 2.8, 4.6, Math.sin(a) * 2.8), rot: [0, -a, 0.25 * 0], scale: [2.4 * s, 5.2 * s, 0.35 * s], color: trim });
    b.add(PRIM.box, { pos: at(Math.cos(a) * 3.6, 2.4, Math.sin(a) * 3.6), rot: [0, -a, 0], scale: [0.9 * s, 1.8 * s, 0.4 * s], color: accent });
  }
}

const SPECIES = [
  { id: 'bunny', head: '#f6f0ff', ear: '#f6f0ff', earIn: '#ffb3c7' },
  { id: 'cat', head: '#ffb03b', ear: '#ffb03b' },
  { id: 'bear', head: '#c8743a', ear: '#a85a2a' },
  { id: 'dog', head: '#f2b04a', ear: '#8a5a33' },
  { id: 'frog', head: '#5cc84a', ear: '#5cc84a' },
  { id: 'penguin', head: '#26324a', ear: '#26324a', face: '#ffffff', beak: '#ff9f1c' },
  { id: 'fox', head: '#ff7a2f', ear: '#ff7a2f', face: '#fff4e6' },
];
const SUIT_ACCENT = ['#ff8c1a', '#61f3ff', '#ff4dd2', '#ffd21f', '#3ddc84', '#a66cff'];

/**
 * Astronaut-animal in a bubble helmet, standing at (x, y, z) facing (fx, fz).
 * hop: low-gravity hop height (m). Parts go to `b` (toon), the helmet to `glass`.
 */
function astronaut(b, glass, x, y, z, fx, fz, rand, { hop = 0.4, scale = 1 } = {}) {
  const sp = SPECIES[Math.floor(rand() * SPECIES.length)];
  const acc = SUIT_ACCENT[Math.floor(rand() * SUIT_ACCENT.length)];
  const sxv = -fz;
  const szv = fx;
  const s = scale * (0.9 + rand() * 0.2);
  const L = (lx, ly, lz) => [x + (fx * lx + sxv * lz) * s, y + ly * s, z + (fz * lx + szv * lz) * s];
  const yaw = Math.atan2(-fz, fx);
  const phase = rand() * 10;
  const anim = [phase, rand() < 0.6 ? hop : hop * 0.25, 0, 0];
  const waveA = [phase, anim[1], 0.05, 0];
  const o = (extra) => ({ anim, rot: [0, yaw, 0], ...extra });
  // boots + legs
  for (const lz of [-0.13, 0.13]) {
    b.add(PRIM.cylLo, o({ pos: L(0, 0.2, lz), scale: [0.11 * s, 0.4 * s, 0.11 * s], color: '#f4f4fb' }));
    b.add(PRIM.tiny, o({ pos: L(0.04, 0.05, lz), scale: [0.15 * s, 0.08 * s, 0.12 * s], color: acc }));
  }
  // puffy suit, chest panel, backpack
  b.add(PRIM.sphereLo, o({ pos: L(0, 0.62, 0), scale: [0.3 * s, 0.36 * s, 0.32 * s], color: '#f4f4fb' }));
  b.add(PRIM.box, o({ pos: L(0.27, 0.62, 0), scale: [0.06 * s, 0.14 * s, 0.2 * s], color: acc }));
  b.add(PRIM.box, o({ pos: L(-0.3, 0.68, 0), scale: [0.18 * s, 0.4 * s, 0.36 * s], color: '#8c88a3' }));
  // collar ring
  b.add(PRIM.cylLo, o({ pos: L(0, 0.9, 0), scale: [0.24 * s, 0.08 * s, 0.24 * s], color: '#8c88a3' }));
  // arms: one waves overhead, the other on the hip
  const up = rand() < 0.75;
  for (const side of [-1, 1]) {
    const raised = side === 1 ? up : rand() < 0.3;
    const sh = L(0, 0.78, 0.3 * side);
    const hand = raised ? L(0.08, 1.28, 0.46 * side) : L(0.12, 0.45, 0.4 * side);
    b.strut(PRIM.cylLo, sh, hand, 0.08 * s, '#f4f4fb', { anim: raised ? waveA : anim });
    b.add(PRIM.tiny, { pos: hand, scale: 0.1 * s, color: acc, anim: raised ? waveA : anim });
  }
  // head + face
  const hy = 1.12;
  b.add(PRIM.sphereLo, o({ pos: L(0, hy, 0), scale: [0.25 * s, 0.24 * s, 0.26 * s], color: sp.head }));
  if (sp.face) b.add(PRIM.tiny, o({ pos: L(0.1, hy - 0.03, 0), scale: [0.17 * s, 0.17 * s, 0.2 * s], color: sp.face }));
  for (const lz of [-0.1, 0.1]) {
    b.add(PRIM.tiny, o({ pos: L(0.2, hy + 0.04, lz), scale: 0.075 * s, color: '#ffffff' }));
    b.add(PRIM.tiny, o({ pos: L(0.265, hy + 0.04, lz), scale: 0.042 * s, color: '#1b1030' }));
  }
  if (sp.beak) b.add(PRIM.cone, o({ pos: L(0.3, hy - 0.06, 0), rot: [0, yaw, -Math.PI / 2], scale: [0.06 * s, 0.14 * s, 0.06 * s], color: sp.beak }));
  else b.add(PRIM.tiny, o({ pos: L(0.25, hy - 0.05, 0), scale: 0.04 * s, color: sp.id === 'frog' ? '#ff6f91' : '#3a2440' }));
  // species features (all inside the helmet radius)
  if (sp.id === 'bunny') {
    for (const lz of [-0.09, 0.09]) b.add(PRIM.tiny, o({ pos: L(-0.02, hy + 0.27, lz), scale: [0.05 * s, 0.13 * s, 0.07 * s], color: sp.ear }));
  } else if (sp.id === 'cat' || sp.id === 'fox') {
    for (const lz of [-0.13, 0.13]) b.add(CONE_LO, o({ pos: L(0, hy + 0.24, lz), scale: [0.08 * s, 0.14 * s, 0.08 * s], color: sp.ear }));
  } else if (sp.id === 'bear') {
    for (const lz of [-0.17, 0.17]) b.add(PRIM.tiny, o({ pos: L(-0.02, hy + 0.19, lz), scale: 0.08 * s, color: sp.ear }));
  } else if (sp.id === 'dog') {
    for (const lz of [-0.24, 0.24]) b.add(PRIM.tiny, o({ pos: L(-0.02, hy - 0.02, lz), scale: [0.07 * s, 0.15 * s, 0.05 * s], color: sp.ear }));
  } else if (sp.id === 'frog') {
    for (const lz of [-0.11, 0.11]) b.add(PRIM.tiny, o({ pos: L(0.08, hy + 0.18, lz), scale: 0.09 * s, color: sp.head }));
  }
  // bubble helmet
  glass.add(HELMET, { pos: L(0.01, hy + 0.02, 0), scale: 0.37 * s, anim });
}

/** Little cartoon space plant: stem + glowing bulb(s). */
function spacePlant(b, glow, x, y, z, rand, color) {
  const h = 1.2 + rand() * 2.2;
  const lean = (rand() - 0.5) * 0.5;
  const top = [x + lean, y + h, z + lean * 0.5];
  b.strut(PRIM.cylLo, [x, y, z], top, 0.08 + rand() * 0.05, '#3ddc84');
  for (let k = 0; k < 2; k++) {
    const a = rand() * TAU;
    b.add(PRIM.sphereLo, { pos: [x + Math.cos(a) * 0.35, y + 0.3 + k * 0.35, z + Math.sin(a) * 0.35], scale: [0.35, 0.12, 0.22], rot: [0, a, 0.3], color: '#20d3a8' });
  }
  glow.add(PRIM.sphereLo, { pos: top, scale: 0.28 + rand() * 0.22, color, shade: (px, py, pz, n) => 0.75 + 0.4 * Math.max(0, n.y) });
  return top;
}

// ---------------------------------------------------------------------------------------

export function buildMoonProps(track, heightAt, site, { quality = 'medium', seats = [] } = {}) {
  const rand = prng(7070);
  const parts = new MoonParts();
  const glass = new MoonParts();
  const glow = new MoonParts();
  const crowd = new MoonParts();
  const lights = [];
  const crowdBudget = quality === 'low' ? 80 : quality === 'medium' ? 150 : 220;
  const crowdSpots = []; // {x, y, z, fx, fz, hop, prio}
  const group = new THREE.Group();
  group.name = 'moon-props';
  const roadY = (x, z) => track.py[track.nearestSample(-1, x, z)];

  // ---- tunnel dome -------------------------------------------------------------------
  const dome = site.dome;
  let tunnel = null;
  if (dome) {
    const cy = roadY(dome.x, dome.z) - 0.14;
    // samples inside the dome footprint
    const inside = [];
    for (let i = 0; i < track.n; i++) {
      if (Math.hypot(track.px[i] - dome.x, track.pz[i] - dome.z) < dome.r + 1) inside.push(i);
    }
    const near = (x, z) => {
      let best = Infinity;
      let bi = -1;
      for (const i of inside) {
        const d = Math.hypot(track.px[i] - x, track.pz[i] - z);
        if (d < best) {
          best = d;
          bi = i;
        }
      }
      return { d: best, i: bi };
    };
    const wl = (i) => track.pw[i] + KERB_WIDTH + track.pr[i];
    const portalH = 7.6;
    const cut = (x, y, z) => {
      const q = near(x, z);
      return q.i >= 0 && q.d < wl(q.i) + 1.6 && y < cy + portalH + 0.4;
    };
    glass.add(domeShell(dome.x, cy, dome.z, dome.r, dome.h, { segU: 40, segV: 12, cut }));
    domeFrame(parts, dome.x, cy, dome.z, dome.r, dome.h, { ribs: 12, rings: [0.35, 0.7], cut, thick: 0.22 });
    // top cap + beacon
    parts.add(PRIM.cyl, { pos: [dome.x, cy + dome.h + 0.3, dome.z], scale: [2.2, 0.8, 2.2], color: P.domeFrame });
    lights.push({ x: dome.x, y: cy + dome.h + 1.1, z: dome.z, color: '#ff4dd2', size: 1.6, mode: 'blink', rate: 0.7 });
    // portals where the road crosses the rim
    const portals = inside.length ? [inside[0], inside[inside.length - 1]] : [];
    const hazard = ['#ff8c1a', '#2b2d44'];
    for (const i of portals) {
      // walk inwards until the shell is high enough above the portal (2/3 of the opening)
      const x = track.px[i];
      const z = track.pz[i];
      const y = track.py[i];
      const tx = track.tx[i];
      const tz = track.tz[i];
      const nx = track.nx[i];
      const nz = track.nz[i];
      const half = wl(i) + 1.1;
      const heading = Math.atan2(tz, tx);
      // posts with hazard stripes
      for (const side of [-1, 1]) {
        const px = x + nx * half * side;
        const pz = z + nz * half * side;
        for (let k = 0; k < 6; k++) {
          parts.add(PRIM.box, { pos: [px, y + 0.65 + k * 1.25, pz], rot: [0, -heading, 0], scale: [1.4, 1.25, 1.0], color: hazard[k % 2] });
        }
        lights.push({ x: px - tx * 0.75, y: y + portalH + 0.2, z: pz - tz * 0.75, color: '#ffd21f', size: 0.9, mode: 'blink', rate: 1.1, phase: side * 0.25 });
      }
      // top beam (rounded) + neon strip underneath
      const len = half * 2 + 1.4;
      parts.add(PRIM.cyl, { pos: [x, y + portalH + 0.4, z], scale: [0.9, len, 0.9], color: P.domeFrame, quat: new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(nx, 0, nz)) });
      glow.add(PRIM.box, { pos: [x - tx * 0.55, y + portalH - 0.45, z - tz * 0.55], rot: [0, -heading, 0], scale: [0.15, 0.25, half * 2], color: '#61f3ff' });
      glow.add(PRIM.box, { pos: [x + tx * 0.55, y + portalH - 0.45, z + tz * 0.55], rot: [0, -heading, 0], scale: [0.15, 0.25, half * 2], color: '#ff4dd2' });
    }
    // tunnel walls with neon tops and glass panes above (crowd watches through the glass)
    const tunnelSet = new Set(inside);
    const walls = [];
    for (let k = 0; k < inside.length; k++) {
      const i = inside[k];
      if (Math.hypot(track.px[i] - dome.x, track.pz[i] - dome.z) > dome.r - 1.2) continue;
      walls.push(i);
    }
    const SEG = 2;
    for (let k = 0; k < walls.length; k += SEG) {
      const i = walls[k];
      const heading = Math.atan2(track.tz[i], track.tx[i]);
      for (const side of [-1, 1]) {
        const off = (wl(i) + 0.2) * side;
        const x = track.px[i] + track.nx[i] * off;
        const z = track.pz[i] + track.nz[i] * off;
        const y = track.py[i];
        parts.add(PRIM.box, { pos: [x, y + 0.55, z], rot: [0, -heading, 0], scale: [SEG * track.spacing + 0.05, 1.1, 0.4], color: k % 4 ? '#e8e8f4' : '#c9c4e6' });
        glow.add(PRIM.box, { pos: [x, y + 1.14, z], rot: [0, -heading, 0], scale: [SEG * track.spacing + 0.05, 0.1, 0.44], color: side < 0 ? '#61f3ff' : '#ff4dd2' });
        glass.add(PRIM.box, { pos: [x + track.nx[i] * 0.05 * side, y + 2.0, z + track.nz[i] * 0.05 * side], rot: [0, -heading, 0], scale: [SEG * track.spacing, 1.6, 0.06] });
        if (k % 6 === 0) parts.add(PRIM.box, { pos: [x, y + 2.0, z], rot: [0, -heading, 0], scale: [0.14, 1.7, 0.14], color: '#8c88a3' });
      }
      // gallery spectators: two rows behind the glass on both sides
      if (k % 2 === 0) {
        for (const side of [-1, 1]) {
          for (const [row, dy] of [[2.3, 0], [4.2, 0.7]]) {
            const off = (wl(i) + row) * side;
            const x = track.px[i] + track.nx[i] * off + track.tx[i] * (rand() - 0.5) * 0.6;
            const z = track.pz[i] + track.nz[i] * off + track.tz[i] * (rand() - 0.5) * 0.6;
            crowdSpots.push({ x, y: track.py[i] + dy, z, fx: -track.nx[i] * side, fz: -track.nz[i] * side, hop: 0.35, prio: 2 });
          }
        }
      }
    }
    // gallery risers + space garden inside the dome
    for (let k = 0; k < walls.length; k += 3) {
      const i = walls[k];
      const heading = Math.atan2(track.tz[i], track.tx[i]);
      for (const side of [-1, 1]) {
        const off = (wl(i) + 4.2) * side;
        parts.add(PRIM.box, { pos: [track.px[i] + track.nx[i] * off, track.py[i] + 0.33, track.pz[i] + track.nz[i] * off], rot: [0, -heading, 0], scale: [3 * track.spacing + 0.1, 0.7, 2.0], color: k % 2 ? '#a66cff' : '#61f3ff' });
      }
    }
    const gardenCols = ['#ff4dd2', '#61f3ff', '#ffd21f', '#b6ff2b'];
    for (let k = 0; k < 60; k++) {
      const a = rand() * TAU;
      const d = Math.sqrt(rand()) * (dome.r - 3);
      const x = dome.x + Math.cos(a) * d;
      const z = dome.z + Math.sin(a) * d;
      const q = near(x, z);
      if (q.d < wl(q.i) + 6.5) continue;
      const hmax = dome.h * Math.sqrt(Math.max(0, 1 - (d / dome.r) ** 2));
      if (hmax < 4.5) continue;
      const top = spacePlant(parts, glow, x, cy, z, rand, gardenCols[k % 4]);
      if (k % 3 === 0) lights.push({ x: top[0], y: top[1] + 0.1, z: top[2], color: gardenCols[k % 4], size: 1.2, mode: 'pulse', rate: 0.4, phase: rand() });
    }
    // glowing floor ring inside the dome
    glow.add(PRIM.cylLo, { pos: [dome.x, cy + 0.03, dome.z], scale: [dome.r - 0.6, 0.02, dome.r - 0.6], color: '#163b4a' });
    tunnel = { set: tunnelSet, skip: (i) => tunnelSet.has(i) && Math.hypot(track.px[i] - dome.x, track.pz[i] - dome.z) < dome.r + 2 };
  }

  // ---- small domes + habs ---------------------------------------------------------------
  for (const d of site.domes) {
    const y = heightAt(d.x, d.z) - 0.05;
    glass.add(domeShell(d.x, y, d.z, d.r, d.h, { segU: 22, segV: 8 }));
    domeFrame(parts, d.x, y, d.z, d.r, d.h, { ribs: 6, rings: [0.5], thick: 0.1 });
    // glowing interior: floor disc + plants + lamp
    glow.add(PRIM.cylLo, { pos: [d.x, y + 0.04, d.z], scale: [d.r - 0.4, 0.03, d.r - 0.4], color: new THREE.Color(d.glow).multiplyScalar(0.45) });
    for (let k = 0; k < Math.round(d.r * 0.8); k++) {
      const a = rand() * TAU;
      const rr = Math.sqrt(rand()) * d.r * 0.6;
      spacePlant(parts, glow, d.x + Math.cos(a) * rr, y, d.z + Math.sin(a) * rr, rand, [d.glow, '#ffffff', '#ff4dd2'][k % 3]);
    }
    lights.push({ x: d.x, y: y + d.h * 0.55, z: d.z, color: d.glow, size: d.r * 0.9, mode: 'pulse', rate: 0.25, phase: rand() });
    lights.push({ x: d.x, y: y + d.h + 0.4, z: d.z, color: '#ff4dd2', size: 0.8, mode: 'blink', rate: 0.6, phase: rand() });
    parts.add(PRIM.cylLo, { pos: [d.x, y + d.h + 0.1, d.z], scale: [0.7, 0.4, 0.7], color: P.domeFrame });
    // airlock door facing the road (if trackside) or +x
    const fx = d.fx ?? 1;
    const fz = d.fz ?? 0;
    const yaw = Math.atan2(-fz, fx);
    parts.add(PRIM.box, { pos: [d.x + fx * (d.r + 0.6), y + 1.2, d.z + fz * (d.r + 0.6)], rot: [0, yaw, 0], scale: [2.2, 2.4, 2.6], color: '#e8e8f4' });
    glow.add(PRIM.box, { pos: [d.x + fx * (d.r + 1.75), y + 1.1, d.z + fz * (d.r + 1.75)], rot: [0, yaw, 0], scale: [0.06, 1.7, 1.4], color: '#ffd76a' });
    if (d.hab) {
      // hab: two lying modules with portholes, a connecting tube and solar panels
      for (const [a, len] of [[0.6, 9], [2.6, 7]]) {
        const ax = Math.cos(a);
        const az = Math.sin(a);
        const mx = d.x + ax * (d.r + len / 2 - 0.5);
        const mz = d.z + az * (d.r + len / 2 - 0.5);
        const my = heightAt(mx, mz) + 2.2;
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(ax, 0, az));
        parts.add(PRIM.cyl, { pos: [mx, my, mz], quat: q, scale: [2.1, len, 2.1], color: '#fffaf0' });
        parts.add(PRIM.cyl, { pos: [mx, my, mz], quat: q, scale: [2.18, 0.5, 2.18], color: '#ff8c1a' });
        for (const end of [-1, 1]) parts.add(PRIM.sphereLo, { pos: [mx + ax * (len / 2) * end, my, mz + az * (len / 2) * end], scale: [2.1, 2.1, 2.1], color: '#fffaf0' });
        for (let w = -1; w <= 1; w++) {
          for (const side of [-1, 1]) {
            glow.add(PRIM.sphereLo, { pos: [mx + ax * w * 2.6 - az * 2.05 * side, my + 0.3, mz + az * w * 2.6 + ax * 2.05 * side], scale: [0.45, 0.45, 0.45], color: '#ffd76a' });
          }
        }
        for (const side of [-1, 1]) parts.add(PRIM.cylLo, { pos: [mx - az * 1.3 * side, my - 1.6, mz + ax * 1.3 * side], scale: [0.25, 1.6, 0.25], color: '#8c88a3' });
      }
      for (let k = 0; k < 3; k++) {
        const a = 4.2 + k * 0.45;
        const px = d.x + Math.cos(a) * (d.r + 6);
        const pz = d.z + Math.sin(a) * (d.r + 6);
        const py = heightAt(px, pz);
        parts.add(PRIM.cylLo, { pos: [px, py + 1, pz], scale: [0.12, 2, 0.12], color: '#8c88a3' });
        parts.add(PRIM.box, { pos: [px, py + 2.1, pz], rot: [0.5, a, 0], scale: [3.2, 0.12, 2.0], color: '#2f4bd8' });
        parts.add(PRIM.box, { pos: [px, py + 2.1, pz], rot: [0.5, a, 0], scale: [3.35, 0.08, 0.12], color: '#e8e8f4' });
      }
    }
  }

  // ---- radar dishes (spin) -------------------------------------------------------------
  for (const d of site.dishes) {
    const y = heightAt(d.x, d.z);
    parts.add(PRIM.cyl, { pos: [d.x, y + 0.3, d.z], scale: [1.4, 0.6, 1.4], color: '#8c88a3' });
    parts.add(PRIM.cyl, { pos: [d.x, y + 1.8, d.z], scale: [0.55, 3.0, 0.55], color: '#e8e8f4' });
    const spin = [d.x, d.z, 0.22 + rand() * 0.15, d.rot];
    const hy = y + 4.0;
    parts.add(PRIM.box, { pos: [d.x, hy - 0.4, d.z], scale: [1.4, 0.9, 1.0], color: '#ff8c1a', spin });
    const tilt = 0.75;
    const dir = new THREE.Vector3(Math.sin(tilt), Math.cos(tilt), 0).normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    const R = 4.2;
    parts.add(LATHE_DISH, { pos: [d.x + dir.x * 0.6, hy + dir.y * 0.6, d.z], quat: q, scale: [R, R * 1.1, R], color: '#fffaf0', spin });
    const feed = [d.x + dir.x * (R * 1.0), hy + dir.y * (R * 1.0), d.z];
    for (const a of [0, 2.1, 4.2]) {
      const rim = [d.x + dir.x * 0.6 + Math.cos(a) * R * 0.85 * dir.y, hy + dir.y * 0.6 - Math.cos(a) * R * 0.85 * dir.x, d.z + Math.sin(a) * R * 0.85];
      parts.strut(PRIM.cylLo, rim, feed, 0.07, '#e8e8f4', { spin });
    }
    parts.add(PRIM.sphereLo, { pos: feed, scale: 0.4, color: '#ff4dd2', spin });
    lights.push({ x: d.x, y: y + 3.4, z: d.z, color: '#b6ff2b', size: 0.6, mode: 'blink', rate: 0.9, phase: rand() });
  }

  // ---- antenna masts ------------------------------------------------------------------
  for (const a of site.antennas) {
    const y = heightAt(a.x, a.z);
    parts.add(HEX, { pos: [a.x, y + 0.3, a.z], scale: [2.0, 0.6, 2.0], color: '#8c88a3' });
    const top = mast(parts, a.x, y + 0.5, a.z, a.h, { w: 1.1 });
    parts.add(PRIM.sphereLo, { pos: top, scale: 0.5, color: '#e8e8f4' });
    parts.add(PRIM.cylLo, { pos: [top[0], top[1] + 1.8, top[2]], scale: [0.07, 3.6, 0.07], color: '#e8e8f4' });
    // little dish on the side, spinning
    const spin = [a.x, a.z, 0.6, rand() * TAU];
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.8, 0.6, 0).normalize());
    parts.add(LATHE_DISH, { pos: [a.x + 0.9, top[1] - 2.2, a.z], quat: q, scale: [1.3, 1.3, 1.3], color: '#fffaf0', spin });
    lights.push({ x: top[0], y: top[1] + 3.8, z: top[2], color: '#ff3b3b', size: 1.4, mode: 'blink', rate: 0.5, phase: rand() });
    lights.push({ x: top[0], y: y + a.h * 0.55, z: top[2], color: '#ff3b3b', size: 0.9, mode: 'blink', rate: 0.5, phase: rand() });
  }

  // ---- landing pads + parked landers ---------------------------------------------------
  for (const p of site.pads) {
    const y = heightAt(p.x, p.z);
    parts.add(HEX, { pos: [p.x, y + 0.25, p.z], rot: [0, 0.3, 0], scale: [p.r, 0.5, p.r], color: '#3b3d58' });
    parts.add(HEX, { pos: [p.x, y + 0.52, p.z], rot: [0, 0.3, 0], scale: [p.r * 0.62, 0.06, p.r * 0.62], color: '#ffd21f' });
    parts.add(HEX, { pos: [p.x, y + 0.56, p.z], rot: [0, 0.3, 0], scale: [p.r * 0.5, 0.06, p.r * 0.5], color: '#3b3d58' });
    const segs = 12;
    for (let k = 0; k < segs; k++) {
      const a = (k / segs) * TAU;
      const rx = p.x + Math.cos(a) * (p.r - 0.5);
      const rz = p.z + Math.sin(a) * (p.r - 0.5);
      lights.push({ x: rx, y: y + 0.75, z: rz, color: k % 2 ? '#61f3ff' : '#ffd21f', size: 0.7, mode: 'chase', rate: 0.8, phase: k / segs });
    }
    if (p.lander) {
      const ly = y + 0.55;
      parts.add(HEX, { pos: [p.x, ly + 2.4, p.z], scale: [2.0, 1.8, 2.0], color: '#ffd21f' });
      parts.add(PRIM.sphereLo, { pos: [p.x, ly + 3.8, p.z], scale: [1.6, 1.3, 1.6], color: '#fffaf0' });
      glow.add(PRIM.sphereLo, { pos: [p.x + (p.fx ?? 1) * 1.3, ly + 4.0, p.z + (p.fz ?? 0) * 1.3], scale: [0.5, 0.45, 0.5], color: '#61f3ff' });
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * TAU + 0.4;
        const foot = [p.x + Math.cos(a) * 3.0, ly + 0.1, p.z + Math.sin(a) * 3.0];
        parts.strut(PRIM.cylLo, [p.x + Math.cos(a) * 1.5, ly + 2.2, p.z + Math.sin(a) * 1.5], foot, 0.12, '#e8e8f4');
        parts.add(PRIM.cylLo, { pos: foot, scale: [0.45, 0.12, 0.45], color: '#8c88a3' });
      }
      parts.add(PRIM.cylLo, { pos: [p.x, ly + 5.4, p.z], scale: [0.06, 1.6, 0.06], color: '#e8e8f4' });
      lights.push({ x: p.x, y: ly + 6.3, z: p.z, color: '#ff8c1a', size: 0.8, mode: 'flash', rate: 0.9, phase: rand() });
    }
    // a couple of ground crew astronauts by the pad
    for (let k = 0; k < 3; k++) {
      const a = rand() * TAU;
      const x = p.x + Math.cos(a) * (p.r + 1.5);
      const z = p.z + Math.sin(a) * (p.r + 1.5);
      crowdSpots.push({ x, y: heightAt(x, z), z, fx: p.fx ?? 1, fz: p.fz ?? 0, hop: 0.6, prio: 1 });
    }
  }

  // ---- rover ------------------------------------------------------------------------------
  if (site.rover) {
    const r = site.rover;
    const y = heightAt(r.x, r.z);
    const yaw = Math.atan2(-r.fz, r.fx) + Math.PI / 2;
    const fx = Math.cos(-yaw);
    const fz = Math.sin(-yaw);
    const L = (a, h, b) => [r.x + fx * a - fz * b, y + h, r.z + fz * a + fx * b];
    parts.add(PRIM.box, { pos: L(0, 1.1, 0), rot: [0, yaw, 0], scale: [3.6, 0.8, 2.0], color: '#fffaf0' });
    parts.add(PRIM.box, { pos: L(0.6, 1.75, 0), rot: [0, yaw, 0], scale: [1.6, 0.6, 1.7], color: '#ff8c1a' });
    glow.add(PRIM.box, { pos: L(1.42, 1.8, 0), rot: [0, yaw, 0], scale: [0.06, 0.35, 1.4], color: '#61f3ff' });
    parts.add(PRIM.box, { pos: L(-0.9, 1.65, 0), rot: [0.0, yaw, 0.15], scale: [1.6, 0.06, 2.2], color: '#2f4bd8' });
    for (const a of [-1.2, 0, 1.2]) {
      for (const b of [-1.15, 1.15]) {
        parts.add(PRIM.cyl, { pos: L(a, 0.45, b), rot: [Math.PI / 2, yaw, 0], scale: [0.45, 0.35, 0.45], color: '#3b3d58' });
      }
    }
    parts.add(PRIM.cylLo, { pos: L(-1.3, 2.4, 0.6), scale: [0.05, 1.6, 0.05], color: '#e8e8f4' });
    lights.push({ x: L(0.6, 2.2, 0)[0], y: y + 2.2, z: L(0.6, 2.2, 0)[2], color: '#ff8c1a', size: 0.7, mode: 'flash', rate: 1.6 });
    for (let k = 0; k < 2; k++) crowdSpots.push({ ...(() => { const p = L(-0.5 + k * 1.6, 0, 2.3); return { x: p[0], y: heightAt(p[0], p[2]), z: p[2] }; })(), fx: r.fx, fz: r.fz, hop: 0.7, prio: 1 });
  }

  // ---- the big infield rocket -------------------------------------------------------------
  if (site.rocket) {
    const rk = site.rocket;
    const y = heightAt(rk.x, rk.z);
    const s = (rk.h || 38) / 26;
    parts.add(HEX, { pos: [rk.x, y + 0.5, rk.z], scale: [9, 1.0, 9], color: '#3b3d58' });
    parts.add(HEX, { pos: [rk.x, y + 1.05, rk.z], scale: [6.5, 0.1, 6.5], color: '#ffd21f' });
    rocketParts(parts, { x: rk.x, y: y + 1.1, z: rk.z, s });
    const top = mast(parts, rk.x + 7.5, y + 1, rk.z, 26 * s * 0.8, { w: 1.6, color: '#ff8c1a', r: 0.12 });
    for (const hh of [0.35, 0.6]) parts.strut(PRIM.cylLo, [rk.x + 7.0, y + 1 + 26 * s * 0.8 * hh, rk.z], [rk.x + 2.6 * s, y + 1 + 26 * s * 0.8 * hh, rk.z], 0.2, '#e8e8f4');
    lights.push({ x: top[0], y: top[1] + 0.4, z: top[2], color: '#ff3b3b', size: 1.4, mode: 'blink', rate: 0.6 });
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU;
      lights.push({ x: rk.x + Math.cos(a) * 8.6, y: y + 1.2, z: rk.z + Math.sin(a) * 8.6, color: '#ffd21f', size: 0.8, mode: 'chase', rate: 0.5, phase: k / 8 });
    }
  }

  // ---- jump flag (waving) + jump marker posts ----------------------------------------
  if (site.flag) {
    const f = site.flag;
    const y = heightAt(f.x, f.z);
    parts.add(PRIM.cylLo, { pos: [f.x, y + 3.5, f.z], scale: [0.09, 7, 0.09], color: '#e8e8f4' });
    parts.add(PRIM.sphereLo, { pos: [f.x, y + 7.1, f.z], scale: 0.22, color: '#ffd21f' });
    const fy = y + 6.0;
    const W = 3.4;
    const animFn = (x) => {
      const d = Math.max(0, x - f.x);
      return [d * 0.9, 0, d * 0.06, 0];
    };
    parts.add(FLAG, { pos: [f.x + W / 2 + 0.1, fy, f.z], scale: [W, 2.0, 0.06], color: '#ff8c1a', animFn });
    parts.add(PRIM.cyl, { pos: [f.x + W / 2 + 0.2, fy, f.z], rot: [Math.PI / 2, 0, 0], scale: [0.65, 0.1, 0.65], color: '#ffd21f', animFn });
    parts.add(PRIM.sphereLo, { pos: [f.x + W / 2 + 0.2, fy + 0.1, f.z], scale: [0.3, 0.3, 0.08], color: '#fffaf0', animFn });
  }

  // ---- crystals ---------------------------------------------------------------------------
  for (const c of site.crystals) {
    const y = heightAt(c.x, c.z);
    const k = 3 + Math.floor(rand() * 3);
    for (let j = 0; j < k; j++) {
      const a = rand() * TAU;
      const d = j === 0 ? 0 : 0.5 + rand() * 0.8;
      const h = c.s * (j === 0 ? 2.2 : 1 + rand());
      glow.add(OCTA, {
        pos: [c.x + Math.cos(a) * d * c.s, y + h * 0.4, c.z + Math.sin(a) * d * c.s],
        rot: [(rand() - 0.5) * 0.6, a, (rand() - 0.5) * 0.6],
        scale: [0.35 * c.s, h, 0.35 * c.s],
        color: c.col,
        shade: (px, py, pz, n) => 0.6 + 0.55 * Math.max(0, n.y + n.x * 0.3),
      });
    }
    lights.push({ x: c.x, y: y + c.s * 1.4, z: c.z, color: c.col, size: 2.4 * c.s, mode: 'pulse', rate: 0.3, phase: rand() });
  }

  // ---- crowd: paddock stand seats + trackside groups ------------------------------------
  for (const st of seats) crowdSpots.push({ x: st.x, y: st.y, z: st.z, fx: st.fx, fz: st.fz, hop: 0.45, prio: 0 });
  // cheering groups at the jump and along the straight
  const jumpS = track.cpS?.[track.scenery?.jump?.cpCrest ?? 0] ?? 0;
  const groups = [jumpS - 25, jumpS + 30, 0.18 * track.length, 0.66 * track.length, 0.88 * track.length];
  for (const s of groups) {
    for (const side of [-1, 1]) {
      const c = track.sampleAt(s);
      const wl = c.w + KERB_WIDTH + c.r;
      for (let k = 0; k < 6; k++) {
        const a = (k - 2.5) * 1.3;
        const off = (wl + 2 + (k % 2) * 1.2) * side;
        const x = c.x + c.nx * off + c.tx * a;
        const z = c.z + c.nz * off + c.tz * a;
        if (site.clearance(x, z) < 1.2) continue;
        if (site.taken.some((t) => Math.hypot(x - t.x, z - t.z) < t.r)) continue;
        crowdSpots.push({ x, y: heightAt(x, z), z, fx: -c.nx * side, fz: -c.nz * side, hop: 0.7, prio: 1 });
      }
    }
  }
  // pick within budget: galleries + groups first, then a spread of stand seats
  const byPrio = [2, 1, 0].flatMap((p) => crowdSpots.filter((c) => c.prio === p));
  const keep = [];
  const hi = byPrio.filter((c) => c.prio > 0);
  const lo = byPrio.filter((c) => c.prio === 0);
  for (const c of hi) if (keep.length < crowdBudget * 0.7) keep.push(c);
  const room = crowdBudget - keep.length;
  const stepLo = lo.length > room ? lo.length / Math.max(1, room) : 1;
  for (let f = 0; f < lo.length && keep.length < crowdBudget; f += stepLo) keep.push(lo[Math.floor(f)]);
  for (const c of keep) astronaut(crowd, glass, c.x, c.y, c.z, c.fx, c.fz, rand, { hop: c.hop });

  // ---- meshes -----------------------------------------------------------------------------
  const partsMat = makeMoonToon({ rim: 0.3, name: 'moon-parts' });
  const partsMesh = new THREE.Mesh(parts.build(), partsMat);
  partsMesh.name = 'moon-parts';
  partsMesh.frustumCulled = false;
  group.add(partsMesh);
  // the crowd is its own mesh so it can drop its outline on medium (many tiny parts)
  const crowdMesh = new THREE.Mesh(crowd.empty ? new THREE.BufferGeometry() : crowd.build(), makeMoonToon({ rim: 0.35, name: 'moon-crowd' }));
  crowdMesh.name = 'moon-crowd';
  crowdMesh.frustumCulled = false;
  group.add(crowdMesh);
  const glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, fog: true, name: 'moon-glow' });
  const glowMesh = new THREE.Mesh(glow.build(), glowMat);
  glowMesh.name = 'moon-glow';
  glowMesh.userData.noOutline = true;
  group.add(glowMesh);
  const glassMesh = new THREE.Mesh(glass.build(), makeGlassMaterial({ color: P.dome }));
  glassMesh.name = 'moon-glass';
  glassMesh.renderOrder = 3;
  glassMesh.frustumCulled = false;
  glassMesh.userData.noOutline = true;
  group.add(glassMesh);

  const outlines = [];
  /** Outline the props (thickness) and, when crowdThickness > 0, the crowd too. */
  function setOutline(thickness, crowdThickness = 0) {
    for (const o of outlines.splice(0)) {
      o.parent?.remove(o);
      o.material.dispose();
    }
    if (thickness > 0) outlines.push(addMoonOutline(partsMesh, thickness));
    if (crowdThickness > 0 && !crowd.empty) outlines.push(addMoonOutline(crowdMesh, crowdThickness));
  }

  return {
    group,
    parts: partsMesh,
    lights,
    tunnel,
    crowd: keep.length,
    setOutline,
  };
}

// ---------------------------------------------------------------------------------------
/** Instanced cartoon moon rocks in the scenery rock zones (+ crater rims). */
export function buildMoonRocks(track, heightAt, site, { quality = 'medium', outline = 0.05 } = {}) {
  const sc = track.scenery || {};
  const rand = prng(9191);
  const base = new THREE.IcosahedronGeometry(1, 0);
  const p = base.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const f = 0.78 + ((Math.imul(i + 5, 2246822519) >>> 0) % 1000) / 2800;
    p.setXYZ(i, p.getX(i) * f, Math.max(-0.3, p.getY(i)) * f * 0.7, p.getZ(i) * f);
  }
  const geo = base.index ? base.toNonIndexed() : base;
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  const spots = [];
  const mult = quality === 'low' ? 0.5 : quality === 'medium' ? 0.8 : 1;
  const ok = (x, z, r) => site.clearance(x, z) > r + 3 && !site.taken.some((t) => Math.hypot(x - t.x, z - t.z) < t.r + r);
  for (const zn of sc.rocks || []) {
    const k = Math.round(Math.PI * zn.r * zn.r * zn.density * mult);
    for (let j = 0; j < k; j++) {
      const a = rand() * TAU;
      const d = Math.sqrt(rand()) * zn.r;
      const x = zn.x + Math.cos(a) * d;
      const z = zn.z + Math.sin(a) * d;
      const s = 0.4 + rand() * rand() * 3.2;
      if (ok(x, z, s)) spots.push([x, z, s]);
    }
  }
  for (const c of sc.craters || []) {
    const k = Math.round(c.r * 0.5 * mult);
    for (let j = 0; j < k; j++) {
      const a = rand() * TAU;
      const d = c.r * (1.0 + rand() * 0.35);
      const x = c.x + Math.cos(a) * d;
      const z = c.z + Math.sin(a) * d;
      const s = 0.4 + rand() * 1.8;
      if (ok(x, z, s)) spots.push([x, z, s]);
    }
  }
  // small boulder clusters along both sides of the circuit (the chase view sees the near
  // ground most: it should not be an empty plain)
  const every = Math.max(1, Math.round(11 / (track.spacing || 1)));
  for (let i = 0; i < track.n; i += every) {
    for (const side of [-1, 1]) {
      if (rand() > 0.45 * (mult + 0.2)) continue;
      const wall = track.pw[i] + track.pr[i] + 1.2;
      const off = (wall + 3 + rand() * 9) * side;
      const cx = track.px[i] + track.nx[i] * off;
      const cz = track.pz[i] + track.nz[i] * off;
      const nR = 1 + Math.floor(rand() * 3);
      for (let j = 0; j < nR; j++) {
        const x = cx + (rand() - 0.5) * 3;
        const z = cz + (rand() - 0.5) * 3;
        const s = (j === 0 ? 0.7 : 0.35) + rand() * (j === 0 ? 0.9 : 0.45);
        if (ok(x, z, s)) spots.push([x, z, s, true]);
      }
    }
  }
  const mat = makeToonMaterial({ color: 0xffffff, rim: 0.25, shared: false, name: 'moon-rocks' });
  mat.flatShading = true;
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
  const m4 = new THREE.Matrix4();
  const qt = new THREE.Quaternion();
  const e = new THREE.Euler();
  const c = new THREE.Color();
  const tones = [P.rock, '#8c88a3', '#7c7896', '#a7a2bb', '#9a8fc0', '#6a6590'];
  const nearTones = ['#6a6590', '#7c7896', '#5e5880', '#8c88a3'];
  spots.forEach(([x, z, s, near], i) => {
    e.set((rand() - 0.5) * 0.5, rand() * TAU, (rand() - 0.5) * 0.5);
    qt.setFromEuler(e);
    m4.compose(new THREE.Vector3(x, heightAt(x, z) + s * 0.05, z), qt, new THREE.Vector3(s * (0.9 + rand() * 0.5), s * (0.7 + rand() * 0.5), s * (0.9 + rand() * 0.5)));
    mesh.setMatrixAt(i, m4);
    // trackside boulders are a little darker than the regolith so they read at speed
    c.set(near ? nearTones[Math.floor(rand() * nearTones.length)] : tones[Math.floor(rand() * tones.length)]).multiplyScalar(0.9 + rand() * 0.2);
    mesh.setColorAt(i, c);
  });
  mesh.count = spots.length;
  mesh.name = 'moon-rocks';
  mesh.computeBoundingSphere?.();
  if (outline > 0) addOutline(mesh, { thickness: outline });
  return mesh;
}

// ---------------------------------------------------------------------------------------
/**
 * Background rocket launches: one rocket per launch pad (instanced) that rises out of its
 * silo, idles, ignites (smoke ring), lifts off on a gentle arc and vanishes high up; then
 * the next one rises. Pads take turns (period ~24 s, staggered).
 */
export function buildLaunches(track, heightAt, site, puffs, lights, { outline = 0.08 } = {}) {
  const pads = site.launchPads;
  const group = new THREE.Group();
  group.name = 'moon-launches';
  const statics = new MoonParts();
  const rockets = [];
  pads.forEach((p, k) => {
    const y = heightAt(p.x, p.z);
    statics.add(HEX, { pos: [p.x, y + 0.6, p.z], scale: [p.r, 1.2, p.r], color: '#3b3d58' });
    statics.add(HEX, { pos: [p.x, y + 1.25, p.z], scale: [p.r * 0.45, 0.1, p.r * 0.45], color: '#ffd21f' });
    statics.add(PRIM.cylLo, { pos: [p.x, y + 1.3, p.z], scale: [p.r * 0.32, 0.12, p.r * 0.32], color: '#1b1030' });
    const top = mast(statics, p.x + 8.5, y + 1.2, p.z, 30, { w: 1.8, color: k % 2 ? '#ff8c1a' : '#ff4dd2', r: 0.14 });
    statics.strut(PRIM.cylLo, [p.x + 8, y + 24, p.z], [p.x + 2.6, y + 24, p.z], 0.25, '#e8e8f4');
    lights.push({ x: top[0], y: top[1] + 0.5, z: top[2], color: '#ff3b3b', size: 2.2, mode: 'blink', rate: 0.5, phase: k * 0.3 });
    for (let j = 0; j < 10; j++) {
      const a = (j / 10) * TAU;
      lights.push({ x: p.x + Math.cos(a) * (p.r - 0.6), y: y + 1.4, z: p.z + Math.sin(a) * (p.r - 0.6), color: '#ffd21f', size: 1.4, mode: 'chase', rate: 0.7, phase: j / 10 });
    }
    const drift = new THREE.Vector3(p.x - (site.dome?.x ?? 0), 0, p.z - (site.dome?.z ?? 0)).setY(0).normalize();
    rockets.push({ x: p.x, y: y + 1.3, z: p.z, period: 24, offset: k * 8, drift, smokeT: 0, ventT: 0 });
  });
  const staticMesh = new THREE.Mesh(statics.build(), makeMoonToon({ rim: 0.25, name: 'moon-launch-pads' }));
  staticMesh.name = 'launch-pads';
  group.add(staticMesh);
  if (outline > 0) addMoonOutline(staticMesh, outline);

  // rocket + flame instances
  const rb = new MoonParts();
  rocketParts(rb, { s: 1, trim: '#61f3ff', accent: '#ff4dd2' });
  const rgeo = rb.build();
  rgeo.deleteAttribute('aAnim');
  rgeo.deleteAttribute('aSpin');
  const rmat = makeToonMaterial({ vertexColors: true, rim: 0.35, fog: false, shared: false, name: 'launch-rockets' });
  const rmesh = new THREE.InstancedMesh(rgeo, rmat, Math.max(1, rockets.length));
  rmesh.name = 'launch-rockets';
  rmesh.frustumCulled = false;
  const cols = ['#ffffff', '#ffe0f4', '#e0fbff'];
  rockets.forEach((r, i) => rmesh.setColorAt(i, new THREE.Color(cols[i % 3])));
  group.add(rmesh);
  if (outline > 0) addOutline(rmesh, { thickness: outline * 1.5 });
  // flame: open cone, wide end at the nozzle (y = 0), tip 9 m below; white-hot core fading
  // to orange / pink (vertex colours > 1 so it blooms through tone mapping)
  const fgeo = new THREE.ConeGeometry(2.1, 12, 10, 1, true);
  fgeo.rotateX(Math.PI);
  fgeo.translate(0, -6, 0);
  {
    const pos = fgeo.getAttribute('position');
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, Math.max(0, -pos.getY(i) / 12));
      c.set('#fff7c0').lerp(new THREE.Color('#ff8c1a'), t).lerp(new THREE.Color('#ff4dd2'), t * t * 0.6);
      col.set([c.r * 2, c.g * 2, c.b * 2], i * 3);
    }
    fgeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  const fmat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide, name: 'rocket-flames' });
  const fmesh = new THREE.InstancedMesh(fgeo, fmat, Math.max(1, rockets.length));
  fmesh.name = 'rocket-flames';
  fmesh.frustumCulled = false;
  fmesh.userData.noOutline = true;
  group.add(fmesh);

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const zero = new THREE.Vector3(0, 0, 0);
  const smokeCol = ['#fffaf0', '#e8e4f8', '#ffd9a0'];
  let launches = 0;

  function update(time, dt) {
    rockets.forEach((r, i) => {
      const lt = (((time + r.offset) % r.period) + r.period) % r.period;
      let y = r.y;
      let alt = 0;
      let pitch = 0;
      let s = 1;
      let flame = 0;
      if (lt < 2.5) {
        // rising out of the silo
        const f = lt / 2.5;
        y = r.y - 26 * (1 - f * f * (3 - 2 * f));
      } else if (lt >= 12) {
        const ft = lt - 12;
        alt = 0.5 * 5.0 * ft * ft;
        pitch = Math.min(0.55, alt / 900);
        flame = Math.min(1, ft * 3);
        s = lt > r.period - 1.5 ? Math.max(0.001, (r.period - lt) / 1.5) : 1;
        if (r.launched !== Math.floor((time + r.offset) / r.period)) {
          r.launched = Math.floor((time + r.offset) / r.period);
          launches++;
          // ignition ring of smoke
          for (let k = 0; k < 18; k++) {
            const a = (k / 18) * TAU;
            puffs.emit(r.x + Math.cos(a) * 3, r.y + 1, r.z + Math.sin(a) * 3, Math.cos(a) * 9, 1.5 + Math.random() * 2, Math.sin(a) * 9, smokeCol[k % 3], 6 + Math.random() * 4, 3.2, { gravity: -0.3, growth: 2.2 });
          }
        }
      }
      const side = alt * 0.0 + Math.pow(alt, 1.35) * 0.04;
      const px = r.x + r.drift.x * side;
      const pz = r.z + r.drift.z * side;
      const py = y + alt;
      // tilt towards the drift direction
      const axis = v.set(r.drift.z, 0, -r.drift.x);
      q.setFromAxisAngle(axis.lengthSq() > 0 ? axis.normalize() : v.set(1, 0, 0), -pitch);
      m4.compose(sc.set(px, py, pz), q, new THREE.Vector3(s, s, s));
      rmesh.setMatrixAt(i, m4);
      if (flame > 0 && s > 0.01) {
        const fl = flame * (0.85 + Math.random() * 0.3);
        const bottom = new THREE.Vector3(0, 0.3, 0).applyQuaternion(q).multiplyScalar(s).add(sc);
        m4.compose(bottom, q, new THREE.Vector3(s * (0.9 + Math.random() * 0.2), s * fl * (1.2 + Math.min(1, alt / 60)), s * (0.9 + Math.random() * 0.2)));
        fmesh.setMatrixAt(i, m4);
        // smoke trail
        r.smokeT -= dt;
        if (r.smokeT <= 0 && alt < 420) {
          r.smokeT = 0.05;
          const dn = new THREE.Vector3(0, -2.5, 0).applyQuaternion(q).add(bottom);
          puffs.emit(dn.x + (Math.random() - 0.5) * 1.5, dn.y, dn.z + (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 2, -4 - Math.random() * 3, (Math.random() - 0.5) * 2, smokeCol[Math.floor(Math.random() * 3)], 4.5 + alt * 0.012, 3.0, { gravity: 0.6, growth: 2.4 });
        }
      } else {
        m4.compose(zero, q.identity(), zero.clone());
        fmesh.setMatrixAt(i, m4);
        // venting before launch
        if (lt > 8.5 && lt < 12) {
          r.ventT -= dt;
          if (r.ventT <= 0) {
            r.ventT = 0.18;
            const a = Math.random() * TAU;
            puffs.emit(r.x + Math.cos(a) * 2.3, r.y + 2 + Math.random() * 3, r.z + Math.sin(a) * 2.3, Math.cos(a) * 1.5, 0.4, Math.sin(a) * 1.5, '#fffaf0', 2.2, 1.6, { gravity: -0.4, growth: 1.4 });
          }
        }
      }
    });
    rmesh.instanceMatrix.needsUpdate = true;
    fmesh.instanceMatrix.needsUpdate = true;
  }
  return { group, update, rockets: rmesh, get launches() { return launches; } };
}
