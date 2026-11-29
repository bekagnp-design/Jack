// REALISTIC post chain (REALISM.md 3.6), high tier only. Render only.
//
//   createPost(renderer, {width, height, quality, dirt}) -> Post | null  (null: not supported)
//   Post = { render(scene, camera, {speed01, boost01, dt, helmet, exposure, bloom}),
//            setSize(w, h), setQuality(level), setEnabled(on), setFeatures({motionBlur, bloom,
//            dirt}), dispose(), active, passes, stats() }
//
// Passes: (1) scene -> half-float RT (linear HDR, no tone mapping, no MSAA); (2) bright pass
// (soft knee, threshold 1) into a quarter-res target, 3-level dual-filter blur (down, down,
// up, up); (3) one composite pass: exposure, ACES, bloom add, lens dirt, vignette, radial
// motion blur (8 taps), FXAA-lite, then sRGB output conversion.
import * as THREE from 'three';

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const BRIGHT_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;
vec3 fetch(vec2 uv) { return min(texture2D(tScene, uv).rgb, vec3(24.0)); }
void main() {
  // 4 bilinear taps over the source texel block, then a soft-knee threshold on luminance
  vec3 c = fetch(vUv + uTexel * vec2(-1.0, -1.0)) + fetch(vUv + uTexel * vec2(1.0, -1.0))
         + fetch(vUv + uTexel * vec2(-1.0, 1.0)) + fetch(vUv + uTexel * vec2(1.0, 1.0));
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  float knee = 0.5;
  float soft = clamp(l - uThreshold + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  float w = max(soft, l - uThreshold) / max(l, 1e-4);
  gl_FragColor = vec4(c * w, 1.0);
}`;

const DOWN_FRAG = /* glsl */ `
uniform sampler2D tSrc;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec2 t = uTexel;
  vec3 c = texture2D(tSrc, vUv).rgb * 4.0;
  c += texture2D(tSrc, vUv + t * vec2(-1.0, -1.0)).rgb;
  c += texture2D(tSrc, vUv + t * vec2(1.0, -1.0)).rgb;
  c += texture2D(tSrc, vUv + t * vec2(-1.0, 1.0)).rgb;
  c += texture2D(tSrc, vUv + t * vec2(1.0, 1.0)).rgb;
  gl_FragColor = vec4(c / 8.0, 1.0);
}`;

const UP_FRAG = /* glsl */ `
uniform sampler2D tSrc;   // lower level (blurred, half size of tAdd)
uniform sampler2D tAdd;   // same level as the output
uniform vec2 uTexel;      // texel of tSrc
varying vec2 vUv;
void main() {
  vec2 t = uTexel;
  vec3 c = texture2D(tSrc, vUv + t * vec2(-1.0, 0.0)).rgb;
  c += texture2D(tSrc, vUv + t * vec2(1.0, 0.0)).rgb;
  c += texture2D(tSrc, vUv + t * vec2(0.0, -1.0)).rgb;
  c += texture2D(tSrc, vUv + t * vec2(0.0, 1.0)).rgb;
  c += texture2D(tSrc, vUv + t * vec2(-0.7, -0.7)).rgb * 0.5;
  c += texture2D(tSrc, vUv + t * vec2(0.7, -0.7)).rgb * 0.5;
  c += texture2D(tSrc, vUv + t * vec2(-0.7, 0.7)).rgb * 0.5;
  c += texture2D(tSrc, vUv + t * vec2(0.7, 0.7)).rgb * 0.5;
  c /= 6.0;
  gl_FragColor = vec4(c + texture2D(tAdd, vUv).rgb * 0.6, 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tDirt;
uniform vec2 uTexel;
uniform float uExposure;
uniform float uBloom;
uniform float uVignette;
uniform float uDirt;
uniform float uBlur;
uniform float uFxaa;
varying vec2 vUv;

vec3 RRTAndODTFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}
vec3 aces(vec3 color) {
  // same fit three.js uses for ACESFilmicToneMapping
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777));
  const mat3 ACESOutputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602));
  color *= uExposure / 0.6;
  color = ACESInputMat * color;
  color = RRTAndODTFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}
vec3 sceneAt(vec2 uv) { return min(texture2D(tScene, uv).rgb, vec3(32.0)); }
float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

