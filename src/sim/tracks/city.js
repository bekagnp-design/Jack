// "Crypto City Night": third track. A neon downtown at night: glowing towers, giant coin
// billboards, wet asphalt. Pure data (deterministic). Coordinates in metres, y up.
// Racing direction follows the point order.
//
// The lap is a FIGURE OF EIGHT: the road crosses itself once, on an overpass. The upper
// road (cp 24-26, y 4.4) passes straight over the lower one (the boulevard, cp 3-5, y 0) at
// (0, 0). The sim handles this: kart -> track projection is windowed around the kart's last
// sample, and kart collisions ignore height gaps > 0.6 m. Renderer note: do not use a
// GLOBAL nearestSample/project (hint -1) near (0, 0); it can pick the wrong level.
//
// Layout (top view, x to the right, z down the page):
//   cp 0-7   "Neon Boulevard": long straight between the neon towers (start/finish at cp 1),
//            passing UNDER the overpass at x = 0 (piers just outside the run-off, r 1.5)
//   cp 8-18  loop A, three right-angle RIGHT-handers around a city block
//   cp 19-28 ramp up, overpass over the boulevard (bridge cp 24-26, barriers), ramp down
//   cp 29-38 loop B: right-angle LEFT then a quick RIGHT (a city-block jog / chicane)
//   cp 39-53 two more LEFT right-angles back onto the boulevard
// All 8 corners are 90 degrees on a ~22 m centre radius (karts have no brakes, so tighter
// would be a crawl); buildings sit behind 3 m of pavement run-off. Lap ~864 m, bots lap in
// ~43-45 s.

