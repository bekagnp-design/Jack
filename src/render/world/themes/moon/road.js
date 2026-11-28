// Moon Base track surface + edges: indigo space-asphalt with glowing cyan edge lines and
// chevrons (emissive map), orange / dark-slate kerbs, regolith verge, and along the wall
// line chunky padded crash blocks (outside of bends) or low barrier posts with glowing caps.
// The glowing caps and the cat's-eye road studs are returned as light specs for fx.createLights.
import * as THREE from 'three';
import { KERB_WIDTH } from '../../../../sim/track.js';
import { buildRoad } from '../../road.js';
import { makeCanvas, canvasTexture } from '../../textures.js';
import { prng } from '../../noise.js';
import { makeToonMaterial, addOutline, themePalette } from '../../../toon.js';
import { PartBuilder, PRIM } from '../../toonfx.js';
import { regolithTint } from './terrain.js';

const P = themePalette('moon');

/** Space asphalt (u across the road, v along); returns {map, glow} (glow = emissive mask). */
export function moonAsphaltTextures(aniso) {
  const W = 256;
  const H = 256;
  // painted in 256-unit coordinates onto a 1024 x 512 canvas (crisp lines, same world look)
  const c = makeCanvas(W * 4, H * 2);
  const ctx = c.getContext('2d');
  ctx.scale(4, 2);
  const g = makeCanvas(W * 4, H * 2);
  const gx = g.getContext('2d');
  gx.scale(4, 2);
  const rand = prng(4321);
  ctx.fillStyle = P.road;
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 24; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 14 + rand() * 30;
    const light = rand() < 0.5;
    for (const ox of [-W, 0, W]) for (const oy of [-H, 0, H]) {
      ctx.beginPath();
      ctx.ellipse(x + ox, y + oy, r, r * (0.5 + rand() * 0.4), rand() * 3, 0, Math.PI * 2);
      ctx.fillStyle = light ? 'rgba(110,112,160,0.13)' : 'rgba(30,30,60,0.14)';
      ctx.fill();
    }
  }
  for (let i = 0; i < 60; i++) {
    ctx.beginPath();
    ctx.arc(14 + rand() * (W - 28), rand() * H, 1 + rand() * 1.2, 0, Math.PI * 2);
    ctx.fillStyle = rand() < 0.6 ? 'rgba(140,145,200,0.3)' : 'rgba(20,20,45,0.3)';
    ctx.fill();
  }
  // panel seams across the road (moon-base plating look)
  ctx.fillStyle = 'rgba(20,18,40,0.35)';
  for (const y0 of [0, 128]) ctx.fillRect(14, y0, W - 28, 2);
  gx.fillStyle = '#000';
  gx.fillRect(0, 0, W, H);
  // glowing edge lines with an ink rim
  ctx.fillStyle = '#141230';
  ctx.fillRect(2, 0, 10, H);
  ctx.fillRect(W - 12, 0, 10, H);
  for (const [cx, w] of [[3, 8], [W - 11, 8]]) {
    ctx.fillStyle = P.roadLine;
    ctx.fillRect(cx, 0, w, H);
    gx.fillStyle = '#9ff8ff';
    gx.fillRect(cx, 0, w, H);
  }
  // centre chevrons pointing in the racing direction (+v), glowing
  const chev = (y0) => {
    for (const [ctx2, col] of [[ctx, P.roadLine], [gx, '#61e6ff']]) {
      ctx2.fillStyle = col;
      // tip at the top of the tile = towards +v = the racing direction
      ctx2.beginPath();
      ctx2.moveTo(W / 2 - 18, y0 + 24);
      ctx2.lineTo(W / 2, y0 + 8);
      ctx2.lineTo(W / 2 + 18, y0 + 24);
      ctx2.lineTo(W / 2 + 18, y0 + 16);
      ctx2.lineTo(W / 2, y0);
      ctx2.lineTo(W / 2 - 18, y0 + 16);
      ctx2.closePath();
      ctx2.fill();
    }
  };
  chev(40);
  chev(168);
  return { map: canvasTexture(c, { aniso }), glow: canvasTexture(g, { aniso }) };
}

