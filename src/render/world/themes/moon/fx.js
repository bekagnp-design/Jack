// Moon Base render FX building blocks (render only, never feeds the sim):
//   MOON_PARS / MOON_CHUNK   vertex animation for merged props: aAnim = (phase, hop, wave, sway)
//                            with a slow LOW-GRAVITY hop, aSpin = (pivotX, pivotZ, rad/s, phase)
//                            spins parts about a vertical axis (radar dishes, beacons)
//   MoonParts                PartBuilder that also writes aSpin
//   makeMoonToon(opts)       toon material running MOON_CHUNK (+ outline helper)
//   makeGlassMaterial(opts)  fresnel bubble glass (domes, helmets), runs MOON_CHUNK too
//   createLights(points)     ONE THREE.Points draw call for every blinking / pulsing light
//   createPuffs(max)         CPU pool of soft cartoon puffs (kart dust, rocket smoke) that
//                            float and fall slowly (low gravity look)
//   createDust(count)        GPU-only floating dust motes wrapped around the camera
import * as THREE from 'three';
import { makeToonMaterial } from '../../../toon.js';
import { PartBuilder } from '../../toonfx.js';
import { worldTime, worldHype, addAnimatedOutline } from '../../toonfx.js';

export const MOON_PARS = 'attribute vec4 aAnim;\nattribute vec4 aSpin;\nuniform float uWorldTime;\nuniform float uHype;\n';

const SPIN = /* glsl */ `
  float spA = uWorldTime * aSpin.z + aSpin.w;
  float spC = cos(spA);
  float spS = sin(spA);
`;
export const MOON_CHUNK = /* glsl */ `
  {
    ${SPIN}
    if (aSpin.z != 0.0) {
      vec2 d = transformed.xz - aSpin.xy;
      transformed.xz = aSpin.xy + vec2(d.x * spC - d.y * spS, d.x * spS + d.y * spC);
    }
    float lt = uWorldTime + aAnim.x;
    // low-gravity hop: slow parabolic arcs with a hang time at the top
    float hp = fract(lt * 0.42);
    transformed.y += 4.0 * hp * (1.0 - hp) * aAnim.y * uHype;
    transformed.x += sin(lt * 7.0) * aAnim.z;
    transformed.z += cos(lt * 5.7) * aAnim.z * 0.6;
    transformed.y += sin(lt * 0.8) * aAnim.w * 0.6;
    transformed.x += sin(lt * 0.5) * aAnim.w;
    transformed.z += cos(lt * 0.43) * aAnim.w * 0.8;
  }
`;
const NORMAL_CHUNK = /* glsl */ `
  {
    ${SPIN}
    if (aSpin.z != 0.0) objectNormal.xz = vec2(objectNormal.x * spC - objectNormal.z * spS, objectNormal.x * spS + objectNormal.z * spC);
  }
`;
export const MOON_UNIFORMS = { uWorldTime: worldTime, uHype: worldHype };

/** PartBuilder that also records aSpin = (pivotX, pivotZ, speed, phase) per part. */
export class MoonParts extends PartBuilder {
  constructor() {
    super();
    this.spin = [];
  }
  add(geo, o = {}) {
    const n = geo.getAttribute('position').count;
    const s = o.spin || [0, 0, 0, 0];
    for (let i = 0; i < n; i++) this.spin.push(s[0], s[1], s[2], s[3]);
    return super.add(geo, o);
  }
  /** Cylinder strut between two points (radius r). */
  strut(geo, a, b, r, color, extra = {}) {
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length() || 1e-3;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(len));
    return this.add(geo, { ...extra, pos: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], quat: q, scale: [r, len, r], color });
  }
  build() {
    const g = super.build();
    g.setAttribute('aSpin', new THREE.Float32BufferAttribute(this.spin, 4));
    return g;
  }
}

