// Crypto City Night lively props (ART.md section 8, city column):
//   barriers      jersey barriers along the wall line (instanced concrete + instanced neon strip)
//   lamps         coin-shaped street lamps (poles in the structure mesh, glowing coin heads in
//                 the neon mesh, light pools + wet streaks on the road)
//   crowdSeats    sidewalk spots behind the barriers on the boulevard
//   drones        patrol drones with blinking nav lights (instanced + points)
//   lightShow     a drone light show in the sky morphing between coin / rocket / heart / GM /
//                 chart-up / diamond / smiley (one Points draw call)
//   searchlights  sweeping sky beams (one merged additive mesh, rotated in the vertex shader)
//   blimp         slow blimp circling the city with an LED ticker screen
//   spinCoin      giant spinning gold coin on the landmark tower
//   streetBoards  candlestick-chart billboards beside the corners
import * as THREE from 'three';
import { KERB_WIDTH } from '../../../../sim/track.js';
import { makeToonMaterial, addOutline } from '../../../toon.js';
import { PartBuilder, PRIM } from '../../toonfx.js';
import { prng } from '../../noise.js';
import { hex } from '../../builder.js';
import { uTime } from './materials.js';
import { CURB_H } from './road.js';

const UP = new THREE.Vector3(0, 1, 0);
const BAR_SEG = 3;

// ---------------------------------------------------------------------------------------
export function buildCityBarriers(track, { limits, quality = 'medium' }) {
  const n = track.n;
  const list = [];
  for (let si = 0; si < 2; si++) {
    const side = si === 0 ? -1 : 1;
    let s = 0;
    while (s < track.length) {
      const i = Math.min(n - 1, Math.floor(s / track.spacing));
      const wl = track.pw[i] + KERB_WIDTH + track.pr[i];
      if (limits[si][i] < wl + 0.2) {
        s += track.spacing;
        continue;
      }
      const c = track.sampleAt(s + BAR_SEG / 2);
      const off = (c.w + KERB_WIDTH + c.r + 0.35) * side;
      list.push({ x: c.x + c.nx * off, z: c.z + c.nz * off, y: c.y + CURB_H - 0.02, heading: Math.atan2(c.tz, c.tx), side, i: c.i });
      s += BAR_SEG;
    }
  }
  const group = new THREE.Group();
  group.name = 'barriers';
  // concrete jersey barrier, length BAR_SEG along x, road at local -z
  const pb = new PartBuilder();
  pb.add(PRIM.box, { pos: [0, 0.16, 0], scale: [BAR_SEG - 0.06, 0.32, 0.62], color: '#5b4c92' });
  pb.add(PRIM.box, { pos: [0, 0.52, 0], scale: [BAR_SEG - 0.06, 0.46, 0.34], color: '#7a6ab8' });
  pb.add(PRIM.box, { pos: [0, 0.8, 0], scale: [BAR_SEG - 0.02, 0.1, 0.4], color: '#a89ae0' });
  const geo = pb.build();
  geo.deleteAttribute('aAnim');
  const mat = makeToonMaterial({ vertexColors: true, rim: 0.25, shared: false, name: 'barriers' });
  const body = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
  const stripGeo = new THREE.BoxGeometry(BAR_SEG - 0.3, 0.09, 0.04).translate(0, 0.62, -0.19);
  const stripMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true, name: 'barrier-neon' });
  const strip = new THREE.InstancedMesh(stripGeo, stripMat, Math.max(1, list.length));
  const cols = ['#ff2fb4', '#22e6ff', '#22e6ff', '#ff2fb4', '#b6ff2b', '#ffc83d'].map((c) => new THREE.Color(c).multiplyScalar(1.3));
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  list.forEach((b, k) => {
    q.setFromAxisAngle(UP, -b.heading + (b.side < 0 ? Math.PI : 0));
    m4.compose(new THREE.Vector3(b.x, b.y, b.z), q, one);
    body.setMatrixAt(k, m4);
    strip.setMatrixAt(k, m4);
    strip.setColorAt(k, cols[Math.floor(k / 4) % cols.length]);
  });
  body.count = strip.count = list.length;
  body.name = 'jersey-barriers';
  strip.name = 'barrier-neon';
  body.computeBoundingSphere();
  strip.computeBoundingSphere();
  group.add(body, strip);
  group.userData.outline = (t) => addOutline(body, { thickness: t, color: 0x0b0326 });
  group.userData.count = list.length;
  return group;
}

