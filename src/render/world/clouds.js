// Fluffy cartoon clouds: clusters of flat-bottomed puffs, merged into ONE mesh (1 draw call),
// toon shaded (white top, lilac-blue underside), drifting slowly around the circuit.
import * as THREE from 'three';
import { makeToonMaterial } from '../toon.js';
import { prng } from './noise.js';
import { PartBuilder } from './toonfx.js';

export function buildClouds(track, { count = 22, seed = 909 } = {}) {
  const sc = track.scenery || {};
  const b = sc.bounds || { minX: -300, maxX: 300, minZ: -300, maxZ: 300 };
  const cx = (b.minX + b.maxX) / 2;
  const cz = (b.minZ + b.maxZ) / 2;
  const rand = prng(seed);
  const puff = new THREE.SphereGeometry(1, 10, 7);
  // flatten the bottom half so clouds sit on an invisible shelf (classic cartoon cloud)
  const p = puff.getAttribute('position');
  for (let i = 0; i < p.count; i++) if (p.getY(i) < -0.15) p.setY(i, -0.15 + (p.getY(i) + 0.15) * 0.25);
  puff.computeVertexNormals();
  const pb = new PartBuilder();
  for (let k = 0; k < count; k++) {
    const a = (k / count) * Math.PI * 2 + rand() * 0.25;
    const d = 520 + rand() * 520;
    const x = cx + Math.cos(a) * d;
    const z = cz + Math.sin(a) * d;
    const y = 120 + rand() * 150;
    const size = 18 + rand() * 22;
    const yaw = rand() * Math.PI;
    const n = 4 + Math.floor(rand() * 4);
    for (let j = 0; j < n; j++) {
      const t = (j / (n - 1)) * 2 - 1; // -1..1 along the cloud
      const r = size * (0.55 + (1 - Math.abs(t)) * 0.55) * (0.85 + rand() * 0.3);
      const along = t * size * 1.5;
      const side = (rand() - 0.5) * size * 0.6;
      pb.add(puff, {
        pos: [x + Math.cos(yaw) * along - Math.sin(yaw) * side, y + r * 0.15 + (1 - Math.abs(t)) * size * 0.25, z + Math.sin(yaw) * along + Math.cos(yaw) * side],
        scale: [r, r * 0.85, r],
        color: 0xffffff,
        // cooler underside baked in (vertex colour), toon bands do the rest
        shade: (vx, vy) => (vy < y + r * 0.05 ? 0.86 : 1),
      });
    }
  }
  puff.dispose();
  const geo = pb.build();
  geo.deleteAttribute('aAnim');
  const mat = makeToonMaterial({ color: 0xffffff, vertexColors: true, emissive: '#b9c6ff', emissiveIntensity: 0.45, rim: 0.5, fog: false, shared: false, name: 'clouds' });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'clouds';
  // the group pivots around the circuit centre so the drift is one matrix update per frame
  const pivot = new THREE.Group();
  pivot.name = 'cloud-pivot';
  pivot.position.set(cx, 0, cz);
  mesh.position.set(-cx, 0, -cz);
  pivot.add(mesh);
  return {
    group: pivot,
    update(time) {
      pivot.rotation.y = time * 0.004;
    },
  };
}