/** Toon material (vertex colours) that runs MOON_CHUNK. */
export function makeMoonToon({ rim = 0.3, name = 'moonProps', ...rest } = {}) {
  const mat = makeToonMaterial({ vertexColors: true, rim, shared: false, name, ...rest });
  const rimCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    if (typeof rimCompile === 'function') rimCompile.call(mat, shader, r);
    Object.assign(shader.uniforms, MOON_UNIFORMS);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `${MOON_PARS}\nvoid main() {`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${NORMAL_CHUNK}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${MOON_CHUNK}`);
  };
  mat.customProgramCacheKey = () => `moonToon_${mat.userData.rim > 0 ? 'rim' : 'flat'}`;
  return mat;
}

export function addMoonOutline(mesh, thickness) {
  return addAnimatedOutline(mesh, { thickness, pars: MOON_PARS, chunk: MOON_CHUNK, uniforms: MOON_UNIFORMS, key: 'moon' });
}

/** Bubble glass: transparent, fresnel edge, one hard cartoon glint. Runs MOON_CHUNK. */
export function makeGlassMaterial({ color = '#a8f0ff', base = 0.1, edge = 0.55 } = {}) {
  const mat = new THREE.ShaderMaterial({
    name: 'moonGlass',
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      { uColor: { value: new THREE.Color(color) }, uBase: { value: base }, uEdge: { value: edge } },
    ]),
    vertexShader: /* glsl */ `
      #include <common>
      #include <fog_pars_vertex>
      ${MOON_PARS}
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vec3 transformed = position;
        ${MOON_CHUNK}
        vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = -mvPosition.xyz;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uColor;
      uniform float uBase;
      uniform float uEdge;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vec3 n = normalize(vN);
        vec3 v = normalize(vV);
        float f = 1.0 - abs(dot(n, v));
        float rimBand = smoothstep(0.55, 0.62, f);
        float a = uBase + rimBand * uEdge * 0.6 + f * f * uEdge * 0.4;
        vec3 col = mix(uColor, vec3(1.0), rimBand * 0.5);
        // hard cartoon glint (view space, upper left)
        float g = dot(faceDirection(n), normalize(vec3(-0.45, 0.6, 0.65)));
        float glint = smoothstep(0.93, 0.95, g);
        col = mix(col, vec3(1.0), glint);
        a = max(a, glint * 0.85);
        gl_FragColor = vec4(col, a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  // faceDirection helper: n flipped towards the viewer for double-sided shells
  mat.fragmentShader = mat.fragmentShader.replace(
    'void main() {',
    'vec3 faceDirection(vec3 n) { return gl_FrontFacing ? n : -n; }\nvoid main() {',
  );
  mat.uniforms.uWorldTime = worldTime;
  mat.uniforms.uHype = worldHype;
  return mat;
}

// ---------------------------------------------------------------------------------------
// Lights: every blinking / pulsing beacon in one Points draw call.
// light = {x, y, z, color, size (m), mode: 'pulse'|'blink'|'chase'|'steady'|'flash', rate, phase}
const LIGHT_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute vec4 aParams; // phase, rate, mode, size
  uniform float uTime;
  uniform float uScale;
  uniform float fogNear;
  uniform float fogFar;
  varying vec3 vColor;
  varying float vK;
  void main() {
    float ph = aParams.x;
    float rate = aParams.y;
    float mode = aParams.z;
    float k = 1.0;
    float t = uTime * rate + ph;
    if (mode < 0.5) k = 0.6 + 0.4 * sin(t * 6.2832);                      // pulse
    else if (mode < 1.5) k = fract(t) < 0.32 ? 1.0 : 0.1;                  // blink
    else if (mode < 2.5) { float w = fract(ph - uTime * rate); k = 0.3 + 0.7 * pow(1.0 - w, 5.0); } // chase
    else if (mode < 3.5) k = 0.9;                                          // steady
    else k = fract(t) < 0.08 ? 1.4 : 0.05;                                 // strobe flash
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float depth = -mv.z;
    k *= 1.0 - smoothstep(fogNear, fogFar * 1.7, depth) * 0.9;
    vK = k;
    vColor = aColor;
    gl_PointSize = clamp(aParams.w * uScale / max(0.5, depth) * (0.75 + 0.35 * k), 1.5, 72.0);
    gl_Position = projectionMatrix * mv;
  }`;
const LIGHT_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vK;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float core = 1.0 - smoothstep(0.22, 0.3, d);
    float halo = pow(1.0 - d, 2.2) * 0.75;
    vec3 col = vColor * halo + mix(vColor, vec3(1.0), 0.65) * core;
    gl_FragColor = vec4(col * vK, 1.0);
  }`;
const MODES = { pulse: 0, blink: 1, chase: 2, steady: 3, flash: 4 };

export function createLights(list) {
  const n = Math.max(1, list.length);
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const par = new Float32Array(n * 4);
  const c = new THREE.Color();
  list.forEach((l, i) => {
    pos.set([l.x, l.y, l.z], i * 3);
    c.set(l.color ?? '#61f3ff');
    col.set([c.r, c.g, c.b], i * 3);
    par.set([l.phase ?? 0, l.rate ?? 1, MODES[l.mode] ?? 0, l.size ?? 0.5], i * 4);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aParams', new THREE.BufferAttribute(par, 4));
  geo.setDrawRange(0, list.length);
  geo.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    name: 'moonLights',
    vertexShader: LIGHT_VERT,
    fragmentShader: LIGHT_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uTime: { value: 0 }, uScale: { value: 400 } }]),
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'moon-lights';
  points.frustumCulled = false;
  points.userData.noOutline = true;
  points.onBeforeRender = (renderer, scene, camera) => {
    const h = renderer.getDrawingBufferSize(_v2).y;
    mat.uniforms.uScale.value = h / (2 * Math.tan(((camera.fov || 60) * Math.PI) / 360));
  };
  return {
    points,
    count: list.length,
    update(t) {
      mat.uniforms.uTime.value = t;
    },
  };
}
const _v2 = new THREE.Vector2();

