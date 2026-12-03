// Moon Base theme (ART.md sections 1, 7, 8): grey-violet cartoon regolith with craters
// (bowls + rims in the terrain, painted decals for the small ones), the Earth and twinkling
// stars in a deep indigo sky, a glass dome the road tunnels through (glowing space garden,
// astronaut gallery behind glass), little glowing domes and habs, radar dishes that turn,
// antenna masts and landing pads with blinking lights, a big infield rocket, background
// rockets that launch in a loop, astronaut-animal spectators in bubble helmets doing slow
// low-gravity hops, floaty dust (ambient motes + kart dust puffs that hang and fall slowly),
// glowing posts and cat's-eye studs marking the track edges, fireworks at the finish.
//
// THEME CONTRACT (ART.md section 10, same shape as themes/lake.js):
//   buildTheme(scene, track, quality, {anisotropy}) -> {
//     update(dt, snapshot, camera?), dispose(),
//     root, heightAt(x, z), heightfield, setQuality(level), sky, sunDir, fogColor,
//     background, lighting, fireworks, stats()
//   }
//   root.userData.debug.warp(seconds) fast-forwards the theme clock (dev/world.html ?t=).
import * as THREE from 'three';
import { KERB_WIDTH } from '../../../sim/track.js';
import { themePalette, addOutline, removeOutline, makeToonMaterial } from '../../toon.js';
import { smoothCurvature, outerLimits } from '../road.js';
import { createBoardBuilder, buildBanners } from '../banners.js';
import { buildGantry, buildPaddock } from '../gantry.js';
import { worldTime, worldHype } from '../toonfx.js';
import { createFireworks } from '../fireworks.js';
import { buildMoonSky } from './moon/sky.js';
import { moonCraters, buildMoonHeightfield, buildMoonTerrainMesh, regolithTexture, buildCraterDecals, buildTyreTracks, decalGroundFn } from './moon/terrain.js';
import { buildMoonRoad, buildMoonBarriers } from './moon/road.js';
import { planMoonSite, buildMoonProps, buildMoonRocks, buildLaunches } from './moon/props.js';
import { createLights, createPuffs, createDust } from './moon/fx.js';
import { buildCrazyKart } from '../crazykart.js';

export const THEME_ID = 'moon';

const OUTLINE = { low: 0, medium: 0.06, high: 0.07 };
const DUST = { low: 160, medium: 320, high: 520 };
const PUFFS = { low: 220, medium: 420, high: 640 };
const DECALS = { low: 140, medium: 280, high: 380 };
const DUST_COLORS = ['#e4dff5', '#d6d0ea', '#f1ecff'];

