// Moon Base sky: deep indigo gradient, a candy nebula band, procedural twinkling stars with
// a few chunky 4-point cartoon stars, a crisp white sun with toon halo rings, the odd
// shooting star, and the Earth hanging big over the horizon (toon terminator, atmosphere
// rim, slowly rotating painted continents). Everything follows the camera.
import * as THREE from 'three';
import { themePalette } from '../../../toon.js';
import { makeCanvas, canvasTexture } from '../../textures.js';
import { prng } from '../../noise.js';

const P = themePalette('moon');

export function buildMoonSky({ sunDir, earth = { azimuth: 2.2, elevation: 0.42, size: 0.16 }, radius = 1800 } = {}) {
  const group = new THREE.Group();
  group.name = 'moon-sky';
  const uTime = { value: 0 };
  const mat = new THREE.ShaderMaterial({
    name: 'moonSky',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(P.skyTop) },
      uHorizon: { value: new THREE.Color(P.skyHorizon) },
      uNebA: { value: new THREE.Color('#ff4dd2') },
      uNebB: { value: new THREE.Color('#6a4cff') },
      uSunDir: { value: sunDir.clone().normalize() },
      uTime,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop, uHorizon, uNebA, uNebB, uSunDir;
      uniform float uTime;
      varying vec3 vDir;
      float h31(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      vec3 h33(vec3 p) { return vec3(h31(p), h31(p + 17.3), h31(p + 41.7)); }
      float vn(vec3 p) {
        vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      // star layer: one candidate star per 3D cell near the unit sphere
      float stars(vec3 d, float scale, float thresh, float sz, float tw) {
        vec3 p = d * scale;
        vec3 c = floor(p);
        float h = h31(c);
        if (h < thresh) return 0.0;
        vec3 o = 0.25 + 0.5 * h33(c + 3.1);
        float dist = length(fract(p) - o);
        float twinkle = 0.65 + 0.35 * sin(uTime * (1.5 + h * 3.0) * tw + h * 60.0);
        return (1.0 - smoothstep(sz * 0.6, sz, dist)) * twinkle;
      }
      void main() {
        vec3 d = normalize(vDir);
        float hgt = d.y;
        vec3 col = mix(uHorizon, uTop, smoothstep(-0.02, 0.55, pow(max(hgt, 0.0), 0.6)));
        // glowing horizon line (bright lilac) where the sky meets the far ridges
        col += vec3(0.16, 0.12, 0.34) * (1.0 - smoothstep(0.0, 0.08, abs(hgt)));
        // nebula band: wobbly ribbon across the sky in pink / violet
        vec3 bn = normalize(vec3(0.35, 0.55, 0.76));
        float bd = dot(d, bn);
        float wob = vn(d * 3.0) * 0.25 - 0.12;
        float band = exp(-pow((bd + wob) / 0.2, 2.0));
        float cl = vn(d * 6.0 + 4.0) * 0.6 + vn(d * 13.0) * 0.4;
        float neb = band * smoothstep(0.35, 0.75, cl);
        col = mix(col, mix(uNebB, uNebA, smoothstep(0.45, 0.85, cl)), neb * 0.32 * smoothstep(-0.05, 0.2, hgt));
        // stars: dense faint layer + sparse bright layer, more of them inside the band
        float above = smoothstep(-0.02, 0.06, hgt);
        float s1 = stars(d, 120.0, 0.86 - band * 0.06, 0.16, 1.0);
        float s2 = stars(d, 46.0, 0.93, 0.13, 0.6);
        col += vec3(0.85, 0.88, 1.0) * s1 * 0.75 * above;
        col += vec3(1.0, 0.97, 0.85) * s2 * 1.1 * above;
        // chunky cartoon 4-point stars
        {
          vec3 p = d * 14.0;
          vec3 c = floor(p);
          float h = h31(c + 9.0);
          if (h > 0.9) {
            vec3 o = 0.3 + 0.4 * h33(c + 5.0);
            vec3 q = fract(p) - o;
            vec3 a1 = normalize(cross(d, vec3(0.0, 1.0, 0.0)));
            vec3 a2 = cross(d, a1);
            vec2 uv = vec2(dot(q, a1), dot(q, a2)) * 9.0;
            float tw = 0.75 + 0.25 * sin(uTime * 1.3 + h * 40.0);
            float star = 1.0 - smoothstep(0.0, 0.08, abs(uv.x) * abs(uv.y) * 3.0 + length(uv) * 0.35 - 0.3 * tw);
            col = mix(col, vec3(1.0, 0.98, 0.86), star * above);
          }
        }
        // sun: white disc, toon halo rings, soft glow
        float s = max(dot(d, normalize(uSunDir)), 0.0);
        float disc = smoothstep(0.9988, 0.9991, s);
        float halo1 = smoothstep(0.9955, 0.9958, s) * 0.28;
        float halo2 = smoothstep(0.986, 0.9863, s) * 0.12;
        col = mix(col, vec3(1.0, 0.99, 0.95), max(disc, max(halo1, halo2)));
        col += vec3(0.55, 0.5, 0.9) * pow(s, 24.0) * 0.35;
        // shooting star: every ~6 s a short streak along a great circle
        {
          float cyc = floor(uTime / 6.0);
          float ph = fract(uTime / 6.0);
          vec3 r = h33(vec3(cyc, 1.0, 7.0)) * 2.0 - 1.0;
          vec3 a0 = normalize(vec3(r.x, 0.45 + abs(r.y) * 0.4, r.z));
          vec3 ax = normalize(cross(a0, normalize(vec3(r.z, 0.2, -r.x))));
          vec3 dirT = normalize(cross(ax, a0));
          float along = dot(d - a0, dirT);
          float across = abs(dot(d, ax));
          float head = ph * 0.5;
          float tail = clamp((head - along) / 0.12, 0.0, 1.0);
          float on = step(0.0, along) * step(along, head) * (1.0 - smoothstep(0.0015, 0.003, across));
          col += vec3(1.0, 0.95, 0.85) * on * (1.0 - tail) * step(ph, 0.35) * above;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), mat);
  dome.name = 'sky';
  dome.renderOrder = -10;
  dome.frustumCulled = false;
  group.add(dome);

  // Earth
  const dist = radius * 0.82;
  const er = dist * Math.tan((earth.size || 0.16) / 2) * 1.3; // a bit bigger than the hint: cartoon
  const dir = new THREE.Vector3(
    Math.cos(earth.elevation) * Math.cos(earth.azimuth),
    Math.sin(earth.elevation),
    Math.cos(earth.elevation) * Math.sin(earth.azimuth),
  ).normalize();
  const earthMat = new THREE.ShaderMaterial({
    name: 'earth',
    fog: false,
    uniforms: {
      uMap: { value: earthTexture() },
      uSunDir: { value: sunDir.clone().normalize() },
      uTime,
      uAtmo: { value: new THREE.Color('#61f3ff') },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vWN;
      varying vec3 vV;
      void main() {
        vUv = uv;
        vN = normalize(normalMatrix * normal);
        vWN = normalize(mat3(modelMatrix) * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uSunDir;
      uniform vec3 uAtmo;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vWN;
      varying vec3 vV;
      void main() {
        vec2 uv = vec2(vUv.x + uTime * 0.004, vUv.y);
        vec4 tex = texture2D(uMap, uv);
        float l = dot(normalize(vWN), normalize(uSunDir));
        // toon terminator: lit, mid band, night
        float band = l > 0.18 ? 1.0 : (l > -0.04 ? 0.62 : 0.16);
        vec3 col = tex.rgb * band;
        // night side city sparkles on land (green-dominant texels)
        float isLand = step(tex.b * 0.85, tex.g) * step(tex.r, 0.6);
        vec2 cell = floor(uv * vec2(180.0, 90.0));
        float spark = step(0.93, fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453));
        col += vec3(1.0, 0.85, 0.4) * (1.0 - smoothstep(-0.06, 0.0, l)) * isLand * spark * 0.9;
        float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
        float rim = smoothstep(0.62, 0.7, f);
        col = mix(col, uAtmo * (0.45 + 0.55 * band), rim * 0.85);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const earthMesh = new THREE.Mesh(new THREE.SphereGeometry(er, 40, 24), earthMat);
  earthMesh.name = 'earth';
  earthMesh.position.copy(dir).multiplyScalar(dist);
  earthMesh.rotation.z = 0.35; // tilted axis
  earthMesh.renderOrder = -9;
  earthMesh.frustumCulled = false;
  earthMesh.userData.noOutline = true;
  group.add(earthMesh);

  return {
    group,
    sky: dome,
    earth: earthMesh,
    earthDir: dir,
    update(t, camera) {
      uTime.value = t;
      if (camera) group.position.copy(camera.position);
    },
  };
}

/** Painted cartoon Earth (own continents): night lights are added in the shader. */
function earthTexture() {
  const W = 512;
  const H = 256;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  const rand = prng(3003);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#5aa2ff');
  g.addColorStop(0.5, P.earthOcean);
  g.addColorStop(1, '#5aa2ff');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const blob = (x, y, rx, ry, color) => {
    for (const ox of [-W, 0, W]) {
      ctx.beginPath();
      ctx.ellipse(x + ox, y, rx, ry, rand() * 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  };
  // continents: clusters of overlapping blobs, a darker shade blob inside each
  const conts = [];
  for (let k = 0; k < 7; k++) {
    const cx = (k / 7) * W + rand() * 30;
    const cy = H * (0.25 + rand() * 0.5);
    const s = 30 + rand() * 30;
    conts.push([cx, cy, s]);
    for (let j = 0; j < 7; j++) blob(cx + (rand() - 0.5) * s * 2.4, cy + (rand() - 0.5) * s * 1.3, s * (0.5 + rand() * 0.6), s * (0.35 + rand() * 0.4), P.earthLand);
  }
  for (const [cx, cy, s] of conts) {
    for (let j = 0; j < 3; j++) blob(cx + (rand() - 0.5) * s * 1.5, cy + (rand() - 0.5) * s * 0.8, s * 0.35, s * 0.22, '#25b86a');
    blob(cx + (rand() - 0.5) * s, cy + (rand() - 0.5) * s * 0.5, s * 0.25, s * 0.15, '#ffd96b');
  }
  // polar caps
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, 14);
  ctx.fillRect(0, H - 14, W, 14);
  for (let x = 0; x < W; x += 16) {
    blob(x, 14, 14, 7, '#ffffff');
    blob(x + 8, H - 14, 14, 7, '#ffffff');
  }
  // cloud swirls
  ctx.lineCap = 'round';
  for (let k = 0; k < 26; k++) {
    const x = rand() * W;
    const y = H * (0.12 + rand() * 0.76);
    const l = 20 + rand() * 60;
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 4 + rand() * 6;
    for (const ox of [-W, 0, W]) {
      ctx.beginPath();
      ctx.moveTo(x + ox, y);
      ctx.quadraticCurveTo(x + ox + l * 0.5, y - 8 - rand() * 10, x + ox + l, y);
      ctx.stroke();
    }
  }
  const t = canvasTexture(c, { repeat: true, aniso: 2 });
  return t;
}
