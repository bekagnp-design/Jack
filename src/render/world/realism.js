// REALISTIC graphics controller (REALISM.md section 3). Render only (Math.*, time, DOM are fine).
//
// createRealism(ctx) owns everything the realistic preset changes at runtime, so cartoon mode
// stays the untouched default path of render/index.js:
//   mode switch (materials, outlines, sky, lights, fog, tone mapping, shadows, env cube, fx),
//   baked environment cube (one per track, PMREM), the half-float post chain (high tier),
//   a CSS-free vignette quad (medium tier), the auto quality governor and its stats.
//
//   const R = createRealism(ctx);   // ctx: see createRenderer in render/index.js
//   R.setMode('realistic'|'cartoon') -> Promise (resolves when the textures are generated)
//   R.mode, R.post, R.postActive
//   R.draw(drawFn, frameInfo)       // drawFn renders scene->screen without post
//   R.tick(rawDtSeconds, raceState) // governor + perf overlay
//   R.onQuality(level)              // tier change
//   R.shadowFollow(x, y, z)         // texel-snapped light box (realistic) -> true when handled
//   R.convertKart(mesh) / R.restoreKart(mesh)
//   R.stats() -> {governorStep, frameMs, ...}
import * as THREE from 'three';
import { createRealKit, realTier, makeLensDirt } from '../materials-real.js';
import { createPost } from '../post.js';

// per-track look (REALISM.md 3.5). hemi / env carry the sky light; sun is HDR.
export const REAL_LOOK = {
  lake: {
    exposure: 0.9, sun: 2.7, sunColor: '#fff1d6', hemi: 0.5, hemiSky: '#cfe2ff', hemiGround: '#6b6a4c',
    fog: '#bcd2e4', fogNear: [90, 140, 200], fogFar: [520, 800, 1100], bloom: 0.18, bloomThreshold: 2.0, envScale: 1.0,
    sky: { zenith: '#2c64b4', horizon: '#bfd6e8', band: '#e8ddc8', ground: '#6f7f62', sunBoost: 22 },
  },
  moon: {
    exposure: 1.25, sun: 3.6, sunColor: '#ffffff', hemi: 0.22, hemiSky: '#6a7cff', hemiGround: '#2c2c3a',
    fog: '#07070f', fogNear: [220, 300, 380], fogFar: [900, 1200, 1500], bloom: 0.22, bloomThreshold: 1.8, envScale: 0.9,
  },
  city: {
    exposure: 1.1, sun: 1.5, sunColor: '#aebfff', hemi: 0.85, hemiSky: '#6f7cff', hemiGround: '#1c1430',
    fog: '#0b1030', fogNear: [40, 60, 90], fogFar: [420, 650, 900], bloom: 0.55, bloomThreshold: 0.9, envScale: 1.2,
  },
};

const VIG_VERT = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const VIG_FRAG = /* glsl */ `
uniform vec2 uRes;
uniform float uStrength;
void main() {
  vec2 d = gl_FragCoord.xy / uRes - vec2(0.5, 0.46);
  float v = smoothstep(0.1, 0.62, dot(d, d) * 1.35);
  gl_FragColor = vec4(0.0, 0.0, 0.0, v * uStrength);
}`;

const GOV_KEY = 'be.gov';

