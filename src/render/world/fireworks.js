// Cartoon fireworks over the start/finish arch (all tracks): shells shoot up and pop into
// round or ring bursts of chunky star sparks in the confetti palette; sparks fall with
// gravity and twinkle out. One THREE.Points draw call, CPU-simulated pool (render-only
// randomness is fine here; nothing feeds back into the sim).
import * as THREE from 'three';
import { PALETTE } from '../toon.js';

const VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aAlpha;
varying vec3 vColor;
varying float vAlpha;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * (300.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
void main() {
  // 4-point cartoon star with a white core
  vec2 c = (gl_PointCoord - 0.5) * 2.0;
  float d = abs(c.x) * abs(c.y) * 6.0 + length(c) * 0.55;
  if (d > 0.6 || vAlpha <= 0.0) discard;
  vec3 col = mix(vec3(1.0), vColor, smoothstep(0.08, 0.3, length(c)));
  gl_FragColor = vec4(col, vAlpha);
}`;

export function createFireworks(scene, { origin, max = 900 } = {}) {
  const pos = new Float32Array(max * 3);
  const vel = new Float32Array(max * 3);
  const col = new Float32Array(max * 3);
  const size = new Float32Array(max);
  const alpha = new Float32Array(max);
  const life = new Float32Array(max);
  const ttl = new Float32Array(max);
  const kind = new Uint8Array(max); // 0 free, 1 shell, 2 spark
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
  const aSize = new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage);
  const aAlpha = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', aPos);
  geo.setAttribute('aColor', aCol);
  geo.setAttribute('aSize', aSize);
  geo.setAttribute('aAlpha', aAlpha);
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const points = new THREE.Points(geo, mat);
  points.name = 'fireworks';
  points.frustumCulled = false;
  scene.add(points);

  const colors = PALETTE.fx.confetti.map((h) => new THREE.Color(h));
  const o = origin ? origin.clone() : new THREE.Vector3();
  let active = 0; // highest used slot + 1
  let showTime = 0; // seconds of show left
  let nextShell = 0;
  let quality = 1;

  function alloc() {
    for (let i = 0; i < max; i++) if (kind[i] === 0) return i;
    return -1;
  }
  function spawn(i, k, x, y, z, vx, vy, vz, c, s, t) {
    kind[i] = k;
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
    vel[i * 3] = vx;
    vel[i * 3 + 1] = vy;
    vel[i * 3 + 2] = vz;
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    size[i] = s;
    life[i] = 0;
    ttl[i] = t;
    alpha[i] = 1;
    if (i + 1 > active) active = i + 1;
  }

  function launch(at = o) {
    const i = alloc();
    if (i < 0) return;
    const c = colors[Math.floor(Math.random() * colors.length)];
    spawn(i, 1, at.x + (Math.random() - 0.5) * 24, at.y + 1, at.z + (Math.random() - 0.5) * 24, (Math.random() - 0.5) * 3, 26 + Math.random() * 8, (Math.random() - 0.5) * 3, c, 7, 1.1 + Math.random() * 0.4);
  }

  function burst(i) {
    const x = pos[i * 3];
    const y = pos[i * 3 + 1];
    const z = pos[i * 3 + 2];
    const c1 = colors[Math.floor(Math.random() * colors.length)];
    const c2 = colors[Math.floor(Math.random() * colors.length)];
    const n = Math.round((40 + Math.random() * 30) * quality);
    const ring = Math.random() < 0.35;
    const speed = 11 + Math.random() * 6;
    for (let k = 0; k < n; k++) {
      const j = alloc();
      if (j < 0) break;
      let dx;
      let dy;
      let dz;
      if (ring) {
        const a = (k / n) * Math.PI * 2;
        dx = Math.cos(a);
        dy = Math.sin(a) * 0.35;
        dz = Math.sin(a);
      } else {
        // uniform-ish sphere
        dy = Math.random() * 2 - 1;
        const r = Math.sqrt(1 - dy * dy);
        const a = Math.random() * Math.PI * 2;
        dx = Math.cos(a) * r;
        dz = Math.sin(a) * r;
      }
      const sp = speed * (ring ? 1 : 0.7 + Math.random() * 0.3);
      spawn(j, 2, x, y, z, dx * sp, dy * sp, dz * sp, k % 2 ? c1 : c2, 5 + Math.random() * 3, 1.3 + Math.random() * 0.7);
    }
  }

  function update(dt) {
    if (showTime > 0) {
      showTime -= dt;
      nextShell -= dt;
      if (nextShell <= 0) {
        launch();
        if (Math.random() < 0.35) launch();
        nextShell = 0.35 + Math.random() * 0.45;
      }
    }
    if (active === 0) return;
    let last = 0;
    for (let i = 0; i < active; i++) {
      if (kind[i] === 0) {
        alpha[i] = 0;
        continue;
      }
      life[i] += dt;
      const g = kind[i] === 1 ? 14 : 6;
      const drag = kind[i] === 1 ? 1 : Math.exp(-dt * 1.6);
      vel[i * 3] *= drag;
      vel[i * 3 + 2] *= drag;
      vel[i * 3 + 1] = vel[i * 3 + 1] * drag - g * dt;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      const t = life[i] / ttl[i];
      if (kind[i] === 1) {
        alpha[i] = 1;
        if (t >= 1 || vel[i * 3 + 1] < 2) {
          kind[i] = 0;
          alpha[i] = 0;
          burst(i);
          continue;
        }
      } else {
        // twinkle out
        alpha[i] = t > 0.6 ? Math.max(0, (1 - t) / 0.4) * (0.6 + 0.4 * Math.sin(life[i] * 30 + i)) : 1;
        if (t >= 1) {
          kind[i] = 0;
          alpha[i] = 0;
          continue;
        }
      }
      last = i + 1;
    }
    active = Math.max(last, 0);
    geo.setDrawRange(0, active);
    aPos.needsUpdate = true;
    aCol.needsUpdate = true;
    aSize.needsUpdate = true;
    aAlpha.needsUpdate = true;
  }

  return {
    points,
    /** Start (or extend) a show of `seconds` above the origin. */
    start(seconds = 12) {
      if (showTime <= 0) nextShell = 0;
      showTime = Math.max(showTime, seconds);
    },
    launch,
    update,
    setQuality(level) {
      quality = level === 'low' ? 0.5 : level === 'medium' ? 0.75 : 1;
    },
    get active() {
      return active;
    },
    get showing() {
      return showTime > 0;
    },
    clear() {
      kind.fill(0);
      alpha.fill(0);
      active = 0;
      showTime = 0;
      geo.setDrawRange(0, 0);
    },
    dispose() {
      scene.remove(points);
      geo.dispose();
      mat.dispose();
    },
  };
}
