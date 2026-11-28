// Track registry (ART.md section 10): every playable track definition, in menu order.
// Pure data. Each TrackDef carries `theme` ('lake' | 'moon' | 'city'), which the renderer
// uses to pick src/render/world/themes/<theme>.js.
//
//   TRACKS            TrackDef[]  (lake, moon, city)
//   TRACK_IDS         string[]
//   DEFAULT_TRACK_ID  'lake'
//   trackById(id)     -> TrackDef (unknown id -> Lake Forest)

import { lakeForest } from './lake.js';
import { moonBase } from './moon.js';
import { cryptoCity } from './city.js';

// lake.js predates the theme field; give the registry entry one without touching the
// original object (code that imports lakeForest directly still gets the default theme).
const lake = lakeForest.theme ? lakeForest : { ...lakeForest, theme: 'lake' };

/** @type {import('../track.js').TrackDef[]} */
export const TRACKS = Object.freeze([lake, moonBase, cryptoCity]);
export const TRACK_IDS = Object.freeze(TRACKS.map((t) => t.id));
export const DEFAULT_TRACK_ID = 'lake';

/**
 * @param {string} id
 * @returns {import('../track.js').TrackDef}
 */
export function trackById(id) {
  for (const t of TRACKS) if (t.id === id) return t;
  return lake;
}

export { lakeForest, moonBase, cryptoCity };
export default TRACKS;