export function createRealism(ctx) {
  const { renderer, scene, camera, sun, hemi, world, track, canvas } = ctx;
  const themeId = world.theme || 'lake';
  const look = REAL_LOOK[themeId] || REAL_LOOK.lake;
  const tierIdx = (q) => (q === 'low' ? 0 : q === 'medium' ? 1 : 2);

  let mode = 'cartoon';
  let kit = null;
  let envTex = null;
  let envTarget = null;
  let pmrem = null;
  let post = null;
  let postTried = false;
  let postOn = true; // user / governor switch for the post chain
  let envBaked = false;
  let readyPromise = Promise.resolve();

  // ---- feature switches (the governor steps flip these) -----------------------------------
  const F = { motionBlur: true, bloom: true, dirt: true, vignette: true, shadows: true, shadowMap: 2048, normalMaps: true, renderScale: 1 };
  const defaultsFor = (q) => ({
    motionBlur: q === 'high',
    bloom: q === 'high',
    dirt: q === 'high',
    vignette: true,
    shadows: q !== 'low',
    shadowMap: q === 'high' ? 2048 : 1024,
    normalMaps: q !== 'low',
    renderScale: 1,
  });
  Object.assign(F, defaultsFor(ctx.getQuality()));

  // ---- cartoon baseline (captured once; setMode('cartoon') puts it back) ----------------------
  const cartoon = {
    hemiColor: hemi.color.clone(), hemiGround: hemi.groundColor.clone(), hemiI: hemi.intensity,
    sunColor: sun.color.clone(), sunI: sun.intensity,
    toneMapping: renderer.toneMapping, exposure: renderer.toneMappingExposure,
    shadowType: renderer.shadowMap.type,
    shadowMapSize: sun.shadow.mapSize.x,
    shadowExt: sun.shadow.camera.right,
    shadowNear: sun.shadow.camera.near,
    shadowFar: sun.shadow.camera.far,
    shadowBias: sun.shadow.bias,
    shadowNormalBias: sun.shadow.normalBias,
    fogColor: scene.fog.color.clone(),
    background: scene.background?.clone?.() || null,
  };
  let skyRestore = null;

  // ---- vignette quad (medium tier, no post) -----------------------------------------------------
  const vigMat = new THREE.ShaderMaterial({
    vertexShader: VIG_VERT,
    fragmentShader: VIG_FRAG,
    uniforms: { uRes: { value: new THREE.Vector2(1, 1) }, uStrength: { value: 0.3 } },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const vigGeo = new THREE.BufferGeometry();
  vigGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const vig = new THREE.Mesh(vigGeo, vigMat);
  vig.frustumCulled = false;
  vig.renderOrder = 9999;
  vig.visible = false;
  vig.name = 'realVignette';
  vig.userData.noInstanceLod = true;
  scene.add(vig);

  let dirtCache = null;

  // ---------------------------------------------------------------------------------------
  function ensureKit() {
    if (kit) return kit;
    kit = createRealKit({ theme: themeId, quality: ctx.getQuality(), anisotropy: ctx.anisotropy, onProgress: ctx.onProgress });
    return kit;
  }

  function bakeEnv() {
    if (!kit) return;
    const q = ctx.getQuality();
    const size = realTier(q).env;
    try {
      const c0 = track.sampleAt ? track.sampleAt(0) : { x: 0, y: 0, z: 0 };
      // 8-bit cube: the half-float cube + PMREM path rendered black on software GL (SwiftShader), and
      // the sun glint only needs ~1.0 in a reflection; opt in with window.__envHalf to experiment
      const useHalf = typeof window !== 'undefined' && !!window.__envHalf && renderer.extensions.has('EXT_color_buffer_half_float');
      const rt = new THREE.WebGLCubeRenderTarget(size, { type: useHalf ? THREE.HalfFloatType : THREE.UnsignedByteType });
      const cc = new THREE.CubeCamera(0.5, 3000, rt);
      cc.position.set(c0.x, (c0.y ?? 0) + 3.5, c0.z);
      scene.add(cc);
      // the bake sees the world only: karts, effects and the vignette stay out
      const hide = [];
      for (const m of ctx.kartMeshes.values()) hide.push(m);
      const fxg = ctx.getFx()?.group;
      if (fxg) hide.push(fxg);
      hide.push(vig, ctx.blobs);
      const was = hide.map((o) => o.visible);
      hide.forEach((o) => (o.visible = false));
      const prevShadow = renderer.shadowMap.enabled;
      renderer.shadowMap.enabled = false;
      cc.update(renderer, scene);
      renderer.shadowMap.enabled = prevShadow;
      hide.forEach((o, i) => (o.visible = was[i]));
      scene.remove(cc);
      // the generator is kept alive: disposing it also invalidates the textures it produced
      if (!pmrem) pmrem = new THREE.PMREMGenerator(renderer);
      const env = pmrem.fromCubemap(rt.texture);
      rt.dispose();
      envTarget?.dispose();
      envTarget = env;
      envTex = env.texture;
      kit.setEnvMap(envTex);
      envBaked = true;
    } catch (err) {
      console.warn('[render] environment bake failed, continuing without reflections', err);
    }
  }

  function applySky(on) {
    const sky = world.sky?.material ? world.sky : null;
    const mat = sky?.material;
    if (!mat?.uniforms?.uZenith) return;
    if (on && !skyRestore) {
      const U = mat.uniforms;
      skyRestore = { frag: mat.fragmentShader, zenith: U.uZenith.value.clone(), horizon: U.uHorizon.value.clone(), band: U.uBand.value.clone(), ground: U.uGround.value.clone(), sun: U.uSun.value.clone() };
      const S = look.sky || {};
      U.uZenith.value.set(S.zenith || '#2c64b4');
      U.uHorizon.value.set(S.horizon || '#bfd6e8');
      U.uBand.value.set(S.band || '#e8ddc8');
      U.uGround.value.set(S.ground || '#6f7f62');
      U.uSun.value.set(look.sunColor);
      U.uSunBoost = { value: S.sunBoost || 20 };
      mat.fragmentShader = REAL_SKY_FRAG;
      mat.needsUpdate = true;
    } else if (!on && skyRestore) {
      const U = mat.uniforms;
      mat.fragmentShader = skyRestore.frag;
      U.uZenith.value.copy(skyRestore.zenith);
      U.uHorizon.value.copy(skyRestore.horizon);
      U.uBand.value.copy(skyRestore.band);
      U.uGround.value.copy(skyRestore.ground);
      U.uSun.value.copy(skyRestore.sun);
      delete U.uSunBoost;
      mat.needsUpdate = true;
      skyRestore = null;
    }
  }

  function applyLighting() {
    const q = ctx.getQuality();
    const ti = tierIdx(q);
    hemi.color.set(look.hemiSky);
    hemi.groundColor.set(look.hemiGround);
    hemi.intensity = look.hemi;
    sun.color.set(look.sunColor);
    sun.intensity = look.sun;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = look.exposure;
    scene.fog.color.set(look.fog);
    scene.fog.near = look.fogNear[ti];
    scene.fog.far = look.fogFar[ti];
    scene.background = new THREE.Color(look.fog);
    if (themeId === 'lake' && world.background) scene.background = world.background.clone();
    applyShadows();
  }

  function applyShadows() {
    const q = ctx.getQuality();
    const on = mode === 'realistic' && F.shadows && q !== 'low';
    if (mode === 'realistic') {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      const ext = q === 'high' ? 22 : 15;
      const size = q === 'high' ? F.shadowMap : 1024;
      if (sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
      const sc = sun.shadow.camera;
      sc.left = -ext;
      sc.right = ext;
      sc.top = ext;
      sc.bottom = -ext;
      sc.near = 10;
      sc.far = 200;
      sc.updateProjectionMatrix();
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.04;
    }
    if (renderer.shadowMap.enabled !== on && mode === 'realistic') {
      renderer.shadowMap.enabled = on;
      scene.traverse((o) => {
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of mats) m.needsUpdate = true;
      });
    }
  }

  function restoreCartoonLighting() {
    hemi.color.copy(cartoon.hemiColor);
    hemi.groundColor.copy(cartoon.hemiGround);
    hemi.intensity = cartoon.hemiI;
    sun.color.copy(cartoon.sunColor);
    sun.intensity = cartoon.sunI;
    renderer.toneMapping = cartoon.toneMapping;
    renderer.toneMappingExposure = cartoon.exposure;
    renderer.shadowMap.type = cartoon.shadowType;
    sun.shadow.mapSize.set(cartoon.shadowMapSize, cartoon.shadowMapSize);
    sun.shadow.map?.dispose();
    sun.shadow.map = null;
    const sc = sun.shadow.camera;
    sc.left = -cartoon.shadowExt;
    sc.right = cartoon.shadowExt;
    sc.top = cartoon.shadowExt;
    sc.bottom = -cartoon.shadowExt;
    sc.near = cartoon.shadowNear;
    sc.far = cartoon.shadowFar;
    sc.updateProjectionMatrix();
    sun.shadow.bias = cartoon.shadowBias;
    sun.shadow.normalBias = cartoon.shadowNormalBias;
    scene.fog.color.copy(cartoon.fogColor);
    if (cartoon.background) scene.background = cartoon.background.clone();
    const want = ctx.cartoonShadow(ctx.getQuality());
    if (renderer.shadowMap.enabled !== want) {
      renderer.shadowMap.enabled = want;
      scene.traverse((o) => {
        const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        for (const m of mats) m.needsUpdate = true;
      });
    }
    const f = ctx.cartoonFog(ctx.getQuality());
    scene.fog.near = f.near;
    scene.fog.far = f.far;
  }

  function applyPostAndRatio() {
    const q = ctx.getQuality();
    const real = mode === 'realistic';
    const wantPost = real && q === 'high' && postOn;
    if (wantPost && !post && !postTried) {
      postTried = true;
      const sz = renderer.getDrawingBufferSize(new THREE.Vector2());
      post = createPost(renderer, { width: sz.x, height: sz.y, quality: q, dirt: makeLensDirtLazy() });
    }
    if (post) {
      post.setEnabled(wantPost);
      post.setFeatures({ bloom: F.bloom, motionBlur: F.motionBlur, dirt: F.dirt });
    }
    const postActive = !!(post && post.active && wantPost);
    vig.visible = real && !postActive && q !== 'low' && F.vignette;
    ctx.setPixelRatio(real ? realPixelRatio(q, postActive) : null);
    ctx.resize();
  }
  function makeLensDirtLazy() {
    if (!dirtCache) dirtCache = makeLensDirt(256);
    return dirtCache;
  }
  function realPixelRatio(q, postActive) {
    const dpr = ctx.devDpr;
    let r = q === 'low' ? 1 : q === 'medium' ? Math.min(dpr, 1.5) : postActive ? Math.min(dpr, 1.5) : Math.min(dpr, ctx.maxDpr, 2);
    return Math.max(0.5, r * F.renderScale);
  }

  // ---------------------------------------------------------------------------------------
  async function setMode(next) {
    if (next !== 'realistic' && next !== 'cartoon') return readyPromise;
    if (next === mode) return readyPromise;
    mode = next;
    // cartoon-only dressing (Crazy Kart trackside) leaves the scene before any conversion, so
    // the realistic preset renders exactly as it did without it; it comes back for cartoon
    setCartoonExtras(next !== 'realistic');
    if (next === 'realistic') {
      const k = ensureKit();
      Object.assign(F, defaultsFor(ctx.getQuality()));
      k.convert(world.root, { kind: 'world' });
      const water = world.root.getObjectByName?.('water');
      if (water) k.convertWater(water);
      for (const m of ctx.kartMeshes.values()) convertKart(m);
      k.setNormalMaps(F.normalMaps);
      applySky(true);
      applyLighting();
      bakeEnv();
      applyPostAndRatio();
      ctx.rebuildLod();
      ctx.getFx()?.setMode?.('realistic');
      ctx.getSkillFx()?.setMode?.('realistic');
      readyPromise = k.ready;
    } else {
      for (const m of ctx.kartMeshes.values()) restoreKart(m);
      kit?.restore(world.root);
      applySky(false);
      restoreCartoonLighting();
      vig.visible = false;
      renderer.info.autoReset = true;
      post?.setEnabled(false);
      ctx.setPixelRatio(null);
      ctx.resize();
      ctx.rebuildLod();
      ctx.getFx()?.setMode?.('cartoon');
      ctx.getSkillFx()?.setMode?.('cartoon');
      readyPromise = Promise.resolve();
    }
    // materials changed: every program re-links on the next draw
    scene.traverse((o) => {
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) m.needsUpdate = true;
    });
    return readyPromise;
  }

  let extrasParent = null;
  function setCartoonExtras(on) {
    const ex = world.cartoonExtras;
    if (!ex) return;
    if (!on && ex.parent) {
      extrasParent = ex.parent;
      extrasParent.remove(ex);
    } else if (on && !ex.parent && extrasParent) {
      extrasParent.add(ex);
    }
  }

  /** After a theme rebuilt / re-outlined meshes (quality change): convert the new ones again. */
  function refresh() {
    if (mode !== 'realistic' || !kit) return;
    kit.convert(world.root, { kind: 'world' });
    const water = world.root.getObjectByName?.('water');
    if (water) kit.convertWater(water);
  }

  function convertKart(mesh) {
    if (mode !== 'realistic' || !kit) return;
    kit.convert(mesh, { kind: 'kart' });
    mesh.userData.setOutlines?.(false);
  }
  function restoreKart(mesh) {
    kit?.restore(mesh);
    if (mode === 'cartoon') mesh.userData.setOutlines?.(ctx.getQuality() !== 'low');
  }

  function onQuality(level) {
    if (mode !== 'realistic') return;
    Object.assign(F, defaultsFor(level), { renderScale: F.renderScale });
    kit?.setNormalMaps(F.normalMaps);
    kit?.setSceneryEnv(level !== 'low');
    applyLighting();
    // new tier, new env resolution
    if (envBaked) bakeEnv();
    applyPostAndRatio();
  }

  // ---- shadow follow with texel snapping (no shimmer while the box slides) ------------------
  const _r = new THREE.Vector3();
  const _u = new THREE.Vector3();
  const _l = new THREE.Vector3();
  function shadowFollow(x, y, z) {
    if (mode !== 'realistic' || !renderer.shadowMap.enabled) return false;
    _l.copy(ctx.sunDir).normalize();
    _r.set(0, 1, 0).cross(_l).normalize();
    _u.copy(_l).cross(_r).normalize();
    const ext = sun.shadow.camera.right * 2;
    const texel = ext / sun.shadow.mapSize.x;
    const px = x * _r.x + y * _r.y + z * _r.z;
    const py = x * _u.x + y * _u.y + z * _u.z;
    const pl = x * _l.x + y * _l.y + z * _l.z;
    const sx = Math.round(px / texel) * texel;
    const sy = Math.round(py / texel) * texel;
    const tx = _r.x * sx + _u.x * sy + _l.x * pl;
    const ty = _r.y * sx + _u.y * sy + _l.y * pl;
    const tz = _r.z * sx + _u.z * sy + _l.z * pl;
    sun.target.position.set(tx, ty, tz);
    sun.position.set(tx + _l.x * 90, ty + _l.y * 90, tz + _l.z * 90);
    return true;
  }

  // ---- drawing ------------------------------------------------------------------------------
  let lastInfo = null;
  function draw(drawFn, info) {
    lastInfo = info;
    if (mode === 'realistic') {
      // count every pass of the frame (post chain = several renders), not just the last one
      renderer.info.autoReset = false;
      renderer.info.reset();
      kit?.update(info?.dt ?? 1 / 60);
      if (vig.visible) {
        renderer.getDrawingBufferSize(_sz);
        vigMat.uniforms.uRes.value.copy(_sz);
        vigMat.uniforms.uStrength.value = info?.helmet ? 0.5 : 0.32;
      }
      if (post && post.active) {
        renderer.getDrawingBufferSize(_sz);
        post.setSize(_sz.x, _sz.y);
        post.render(scene, camera, { speed01: info?.speed01 ?? 0, boost01: info?.boost01 ?? 0, dt: info?.dt ?? 1 / 60, helmet: !!info?.helmet, exposure: look.exposure, bloom: look.bloom, threshold: look.bloomThreshold });
        return;
      }
    }
    drawFn();
  }
  const _sz = new THREE.Vector2();

  // ---- auto governor (REALISM.md 3.10) --------------------------------------------------------
  const gov = {
    enabled: !!ctx.opts.governor,
    step: 0,
    frameMs: 0,
    window: [],
    bad: 0,
    good: 0,
    changes: 0,
    ups: 0, // step-ups are capped (3) to avoid oscillation; step-downs are the safety net and are not
    sinceLoad: 0,
    lastT: 0,
  };
  const steps = [
    { name: 'motionBlur', can: () => F.motionBlur, down: () => (F.motionBlur = false), up: () => (F.motionBlur = defaultsFor(ctx.getQuality()).motionBlur) },
    { name: 'bloom', can: () => F.bloom, down: () => (F.bloom = false), up: () => (F.bloom = defaultsFor(ctx.getQuality()).bloom) },
    { name: 'shadow1024', can: () => F.shadowMap > 1024 && ctx.getQuality() === 'high', down: () => (F.shadowMap = 1024), up: () => (F.shadowMap = 2048) },
    { name: 'dirt', can: () => F.dirt, down: () => (F.dirt = false), up: () => (F.dirt = defaultsFor(ctx.getQuality()).dirt) },
    { name: 'shadowsOff', can: () => F.shadows && ctx.getQuality() !== 'low', down: () => (F.shadows = false), up: () => (F.shadows = true) },
    { name: 'normalMaps', can: () => F.normalMaps, down: () => (F.normalMaps = false), up: () => (F.normalMaps = true) },
    { name: 'scale0.85', can: () => F.renderScale > 0.9, down: () => (F.renderScale = 0.85), up: () => (F.renderScale = 1) },
    { name: 'scale0.7', can: () => F.renderScale > 0.75, down: () => (F.renderScale = 0.7), up: () => (F.renderScale = 0.85) },
  ];
  const applied = []; // stack of step indices applied

  function govApply() {
    kit?.setNormalMaps(F.normalMaps);
    applyShadows();
    applyPostAndRatio();
  }
  function govDown() {
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (!applied.includes(i) && s.can()) {
        s.down();
        applied.push(i);
        gov.step = applied.length;
        govApply();
        return true;
      }
    }
    // last resort: drop a tier
    const q = ctx.getQuality();
    const lower = q === 'high' ? 'medium' : q === 'medium' ? 'low' : null;
    if (lower) {
      ctx.setQuality(lower);
      return true;
    }
    return false;
  }
  function govUp() {
    const i = applied.pop();
    if (i === undefined) return false;
    steps[i].up();
    gov.step = applied.length;
    govApply();
    return true;
  }

  // ?perf=1: on-screen stats line for QA
  let perfEl = null;
  let perfN = 0;
  if (typeof location !== 'undefined' && typeof document !== 'undefined' && /[?&]perf=1/.test(location.search)) {
    perfEl = document.createElement('div');
    perfEl.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:99;font:11px/1.3 monospace;color:#9f9;background:rgba(0,0,0,.55);padding:3px 6px;border-radius:4px;pointer-events:none;white-space:pre';
    document.body.appendChild(perfEl);
  }

  function tick(rawDt, race = {}) {
    const ms = rawDt * 1000;
    if (!(ms > 0)) return; // the dev page fakes the clock while pre-running
    if (perfEl && ++perfN % 20 === 0) {
      const inf = renderer.info;
      perfEl.textContent = `${mode} ${ctx.getQuality()}${post?.active ? '+post' : ''}  ${gov.frameMs.toFixed(1)} ms  calls ${inf.render.calls}  tris ${inf.render.triangles}  gov ${gov.step}`;
    }
    gov.lastT += rawDt;
    if (ms < 100) gov.frameMs += (ms - gov.frameMs) * 0.1;
    if (!gov.enabled || mode !== 'realistic' || ms > 100) return;
    gov.sinceLoad += rawDt;
    if (gov.sinceLoad < 2) return;
    govSample(ms, race);
  }

  function saveGov() {
    try {
      localStorage.setItem(GOV_KEY, ctx.getQuality());
    } catch {
      /* private mode */
    }
  }

  /** One frame-time sample (ms) for the governor window; tick() feeds it, QA may feed it too. */
  function govSample(ms, race = {}) {
    gov.window.push(ms);
    if (gov.window.length < 90) return;
    const sum = gov.window.reduce((a, b) => a + b, 0);
    const mean = sum / gov.window.length;
    gov.window.length = 0;
    if (mean > 19) {
      gov.bad++;
      gov.good = 0;
      // two bad windows in a row, or one really bad one (mean > 28 ms, under 36 fps): step now
      if (gov.bad >= 2 || mean > 28) {
        gov.bad = 0;
        if (govDown()) gov.changes++;
        saveGov();
      }
    } else {
      gov.bad = 0;
      if (mean < 12.5) {
        gov.good += sum / 1000;
        if (gov.good >= 8 && !race.countdown && !race.lastLap && gov.ups < 3) {
          gov.good = 0;
          if (govUp()) {
            gov.ups++;
            gov.changes++;
            saveGov();
          }
        }
      } else gov.good = 0;
    }
  }

  function dispose() {
    perfEl?.remove();
    vig.parent?.remove(vig);
    vigGeo.dispose();
    vigMat.dispose();
    post?.dispose();
    dirtCache?.dispose();
    envTarget?.dispose();
    pmrem?.dispose();
    if (kit) {
      for (const m of ctx.kartMeshes.values()) kit.restore(m);
      kit.restore(null);
      kit.dispose();
    }
    kit = null;
  }

  return {
    get mode() {
      return mode;
    },
    get post() {
      return post;
    },
    get postActive() {
      return !!(mode === 'realistic' && post && post.active && ctx.getQuality() === 'high' && postOn);
    },
    get look() {
      return look;
    },
    get kit() {
      return kit;
    },
    features: F,
    governor: {
      get enabled() {
        return gov.enabled;
      },
      set enabled(v) {
        gov.enabled = !!v;
      },
      get step() {
        return gov.step;
      },
      applied: () => applied.map((i) => steps[i].name),
      /** QA: feed n frame times (ms) straight into the sampling window (bypasses the 2 s load grace). */
      feed: (ms, n = 1) => {
        for (let i = 0; i < n; i++) govSample(ms);
        return { step: gov.step, changes: gov.changes, applied: applied.map((k) => steps[k].name), quality: ctx.getQuality() };
      },
      down: govDown,
      up: govUp,
    },
    setPostEnabled(on) {
      postOn = !!on;
      applyPostAndRatio();
    },
    setMode,
    refresh,
    get ready() {
      return readyPromise;
    },
    draw,
    tick,
    onQuality,
    shadowFollow,
    convertKart,
    restoreKart,
    stats: () => ({ governorStep: gov.step, frameMs: gov.frameMs, post: post?.stats?.() || null, kit: kit?.stats?.() || null, features: { ...F } }),
    dispose,
  };
}

const REAL_SKY_FRAG = /* glsl */ `
uniform vec3 uZenith, uHorizon, uBand, uGround, uSunDir, uSun;
uniform float uSunBoost;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col;
  if (h > 0.0) {
    // Rayleigh-ish: deep zenith, pale horizon, a faint warm band that thickens toward the sun
    float t = pow(clamp(h, 0.0, 1.0), 0.45);
    col = mix(uHorizon, uZenith, t);
    float s0 = max(dot(d, uSunDir), 0.0);
    col = mix(col, uBand, (1.0 - smoothstep(0.0, 0.2, h)) * (0.25 + 0.5 * pow(s0, 2.0)));
  } else {
    col = mix(uHorizon, uGround, clamp(-h * 5.0, 0.0, 1.0));
  }
  float s = max(dot(d, uSunDir), 0.0);
  float disc = smoothstep(0.99955, 0.99975, s);
  float halo = pow(s, 90.0) * 1.2 + pow(s, 9.0) * 0.18;
  col += uSun * (disc * uSunBoost + halo);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
