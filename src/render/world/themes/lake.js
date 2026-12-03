// Lake Forest theme (cartoon restyle, ART.md sections 1, 7, 8): candy sky + fluffy clouds,
// saturated painted grass, lollipop / cone / puffy trees that sway, chunky rocks, toon lake
// with foam rings and sparkles, a waterfall, big gumdrop mountains, red-white kerbs, bright
// tyre stacks, inflatable arches, flags, bunting and balloons, grandstands with a bobbing
// critter crowd, cheering animals, a windmill and fireworks over the start/finish arch.
//
// THEME CONTRACT (ART.md section 10):
//   buildTheme(scene, track, quality, {anisotropy}) -> {
//     update(dt, snapshot, camera?)   // dt in seconds; snapshot may be null
//     dispose()
//     // extras used by world/index.js + render/index.js:
//     root, heightAt(x, z), heightfield, setQuality(level), sky, sunDir, fogColor, lighting,
//     forest, fireworks, stats()
//   }
import * as THREE from 'three';
import { KERB_WIDTH } from '../../../sim/track.js';
import { themePalette, makeToonMaterial, addOutline, removeOutline } from '../../toon.js';
import { buildSky, SKY, SUNNY_SKY } from '../sky.js';
import { buildClouds } from '../clouds.js';
import { buildHeightfield, buildTerrainMesh } from '../terrain.js';
import { asphaltTexture, kerbTexture, grassTexture } from '../textures.js';
import { buildRoad, smoothCurvature, outerLimits } from '../road.js';
import { createWaterMaterial, buildWaterGeometry } from '../water.js';
import { buildMountains } from '../mountains.js';
import { createForest, createRocks } from '../trees.js';
import { buildBarriers } from '../barriers.js';
import { createBoardBuilder, buildBanners } from '../banners.js';
import { buildBridges } from '../bridge.js';
import { buildGantry, buildPaddock, buildStand } from '../gantry.js';
import { GeoBuilder } from '../builder.js';
import { worldTime, worldHype } from '../toonfx.js';
import { createPlacer } from '../placement.js';
import { buildLakeProps } from '../props.js';
import { createFireworks } from '../fireworks.js';
import { buildCrazyKart } from '../crazykart.js';

export const THEME_ID = 'lake';

const OUTLINE = { low: 0, medium: 0.06, high: 0.07 };

/** Extra grandstands: one on the outside of the summit hairpin, one before the bridge. */
function extraStands(track, structure, placer, heightAt) {
  const seats = [];
  const want = [0.47, 0.76, 0.3];
  let built = 0;
  for (const u of want) {
    if (built >= 2) break;
    for (const side of [-1, 1]) {
      const s = u * track.length;
      const sp = placer.beside(s, side, 2.2, 9);
      if (!sp) continue;
      // both ends must be clear too
      const L = 16;
      const ok = [-1, 1].every((e) => placer.clearAt(sp.x + sp.tx * e * (L / 2), sp.z + sp.tz * e * (L / 2), 3, 0.2));
      if (!ok) continue;
      const y = Math.max(sp.roadY, heightAt(sp.x, sp.z)) - 0.2;
      // front edge centred at the spot, (nx, nz) pointing away from the road
      seats.push(...buildStand(structure, { x: sp.x, z: sp.z, y, tx: sp.tx, tz: sp.tz, nx: -sp.fx, nz: -sp.fz, L, steps: 4, roofColor: built ? '#38b6ff' : '#a66cff' }));
      placer.reserve(sp.x - sp.fx * 3, sp.z - sp.fz * 3, 11);
      built++;
      break;
    }
  }
  return seats;
}

