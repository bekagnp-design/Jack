// Start/finish gantry (pillars, truss, BURN & EARN boards, 5 start lights driven by the
// countdown) + paddock: pit garages and a grandstand with a painted crowd.
import * as THREE from 'three';
import { KERB_WIDTH } from '../../sim/track.js';
import { GeoBuilder, hex } from './builder.js';
import { crowdTexture } from './textures.js';

export function buildGantry(track, structure, boards) {
  const c = track.sampleAt(0);
  const heading = Math.atan2(c.tz, c.tx);
  const steel = hex('#d6d9dd');
  const dark = hex('#2a2d33');
  const span = c.w + KERB_WIDTH + 0.9;
  const H = 6.2;
  for (const s of [-1, 1]) {
    const px = c.x + c.nx * span * s;
    const pz = c.z + c.nz * span * s;
    structure.box(px, c.y + H / 2, pz, heading, 0.35, H / 2, 0.35, { top: dark, side: steel });
    structure.box(px, c.y + 0.3, pz, heading, 0.6, 0.3, 0.6, dark);
  }
  // truss beam
  const beamY = c.y + H - 0.2;
  structure.box(c.x, beamY, c.z, heading + Math.PI / 2, span + 0.4, 0.75, 0.35, { top: dark, side: dark });
  // boards on both faces: approaching karts read BURN & EARN, the back shows a coin
  const fx = -c.tx;
  const fz = -c.tz;
  boards.add(c.x + fx * 0.4, beamY, c.z + fz * 0.4, fx, fz, Math.min(2 * span - 1, 12), 1.4, 'BURNEARN', { double: false });
  boards.add(c.x - fx * 0.4, beamY, c.z - fz * 0.4, -fx, -fz, Math.min(2 * span - 1, 12), 1.4, 'MOONCAT', { double: false });
  // light housing under the beam
  structure.box(c.x + fx * 0.25, beamY - 1.05, c.z + fz * 0.25, heading + Math.PI / 2, 2.2, 0.3, 0.12, dark);

  // 5 lamps (instanced, colour driven by the countdown)
  const lampGeo = new THREE.CircleGeometry(0.17, 12);
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const lamps = new THREE.InstancedMesh(lampGeo, lampMat, 5);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(fx, 0, fz));
  for (let k = 0; k < 5; k++) {
    const lat = (k - 2) * 0.85;
    m4.compose(
      new THREE.Vector3(c.x + c.nx * lat + fx * 0.39, beamY - 1.05, c.z + c.nz * lat + fz * 0.39),
      q,
      new THREE.Vector3(1, 1, 1),
    );
    lamps.setMatrixAt(k, m4);
    lamps.setColorAt(k, new THREE.Color(0.12, 0.02, 0.02));
  }
  lamps.name = 'start-lights';
  const off = new THREE.Color(0.12, 0.02, 0.02);
  const red = new THREE.Color(3, 0.15, 0.1);
  const green = new THREE.Color(0.2, 3, 0.4);
  let lastKey = '';
  function update(snap) {
    if (!snap) return;
    let lit = 0;
    let col = off;
    if (snap.phase === 'countdown') {
      const T = snap.countdownTicks ?? 0;
      lit = Math.max(0, Math.min(5, 5 - Math.floor((T - 1) / 36)));
      col = red;
    } else if (snap.phase === 'racing' && snap.tick < 180 + 120) {
      lit = 5;
      col = green;
    }
    const key = lit + (col === green ? 'g' : 'r');
    if (key === lastKey) return;
    lastKey = key;
    for (let k = 0; k < 5; k++) lamps.setColorAt(k, k < lit ? col : off);
    lamps.instanceColor.needsUpdate = true;
  }
  return { lamps, update };
}

/**
 * Paddock: pit garages on the paddock side, grandstand facing the straight opposite.
 * Everything is pushed behind the wall line so it never overlaps the drivable area.
 */
