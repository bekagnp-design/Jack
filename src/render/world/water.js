// Stylised cartoon water: one ShaderMaterial shared by lake, stream and pond (one merged
// mesh). Hard colour bands deep -> turquoise -> shallow, a solid white foam lip at the
// shore, animated foam rings travelling to the shore, drifting wave dashes and twinkling
// star sparkles. Scene fog, tone mapping. `shore` attribute: 0 = open water, 1 = shore.
import * as THREE from 'three';
import { streamWaterY, pondWaterY } from './terrain.js';
import { themePalette } from '../toon.js';

const VERT = /* glsl */ `
attribute float shore;
varying vec3 vWorld;
varying float vShore;
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vShore = shore;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uDeep;
uniform vec3 uWater;
uniform vec3 uShallow;
uniform vec3 uFoam;
uniform vec3 uSunDir;
varying vec3 vWorld;
varying float vShore;
#include <fog_pars_fragment>
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  vec2 p = vWorld.xz;
  float wob = vnoise(p * 0.08 + uTime * 0.05) - 0.5;
  float s = clamp(vShore + wob * 0.08, 0.0, 1.0);
  // hard toon colour bands
  vec3 col = uDeep;
  col = mix(col, uWater, step(0.42, s));
  col = mix(col, uShallow, step(0.8, s));
  // drifting wave dashes (lighter streaks), broken up by noise
  float wl = sin(p.x * 0.35 + p.y * 0.12 + uTime * 0.9 + vnoise(p * 0.15) * 4.0);
  float dash = step(0.93, wl) * step(0.45, vnoise(p * 0.3 + uTime * 0.1));
  col = mix(col, uShallow, dash * 0.7);
  // foam rings rolling towards the shore
  float ring = fract(s * 2.2 - uTime * 0.18);
  float ringMask = smoothstep(0.55, 0.7, s) * step(0.86, ring) * step(0.35, vnoise(p * 0.5 + 3.0));
  col = mix(col, uFoam, ringMask * 0.85);
  // solid foam lip at the shore, scalloped edge
  float lip = step(0.93 - vnoise(p * 0.6 + uTime * 0.2) * 0.05, s);
  col = mix(col, uFoam, lip);
  // twinkling star sparkles (one per 3 m cell, blinking at random times)
  vec2 cell = floor(p / 3.0);
  vec2 cp = fract(p / 3.0) - 0.5 - (vec2(hash(cell), hash(cell + 7.0)) - 0.5) * 0.6;
  float tw = pow(max(0.0, sin(uTime * 2.5 + hash(cell + 3.0) * 40.0)), 24.0);
  float star = (1.0 - smoothstep(0.0, 0.06, abs(cp.x) * abs(cp.y) * 40.0 + length(cp) * 0.6)) * tw;
  col = mix(col, vec3(1.0), clamp(star * (1.0 - lip), 0.0, 1.0));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export function createWaterMaterial({ sunDir, theme = 'lake' } = {}) {
  const P = themePalette(theme);
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    fog: true,
    side: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color(P.waterDeep || '#1478c8') },
        uWater: { value: new THREE.Color(P.water || '#2fc3e8') },
        uShallow: { value: new THREE.Color('#7fe6f2') },
        uFoam: { value: new THREE.Color(P.foam || '#ffffff') },
        uSunDir: { value: (sunDir || new THREE.Vector3(0, 1, 0)).clone().normalize() },
      },
    ]),
  });
}

/** Merged water geometry: lake ellipse, stream ribbon, pond disc. */
export function buildWaterGeometry(track) {
  const sc = track.scenery || {};
  const pos = [];
  const shore = [];
  const idx = [];
  const disc = (cx, cz, rx, rz, y, rings = 12, seg = 64, over = 1.16) => {
    const base = pos.length / 3;
    pos.push(cx, y, cz);
    shore.push(0);
    for (let r = 1; r <= rings; r++) {
      const f = (r / rings) * over;
      for (let k = 0; k < seg; k++) {
        const a = (k / seg) * Math.PI * 2;
        pos.push(cx + Math.cos(a) * rx * f, y, cz + Math.sin(a) * rz * f);
        shore.push(Math.min(1, Math.max(0, (f - 0.6) / 0.52)));
      }
    }
    for (let k = 0; k < seg; k++) idx.push(base, base + 1 + ((k + 1) % seg), base + 1 + k);
    for (let r = 1; r < rings; r++) {
      const o0 = base + 1 + (r - 1) * seg;
      const o1 = base + 1 + r * seg;
      for (let k = 0; k < seg; k++) {
        const k1 = (k + 1) % seg;
        idx.push(o0 + k, o0 + k1, o1 + k, o0 + k1, o1 + k1, o1 + k);
      }
    }
  };
  if (sc.lake) disc(sc.lake.cx, sc.lake.cz, sc.lake.rx, sc.lake.rz, sc.lake.y);
  const st = sc.stream;
  if (st?.points?.length > 1) {
    // densify the polyline (Catmull-Rom) then extrude a ribbon
    const P = st.points;
    const dense = [];
    for (let k = 0; k < P.length - 1; k++) {
      const p0 = P[Math.max(0, k - 1)];
      const p1 = P[k];
      const p2 = P[k + 1];
      const p3 = P[Math.min(P.length - 1, k + 2)];
      const steps = Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / 4);
      for (let s = 0; s < steps; s++) {
        const t = s / steps;
        const cr = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
        dense.push({ x: cr(p0.x, p1.x, p2.x, p3.x), z: cr(p0.z, p1.z, p2.z, p3.z) });
      }
    }
    dense.push(P[P.length - 1]);
    let total = 0;
    const acc = [0];
    for (let k = 1; k < dense.length; k++) {
      total += Math.hypot(dense[k].x - dense[k - 1].x, dense[k].z - dense[k - 1].z);
      acc.push(total);
    }
    const hw = (st.width || 6) * 0.5 + 4;
    const base = pos.length / 3;
    for (let k = 0; k < dense.length; k++) {
      const a = dense[Math.max(0, k - 1)];
      const b = dense[Math.min(dense.length - 1, k + 1)];
      let tx = b.x - a.x;
      let tz = b.z - a.z;
      const l = Math.hypot(tx, tz) || 1;
      tx /= l;
      tz /= l;
      const y = streamWaterY(st, acc[k] / total);
      pos.push(dense[k].x + tz * hw, y, dense[k].z - tx * hw);
      pos.push(dense[k].x, y, dense[k].z);
      pos.push(dense[k].x - tz * hw, y, dense[k].z + tx * hw);
      shore.push(1, 0.5, 1);
      if (k > 0) {
        const o = base + (k - 1) * 3;
        idx.push(o, o + 3, o + 1, o + 1, o + 3, o + 4);
        idx.push(o + 1, o + 4, o + 2, o + 2, o + 4, o + 5);
      }
    }
    if (st.pond) disc(st.pond.x, st.pond.z, st.pond.r, st.pond.r, pondWaterY(st), 3, 32, 1.12);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('shore', new THREE.Float32BufferAttribute(shore, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}
