// Crypto City Night shader materials (render only; Math.* / time are fine here).
// Every material is one draw call per mesh and reads the scene fog through the standard
// three.js fog uniforms (material.fog = true).
//
//   createNeonMaterial()      glowing tubes / bulbs / crowns: attributes aCol(vec3), aNeon(vec2:
//                             phase, mode 0 steady | 1 flicker | 2 pulse | 3 blink | 4 chase)
//   createSignMaterial(map)   additive neon-sign quads from the sign atlas: aUv, aNeon
//   createGlowMaterial()      additive wet-road decals: kind 0 = reflection streak stretched
//                             towards the camera (fake wet reflection), kind 1 = soft light pool
//   createTowerMaterial(opts) instanced skyscrapers: lit-window grid from world coordinates,
//                             cartoon facade ink edges, 3-band face shading, flickering windows
//   createChartMaterial()     animated candlestick-chart screens (green up / red down bars)
//   createTapeMaterial(map)   scrolling LED ticker-tape screens
//   createNightSky()          night gradient dome with stars, a cartoon moon and a city glow
import * as THREE from 'three';

export const uTime = { value: 0 };

function fogU() {
  return THREE.UniformsUtils.clone(THREE.UniformsLib.fog);
}

const FOG_FACTOR = /* glsl */ `
  float fogF = 0.0;
  #ifdef USE_FOG
    fogF = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
`;

const NEON_FN = /* glsl */ `
  float neonLevel(float phase, float mode, float t) {
    float lv = 1.0;
    if (mode > 0.5 && mode < 1.5) {
      // broken-tube flicker: mostly on, short random drop-outs
      float k = floor(t * 11.0 + phase * 37.0);
      float h = fract(sin(k * 12.9898 + phase * 78.233) * 43758.5453);
      lv = h > 0.9 ? 0.18 : (h > 0.84 ? 0.6 : 1.0);
    } else if (mode > 1.5 && mode < 2.5) {
      lv = 0.55 + 0.45 * sin(t * 2.6 + phase * 6.283);
    } else if (mode > 2.5 && mode < 3.5) {
      lv = step(fract(t * 0.9 + phase), 0.18) * 1.2 + 0.08;
    } else if (mode > 3.5) {
      lv = 0.35 + 0.65 * step(0.5, fract(t * 1.6 - phase * 3.0));
    }
    return lv;
  }
`;