export function buildPaddock(track, structure, boards) {
  const pad = track.scenery?.paddock;
  if (!pad) return null;
  const i = track.nearestSample(-1, pad.x, pad.z);
  const tx = track.tx[i];
  const tz = track.tz[i];
  const heading = Math.atan2(tz, tx);
  const nx = track.nx[i];
  const nz = track.nz[i];
  const lat = (pad.x - track.px[i]) * nx + (pad.z - track.pz[i]) * nz;
  const side = lat < 0 ? -1 : 1;
  const wl = track.pw[i] + KERB_WIDTH + track.pr[i];
  const y = track.py[i];
  const along = (pad.x - track.px[i]) * tx + (pad.z - track.pz[i]) * tz;
  const bx = track.px[i] + tx * along;
  const bz = track.pz[i] + tz * along;
  // pit building
  const depth = Math.max(8, pad.d);
  const off = (wl + 2 + depth / 2) * side;
  const cx = bx + nx * off;
  const cz = bz + nz * off;
  const wall = hex('#e9e6df');
  const roof = hex('#30343c');
  const door = hex('#4b5563');
  const stripe = hex('#ff5a1f');
  structure.box(cx, y + 2.4, cz, heading, pad.w / 2, 2.4, depth / 2, { top: roof, side: wall });
  structure.box(cx - nx * side * 0.6, y + 4.95, cz - nz * side * 0.6, heading, pad.w / 2 + 0.8, 0.15, depth / 2 + 1.2, { top: roof, side: stripe });
  const face = (wl + 2) * side; // road-facing wall offset
  const garages = Math.floor(pad.w / 6);
  for (let k = 0; k < garages; k++) {
    const a = -pad.w / 2 + 3 + k * 6;
    const gx = bx + tx * a + nx * (face - side * 0.02);
    const gz = bz + tz * a + nz * (face - side * 0.02);
    structure.box(gx, y + 1.5, gz, heading, 2.3, 1.5, 0.05, door);
  }
  // boards along the pit roof (facing the road)
  const fx = -nx * side;
  const fz = -nz * side;
  const coins = ['BURNEARN', 'PEPU', 'DOGO', 'MOONCAT', 'BURNEARN', 'LAMBRO', 'BURNZ'];
  const nb = Math.min(coins.length, Math.floor(pad.w / 7));
  for (let k = 0; k < nb; k++) {
    const a = -pad.w / 2 + (k + 0.5) * (pad.w / nb);
    boards.add(bx + tx * a + nx * (face - side * 0.12), y + 4.0, bz + tz * a + nz * (face - side * 0.12), fx, fz, 6.2, 1.55, coins[k], { double: false });
  }
  // grandstand on the other side of the straight
  const gs = -side;
  const gOff = (track.pw[i] + KERB_WIDTH + track.pr[i] + 2) * gs;
  const gx0 = bx + nx * gOff;
  const gz0 = bz + nz * gOff;
  const L = pad.w * 0.8;
  const steps = 6;
  const concrete = hex('#a9adb3');
  for (let k = 0; k < steps; k++) {
    const d = 0.5 + k * 0.9;
    structure.box(gx0 + nx * gs * d, y + 0.3 + k * 0.55, gz0 + nz * gs * d, heading, L / 2, 0.3 + k * 0.55, 0.45, concrete);
  }
  // back wall + roof on posts
  const back = 0.5 + steps * 0.9;
  structure.box(gx0 + nx * gs * back, y + 3.2, gz0 + nz * gs * back, heading, L / 2, 3.2, 0.2, wall);
  structure.box(gx0 + nx * gs * (back / 2), y + 6.4, gz0 + nz * gs * (back / 2), heading, L / 2 + 0.5, 0.12, back / 2 + 1, { top: roof, side: stripe });
  for (let k = 0; k <= 4; k++) {
    const a = -L / 2 + (k / 4) * L;
    structure.box(gx0 + tx * a + nx * gs * 0.1, y + 3.2, gz0 + tz * a + nz * gs * 0.1, heading, 0.1, 3.2, 0.1, roof);
  }
  // front hoarding on the grandstand
  const coins2 = ['DOGO', 'BURNEARN', 'GMOON', 'PEPU', 'HODLR', 'FROGZ'];
  const nb2 = Math.min(coins2.length, Math.floor(L / 7));
  for (let k = 0; k < nb2; k++) {
    const a = -L / 2 + (k + 0.5) * (L / nb2);
    boards.add(gx0 + tx * a - nx * gs * 0.02, y + 0.6, gz0 + tz * a - nz * gs * 0.02, nx * -gs, nz * -gs, 6.2, 1.2, coins2[k], { double: false });
  }
  // crowd: one sloped textured quad over the steps
  const crowdMap = crowdTexture();
  crowdMap.repeat.set(L / 16, 1);
  const p0 = [gx0 + nx * gs * 0.1, y + 0.75, gz0 + nz * gs * 0.1];
  const p1 = [gx0 + nx * gs * (back - 0.3), y + 0.75 + (steps - 1) * 1.1, gz0 + nz * gs * (back - 0.3)];
  const pos = [];
  const uv = [];
  const corners = [
    [p0[0] - tx * L / 2, p0[1], p0[2] - tz * L / 2, 0, 0],
    [p0[0] + tx * L / 2, p0[1], p0[2] + tz * L / 2, 1, 0],
    [p1[0] + tx * L / 2, p1[1], p1[2] + tz * L / 2, 1, 1],
    [p1[0] - tx * L / 2, p1[1], p1[2] - tz * L / 2, 0, 1],
  ];
  for (const k of [0, 1, 2, 0, 2, 3]) {
    pos.push(corners[k][0], corners[k][1], corners[k][2]);
    uv.push(corners[k][3], corners[k][4]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const crowd = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: crowdMap, side: THREE.DoubleSide }));
  crowd.name = 'crowd';
  return crowd;
}
