// "Moon Base": second track. A lunar research base on a grey-lilac crater plain under a
// black starry sky with the Earth hanging over the horizon. Pure data (deterministic).
// Coordinates in metres, y up. Racing direction follows the point order.
//
// Layout (top view, x to the right, z down the page; the lap runs anticlockwise seen from
// above, i.e. mostly LEFT-handers, the mirror image of Lake Forest's flow):
//   cp 0-2   launch-pad straight (start/finish at cp 1), flat, base habitat on the outside
//   cp 3-7   long sweeping left around Crater A (~95 m radius line, flat out for most bots)
//   cp 7-11  "Moon Jump": a ramp climbing to a sharp crest at cp 9 (y 5.5) that falls away
//            faster than gravity -> karts fly ~12-18 m, landing on the downslope (cp 10-11)
//   cp 12-14 dome tunnel: the road runs through a glass hab dome (cp 13-14), slightly
//            narrower, walls on both sides (run-off 0.8 m)
//   cp 15-19 second big sweeper, left around Crater B
//   cp 19-20 final left kink back onto the straight
// Lap length ~1280 m (wide, fast corners), tightest radius ~60 m; bots lap in ~38-40 s.

/** @type {import('../track.js').TrackDef} */
export const moonBase = {
  id: 'moon',
  name: 'Moon Base',
  theme: 'moon',
  laps: 3,
  startCp: 1,
  gravelBand: 6, // real physics only: loose regolith beside the kerb
  wetPatches: [
    { s0: 110, s1: 140 }, // real physics only: dusty / icy patch on the first straight
    { s0: 560, s1: 592 }, // the back straight
  ],
  points: [
    { x: -138, z: 0, y: 0.0, w: 7.5 }, // 0 launch-pad straight
    { x: -42, z: 0, y: 0.0, w: 7.5 }, // 1 START / FINISH
    { x: 53, z: -2, y: 0.0, w: 7.5 }, // 2
    { x: 133, z: -23, y: 0.3, w: 7.5 }, // 3 Crater A sweeper entry (left)
    { x: 189, z: -74, y: 0.6, w: 7.5 }, // 4
    { x: 204, z: -143, y: 0.8, w: 7.5 }, // 5 sweeper apex, crater rim on the left
    { x: 178, z: -207, y: 1.0, w: 7.5 }, // 6
    { x: 122, z: -246, y: 1.5, w: 7.0 }, // 7 sweeper exit, ramp starts
    { x: 69, z: -254, y: 3.5, w: 7.0 }, // 8 ramp
    { x: 42, z: -254, y: 5.5, w: 7.0 }, // 9 JUMP crest
    { x: 16, z: -253, y: 3.3, w: 7.0 }, // 10 landing slope
    { x: -16, z: -251, y: 0.8, w: 7.0 }, // 11 landing
    { x: -64, z: -246, y: 0.3, w: 7.0 }, // 12 approach to the dome
    { x: -117, z: -252, y: 0.3, w: 6.5, r: 0.8 }, // 13 dome tunnel entry
    { x: -170, z: -254, y: 0.3, w: 6.5, r: 0.8 }, // 14 dome tunnel exit
    { x: -223, z: -242, y: 0.4, w: 7.0 }, // 15 Crater B sweeper entry (left)
    { x: -270, z: -207, y: 0.6, w: 7.5 }, // 16
    { x: -297, z: -148, y: 0.8, w: 7.5 }, // 17 sweeper apex
    { x: -291, z: -85, y: 1.0, w: 7.5 }, // 18
    { x: -254, z: -40, y: 0.6, w: 7.5 }, // 19 sweeper exit
    { x: -201, z: -11, y: 0.2, w: 7.5 }, // 20 final kink onto the straight
  ],
  bridges: [],
  // 4 rows of 4 item boxes, as fractions of the lap from the start line
  boxRows: [{ u: 0.1 }, { u: 0.34 }, { u: 0.58 }, { u: 0.86 }],
  banners: [
    { u: 0.02, side: 1, coin: 'GMOON' },
    { u: 0.05, side: -1, coin: 'MOONCAT' },
    { u: 0.13, side: 1, coin: 'HODLR' },
    { u: 0.2, side: 1, coin: 'BURNZ' },
    { u: 0.27, side: 1, coin: 'PEPU' },
    { u: 0.33, side: -1, coin: 'GMOON' },
    { u: 0.37, side: 1, coin: 'DOGO' },
    { u: 0.46, side: -1, coin: 'MOONCAT' },
    { u: 0.55, side: 1, coin: 'FROGZ' },
    { u: 0.63, side: 1, coin: 'HODLR' },
    { u: 0.7, side: 1, coin: 'BURNZ' },
    { u: 0.78, side: 1, coin: 'GMOON' },
    { u: 0.92, side: -1, coin: 'PEPU' },
    { u: 0.97, side: 1, coin: 'DOGO' },
  ],
  // Render hints only (the sim ignores everything below). Off-road height in the sim is the
  // nearest road height, so terrain must stay near road level next to the road.
  scenery: {
    groundY: -3,
    bounds: { minX: -460, maxX: 380, minZ: -420, maxZ: 180 },
    // bowl-shaped craters {x, z, r (rim radius), depth, rim (rim wall height)}; all keep
    // > 15 m clear of road + run-off
    craters: [
      { x: 105, z: -130, r: 60, depth: 9, rim: 2.5 }, // Crater A, inside the first sweeper
      { x: -205, z: -140, r: 55, depth: 8, rim: 2.5 }, // Crater B, inside the second sweeper
      { x: -50, z: -125, r: 34, depth: 5, rim: 1.6 }, // infield
      { x: 10, z: -175, r: 18, depth: 3, rim: 1.0 },
      { x: -110, z: -185, r: 16, depth: 2.5, rim: 0.8 },
      { x: -120, z: -70, r: 20, depth: 3, rim: 1.0 },
      { x: 320, z: -160, r: 70, depth: 10, rim: 3 }, // outside, far
      { x: 40, z: -360, r: 55, depth: 8, rim: 2.5 },
      { x: -380, z: -260, r: 50, depth: 7, rim: 2.2 },
      { x: 120, z: 100, r: 40, depth: 6, rim: 2 },
    ],
    // the jump: crest control point and the landing zone (lap distance via track.cpS)
    jump: { cpRamp: 8, cpCrest: 9, cpLand: 11 },
    // glass hab dome that the road tunnels through between tunnel.cpFrom..cpTo; the dome
    // shell itself is see-through (no outline, ART.md 4), tunnel walls at w + 0.8 m
    dome: { x: -143, z: -253, r: 34, h: 16, tunnel: { cpFrom: 13, cpTo: 14 } },
    // boulder / moon-rock scatter zones (like Lake Forest trees: reject rocks with
    // distanceToCenterline < w + KERB_WIDTH + r + 3)
    rocks: [
      { x: -60, z: -130, r: 110, density: 0.004 }, // infield
      { x: 260, z: -60, r: 90, density: 0.004 },
      { x: -360, z: -120, r: 90, density: 0.004 },
      { x: 0, z: -340, r: 120, density: 0.003 },
      { x: -80, z: 110, r: 110, density: 0.003 },
    ],
    // base props {type, x, z, rot?}: launch pad rocket, radar dishes, hab modules
    props: [
      { type: 'rocket', x: -40, z: -150, h: 38 }, // big infield rocket on its pad
      { type: 'dish', x: 230, z: -10, rot: 2.4 },
      { type: 'dish', x: -320, z: -40, rot: 0.6 },
      { type: 'dish', x: 30, z: -300, rot: 4.2 },
      { type: 'hab', x: 60, z: 40 },
      { type: 'hab', x: -150, z: 40 },
      { type: 'antenna', x: -60, z: -300 },
      { type: 'flag', x: 42, z: -275 }, // planted next to the jump crest
    ],
    // backdrop: Earth disc in the sky (azimuth/elevation in radians, angular size)
    earth: { azimuth: 2.2, elevation: 0.42, size: 0.16 },
    mountains: [
      // distant grey crater-rim ridges for the skyline
      { x: 0, z: -720, h: 140, r: 320 },
      { x: -620, z: -200, h: 120, r: 280 },
      { x: 600, z: -320, h: 110, r: 260 },
      { x: -200, z: 560, h: 90, r: 300 },
    ],
    paddock: { x: -60, z: 22, w: 70, d: 14 }, // base habitat / grandstand by the start
  },
};

export default moonBase;
