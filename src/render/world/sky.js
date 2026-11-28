// Cartoon sky dome: candy gradient (deep blue top -> pale horizon with a warm peach band),
// a hard-edged toon sun with a halo ring. Palette from toon.js (ART.md section 1).
// SKY.* is kept for older callers (render/index.js reads sunDir / horizon).
import * as THREE from 'three';
import { themePalette } from '../toon.js';

const P = themePalette('lake');

export const SKY = {
  zenith: P.skyTop,
  horizon: P.skyHorizon,
  fog: P.fog,
  ground: '#a8d8b0',
  band: '#ffe2ec', // candy peach/pink band just above the horizon
  // high sun, to the side of the chase camera on the start straight (toon ramps need one key)
  sunDir: new THREE.Vector3(-0.42, 0.78, -0.46).normalize(),
  sunColor: P.sun,
};

export function buildSky({ radius = 1800, palette = SKY } = {}) {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    uniforms: {
      uZenith: { value: new THREE.Color(palette.zenith) },
      uHorizon: { value: new THREE.Color(palette.horizon) },
      uBand: { value: new THREE.Color(palette.band) },
      uGround: { value: new THREE.Color(palette.ground) },
      uSunDir: { value: palette.sunDir.clone() },
      uSun: { value: new THREE.Color(palette.sunColor) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww; // always at the far plane
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenith, uHorizon, uBand, uGround, uSunDir, uSun;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col;
        if (h > 0.0) {
          col = mix(uHorizon, uZenith, smoothstep(0.0, 0.75, pow(h, 0.7)));
          // soft candy band hugging the horizon
          col = mix(col, uBand, 0.45 * (1.0 - smoothstep(0.0, 0.12, h)));
        } else {
          col = mix(uHorizon, uGround, clamp(-h * 4.0, 0.0, 1.0));
        }
        // toon sun: crisp disc, flat halo ring, faint glow
        float s = max(dot(d, uSunDir), 0.0);
        float disc = smoothstep(0.9975, 0.9979, s);
        float halo = smoothstep(0.990, 0.9905, s) * 0.35;
        float glow = pow(s, 12.0) * 0.18;
        col = mix(col, vec3(1.0, 0.99, 0.9), max(disc, halo));
        col += uSun * glow;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const geo = new THREE.SphereGeometry(radius, 32, 16);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'sky';
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}