/** @type {import('../track.js').TrackDef} */
export const cryptoCity = {
  id: 'city',
  name: 'Crypto City Night',
  theme: 'city',
  laps: 3,
  startCp: 1,
  gravelBand: 8, // real physics only: grass within 8 m of the kerb is gravel
  wetPatches: [
    { s0: 295, s1: 325 }, // real physics only: wet road
    { s0: 715, s1: 745 },
  ],
  points: [
    { x: -126, z: 0, y: 0, w: 7, r: 3 }, // 0 Neon Boulevard
    { x: -92, z: 0, y: 0, w: 7, r: 3 }, // 1 START / FINISH
    { x: -59, z: 0, y: 0, w: 7, r: 3 }, // 2
    { x: -25, z: 0, y: 0, w: 7, r: 3 }, // 3
    { x: 9, z: 0, y: 0, w: 7, r: 1.5 }, // 4 UNDERPASS (overpass piers either side)
    { x: 42, z: 0, y: 0, w: 7, r: 3 }, // 5
    { x: 76, z: 0, y: 0, w: 7, r: 3 }, // 6
    { x: 88, z: 0, y: 0, w: 7, r: 3 }, // 7 end of the boulevard
    { x: 99, z: 2.9, y: 0, w: 6.5, r: 3 }, // 8 corner 1 (right)
    { x: 107.1, z: 11, y: 0, w: 6.5, r: 3 }, // 9
    { x: 110, z: 22, y: 0, w: 6.5, r: 3 }, // 10
    { x: 110, z: 35, y: 0, w: 6.5, r: 3 }, // 11 short block side
    { x: 110, z: 48, y: 0, w: 6.5, r: 3 }, // 12
    { x: 107.1, z: 59, y: 0, w: 6.5, r: 3 }, // 13 corner 2 (right)
    { x: 99, z: 67.1, y: 0, w: 6.5, r: 3 }, // 14
    { x: 88, z: 70, y: 0, w: 6.5, r: 3 }, // 15
    { x: 76, z: 70, y: 0, w: 6.5, r: 3 }, // 16 back street
    { x: 55, z: 70, y: 0, w: 6.5, r: 3 }, // 17
    { x: 34, z: 70, y: 0, w: 6.5, r: 3 }, // 18
    { x: 22, z: 70, y: 0, w: 6.5, r: 3 }, // 19 corner 3 (right), ramp starts
    { x: 11, z: 67.1, y: 0.08, w: 6.5, r: 3 }, // 20
    { x: 2.9, z: 59, y: 0.49, w: 6.5, r: 3 }, // 21
    { x: 0, z: 48, y: 1.52, w: 6.5, r: 3 }, // 22 ramp up
    { x: 0, z: 30, y: 3.49, w: 6.5, r: 3 }, // 23
    { x: 0, z: 12, y: 4.4, w: 6.5, r: 0.6 }, // 24 OVERPASS (bridge start)
    { x: 0, z: 0, y: 4.4, w: 6.5, r: 0.6 }, // 25 over the boulevard
    { x: 0, z: -12, y: 4.4, w: 6.5, r: 0.6 }, // 26 bridge end
    { x: 0, z: -30, y: 3.49, w: 6.5, r: 3 }, // 27 ramp down
    { x: 0, z: -48, y: 1.52, w: 6.5, r: 3 }, // 28
    { x: -2.9, z: -59, y: 0.49, w: 6.5, r: 3 }, // 29 corner 4 (left)
    { x: -11, z: -67.1, y: 0.08, w: 6.5, r: 3 }, // 30
    { x: -22, z: -70, y: 0, w: 6.5, r: 3 }, // 31
    { x: -30, z: -70, y: 0, w: 6.5, r: 3 }, // 32
    { x: -38, z: -70, y: 0, w: 6.5, r: 3 }, // 33
    { x: -49, z: -72.9, y: 0, w: 6.5, r: 3 }, // 34 corner 5 (right): the jog
    { x: -57.1, z: -81, y: 0, w: 6.5, r: 3 }, // 35
    { x: -60, z: -92, y: 0, w: 6.5, r: 3 }, // 36
    { x: -60, z: -100, y: 0, w: 6.5, r: 3 }, // 37
    { x: -60, z: -108, y: 0, w: 6.5, r: 3 }, // 38
    { x: -62.9, z: -119, y: 0, w: 6.5, r: 3 }, // 39 corner 6 (left)
    { x: -71, z: -127.1, y: 0, w: 6.5, r: 3 }, // 40
    { x: -82, z: -130, y: 0, w: 6.5, r: 3 }, // 41
    { x: -94, z: -130, y: 0, w: 6.5, r: 3 }, // 42 south street
    { x: -126, z: -130, y: 0, w: 6.5, r: 3 }, // 43
    { x: -138, z: -130, y: 0, w: 6.5, r: 3 }, // 44
    { x: -149, z: -127.1, y: 0, w: 6.5, r: 3 }, // 45 corner 7 (left)
    { x: -157.1, z: -119, y: 0, w: 6.5, r: 3 }, // 46
    { x: -160, z: -108, y: 0, w: 6.5, r: 3 }, // 47
    { x: -160, z: -96, y: 0, w: 6.5, r: 3 }, // 48 west avenue
    { x: -160, z: -65, y: 0, w: 6.5, r: 3 }, // 49
    { x: -160, z: -34, y: 0, w: 6.5, r: 3 }, // 50
    { x: -160, z: -22, y: 0, w: 6.5, r: 3 }, // 51
    { x: -157.1, z: -11, y: 0, w: 6.5, r: 3 }, // 52 corner 8 (left) onto the boulevard
    { x: -149, z: -2.9, y: 0, w: 6.5, r: 3 }, // 53
    { x: -138, z: 0, y: 0, w: 7, r: 3 }, // 54
  ],
  // the overpass deck (renderer: bridge mesh + piers, no terrain under it)
  bridges: [{ cpFrom: 24, cpTo: 26 }],
  // 4 rows of 4 item boxes, as fractions of the lap from the start line
  boxRows: [{ u: 0.14 }, { u: 0.34 }, { u: 0.53 }, { u: 0.84 }],
  banners: [
    { u: 0.03, side: -1, coin: 'LAMBRO' },
    { u: 0.06, side: 1, coin: 'BURNZ' },
    { u: 0.17, side: -1, coin: 'HODLR' },
    { u: 0.2, side: 1, coin: 'PEPU' },
    { u: 0.3, side: -1, coin: 'DOGO' },
    { u: 0.36, side: -1, coin: 'MOONCAT' },
    { u: 0.47, side: 1, coin: 'GMOON' },
    { u: 0.58, side: -1, coin: 'FROGZ' },
    { u: 0.66, side: 1, coin: 'BURNZ' },
    { u: 0.76, side: -1, coin: 'PEPU' },
    { u: 0.8, side: 1, coin: 'HODLR' },
    { u: 0.9, side: -1, coin: 'DOGO' },
    { u: 0.96, side: 1, coin: 'MOONCAT' },
  ],
  // Render hints only (the sim ignores everything below). Off-road height in the sim is the
  // nearest road height; the city ground is flat at y 0 apart from the overpass ramps.
  scenery: {
    groundY: -0.2,
    bounds: { minX: -320, maxX: 280, minZ: -300, maxZ: 230 },
    // the figure-of-eight crossing: upper road over lower road
    crossing: { x: 0, z: 0, overCp: 25, underCp: 4, overY: 4.4, underY: 0, clearance: 4.4 },
    // glowing towers lining the boulevard (x along the straight, side +1 = right of travel
    // = +z). h = tower height, glow = neon accent key in the city palette
    neonTowers: [
      { x: -120, side: -1, h: 46, glow: 'pink' },
      { x: -96, side: 1, h: 62, glow: 'cyan' },
      { x: -74, side: -1, h: 78, glow: 'yellow' },
      { x: -52, side: 1, h: 54, glow: 'purple' },
      { x: -30, side: -1, h: 90, glow: 'cyan' },
      { x: -30, side: 1, h: 70, glow: 'pink' },
      { x: 30, side: -1, h: 66, glow: 'purple' },
      { x: 30, side: 1, h: 96, glow: 'yellow' },
      { x: 52, side: -1, h: 58, glow: 'pink' },
      { x: 74, side: 1, h: 72, glow: 'cyan' },
      { x: 96, side: -1, h: 84, glow: 'purple' },
    ],
    neonTowerSetback: 20, // |z| of the tower faces from the boulevard centreline
    // city blocks to fill with buildings {minX, maxX, minZ, maxZ, hMin, hMax}; reject any
    // building with distanceToCenterline < w + KERB_WIDTH + r + 2
    blocks: [
      { minX: 14, maxX: 96, minZ: 15, maxZ: 56, hMin: 18, hMax: 40 }, // inside loop A
      { minX: -146, maxX: -14, minZ: -56, maxZ: -15, hMin: 14, hMax: 34 }, // inside loop B
      { minX: -146, maxX: -74, minZ: -116, maxZ: -56, hMin: 14, hMax: 30 },
      { minX: -46, maxX: 160, minZ: -150, maxZ: -15, hMin: 20, hMax: 60 }, // east of the jog
      { minX: -280, maxX: 160, minZ: -270, maxZ: -146, hMin: 20, hMax: 70 }, // south
      { minX: -280, maxX: -176, minZ: -146, maxZ: 60, hMin: 20, hMax: 60 }, // west
      { minX: -176, maxX: 124, minZ: 15, maxZ: 200, hMin: 20, hMax: 70 }, // north (behind A)
      { minX: 126, maxX: 260, minZ: -150, maxZ: 200, hMin: 24, hMax: 80 }, // east
    ],
    // far skyline ring of simple lit towers
    skyline: { radius: 520, count: 48, hMin: 60, hMax: 180 },
    // giant coin billboards on rooftops / walls {x, z, h, rot, coin}
    billboards: [
      { x: 60, z: 40, h: 34, rot: 3.14, coin: 'GMOON' },
      { x: -90, z: -40, h: 30, rot: 0, coin: 'BURNZ' },
      { x: -110, z: -150, h: 32, rot: 1.57, coin: 'MOONCAT' },
      { x: 130, z: -40, h: 40, rot: 4.71, coin: 'DOGO' },
    ],
    paddock: { x: -95, z: -22, w: 50, d: 10 }, // start gantry + grandstand, left side
  },
};

export default cryptoCity;