// ---------------------------------------------------------------------------------------
/** Coin street lamps every ~24 m (both sides on the boulevard). */
export function buildLamps(track, { limits, structure, nb, glow, gap = 24 }) {
  const n = track.n;
  const pole = { top: hex('#c9c0f0'), side: hex('#6f62a8') };
  const gold = hex('#ffc83d');
  const goldRim = hex('#ff9f1c');
  const warm = new THREE.Color('#ffc46a');
  let count = 0;
  let k = 0;
  const spots = [];
  for (let s = 6; s < track.length - 4; s += gap, k++) {
    const c = track.sampleAt(s);
    const boulevard = Math.abs(track.pz[c.i]) < 1 && Math.abs(c.tz) < 0.05;
    const sides = boulevard ? [-1, 1] : [k % 2 ? 1 : -1];
    if (Math.abs(s) < 10 || track.length - s < 10) continue; // gantry
    for (const side of sides) {
      const si = side < 0 ? 0 : 1;
      const wl = c.w + KERB_WIDTH + c.r;
      if (limits[si][c.i] < wl + 0.8) continue;
      const off = (wl + 0.95) * side;
      const px = c.x + c.nx * off;
      const pz = c.z + c.nz * off;
      const y0 = c.y + CURB_H;
      const H = 7.2;
      structure.box(px, y0 + 0.25, pz, 0, 0.32, 0.25, 0.32, pole);
      structure.box(px, y0 + H / 2, pz, 0, 0.11, H / 2, 0.11, pole);
      // arm reaching over the road
      const reach = 2.6;
      const hx = px - c.nx * reach * side;
      const hz = pz - c.nz * reach * side;
      structure.beam(px, y0 + H - 0.1, pz, hx, y0 + H + 0.25, hz, 0.08, pole.side);
      // coin head: gold disc facing along the road (so karts see the coin face)
      nb.fx = [count * 0.37, 0];
      nb.disc(hx, y0 + H - 0.55, hz, c.tx, c.tz, 0.62, 0.16, 12, gold, goldRim);
      nb.box(hx, y0 + H - 1.28, hz, Math.atan2(c.tz, c.tx), 0.2, 0.08, 0.2, hex('#fff1c0'));
      // light pool + wet streak on the road under the lamp
      const lx = c.x + c.nx * (wl - reach - 0.5) * side;
      const lz = c.z + c.nz * (wl - reach - 0.5) * side;
      glow.add(lx, c.y + 0.035, lz, [warm.r * 0.55, warm.g * 0.55, warm.b * 0.55], 4.6, 0, 1, count * 0.1);
      glow.add(lx, c.y + 0.04, lz, [warm.r * 0.75, warm.g * 0.75, warm.b * 0.75], 16, 1.25, 0, count * 0.21);
      spots.push({ s, side });
      count++;
    }
  }
  return { count, spots };
}

