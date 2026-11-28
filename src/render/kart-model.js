// Kart + driver-hero model factory (cartoon overhaul, ART.md sections 3, 4, 6, 10).
// Owned by the RENDER (kart art) builder.
//
// CONTRACT: makeKart({character, body, color, coin, number}, opts?) -> THREE.Group
//   - character: hero id from characters.js (ids = lowercase tickers, 'frogo' -> 'pepe');
//     body: one of KART_BODY_IDS. When a livery has no character/body (bot liveries from the
//     sim), a deterministic default per coin is used (defaultHeroFor / defaultBodyFor) so a
//     race always shows 8 different heroes and bodies. Purely cosmetic (fairness).
//   - nose +x, y up, +z = kart's right side, origin at ground contact centre; ~2.0 m long,
//     ~1.5 m wide incl. the exaggerated wheels (same wheel set + wheelbase for every body)
//   - userData.wheels: Object3D[4] (FL, FR, RL, RR) spin (rotation.z), frontWheels[2] steer
//     (rotation.y), rearWheels[2]
//   - userData.driver: Object3D (hero lean, pivot at the hips)
//   - userData.head: Object3D (hero head; tilt/look, pivot at the neck)
//   - userData.body: Object3D (sprung chassis: roll rotation.x, pitch rotation.z, squash and
//     stretch via scale, hit pop via position.y)
//   - userData.steeringWheel: Object3D (rotation.x = steering wheel angle)
//   - userData.hero: hero controller {setExpression(name), update(dt, {steer, accel, hit,
//     boost}), userData}; userData.character / bodyId / livery
//   - userData.update(kart, dt) == updateKart(group, kart, dt); userData.dispose()
//   opts: {shadow=true, quality='medium'|'low'|'high', outline?, hero='lite'|'full'}
//
// Hero detail (opts.hero):
//   'lite' (default): light hero merged into the kart, ART.md budget. Draw calls: body shell
//     incl. stickers + hero torso/arms/mitts (1) + outline (1) + 4 wheels and the steering
//     wheel as ONE InstancedMesh (1) + wheel outline (1) + hero head with 5 swapped
//     expression geometries (1) + head outline (1) + blob shadow (1) = 7 ('low': 4).
//     ~4.3k tris incl. outline hulls.
//   'full': the characters.js hero seated at the body's seat, its mitts gripping this body's
//     steering wheel (cheer, smug, dizzy stars, pop mouth, MOG shades...). +6 draw calls
//     and ~1.5-2.2k tris (x2 with outlines) per kart: use it for the player kart, the
//     garage preview and showrooms. Falls back to 'lite' if characters.js is the old stub.

import * as THREE from 'three';
import { BOT_PROFILES, DEFAULT_PLAYER_LIVERY } from '../sim/liveries.js';
import { makeToonMaterial, addOutline, ensureOutlineNormals, setOutlineVisible } from './toon.js';
import { makeCharacter, characterById, DEFAULT_CHARACTER } from './characters.js';
import {
  makeKartBody, KART_BODY_IDS, DEFAULT_BODY, WHEEL_LAYOUT, EXHAUST_POINT, ATLAS,
  xf, tube, roundBox, sphere, cyl, mergeParts, liveryPalette, drawCoinLogo as drawSticker,
} from './kart-bodies.js';

/** The 8 race liveries (player default + 7 bots), all distinct colour/coin combos. */
export const KART_LIVERIES = [DEFAULT_PLAYER_LIVERY, ...BOT_PROFILES.map((b) => b.livery)];

/** Exhaust tip in kart-local coordinates (x fwd, y up, z right). Used by fx.js. */
export const EXHAUST_OFFSET = { ...EXHAUST_POINT };
/** Rear tyre contact points (kart-local) for skid marks / tyre smoke. */
export const REAR_WHEEL_OFFSETS = [
  { x: WHEEL_LAYOUT.rear.x, y: 0, z: -WHEEL_LAYOUT.rear.z },
  { x: WHEEL_LAYOUT.rear.x, y: 0, z: WHEEL_LAYOUT.rear.z },
];
export const FRONT_WHEEL_OFFSETS = [
  { x: WHEEL_LAYOUT.front.x, y: 0, z: -WHEEL_LAYOUT.front.z },
  { x: WHEEL_LAYOUT.front.x, y: 0, z: WHEEL_LAYOUT.front.z },
];

/** Original parody coin sticker painter (re-exported for banners/UI). */
export const drawCoinLogo = drawSticker;

const MAX_STEER_ANGLE = 0.4; // road-wheel angle at full steer (rad)
const STEERING_WHEEL_RATIO = 1.5;
const FRONT_R = WHEEL_LAYOUT.front.r;
const REAR_R = WHEEL_LAYOUT.rear.r;
const BODY_PIVOT_Y = 0.22; // roll/pitch/squash pivot (axle height)

// Default hero + body per parody coin (bots carry no character/body in their livery).
const COIN_DEFAULTS = {
  LAMBRO: ['pepe', 'rocket'],
  HODLR: ['pengu', 'bathtub'],
  DOGO: ['doge', 'barrel'],
  MOONCAT: ['popcat', 'classic'],
  BURNZ: ['bonk', 'chair'],
  PEPU: ['fwog', 'banana'],
  GMOON: ['mew', 'cart'],
  FROGZ: ['goat', 'sofa'],
};

export function defaultHeroFor(livery = {}) {
  if (livery.character) return characterById(livery.character).id;
  const d = COIN_DEFAULTS[livery.coin];
  if (d) return d[0];
  const hero = characterById(String(livery.coin || '').toLowerCase());
  return hero ? hero.id : characterById(DEFAULT_CHARACTER).id;
}

export function defaultBodyFor(livery = {}) {
  if (livery.body && KART_BODY_IDS.includes(livery.body)) return livery.body;
  const d = COIN_DEFAULTS[livery.coin];
  if (d) return d[1];
  const n = Math.abs(Math.round(livery.number || 0));
  return KART_BODY_IDS[n % KART_BODY_IDS.length] || DEFAULT_BODY;
}

