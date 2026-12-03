// Crypto City Night theme (ART.md sections 1, 7, 8): a neon downtown at night.
//   sky        violet night gradient, twinkling stars, a big cartoon moon, pink city glow
//   ground     dark plaza tiles; wet violet asphalt with yellow lane dashes; pink/cyan kerbs on
//              the corners; raised tiled sidewalks; solid ramps and the figure-of-eight overpass
//              (deck, neon fascia, piers outside the boulevard run-off, abutments)
//   wet look   no SSR / planar reflection: additive decals on the road, light pools under the
//              coin lamps and reflection streaks that stretch towards the camera under every
//              neon sign, tower, lamp and billboard
//   buildings  instanced towers with a procedural lit-window shader (one draw call per shape),
//              neon crowns / corner strips / roof outlines / blinking beacons, a far skyline ring,
//              a landmark tower with a giant spinning coin
//   lively     flickering neon signs (HODL!, GM, WAGMI, TO THE MOON, parody coins + icons),
//              animated candlestick-chart billboards, LED ticker tapes, patrol drones with nav
//              lights, a drone light show morphing between shapes, sweeping searchlights, a blimp
//              with a ticker, crowds behind the barriers, on the grandstand and rooftop parties,
//              fireworks over the start/finish gantry
//
// THEME CONTRACT (ART.md section 10, same shape as themes/lake.js):
//   buildTheme(scene, track, quality, {anisotropy}) -> {update(dt, snapshot, camera?), dispose(),
//     root, heightAt, setQuality, sky, sunDir, fogColor, background, lighting, fireworks, stats}
import * as THREE from 'three';
import { KERB_WIDTH } from '../../../sim/track.js';
import { themePalette, makeToonMaterial, addOutline, removeOutline } from '../../toon.js';
import { smoothCurvature } from '../road.js';
import { createBoardBuilder, buildBanners } from '../banners.js';
import { buildGantry, buildPaddock } from '../gantry.js';
import { createPlacer } from '../placement.js';
import { createFireworks } from '../fireworks.js';
import { buildCrazyKart } from '../crazykart.js';
import { buildCrowd } from '../props.js';
import { worldTime, worldHype } from '../toonfx.js';
import { hex } from '../builder.js';
import {
  uTime, createNeonMaterial, createSignMaterial, createGlowMaterial, createChartMaterial, createTapeMaterial, createNightSky,
} from './city/materials.js';
import { wetAsphaltTexture, cityKerbTexture, pavementTexture, signAtlas, tapeTexture } from './city/textures.js';
import { NeonBuilder, GlowBuilder, SignBuilder, ScreenBuilder } from './city/builders.js';
import { cityLimits, buildCityRoad, buildElevated, cityHeightAt, CURB_H } from './city/road.js';
import { buildCityBuildings } from './city/buildings.js';
import {
  buildCityBarriers, buildLamps, crowdSeats, buildDrones, buildLightShow, buildSearchlights, buildBlimp, buildSpinCoin, buildStreetBoards,
} from './city/props.js';

export const THEME_ID = 'city';

const INK_CITY = 0x0b0326;
const OUTLINE = { low: 0, medium: 0.06, high: 0.07 };
const GROUND_Y = -0.06;

/** Axis-aligned rectangle covering the paddock (pit building + grandstand), for building placement. */
function paddockRect(track) {
  const pad = track.scenery?.paddock;
  if (!pad) return null;
  const i = track.nearestSample(-1, pad.x, pad.z);
  const wl = track.pw[i] + KERB_WIDTH + track.pr[i];
  const pts = [];
  for (const a of [-pad.w / 2 - 3, pad.w / 2 + 3]) {
    for (const lat of [-(wl + 2 + Math.max(8, pad.d) + 2), wl + 2 + 9]) {
      const lat2 = ((pad.x - track.px[i]) * track.nx[i] + (pad.z - track.pz[i]) * track.nz[i] < 0 ? 1 : -1) * lat;
      pts.push([track.px[i] + track.tx[i] * a - track.nx[i] * lat2, track.pz[i] + track.tz[i] * a - track.nz[i] * lat2]);
    }
  }
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs), i, side: (pad.x - track.px[i]) * track.nx[i] + (pad.z - track.pz[i]) * track.nz[i] < 0 ? -1 : 1 };
}