/** Sidewalk crowd spots behind the barriers on straight, ground-level parts of the track. */
export function crowdSeats(track, { limits, avoid = [], every = 1.0, rows = 2, keepFn }) {
  const seats = [];
  for (let s = 0; s < track.length; s += every) {
    const c = track.sampleAt(s);
    if (track.bridge[c.i] || c.y > 0.05 || Math.abs(track.curv[c.i]) > 1 / 200) continue;
    for (const side of [-1, 1]) {
      const si = side < 0 ? 0 : 1;
      const wl = c.w + KERB_WIDTH + c.r;
      if (limits[si][c.i] < wl + 2.4) continue;
      const blocked = avoid.some((a) => {
        let d = Math.abs(s - a.s);
        d = Math.min(d, track.length - d);
        return d < a.r && (a.side === undefined || a.side === side);
      });
      if (blocked || (keepFn && !keepFn(s, side))) continue;
      for (let row = 0; row < rows; row++) {
        const off = (wl + 1.35 + row * 0.8) * side;
        const jitter = row * 0.5;
        const cc = row ? track.sampleAt(s + jitter) : c;
        seats.push({ x: cc.x + cc.nx * off, y: cc.y + CURB_H + row * 0.05, z: cc.z + cc.nz * off, fx: -cc.nx * side, fz: -cc.nz * side });
      }
    }
  }
  return seats;
}

