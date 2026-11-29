// Renderer (three.js). Reads snapshots only; never touches sim state.
//
// CONTRACT (see ARCHITECTURE.md):
//   createRenderer(canvas, track, opts) -> {
//     setState(prevSnapshot, snapshot, alpha, playerId?)  // draw one interpolated frame
//     resize()                                            // window resize / orientation change
//     setQuality(level)                                   // 'low' | 'medium' | 'high'
//     dispose()
//     // extras: event(e) (optional per-tick event forwarding from main.js), setCameraMode(mode),
//     //         camera, scene, renderer, world, stats()
//   }
//   opts: { quality?: 'low'|'medium'|'high', maxDpr?: number (default 1.75), playerId?: number,
//           instanceLod?: boolean (default true: per-frame culling + near-only outlines of big
//           static world meshes, see instance-lod.js) }
//
// Quality levels:      low            medium                 high
//   pixel ratio        1              min(dpr, 1.5)          min(dpr, maxDpr, 2)
//   antialias          off            on if dpr <= 1.5       on if dpr <= 1.5
//   shadow map         blob only      blob only              1024 px, player area only
//   trees / fog far    45% / 380 m    75% / 520 m            100% / 700 m
// (antialias is fixed at creation time by WebGL; setQuality changes everything else.)
//
// Effects module src/render/fx.js (another builder), used when present:
//   createFx(scene, {track, quality}) -> {sync(snapshot, alpha, prev, dt), event(e),
//                                         setQuality(level), dispose(), group}
//   It draws item boxes, rockets, oil, bombs, shields, explosions, skids and particles.
//   Events: fx consumes snapshot.events itself until renderer.event(e) is called once
//   (main.js forwarding every tick's events), after which events are forwarded to fx.event.
// Without fx.js, simple built-in item boxes, rockets, oil, bombs and shields are drawn.

import * as THREE from 'three';
import { makeKart } from './kart-model.js';
import { createInstanceLod } from './instance-lod.js';
import { buildWorld, SKY } from './world/index.js';
import { lerp, lerpAngle } from '../sim/math.js';
import { nearestSample } from '../sim/track.js';
import { makeCanvas, canvasTexture } from './world/textures.js';
import { createNameTags } from './name-tags.js';
import { createRealism } from './world/realism.js';

// fx.js is optional (built by another builder); import.meta.glob yields {} when missing.
const FX_MODULES = import.meta.glob('./fx.js', { eager: true });
const fxModule = FX_MODULES['./fx.js'] || null;
// skills-fx.js (heroes builder, ROUND3.md 7.2) is optional too: hero skill visuals, traps,
// the RESET parachute, drift sparks. createSkillFx(scene, {quality, getKartObject}) ->
// {event(e, snapshot), sync(prevSnap, snap, alpha, dt), reset(), dispose(), setQuality?}
const SKILL_FX_MODULES = import.meta.glob('./skills-fx.js', { eager: true });
const skillFxModule = SKILL_FX_MODULES['./skills-fx.js'] || null;

const QUALITY = {
  low: { dpr: 1, shadow: false, fogNear: 50, fogFar: 380 },
  medium: { dpr: 1.5, shadow: false, fogNear: 70, fogFar: 520 },
  high: { dpr: 2, shadow: true, fogNear: 90, fogFar: 700 },
};

// Chase camera (round 3, pedals; founder round 4: closer): sits low and tight behind the kart so
// the hero reads big, still shows the road ahead and corners; pulls back a little with speed
// and on gas, leans in and dips on hard braking, stays level in reverse; eases over a RESET
// drop. Three view modes (render-only, ui button / key C): 'chase' (default), 'close' (tighter),
// 'helmet' (first person from the hero's head, see helmetCamera below).
const CAM = {
  dist: 3.85, // m behind the kart at rest (was 5.3)
  distFast: 4.9, // at top speed (was 6.6)
  follow: 0.8, // share of the kart's own motion the camera copies each frame (the rest lags)
  gasPull: 0.25, // extra metres while the gas is held and the kart is accelerating
  brakeLean: 0.8, // metres closer on a hard brake (smoothed)
  height: 1.85,
  heightFast: 2.1,
  minUp: 1.0, // never lower than this above the kart origin
  groundUp: 0.8, // nor than this above the terrain
  look: 3.4, // look-ahead (m)
  lookUp: 0.7,
  brakeDip: 0.3, // look target drops on a hard brake (nose-dive feel)
  fov: 66,
  fovFast: 78,
  topSpeed: 32, // m/s used to normalise the speed effects
  posRate: 9, // 1/s smoothing of the camera position
  pedalRate: 5, // 1/s smoothing of the gas / brake lean
  yawRate: 5.5, // 1/s: camera yaw follows the kart heading with lag (shows slides)
  lookBackRate: 10, // 1/s: speed of the look-back swing
  resetRate: 8.5, // 1/s: ~0.35 s ease to the kart's new spot after a RESET
  resetLookDown: 0.175, // rad (10 deg): extra look-down while the kart hangs under the parachute
};
// CLOSE-CHASE: the same rig, tighter and lower (overrides on top of CAM)
const CAM_CLOSE = { dist: 2.75, distFast: 3.45, gasPull: 0.15, brakeLean: 0.5, height: 1.4, heightFast: 1.6, minUp: 0.85, groundUp: 0.65, look: 3.2, lookUp: 0.6, fov: 70, fovFast: 82 };
// HELMET: first person from the hero's head. Position = the head, so the hero's own lean and
// the kart's pitch / roll come for free; the camera adds a little head turn and roll into
// corners, speed FOV and a subtle shake.
const HELMET = {
  fov: 84,
  fovFast: 96,
  pitchDown: 0.2, // rad: gaze a little below the horizon so the wheel and mitts stay in view
  near: 0.08,
  forward: -0.12, // m ahead of the head centre (negative = behind it, so the wheel and mitts are in front of the eyes)
  up: -0.06, // m above the head centre (eye line)
  yawRate: 11, // 1/s: view yaw follows the kart heading (small lag shows slides)
  yawMax: 0.32, // rad
  turn: 0.2, // rad of head turn into the corner at full steer
  leanMax: 0.16, // rad of roll into corners
  leanK: 0.0055, // roll per (m/s * rad/s)
  leanSide: 0.5, // m of head shift per rad of roll
  shake: 0.0035, // m at rest ..
  shakeFast: 0.011, // .. at top speed
  backUp: 0.18, // m: lift while looking back (clears the seat back)
  resetDown: 0.1, // rad of look-down while the kart hangs under the parachute
};
const CLOSE_PROFILE = { ...CAM, ...CAM_CLOSE };
export const VIEW_MODES = ['chase', 'close', 'helmet'];

