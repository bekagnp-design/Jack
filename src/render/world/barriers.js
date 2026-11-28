// Barriers along the wall line (where the sim pushes karts back): chunky cartoon tyre stacks
// in bright colours on the outside of bends, a rounded candy rail fence elsewhere.
// Two InstancedMeshes (+ outlines on medium/high).
import * as THREE from 'three';
import { KERB_WIDTH } from '../../sim/track.js';
import { makeToonMaterial, addOutline, themePalette } from '../toon.js';
import { PartBuilder, PRIM } from './toonfx.js';

const TYRE_SEG = 1.95; // m per tyre-wall instance (3 stacks)
const ARMCO_SEG = 4; // m per rail instance

function tyreGeometry(lowPoly = false) {
  const tyreRing = new THREE.TorusGeometry(0.27, 0.13, lowPoly ? 3 : 4, lowPoly ? 6 : 8).rotateX(Math.PI / 2);
  tyreRing.deleteAttribute('uv');
  // three stacks of 3 fat tyres; vertex colour = black rubber with a white (tintable) band
  const b = new PartBuilder();
  for (let k = 0; k < 3; k++) {
    const x = (k - 1) * 0.65;
    for (let t = 0; t < 3; t++) {
      b.add(tyreRing, { pos: [x, 0.13 + t * 0.25, 0], scale: [1, 1.05, 1], color: t === 1 ? 0xffffff : 0x2a2440, rot: [0, k * 0.7 + t, 0] });
    }
  }
  const g = b.build();
  g.deleteAttribute('aAnim');
  tyreRing.dispose();
  return g;
}

/** Far level of detail (instance-lod.js swaps it in past ~50 m): three hexagonal stacks,
 *  rubber / tintable band / rubber, ~130 triangles instead of ~580. */
function tyreFarGeometry() {
  const band = new THREE.CylinderGeometry(0.4, 0.4, 0.25, 6, 1, true);
  band.deleteAttribute('uv');
  const cap = new THREE.CircleGeometry(0.4, 6).rotateX(-Math.PI / 2);
  cap.deleteAttribute('uv');
  const b = new PartBuilder();
  for (let k = 0; k < 3; k++) {
    const x = (k - 1) * 0.65;
    for (let t = 0; t < 3; t++) {
      b.add(band, { pos: [x, 0.13 + t * 0.25, 0], color: t === 1 ? 0xffffff : 0x2a2440, rot: [0, k * 0.7, 0] });
    }
    b.add(cap, { pos: [x, 0.13 + 2.5 * 0.25, 0], color: 0x2a2440, rot: [0, k * 0.7, 0] });
  }
  const g = b.build();
  g.deleteAttribute('aAnim');
  band.dispose();
  cap.dispose();
  return g;
}

function armcoGeometry() {
  // rounded candy rail: two fat beams and a post with a ball top
  const b = new PartBuilder();
  const white = 0xfffaf0;
  for (const y of [0.42, 0.78]) {
    b.add(PRIM.cyl, { pos: [0, y, 0], rot: [0, 0, Math.PI / 2], scale: [0.09, ARMCO_SEG + 0.05, 0.09], color: white });
  }
  b.add(PRIM.cyl, { pos: [-ARMCO_SEG / 2 + 0.1, 0.45, -0.05], scale: [0.09, 0.9, 0.09], color: 0xffffff });
  b.add(PRIM.tiny, { pos: [-ARMCO_SEG / 2 + 0.1, 0.95, -0.05], scale: 0.14, color: 0xffffff });
  const g = b.build();
  g.deleteAttribute('aAnim');
  return g;
}