// ---------------------------------------------------------------------------------------
const POINT_VERT = /* glsl */ `
  attribute vec3 aCol;
  attribute float aSize;
  varying vec3 vCol;
  #include <fog_pars_vertex>
  void main() {
    vCol = aCol;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (300.0 / max(1.0, -mvPosition.z));
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }`;
const POINT_FRAG = /* glsl */ `
  varying vec3 vCol;
  #include <fog_pars_fragment>
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    float a = (1.0 - smoothstep(0.25, 1.0, d)) + (1.0 - smoothstep(0.0, 0.25, d)) * 0.8;
    float fogF = 0.0;
    #ifdef USE_FOG
      fogF = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    vec3 col = mix(vCol, vec3(1.0), (1.0 - smoothstep(0.0, 0.3, d)) * 0.6) * a * (1.0 - fogF * 0.55);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

function pointsMesh(count, name) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  const col = new Float32Array(count * 3);
  const size = new Float32Array(count);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const mat = new THREE.ShaderMaterial({
    name,
    vertexShader: POINT_VERT,
    fragmentShader: POINT_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
  });
  const pts = new THREE.Points(geo, mat);
  pts.name = name;
  pts.frustumCulled = false;
  return { pts, pos, col, size, geo };
}

/** Patrol drones circling over the circuit with red/green nav lights and a white strobe. */
export function buildDrones(track, { count = 14, seed = 5 } = {}) {
  const r = prng(seed);
  const pb = new PartBuilder();
  pb.add(PRIM.sphereLo, { pos: [0, 0, 0], scale: [0.55, 0.26, 0.55], color: '#f2efff' });
  pb.add(PRIM.box, { pos: [0, -0.14, 0.3], scale: [0.22, 0.18, 0.22], color: '#2b2d44' });
  for (let k = 0; k < 4; k++) {
    const a = Math.PI / 4 + (k * Math.PI) / 2;
    const x = Math.cos(a) * 0.75;
    const z = Math.sin(a) * 0.75;
    pb.add(PRIM.box, { pos: [x / 2, 0.02, z / 2], rot: [0, -a, 0], scale: [0.78, 0.07, 0.1], color: '#ff2fb4' });
    pb.add(PRIM.cylLo, { pos: [x, 0.1, z], scale: [0.36, 0.03, 0.36], color: '#22e6ff' });
  }
  const geo = pb.build();
  geo.deleteAttribute('aAnim');
  const mat = makeToonMaterial({ vertexColors: true, rim: 0.4, shared: false, name: 'drones' });
  mat.emissive = new THREE.Color('#3a2a66');
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'drones';
  mesh.frustumCulled = false;
  const paths = [];
  for (let k = 0; k < count; k++) {
    const s = (k / count) * track.length + r() * 20;
    const c = track.sampleAt(s);
    paths.push({ cx: c.x, cz: c.z, rx: 10 + r() * 18, rz: 8 + r() * 16, y: c.y + 8 + r() * 12, w: (0.25 + r() * 0.25) * (r() < 0.5 ? -1 : 1), ph: r() * 6.28, scale: 1.6 + r() * 0.8 });
  }
  const lights = pointsMesh(count * 3, 'drone-lights');
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  const v = new THREE.Vector3();
  const sc = new THREE.Vector3();
  const RED = [1.0, 0.18, 0.25];
  const GREEN = [0.2, 1.0, 0.45];
  function update(t) {
    paths.forEach((p, k) => {
      const a = p.ph + t * p.w;
      const x = p.cx + Math.cos(a) * p.rx;
      const z = p.cz + Math.sin(a * 1.3) * p.rz;
      const y = p.y + Math.sin(t * 0.7 + p.ph) * 1.2;
      const vx = -Math.sin(a) * p.rx * p.w;
      const vz = Math.cos(a * 1.3) * 1.3 * p.rz * p.w;
      const yaw = Math.atan2(vz, vx);
      e.set(Math.sin(t * 1.1 + k) * 0.08, -yaw, -0.18, 'YXZ');
      q.setFromEuler(e);
      m4.compose(v.set(x, y, z), q, sc.setScalar(p.scale));
      mesh.setMatrixAt(k, m4);
      const fx = Math.cos(yaw);
      const fz = Math.sin(yaw);
      const rx = -fz;
      const rz = fx;
      const blink = Math.sin(t * 6 + k) > 0 ? 1 : 0.25;
      const strobe = (t * 1.3 + k * 0.17) % 1 < 0.08 ? 1 : 0;
      const L = [
        [x + rx * 0.8 * p.scale, y, z + rz * 0.8 * p.scale, GREEN, 2.2 * blink],
        [x - rx * 0.8 * p.scale, y, z - rz * 0.8 * p.scale, RED, 2.2 * blink],
        [x, y - 0.3 * p.scale, z, [1, 1, 1], 3.6 * strobe],
      ];
      L.forEach(([lx, ly, lz, cc, sz], j) => {
        const o = k * 3 + j;
        lights.pos.set([lx, ly, lz], o * 3);
        lights.col.set(cc, o * 3);
        lights.size[o] = sz;
      });
    });
    mesh.instanceMatrix.needsUpdate = true;
    for (const nm of ['position', 'aCol', 'aSize']) lights.geo.getAttribute(nm).needsUpdate = true;
  }
  update(0);
  mesh.computeBoundingSphere();
  return { mesh, points: lights.pts, update, count };
}

// ---------------------------------------------------------------------------------------
// light show shapes (unit coordinates, y up), polylines
function circlePts(cx, cy, rr, n = 40, a0 = 0, a1 = Math.PI * 2) {
  const out = [];
  for (let k = 0; k <= n; k++) {
    const a = a0 + ((a1 - a0) * k) / n;
    out.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return out;
}
const SHAPES = [
  { name: 'coin', color: ['#ffc83d', '#2bff88'], lines: [circlePts(0, 0, 1), circlePts(0, 0, 0.78), [[0, -0.45], [0, 0.5]], [[-0.3, 0.2], [0, 0.5], [0.3, 0.2]]], second: (x, y) => Math.hypot(x, y) < 0.6 },
  {
    name: 'rocket',
    color: ['#22e6ff', '#ff8c1a'],
    lines: [
      [[0, 1], [0.3, 0.55], [0.3, -0.35], [-0.3, -0.35], [-0.3, 0.55], [0, 1]],
      [[0.3, -0.05], [0.6, -0.55], [0.3, -0.35]],
      [[-0.3, -0.05], [-0.6, -0.55], [-0.3, -0.35]],
      circlePts(0, 0.3, 0.13, 14),
      [[-0.18, -0.45], [0, -1], [0.18, -0.45]],
    ],
    second: (x, y) => y < -0.4,
  },
  {
    name: 'heart',
    color: ['#ff2fb4', '#ff9ad5'],
    lines: [(() => {
      const out = [];
      for (let k = 0; k <= 60; k++) {
        const t = (k / 60) * Math.PI * 2;
        out.push([(16 * Math.sin(t) ** 3) / 17, (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 17]);
      }
      return out;
    })()],
  },
  {
    name: 'gm',
    color: ['#b6ff2b', '#ffc83d'],
    lines: [
      [...circlePts(-0.5, 0, 0.42, 20, 0.35, Math.PI * 2 - 0.1), [-0.08, 0.02], [-0.32, 0.02]],
      [[0.1, -0.42], [0.1, 0.42], [0.42, 0.0], [0.74, 0.42], [0.74, -0.42]],
    ],
    second: (x) => x > 0,
  },
  {
    name: 'chart',
    color: ['#2bff88', '#ff3864'],
    lines: [[[-1, -0.6], [-0.55, -0.15], [-0.2, -0.4], [0.25, 0.25], [0.55, 0.05], [0.95, 0.85]], [[0.6, 0.85], [0.95, 0.85], [0.95, 0.5]], [[-1, -0.9], [1, -0.9]]],
    second: (x, y) => y < -0.85,
  },
  { name: 'diamond', color: ['#22e6ff', '#ffffff'], lines: [[[-0.9, 0.3], [-0.45, 0.8], [0.45, 0.8], [0.9, 0.3], [0, -0.9], [-0.9, 0.3]], [[-0.9, 0.3], [0.9, 0.3]], [[-0.45, 0.8], [0, 0.3], [0.45, 0.8]], [[0, 0.3], [0, -0.9]]] },
  {
    name: 'smile',
    color: ['#ffc83d', '#ff2fb4'],
    lines: [circlePts(0, 0, 1), circlePts(-0.35, 0.3, 0.1, 10), circlePts(0.35, 0.3, 0.1, 10), circlePts(0, 0.05, 0.55, 24, Math.PI + 0.5, Math.PI * 2 - 0.5)],
    second: (x, y) => y < -0.2 && Math.hypot(x, y) < 0.8,
  },
];

function sampleShape(shape, N) {
  const segs = [];
  let total = 0;
  for (const line of shape.lines) {
    for (let k = 0; k < line.length - 1; k++) {
      const [ax, ay] = line[k];
      const [bx, by] = line[k + 1];
      const L = Math.hypot(bx - ax, by - ay);
      segs.push([ax, ay, bx, by, total, L]);
      total += L;
    }
  }
  const out = [];
  let si = 0;
  for (let k = 0; k < N; k++) {
    const d = ((k + 0.5) / N) * total;
    while (si < segs.length - 1 && segs[si][4] + segs[si][5] < d) si++;
    const [ax, ay, bx, by, s0, L] = segs[si];
    const t = L > 0 ? (d - s0) / L : 0;
    out.push([ax + (bx - ax) * t, ay + (by - ay) * t]);
  }
  const c1 = new THREE.Color(shape.color[0]);
  const c2 = new THREE.Color(shape.color[1]);
  return out.map(([x, y]) => ({ x, y, c: shape.second && shape.second(x, y) ? c2 : c1 }));
}

export function buildLightShow({ center, size = 24, count = 140, hold = 5.5, morph = 1.6 } = {}) {
  const shapes = SHAPES.map((s) => sampleShape(s, count));
  // scramble the point order per shape a bit so morphs swirl instead of sliding
  const lights = pointsMesh(count, 'drone-show');
  const c = center.clone();
  const cycle = hold + morph;
  const tmp = new THREE.Color();
  function update(t, camera) {
    const idx = Math.floor(t / cycle);
    const ph = t - idx * cycle;
    const a = shapes[idx % shapes.length];
    const b = shapes[(idx + 1) % shapes.length];
    const m = ph < hold ? 0 : (ph - hold) / morph;
    const e = m * m * (3 - 2 * m);
    // face the camera (yaw only)
    let yaw = 0;
    if (camera) yaw = Math.atan2(camera.position.x - c.x, camera.position.z - c.z);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    for (let k = 0; k < count; k++) {
      const pa = a[k];
      const pbb = b[k];
      const swirl = Math.sin(e * Math.PI) * 0.35;
      const x = (pa.x + (pbb.x - pa.x) * e + Math.sin(k * 1.7) * swirl) * size;
      const y = (pa.y + (pbb.y - pa.y) * e + Math.cos(k * 2.3) * swirl) * size;
      const bob = Math.sin(t * 1.3 + k * 0.4) * 0.25;
      lights.pos[k * 3] = c.x + rx * x;
      lights.pos[k * 3 + 1] = c.y + y + bob;
      lights.pos[k * 3 + 2] = c.z + rz * x;
      tmp.copy(pa.c).lerp(pbb.c, e);
      const tw = 0.85 + 0.15 * Math.sin(t * 5 + k);
      lights.col[k * 3] = tmp.r * tw;
      lights.col[k * 3 + 1] = tmp.g * tw;
      lights.col[k * 3 + 2] = tmp.b * tw;
      lights.size[k] = 7.5;
    }
    for (const nm of ['position', 'aCol', 'aSize']) lights.geo.getAttribute(nm).needsUpdate = true;
  }
  update(0, null);
  return { points: lights.pts, update, shapes: SHAPES.map((s) => s.name) };
}

// ---------------------------------------------------------------------------------------
/** Sweeping searchlight beams from rooftops. spots: [{x, y, z, color}] */
export function buildSearchlights(spots, { length = 170, radius = 9 } = {}) {
  const base = new THREE.CylinderGeometry(radius, 0.7, length, 14, 1, true).translate(0, length / 2, 0);
  const n = base.getAttribute('position').count;
  const idx = base.index.array;
  const pos = [];
  const loc = [];
  const nor = [];
  const ph = [];
  const col = [];
  const index = [];
  spots.forEach((s, k) => {
    const c = new THREE.Color(s.color || '#c7b8ff');
    for (let i = 0; i < n; i++) {
      pos.push(s.x, s.y, s.z);
      loc.push(base.getAttribute('position').getX(i), base.getAttribute('position').getY(i), base.getAttribute('position').getZ(i));
      nor.push(base.getAttribute('normal').getX(i), base.getAttribute('normal').getY(i), base.getAttribute('normal').getZ(i));
      ph.push(k * 1.37 + (s.phase || 0));
      col.push(c.r, c.g, c.b);
    }
    for (let i = 0; i < idx.length; i++) index.push(idx[i] + k * n);
  });
  base.dispose();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aLocal', new THREE.Float32BufferAttribute(loc, 3));
  g.setAttribute('aNor', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aPhase', new THREE.Float32BufferAttribute(ph, 1));
  g.setAttribute('aCol', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  const mat = new THREE.ShaderMaterial({
    name: 'searchlights',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    fog: false,
    uniforms: { uTime, uLen: { value: length } },
    vertexShader: /* glsl */ `
      attribute vec3 aLocal;
      attribute vec3 aNor;
      attribute float aPhase;
      attribute vec3 aCol;
      uniform float uTime;
      varying float vAlong;
      varying float vEdge;
      varying vec3 vCol;
      uniform float uLen;
      mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
      mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
      void main() {
        float tilt = 0.32 + 0.22 * sin(uTime * 0.37 + aPhase * 2.0);
        mat3 R = rotY(uTime * 0.23 + aPhase) * rotZ(tilt);
        vec3 lp = R * aLocal;
        vec3 n = normalize(R * aNor);
        vec3 wp = position + lp;
        vAlong = aLocal.y / uLen;
        vec3 v = normalize(cameraPosition - wp);
        vEdge = abs(dot(v, n));
        vCol = aCol;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying float vAlong;
      varying float vEdge;
      varying vec3 vCol;
      void main() {
        float a = pow(1.0 - vAlong, 1.6) * pow(vEdge, 1.8) * 0.28;
        gl_FragColor = vec4(vCol * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'searchlights';
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

// ---------------------------------------------------------------------------------------
/** Blimp with a ticker screen on both flanks, circling the city. */
export function buildBlimp({ center, radius = 170, y = 64, tapeMat, outline = 0.06 }) {
  const group = new THREE.Group();
  group.name = 'blimp';
  const pb = new PartBuilder();
  pb.add(PRIM.sphere, { pos: [0, 0, 0], scale: [13, 4.2, 4.2], color: '#ff2fb4' });
  pb.add(PRIM.sphere, { pos: [10.5, 0, 0], scale: [2.8, 2.6, 2.6], color: '#ffd21f' });
  pb.add(PRIM.box, { pos: [-11, 0, 0], scale: [3.4, 0.25, 7.5], color: '#22e6ff' });
  pb.add(PRIM.box, { pos: [-11, 0, 0], scale: [3.4, 7.5, 0.25], color: '#22e6ff' });
  pb.add(PRIM.box, { pos: [1, -4.6, 0], scale: [5, 1.2, 1.8], color: '#fffaf0' });
  pb.add(PRIM.box, { pos: [1, -4.4, 0], scale: [4.6, 0.5, 1.9], color: '#22e6ff' });
  const geo = pb.build();
  geo.deleteAttribute('aAnim');
  const body = new THREE.Mesh(geo, makeToonMaterial({ vertexColors: true, rim: 0.35, shared: false, name: 'blimp' }));
  body.name = 'blimp-body';
  group.add(body);
  if (outline > 0) addOutline(body, { thickness: outline, color: 0x0b0326 });
  // ticker screens on both flanks (local +-z)
  const sg = new THREE.BufferGeometry();
  const L = 15;
  const H = 2.4;
  const u = L / (H * 16);
  const P = [];
  const UV = [];
  const SP = [];
  for (const s of [1, -1]) {
    const z = s * 4.05;
    const a = [-L / 2 * s, -H / 2, z];
    const b = [L / 2 * s, -H / 2, z];
    const c = [L / 2 * s, H / 2, z];
    const d = [-L / 2 * s, H / 2, z];
    for (const [p, t] of [[a, [0, 0]], [b, [u, 0]], [c, [u, 1]], [a, [0, 0]], [c, [u, 1]], [d, [0, 1]]]) {
      P.push(...p);
      UV.push(...t);
      SP.push(1.4);
    }
  }
  sg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  sg.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  sg.setAttribute('aSpeed', new THREE.Float32BufferAttribute(SP, 1));
  const screen = new THREE.Mesh(sg, tapeMat);
  screen.name = 'blimp-screen';
  group.add(screen);
  function update(t) {
    const a = t * 0.035;
    group.position.set(center.x + Math.cos(a) * radius, y + Math.sin(t * 0.3) * 1.5, center.z + Math.sin(a) * radius);
    // nose along the direction of travel (+x local = nose)
    group.rotation.set(0, -(a + Math.PI / 2), Math.sin(t * 0.4) * 0.03);
  }
  update(0);
  return { group, update };
}

/** Giant spinning coin (toon gold with an embossed ring and a flame glyph). */
export function buildSpinCoin({ x, y, z, r = 8, outline = 0.05 }) {
  const pb = new PartBuilder();
  pb.add(PRIM.cyl, { pos: [0, 0, 0], rot: [Math.PI / 2, 0, 0], scale: [r, 1.2, r], color: '#ffc83d' });
  pb.add(PRIM.torus, { pos: [0, 0, 0.62], scale: [r * 0.78, r * 0.78, 0.9], color: '#ffe27a' });
  pb.add(PRIM.torus, { pos: [0, 0, -0.62], scale: [r * 0.78, r * 0.78, 0.9], color: '#ffe27a' });
  // simple flame glyph embossed on both faces (our own mark)
  for (const s of [1, -1]) {
    pb.add(PRIM.cone, { pos: [0, 0.6, 0.7 * s], rot: [0, 0, 0], scale: [r * 0.28, r * 0.75, 0.5], color: '#ff8c1a' });
    pb.add(PRIM.sphere, { pos: [0, -0.4, 0.75 * s], scale: [r * 0.3, r * 0.3, 0.5], color: '#ff8c1a' });
  }
  const geo = pb.build();
  geo.deleteAttribute('aAnim');
  const mat = makeToonMaterial({ vertexColors: true, rim: 0.5, shared: false, name: 'spin-coin' });
  mat.emissive = new THREE.Color('#7a4a00');
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'spin-coin';
  mesh.position.set(x, y, z);
  if (outline > 0) addOutline(mesh, { thickness: outline, color: 0x0b0326 });
  return { mesh, update: (t) => (mesh.rotation.y = t * 0.8) };
}

/** Candlestick billboards on posts beside the track (screens into `charts`, posts into `structure`). */
export function buildStreetBoards(track, { placer, structure, charts, nb, glow, us = [0.08, 0.2, 0.3, 0.62, 0.72, 0.8, 0.93] }) {
  const out = [];
  const post = { top: hex('#c9c0f0'), side: hex('#4b3b7e') };
  us.forEach((u, k) => {
    for (const side of k % 2 ? [1, -1] : [-1, 1]) {
      const s = u * track.length;
      const sp = placer.beside(s, side, 6.5, 3);
      if (!sp) continue;
      const c = track.sampleAt(s);
      if (c.y > 0.1) continue;
      // face oncoming karts: mostly towards the road, tilted back along the track
      let fx = sp.fx * 0.75 - c.tx * 0.65;
      let fz = sp.fz * 0.75 - c.tz * 0.65;
      const L = Math.hypot(fx, fz);
      fx /= L;
      fz /= L;
      const W = 11;
      const H = 6.2;
      const y0 = c.y + 3.4;
      const rx = fz;
      const rz = -fx;
      for (const e of [-1, 1]) structure.box(sp.x + rx * (W / 2 - 0.8) * e - fx * 0.3, (c.y + y0) / 2 + 0.2, sp.z + rz * (W / 2 - 0.8) * e - fz * 0.3, Math.atan2(fz, fx), 0.25, (y0 - c.y) / 2 + 0.3, 0.25, post);
      structure.box(sp.x - fx * 0.35, y0 + H / 2, sp.z - fz * 0.35, Math.atan2(rz, rx), W / 2 + 0.35, H / 2 + 0.35, 0.22, { top: hex('#1b1030'), side: hex('#2a1f4a') });
      charts.panel(sp.x, y0 + H / 2, sp.z, fx, fz, W, H, k * 0.173 + 0.05);
      nb.fx = [k * 0.3, 2];
      nb.box(sp.x - fx * 0.2, y0 + H + 0.55, sp.z - fz * 0.2, Math.atan2(rz, rx), W / 2 + 0.35, 0.12, 0.05, hex(k % 2 ? '#2bff88' : '#ff2fb4'));
      const g = new THREE.Color('#2bff88').multiplyScalar(0.55);
      const lat = Math.max(-c.w + 1.2, Math.min(c.w - 1.2, ((sp.x - c.x) * c.nx + (sp.z - c.z) * c.nz) * 0.6));
      glow.add(c.x + c.nx * lat, c.y + 0.035, c.z + c.nz * lat, [g.r, g.g, g.b], 20, 2.2, 0, k * 0.7);
      placer.reserve(sp.x, sp.z, 6);
      out.push({ x: sp.x, z: sp.z, s, side, rect: { x0: sp.x - 6.5, x1: sp.x + 6.5, z0: sp.z - 6.5, z1: sp.z + 6.5 } });
      break;
    }
  });
  return out;
}
