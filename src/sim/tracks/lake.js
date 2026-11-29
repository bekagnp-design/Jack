// "Lake Forest": first track. Caucasus-like mountain forest by a lake.
// Pure data (deterministic). Coordinates in metres, y up. Racing direction follows the
// point order. Lap ~1 km so 3 laps take ~2 minutes at ~30 m/s average.
//
// Layout (top view, x to the right, z down the page):
//   cp 0-2   main straight (start/finish at cp 1), flat, by the paddock
//   cp 3-4   fast sweeping right bend climbing gently
//   cp 5-7   lake-shore run: lake on the right (east), narrow run-off, rock wall at the water
//   cp 8-11  climb to the summit hairpin (tightest corner, ~20 m radius)
//   cp 12-15 downhill esses / chicane through the forest
//   cp 16-17 bridge over the mountain stream (no run-off: barriers)
//   cp 18-21 crest, downhill sweeper, a dip (compression), final right onto the straight
// The lap runs clockwise seen from above (mostly right-handers; hairpin exit, chicane and
// bridge approach are left-handers). Lap length ~1011 m, tightest radius ~14 m.

/** @type {import('../track.js').TrackDef} */
export const lakeForest = {
  id: 'lake',
  name: 'Lake Forest',
  laps: 3,
  startCp: 1,
  gravelBand: 8, // real physics only: grass within 8 m of the kerb is gravel (run-off trap)
  wetPatches: [
    { s0: 285, s1: 318 }, // real physics only: wet road on the climb straight (never in a corner)
  ],
  points: [
    { x: -120, z: 0, y: 0.0, w: 7.0 }, // 0 main straight
    { x: -40, z: 0, y: 0.0, w: 7.0 }, // 1 START / FINISH
    { x: 40, z: 2, y: 0.3, w: 7.0 }, // 2
    { x: 100, z: 22, y: 1.2, w: 6.5 }, // 3 sweeper entry
    { x: 132, z: 70, y: 1.6, w: 6.5 }, // 4 sweeper apex
    { x: 140, z: 125, y: 1.0, w: 6.0, r: 3.5 }, // 5 lake shore
    { x: 136, z: 180, y: 1.2, w: 6.0, r: 3.5 }, // 6 lake shore
    { x: 122, z: 228, y: 3.0, w: 6.0, r: 4 }, // 7 lake shore end, start climbing
    { x: 98, z: 262, y: 6.0, w: 6.0 }, // 8 climb
    { x: 66, z: 282, y: 8.5, w: 5.5 }, // 9 hairpin entry (right-hander, ~17 m radius)
    { x: 38, z: 270, y: 9.5, w: 5.5 }, // 10 hairpin apex (summit)
    { x: 34, z: 238, y: 9.0, w: 5.5 }, // 11 hairpin exit
    { x: 48, z: 206, y: 7.5, w: 6.0 }, // 12 chicane: left flick
    { x: 34, z: 176, y: 6.0, w: 6.0 }, // 13 chicane: right flick
    { x: 32, z: 148, y: 4.5, w: 6.0 }, // 14 chicane exit
    { x: 10, z: 118, y: 3.0, w: 6.0 }, // 15 downhill left-hander
    { x: -30, z: 108, y: 2.5, w: 5.5, r: 0.6 }, // 16 bridge start
    { x: -62, z: 108, y: 2.5, w: 5.5, r: 0.6 }, // 17 bridge end
    { x: -100, z: 104, y: 4.5, w: 6.0 }, // 18 crest
    { x: -146, z: 82, y: 2.0, w: 6.5 }, // 19 downhill sweeping right
    { x: -170, z: 46, y: -1.2, w: 6.5 }, // 20 dip (compression)
    { x: -158, z: 8, y: -0.3, w: 7.0 }, // 21 final corner onto the straight
  ],
  bridges: [{ cpFrom: 16, cpTo: 17 }],
  // 4 rows of 4 item boxes, as fractions of the lap from the start line
  boxRows: [{ u: 0.1 }, { u: 0.36 }, { u: 0.62 }, { u: 0.86 }],
  banners: [
    { u: 0.02, side: -1, coin: 'PEPU' },
    { u: 0.04, side: 1, coin: 'BURNZ' },
    { u: 0.12, side: -1, coin: 'DOGO' },
    { u: 0.18, side: 1, coin: 'MOONCAT' },
    { u: 0.24, side: -1, coin: 'HODLR' },
    { u: 0.33, side: -1, coin: 'PEPU' },
    { u: 0.42, side: 1, coin: 'GMOON' },
    { u: 0.47, side: 1, coin: 'DOGO' },
    { u: 0.52, side: -1, coin: 'MOONCAT' },
    { u: 0.58, side: 1, coin: 'FROGZ' },
    { u: 0.66, side: 1, coin: 'BURNZ' },
    { u: 0.74, side: -1, coin: 'HODLR' },
    { u: 0.8, side: 1, coin: 'PEPU' },
    { u: 0.9, side: -1, coin: 'GMOON' },
    { u: 0.96, side: 1, coin: 'MOONCAT' },
  ],
  scenery: {
    // ground plane / sky hints for the renderer
    groundY: -3,
    bounds: { minX: -320, maxX: 420, minZ: -180, maxZ: 460 },
    lake: {
      // ellipse, water surface at y
      cx: 235,
      cz: 160,
      rx: 82,
      rz: 125,
      y: -0.6,
    },
    stream: {
      // polyline from the mountains (north) under the bridge into a small infield pond.
      // (It does not reach the lake: that would cross the track without a bridge.)
      y: -2.5,
      width: 6,
      points: [
        { x: -70, z: 420 },
        { x: -58, z: 300 },
        { x: -50, z: 190 },
        { x: -46, z: 108 }, // under the bridge (cp 16-17)
        { x: -44, z: 70 },
      ],
      pond: { x: -40, z: 52, r: 16, y: -1.0 },
    },
    // tree zones: circles where pines are scattered (renderer must keep trees out of
    // the road + run-off, e.g. distanceToCenterline > w + r + 3)
    trees: [
      { x: -60, z: 200, r: 110, density: 0.012 }, // inner forest
      { x: 60, z: 360, r: 120, density: 0.01 }, // behind the summit
      { x: -220, z: 140, r: 110, density: 0.009 },
      { x: -230, z: -90, r: 90, density: 0.006 },
      { x: 60, z: -100, r: 120, density: 0.006 },
      { x: 330, z: 330, r: 110, density: 0.008 }, // far lake shore
      { x: 340, z: 20, r: 90, density: 0.008 },
    ],
    mountains: [
      // distant backdrop peaks (cones) for the skyline
      { x: 0, z: 650, h: 320, r: 260 },
      { x: 300, z: 600, h: 380, r: 280 },
      { x: -350, z: 520, h: 300, r: 240 },
      { x: 600, z: 250, h: 260, r: 220 },
      { x: -500, z: 100, h: 220, r: 200 },
    ],
    paddock: { x: -60, z: -22, w: 70, d: 14 }, // pit building / grandstand next to the start
  },
};

export default lakeForest;