export function createNeonMaterial({ boost = 1.35 } = {}) {
  return new THREE.ShaderMaterial({
    name: 'city-neon',
    fog: true,
    uniforms: { ...fogU(), uTime, uBoost: { value: boost } },
    vertexShader: /* glsl */ `
      attribute vec3 aCol;
      attribute vec2 aNeon;
      varying vec3 vCol;
      varying vec2 vNeon;
      #include <fog_pars_vertex>
      void main() {
        vCol = aCol;
        vNeon = aNeon;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBoost;
      varying vec3 vCol;
      varying vec2 vNeon;
      #include <fog_pars_fragment>
      ${NEON_FN}
      void main() {
        float lv = neonLevel(vNeon.x, vNeon.y, uTime);
        vec3 col = vCol * lv * uBoost;
        ${FOG_FACTOR}
        // neon cuts through the haze: only 65% fog
        col = mix(col, fogColor, fogF * 0.65);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

export function createSignMaterial(map) {
  return new THREE.ShaderMaterial({
    name: 'city-signs',
    fog: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { ...fogU(), uTime, uMap: { value: map } },
    vertexShader: /* glsl */ `
      attribute vec2 aUv;
      attribute vec2 aNeon;
      varying vec2 vUv;
      varying vec2 vNeon;
      #include <fog_pars_vertex>
      void main() {
        vUv = aUv;
        vNeon = aNeon;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying vec2 vNeon;
      #include <fog_pars_fragment>
      ${NEON_FN}
      void main() {
        vec3 tex = texture2D(uMap, vUv).rgb;
        float lv = neonLevel(vNeon.x, vNeon.y, uTime);
        vec3 col = tex * lv * 1.6;
        ${FOG_FACTOR}
        col *= 1.0 - fogF * 0.6;
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/**
 * Additive decals lying on the wet road. Attributes:
 *   aCenter vec3 (decal centre), aCorner vec2 (-1..1), aCol vec3, aFx vec4 (length, width, kind, phase)
 * Streaks (kind 0) are re-oriented every frame along the camera->light direction, which is
 * how light reflections on a wet street look: long stripes pointing at the viewer.
 */
export function createGlowMaterial() {
  return new THREE.ShaderMaterial({
    name: 'city-wet-glow',
    fog: true,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -6,
    uniforms: { ...fogU(), uTime },
    vertexShader: /* glsl */ `
      attribute vec3 aCenter;
      attribute vec2 aCorner;
      attribute vec3 aCol;
      attribute vec4 aFx;
      varying vec2 vC;
      varying vec3 vCol;
      varying vec4 vFx;
      varying float vAlong;
      #include <fog_pars_vertex>
      void main() {
        vC = aCorner;
        vCol = aCol;
        vFx = aFx;
        vec3 p = aCenter;
        if (aFx.z < 0.5) {
          vec2 d = aCenter.xz - cameraPosition.xz;
          float dl = length(d);
          d = dl > 0.01 ? d / dl : vec2(1.0, 0.0);
          vec2 sideV = vec2(-d.y, d.x);
          // longer when seen at a grazing angle (far away), shorter right under the camera
          float L = aFx.x * clamp(dl / 25.0, 0.35, 1.4);
          // stripe runs from a bit beyond the light towards the viewer
          float a = aCorner.y * 0.5 + 0.5;
          vec2 off = -d * (a * L - L * 0.25) + sideV * aCorner.x * aFx.y;
          p.xz += off;
          vAlong = a;
        } else {
          p.xz += aCorner * aFx.x;
          vAlong = 0.0;
        }
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vC;
      varying vec3 vCol;
      varying vec4 vFx;
      varying float vAlong;
      #include <fog_pars_fragment>
      void main() {
        float a;
        if (vFx.z < 0.5) {
          float across = 1.0 - abs(vC.x);
          across = across * across;
          float along = smoothstep(0.0, 0.18, vAlong) * (1.0 - smoothstep(0.35, 1.0, vAlong));
          // ripples: the stripe breaks up like light on puddles
          float rip = 0.65 + 0.35 * sin(vAlong * 38.0 - uTime * 3.0 + vFx.w * 9.0) * sin(vC.x * 3.0 + uTime * 1.7 + vFx.w);
          a = across * along * rip * 0.85;
        } else {
          float r = length(vC);
          a = (1.0 - smoothstep(0.15, 1.0, r));
          a *= a * 0.5;
        }
        ${FOG_FACTOR}
        a *= 1.0 - fogF;
        gl_FragColor = vec4(vCol * a, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/**
 * Instanced tower material. Instance data: instanceMatrix (unit footprint geometry scaled to
 * size), instanceColor (body tint), aTower vec4 (seed, litFraction, style, inkEdges).
 * style: 0 window grid, 1 ribbon windows, 2 vertical glass strips, 3 big "office" panes.
 */
export function createTowerMaterial({ fogMax = 1, ink = '#0b0326', moonDir = new THREE.Vector3(0.35, 0.8, 0.45) } = {}) {
  return new THREE.ShaderMaterial({
    name: 'city-towers',
    fog: true,
    uniforms: {
      ...fogU(),
      uTime,
      uFogMax: { value: fogMax },
      uInk: { value: new THREE.Color(ink) },
      uMoon: { value: moonDir.clone().normalize() },
      uLitA: { value: new THREE.Color('#ffd76a') },
      uLitB: { value: new THREE.Color('#22e6ff') },
      uLitC: { value: new THREE.Color('#ff2fb4') },
      uDark: { value: new THREE.Color('#140d2e') },
    },
    vertexShader: /* glsl */ `
      attribute vec4 aTower;
      varying vec3 vWorld;
      varying vec3 vLocal;
      varying vec3 vScale;
      varying vec3 vBody;
      varying vec4 vTower;
      varying vec3 vNrm;
      #include <fog_pars_vertex>
      void main() {
        mat4 im = mat4(1.0);
        #ifdef USE_INSTANCING
          im = instanceMatrix;
        #endif
        vScale = vec3(length(im[0].xyz), length(im[1].xyz), length(im[2].xyz));
        vLocal = position;
        vBody = vec3(1.0);
        #ifdef USE_INSTANCING_COLOR
          vBody = instanceColor;
        #endif
        vTower = aTower;
        // exact face normal (geometry has flat normals); derivative normals jitter at grazing
        // angles far from the origin and made the window grid flicker per pixel
        vNrm = normalize(mat3(modelMatrix) * (mat3(im) * (normal / max(vScale * vScale, vec3(1e-6)))));
        vec4 wp = modelMatrix * im * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uFogMax;
      uniform vec3 uInk, uMoon, uLitA, uLitB, uLitC, uDark;
      varying vec3 vWorld;
      varying vec3 vLocal;
      varying vec3 vScale;
      varying vec3 vBody;
      varying vec4 vTower;
      varying vec3 vNrm;
      #include <fog_pars_fragment>
      // sin-free hash (stable for large inputs; sin-hashes amplified per-pixel varying noise)
      float h21(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }
      // anti-aliased box window: 1 inside [a, b], soft over one pixel
      float aaBox(float f, float a, float b, float w) {
        return clamp((f - a) / w + 0.5, 0.0, 1.0) * clamp((b - f) / w + 0.5, 0.0, 1.0);
      }
      void main() {
        vec3 n = normalize(vNrm);
        // instance constants arrive through interpolators: quantise them so they are exact
        float seed = floor(vTower.x * 64.0 + 0.5);
        // 3-band cartoon face shading by the moon direction + coloured (violet) shadows
        float ndl = dot(n, uMoon) * 0.5 + 0.5;
        float band = ndl > 0.62 ? 1.0 : (ndl > 0.42 ? 0.78 : 0.6);
        vec3 body = vBody * band;
        // darker towards the street (fake AO), slight lift at the top
        float hNorm = clamp(vLocal.y, 0.0, 1.0);
        body *= mix(0.72, 1.08, smoothstep(0.0, 0.5, hNorm));
        vec3 col = body;
        if (abs(n.y) < 0.5) {
          vec2 t2 = vec2(-n.z, n.x);
          float hc = dot(vWorld.xz, t2) + seed * 0.37;
          float style = floor(vTower.z + 0.5);
          float litF = floor(vTower.y * 64.0 + 0.5) / 64.0;
          float fh = style > 2.5 ? 4.2 : 3.1;
          float bw = style > 2.5 ? 4.0 : 2.3;
          vec2 g = vec2(hc / bw, vWorld.y / fh);
          vec2 cell = floor(g);
          vec2 f = fract(g);
          vec2 fw = max(fwidth(g), vec2(1e-4));
          float win;
          if (style < 0.5) win = aaBox(f.x, 0.2, 0.8, fw.x) * aaBox(f.y, 0.28, 0.82, fw.y);
          else if (style < 1.5) win = aaBox(f.y, 0.3, 0.78, fw.y);
          else if (style < 2.5) win = aaBox(f.x, 0.15, 0.62, fw.x);
          else win = aaBox(f.x, 0.08, 0.92, fw.x) * aaBox(f.y, 0.15, 0.88, fw.y);
          if (style > 0.5 && style < 1.5) cell.x = floor(g.x / 3.0);
          if (style > 1.5 && style < 2.5) cell.y = floor(g.y / 4.0);
          float hh = h21(cell + vec2(seed * 7.0, seed * 3.0));
          // slow window life: some lights switch on / off over time
          float life = h21(cell * 1.7 + floor(uTime * 0.07 + hh * 5.0));
          float lit = step(hh, litF) * step(0.12, life);
          float pick = h21(cell + vec2(3.0 + seed, 11.0));
          vec3 lc = pick < 0.72 ? uLitA : (pick < 0.86 ? uLitB : uLitC);
          lc *= 0.75 + 0.5 * h21(cell + 9.0);
          // unlit glass: dark with a soft sky reflection near the top of each pane
          vec3 glass = mix(uDark, vec3(0.16, 0.1, 0.35), f.y * 0.5) * band;
          vec3 wcol = mix(glass, lc * 1.25, lit);
          // too small on screen -> average colour (no moire)
          float px = max(fwidth(g.x), fwidth(g.y));
          float fade = smoothstep(0.12, 0.36, px);
          vec3 avg = mix(body, mix(glass, lc, litF * 0.85), 0.55);
          col = mix(mix(body, wcol, win), avg, fade);
          // street-level glow band (shops)
          if (vWorld.y < 3.2 && vTower.w > 0.5) col = mix(col, lc * 0.9, 0.35 * step(0.6, f.x));
        } else {
          col = body * 0.7;
        }
        // cartoon ink edges: top edge, ground edge and (boxes) the vertical corners
        float ex = (0.5 - abs(vLocal.x)) * vScale.x;
        float ez = (0.5 - abs(vLocal.z)) * vScale.z;
        float ey = (1.0 - vLocal.y) * vScale.y;
        float e = ey;
        if (vTower.w > 0.5) e = min(e, (abs(n.x) > 0.5 ? ez : (abs(n.z) > 0.5 ? ex : min(ex, ez))));
        if (abs(n.y) > 0.5) e = vTower.w > 0.5 ? min(ex, ez) : 9.0;
        float ew = max(0.22, fwidth(e) * 1.3);
        col = mix(col, uInk, 1.0 - smoothstep(ew * 0.6, ew, e));
        ${FOG_FACTOR}
        col = mix(col, fogColor, min(fogF, uFogMax));
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Candlestick chart screens. Attributes: uv (0..1), aSeed (float). */
export function createChartMaterial() {
  return new THREE.ShaderMaterial({
    name: 'city-charts',
    fog: true,
    side: THREE.DoubleSide,
    uniforms: {
      ...fogU(),
      uTime,
      uUp: { value: new THREE.Color('#2bff88') },
      uDown: { value: new THREE.Color('#ff3864') },
      uGold: { value: new THREE.Color('#ffc83d') },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      varying vec2 vUv;
      varying float vSeed;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vSeed = aSeed;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uUp, uDown, uGold;
      varying vec2 vUv;
      varying float vSeed;
      #include <fog_pars_fragment>
      float h11(float p) { return fract(sin(p * 91.345 + 3.1) * 47453.5453); }
      // a pumping meme-coin price: wobbly, mostly up, with dumps
      float price(float k) {
        float s = floor(vSeed * 64.0 + 0.5) / 6.4;
        return 0.5 + 0.2 * sin(k * 0.31 + s) + 0.1 * sin(k * 0.93 + s * 1.7) + 0.08 * sin(k * 2.3 + s * 0.3)
          + 0.16 * (h11(k + s) - 0.5);
      }
      void main() {
        vec2 uv = vUv;
        float N = 12.0;
        float sq = floor(vSeed * 64.0 + 0.5) / 64.0;
        float speed = 0.9 + fract(sq * 7.0) * 0.8;
        float scroll = uTime * speed + sq * 50.0;
        // chart area (leave a frame + header)
        vec2 c = vec2((uv.x - 0.04) / 0.92, (uv.y - 0.06) / 0.76);
        vec3 col = vec3(0.03, 0.02, 0.09);
        // grid
        vec2 gg = fract(c * vec2(7.0, 5.0));
        float grid = step(gg.x, 0.02) + step(gg.y, 0.03);
        col += vec3(0.08, 0.05, 0.2) * min(grid, 1.0);
        float x = c.x * N + scroll;
        float i = floor(x);
        float fx = fract(x);
        // the newest candle (right edge) is still "live": its close slides
        float o = price(i);
        float cl = price(i + 1.0);
        float lo = min(o, cl) - 0.03 - 0.05 * h11(i * 3.0);
        float hi = max(o, cl) + 0.03 + 0.05 * h11(i * 5.0);
        bool up = cl >= o;
        vec3 cc = up ? uUp : uDown;
        float yb0 = min(o, cl);
        float yb1 = max(max(o, cl), yb0 + 0.03);
        float body = step(0.22, fx) * step(fx, 0.78) * step(yb0, c.y) * step(c.y, yb1);
        float wick = step(abs(fx - 0.5), 0.05) * step(lo, c.y) * step(c.y, hi);
        float inChart = step(0.0, c.x) * step(c.x, 1.0) * step(0.0, c.y) * step(c.y, 1.0);
        col = mix(col, cc * 1.25, max(body, wick) * inChart);
        // gold moving-average line
        float ma = (price(x - 1.5) + price(x - 0.5) + price(x + 0.5) + price(x + 1.5)) * 0.25;
        float dl = abs(c.y - ma) / (fwidth(c.y) * 2.0 + 0.004);
        col = mix(col, uGold * 1.2, (1.0 - smoothstep(0.6, 1.4, dl)) * inChart * 0.55);
        // header strip: trend colour + a blinking LIVE dot
        float lastO = price(floor(N + scroll) - 1.0);
        float lastC = price(floor(N + scroll));
        vec3 trend = lastC >= lastO ? uUp : uDown;
        if (uv.y > 0.86) {
          col = trend * 0.35;
          float bars = step(0.5, fract(uv.x * 22.0 - uTime * 2.0)) * step(0.9, uv.y) * step(uv.y, 0.95) * step(0.2, uv.x);
          col += trend * bars * 0.9;
          float liveDot = 1.0 - smoothstep(0.012, 0.02, length((uv - vec2(0.08, 0.92)) * vec2(2.4, 1.0)));
          col = mix(col, vec3(1.0, 0.2, 0.3) * 1.4, liveDot * step(0.5, fract(uTime * 1.2)));
        }
        // glowing frame
        float fr = min(min(uv.x, 1.0 - uv.x) * 2.4, min(uv.y, 1.0 - uv.y));
        col = mix(col, trend * 1.4, 1.0 - smoothstep(0.012, 0.022, fr));
        // LED scanlines
        col *= 0.88 + 0.12 * step(0.5, fract(uv.y * 90.0));
        float fogF = 0.0;
        #ifdef USE_FOG
          fogF = smoothstep(fogNear, fogFar, vFogDepth);
        #endif
        col = mix(col, fogColor, fogF * 0.6);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Scrolling ticker tape (LED dot matrix). Attributes: uv (u in tape units), aSpeed. */
export function createTapeMaterial(map) {
  return new THREE.ShaderMaterial({
    name: 'city-tape',
    fog: true,
    side: THREE.DoubleSide,
    uniforms: { ...fogU(), uTime, uMap: { value: map } },
    vertexShader: /* glsl */ `
      attribute float aSpeed;
      varying vec2 vUv;
      varying float vSpeed;
      #include <fog_pars_vertex>
      void main() {
        vUv = uv;
        vSpeed = aSpeed;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D uMap;
      varying vec2 vUv;
      varying float vSpeed;
      #include <fog_pars_fragment>
      void main() {
        vec2 uv = vec2(vUv.x + uTime * 0.045 * vSpeed, vUv.y);
        vec3 tex = texture2D(uMap, uv).rgb;
        // LED dots
        vec2 d = fract(vec2(uv.x * 1024.0 / 4.0, vUv.y * 64.0 / 4.0)) - 0.5;
        float led = 1.0 - smoothstep(0.32, 0.5, length(d));
        float lod = clamp(fwidth(uv.x * 256.0) * 1.5, 0.0, 1.0);
        vec3 col = vec3(0.02, 0.01, 0.05) + tex * mix(led, 0.7, lod) * 1.5;
        float fogF = 0.0;
        #ifdef USE_FOG
          fogF = smoothstep(fogNear, fogFar, vFogDepth);
        #endif
        col = mix(col, fogColor, fogF * 0.6);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Night sky: violet gradient, twinkling stars, a big cartoon moon, warm city glow at the horizon. */
export function createNightSky({ radius = 1800, top = '#0b0326', horizon = '#3b0f5c', moonDir } = {}) {
  const mat = new THREE.ShaderMaterial({
    name: 'city-sky',
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTime,
      uTop: { value: new THREE.Color(top) },
      uHorizon: { value: new THREE.Color(horizon) },
      uGlow: { value: new THREE.Color('#ff4fa8') },
      uMoonDir: { value: moonDir.clone().normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uTop, uHorizon, uGlow, uMoonDir;
      varying vec3 vDir;
      float h31(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.55, max(h, 0.0)));
        // pink city glow hugging the skyline
        col = mix(col, uGlow, 0.45 * (1.0 - smoothstep(0.0, 0.16, abs(h))));
        if (h < 0.0) col = mix(uHorizon, vec3(0.08, 0.03, 0.16), clamp(-h * 5.0, 0.0, 1.0));
        // stars on a cube-ish grid, twinkling
        vec3 sp = d * 140.0;
        vec3 cell = floor(sp);
        float r = h31(cell);
        if (r > 0.985 && h > 0.12) {
          vec3 f = fract(sp) - 0.5;
          float s = 1.0 - smoothstep(0.05, 0.16, length(f));
          float tw = 0.6 + 0.4 * sin(uTime * (2.0 + r * 6.0) + r * 40.0);
          col += vec3(1.0, 0.95, 0.85) * s * tw * smoothstep(0.12, 0.35, h);
        }
        // cartoon moon: flat disc with a crescent shadow and two craters, plus a halo ring
        float m = dot(d, uMoonDir);
        float disc = smoothstep(0.9965, 0.9969, m);
        vec3 side = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
        vec3 shDir = normalize(uMoonDir + side * 0.05 + vec3(0.0, 0.03, 0.0));
        float shadow = smoothstep(0.9968, 0.9972, dot(d, shDir));
        vec3 moon = mix(vec3(1.0, 0.95, 0.78), vec3(0.78, 0.7, 0.95), shadow * 0.8);
        float halo = smoothstep(0.985, 0.986, m) * 0.18 + pow(max(m, 0.0), 60.0) * 0.25;
        col += vec3(0.75, 0.6, 1.0) * halo;
        col = mix(col, moon, disc);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), mat);
  mesh.name = 'sky';
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}