/** Orange / dark slate kerb stripes. */
export function moonKerbTexture(aniso) {
  const c = makeCanvas(64, 64);
  const ctx = c.getContext('2d');
  ctx.fillStyle = P.kerbA;
  ctx.fillRect(0, 0, 64, 32);
  ctx.fillStyle = P.kerbB;
  ctx.fillRect(0, 32, 64, 32);
  ctx.fillStyle = '#ffd21f';
  ctx.fillRect(0, 13, 64, 6);
  ctx.fillStyle = 'rgba(27,16,48,0.55)';
  ctx.fillRect(0, 0, 64, 2);
  ctx.fillRect(0, 31, 64, 2);
  const g = ctx.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, 'rgba(27,16,48,0.35)');
  g.addColorStop(0.12, 'rgba(0,0,0,0)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.18)');
  g.addColorStop(0.9, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(27,16,48,0.35)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  return canvasTexture(c, { aniso });
}

/**
 * Road group (asphalt, kerbs, verge, markings) via the shared road builder, then restyled:
 * glowing lines (emissive map) and the verge recoloured as regolith.
 */
export function buildMoonRoad(track, { regolithMap, curvS, limits, aniso = 4 }) {
  const tex = moonAsphaltTextures(aniso);
  const group = buildRoad(track, { asphaltMap: tex.map, kerbMap: moonKerbTexture(aniso), grassMap: regolithMap, curvS, limits });
  group.name = 'moon-road';
  for (const m of group.children) {
    if (m.name === 'asphalt') {
      m.material.emissive = new THREE.Color(0xffffff);
      m.material.emissiveMap = tex.glow;
      m.material.emissiveIntensity = 0.85;
    } else if (m.name === 'kerbs') {
      m.material.emissive = new THREE.Color(P.kerbA);
      m.material.emissiveIntensity = 0.12;
    } else if (m.name === 'verge') {
      const pos = m.geometry.getAttribute('position');
      const col = m.geometry.getAttribute('color');
      const t = [0, 0, 0];
      const path = new THREE.Color('#a9a5bf');
      for (let i = 0; i < pos.count; i++) {
        regolithTint(pos.getX(i), pos.getZ(i), t);
        // match the darker service path the terrain paints next to the circuit
        col.setXYZ(i, t[0] + (path.r - t[0]) * 0.35, t[1] + (path.g - t[1]) * 0.35, t[2] + (path.b - t[2]) * 0.35);
      }
      col.needsUpdate = true;
    }
  }
  return group;
}

function crashBlockGeometry() {
  // 2 chunky padded blocks (bevelled look from stacked boxes), orange body with a dark band
  const b = new PartBuilder();
  for (const x of [-0.52, 0.52]) {
    b.add(PRIM.box, { pos: [x, 0.45, 0], scale: [0.96, 0.9, 0.7], color: 0xffffff });
    b.add(PRIM.box, { pos: [x, 0.45, 0], scale: [0.98, 0.22, 0.72], color: 0x2b2d44 });
    b.add(PRIM.cyl, { pos: [x, 0.93, 0], scale: [0.36, 0.08, 0.3], color: 0xffd21f });
  }
  const g = b.build();
  g.deleteAttribute('aAnim');
  return g;
}

function postRailGeometry(seg) {
  // low barrier: one post (light cap is a separate light point) + a fat rail tube
  const b = new PartBuilder();
  b.add(PRIM.cylLo, { pos: [-seg / 2, 0.5, 0], scale: [0.12, 1.0, 0.12], color: 0xe8e8f4 });
  b.add(PRIM.cylLo, { pos: [-seg / 2, 1.03, 0], scale: [0.16, 0.08, 0.16], color: 0x3b3d58 });
  b.add(PRIM.cyl, { pos: [0, 0.62, 0], rot: [0, 0, Math.PI / 2], scale: [0.08, seg + 0.05, 0.08], color: 0xffffff });
  const g = b.build();
  g.deleteAttribute('aAnim');
  return g;
}

/**
 * Barriers at the wall line. Skips bridges, samples where another part of the circuit is
 * behind, and `skip(i)` samples (the dome tunnel has its own walls).
 * @returns {{group, lights: object[], counts}}
 */