export function buildTheme(scene, track, quality = 'medium', { anisotropy = 4 } = {}) {
  const P = themePalette('moon');
  const root = new THREE.Group();
  root.name = 'world-moon';
  scene.add(root);
  // key light high and to the left of the start straight (toon ramps want one strong key)
  const sunDir = new THREE.Vector3(0.28, 0.78, -0.56).normalize();

  const sky = buildMoonSky({ sunDir, earth: track.scenery?.earth });
  root.add(sky.group);

  // layout first (pads and domes need flat ground), then the ground itself
  const site = planMoonSite(track);
  const { craters, decals } = moonCraters(track, site.flats);
  const hf = buildMoonHeightfield(track, { step: quality === 'low' ? 8 : quality === 'medium' ? 6 : 5, craters, flats: site.flats });
  const heightAt = hf.heightAt;
  const regolithMap = regolithTexture(anisotropy);
  const terrain = buildMoonTerrainMesh(track, hf, { map: regolithMap, sunDir });
  root.add(terrain);
  const groundAt = decalGroundFn(track, heightAt); // terrain or the verge strip on top of it
  const decalMesh = buildCraterDecals(decals, groundAt, { count: DECALS[quality] ?? DECALS.medium });
  root.add(decalMesh);
  // rover tyre tracks wandering over the regolith next to the circuit
  root.add(buildTyreTracks(track, groundAt, { count: quality === 'low' ? 14 : quality === 'medium' ? 26 : 36, flats: site.flats }));

  const curvS = smoothCurvature(track);
  const limits = outerLimits(track, curvS, (i) => track.pw[i] + KERB_WIDTH + track.pr[i] + 2.5);
  const road = buildMoonRoad(track, { regolithMap, curvS, limits, aniso: anisotropy });
  root.add(road);

  // props first: they know which samples are inside the dome tunnel (own walls there)
  const boards = createBoardBuilder();
  const structure = buildBanners(track, boards, heightAt, limits);
  const gantry = buildGantry(track, structure, boards);
  root.add(gantry.lamps);
  const seats = [...(buildPaddock(track, structure, boards) || [])];
  const structMat = makeToonMaterial({ vertexColors: true, rim: 0.3, shared: false, name: 'structures' });
  const structMesh = new THREE.Mesh(structure.build(), structMat);
  structMesh.name = 'structures';
  root.add(structMesh);
  const boardMesh = boards.build();
  boardMesh.userData.noOutline = true;
  boardMesh.material.emissiveIntensity = 0.55; // readable in the dark
  root.add(boardMesh);

  const props = buildMoonProps(track, heightAt, site, { quality, seats });
  root.add(props.group);
  const barriers = buildMoonBarriers(track, { curvS, limits, quality, skip: props.tunnel?.skip || (() => false) });
  root.add(barriers.group);
  const rocks = buildMoonRocks(track, heightAt, site, { quality, outline: OUTLINE[quality] ? 0.05 : 0 });
  root.add(rocks);

  const puffs = createPuffs(PUFFS.high);
  puffs.setBudget(PUFFS[quality] ?? PUFFS.medium);
  root.add(puffs.points);
  const lightList = [...barriers.lights, ...props.lights];
  const launches = buildLaunches(track, heightAt, site, puffs, lightList, { outline: OUTLINE[quality] ? 0.08 : 0 });
  root.add(launches.group);
  // Crazy Kart trackside (cartoon only; realism.js detaches it in the realistic preset)
  const crazy = buildCrazyKart(track, heightAt, { theme: 'moon', quality, curvS, reserve: [...site.flats.map((f) => ({ x: f.x, z: f.z, r: f.r + 2 })), ...seats.map((st) => ({ x: st.x, z: st.z, r: 1.6 }))] });
  root.add(crazy.group);

  const lights = createLights(lightList);
  root.add(lights.points);
  const dust = createDust(DUST.high);
  dust.setCount(DUST[quality] ?? DUST.medium);
  root.add(dust.points);

  const applyOutlines = (level) => {
    removeOutline(structMesh);
    if (OUTLINE[level]) addOutline(structMesh, { thickness: OUTLINE[level] });
    props.setOutline(OUTLINE[level] ? 0.05 : 0, level === 'high' ? 0.022 : 0);
    for (const m of barriers.group.children) for (const c of [...m.children]) if (c.userData.isOutline) m.remove(c);
    if (level !== 'low') barriers.group.userData.outline?.(0.035);
  };
  applyOutlines(quality);

  const c0 = track.sampleAt(0);
  const fireworks = createFireworks(root, { origin: new THREE.Vector3(c0.x, c0.y + 6, c0.z) });
  fireworks.setQuality(quality);

  let time = 0;
  let lastTick = -1;
  let lastPhase = '';
  let finishSeen = false;
  let dustAcc = 0;
  let level = quality;
  const kartPrev = new Map();

  /** Floaty dust puffs behind fast karts near the camera (low-gravity look only). */
  function kartDust(dt, snap, camera) {
    if (!snap?.karts || dt <= 0) return;
    dustAcc += dt;
    const every = level === 'low' ? 0.12 : 0.07;
    if (dustAcc < every) return;
    dustAcc = 0;
    for (const k of snap.karts) {
      const prev = kartPrev.get(k.id);
      kartPrev.set(k.id, { x: k.x, z: k.z });
      if (!prev || (k.speed ?? 0) < 9) continue;
      if (camera && camera.position.distanceToSquared(new THREE.Vector3(k.x, k.y ?? 0, k.z)) > 90 * 90) continue;
      const hx = Math.cos(k.heading);
      const hz = Math.sin(k.heading);
      const off = track.nearestSample(-1, k.x, k.z);
      const lat = Math.abs((k.x - track.px[off]) * track.nx[off] + (k.z - track.pz[off]) * track.nz[off]);
      const offRoad = lat > track.pw[off] + 0.3;
      // on the road the regolith is swept: no puffs (they read as grey blobs right in front of
      // the chase camera); off road a short floaty plume, smaller for the player's own kart
      const n = offRoad ? 2 : 0;
      const mine = !!k.isPlayer;
      for (let j = 0; j < n; j++) {
        for (const side of [-1, 1]) {
          const x = k.x - hx * 1.0 - hz * 0.6 * side;
          const z = k.z - hz * 1.0 + hx * 0.6 * side;
          const sp = (k.speed ?? 10) * 0.08;
          puffs.emit(x, (k.y ?? 0) + 0.15, z, -hx * sp + (Math.random() - 0.5) * 0.8, 0.8 + Math.random() * (offRoad ? 1.8 : 0.8), -hz * sp + (Math.random() - 0.5) * 0.8,
            DUST_COLORS[Math.floor(Math.random() * 3)], mine ? 0.5 : 0.7, mine ? 1.4 : 2.2, { gravity: -0.9, growth: 1.8, alpha: mine ? 0.45 : 0.6 });
        }
      }
    }
  }

  function update(dt, snap, camera) {
    time += dt;
    worldTime.value = time;
    sky.update(time, camera);
    lights.update(time);
    dust.update(time, camera);
    launches.update(time, dt);
    gantry.update(snap);
    if (snap) {
      if (snap.tick < lastTick) {
        fireworks.clear();
        puffs.clear();
        finishSeen = false;
        lastPhase = '';
        kartPrev.clear();
      }
      lastTick = snap.tick;
      kartDust(dt, snap, camera);
      const anyFinished = snap.phase === 'finished' || (snap.karts || []).some((k) => k.finished);
      if (anyFinished && !finishSeen) {
        finishSeen = true;
        fireworks.start(16);
      }
      for (const e of snap.events || []) if (e.type === 'finish') fireworks.start(10);
      if (snap.phase === 'finished') fireworks.start(3);
      if (lastPhase === 'countdown' && snap.phase === 'racing') {
        fireworks.launch();
        fireworks.launch();
      }
      lastPhase = snap.phase;
      const hypeTarget = snap.phase === 'countdown' ? 1.4 : anyFinished ? 1.8 : 1;
      worldHype.value += (hypeTarget - worldHype.value) * Math.min(1, dt * 2);
    }
    puffs.update(dt);
    fireworks.update(dt);
  }

  function setQuality(lv) {
    level = lv;
    applyOutlines(lv);
    fireworks.setQuality(lv);
    crazy.setQuality(lv);
    dust.setCount(DUST[lv] ?? DUST.medium);
    puffs.setBudget(PUFFS[lv] ?? PUFFS.medium);
  }

  function dispose() {
    fireworks.dispose();
    root.traverse((o) => {
      if (o.geometry && !o.userData.isOutline) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        if (m.userData?.shared) continue;
        for (const k of ['map', 'emissiveMap']) if (m[k] && !m[k].userData?.shared) m[k].dispose?.();
        if (m.uniforms?.uMap?.value?.dispose) m.uniforms.uMap.value.dispose();
        m.dispose();
      }
    });
    scene.remove(root);
  }

  root.userData.debug = {
    warp(seconds) {
      // fast-forward the clock (rocket cycles, sky); no physics, safe at any time
      time += Math.max(0, Number(seconds) || 0);
    },
  };

  return {
    id: THEME_ID,
    root,
    heightAt,
    heightfield: hf,
    update,
    setQuality,
    dispose,
    sky: sky.sky,
    sunDir: sunDir.clone(),
    fogColor: new THREE.Color(P.fog),
    background: new THREE.Color(P.skyTop),
    lighting: {
      hemiSky: P.ambientSky,
      hemiGround: P.ambientGround,
      // a touch brighter for the Crazy Kart look (cartoon only; realistic sets its own lights)
      hemiIntensity: 1.35,
      sunColor: P.sun,
      sunIntensity: 2.9,
      toneMapping: 'neutral',
      exposure: 1.08,
    },
    fireworks,
    cartoonExtras: crazy.group,
    stats: () => ({
      crazyKart: crazy.stats(),
      rocks: rocks.count,
      craters: craters.length,
      decals: Math.min(decals.length, DECALS[level] ?? DECALS.medium),
      crowd: props.crowd,
      lights: lights.count,
      barriers: barriers.counts,
      launches: launches.launches,
      puffs: puffs.active,
      fireworks: fireworks.active,
    }),
  };
}
