// Start/finish gantry (candy-striped pillars, truss, BURN & EARN boards, 5 start lights
// driven by the countdown) + paddock: pit garages and a grandstand. Grandstands return seat
// spots; the bobbing cartoon crowd itself is instanced in props.js.
import * as THREE from 'three';
import { KERB_WIDTH } from '../../sim/track.js';
import { hex } from './builder.js';

export function buildGantry(track, structure, boards) {
  const c = track.sampleAt(0);
  const heading = Math.atan2(c.tz, c.tx);
  const candy = hex('#ff3b3b');
  const cream = hex('#fffaf0');
  const dark = hex('#4a2a7a');
  const gold = hex('#ffd21f');
  const span = c.w + KERB_WIDTH + 0.9;
  const H = 6.6;
  for (const s of [-1, 1]) {
    const px = c.x + c.nx * span * s;
    const pz = c.z + c.nz * span * s;
    // candy-striped chunky pillar on a fat base, ball cap on top
    const bands = 7;
    for (let k = 0; k < bands; k++) {
      const h0 = 0.5 + (k * (H - 0.5)) / bands;
      structure.box(px, c.y + h0 + (H - 0.5) / bands / 2, pz, heading + k * 0.12, 0.42, (H - 0.5) / bands / 2, 0.42, k % 2 ? cream : candy);
    }
    structure.box(px, c.y + 0.25, pz, heading, 0.75, 0.25, 0.75, dark);
    structure.box(px, c.y + H + 0.95, pz, heading + 0.785, 0.42, 0.42, 0.42, gold);
  }
  // truss beam
  const beamY = c.y + H - 0.2;
  structure.box(c.x, beamY, c.z, heading + Math.PI / 2, span + 0.45, 0.8, 0.38, { top: gold, side: dark });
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
  lamps.userData.noOutline = true;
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
  const wall = hex('#fffaf0');
  const roof = hex('#38b6ff');
  const door = hex('#a66cff');
  const stripe = hex('#ff4d6d');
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
  const seats = buildStand(structure, { x: gx0, z: gz0, y, tx, tz, nx: nx * gs, nz: nz * gs, L, steps: 6 });
  // front hoarding on the grandstand
  const coins2 = ['DOGO', 'BURNEARN', 'GMOON', 'PEPU', 'HODLR', 'FROGZ'];
  const nb2 = Math.min(coins2.length, Math.floor(L / 7));
  for (let k = 0; k < nb2; k++) {
    const a = -L / 2 + (k + 0.5) * (L / nb2);
    boards.add(gx0 + tx * a - nx * gs * 0.02, y + 0.6, gz0 + tz * a - nz * gs * 0.02, nx * -gs, nz * -gs, 6.2, 1.2, coins2[k], { double: false });
  }
  return seats;
}

/**
 * Cartoon grandstand: stepped terraces (alternating bright colours), back wall, a striped
 * roof on posts. Front edge centred at (x, z), (tx, tz) along the stand, (nx, nz) pointing
 * AWAY from the road. Returns seat spots [{x, y, z, fx, fz}] (fx/fz = facing the road).
 */
export function buildStand(structure, { x, z, y, tx, tz, nx, nz, L, steps = 5, roofColor = '#ff4d6d' }) {
  const heading = Math.atan2(tz, tx);
  const tiers = [hex('#38b6ff'), hex('#ffd21f'), hex('#ff4d6d'), hex('#a66cff'), hex('#3ddc84'), hex('#ff8c1a')];
  const wall = hex('#fffaf0');
  const roof = hex(roofColor);
  const roof2 = hex('#fffaf0');
  const post = hex('#4a2a7a');
  const seats = [];
  for (let k = 0; k < steps; k++) {
    const d = 0.5 + k * 0.9;
    // risers in a deeper shade of the tier colour: from the road the terraces read as
    // bright stripes under the crowd instead of a flat cream wall with "floating" fans
    const tc = tiers[k % tiers.length];
    const riser = [tc[0] * 0.72 + 0.29 * 0.28, tc[1] * 0.72 + 0.16 * 0.28, tc[2] * 0.72 + 0.48 * 0.28];
    structure.box(x + nx * d, y + 0.3 + k * 0.55, z + nz * d, heading, L / 2, 0.3 + k * 0.55, 0.45, { top: tc, side: riser });
    const ty = y + 0.6 + k * 1.1;
    for (let a = -L / 2 + 0.6; a <= L / 2 - 0.5; a += 0.95) {
      seats.push({ x: x + tx * a + nx * (d + 0.05), y: ty, z: z + tz * a + nz * (d + 0.05), fx: -nx, fz: -nz });
    }
  }
  const back = 0.5 + steps * 0.9;
  const topY = 0.3 + steps * 1.1 + 2.6;
  structure.box(x + nx * back, y + topY / 2, z + nz * back, heading, L / 2, topY / 2, 0.2, wall);
  // striped roof: alternating slabs
  const slabs = Math.max(4, Math.round(L / 3));
  for (let k = 0; k < slabs; k++) {
    const a = -L / 2 + (k + 0.5) * (L / slabs);
    structure.box(x + tx * a + nx * (back / 2), y + topY + 0.1, z + tz * a + nz * (back / 2), heading, L / slabs / 2, 0.14, back / 2 + 1, k % 2 ? roof : roof2);
  }
  for (let k = 0; k <= 4; k++) {
    const a = -L / 2 + (k / 4) * L;
    structure.box(x + tx * a + nx * 0.1, y + topY / 2, z + tz * a + nz * 0.1, heading, 0.14, topY / 2, 0.14, post);
  }
  return seats;
}
