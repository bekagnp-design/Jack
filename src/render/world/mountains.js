// Low-poly mountain backdrop: jagged flat-shaded cones with snow caps and aerial haze
// baked into vertex colours (not fogged, so they read as silhouettes on the horizon).
import * as THREE from 'three';
import { prng } from './noise.js';
import { SKY } from './sky.js';

const ROCK = new THREE.Color('#66717f');
const ROCK2 = new THREE.Color('#77757a');
const FOREST = new THREE.Color('#2f4a35');
const SNOW = new THREE.Color('#f4f7fb');
const HAZE = new THREE.Color(SKY.horizon);

function addPeak(pos, col, rand, m, heightAt, haze) {
  const SEG = 13;
  const RINGS = [0, 0.3, 0.55, 0.75, 0.9];
  const ringPts = [];
  const tilt = (rand() - 0.5) * 0.25;
  for (let r = 0; r < RINGS.length; r++) {
    const f = RINGS[r];
    const ring = [];
    for (let k = 0; k < SEG; k++) {
      const a = (k / SEG) * Math.PI * 2 + r * 0.37;
      const jag = 0.72 + rand() * 0.5;
      const rad = m.r * Math.pow(1 - f, 1.05) * jag;
      const x = m.x + Math.cos(a) * rad + tilt * m.r * f;
      const z = m.z + Math.sin(a) * rad;
      const y = r === 0 ? heightAt(x, z) - 6 : heightAt(m.x, m.z) - 6 + m.h * f * (0.85 + rand() * 0.3);
      ring.push([x, y, z]);
    }
    ringPts.push(ring);
  }
  const top = [m.x + tilt * m.r, heightAt(m.x, m.z) - 6 + m.h, m.z];
  const snowLine = 0.58 + rand() * 0.1;
  const baseY = heightAt(m.x, m.z) - 6;
  const c = new THREE.Color();
  const shade = (p) => {
    const f = Math.min(1, Math.max(0, (p[1] - baseY) / m.h));
    if (f > snowLine + (rand() - 0.5) * 0.08) c.copy(SNOW);
    else if (f < 0.22) c.copy(FOREST).lerp(ROCK, f / 0.22);
    else c.copy(ROCK).lerp(ROCK2, rand());
    c.lerp(HAZE, haze * (1 - f * 0.45));
    return [c.r, c.g, c.b];
  };
  const tri = (a, b, d) => {
    pos.push(...a, ...b, ...d);
    // flat colour per face from its highest vertex for crisp snow edges
    const hi = a[1] > b[1] ? (a[1] > d[1] ? a : d) : b[1] > d[1] ? b : d;
    const cc = shade([0, (a[1] + b[1] + d[1]) / 3 * 0.4 + hi[1] * 0.6, 0]);
    for (let k = 0; k < 3; k++) col.push(...cc);
  };
  for (let r = 0; r < RINGS.length - 1; r++) {
    const A = ringPts[r];
    const B = ringPts[r + 1];
    for (let k = 0; k < SEG; k++) {
      const k1 = (k + 1) % SEG;
      tri(A[k], B[k], A[k1]);
      tri(A[k1], B[k], B[k1]);
    }
  }
  const L = ringPts[RINGS.length - 1];
  for (let k = 0; k < SEG; k++) tri(L[k], top, L[(k + 1) % SEG]);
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
  const { near, far } = backdropMountains(track);
  for (const m of near) addPeak(pos, col, rand, m, heightAt, 0.42);
  for (const m of far) addPeak(pos, col, rand, m, heightAt, 0.6);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, fog: false });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'mountains';
  return mesh;
}