export function buildTheme(scene, track, quality = 'medium', { anisotropy = 4 } = {}) {
  const P = themePalette('lake');
  const root = new THREE.Group();
  root.name = 'world-lake';
  scene.add(root);

  const sky = buildSky({ palette: SUNNY_SKY }); // Crazy Kart sunny day (cartoon; realistic swaps its own sky in)
  root.add(sky);
  const clouds = buildClouds(track);
  root.add(clouds.group);

  const hf = buildHeightfield(track, { step: quality === 'low' ? 8 : quality === 'medium' ? 6 : 5 });
  const heightAt = hf.heightAt;

  const grassMap = grassTexture(anisotropy);
  const terrain = buildTerrainMesh(track, hf, { grassMap, forestZones: track.scenery?.trees || [] });
  root.add(terrain);

  const curvS = smoothCurvature(track);
  const limits = outerLimits(track, curvS, (i) => track.pw[i] + KERB_WIDTH + track.pr[i] + 2.5);
  const kerbMap = kerbTexture(anisotropy);
  const road = buildRoad(track, { asphaltMap: asphaltTexture(anisotropy), kerbMap, grassMap, curvS, limits });
  root.add(road);

  const waterMat = createWaterMaterial({ sunDir: SKY.sunDir, theme: 'lake' });
  const water = new THREE.Mesh(buildWaterGeometry(track), waterMat);
  water.name = 'water';
  root.add(water);

  const mountains = buildMountains(track, heightAt);
  root.add(mountains);

  const barriers = buildBarriers(track, { curvS, limits, quality });
  root.add(barriers);

  const placer = createPlacer(track, heightAt);

  // static vertex-coloured structures share one toon mesh (+1 outline): banner frames,
  // bridge, gantry, paddock, grandstands
  const boards = createBoardBuilder();
  const structure = buildBanners(track, boards, heightAt, limits);
  buildBridges(track, heightAt, structure);
  const gantry = buildGantry(track, structure, boards);
  root.add(gantry.lamps);
  const seats = [...(buildPaddock(track, structure, boards) || [])];
  const pad = track.scenery?.paddock;
  if (pad) placer.reserve(pad.x, pad.z, Math.max(pad.w, pad.d) * 0.6);
  seats.push(...extraStands(track, structure, placer, heightAt));
  const structMat = makeToonMaterial({ vertexColors: true, rim: 0.3, shared: false, name: 'structures' });
  const structMesh = new THREE.Mesh(structure.build(), structMat);
  structMesh.name = 'structures';
  structMesh.receiveShadow = true;
  root.add(structMesh);
  const boardMesh = boards.build();
  boardMesh.userData.noOutline = true;
  root.add(boardMesh);

  // lively props (arches, flags, balloons, animals, windmill, waterfall, crowd, flowers)
  const props = buildLakeProps(track, heightAt, placer, { quality, seats, naturalHeight: hf.natural });
  root.add(props.group);

  // Crazy Kart trackside (cartoon only; realism.js detaches it in the realistic preset).
  // Built before the forest so trees keep clear of the cones, bales, flags and crowd blobs.
  const crazy = buildCrazyKart(track, heightAt, { theme: 'lake', quality, placer, curvS, kerbMap, reserve: seats.map((st) => ({ x: st.x, z: st.z, r: 1.6 })) });
  root.add(crazy.group);

  const forest = createForest(track, heightAt, quality, { exclude: placer.reserved });
  root.add(forest.group);
  const rocks = createRocks(track, heightAt, forest.trees, { outline: OUTLINE[quality] ? 0.05 : 0 });
  root.add(rocks);

  // outlines on the big static meshes (none on low)
  const applyOutlines = (level) => {
    removeOutline(structMesh);
    if (OUTLINE[level]) addOutline(structMesh, { thickness: OUTLINE[level] });
    for (const m of barriers.children) for (const c of [...m.children]) if (c.userData.isOutline) m.remove(c);
    if (level !== 'low') barriers.userData.outline?.(0.035); // same ink on every track (medium too)
  };
  applyOutlines(quality);

  // fireworks over the start/finish gantry
  const c0 = track.sampleAt(0);
  const fireworks = createFireworks(root, { origin: new THREE.Vector3(c0.x, c0.y + 6, c0.z) });
  fireworks.setQuality(quality);

  let time = 0;
  let lastTick = -1;
  let lastPhase = '';
  let finishSeen = false;

  function update(dt, snap, camera) {
    time += dt;
    worldTime.value = time;
    waterMat.uniforms.uTime.value = time;
    if (camera) {
      sky.position.copy(camera.position);
      forest.update(camera);
    }
    clouds.update(time);
    props.update(time);
    gantry.update(snap);
    if (snap) {
      if (snap.tick < lastTick) {
        // a new race started
        fireworks.clear();
        finishSeen = false;
        lastPhase = '';
      }
      lastTick = snap.tick;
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
      const hypeTarget = snap.phase === 'countdown' ? 1.5 : anyFinished ? 1.9 : 1;
      worldHype.value += (hypeTarget - worldHype.value) * Math.min(1, dt * 2);
    }
    fireworks.update(dt);
  }

  function setQuality(level) {
    forest.setQuality(level);
    props.setQuality(level);
    crazy.setQuality(level);
    fireworks.setQuality(level);
    applyOutlines(level);
  }

  function dispose() {
    fireworks.dispose();
    root.traverse((o) => {
      if (o.geometry && !o.userData.isOutline) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        if (m.userData?.shared) continue; // toon.js caches: never dispose
        for (const k of ['map', 'emissiveMap']) if (m[k] && !m[k].userData?.shared) m[k].dispose?.();
        m.dispose();
      }
    });
    scene.remove(root);
  }

  return {
    id: THEME_ID,
    root,
    heightAt,
    heightfield: hf,
    update,
    setQuality,
    dispose,
    sky,
    sunDir: SKY.sunDir.clone(),
    fogColor: new THREE.Color(SUNNY_SKY.fog), // cartoon only: realistic sets its own fog colour
    background: new THREE.Color(P.fog),
    lighting: {
      hemiSky: P.ambientSky,
      hemiGround: P.ambientGround,
      // warm, high-key Crazy Kart sunshine (cartoon only; realistic sets its own lights)
      hemiIntensity: 1.35,
      sunColor: '#ffe7b0',
      sunIntensity: 2.6,
      toneMapping: 'neutral',
      exposure: 1.0,
    },
    forest,
    fireworks,
    cartoonExtras: crazy.group,
    stats: () => ({
      crazyKart: crazy.stats(),
      trees: forest.count,
      visibleTrees: forest.stats(),
      barriers: barriers.userData.counts,
      rocks: rocks.count,
      props: props.stats(),
      fireworks: fireworks.active,
    }),
  };
}