export function buildTheme(scene, track, quality = 'medium', { anisotropy = 4 } = {}) {
  const P = themePalette('city');
  const sc = track.scenery || {};
  const root = new THREE.Group();
  root.name = 'world-city';
  scene.add(root);
  const low = quality === 'low';

  // moonlight: high, to the side of the chase camera on the boulevard (toon ramps need one key)
  const moonDir = new THREE.Vector3(0.38, 0.72, 0.58).normalize();
  const sky = createNightSky({ top: P.skyTop, horizon: P.skyHorizon, moonDir: new THREE.Vector3(0.55, 0.42, 0.72) });
  root.add(sky);

  // ground plane (plazas between the blocks)
  const b = sc.bounds || { minX: -320, maxX: 280, minZ: -300, maxZ: 230 };
  const gcx = (b.minX + b.maxX) / 2;
  const gcz = (b.minZ + b.maxZ) / 2;
  const plazaMap = pavementTexture(anisotropy, { big: true, seed: 11 });
  const groundGeo = new THREE.PlaneGeometry(1500, 1500, 1, 1).rotateX(-Math.PI / 2).translate(gcx, GROUND_Y, gcz);
  {
    const p = groundGeo.getAttribute('position');
    const uv = groundGeo.getAttribute('uv');
    for (let k = 0; k < p.count; k++) uv.setXY(k, p.getX(k) / 8, p.getZ(k) / 8);
  }
  const ground = new THREE.Mesh(groundGeo, makeToonMaterial({ map: plazaMap, color: '#4a3c78', rim: 0, shared: false, name: 'city-ground' }));
  ground.name = 'ground';
  ground.receiveShadow = true;
  root.add(ground);

  const heightAt = cityHeightAt(track, GROUND_Y);
  const curvS = smoothCurvature(track);
  const limits = cityLimits(track, curvS, (i) => track.pw[i] + KERB_WIDTH + track.pr[i] + 2.5);
  const road = buildCityRoad(track, {
    asphaltMap: wetAsphaltTexture(anisotropy),
    kerbMap: cityKerbTexture(anisotropy),
    paveMap: pavementTexture(anisotropy, { seed: 3 }),
    curvS,
    limits,
  });
  root.add(road);

  const placer = createPlacer(track, heightAt);
  const atlas = signAtlas();
  const nb = new NeonBuilder();
  const glow = new GlowBuilder();
  const signs = new SignBuilder(atlas);
  const charts = new ScreenBuilder('aSeed');
  const tape = new ScreenBuilder('aSpeed');

  // structures: banner frames, ramps + overpass, gantry, paddock, lamp poles, billboard frames
  const boards = createBoardBuilder();
  const structure = buildBanners(track, boards, heightAt, limits);
  buildElevated(track, limits, structure, nb, GROUND_Y - 0.1);
  const gantry = buildGantry(track, structure, boards);
  root.add(gantry.lamps);
  const standSeats = [...(buildPaddock(track, structure, boards) || [])];
  const padRect = paddockRect(track);
  const pad = sc.paddock;
  if (pad) placer.reserve(pad.x, pad.z, Math.max(pad.w, pad.d) * 0.6);

  // gantry dressing: neon GM + BURN & EARN over the start line, streaks under it
  {
    const c0 = track.sampleAt(0);
    const fx = -c0.tx;
    const fz = -c0.tz;
    signs.add(atlas.text('GM'), c0.x + fx * 0.6, c0.y + 9.0, c0.z + fz * 0.6, fx, fz, 2.4, { phase: 0.3, mode: 2 });
    for (const s of [-1, 1]) {
      const col = new THREE.Color(s < 0 ? P.neonPink : P.neonCyan).multiplyScalar(0.6);
      glow.add(c0.x + c0.nx * 4 * s - c0.tx * 6, c0.y + 0.04, c0.z + c0.nz * 4 * s - c0.tz * 6, [col.r, col.g, col.b], 18, 1.4, 0, s);
    }
  }

  // overpass signs (seen head-on from the boulevard)
  for (const br of track.bridges || []) {
    const n = track.n;
    const mid = (br.i0 + (((br.i1 - br.i0 + n) % n) >> 1)) % n;
    const wl = Math.max(limits[0][mid], limits[1][mid]);
    const y = track.py[mid];
    for (const s of [-1, 1]) {
      const fx = track.nx[mid] * s;
      const fz = track.nz[mid] * s;
      const x = track.px[mid] + fx * (wl + 0.45);
      const z = track.pz[mid] + fz * (wl + 0.45);
      structure.box(x - fx * 0.12, y + 1.55, z - fz * 0.12, Math.atan2(track.tz[mid], track.tx[mid]), 6.6, 0.95, 0.1, { top: hex('#1b1030'), side: hex('#1b1030') });
      signs.add(atlas.text(s < 0 ? 'MOON' : 'WAGMI'), x, y + 1.55, z, fx, fz, 1.7, { w: 12.6, phase: s, mode: s < 0 ? 0 : 1 });
      const ui = track.nearestSample(-1, x + fx * 14, z + fz * 14);
      if (!track.bridge[ui] && track.py[ui] < 1) {
        const col = new THREE.Color(s < 0 ? '#b48cff' : P.neonCyan).multiplyScalar(0.8);
        for (const lat of [-3, 0, 3]) glow.add(x + fx * 4 + track.nx[ui] * lat, track.py[ui] + 0.04, z + fz * 4 + track.nz[ui] * lat, [col.r, col.g, col.b], 22, 1.3, 0, lat);
      }
    }
  }

  // candlestick billboards beside the track (before the buildings, which keep clear of them)
  const streetBoards = buildStreetBoards(track, { placer, structure, charts, nb, glow });

  // buildings, signs, tapes
  const city = buildCityBuildings(track, {
    placer, structure, nb, signs, glow, tape, atlas, quality, groundY: GROUND_Y,
    reserved: [...(padRect ? [padRect] : []), ...streetBoards.map((sb) => sb.rect)],
  });
  root.add(city.group);

  // rooftop chart billboards
  for (const rb of city.rooftopBoards) {
    const rx = rb.fz;
    const rz = -rb.fx;
    const y0 = rb.y + 1.6;
    for (const e of [-1, 1]) structure.box(rb.x + rx * (rb.w / 2 - 1) * e - rb.fx * 0.4, (rb.y + y0) / 2, rb.z + rz * (rb.w / 2 - 1) * e - rb.fz * 0.4, 0, 0.3, (y0 - rb.y) / 2 + 0.1, 0.3, hex('#6f62a8'));
    structure.box(rb.x - rb.fx * 0.45, y0 + rb.h / 2, rb.z - rb.fz * 0.45, Math.atan2(rz, rx), rb.w / 2 + 0.4, rb.h / 2 + 0.4, 0.25, { top: hex('#1b1030'), side: hex('#2a1f4a') });
    charts.panel(rb.x, y0 + rb.h / 2, rb.z, rb.fx, rb.fz, rb.w, rb.h, (rb.x * 0.013 + rb.z * 0.007) % 1);
  }
  const lamps = buildLamps(track, { limits, structure, nb, glow, gap: low ? 32 : 24 });

  const barriers = buildCityBarriers(track, { limits, quality });
  root.add(barriers);

  // crowds: grandstand + rooftop parties + sidewalks behind the barriers (boulevard + a few blocks)
  const avoid = [{ s: 0, r: 9 }];
  for (const bn of track.banners) avoid.push({ s: bn.i * track.spacing, r: 4.2, side: bn.side });
  for (const sb of streetBoards) avoid.push({ s: sb.s, r: 7, side: sb.side });
  for (const l of lamps.spots) avoid.push({ s: l.s, r: 0.9, side: l.side });
  if (padRect) avoid.push({ s: padRect.i * track.spacing, r: (pad.w * 0.8) / 2 + 2, side: -padRect.side });
  const boulevardOnly = (s) => {
    const c = track.sampleAt(s);
    if (Math.abs(c.z) < 2 && Math.abs(c.tz) < 0.05) return true;
    return Math.floor(s / 40) % 5 === 2; // a few busy sidewalks elsewhere
  };
  const sidewalkSeats = crowdSeats(track, { limits, avoid, every: 1.1, rows: low ? 1 : 2, keepFn: boulevardOnly });
  const allSeats = [...standSeats, ...city.seats, ...sidewalkSeats];
  const crowd = buildCrowd(allSeats, { outline: quality === 'high' ? 0.03 : 0, keep: low ? 0.35 : quality === 'medium' ? 0.5 : 0.62, seed: 2026 });
  if (crowd) root.add(crowd.mesh);

  // Crazy Kart trackside (cartoon only; realism.js detaches it in the realistic preset)
  const crazy = buildCrazyKart(track, heightAt, { theme: 'city', quality, placer, curvS, reserve: allSeats.map((st) => ({ x: st.x, z: st.z, r: 1.2 })) });
  root.add(crazy.group);

  // big static meshes
  const structMat = makeToonMaterial({ vertexColors: true, rim: 0.3, shared: false, name: 'structures' });
  const structMesh = new THREE.Mesh(structure.build(), structMat);
  structMesh.name = 'structures';
  structMesh.receiveShadow = true;
  root.add(structMesh);
  const boardMesh = boards.build();
  boardMesh.material.emissiveIntensity = 0.9;
  boardMesh.userData.noOutline = true;
  root.add(boardMesh);
  const neonMesh = new THREE.Mesh(nb.build(), createNeonMaterial());
  neonMesh.name = 'neon';
  root.add(neonMesh);
  const signMesh = new THREE.Mesh(signs.build(), createSignMaterial(atlas.texture));
  signMesh.name = 'neon-signs';
  signMesh.renderOrder = 3;
  root.add(signMesh);
  const glowMesh = new THREE.Mesh(glow.build(), createGlowMaterial());
  glowMesh.name = 'wet-reflections';
  glowMesh.frustumCulled = false;
  glowMesh.renderOrder = 2;
  root.add(glowMesh);
  let chartMesh = null;
  if (!charts.empty) {
    chartMesh = new THREE.Mesh(charts.build(), createChartMaterial());
    chartMesh.name = 'chart-screens';
    root.add(chartMesh);
  }
  const tapeMat = createTapeMaterial(tapeTexture().texture);
  if (!tape.empty) {
    const tapeMesh = new THREE.Mesh(tape.build(), tapeMat);
    tapeMesh.name = 'ticker-tapes';
    root.add(tapeMesh);
  }

  // animated props
  const drones = buildDrones(track, { count: low ? 6 : quality === 'medium' ? 10 : 14 });
  root.add(drones.mesh, drones.points);
  const show = buildLightShow({ center: new THREE.Vector3(150, 92, 18), count: low ? 80 : 140 });
  root.add(show.points);
  const beamSpots = city.boulevard.filter((t) => t.h > 60).slice(0, low ? 2 : 5).map((t) => ({ x: t.x, y: t.y + t.h + 0.5, z: t.z, color: t.color }));
  if (city.landmark) beamSpots.push({ x: city.landmark.x, y: city.landmark.y - 16, z: city.landmark.z, color: '#ffe27a', phase: 2 });
  const beams = beamSpots.length ? buildSearchlights(beamSpots) : null;
  if (beams) root.add(beams);
  const blimp = buildBlimp({ center: new THREE.Vector3(gcx, 0, gcz), radius: 190, y: 72, tapeMat, outline: OUTLINE[quality] ? 0.08 : 0 });
  root.add(blimp.group);
  const coin = city.landmark ? buildSpinCoin({ ...city.landmark, outline: OUTLINE[quality] ? 0.12 : 0 }) : null;
  if (coin) root.add(coin.mesh);

  // outlines on the big static toon meshes (none on low)
  const applyOutlines = (level) => {
    removeOutline(structMesh);
    for (const m of city.near) removeOutline(m);
    for (const m of barriers.children) removeOutline(m);
    if (OUTLINE[level]) {
      addOutline(structMesh, { thickness: OUTLINE[level], color: INK_CITY });
      barriers.userData.outline(0.04);
    }
    if (crowd) crowd.setOutline(level === 'high' ? 0.03 : 0);
  };
  applyOutlines(quality);

  // fireworks over the start/finish gantry
  const c0 = track.sampleAt(0);
  const fireworks = createFireworks(root, { origin: new THREE.Vector3(c0.x, c0.y + 8, c0.z) });
  fireworks.setQuality(quality);

  let time = 0;
  let lastTick = -1;
  let lastPhase = '';
  let finishSeen = false;

  function update(dt, snap, camera) {
    time += dt;
    uTime.value = time;
    worldTime.value = time;
    if (camera) sky.position.copy(camera.position);
    drones.update(time);
    show.update(time, camera);
    blimp.update(time);
    if (coin) coin.update(time);
    gantry.update(snap);
    if (snap) {
      if (snap.tick < lastTick) {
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
    fireworks.setQuality(level);
    applyOutlines(level);
    crazy.setQuality(level);
  }

  function dispose() {
    fireworks.dispose();
    root.traverse((o) => {
      if (o.geometry && !o.userData.isOutline) o.geometry.dispose();
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) {
        if (m.userData?.shared) continue;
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
    update,
    setQuality,
    dispose,
    sky,
    sunDir: moonDir.clone(),
    fogColor: new THREE.Color(P.fog),
    background: new THREE.Color(P.skyHorizon),
    lighting: {
      hemiSky: P.ambientSky,
      hemiGround: '#3a2a5e',
      // a touch brighter for the Crazy Kart look (cartoon only; realistic sets its own lights)
      hemiIntensity: 1.9,
      sunColor: P.sun,
      sunIntensity: 2.2,
      toneMapping: 'neutral',
      exposure: 1.2,
    },
    fireworks,
    cartoonExtras: crazy.group,
    stats: () => ({
      crazyKart: crazy.stats(),
      trees: 0,
      visibleTrees: { near: [0], far: 0 },
      rocks: 0,
      barriers: { tyres: 0, armco: barriers.userData.count },
      buildings: city.stats,
      lamps: lamps.count,
      crowd: crowd ? crowd.count : 0,
      drones: drones.count,
      chartBoards: city.rooftopBoards.length + streetBoards.length,
      fireworks: fireworks.active,
      curbHeight: CURB_H,
    }),
  };
}