// ---------------------------------------------------------------------------------------
// Shared wheel: fat balloon tyre + colourful rim + hub + 3 chunky spokes (unit radius,
// width 1, axle along z; scaled per wheel). Vertex colours per livery (rim = trim colour).
function buildWheelGeometry(pal) {
  const P = [];
  const prof = [[0.6, -0.5], [0.88, -0.48], [1.0, -0.22], [1.0, 0.22], [0.88, 0.48], [0.6, 0.5]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const tyre = new THREE.LatheGeometry(prof, 10);
  tyre.rotateX(Math.PI / 2);
  P.push({ g: tyre, k: (x, y, z) => (Math.abs(z) > 0.45 && Math.hypot(x, y) < 0.7 ? 'trim' : 'rubber') });
  for (const s of [-1, 1]) {
    const face = new THREE.CircleGeometry(0.62, 10);
    if (s < 0) face.rotateY(Math.PI);
    face.translate(0, 0, 0.42 * s);
    P.push({ g: face, k: 'trim' });
    P.push({ g: xf(cyl(0.2, 0.26, 0.16, 6, true), [0, 0, 0.48 * s], [s * Math.PI / 2, 0, 0]), k: 'paint' });
    const cap = new THREE.CircleGeometry(0.2, 6);
    if (s < 0) cap.rotateY(Math.PI);
    cap.translate(0, 0, 0.56 * s);
    P.push({ g: cap, k: 'pure' });
    // one chunky bar per side (two spokes): makes the spin readable at a glance
    P.push({ g: xf(new THREE.BoxGeometry(1.1, 0.16, 0.06), [0, 0, 0.45 * s], [0, 0, s > 0 ? 0.4 : -0.4]), k: 'pure' });
  }
  return mergeParts(P, pal);
}

// cheap closed hull for the wheel outline (the real tyre has ~270 tris, this 48)
let wheelHullGeo = null;
function getWheelHullGeometry() {
  if (wheelHullGeo) return wheelHullGeo;
  const g = new THREE.CylinderGeometry(0.99, 0.99, 0.98, 12, 1, false);
  g.rotateX(Math.PI / 2);
  ensureOutlineNormals(g);
  wheelHullGeo = g;
  return g;
}

// ---------------------------------------------------------------------------------------
// Placeholder hero (used while characters.js is the multi-mesh stub). Proportions per
// ART.md: seated height ~0.8 m, head ~50%, mitts on the wheel, noodle arms.
const NECK_Y = 0.33; // above the hips
const HEAD_R = 0.21;
const EAR_KIND = {
  shiba: 'pointy', dog: 'pointy', 'shiba-pup': 'pointy', cat: 'pointy', squirrel: 'tuft',
  'pygmy-hippo': 'round', goat: 'side', frog: 'none', 'blob-frog': 'none', toad: 'none',
  penguin: 'none', coin: 'none', 'gas-cloud': 'none',
};
const TAILED = new Set(['shiba', 'dog', 'shiba-pup', 'cat', 'squirrel']);
const FROGGY = new Set(['frog', 'blob-frog', 'toad']);
export const HERO_EXPRESSIONS = ['happy', 'angry', 'shocked', 'dizzy', 'blink'];

function heroLook(hero) {
  const c = hero.colors;
  return { main: c.main, second: c.second, accent: c.accent, eye: c.eye, ink: '#1b1030', white: '#fffaf0', pink: '#ff8fab' };
}

/** Torso, arms, mitts, legs, tail and body props in KART coordinates (merged into the shell). */
function heroTorsoParts(hero, layout) {
  const C = heroLook(hero);
  const [sx, sy] = layout.seat;
  const st = layout.steer;
  const P = [];
  const add = (g, k) => P.push({ g, k });
  const sp = hero.species;
  const torsoColor = hero.prop === 'hoodie' || hero.id === 'turbo' ? C.accent : C.main;
  const small = sp === 'coin' ? 0.62 : hero.id === 'mew' ? 0.85 : 1;
  if (hero.id === 'mew') add(xf(roundBox(0.36, 0.08, 0.34, 0.04, 1), [sx, sy - 0.01, 0]), C.accent); // cushion
  if (sp === 'gas-cloud') {
    add(xf(sphere(0.16, 8, 6), [sx - 0.02, sy + 0.14, 0]), C.main);
    add(xf(sphere(0.11, 8, 6), [sx + 0.05, sy + 0.08, 0.1]), C.second);
    add(xf(sphere(0.11, 8, 6), [sx + 0.05, sy + 0.08, -0.1]), C.second);
  } else {
    add(xf(new THREE.CapsuleGeometry(0.14 * small, 0.12 * small, 2, 7), [sx - 0.02, sy + 0.16 * small, 0], [0, 0, 0.12], [0.95, 1, 1.08]), torsoColor);
    add(xf(sphere(0.11 * small, 6, 5), [sx + 0.07, sy + 0.13 * small, 0], [0, 0, 0], [0.55, 1, 1]), C.second);
  }
  // arms: shoulder -> elbow (dropped) -> mitt on the steering-wheel rim
  const armR = hero.id === 'turbo' ? 0.055 : 0.036;
  for (const s of [-1, 1]) {
    const sh = [sx + 0.02, sy + 0.27 * small, 0.14 * s];
    const hand = [st.x - 0.02, st.y + 0.03, (st.r - 0.01) * s];
    const el = [(sh[0] + hand[0]) / 2, Math.min(sh[1], hand[1]) - 0.06, 0.2 * s];
    add(tube(sh, el, armR, 5), torsoColor === C.accent && hero.id !== 'turbo' ? C.accent : C.main);
    add(tube(el, hand, armR * 0.9, 5), C.main);
    add(xf(sphere(0.05, 6, 4), hand, [0, 0, 0], [1, 1.1, 1.15]), sp === 'penguin' ? C.main : C.white);
    // legs + big feet
    const hip = [sx + 0.06, sy + 0.05, 0.08 * s];
    const foot = [sx + 0.42, sy - 0.02, 0.1 * s];
    add(tube(hip, foot, 0.048, 5), C.main);
    add(xf(sphere(0.07, 6, 4), [foot[0] + 0.03, foot[1], foot[2]], [0, 0, 0], [1.4, 0.8, 1]), sp === 'penguin' ? C.accent : C.second);
  }
  if (TAILED.has(sp)) {
    if (sp === 'squirrel') add(xf(sphere(0.15, 8, 6), [sx - 0.26, sy + 0.36, 0], [0, 0, 0.35], [0.7, 1.7, 0.75]), C.main);
    else {
      add(xf(sphere(0.065, 6, 4), [sx - 0.22, sy + 0.17, 0.02], [0, 0, 0.6], [1, 1.5, 1]), C.second);
    }
  }
  if (hero.prop === 'bat') add(tube([sx + 0.02, sy + 0.12, 0.2], [sx - 0.28, sy + 0.62, 0.26], 0.025, 6, 0.055), C.accent);
  if (hero.prop === 'peanut') {
    add(xf(sphere(0.06, 6, 5), [sx + 0.15, sy + 0.2, -0.03], [0, 0, 0], [1, 1.2, 1]), C.accent);
    add(xf(sphere(0.055, 6, 5), [sx + 0.15, sy + 0.12, 0.02], [0, 0, 0], [1, 1.2, 1]), C.accent);
  }
  if (hero.prop === 'scarf') {
    add(xf(new THREE.TorusGeometry(0.11, 0.04, 5, 10), [sx - 0.01, sy + NECK_Y - 0.02, 0], [Math.PI / 2, 0, 0]), C.accent);
    add(xf(roundBox(0.06, 0.2, 0.08, 0.02, 1), [sx - 0.14, sy + 0.24, 0.08], [0.2, 0, 0.5]), C.accent);
  }
  return P;
}

/** Head geometry (head-local: origin at the neck, faces +x) for one expression. */
function buildHeadParts(hero, expr) {
  const C = heroLook(hero);
  const P = [];
  const add = (g, k) => P.push({ g, k });
  const sp = hero.species;
  const frog = FROGGY.has(sp);
  const cy = 0.2; // head centre above the neck
  // ---- skull / face base
  let eyeY = cy + 0.04;
  let eyeX = 0.165;
  let eyeZ = 0.085;
  let eyeR = 0.062;
  let mouth = [0.2, cy - 0.07, 0];
  let mouthW = 0.05;
  if (sp === 'coin') {
    add(xf(cyl(0.23, 0.23, 0.09, 14), [0, cy, 0], [0, 0, Math.PI / 2]), C.main);
    add(xf(new THREE.TorusGeometry(0.2, 0.018, 4, 14), [0.047, cy, 0], [0, Math.PI / 2, 0]), C.second);
    eyeX = 0.03;
    eyeR = 0.05;
    mouth = [0.05, cy - 0.08, 0];
  } else if (sp === 'gas-cloud') {
    add(xf(sphere(HEAD_R, 10, 8), [0, cy, 0]), C.main);
    for (const [x, y, z, r] of [[-0.05, cy + 0.15, 0.1, 0.11], [-0.04, cy + 0.17, -0.09, 0.1], [-0.08, cy + 0.04, 0.17, 0.1], [-0.08, cy + 0.04, -0.17, 0.1], [-0.12, cy + 0.12, 0, 0.12]]) add(xf(sphere(r, 7, 5), [x, y, z]), C.second);
  } else if (frog) {
    add(xf(sphere(HEAD_R, 10, 8), [0, cy - 0.02, 0], [0, 0, 0], [1.0, 0.8, 1.2]), C.main);
    add(xf(sphere(0.13, 8, 6), [0.08, cy - 0.08, 0], [0, 0, 0], [0.9, 0.55, 1.4]), C.second);
    for (const s of [-1, 1]) add(xf(sphere(0.085, 8, 6), [0.05, cy + 0.13, 0.1 * s]), C.main);
    eyeY = cy + 0.15;
    eyeX = 0.1;
    eyeZ = 0.1;
    eyeR = 0.068;
    mouth = [0.19, cy - 0.06, 0];
    mouthW = 0.085;
  } else {
    add(xf(sphere(HEAD_R, 10, 7), [0, cy, 0], [0, 0, 0], [1, 0.95, 1.06]), C.main);
    if (sp === 'penguin') {
      add(xf(sphere(0.18, 10, 7), [0.06, cy - 0.01, 0], [0, 0, 0], [0.85, 0.9, 1.05]), C.second);
      add(xf(cyl(0.0, 0.05, 0.12, 6), [0.25, cy - 0.03, 0], [0, 0, -Math.PI / 2], [1, 1, 0.7]), C.accent);
      mouth = [0.22, cy - 0.1, 0];
    } else if (sp === 'pygmy-hippo') {
      add(xf(sphere(0.14, 9, 6), [0.14, cy - 0.07, 0], [0, 0, 0], [0.85, 0.75, 1.2]), C.second);
      for (const s of [-1, 1]) add(xf(sphere(0.018, 4, 3), [0.26, cy - 0.03, 0.05 * s]), C.ink);
      mouth = [0.25, cy - 0.12, 0];
      mouthW = 0.07;
    } else if (sp === 'goat') {
      add(xf(sphere(0.09, 8, 6), [0.17, cy - 0.08, 0], [0, 0, -0.3], [1.35, 0.8, 0.9]), C.second);
      add(xf(sphere(0.022, 5, 4), [0.29, cy - 0.06, 0]), C.ink);
      add(xf(cyl(0.05, 0.0, 0.13, 6), [0.2, cy - 0.21, 0]), C.second); // beard
      for (const s of [-1, 1]) add(tube([-0.02, cy + 0.15, 0.08 * s], [-0.12, cy + 0.26, 0.16 * s], 0.035, 5, 0.012), C.second);
      mouth = [0.25, cy - 0.13, 0];
      mouthW = 0.035;
    } else {
      const muzzleR = sp === 'cat' || sp === 'squirrel' ? 0.075 : 0.095;
      add(xf(sphere(muzzleR, 7, 5), [0.16, cy - 0.07, 0], [0, 0, 0], [0.9, 0.75, 1.15]), C.second);
      add(xf(sphere(sp === 'cat' ? 0.022 : 0.032, 5, 3), [0.16 + muzzleR * 0.85, cy - 0.04, 0]), sp === 'cat' ? C.pink : C.ink);
      mouth = [0.155 + muzzleR * 0.85, cy - 0.1, 0];
      mouthW = 0.035;
      if (sp === 'squirrel') add(xf(new THREE.BoxGeometry(0.02, 0.04, 0.04), [0.235, cy - 0.12, 0]), C.white);
    }
  }
  // ---- ears
  const ears = hero.prop === 'beanie' || hero.prop === 'ink-patch' ? 'floppy' : EAR_KIND[sp] || 'none';
  for (const s of [-1, 1]) {
    const earC = hero.prop === 'ink-patch' && s < 0 ? C.ink : C.main;
    if (ears === 'pointy' || ears === 'tuft') {
      const h = ears === 'tuft' ? 0.17 : 0.14;
      add(xf(cyl(0.0, 0.07, h, 5), [-0.02, cy + 0.2, 0.12 * s], [0.38 * s, 0, 0]), earC);
      add(xf(cyl(0.0, 0.04, h * 0.7, 4), [0.012, cy + 0.19, 0.12 * s], [0.38 * s, 0, 0]), ears === 'tuft' ? C.main : C.second);
    } else if (ears === 'floppy') {
      add(xf(sphere(0.065, 6, 4), [-0.02, cy + 0.02, 0.2 * s], [0.25 * s, 0, 0], [0.6, 1.5, 0.45]), earC);
    } else if (ears === 'round') {
      add(xf(sphere(0.045, 6, 4), [-0.04, cy + 0.17, 0.11 * s]), C.main);
    } else if (ears === 'side') {
      add(xf(sphere(0.05, 6, 4), [-0.02, cy + 0.06, 0.2 * s], [0, 0, 0], [0.6, 0.5, 1.5]), C.main);
    }
  }
  // ---- eyes
  const shades = hero.prop === 'pixel-shades' && expr !== 'shocked';
  for (const s of [-1, 1]) {
    const ez = eyeZ * s;
    const ex = eyeX;
    if (hero.prop === 'ink-patch' && s < 0) add(xf(sphere(eyeR * 1.35, 7, 5), [ex - 0.012, eyeY, ez], [0, 0, 0], [0.4, 1, 1]), C.ink);
    if (shades) continue;
    if (expr === 'blink') {
      add(xf(sphere(eyeR * 0.95, 7, 5), [ex - 0.01, eyeY, ez], [0, 0, 0], [0.7, 1, 1]), frog ? C.main : C.main);
      add(xf(new THREE.BoxGeometry(0.012, 0.014, eyeR * 1.6), [ex + eyeR * 0.6, eyeY - 0.005, ez]), C.ink);
      continue;
    }
    const big = expr === 'shocked' ? 1.3 : 1;
    add(xf(sphere(eyeR * big, 7, 5), [ex, eyeY, ez], [0, 0, 0], [0.75, 1.1, 1]), C.white);
    const fx = ex + eyeR * big * 0.62;
    if (expr === 'dizzy') {
      for (const r of [0.8, -0.8]) add(xf(new THREE.BoxGeometry(0.012, eyeR * 1.4, 0.016), [fx, eyeY, ez], [r, 0, 0]), C.ink);
      continue;
    }
    const derp = hero.id === 'fwog' ? 0.022 * s : 0;
    const pr = expr === 'shocked' ? eyeR * 0.35 : eyeR * 0.52;
    add(xf(sphere(pr, 5, 4), [fx, eyeY + (expr === 'angry' ? -0.008 : 0), ez + derp], [0, 0, 0], [0.5, 1, 1]), C.eye);
    add(xf(sphere(pr * 0.35, 4, 2), [fx + pr * 0.2, eyeY + pr * 0.4, ez + derp - pr * 0.3]), C.white);
    if (hero.id === 'brett' && expr === 'happy') {
      add(xf(sphere(eyeR * 1.06, 7, 4, ), [ex + 0.004, eyeY + 0.01, ez], [0, 0, 0.5], [0.78, 0.6, 1.02]), C.main); // sleepy lids
    }
    if (expr === 'angry') add(xf(new THREE.BoxGeometry(0.02, 0.022, eyeR * 1.7), [fx - 0.01, eyeY + eyeR * 1.05, ez], [0.45 * s, 0, 0]), C.ink);
    if (hero.id === 'doge' && expr !== 'angry') add(xf(sphere(0.02, 5, 4), [fx - 0.015, eyeY + eyeR * 1.2, ez * 0.9]), C.second);
  }
  if (shades) {
    for (const s of [-1, 1]) add(xf(new THREE.BoxGeometry(0.03, 0.065, 0.11), [eyeX + 0.03, eyeY, eyeZ * s]), C.accent);
    add(xf(new THREE.BoxGeometry(0.03, 0.02, 0.07), [eyeX + 0.035, eyeY + 0.02, 0]), C.accent);
  }
  // ---- mouth
  const [mx, my, mz] = mouth;
  if (hero.prop === 'big-lips' && expr !== 'shocked') {
    add(xf(sphere(0.05, 8, 5), [mx + 0.005, my + 0.018, mz], [0, 0, 0], [0.55, 0.5, 1.6]), C.accent);
    add(xf(sphere(0.05, 8, 5), [mx + 0.005, my - 0.018, mz], [0, 0, 0], [0.55, 0.5, 1.6]), C.accent);
  } else if (expr === 'shocked' || (hero.prop === 'pop-mouth' && expr === 'dizzy')) {
    const r = hero.prop === 'pop-mouth' ? 0.06 : 0.038;
    add(xf(sphere(r, 8, 6), [mx, my - 0.01, mz], [0, 0, 0], [0.35, 1.2, 1]), '#5a1030');
  } else if (expr === 'angry') {
    add(xf(new THREE.BoxGeometry(0.02, 0.018, mouthW * 1.8), [mx, my, mz]), C.ink);
  } else {
    const t = new THREE.TorusGeometry(mouthW, 0.014, 3, 6, Math.PI);
    t.rotateY(Math.PI / 2);
    t.rotateX(expr === 'dizzy' ? 0 : Math.PI);
    t.translate(mx, my + (expr === 'dizzy' ? -0.03 : 0.025), mz);
    add(t, C.ink);
    if (hero.id === 'fwog' || hero.id === 'popcat') add(xf(sphere(0.025, 5, 4), [mx + 0.005, my - 0.02, mz + 0.01], [0, 0, 0], [0.6, 1, 1]), C.pink);
  }
  if (hero.prop === 'fluff') for (const s of [-1, 1]) add(xf(sphere(0.075, 7, 5), [0.08, cy - 0.06, 0.15 * s]), C.second);
  // ---- head props
  const pr = hero.prop;
  if (pr === 'headband') {
    add(xf(new THREE.TorusGeometry(HEAD_R * 1.0, 0.025, 4, 14), [0, cy + 0.1, 0], [Math.PI / 2, 0.2, 0]), C.accent);
    for (const s of [-1, 1]) add(xf(roundBox(0.14, 0.04, 0.02, 0.01, 1), [-0.24, cy + 0.08, 0.03 * s], [0.3 * s, 0, -0.5]), C.accent);
  } else if (pr === 'beanie') {
    add(xf(new THREE.SphereGeometry(HEAD_R * 1.07, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), [0, cy + 0.02, 0]), C.accent);
    add(xf(new THREE.TorusGeometry(HEAD_R * 1.05, 0.03, 4, 12), [0, cy + 0.03, 0], [Math.PI / 2, 0, 0]), C.white);
    add(xf(sphere(0.06, 6, 5), [0, cy + 0.26, 0]), C.white);
  } else if (pr === 'viking-helmet') {
    add(xf(new THREE.SphereGeometry(HEAD_R * 1.07, 10, 5, 0, Math.PI * 2, 0, Math.PI / 2), [0, cy + 0.04, 0]), C.accent);
    add(xf(new THREE.TorusGeometry(HEAD_R * 1.06, 0.025, 4, 12), [0, cy + 0.05, 0], [Math.PI / 2, 0, 0]), '#ffc83d');
    for (const s of [-1, 1]) add(tube([0, cy + 0.12, 0.17 * s], [0.02, cy + 0.3, 0.26 * s], 0.045, 6, 0.01), C.white);
    add(xf(sphere(0.07, 6, 4), [0.17, cy - 0.17, 0], [0, 0, 0], [0.8, 1.2, 1]), '#c46a2a'); // beard tuft
  } else if (pr === 'hoodie') {
    add(xf(new THREE.SphereGeometry(HEAD_R * 1.16, 10, 6, -Math.PI * 0.5, Math.PI, 0, Math.PI * 0.72), [-0.05, cy + 0.01, 0]), C.accent);
  } else if (pr === 'goggles') {
    add(xf(new THREE.TorusGeometry(HEAD_R * 1.0, 0.02, 4, 14), [0, cy + 0.13, 0], [Math.PI / 2, -0.25, 0]), C.ink);
    for (const s of [-1, 1]) {
      add(xf(cyl(0.05, 0.05, 0.04, 8), [0.14, cy + 0.16, 0.075 * s], [0, 0, Math.PI / 2 - 0.5]), C.accent);
      add(xf(new THREE.CircleGeometry(0.036, 8), [0.163, cy + 0.172, 0.075 * s], [0, Math.PI / 2, 0], [1, 1, 1]), '#a8f0ff');
    }
  } else if (pr === 'tiny-crown') {
    add(xf(cyl(0.075, 0.085, 0.06, 7, true), [-0.01, cy + 0.215, 0.05], [0.3, 0, 0.15]), C.accent);
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      add(xf(cyl(0.0, 0.025, 0.05, 4), [-0.01 + Math.cos(a) * 0.07, cy + 0.27, 0.05 + Math.sin(a) * 0.07], [0.3, 0, 0.15]), C.accent);
    }
  }
  return P;
}

