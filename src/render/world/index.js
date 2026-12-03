// World assembly: picks a theme module by track.theme (ART.md section 10) and adapts it to
// the renderer's world API.
//
// buildWorld(scene, track, {quality, anisotropy}) -> {
//   heightAt(x, z),          // terrain height (render helper; NOT the sim height)
//   update(time, camera, snapshot?), setQuality(level), dispose(), sky, sunDir, fogColor,
//   background, lighting {hemiSky, hemiGround, hemiIntensity, sunColor, sunIntensity,
//   toneMapping, exposure}, theme (id), stats() -> object counts for debugging
// }
//
// Themes live in ./themes/<id>.js and export
//   buildTheme(scene, track, quality, {anisotropy}) -> {update(dt, snapshot, camera?), dispose(), ...}
// Optional extras (heightAt, sky, sunDir, fogColor, lighting, setQuality, stats) are filled in
// with safe defaults here, so a minimal theme only needs update + dispose.
import * as THREE from 'three';
import { SKY } from './sky.js';
import { GeoBuilder } from './builder.js';
import { themePalette } from '../toon.js';
import * as lakeTheme from './themes/lake.js';

export { SKY };

// Other themes (moon, city) are optional modules built by other builders: Vite resolves
// the glob at build time; in plain Node (tests) import.meta.glob does not exist.
let THEME_MODULES = {};
try {
  THEME_MODULES = import.meta.glob('./themes/*.js', { eager: true });
} catch {
  THEME_MODULES = {};
}

export function themeIdOf(track) {
  return track?.theme || track?.def?.theme || track?.scenery?.theme || 'lake';
}

export function themeModule(id) {
  const m = THEME_MODULES[`./themes/${id}.js`];
  if (m && typeof m.buildTheme === 'function') return m;
  return lakeTheme;
}

/** Height of the nearest road sample (fallback when a theme has no terrain helper). */
function roadHeightFallback(track) {
  return (x, z) => {
    const i = track.nearestSample(-1, x, z);
    return track.py[i];
  };
}

export function buildWorld(scene, track, { quality = 'medium', anisotropy = 4 } = {}) {
  const id = themeIdOf(track);
  const mod = themeModule(id);
  const theme = mod.buildTheme(scene, track, quality, { anisotropy });
  const P = themePalette(THEME_MODULES[`./themes/${id}.js`] ? id : 'lake');
  const heightAt = theme.heightAt || roadHeightFallback(track);
  const fogColor = theme.fogColor ? new THREE.Color(theme.fogColor) : new THREE.Color(P.fog);
  const lighting = {
    hemiSky: P.ambientSky,
    hemiGround: P.ambientGround,
    hemiIntensity: 1.2,
    sunColor: P.sun,
    sunIntensity: 2.4,
    toneMapping: 'neutral',
    exposure: 1,
    ...(theme.lighting || {}),
  };
  let lastTime = null;

  function update(time, camera, snap) {
    const dt = lastTime === null ? 0 : Math.min(0.1, Math.max(0, time - lastTime));
    lastTime = time;
    theme.update(dt, snap || null, camera);
  }

  return {
    theme: id,
    root: theme.root,
    heightAt,
    heightfield: theme.heightfield,
    update,
    setQuality: (level) => theme.setQuality?.(level),
    dispose: () => theme.dispose(),
    sky: theme.sky,
    sunDir: (theme.sunDir || SKY.sunDir).clone(),
    fogColor,
    background: theme.background ? new THREE.Color(theme.background) : fogColor.clone(),
    lighting,
    forest: theme.forest,
    fireworks: theme.fireworks,
    // cartoon-only dressing (Crazy Kart trackside): realism.js detaches it in the realistic preset
    cartoonExtras: theme.cartoonExtras || null,
    stats: () => theme.stats?.() || {},
  };
}

export { GeoBuilder };
