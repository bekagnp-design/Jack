// World assembly for a built track (Lake Forest first): sky, terrain, water, mountains,
// road + kerbs + verge + markings, barriers, banners, bridge, gantry, paddock, forest, rocks.
//
// buildWorld(scene, track, {quality, anisotropy}) -> {
//   heightAt(x, z),          // terrain height (render helper; NOT the sim height)
//   update(time, camera, snapshot?), setQuality(level), dispose(), sky, sunDir, fogColor,
//   stats() -> object counts for debugging
// }
import * as THREE from 'three';
import { KERB_WIDTH } from '../../sim/track.js';
import { buildSky, SKY } from './sky.js';
import { buildHeightfield, buildTerrainMesh } from './terrain.js';
import { asphaltTexture, kerbTexture, grassTexture } from './textures.js';
import { buildRoad, smoothCurvature, outerLimits } from './road.js';
import { createWaterMaterial, buildWaterGeometry } from './water.js';
import { buildMountains } from './mountains.js';
import { createForest, createRocks } from './trees.js';
import { buildBarriers } from './barriers.js';
import { createBoardBuilder, buildBanners } from './banners.js';
import { buildBridges } from './bridge.js';
import { buildGantry, buildPaddock } from './gantry.js';
import { GeoBuilder } from './builder.js';

export { SKY };

export function buildWorld(scene, track, { quality = 'medium', anisotropy = 4 } = {}) {
  const root = new THREE.Group();
  root.name = 'world';
  scene.add(root);

  const sky = buildSky();
  root.add(sky);

  const hf = buildHeightfield(track, { step: quality === 'low' ? 8 : quality === 'medium' ? 6 : 5 });
  const heightAt = hf.heightAt;

  const grassMap = grassTexture(anisotropy);
  const terrain = buildTerrainMesh(track, hf, { grassMap, forestZones: track.scenery?.trees || [] });
  root.add(terrain);

  const curvS = smoothCurvature(track);
  const limits = outerLimits(track, curvS, (i) => track.pw[i] + KERB_WIDTH + track.pr[i] + 2.5);
  // verge stops at the bridge deck (the bridge builds its own walkway)
  const road = buildRoad(track, { asphaltMap: asphaltTexture(anisotropy), kerbMap: kerbTexture(anisotropy), grassMap, curvS, limits });
  root.add(road);

  const waterMat = createWaterMaterial({ sunDir: SKY.sunDir, skyColor: '#a9c8de' });
  const water = new THREE.Mesh(buildWaterGeometry(track), waterMat);
  water.name = 'water';
  root.add(water);

  const mountains = buildMountains(track, heightAt);
  root.add(mountains);

  const barriers = buildBarriers(track, { curvS, limits });
  root.add(barriers);

  // static vertex-coloured structures share one mesh: banner frames, bridge, gantry, paddock
  const boards = createBoardBuilder();
  const structure = buildBanners(track, boards, heightAt, limits);
  buildBridges(track, heightAt, structure);
  const gantry = buildGantry(track, structure, boards);
  root.add(gantry.lamps);
  const crowd = buildPaddock(track, structure, boards);
  if (crowd) root.add(crowd);
  const structMesh = new THREE.Mesh(structure.build(), new THREE.MeshLambertMaterial({ vertexColors: true }));
  structMesh.name = 'structures';
  structMesh.receiveShadow = true;
  root.add(structMesh);
  root.add(boards.build());

  const forest = createForest(track, heightAt, quality);
  root.add(forest.group);
  const rocks = createRocks(track, heightAt, forest.trees);
  root.add(rocks);

  function update(time, camera, snap) {
    waterMat.uniforms.uTime.value = time;
    sky.position.copy(camera.position);
    forest.update(camera);
    gantry.update(snap);
  }

  function setQuality(level) {
    forest.setQuality(level);
  }

  function dispose() {
    root.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        for (const k of ['map', 'emissiveMap']) m[k]?.dispose?.();
        m.dispose();
      }
    });
    scene.remove(root);
  }

  return {
    root,
    heightAt,
    heightfield: hf,
    update,
    setQuality,
    dispose,
    sky,
    sunDir: SKY.sunDir.clone(),
    fogColor: new THREE.Color(SKY.horizon),
    forest,
    stats: () => ({ trees: forest.count, visibleTrees: forest.stats(), barriers: barriers.userData.counts, rocks: rocks.count }),
  };
}

export { GeoBuilder };