// cached head variants per hero id (shared by every kart using that hero; never per-kart)
const headCache = new Map();
function headGeometry(hero, expr) {
  const key = `${hero.id}|${expr}`;
  let g = headCache.get(key);
  if (!g) {
    g = mergeParts(buildHeadParts(hero, expr));
    g.deleteAttribute('uv');
    headCache.set(key, g);
  }
  return g;
}

function makePlaceholderHero(hero, layout, { outline, thickness = 0.025 }) {
  const driver = new THREE.Group();
  driver.name = 'driver';
  driver.position.set(layout.seat[0], layout.seat[1], 0);
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(-0.02, NECK_Y, 0);
  driver.add(head);
  const mat = makeToonMaterial({ vertexColors: true, bands: 4, rim: 0.4 });
  const headMesh = new THREE.Mesh(headGeometry(hero, 'happy'), mat);
  headMesh.name = 'heroHead';
  head.add(headMesh);
  const hulls = outline ? addOutline(headMesh, { thickness }) : [];
  let expression = 'happy';
  let shown = 'happy';
  let t = 0;
  let blinkIn = 1.5 + Math.random() * 2.5;
  let blinkT = 0;
  let squash = 0;
  const show = (e) => {
    if (e === shown) return;
    shown = e;
    const g = headGeometry(hero, e);
    headMesh.geometry = g;
    for (const h of hulls) h.geometry = g;
  };
  const ctl = {
    isPlaceholder: true,
    setExpression(name) {
      expression = HERO_EXPRESSIONS.includes(name) && name !== 'blink' ? name : 'happy';
      show(expression);
    },
    get expression() {
      return expression;
    },
    update(dt, { accel = 1, hit = false, boost = false } = {}) {
      t += dt;
      if (hit) squash = 1;
      squash = Math.max(0, squash - dt * 3);
      // blink every 2-5 s (only from the neutral face)
      blinkIn -= dt;
      if (blinkIn <= 0 && expression === 'happy') {
        blinkT = 0.12;
        blinkIn = 2 + Math.random() * 3;
      }
      if (blinkT > 0) blinkT -= dt;
      show(blinkT > 0 && expression === 'happy' ? 'blink' : expression);
      // engine bob + hit squash (head only: torso is part of the shell)
      head.position.y = NECK_Y + Math.sin(t * (boost ? 26 : 13)) * 0.008 * (0.5 + accel);
      const sq = Math.sin(squash * Math.PI) * squash;
      head.scale.set(1 + sq * 0.22, 1 - sq * 0.25, 1 + sq * 0.22);
      if (expression === 'dizzy') head.rotation.z = Math.sin(t * 9) * 0.22;
    },
    userData: { id: hero.id, hero, head, body: driver, armL: null, armR: null, dispose() {} },
  };
  return { driver, head, ctl, meshCount: 1 + hulls.length };
}