export function createRenderer(canvas, track, opts = {}) {
  let quality = QUALITY[opts.quality] ? opts.quality : 'medium';
  const maxDpr = Math.min(2, opts.maxDpr ?? 1.75);
  const devDpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  const pixelRatio = (lvl) => Math.min(devDpr, lvl === 'low' ? 1 : lvl === 'medium' ? Math.min(1.5, maxDpr) : maxDpr);
  const wantReal = opts.mode === 'realistic';
  // realistic + high renders through the half-float post chain (FXAA in the composite): no MSAA on the canvas
  const antialias = quality !== 'low' && pixelRatio(quality) <= 1.5 && !(wantReal && quality === 'high');

  const renderer = new THREE.WebGLRenderer({ canvas, antialias, powerPreference: 'high-performance', stencil: false });
  let ratioOverride = null; // realistic mode sets its own (render scale, post path)
  const curRatio = (lvl) => ratioOverride ?? pixelRatio(lvl);
  renderer.setPixelRatio(curRatio(quality));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // cartoon look: Neutral tone mapping keeps saturated hues (ACES washed them out); the
  // world theme may override below (world.lighting.toneMapping / exposure)
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = QUALITY[quality].shadow;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy?.() || 1);

  const scene = new THREE.Scene();
  const fogColor = new THREE.Color(SKY.horizon);
  scene.background = fogColor.clone();
  scene.fog = new THREE.Fog(fogColor, QUALITY[quality].fogNear, QUALITY[quality].fogFar);
  const camera = new THREE.PerspectiveCamera(CAM.fov, 16 / 9, 0.3, 3200);

  // lights: sky/ground hemisphere + warm sun (one small shadow map on high)
  const hemi = new THREE.HemisphereLight(0xd6e9ff, 0x56663a, 1.35);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.3);
  sun.position.copy(SKY.sunDir).multiplyScalar(100);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  const sc = sun.shadow.camera;
  sc.left = -13;
  sc.right = 13;
  sc.top = 13;
  sc.bottom = -13;
  sc.near = 20;
  sc.far = 160;
  sun.shadow.bias = -0.0015;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  const world = buildWorld(scene, track, { quality, anisotropy });
  const heightAt = world.heightAt;
  // per-frame culling of long static instanced meshes + near-only outlines (instance-lod.js)
  let lodOn = opts.instanceLod !== false;
  let ilod = createInstanceLod(lodOn ? world.root : null);
  let realism = null; // realistic-mode controller (world/realism.js), created below
  const frameInfo = { dt: 1 / 60, speed01: 0, boost01: 0, helmet: false };
  const plainRender = () => renderer.render(scene, camera);
  const drawScene = () => {
    ilod.update(camera, scene.fog ? scene.fog.far : Infinity);
    if (realism && realism.mode === 'realistic') realism.draw(plainRender, frameInfo);
    else renderer.render(scene, camera);
  };
  // theme lighting / fog / tone mapping (toon ramps want one strong key + coloured fill)
  const sunDir = (world.sunDir || SKY.sunDir).clone().normalize();
  {
    const L = world.lighting || {};
    if (L.hemiSky) hemi.color.set(L.hemiSky);
    if (L.hemiGround) hemi.groundColor.set(L.hemiGround);
    if (L.hemiIntensity !== undefined) hemi.intensity = L.hemiIntensity;
    if (L.sunColor) sun.color.set(L.sunColor);
    if (L.sunIntensity !== undefined) sun.intensity = L.sunIntensity;
    sun.position.copy(sunDir).multiplyScalar(100);
    const TM = { neutral: THREE.NeutralToneMapping, aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, none: THREE.NoToneMapping };
    if (L.toneMapping && TM[L.toneMapping] !== undefined) renderer.toneMapping = TM[L.toneMapping];
    if (L.exposure !== undefined) renderer.toneMappingExposure = L.exposure;
    if (world.fogColor) scene.fog.color.copy(world.fogColor);
    scene.background = (world.background || world.fogColor || fogColor).clone();
  }

  // optional fx module
  let fx = null;
  try {
    fx = fxModule?.createFx?.(scene, { track, quality, skillFx: !!skillFxModule?.createSkillFx }) || null;
  } catch (err) {
    console.warn('[render] fx.js failed to initialise, using built-in effects', err);
    fx = null;
  }
  const fxHandles = fx ? { boxes: true, items: true, shields: true, ...(fx.handles || {}) } : {};

  // ---- karts --------------------------------------------------------------------------
  const kartMeshes = new Map();
  const kartHints = new Map();
  const blobTex = (() => {
    const c = makeCanvas(64, 64);
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(0,0,0,0.55)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.3)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    return canvasTexture(c, { repeat: false, srgb: false, aniso: 1 });
  })();
  const blobs = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(2.6, 1.8).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
    16,
  );
  blobs.frustumCulled = false;
  blobs.count = 0;
  blobs.renderOrder = 1;
  scene.add(blobs);

  function kartFor(k) {
    let mesh = kartMeshes.get(k.id);
    const L = k.livery;
    const livKey = L ? `${L.character}|${L.body}|${L.color}|${L.coin}|${L.number}|${k.isPlayer ? 'P' : ''}|${realism?.mode === 'realistic' ? 'R' : 'C'}` : '';
    if (mesh && mesh.userData._livKey !== livKey) {
      // livery changed between races (garage): rebuild this kart
      scene.remove(mesh);
      realism?.restoreKart(mesh);
      mesh.userData.dispose?.();
      kartMeshes.delete(k.id);
      mesh = null;
    }
    if (!mesh) {
      // the player's kart seats the full characters.js hero (cheer / smug / dizzy stars);
      // bots use the merged 'lite' hero to stay inside the draw-call budget
      mesh = makeKart(k.livery || {}, { hero: k.isPlayer ? 'full' : 'lite', outline: true, mode: realism?.mode === 'realistic' ? 'realistic' : 'cartoon' });
      mesh.userData.setOutlines?.(quality !== 'low');
      mesh.userData._livKey = livKey;
      mesh.rotation.order = 'YZX';
      mesh.traverse((o) => {
        if (o.isMesh) o.castShadow = true;
      });
      kartMeshes.set(k.id, mesh);
      scene.add(mesh);
      realism?.convertKart(mesh);
    }
    return mesh;
  }

  // hero skills / traps / parachute (skills-fx.js), created after the kart pool exists
  let skillFx = null;
  try {
    skillFx = skillFxModule?.createSkillFx?.(scene, { quality, track, getKartObject: (id) => kartMeshes.get(id) || null }) || null;
  } catch (err) {
    console.warn('[render] skills-fx.js failed to initialise', err);
    skillFx = null;
  }
  // REALISTIC graphics preset (REALISM.md section 3): all of its state lives in world/realism.js;
  // in cartoon mode (the default) none of it is active and the cartoon paths above run untouched
  realism = createRealism({
    renderer, scene, camera, sun, hemi, world, track, canvas, opts,
    kartMeshes, blobs, sunDir, anisotropy, devDpr, maxDpr,
    getQuality: () => quality,
    getFx: () => fx,
    getSkillFx: () => skillFx,
    setQuality: (lvl) => setQuality(lvl),
    cartoonShadow: (lvl) => QUALITY[lvl].shadow,
    cartoonFog: (lvl) => ({ near: QUALITY[lvl].fogNear, far: QUALITY[lvl].fogFar }),
    setPixelRatio: (r) => {
      ratioOverride = r;
      renderer.setPixelRatio(curRatio(quality));
    },
    resize: () => resize(),
    rebuildLod: () => {
      ilod.dispose();
      ilod = createInstanceLod(lodOn ? world.root : null);
    },
    onProgress: opts.onProgress,
  });
  // rival name tags (bots: hero name; online: player name), max 7, fade with distance
  let nameTags = null;
  try {
    nameTags = createNameTags(scene, { getKartObject: (id) => kartMeshes.get(id) || null });
  } catch (err) {
    console.warn('[render] name tags unavailable', err);
  }
  // per-kart landing squash after a RESET drop (only when skills-fx does not animate it)
  const kartSquash = new Map();

  // ---- built-in fallbacks for boxes / items / shields ---------------------------------
  const boxTex = (() => {
    const c = makeCanvas(128, 128);
    const ctx = c.getContext('2d');
    const g = ctx.createLinearGradient(0, 0, 128, 128);
    g.addColorStop(0, '#ffe27a');
    g.addColorStop(1, '#ff9a1f');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = 8;
    ctx.strokeRect(6, 6, 116, 116);
    ctx.fillStyle = '#fff';
    ctx.font = '900 84px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(120,50,0,0.6)';
    ctx.shadowBlur = 6;
    ctx.fillText('?', 64, 70);
    return canvasTexture(c, { repeat: false, aniso: 1 });
  })();
  const boxCount = Math.max(1, track.boxes.length);
  const boxes = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1.1, 1.1, 1.1),
    new THREE.MeshLambertMaterial({ map: boxTex, emissive: 0xffa31a, emissiveIntensity: 0.35, transparent: true, opacity: 0.92 }),
    boxCount,
  );
  boxes.frustumCulled = false;
  boxes.visible = !fxHandles.boxes;
  scene.add(boxes);
  const boxGrow = new Float32Array(boxCount).fill(1);

  const itemGeos = {
    rocket: new THREE.ConeGeometry(0.22, 0.9, 8).rotateZ(-Math.PI / 2),
    oil: new THREE.CircleGeometry(1.3, 16).rotateX(-Math.PI / 2),
    bomb: new THREE.SphereGeometry(0.45, 12, 8),
  };
  const itemMats = {
    rocket: new THREE.MeshLambertMaterial({ color: 0xff3b1f, emissive: 0x661100 }),
    oil: new THREE.MeshBasicMaterial({ color: 0x0c0c10, transparent: true, opacity: 0.85, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }),
    bomb: new THREE.MeshLambertMaterial({ color: 0x22242a, emissive: 0x220000 }),
  };
  const itemPool = [];
  const shieldGeo = new THREE.SphereGeometry(1.35, 16, 10);
  const shieldMat = new THREE.MeshBasicMaterial({ color: 0x66d9ff, transparent: true, opacity: 0.22, depthWrite: false });
  const shieldPool = [];

  const m4 = new THREE.Matrix4();
  const qt = new THREE.Quaternion();
  const v3 = new THREE.Vector3();
  const sc3 = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  function drawFallbacks(prev, cur, alpha, time, dt) {
    if (!fxHandles.boxes && cur.boxes) {
      let bi = 0;
      for (const b of cur.boxes) {
        if (bi >= boxCount) break;
        const target = b.active ? 1 : 0;
        boxGrow[bi] += (target - boxGrow[bi]) * Math.min(1, dt * (target ? 4 : 14));
        const s = Math.max(0.001, boxGrow[bi]);
        qt.setFromAxisAngle(up, time * 1.6 + bi * 0.7);
        m4.compose(v3.set(b.x, (b.y ?? 0) + 1.05 + Math.sin(time * 2.4 + bi) * 0.12, b.z), qt, sc3.set(s, s, s));
        boxes.setMatrixAt(bi++, m4);
      }
      boxes.count = bi;
      boxes.instanceMatrix.needsUpdate = true;
    }
    if (!fxHandles.items) {
      const items = cur.items || [];
      const prevById = new Map((prev?.items || []).map((it) => [it.id, it]));
      while (itemPool.length < items.length) {
        const m = new THREE.Mesh(itemGeos.bomb, itemMats.bomb);
        scene.add(m);
        itemPool.push(m);
      }
      for (let i = 0; i < itemPool.length; i++) {
        const m = itemPool[i];
        const it = items[i];
        m.visible = !!it;
        if (!it) continue;
        const type = itemGeos[it.type] ? it.type : 'bomb';
        m.geometry = itemGeos[type];
        m.material = itemMats[type];
        const p = prevById.get(it.id) || it;
        const x = lerp(p.x, it.x, alpha);
        const z = lerp(p.z, it.z, alpha);
        const hint = it.trackIndex ?? -1;
        const j = nearestSample(track, hint >= 0 ? hint : -1, x, z);
        const gy = track.py[j];
        m.position.set(x, gy + (type === 'oil' ? 0.04 : type === 'rocket' ? 0.7 : 0.45), z);
        m.rotation.set(0, -(it.heading ?? 0), 0);
      }
    }
    if (!fxHandles.shields) {
      let si = 0;
      for (const k of cur.karts) {
        if (!(k.shieldTicks > 0)) continue;
        let m = shieldPool[si];
        if (!m) {
          m = new THREE.Mesh(shieldGeo, shieldMat);
          scene.add(m);
          shieldPool.push(m);
        }
        const mesh = kartMeshes.get(k.id);
        if (mesh) m.position.set(mesh.position.x, mesh.position.y + 0.6, mesh.position.z);
        m.visible = true;
        si++;
      }
      for (; si < shieldPool.length; si++) shieldPool[si].visible = false;
    }
  }

  // ---- camera -------------------------------------------------------------------------
  let cameraMode = 'chase'; // 'chase' | 'free' (caller drives camera) | 'orbit'
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  let camYaw = 0;
  let camInit = false;
  let camInitReset = false;
  const lastKart = new THREE.Vector3();
  let lookBlend = 0; // 0 = chase view, 1 = looking back (snapshot kart.lookBack)
  let shake = 0;
  let orbit = 0;
  let lastTime = typeof performance !== 'undefined' ? performance.now() / 1000 : 0;
  let time = 0;
  let lastEventTick = -1;
  let externalEvents = false;
  const pendingWorldEvents = [];
  // player finish show: extra firework shells around the player (the theme's show is over
  // the start/finish gantry, usually behind the chase/orbit camera by then)
  let playerFinishAt = -1;
  let nextShowShell = 0;
  const _shell = new THREE.Vector3();
  let currentPlayer = opts.playerId ?? 0;
  let lastSnap = null;
  let skillFxErr = false;
  let pedalGas = 0; // smoothed 0..1
  let pedalBrake = 0; // smoothed 0..1
  let resetBlend = 0; // 1 while the player hangs under the parachute
  let wasResetting = false;

  function onEvent(e) {
    if (!e) return;
    const me = currentPlayer;
    switch (e.type) {
      case 'hit':
        if (e.kartId === me) shake = Math.max(shake, 0.55);
        break;
      case 'oil_spin':
        if (e.kartId === me) shake = Math.max(shake, 0.25);
        break;
      case 'bomb_explode': {
        const k = kartMeshes.get(me);
        if (k) {
          const d = Math.hypot(k.position.x - e.x, k.position.z - e.z);
          if (d < 25) shake = Math.max(shake, 0.6 * (1 - d / 25));
        }
        break;
      }
      case 'finish':
        if (e.kartId === me) {
          playerFinishAt = time;
          nextShowShell = time;
        }
        break;
      case 'collide':
        if (e.a === me || e.b === me) shake = Math.max(shake, Math.min(0.4, (e.impulse || 2) * 0.04));
        break;
      case 'ball_hit':
        if (e.kartId === me) shake = Math.max(shake, 0.4);
        break;
      case 'reset_land':
        if (!skillFx) kartSquash.set(e.kartId, 1);
        if (e.kartId === me) shake = Math.max(shake, 0.18);
        break;
      case 'skill_land':
        if (e.kartId === me) shake = Math.max(shake, 0.25);
        break;
      default:
    }
    // skills-fx reads every event (main.js forwarding or the snapshot's own list)
    try {
      skillFx?.event?.(e, lastSnap);
    } catch (err) {
      if (!skillFxErr) console.warn('[render] skills-fx event failed', err);
      skillFxErr = true;
    }
    // fx reads snapshot.events by itself unless events are forwarded from main.js
    if (externalEvents) {
      fx?.event?.(e);
      // the world theme (fireworks, crowd hype) only sees one snapshot per frame: hand it
      // every event since the last rendered frame, not just the newest tick's
      if (e.type === 'finish' || e.type === 'countdown' || e.type === 'lap') {
        if (pendingWorldEvents.length < 64) pendingWorldEvents.push(e);
      }
    }
  }

  // ---- helmet (first person) view ------------------------------------------------------
  // The hero's head is hidden and the camera sits where it was: the arms / mitts, the steering
  // wheel (instance 4 of the wheel mesh, frustumCulled = false) and the kart's nose stay in
  // view; near plane 0.08 so the wheel 0.5 m away never clips. Render-only.
  let viewMode = 'chase'; // 'chase' | 'close' | 'helmet'
  let helmetNear = false;
  let helmYaw = 0;
  let helmInit = false;
  let helmBack = 0; // 0 = looking ahead, 1 = looking back
  let helmTurn = 0; // smoothed head turn (rad)
  let helmLean = 0; // smoothed roll into corners (rad)
  const _eye = new THREE.Vector3();
  const _fwd = new THREE.Vector3();
  const _side = new THREE.Vector3();
  const _tgt = new THREE.Vector3();
  const headMeshOf = (mesh) => {
    let hm = mesh.userData._heroHead;
    if (hm === undefined) {
      hm = null;
      mesh.traverse((o) => {
        if (!hm && o.name === 'heroHead' && o.isMesh) hm = o;
      });
      mesh.userData._heroHead = hm;
    }
    return hm;
  };
  function setNear(n) {
    helmetNear = n < 0.3;
    if (camera.near !== n) {
      camera.near = n;
      camera.updateProjectionMatrix();
    }
  }
  // hide / show the head of the player's kart (and all its outlines) for the helmet view
  function setHelmetLook(on) {
    const mesh = kartMeshes.get(currentPlayer);
    if (!mesh) return;
    const head = mesh.userData.head;
    if (head && head.visible === on) head.visible = !on;
    // realistic: the driver's torso sits right under the eye point and would hide the wheel / arms
    if (mesh.userData.real && mesh.userData.hero?.userData?.body) {
      const torso = mesh.userData.hero.userData.body;
      if (torso.visible === on) torso.visible = !on;
    }
  }
  function helmetCamera(me, pm, alpha, dt, x, y, z, h, rawSpeed, sp, resetting) {
    const mesh = kartMeshes.get(currentPlayer);
    if (!mesh) return;
    setNear(HELMET.near);
    const speed = Math.abs(rawSpeed);
    if (!helmInit) {
      helmYaw = h;
      helmBack = 0;
      helmTurn = 0;
      helmLean = 0;
      helmInit = true;
    }
    // eye position: the (hidden) head's centre in the kart's own, rolling / pitching frame
    mesh.updateMatrixWorld(true);
    const hm = headMeshOf(mesh);
    if (hm) {
      const bs = hm.geometry.boundingSphere || (hm.geometry.computeBoundingSphere(), hm.geometry.boundingSphere);
      _eye.copy(bs.center);
      hm.localToWorld(_eye);
    } else _eye.set(x, y + 1.1, z);
    // view yaw: follows the heading with a small lag (shows slides), plus a head turn into corners
    let d = h - helmYaw;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    helmYaw += d * Math.min(1, dt * HELMET.yawRate);
    d = Math.atan2(Math.sin(h - helmYaw), Math.cos(h - helmYaw));
    if (d > HELMET.yawMax) helmYaw = h - HELMET.yawMax;
    if (d < -HELMET.yawMax) helmYaw = h + HELMET.yawMax;
    const steer = me.steer ?? 0;
    helmTurn += ((me.reverse ? 0 : steer * HELMET.turn) - helmTurn) * Math.min(1, dt * 7);
    const yawRate = me.yawRate ?? 0;
    const leanWant = Math.max(-HELMET.leanMax, Math.min(HELMET.leanMax, yawRate * speed * HELMET.leanK)) * (me.reverse ? 0 : 1);
    helmLean += (leanWant - helmLean) * Math.min(1, dt * 6);
    // look back (held button / Q / B): turn the head all the way round, smoothed
    const wantBack = me.lookBack && !resetting ? 1 : 0;
    helmBack += (wantBack - helmBack) * Math.min(1, dt * CAM.lookBackRate);
    if (Math.abs(wantBack - helmBack) < 0.002) helmBack = wantBack;
    const lb = helmBack * helmBack * (3 - 2 * helmBack);
    const yaw = helmYaw + helmTurn + Math.PI * lb;
    // pitch: the kart's grade, nose-dive on a hard brake, look down under the RESET parachute
    const pitch = mesh.rotation.z * (1 - lb) * Math.cos(helmTurn) - HELMET.pitchDown * (1 - 0.6 * lb) - 0.05 * pedalBrake - HELMET.resetDown * resetBlend;
    // the head shifts sideways into the corner a touch, forward a bit past the neck
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    _side.set(-sy, 0, cy); // right of the view
    // realistic: the drivers' arms are real-sized tubes, so the eye sits a little higher / further forward
    const realEye = realism?.mode === 'realistic';
    const fwdOff = HELMET.forward + (realEye ? 0.07 : 0);
    _eye.x += Math.cos(h) * fwdOff * (1 - lb);
    _eye.z += Math.sin(h) * fwdOff * (1 - lb);
    _eye.y += HELMET.up + (realEye ? 0.06 : 0) + HELMET.backUp * lb;
    _eye.addScaledVector(_side, helmLean * HELMET.leanSide);
    // subtle shake (speed based, deterministic time sines) + hit shake from events
    const sh = HELMET.shake + (HELMET.shakeFast - HELMET.shake) * sp;
    const t = time;
    _eye.x += (Math.sin(t * 37.1) + Math.sin(t * 23.7 + 1.3)) * 0.5 * sh;
    _eye.y += (Math.sin(t * 41.3 + 0.4) + Math.sin(t * 29.1)) * 0.5 * sh;
    _eye.z += (Math.sin(t * 33.9 + 2.1) + Math.sin(t * 19.3)) * 0.5 * sh;
    if (shake > 0.001) {
      const s = shake * shake;
      _eye.x += (Math.random() - 0.5) * s * 0.5;
      _eye.y += (Math.random() - 0.5) * s * 0.35;
      _eye.z += (Math.random() - 0.5) * s * 0.5;
      shake *= Math.exp(-dt * 5);
    }
    camera.position.copy(_eye);
    const cp = Math.cos(pitch);
    _fwd.set(cy * cp, Math.sin(pitch), sy * cp);
    _tgt.copy(_eye).addScaledVector(_fwd, 10);
    camera.up.set(0, 1, 0);
    camera.lookAt(_tgt);
    camera.rotateZ(-helmLean); // lean into the corner: right turn tilts the horizon like a head going right
    const boost = me.boostTicks > 0 ? 5 : 0;
    const fov = HELMET.fov + (HELMET.fovFast - HELMET.fov) * sp * sp + boost;
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
      camera.updateProjectionMatrix();
    }
    followShadow(x, y, z);
  }
  function followShadow(x, y, z) {
    if (realism?.shadowFollow(x, y, z)) return;
    if (renderer.shadowMap.enabled) {
      sun.target.position.set(x, y, z);
      sun.position.set(x + sunDir.x * 80, y + sunDir.y * 80, z + sunDir.z * 80);
    }
  }

  function updateCamera(me, pm, alpha, dt, cur) {
    const C = viewMode === 'close' && cameraMode !== 'orbit' && !me.finished ? CLOSE_PROFILE : CAM;
    const x = lerp(pm.x, me.x, alpha);
    const y = lerp(pm.y ?? 0, me.y ?? 0, alpha);
    const z = lerp(pm.z, me.z, alpha);
    const h = lerpAngle(pm.heading, me.heading, alpha);
    const rawSpeed = lerp(pm.speed ?? 0, me.speed ?? 0, alpha);
    const speed = Math.abs(rawSpeed);
    // speed effects (pull-back, FOV) only for forward motion: reverse stays calm and close
    const sp = me.reverse ? 0 : Math.min(1, Math.max(0, rawSpeed) / CAM.topSpeed);
    const resetting = (me.resetTicks ?? 0) > 0;
    // pedals: gas pulls back a little while accelerating, a hard brake leans in and dips
    const pr = Math.min(1, dt * CAM.pedalRate);
    const wantGas = me.gas && !me.reverse && rawSpeed > 1 && rawSpeed < CAM.topSpeed * 0.97 ? 1 : 0;
    const wantBrake = !me.reverse && rawSpeed > 5 && (me.brake ?? 0) >= 0.3 && !me.drift ? Math.min(1, me.brake ?? 0) : 0;
    pedalGas += (wantGas - pedalGas) * pr;
    pedalBrake += (wantBrake - pedalBrake) * Math.min(1, dt * CAM.pedalRate * (wantBrake > pedalBrake ? 1.6 : 1));
    resetBlend += ((resetting ? 1 : 0) - resetBlend) * Math.min(1, dt * 6);
    const helmet = viewMode === 'helmet' && cameraMode !== 'orbit' && !me.finished;
    frameInfo.speed01 = sp;
    frameInfo.boost01 = me.boostTicks > 0 ? 1 : 0;
    frameInfo.helmet = helmet;
    setHelmetLook(helmet);
    if (helmet) {
      camInit = false; // the chase rig re-snaps when it takes over again
      helmetCamera(me, pm, alpha, dt, x, y, z, h, rawSpeed, sp, resetting);
      return;
    }
    if (helmetNear) setNear(0.3);
    if (!camInit) {
      camYaw = h;
    }
    if (cameraMode === 'orbit' || me.finished) {
      orbit += dt * 0.35;
      camYaw = h + orbit;
    } else {
      orbit = 0;
      // yaw lag: slides/spins become visible; never more than ~50 deg behind
      let d = h - camYaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      camYaw += d * Math.min(1, dt * CAM.yawRate);
      const lagMax = 0.85;
      d = Math.atan2(Math.sin(h - camYaw), Math.cos(h - camYaw));
      if (d > lagMax) camYaw = h - lagMax;
      if (d < -lagMax) camYaw = h + lagMax;
    }
    // look back (held button / Q / B): swing the chase camera around to the front of the
    // kart, looking down the track behind it. Smoothed so the flip reads as a quick pan.
    // never flip for a look-back while the kart hangs under the RESET parachute
    const wantBack = !me.finished && cameraMode === 'chase' && me.lookBack && !resetting ? 1 : 0;
    if (!camInit) lookBlend = wantBack;
    lookBlend += (wantBack - lookBlend) * Math.min(1, dt * CAM.lookBackRate);
    if (Math.abs(wantBack - lookBlend) < 0.002) lookBlend = wantBack;
    const lb = lookBlend * lookBlend * (3 - 2 * lookBlend); // smoothstep
    const yawOff = Math.PI * lb;
    const cfx = Math.cos(camYaw + yawOff);
    const cfz = Math.sin(camYaw + yawOff);
    const free = cameraMode === 'orbit' || me.finished;
    const dist = free ? 8 : C.dist + (C.distFast - C.dist) * sp + C.gasPull * pedalGas * (1 - lb) - C.brakeLean * pedalBrake * (1 - lb) + 0.6 * resetBlend;
    const tx = x - cfx * dist;
    const tz = z - cfz * dist;
    // while the kart hangs under the parachute, track the road below it, not the kart, so
    // the drop reads as a drop (the camera looks down at the kart instead)
    const yBase = resetting ? lerp(y, Math.min(y, heightAt(x, z) + 0.2), 0.75) : y;
    let ty = yBase + C.height + (C.heightFast - C.height) * sp + (free ? 1 : 0) + resetBlend * 0.8;
    // keep the camera above the ground (terrain is lower than the road near the track)
    ty = Math.max(ty, heightAt(tx, tz) + C.groundUp, y + C.minUp);
    if (!camInit) {
      camPos.set(tx, ty, tz);
      lastKart.set(x, y, z);
      camInit = true;
    }
    // a RESET teleports the kart: ease the camera over ~0.35 s instead of snapping/sweeping
    if (resetting && !wasResetting) camInitReset = true;
    wasResetting = resetting;
    // carry the camera along with most of the kart's own motion so speed does not turn into
    // metres of trailing lag (the kart stays a readable size); teleports (RESET) are eased
    const mdx = x - lastKart.x;
    const mdy = y - lastKart.y;
    const mdz = z - lastKart.z;
    if (!camInitReset && lb === 0 && mdx * mdx + mdz * mdz < 25) {
      camPos.x += mdx * CAM.follow;
      camPos.y += mdy * CAM.follow;
      camPos.z += mdz * CAM.follow;
    }
    lastKart.set(x, y, z);
    const k = Math.min(1, dt * (camInitReset ? CAM.resetRate : CAM.posRate));
    if (camInitReset && Math.hypot(tx - camPos.x, tz - camPos.z) < 0.5) camInitReset = false;
    camPos.x += (tx - camPos.x) * k;
    camPos.y += (ty - camPos.y) * k;
    camPos.z += (tz - camPos.z) * k;
    camera.position.copy(camPos);
    // looking back: the world-space smoothing would trail INTO the kart (camera in front of
    // it), so blend to the exact kart-relative spot; the yaw swing itself stays smooth
    if (lb > 0) camera.position.set(lerp(camPos.x, tx, lb), lerp(camPos.y, ty, lb), lerp(camPos.z, tz, lb));
    const hk = Math.cos(h + yawOff);
    const hz = Math.sin(h + yawOff);
    const lookDown = Math.tan(CAM.resetLookDown) * dist * resetBlend;
    camLook.set(x + hk * C.look, y + C.lookUp - C.brakeDip * pedalBrake - lookDown, z + hz * C.look);
    if (shake > 0.001) {
      const s = shake * shake;
      camera.position.x += (Math.random() - 0.5) * s * 0.9;
      camera.position.y += (Math.random() - 0.5) * s * 0.6;
      camera.position.z += (Math.random() - 0.5) * s * 0.9;
      shake *= Math.exp(-dt * 5);
    }
    if (realism?.mode === 'realistic' && !free) {
      // realistic: layered low-amplitude speed shake (0.0035 -> 0.011 m), render-time sines only
      const a = 0.0035 + (0.011 - 0.0035) * sp;
      camera.position.x += (Math.sin(time * 37.1) + Math.sin(time * 23.7 + 1.3)) * 0.5 * a;
      camera.position.y += (Math.sin(time * 41.3 + 0.4) + Math.sin(time * 29.1)) * 0.5 * a;
      camera.position.z += (Math.sin(time * 33.9 + 2.1) + Math.sin(time * 19.3)) * 0.5 * a;
    }
    camera.lookAt(camLook);
    // speed FOV (+ a touch more when boosting)
    const boost = me.boostTicks > 0 ? 4 : 0;
    const fov = C.fov + (C.fovFast - C.fov) * sp * sp + boost;
    if (Math.abs(camera.fov - fov) > 0.05) {
      camera.fov += (fov - camera.fov) * Math.min(1, dt * 4);
      camera.updateProjectionMatrix();
    }
    followShadow(x, y, z); // shadow follows the player
    void cur;
  }

  function resize() {
    const w = canvas.clientWidth || (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const h = canvas.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 720);
    renderer.setSize(w, h, false);
    camera.userData.viewHeightPx = h * renderer.getPixelRatio();
    camera.aspect = w / Math.max(1, h);
    camera.updateProjectionMatrix();
  }
  resize();

  function setState(prev, cur, alpha = 1, playerId = opts.playerId ?? 0) {
    const nowT = typeof performance !== 'undefined' ? performance.now() / 1000 : lastTime + 1 / 60;
    const rawDt = nowT - lastTime;
    const dt = Math.min(0.1, Math.max(0, rawDt));
    lastTime = nowT;
    time += dt;
    frameInfo.dt = dt;
    realism?.tick(rawDt, { countdown: cur?.phase === 'countdown', lastLap: !!cur && !!cur.karts?.[playerId] && (cur.karts[playerId].lap ?? 0) >= (cur.laps ?? 99) });
    currentPlayer = playerId;
    if (!cur) {
      world.update(time, camera, null);
      drawScene();
      return;
    }
    const p = prev || cur;
    lastSnap = cur;
    // events of the newest tick (unless main.js forwards every tick's events itself)
    if (!externalEvents && cur.tick !== lastEventTick) {
      lastEventTick = cur.tick;
      for (const e of cur.events || []) onEvent(e);
    }

    // karts
    let bi = 0;
    for (const k of cur.karts) {
      const mesh = kartFor(k);
      const pk = p.karts[k.id] || k;
      const x = lerp(pk.x, k.x, alpha);
      const y = lerp(pk.y ?? 0, k.y ?? 0, alpha);
      const z = lerp(pk.z, k.z, alpha);
      const h = lerpAngle(pk.heading, k.heading, alpha);
      // drift hop: cosmetic lift (k.hop is the 0..1 arc from the sim)
      const hop = 0.14 * lerp(pk.hop ?? 0, k.hop ?? 0, alpha);
      mesh.position.set(x, y + hop, z);
      // landing squash after a RESET drop (skills-fx animates it when present)
      const sq = kartSquash.get(k.id);
      if (sq !== undefined) {
        const t = Math.max(0, sq - dt * 3.2);
        const w = Math.sin((1 - t) * Math.PI * 3) * t;
        mesh.scale.set(1 + 0.14 * w, 1 - 0.22 * w, 1 + 0.14 * w);
        if (t <= 0) {
          kartSquash.delete(k.id);
          mesh.scale.set(1, 1, 1);
        } else kartSquash.set(k.id, t);
      }
      // ghost blink after a RESET (skills-fx blinks it when present)
      if (!skillFx) mesh.visible = !((k.ghostTicks ?? 0) > 0 && Math.floor(time * 12) % 2 === 1);
      // pitch from the road grade along the kart's heading, body roll from lateral load
      const hint = kartHints.get(k.id) ?? -1;
      const i = nearestSample(track, hint, x, z);
      kartHints.set(k.id, i);
      const n = track.n;
      const a = (i + n - 2) % n;
      const b = (i + 2) % n;
      const grade = (track.py[b] - track.py[a]) / (4 * track.spacing);
      const along = Math.cos(h) * track.tx[i] + Math.sin(h) * track.tz[i];
      const speed = lerp(pk.speed ?? 0, k.speed ?? 0, alpha);
      const yawRate = k.yawRate ?? 0;
      mesh.rotation.y = -h;
      mesh.rotation.z = Math.atan(grade * along);
      const roll = Math.max(-0.07, Math.min(0.07, -speed * yawRate * 0.004));
      mesh.rotation.x += (roll - mesh.rotation.x) * Math.min(1, dt * 8);
      const ud = mesh.userData;
      if (ud.update) ud.update(k, dt);
      else {
        if (ud.wheels) for (const w of ud.wheels) w.rotation.z -= (speed * dt) / 0.28;
        const steer = lerp(pk.steer ?? 0, k.steer ?? 0, alpha);
        if (ud.frontWheels) for (const w of ud.frontWheels) w.rotation.y = -steer * 0.38;
        if (ud.driver) ud.driver.rotation.x = steer * 0.12;
      }
      // blob shadow (skip the player when the real shadow map is on); it stays on the ground
      // and shrinks while the kart is up in the air (parachute drop, hop, RAM jump)
      if (!(renderer.shadowMap.enabled && k.id === playerId) && bi < 16) {
        qt.setFromAxisAngle(up, -h);
        const gy = (k.resetTicks ?? 0) > 0 || k.onGround === false ? Math.min(y, track.py[i]) : y;
        const air = Math.min(1, Math.max(0, y + hop - gy) / 4);
        const bs = 1 - 0.55 * air;
        m4.compose(v3.set(x, gy + 0.03, z), qt, sc3.set(bs, 1, bs));
        blobs.setMatrixAt(bi++, m4);
      }
    }
    blobs.count = bi;
    blobs.instanceMatrix.needsUpdate = true;

    drawFallbacks(prev, cur, alpha, time, dt);

    const me = cur.karts[playerId];
    const pm = p.karts[playerId] || me;
    if (me && cameraMode !== 'free') updateCamera(me, pm, alpha, dt, cur);

    if (me?.finished && playerFinishAt >= 0 && time - playerFinishAt < 9 && time >= nextShowShell && world.fireworks?.launch) {
      nextShowShell = time + 0.45 + Math.random() * 0.4;
      const ah = me.heading + (Math.random() - 0.5) * 1.6 + orbit;
      const d = 55 + Math.random() * 30; // far enough that the bursts (~30 m up) are in frame
      _shell.set(me.x + Math.cos(ah) * d, (me.y ?? 0) - 1, me.z + Math.sin(ah) * d);
      world.fireworks.launch(_shell);
    }
    if (externalEvents) {
      world.update(time, camera, { ...cur, events: pendingWorldEvents.slice() });
      pendingWorldEvents.length = 0;
    } else world.update(time, camera, cur);
    if (skillFx?.sync) {
      try {
        skillFx.sync(p, cur, alpha, dt);
      } catch (err) {
        if (!skillFxErr) console.warn('[render] skills-fx sync failed', err);
        skillFxErr = true;
      }
    }
    // first person: the ghost blink after a RESET would flash the cockpit away; keep it drawn
    if (viewMode === 'helmet' && cameraMode !== 'orbit' && me && !me.finished) {
      const pm2 = kartMeshes.get(playerId);
      if (pm2) pm2.visible = true;
    }
    if (fx?.sync) fx.sync(cur, alpha, p, dt);
    else fx?.update?.(prev, cur, alpha, dt, { camera, playerId, kartMeshes, time });
    if (realism.mode === 'realistic') fx?.realFrame?.({ camera, speed01: frameInfo.speed01, boost01: frameInfo.boost01, dt, speed: me?.speed ?? 0 });
    // tags only in the race camera (the menu orbit shows the grid without labels)
    nameTags?.setVisible(cameraMode === 'chase');
    nameTags?.sync(cur, camera, playerId, dt);
    drawScene();
  }

  function setQuality(level) {
    if (!QUALITY[level]) return;
    quality = level;
    const Q = QUALITY[level];
    const real = realism?.mode === 'realistic';
    if (!real) {
      renderer.setPixelRatio(curRatio(level));
      if (renderer.shadowMap.enabled !== Q.shadow) {
        renderer.shadowMap.enabled = Q.shadow;
        scene.traverse((o) => {
          const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
          for (const m of mats) m.needsUpdate = true;
        });
      }
      scene.fog.near = Q.fogNear;
      scene.fog.far = Q.fogFar;
    }
    world.setQuality(level);
    // a theme may rebuild or re-outline meshes on a quality change: re-scan
    if (real) realism.refresh();
    ilod.dispose();
    ilod = createInstanceLod(lodOn ? world.root : null);
    for (const m of kartMeshes.values()) m.userData.setOutlines?.(level !== 'low' && !real);
    fx?.setQuality?.(level);
    skillFx?.setQuality?.(level);
    if (real) realism.onQuality(level);
    resize();
  }

  function dispose() {
    realism?.dispose();
    nameTags?.dispose();
    fx?.dispose?.();
    skillFx?.dispose?.();
    for (const m of kartMeshes.values()) {
      m.userData.dispose?.();
      scene.remove(m);
    }
    kartMeshes.clear();
    ilod.dispose();
    world.dispose();
    for (const g of Object.values(itemGeos)) g.dispose();
    for (const m of Object.values(itemMats)) m.dispose();
    shieldGeo.dispose();
    shieldMat.dispose();
    boxes.geometry.dispose();
    boxes.material.dispose();
    boxTex.dispose();
    blobs.geometry.dispose();
    blobs.material.dispose();
    blobTex.dispose();
    renderer.dispose();
  }

  const api = {
    setState,
    resize,
    setQuality,
    dispose,
    /** Debug/QA: switch the per-frame world culling (instance-lod.js) off/on for A/B checks. */
    setInstanceLod(on) {
      lodOn = !!on;
      ilod.dispose();
      ilod = createInstanceLod(lodOn ? world.root : null);
    },
    /** Optional: main.js may forward every tick's events (then cur.events is not read). */
    event(e) {
      externalEvents = true;
      onEvent(e);
    },
    /** New race: clear effects (skids, particles, item visuals) and snap the camera. */
    reset() {
      nameTags?.reset();
      fx?.reset?.();
      skillFx?.reset?.();
      kartSquash.clear();
      for (const m of kartMeshes.values()) {
        m.scale.set(1, 1, 1);
        m.visible = true;
      }
      pendingWorldEvents.length = 0;
      playerFinishAt = -1;
      camInit = false;
      helmInit = false;
      lastEventTick = -1;
    },
    /** 0..1 look-back swing of the chase camera (QA). */
    get lookBack() {
      return lookBlend;
    },
    /** 'chase' (default), 'orbit' (slow orbit around the player), 'free' (caller moves camera). */
    setCameraMode(mode) {
      cameraMode = mode;
      camInit = false;
    },
    /** View mode of the race camera: 'chase' (default) | 'close' | 'helmet' (render-only). */
    setViewMode(mode) {
      if (!VIEW_MODES.includes(mode) || mode === viewMode) return;
      const wasHelmet = viewMode === 'helmet';
      viewMode = mode;
      if (wasHelmet || mode === 'helmet') {
        camInit = false;
        helmInit = false;
      }
      if (mode !== 'helmet') {
        setHelmetLook(false);
        setNear(0.3);
      }
    },
    get viewMode() {
      return viewMode;
    },
    get quality() {
      return quality;
    },
    /** 'cartoon' (default) | 'realistic' (REALISM.md section 3). */
    get mode() {
      return realism.mode;
    },
    /**
     * Switch the graphics preset at runtime (no reload): swaps materials, lights, sky, post and
     * effects in place. Resolves when the procedural textures have been generated (the scene is
     * already drawable, textures stream in). Safe to call between races; call from menus.
     */
    setMode(m) {
      // karts are built per style (kart-model.js opts.mode): drop the pool, kartFor rebuilds it
      for (const [id, mesh] of kartMeshes) {
        scene.remove(mesh);
        realism.restoreKart(mesh);
        mesh.userData.dispose?.();
        kartMeshes.delete(id);
      }
      const p = realism.setMode(m);
      resize();
      return p;
    },
    /** Resolves when the current mode's textures are ready (cartoon: immediately). */
    get ready() {
      return realism.ready;
    },
    /** True while the half-float post chain (bloom, motion blur, ACES composite) draws the frame. */
    get postActive() {
      return realism.postActive;
    },
    setPostEnabled(on) {
      realism.setPostEnabled(on);
    },
    /** Auto quality governor (realistic): {enabled, step, applied(), down(), up()}. */
    get governor() {
      return realism.governor;
    },
    stats: () => {
      const rs = realism.stats();
      return { ...renderer.info.render, drawCalls: renderer.info.render.calls, ...world.stats(), comic: fx?.comic?.activeCount?.() ?? 0, instanceLod: ilod.stats(), mode: realism.mode, governorStep: rs.governorStep, frameMs: rs.frameMs, realism: rs };
    },
    /** Debug/QA: the effects layer (fx.js) when present. */
    get fx() {
      return fx;
    },
    /** Debug/QA: the hero skill effects layer (skills-fx.js) when present. */
    get skillFx() {
      return skillFx;
    },
    scene,
    camera,
    renderer,
    world,
  };
  if (wantReal) {
    realism.setMode('realistic');
    resize();
  }
  return api;
}