// ---------------------------------------------------------------------------------------
// Puffs: soft round cartoon clouds (kart dust, rocket smoke). Normal blending, one draw call.
const PUFF_VERT = /* glsl */ `
  attribute vec3 aColor;
  attribute vec2 aSA; // size (m), alpha
  uniform float uScale;
  varying vec3 vColor;
  varying float vA;
  void main() {
    vColor = aColor;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vA = aSA.y * smoothstep(2.0, 7.0, -mv.z); // never block the chase camera
    gl_PointSize = clamp(aSA.x * uScale / max(0.5, -mv.z), 0.0, 160.0);
    gl_Position = projectionMatrix * mv;
  }`;
const PUFF_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vA;
  void main() {
    vec2 c = (gl_PointCoord - 0.5) * 2.0;
    float d = length(c);
    if (d > 1.0 || vA <= 0.01) discard;
    // flat cartoon puff: lit cap top-left, shaded crescent bottom-right, inked rim
    float lit = smoothstep(0.1, 0.0, length(c - vec2(-0.25, -0.3)) - 0.55);
    vec3 col = vColor * mix(0.78, 1.08, lit);
    col = mix(col, vColor * 0.8, smoothstep(0.84, 0.92, d));
    gl_FragColor = vec4(col, vA * (1.0 - smoothstep(0.92, 1.0, d)));
  }`;

export function createPuffs(max = 600) {
  const pos = new Float32Array(max * 3);
  const vel = new Float32Array(max * 3);
  const col = new Float32Array(max * 3);
  const sa = new Float32Array(max * 2);
  const life = new Float32Array(max);
  const ttl = new Float32Array(max);
  const grav = new Float32Array(max);
  const s0 = new Float32Array(max);
  const grow = new Float32Array(max);
  const alpha0 = new Float32Array(max);
  const geo = new THREE.BufferGeometry();
  const aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const aCol = new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage);
  const aSA = new THREE.BufferAttribute(sa, 2).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', aPos);
  geo.setAttribute('aColor', aCol);
  geo.setAttribute('aSA', aSA);
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    name: 'moonPuffs',
    vertexShader: PUFF_VERT,
    fragmentShader: PUFF_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: { uScale: { value: 400 } },
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'moon-puffs';
  points.frustumCulled = false;
  points.renderOrder = 2;
  points.userData.noOutline = true;
  points.onBeforeRender = (renderer, scene, camera) => {
    const h = renderer.getDrawingBufferSize(_v2).y;
    mat.uniforms.uScale.value = h / (2 * Math.tan(((camera.fov || 60) * Math.PI) / 360));
  };
  let head = 0;
  let used = 0;
  const c = new THREE.Color();
  let budget = max;

  function emit(x, y, z, vx, vy, vz, color, size, ttlS, { gravity = -1.62, growth = 1.2, alpha = 0.8 } = {}) {
    // ring buffer: oldest puff is recycled
    const i = head;
    head = (head + 1) % budget;
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
    vel[i * 3] = vx;
    vel[i * 3 + 1] = vy;
    vel[i * 3 + 2] = vz;
    c.set(color);
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
    life[i] = 0;
    ttl[i] = ttlS;
    grav[i] = gravity;
    s0[i] = size;
    grow[i] = growth;
    alpha0[i] = alpha;
    used = Math.max(used, i + 1);
  }

  function update(dt) {
    for (let i = 0; i < used; i++) {
      if (ttl[i] <= 0) {
        sa[i * 2 + 1] = 0;
        continue;
      }
      life[i] += dt;
      const f = life[i] / ttl[i];
      if (f >= 1) {
        ttl[i] = 0;
        sa[i * 2 + 1] = 0;
        continue;
      }
      vel[i * 3 + 1] += grav[i] * dt;
      const drag = Math.max(0, 1 - dt * 0.6);
      vel[i * 3] *= drag;
      vel[i * 3 + 2] *= drag;
      pos[i * 3] += vel[i * 3] * dt;
      pos[i * 3 + 1] += vel[i * 3 + 1] * dt;
      pos[i * 3 + 2] += vel[i * 3 + 2] * dt;
      sa[i * 2] = s0[i] * (1 + grow[i] * f) * Math.min(1, f * 8);
      sa[i * 2 + 1] = alpha0[i] * (1 - f * f);
    }
    geo.setDrawRange(0, used);
    aPos.needsUpdate = true;
    aCol.needsUpdate = true;
    aSA.needsUpdate = true;
  }

  return {
    points,
    emit,
    update,
    clear() {
      ttl.fill(0);
      sa.fill(0);
    },
    setBudget(n) {
      budget = Math.max(16, Math.min(max, n));
      head %= budget;
    },
    get active() {
      let k = 0;
      for (let i = 0; i < used; i++) if (ttl[i] > 0) k++;
      return k;
    },
  };
}

// ---------------------------------------------------------------------------------------
// Floating dust motes: GPU only, wrapped in a box around the camera, drifting slowly.
export function createDust(count = 500, { box = 70, height = 26, color = '#e6e0ff' } = {}) {
  const pos = new Float32Array(count * 3);
  const rnd = new Float32Array(count);
  let a = 12345;
  const r = () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
  for (let i = 0; i < count; i++) {
    pos[i * 3] = r() * box;
    pos[i * 3 + 1] = r() * height;
    pos[i * 3 + 2] = r() * box;
    rnd[i] = r();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  const mat = new THREE.ShaderMaterial({
    name: 'moonDust',
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uBox: { value: new THREE.Vector3(box, height, box) },
      uColor: { value: new THREE.Color(color) },
      uScale: { value: 400 },
    },
    vertexShader: /* glsl */ `
      attribute float aRnd;
      uniform float uTime;
      uniform vec3 uCam;
      uniform vec3 uBox;
      uniform float uScale;
      varying float vA;
      void main() {
        vec3 p = position;
        float t = uTime;
        // slow floaty drift: rise and sink in long arcs, sideways wander
        p.x += sin(t * 0.11 + aRnd * 40.0) * 3.0 + t * 0.35;
        p.z += cos(t * 0.09 + aRnd * 23.0) * 3.0 + t * 0.2;
        p.y += sin(t * 0.17 + aRnd * 61.0) * 2.0 + t * (0.12 + aRnd * 0.1);
        vec3 lo = uCam - vec3(uBox.x * 0.5, 6.0, uBox.z * 0.5);
        p = lo + mod(p - lo, uBox);
        vec3 rel = (p - lo) / uBox;
        float edge = min(min(rel.x, 1.0 - rel.x), min(rel.z, 1.0 - rel.z));
        float edgeY = min(rel.y, 1.0 - rel.y);
        vA = smoothstep(0.0, 0.15, edge) * smoothstep(0.0, 0.15, edgeY) * (0.45 + 0.55 * sin(t * 1.7 + aRnd * 90.0) * 0.5 + 0.25);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vA *= smoothstep(0.6, 3.0, -mv.z);
        gl_PointSize = clamp((0.08 + aRnd * 0.1) * uScale / max(0.5, -mv.z), 1.0, 9.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vA;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        gl_FragColor = vec4(uColor * vA * (1.0 - d * d), 1.0);
      }`,
  });
  const points = new THREE.Points(geo, mat);
  points.name = 'moon-dust';
  points.frustumCulled = false;
  points.userData.noOutline = true;
  points.onBeforeRender = (renderer, scene, camera) => {
    const h = renderer.getDrawingBufferSize(_v2).y;
    mat.uniforms.uScale.value = h / (2 * Math.tan(((camera.fov || 60) * Math.PI) / 360));
  };
  return {
    points,
    update(t, camera) {
      mat.uniforms.uTime.value = t;
      if (camera) mat.uniforms.uCam.value.copy(camera.position);
    },
    setCount(n) {
      geo.setDrawRange(0, Math.max(0, Math.min(count, n)));
    },
  };
}
