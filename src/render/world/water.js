// Cheap animated water: one ShaderMaterial shared by lake, stream and pond (one merged
// mesh). Analytic ripple normals from a few travelling waves, fresnel blend between a
// deep colour and the sky colour, sun glint, scene fog, tone mapping.
import * as THREE from 'three';
import { streamWaterY, pondWaterY } from './terrain.js';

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
uniform vec3 uShallow;
uniform vec3 uSky;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
varying vec3 vWorld;
varying float vShore;
#include <fog_pars_fragment>
vec2 wave(vec2 p, vec2 dir, float freq, float speed, float amp) {
  float ph = dot(p, dir) * freq + uTime * speed;
  return dir * (cos(ph) * freq * amp);
}
void main() {
  vec2 p = vWorld.xz;
  vec2 g = wave(p, vec2(0.80, 0.60), 0.55, 1.3, 0.05)
         + wave(p, vec2(-0.45, 0.89), 0.9, 1.7, 0.03)
         + wave(p, vec2(0.99, -0.14), 1.7, 2.3, 0.015)
         + wave(p, vec2(-0.7, -0.71), 3.1, 3.1, 0.008);
  vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
  vec3 v = normalize(cameraPosition - vWorld);
  float ndv = max(dot(n, v), 0.0);
  float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
  vec3 base = mix(uDeep, uShallow, vShore);
  vec3 col = mix(base, uSky, clamp(fres, 0.0, 1.0));
  vec3 r = reflect(-v, n);
  float spec = pow(max(dot(r, uSunDir), 0.0), 120.0);
  col += uSunColor * spec * 1.6;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export function createWaterMaterial({ sunDir, skyColor }) {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    fog: true,
    side: THREE.DoubleSide,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uDeep: { value: new THREE.Color('#1d4a5e') },
        uShallow: { value: new THREE.Color('#3f7f78') },
        uSky: { value: new THREE.Color(skyColor) },
        uSunDir: { value: sunDir.clone().normalize() },
        uSunColor: { value: new THREE.Color('#fff2d8') },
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
  const disc = (cx, cz, rx, rz, y, rings = 6, seg = 56, over = 1.06) => {
    const base = pos.length / 3;
    pos.push(cx, y, cz);
    shore.push(0);
    for (let r = 1; r <= rings; r++) {
      const f = (r / rings) * over;
      for (let k = 0; k < seg; k++) {
        const a = (k / seg) * Math.PI * 2;
        pos.push(cx + Math.cos(a) * rx * f, y, cz + Math.sin(a) * rz * f);
        shore.push(Math.min(1, Math.max(0, (f - 0.7) / 0.35)));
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
      pos.push(dense[k].x - tz * hw, y, dense[k].z + tx * hw);
      shore.push(1, 1);
      if (k > 0) {
        const o = base + (k - 1) * 2;
        idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3);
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