function countMeshes(root) {
  let n = 0;
  root.traverse((o) => {
    if (o.isMesh && !o.userData.isOutline) n++;
  });
  return n;
}

// ---------------------------------------------------------------------------------------
/**
 * @param {{character?:string, body?:string, color?:string, coin?:string, number?:number}} [livery]
 * @param {{shadow?:boolean, quality?:'low'|'medium'|'high', outline?:boolean, hero?:'lite'|'full'}} [opts]
 * @returns {THREE.Group}
 */
export function makeKart(livery = DEFAULT_PLAYER_LIVERY, opts = {}) {
  livery = { ...DEFAULT_PLAYER_LIVERY, ...livery };
  const character = defaultHeroFor(livery);
  const bodyId = defaultBodyFor(livery);
  livery.character = character;
  livery.body = bodyId;
  const hero = characterById(character);
  const outline = opts.outline ?? opts.quality !== 'low';
  const pal = liveryPalette(livery);
  const owned = [];
  const own = (x) => (owned.push(x), x);

  const g = new THREE.Group();
  g.name = 'kart';

  // sprung body (roll / pitch / squash, pivot at axle height) holds shell, hero, steering
  const body = new THREE.Group();
  body.name = 'body';
  body.position.y = BODY_PIVOT_Y;
  g.add(body);
  const bodyInner = new THREE.Group();
  bodyInner.position.y = -BODY_PIVOT_Y;
  body.add(bodyInner);

  // hero detail: 'full' seats the characters.js hero (6 draw calls, ~1.5-2.2k tris, full
  // animation set); 'lite' (default) merges a light hero into the kart: torso in the shell,
  // one head mesh with expression variants (2 draw calls) - the ART.md 7-call kart budget.
  const wantFull = opts.hero === 'full';
  const buildShell = (withTorso) => makeKartBody(bodyId, {
    color: livery.color, coin: livery.coin, number: livery.number, outline, thickness: 0.03,
    extraParts: withTorso ? (layout) => heroTorsoParts(hero, layout) : null,
  });
  let shellGroup = buildShell(!wantFull);
  let layout = shellGroup.userData.layout;
  let realHero = null;
  if (wantFull) {
    try {
      const st = layout.steer;
      const h = makeCharacter(character, {
        outline, thickness: 0.025,
        wheel: { center: [st.x - layout.seat[0], st.y - layout.seat[1], 0], radius: st.r, tilt: st.tilt },
      });
      // the old multi-mesh stub had no draw-call bookkeeping: fall back to the lite hero
      if (h.userData && (h.userData.drawCalls !== undefined || countMeshes(h) <= 3)) realHero = h;
      else h.userData?.dispose?.();
    } catch (err) {
      realHero = null;
    }
    if (!realHero) {
      shellGroup.userData.dispose();
      shellGroup = buildShell(true);
      layout = shellGroup.userData.layout;
    }
  }
  bodyInner.add(shellGroup);
  const atlas = shellGroup.userData.atlas;

  // hero
  let driver;
  let head;
  let heroCtl;
  if (realHero) {
    driver = new THREE.Group();
    driver.name = 'driver';
    driver.position.set(layout.seat[0], layout.seat[1], 0);
    driver.add(realHero);
    head = realHero.userData.head || driver;
    heroCtl = realHero;
  } else {
    const ph = makePlaceholderHero(hero, layout, { outline });
    driver = ph.driver;
    head = ph.head;
    heroCtl = ph.ctl;
  }
  bodyInner.add(driver);

  // steering wheel rig: outer = column tilt, inner = steering angle (rotation.x); the wheel
  // itself is instance #4 of the wheel InstancedMesh (a mini balloon tyre: no extra call)
  const rig = new THREE.Group();
  rig.name = 'steeringRig';
  rig.position.set(layout.steer.x, layout.steer.y, 0);
  rig.rotation.z = layout.steer.tilt;
  bodyInner.add(rig);
  const steeringWheel = new THREE.Group();
  steeringWheel.name = 'steeringWheel';
  rig.add(steeringWheel);
  const swShape = new THREE.Object3D();
  swShape.rotation.y = Math.PI / 2; // tyre axle (z) along the column (rig x)
  swShape.scale.set(layout.steer.r, layout.steer.r, 0.07);
  steeringWheel.add(swShape);

  // blob shadow from the livery atlas
  if (atlas && opts.shadow !== false) {
    const sg = own(new THREE.PlaneGeometry(2.3, 1.7));
    const [x, y, rw, rh] = ATLAS.shadow;
    const uv = sg.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (x + uv.getX(i) * rw) / ATLAS.W, 1 - (y + rh) / ATLAS.H + (uv.getY(i) * rh) / ATLAS.H);
    sg.rotateX(-Math.PI / 2);
    sg.translate(0, 0.015, 0);
    const sm = own(new THREE.MeshBasicMaterial({ map: atlas, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
    const sh = new THREE.Mesh(sg, sm);
    sh.name = 'shadow';
    sh.renderOrder = -1;
    g.add(sh);
  }

  // wheels: 4 pivots (spin rotation.z, steer rotation.y) + steering wheel, one InstancedMesh
  const F = WHEEL_LAYOUT.front;
  const R = WHEEL_LAYOUT.rear;
  const wheelDefs = [
    ['wheel_FL', F.x, F.r, -F.z, F.w],
    ['wheel_FR', F.x, F.r, F.z, F.w],
    ['wheel_RL', R.x, R.r, -R.z, R.w],
    ['wheel_RR', R.x, R.r, R.z, R.w],
  ];
  const wheels = wheelDefs.map(([name, x, r, z, w]) => {
    const p = new THREE.Object3D();
    p.name = name;
    p.position.set(x, r, z);
    p.scale.set(r, r, w);
    p.userData.radius = r;
    g.add(p);
    return p;
  });
  const wheelGeo = own(buildWheelGeometry(pal));
  const wheelMat = makeToonMaterial({ vertexColors: true, rim: 0.25 });
  const wheelMesh = new THREE.InstancedMesh(wheelGeo, wheelMat, 5);
  wheelMesh.name = 'wheels';
  wheelMesh.frustumCulled = false;
  const _sw = new THREE.Matrix4();
  const syncWheels = () => {
    for (let i = 0; i < 4; i++) {
      wheels[i].updateMatrix();
      wheelMesh.setMatrixAt(i, wheels[i].matrix);
    }
    // steering wheel: kart-local matrix through the sprung body chain
    body.updateMatrix();
    bodyInner.updateMatrix();
    shellGroup.updateMatrix();
    rig.updateMatrix();
    steeringWheel.updateMatrix();
    swShape.updateMatrix();
    _sw.copy(body.matrix).multiply(bodyInner.matrix).multiply(rig.matrix).multiply(steeringWheel.matrix).multiply(swShape.matrix);
    wheelMesh.setMatrixAt(4, _sw);
    wheelMesh.instanceMatrix.needsUpdate = true;
  };
  syncWheels();
  // keep instance matrices in sync whatever animates the pivots (runs inside
  // scene.updateMatrixWorld, i.e. before the render list is built)
  const baseUpdate = wheelMesh.updateMatrixWorld.bind(wheelMesh);
  wheelMesh.updateMatrixWorld = (force) => {
    syncWheels();
    baseUpdate(force);
  };
  g.add(wheelMesh);
  if (outline) {
    for (const hull of addOutline(wheelMesh, { thickness: 0.13 })) {
      // cheap closed hull; the steering wheel (instance 4) is left without an outline
      hull.geometry = getWheelHullGeometry();
      hull.count = 4;
      hull.onBeforeRender = () => {
        hull.count = 4;
      };
    }
  }

  const anim = {
    spinF: 0, spinR: 0, lat: 0, lon: 0, prevSpeed: null, steer: 0, t: 0,
    sq: 0, sqV: 0, popT: 9, prevSpin: 0, prevSlow: 0, prevBoost: 0, prevOnGround: true, prevVy: 0,
    prevPlace: 0, expr: 'happy', exprHold: 0, wallCd: 0,
  };
  g.userData.livery = livery;
  g.userData.character = character;
  g.userData.bodyId = bodyId;
  g.userData.hero = heroCtl;
  g.userData.realHero = !!realHero;
  g.userData.wheels = wheels;
  g.userData.frontWheels = [wheels[0], wheels[1]];
  g.userData.rearWheels = [wheels[2], wheels[3]];
  g.userData.driver = driver;
  g.userData.head = head;
  g.userData.body = body;
  g.userData.shell = shellGroup;
  g.userData.steeringWheel = steeringWheel;
  g.userData.anim = anim;
  g.userData.setOutlines = (on) => setOutlineVisible(g, on);
  g.userData.update = (kart, dt) => updateKart(g, kart, dt);
  g.userData.dispose = () => {
    shellGroup.userData.dispose();
    realHero?.userData?.dispose?.();
    for (const x of owned) x.dispose();
    wheelMesh.dispose();
    owned.length = 0;
  };
  return g;
}

function setExpr(ud, a, name, hold) {
  if (a.expr === 'dizzy' && name !== 'dizzy' && a.exprHold > 0) return;
  a.expr = name;
  a.exprHold = Math.max(hold, 0.6);
  ud.hero?.setExpression?.(name, name === 'happy' ? 0 : a.exprHold);
}

/**
 * Animate a kart model from a (snapshot) kart: wheel spin from speed, steering, chassis
 * roll/pitch from lateral/longitudinal acceleration, squash and stretch on landings / hits
 * / turbo, hero lean, head look and expressions. Render-side only (Math.* is fine here).
 */
export function updateKart(group, kart, dt = 1 / 60) {
  const ud = group.userData;
  const a = ud.anim;
  if (!a || !kart) return;
  dt = Math.min(Math.max(dt, 0), 0.1);
  const speed = kart.speed ?? Math.hypot(kart.vx || 0, kart.vz || 0);
  const steer = Math.max(-1, Math.min(1, kart.steer || 0));
  // wheel spin (rolling without slip; rears overspin a bit when sliding/boosting)
  const slip = Math.abs(kart.slip || 0);
  const boosting = kart.boostTicks > 0;
  const rearExtra = 1 + Math.min(0.6, slip * 1.5) + (boosting ? 0.25 : 0);
  a.spinF = (a.spinF + (speed / FRONT_R) * dt) % (Math.PI * 2);
  a.spinR = (a.spinR + ((speed * rearExtra) / REAR_R) * dt) % (Math.PI * 2);
  ud.wheels[0].rotation.z = ud.wheels[1].rotation.z = -a.spinF;
  ud.wheels[2].rotation.z = ud.wheels[3].rotation.z = -a.spinR;
  // steering: smooth the visual a little (sim steer is already rate-limited)
  const ks = 1 - Math.exp(-dt * 18);
  a.steer += (steer - a.steer) * ks;
  ud.frontWheels[0].rotation.y = ud.frontWheels[1].rotation.y = -a.steer * MAX_STEER_ANGLE;
  ud.steeringWheel.rotation.x = a.steer * MAX_STEER_ANGLE * STEERING_WHEEL_RATIO;
  // accelerations: lateral = v * yawRate (positive = to the right), longitudinal = dv/dt
  const latAcc = speed * (kart.yawRate || 0);
  let lonAcc = 0;
  if (a.prevSpeed !== null && dt > 0) lonAcc = (speed - a.prevSpeed) / dt;
  a.prevSpeed = speed;
  const kf = 1 - Math.exp(-dt * 6);
  a.lat += (Math.max(-25, Math.min(25, latAcc)) - a.lat) * kf;
  a.lon += (Math.max(-20, Math.min(20, lonAcc)) - a.lon) * kf;
  // cartoon chassis: more roll than a real kart (springy), nose up on throttle
  ud.body.rotation.x = Math.max(-0.08, Math.min(0.08, -a.lat * 0.005));
  ud.body.rotation.z = Math.max(-0.05, Math.min(0.05, a.lon * 0.003));

  // ---- events from snapshot edges
  const hit = kart.spinTicks > 0 && !(a.prevSpin > 0);
  const slowed = kart.slowTicks > 0 && !(a.prevSlow > 0);
  const boostStart = boosting && !(a.prevBoost > 0);
  const onGround = kart.onGround !== false;
  let landing = 0;
  if (onGround && a.prevOnGround === false && a.prevVy < -1) landing = Math.min(1, -a.prevVy / 6);
  a.wallCd = Math.max(0, a.wallCd - dt);
  const wall = (kart.wallImpact || 0) > 2.5 && a.wallCd <= 0;
  if (wall) a.wallCd = 0.5;
  a.prevSpin = kart.spinTicks || 0;
  a.prevSlow = kart.slowTicks || 0;
  a.prevBoost = kart.boostTicks || 0;
  a.prevOnGround = onGround;
  a.prevVy = kart.vy || 0;

  // ---- squash & stretch spring (ART: squash ~20%, overshoot ~10%, settle ~0.3 s)
  if (landing) a.sqV -= 3.2 * landing + 0.8;
  if (hit) {
    a.sqV -= 2.2;
    a.popT = 0;
  }
  if (wall) a.sqV -= 1.2;
  if (boostStart) a.sqV += 1.6;
  const h = Math.min(dt, 1 / 30);
  for (let t = 0; t < dt - 1e-6; t += h) {
    const st = Math.min(h, dt - t);
    a.sqV += (-200 * a.sq - 14 * a.sqV) * st;
    a.sq = Math.max(-0.22, Math.min(0.16, a.sq + a.sqV * st));
  }
  const sq = a.sq + (boosting ? 0.03 : 0);
  ud.body.scale.set(1 - sq * 0.5, 1 + sq, 1 - sq * 0.5);
  a.popT += dt;
  const pop = a.popT < 0.4 ? Math.sin((a.popT / 0.4) * Math.PI) * 0.16 : 0;
  ud.body.position.y = BODY_PIVOT_Y + pop;

  // ---- expressions
  a.exprHold = Math.max(0, a.exprHold - dt);
  if (kart.spinTicks > 0) setExpr(ud, a, 'dizzy', 0.6);
  else if (hit || slowed || wall) setExpr(ud, a, 'angry', 1.0);
  else if (landing > 0.4) setExpr(ud, a, 'shocked', 0.6);
  let overtake = false;
  if (kart.place && a.prevPlace) {
    if (kart.place < a.prevPlace) {
      overtake = true;
      if (!ud.realHero) setExpr(ud, a, 'happy', 1.0);
    } else if (kart.place > a.prevPlace && a.expr !== 'dizzy') setExpr(ud, a, 'angry', 0.8);
  }
  a.prevPlace = kart.place || 0;
  if (a.exprHold <= 0 && a.expr !== 'happy' && !(kart.spinTicks > 0)) setExpr(ud, a, 'happy', 0);

  // ---- hero: thrown to the outside by g-force, head tilts into the turn, looks ahead
  // (the characters.js hero leans/looks by itself; only the g-force sway is added here)
  ud.driver.rotation.x = Math.max(-0.14, Math.min(0.14, -a.lat * (ud.realHero ? 0.003 : 0.007) + (ud.realHero ? 0 : a.steer * 0.04)));
  ud.driver.rotation.z = Math.max(-0.08, Math.min(0.08, -a.lon * 0.004));
  if (!ud.realHero) {
    ud.head.rotation.x = Math.max(-0.25, Math.min(0.25, a.lat * 0.012));
    ud.head.rotation.y = -a.steer * 0.25;
    if (a.expr !== 'dizzy') ud.head.rotation.z *= 0.85;
  }
  ud.hero?.update?.(dt, {
    steer: a.steer, accel: kart.throttle ?? Math.min(1, speed / 20), hit, boost: boosting,
    overtake, finish: !!kart.finished, wheelAngle: ud.steeringWheel.rotation.x,
  });
}

/** Triangle count of a kart group (for budgets/tests). Instanced meshes count per instance. */
export function countTriangles(obj) {
  let n = 0;
  obj.traverse((o) => {
    if (!o.isMesh) return;
    const geo = o.geometry;
    const t = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
    n += t * (o.isInstancedMesh ? o.count : 1);
  });
  return n;
}

/** Frees the shared head geometries (tests / renderer teardown). */
export function disposeKartCaches() {
  for (const g of headCache.values()) g.dispose();
  headCache.clear();
  wheelHullGeo?.dispose();
  wheelHullGeo = null;
}