/** Far rail (past ~50 m): square open beams + post, no ball, ~24 triangles instead of ~126. */
function armcoFarGeometry() {
  const box = new THREE.CylinderGeometry(1, 1, 1, 4, 1, true);
  box.deleteAttribute('uv');
  const b = new PartBuilder();
  const white = 0xfffaf0;
  for (const y of [0.42, 0.78]) {
    b.add(box, { pos: [0, y, 0], rot: [Math.PI / 4, 0, Math.PI / 2], scale: [0.1, ARMCO_SEG + 0.05, 0.1], color: white });
  }
  b.add(box, { pos: [-ARMCO_SEG / 2 + 0.1, 0.5, -0.05], rot: [0, Math.PI / 4, 0], scale: [0.11, 1.0, 0.11], color: 0xffffff });
  const g = b.build();
  g.deleteAttribute('aAnim');
  box.dispose();
  return g;
}

export function buildBarriers(track, { curvS, limits, quality = 'medium' }) {
  const n = track.n;
  const tyres = [];
  const armco = [];
  for (let si = 0; si < 2; si++) {
    const side = si === 0 ? -1 : 1;
    // walk the wall line by its own arc length (longer than the centerline outside bends)
    let s = 0;
    while (s < track.length) {
      const i = Math.min(n - 1, Math.floor(s / track.spacing));
      const wl = track.pw[i] + KERB_WIDTH + track.pr[i];
      const f = Math.max(0.3, 1 - curvS[i] * (wl + 0.45) * side);
      if (track.bridge[i] || limits[si][i] < wl + 0.2) {
        s += track.spacing; // bridge has its own railings / another part of the circuit is right behind
        continue;
      }
      const type = curvS[i] * side < -1 / 90 ? 'tyre' : 'armco';
      const seg = type === 'tyre' ? TYRE_SEG : ARMCO_SEG;
      const c = track.sampleAt(s + seg / 2 / f);
      const off = (c.w + KERB_WIDTH + c.r + 0.45) * side;
      const heading = Math.atan2(c.tz, c.tx);
      (type === 'tyre' ? tyres : armco).push({ x: c.x + c.nx * off, z: c.z + c.nz * off, y: c.y - 0.06, heading, side });
      s += seg / f;
    }
  }
  const group = new THREE.Group();
  group.name = 'barriers';
  const mat = makeToonMaterial({ vertexColors: true, rim: 0.25, shared: false, name: 'barriers' });
  const P = themePalette('lake');
  const tyreCols = [P.kerbA, P.accent[1], P.accent[2], '#ffffff', P.accent[3], '#3ddc84', P.accent[0], '#ff8c1a'].map((c) => new THREE.Color(c));
  const railCols = ['#38b6ff', '#ff4d6d', '#ffd21f', '#a66cff'].map((c) => new THREE.Color(c));
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const place = (geo, list, colorFn) => {
    if (!list.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((b, i) => {
      // model forward is +x; rotation.y = -heading; armco rail faces the road (flip for left side)
      q.setFromAxisAngle(up, -b.heading + (b.side < 0 ? Math.PI : 0));
      m4.compose(new THREE.Vector3(b.x, b.y, b.z), q, one);
      mesh.setMatrixAt(i, m4);
      if (colorFn) mesh.setColorAt(i, colorFn(i));
    });
    mesh.computeBoundingSphere?.();
    group.add(mesh);
    return mesh;
  };
  const tm = place(tyreGeometry(quality === 'low'), tyres, (i) => tyreCols[(i * 3 + (i >> 2)) % tyreCols.length]);
  const am = place(armcoGeometry(), armco, (i) => railCols[Math.floor(i / 6) % railCols.length]);
  if (tm) {
    tm.name = 'tyre-stacks';
    tm.userData.lodFar = { geometry: tyreFarGeometry(), distance: 50 };
  }
  if (am) {
    am.name = 'rail-fence';
    am.userData.lodFar = { geometry: armcoFarGeometry(), distance: 50 };
  }
  group.userData.outline = (thickness) => {
    for (const m of [tm, am]) if (m) addOutline(m, { thickness });
  };
  group.userData.counts = { tyres: tyres.length, armco: armco.length };
  return group;
}