void main() {
  vec2 uv = vUv;
  vec2 d = uv - vec2(0.5, 0.46);
  float r2 = dot(d, d);
  vec3 col;
  // radial motion blur, centre-weighted: the kart / road centre stay sharp
  if (uBlur > 0.0005) {
    float k = uBlur * smoothstep(0.02, 0.35, r2);
    col = vec3(0.0);
    float wsum = 0.0;
    for (int i = 0; i < 8; i++) {
      float f = float(i) / 7.0;
      float w = 1.0 - f * 0.55;
      col += sceneAt(uv - d * (f * k)) * w;
      wsum += w;
    }
    col /= wsum;
  } else if (uFxaa > 0.5) {
    // FXAA-lite on the linear HDR image (compressed first so bright edges still resolve)
    vec3 cC = sceneAt(uv);
    vec3 cN = sceneAt(uv + vec2(0.0, uTexel.y));
    vec3 cS = sceneAt(uv - vec2(0.0, uTexel.y));
    vec3 cE = sceneAt(uv + vec2(uTexel.x, 0.0));
    vec3 cW = sceneAt(uv - vec2(uTexel.x, 0.0));
    float lC = lum(cC / (1.0 + cC)), lN = lum(cN / (1.0 + cN)), lS = lum(cS / (1.0 + cS)), lE = lum(cE / (1.0 + cE)), lW = lum(cW / (1.0 + cW));
    float lMin = min(lC, min(min(lN, lS), min(lE, lW)));
    float lMax = max(lC, max(max(lN, lS), max(lE, lW)));
    float range = lMax - lMin;
    if (range < max(0.04, lMax * 0.12)) col = cC;
    else {
      vec2 dir = vec2(-(lN - lS), (lE - lW));
      float dr = max((lN + lS + lE + lW) * 0.03125, 1.0 / 128.0);
      float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + dr);
      dir = clamp(dir * rcp, vec2(-4.0), vec2(4.0)) * uTexel;
      vec3 a = 0.5 * (sceneAt(uv + dir * (1.0 / 3.0 - 0.5)) + sceneAt(uv + dir * (2.0 / 3.0 - 0.5)));
      vec3 b = a * 0.5 + 0.25 * (sceneAt(uv + dir * -0.5) + sceneAt(uv + dir * 0.5));
      float lB = lum(b / (1.0 + b));
      col = (lB < lMin || lB > lMax) ? a : b;
    }
  } else {
    col = sceneAt(uv);
  }
  vec3 bloom = texture2D(tBloom, uv).rgb;
  float dirt = texture2D(tDirt, uv).r;
  col += bloom * uBloom * (1.0 + dirt * uDirt * 6.0);
  col = aces(col);
  // vignette (after tone mapping so it reads as a lens falloff)
  float vig = smoothstep(0.1, 0.62, r2 * 1.35);
  col *= 1.0 - uVignette * vig;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

