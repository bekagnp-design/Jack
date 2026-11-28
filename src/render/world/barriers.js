// Barriers along the wall line (where the sim pushes karts back): tyre walls on the
// outside of bends, armco rails elsewhere. Two InstancedMeshes.
import * as THREE from 'three';
import { KERB_WIDTH } from '../../sim/track.js';
import { GeoBuilder, hex } from './builder.js';

const TYRE_SEG = 1.95; // m per tyre-wall instance (3 stacks)
const ARMCO_SEG = 4; // m per armco instance

function tyreGeometry() {
  const b = new GeoBuilder();
  const black = hex('#1b1b1d');
  const paint = [1, 1, 1]; // tinted per instance (red / white)
  for (let k = 0; k < 3; k++) {
    const x = (k - 1) * 0.65;
    b.cylinder(x, 0, 0, 0.5, 0.33, 6, black, null, false);
    b.cylinder(x, 0, 0.5, 0.78, 0.335, 6, paint, black);
  }
  return b.build();
}

function armcoGeometry() {
  const b = new GeoBuilder();
  const steel = hex('#b9c0c6');
  const post = hex('#7d858c');
  b.box(0, 0.62, 0, 0, ARMCO_SEG / 2 + 0.05, 0.17, 0.05, { top: steel, side: steel });
  b.box(0, 0.62, 0.06, 0, ARMCO_SEG / 2 + 0.05, 0.05, 0.02, hex('#d9dde0'));
  b.box(-ARMCO_SEG / 2 + 0.1, 0.4, -0.08, 0, 0.06, 0.4, 0.06, post);
  return b.build();
}

export function buildBarriers(track, { curvS, limits }) {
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
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const red = new THREE.Color('#d8282a');
  const white = new THREE.Color('#f2f2f2');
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
  place(tyreGeometry(), tyres, (i) => (i % 2 ? red : white));
  place(armcoGeometry(), armco, () => white);
  group.userData.counts = { tyres: tyres.length, armco: armco.length };
  return group;
}
