// Cartoon mountain backdrop: big soft gumdrop peaks in lavender / periwinkle / lilac with
// wavy "icing" snow caps and a green skirt at the base, toon shaded (smooth normals, banded
// light), aerial haze baked into vertex colours (not fogged: they read as a skyline).
import * as THREE from 'three';
import { prng } from './noise.js';
import { SKY } from './sky.js';
import { makeToonMaterial, themePalette } from '../toon.js';

const PAL = themePalette('lake');
const HUES = ['#7b8fd1', '#8f86d9', '#6f9fd8', '#a08bd6', '#7fa0e0'].map((h) => new THREE.Color(h));
const FOREST = new THREE.Color('#3e9e2a');
const SNOW = new THREE.Color(PAL.snow);
const HAZE = new THREE.Color(SKY.horizon);
const FOG = new THREE.Color(PAL.fog);

function addPeak(pos, col, idx, rand, m, heightAt, haze) {
  const SEG = 28;
  const RINGS = 14;
  const base = pos.length / 3;
  const baseY = heightAt(m.x, m.z) - 8;
  const hue = HUES[Math.floor(rand() * HUES.length)];
  const lean = (rand() - 0.5) * 0.25;
  const snowLine = 0.6 + rand() * 0.12;
  const lobes = 2 + Math.floor(rand() * 3);
  const lobePh = rand() * 6.28;
  const wav = 3 + Math.floor(rand() * 3);
  const c = new THREE.Color();
  for (let r = 0; r <= RINGS; r++) {
    const f = r / RINGS; // 0 base .. 1 top
    // gumdrop profile: steep sides, rounded shoulder, soft top
    const prof = Math.pow(1 - f, 0.62) * (1 - 0.15 * f);
    for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2;
      const bump = 1 + 0.12 * Math.sin(a * lobes + lobePh) * (1 - f * 0.5);
      const rad = m.r * prof * bump;
      const x = m.x + Math.cos(a) * rad + lean * m.r * f;
      const z = m.z + Math.sin(a) * rad;
      const y = r === 0 ? Math.min(heightAt(x, z), baseY + 8) - 8 : baseY + m.h * f;
      pos.push(x, y, z);
      // colour: green skirt -> hue -> wavy icing snow cap
      const sl = snowLine + 0.05 * Math.sin(a * wav + lobePh);
      if (f > sl) c.copy(SNOW);
      else if (f < 0.12) c.copy(FOREST).lerp(hue, f / 0.12);
      else c.copy(hue).multiplyScalar(0.92 + 0.12 * f);
      c.lerp(HAZE, haze * (1 - f * 0.4));
      // feet dissolve into the fog colour so peaks never look like they float
      c.lerp(FOG, Math.max(0, 1 - f / 0.28) * 0.9);
      col.push(c.r, c.g, c.b);
    }
  }
  // top cap vertex
  const top = pos.length / 3;
  pos.push(m.x + lean * m.r, baseY + m.h * 1.01, m.z);
  c.copy(SNOW).lerp(HAZE, haze * 0.6);
  col.push(c.r, c.g, c.b);
  for (let r = 0; r < RINGS; r++) {
    for (let k = 0; k < SEG; k++) {
      const k1 = (k + 1) % SEG;
      const a0 = base + r * SEG + k;
      const a1 = base + r * SEG + k1;
      const b0 = a0 + SEG;
      const b1 = a1 + SEG;
      idx.push(a0, b0, a1, a1, b0, b1);
    }
  }
  const lastRing = base + RINGS * SEG;
  for (let k = 0; k < SEG; k++) idx.push(lastRing + k, top, lastRing + ((k + 1) % SEG));
}

/**
 * Backdrop peaks: the track's scenery.mountains pushed out to >= 860 m from the circuit
 * centre (so they read as a distant range, not a wall) plus a far ring for a 360 degree
 * skyline, taller to the north (+z, behind the summit). Also used by the terrain foothills.
 */
export function backdropMountains(track) {
  const sc = track.scenery || {};
  const b = sc.bounds || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const rand = prng(4242);
  const near = [];
  for (const m of sc.mountains || []) {
    const dx = m.x - cx;
    const dz = m.z - cz;
    const d = Math.hypot(dx, dz) || 1;
    const f = Math.max(1, 860 / d);
    near.push({ x: cx + dx * f, z: cz + dz * f, h: m.h * 0.95, r: m.r * 1.1 });
  }
  const far = [];
  for (let k = 0; k < 22; k++) {
    const a = (k / 22) * Math.PI * 2 + rand() * 0.2;
    const north = Math.max(0, Math.sin(a));
    const d = 1350 + rand() * 250;
    far.push({ x: cx + Math.cos(a) * d * 1.1, z: cz + Math.sin(a) * d, h: 240 + rand() * 200 + north * 220, r: 260 + rand() * 140 });
  }
  return { near, far };
}

export function buildMountains(track, heightAt) {
  const rand = prng(4243);
  const pos = [];
  const col = [];
  const idx = [];
  const { near, far } = backdropMountains(track);
  // bigger and rounder than the realistic build: fun silhouettes on every side
  for (const m of near) addPeak(pos, col, idx, rand, { ...m, h: m.h * 1.25, r: m.r * 1.05 }, heightAt, 0.22);
  for (const m of far) addPeak(pos, col, idx, rand, { ...m, h: m.h * 1.3, r: m.r * 0.95 }, heightAt, 0.38);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = makeToonMaterial({ vertexColors: true, rim: 0.3, fog: false, shared: false, name: 'mountains' });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'mountains';
  mesh.userData.noOutline = true;
  return mesh;
}