export function buildMoonBarriers(track, { curvS, limits, quality = 'medium', skip = () => false }) {
  const n = track.n;
  const blocks = [];
  const rails = [];
  const lights = [];
  const SEG_B = 2.1;
  const SEG_R = 5;
  for (let si = 0; si < 2; si++) {
    const side = si === 0 ? -1 : 1;
    let s = 0;
    while (s < track.length) {
      const i = Math.min(n - 1, Math.floor(s / track.spacing));
      const wl = track.pw[i] + KERB_WIDTH + track.pr[i];
      const f = Math.max(0.3, 1 - curvS[i] * (wl + 0.45) * side);
      if (track.bridge[i] || limits[si][i] < wl + 0.2 || skip(i)) {
        s += track.spacing;
        continue;
      }
      const type = curvS[i] * side < -1 / 110 ? 'block' : 'rail';
      const seg = type === 'block' ? SEG_B : SEG_R;
      const c = track.sampleAt(s + seg / 2 / f);
      const off = (c.w + KERB_WIDTH + c.r + 0.45) * side;
      const heading = Math.atan2(c.tz, c.tx);
      const x = c.x + c.nx * off;
      const z = c.z + c.nz * off;
      (type === 'block' ? blocks : rails).push({ x, z, y: c.y - 0.06, heading, side });
      if (type === 'rail') {
        // glowing cap on the post (post sits at -seg/2 along the local x axis)
        const flip = side < 0 ? -1 : 1;
        const px = x - c.tx * (seg / 2) * flip;
        const pz = z - c.tz * (seg / 2) * flip;
        lights.push({ x: px, y: c.y + 1.2, z: pz, color: side < 0 ? '#61f3ff' : '#ff4dd2', size: 0.55, mode: 'chase', rate: 0.6, phase: (s / track.length) * 6 });
      } else if (blocks.length % 2 === 0) {
        lights.push({ x, y: c.y + 1.15, z, color: '#ffd21f', size: 0.5, mode: 'blink', rate: 1.2, phase: (s / 13) % 1 });
      }
      s += seg / f;
    }
  }
  // cat's-eye studs at both road edges (flat, never in the way)
  for (let s = 0; s < track.length; s += 6) {
    const c = track.sampleAt(s);
    if (skip(c.i)) continue;
    for (const side of [-1, 1]) {
      const off = (c.w + 0.25) * side;
      lights.push({ x: c.x + c.nx * off, y: c.y + 0.12, z: c.z + c.nz * off, color: '#61f3ff', size: 0.28, mode: 'chase', rate: 0.6, phase: (s / track.length) * 6 });
    }
  }

  const group = new THREE.Group();
  group.name = 'moon-barriers';
  const mat = makeToonMaterial({ vertexColors: true, rim: 0.25, shared: false, name: 'moon-barriers' });
  const blockCols = [P.kerbA, '#fffaf0', P.kerbA, '#ff4dd2', P.kerbA, '#61f3ff'].map((h) => new THREE.Color(h));
  const railCols = ['#61f3ff', '#ff4dd2', '#ffd21f', '#a66cff'].map((h) => new THREE.Color(h));
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const place = (geo, list, colorFn) => {
    if (!list.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((b, i) => {
      q.setFromAxisAngle(up, -b.heading + (b.side < 0 ? Math.PI : 0));
      m4.compose(new THREE.Vector3(b.x, b.y, b.z), q, one);
      mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, colorFn(i));
    });
    mesh.computeBoundingSphere?.();
    group.add(mesh);
    return mesh;
  };
  const bm = place(crashBlockGeometry(), blocks, (i) => blockCols[i % blockCols.length]);
  const rm = place(postRailGeometry(SEG_R), rails, (i) => railCols[Math.floor(i / 8) % railCols.length]);
  if (bm) bm.name = 'crash-blocks';
  if (rm) rm.name = 'post-rails';
  group.userData.outline = (thickness) => {
    for (const m of [bm, rm]) if (m) addOutline(m, { thickness });
  };
  void quality;
  return { group, lights, counts: { blocks: blocks.length, rails: rails.length } };
}