export function createPost(renderer, { width = 1, height = 1, quality = 'high', dirt = null } = {}) {
  const gl = renderer.getContext?.();
  if (!gl) return null;
  const isGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
  const ext = renderer.extensions;
  const canFloat = isGL2 ? ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float') : ext.has('EXT_color_buffer_half_float');
  if (!canFloat) return null;

  const type = THREE.HalfFloatType;
  const rtOpts = { type, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false };
  let W = Math.max(2, width | 0);
  let H = Math.max(2, height | 0);
  const sceneRT = new THREE.WebGLRenderTarget(W, H, { ...rtOpts, depthBuffer: true, samples: 0 });
  sceneRT.texture.name = 'post.scene';
  const levels = []; // [d0 (1/4), d1 (1/8), d2 (1/16)] and up targets [u1 (1/8), u0 (1/4)]
  const ups = [];
  const sizeFor = (div) => [Math.max(2, Math.ceil(W / div)), Math.max(2, Math.ceil(H / div))];
  const build = () => {
    for (const t of [...levels, ...ups]) t.dispose();
    levels.length = 0;
    ups.length = 0;
    for (const div of [4, 8, 16]) {
      const [w, h] = sizeFor(div);
      levels.push(new THREE.WebGLRenderTarget(w, h, rtOpts));
    }
    for (const div of [8, 4]) {
      const [w, h] = sizeFor(div);
      ups.push(new THREE.WebGLRenderTarget(w, h, rtOpts));
    }
  };
  build();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const mk = (frag, uniforms) =>
    new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
  const uTexel = () => ({ value: new THREE.Vector2(1 / W, 1 / H) });
  const matBright = mk(BRIGHT_FRAG, { tScene: { value: null }, uTexel: uTexel(), uThreshold: { value: 1.6 } });
  const matDown = mk(DOWN_FRAG, { tSrc: { value: null }, uTexel: uTexel() });
  const matUp = mk(UP_FRAG, { tSrc: { value: null }, tAdd: { value: null }, uTexel: uTexel() });
  const dirtTex = dirt || (() => {
    const t = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, THREE.RGBAFormat);
    t.needsUpdate = true;
    return t;
  })();
  const matComp = mk(COMPOSITE_FRAG, {
    tScene: { value: null },
    tBloom: { value: null },
    tDirt: { value: dirtTex },
    uTexel: uTexel(),
    uExposure: { value: 1 },
    uBloom: { value: 0.3 },
    uVignette: { value: 0.28 },
    uDirt: { value: 0.35 },
    uBlur: { value: 0 },
    uFxaa: { value: 1 },
  });
  const quad = new THREE.Mesh(geo, matBright);
  quad.frustumCulled = false;
  const scn = new THREE.Scene();
  scn.add(quad);

  const feat = { bloom: true, motionBlur: true, dirt: true };
  let enabled = true;
  let smooth = 0; // smoothed blur amount
  const post = {
    active: true,
    passes: 7,
    features: feat,
    render(scene, camera, o = {}) {
      const { speed01 = 0, boost01 = 0, dt = 1 / 60, helmet = false, exposure = 1, bloom = 0.3, threshold = 1.6 } = o;
      const prevTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(sceneRT);
      renderer.render(scene, camera);
      const full = (mat, target) => {
        quad.material = mat;
        renderer.setRenderTarget(target);
        renderer.render(scn, cam);
      };
      let bloomTex = null;
      if (feat.bloom && bloom > 0) {
        matBright.uniforms.tScene.value = sceneRT.texture;
        matBright.uniforms.uThreshold.value = threshold;
        matBright.uniforms.uTexel.value.set(1 / W, 1 / H);
        full(matBright, levels[0]);
        for (let i = 1; i < 3; i++) {
          matDown.uniforms.tSrc.value = levels[i - 1].texture;
          matDown.uniforms.uTexel.value.set(1 / levels[i - 1].width, 1 / levels[i - 1].height);
          full(matDown, levels[i]);
        }
        matUp.uniforms.tSrc.value = levels[2].texture;
        matUp.uniforms.tAdd.value = levels[1].texture;
        matUp.uniforms.uTexel.value.set(1 / levels[2].width, 1 / levels[2].height);
        full(matUp, ups[0]);
        matUp.uniforms.tSrc.value = ups[0].texture;
        matUp.uniforms.tAdd.value = levels[0].texture;
        matUp.uniforms.uTexel.value.set(1 / ups[0].width, 1 / ups[0].height);
        full(matUp, ups[1]);
        bloomTex = ups[1].texture;
      }
      const u = matComp.uniforms;
      const wantBlur = feat.motionBlur ? speed01 * speed01 * 0.05 + boost01 * 0.05 : 0;
      smooth += (wantBlur - smooth) * Math.min(1, dt * 6);
      u.tScene.value = sceneRT.texture;
      u.tBloom.value = bloomTex || dirtTex;
      u.uTexel.value.set(1 / W, 1 / H);
      u.uExposure.value = exposure;
      u.uBloom.value = bloomTex ? bloom : 0;
      u.uVignette.value = helmet ? 0.4 : 0.28;
      u.uDirt.value = feat.dirt && dirt ? (helmet ? 0.6 : 0.35) : 0;
      u.uBlur.value = smooth > 0.0008 ? smooth : 0;
      u.uFxaa.value = 1;
      full(matComp, prevTarget);
      renderer.setRenderTarget(prevTarget);
    },
    setSize(w, h) {
      w = Math.max(2, w | 0);
      h = Math.max(2, h | 0);
      if (w === W && h === H) return;
      W = w;
      H = h;
      sceneRT.setSize(W, H);
      build();
    },
    setQuality(level) {
      quality = level;
    },
    setEnabled(on) {
      enabled = !!on;
      post.active = enabled;
    },
    setFeatures(f = {}) {
      Object.assign(feat, f);
    },
    stats: () => ({ w: W, h: H, bloom: feat.bloom, motionBlur: feat.motionBlur, dirt: feat.dirt }),
    dispose() {
      sceneRT.dispose();
      for (const t of [...levels, ...ups]) t.dispose();
      geo.dispose();
      for (const m of [matBright, matDown, matUp, matComp]) m.dispose();
      if (!dirt) dirtTex.dispose();
    },
  };
  void quality;
  return post;
}
