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
//   opts: {shadow=true, quality='medium'|'low'|'high', outline?, hero='lite'|'full',
//          mode='cartoon'|'realistic'}
//   mode 'realistic' (REALISM.md section 4) builds a real race kart (kart-bodies-real.js, 4 bodies
//     via REAL_BODY_OF) with a helmeted real driver (characters-real.js) and writes the SAME
//     userData keys; updateKart() animates it through the realistic path (per-wheel inner lift,
//     g-sprung chassis, brake light, visor / expressions). Cartoon (default) is untouched.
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
import { makeCharacter, makeHeroLite, disposeHeroCaches, characterById, DEFAULT_CHARACTER } from './characters.js';
import { makeKartBodyReal, makeWheelsReal, REAL_BODY_OF, REAL_WHEELS, REAL_MATS } from './kart-bodies-real.js';
import { makeCharacterReal, makeHeroLiteReal } from './characters-real.js';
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
// LITE hero (bots): characters.js makeHeroLite() gives a cached light torso (+ arms gripping
// the wheel at rest) that is merged into the kart shell, and cached head variants swapped on
// ONE head mesh (blink / expressions / POPCAT pop). Geometry is shared by every kart that
// uses the same hero + body (never disposed per kart; disposeKartCaches() frees it).
export const HERO_EXPRESSIONS = ['happy', 'angry', 'shocked', 'dizzy', 'blink'];

function liteWheel(layout) {
  const st = layout.steer;
  return { center: [st.x - layout.seat[0], st.y - layout.seat[1], 0], radius: st.r, tilt: st.tilt };
}

/** Light hero torso parts in KART coordinates (merged into the shell, vertex colours kept). */
function heroTorsoParts(hero, layout) {
  const lite = makeHeroLite(hero.id, { wheel: liteWheel(layout) });
  const g = lite.bodyGeo.clone();
  g.translate(layout.seat[0], layout.seat[1], 0);
  return [{ g, k: 'vertex' }];
}

function makeLiteHero(hero, layout, { outline, thickness = 0.025 }) {
  const lite = makeHeroLite(hero.id, { wheel: liteWheel(layout) });
  const driver = new THREE.Group();
  driver.name = 'driver';
  driver.position.set(layout.seat[0], layout.seat[1], 0);
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(0, lite.neckY, 0);
  driver.add(head);
  const mat = makeToonMaterial({ vertexColors: true, bands: 4, rim: 0.42 });
  const headMesh = new THREE.Mesh(lite.head('happy'), mat);
  headMesh.name = 'heroHead';
  head.add(headMesh);
  const hulls = outline ? addOutline(headMesh, { thickness: thickness * lite.outlineMul }) : [];
  let expression = 'happy';
  let shownKey = '';
  let t = Math.random() * 10;
  let blinkIn = 1.5 + Math.random() * 2.5;
  let blinkT = 0;
  let popT = 0;
  let popIn = 1 + Math.random() * 2;
  let squash = 0;
  let hold = 0;
  const show = () => {
    const blink = blinkT > 0 && !lite.noBlink && expression === 'happy';
    const pop = popT > 0;
    const key = `${expression}|${blink}|${pop}`;
    if (key === shownKey) return;
    shownKey = key;
    const g = lite.head(expression, blink, pop);
    headMesh.geometry = g;
    for (const h of hulls) h.geometry = g;
  };
  const ctl = {
    isLite: true,
    setExpression(name, holdS = 0) {
      expression = HERO_EXPRESSIONS.includes(name) && name !== 'blink' ? name : ['smug', 'focused', 'cheer'].includes(name) ? name : 'happy';
      hold = expression !== 'happy' ? holdS : 0;
      show();
    },
    get expression() {
      return expression;
    },
    skillPose(d = 0.8) {
      if (lite.pop) popT = d;
      else ctl.setExpression(hero.id === 'pepe' ? 'shocked' : 'focused', d);
    },
    update(dt, { accel = 1, hit = false, boost = false } = {}) {
      t += dt;
      if (hit) {
        squash = 1;
        if (lite.pop) popT = 0.35;
      }
      squash = Math.max(0, squash - dt * 3);
      if (hold > 0) {
        hold -= dt;
        if (hold <= 0) expression = 'happy';
      }
      blinkIn -= dt;
      if (blinkIn <= 0) {
        blinkT = 0.12;
        blinkIn = 2 + Math.random() * 3;
      }
      if (blinkT > 0) blinkT -= dt;
      if (lite.pop) {
        if (popT > 0) popT -= dt;
        popIn -= dt;
        if (popIn <= 0) {
          popT = 0.28;
          popIn = 1.4 + Math.random() * 2.2;
        }
      }
      show();
      head.position.y = lite.neckY + Math.sin(t * (boost ? 26 : 13)) * 0.008 * (0.5 + accel);
      const sq = Math.sin(squash * Math.PI) * squash;
      head.scale.set(1 + sq * 0.22, 1 - sq * 0.25, 1 + sq * 0.22);
      head.rotation.z = expression === 'dizzy' ? Math.sin(t * 9) * 0.22 : head.rotation.z * 0.85;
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
  if (opts.mode === 'realistic') return makeKartReal(livery, opts);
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
    const ph = makeLiteHero(hero, layout, { outline });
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
    reset: 'none', chuteOpen: 0, chuteV: 0, autoReset: false, t2: Math.random() * 10,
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
  // RESET drop visuals: a striped parachute (hero accent + white) on 4 lines, built lazily
  // the first time it is needed (+2 draw calls only while visible).
  //   setResetState('lift' | 'fall' | 'land' | 'none'): 'lift' pops the canopy open,
  //   'fall' keeps it open and swaying, 'land' collapses it onto the kart, 'none' hides it.
  //   updateKart() drives it by itself from kart.resetTicks (> 26 fall, 1..26 land).
  g.userData.parachute = null;
  g.userData.setResetState = (phase) => {
    const ph = RESET_PHASES.includes(phase) ? phase : 'none';
    if (ph !== 'none' && !g.userData.parachute) {
      g.userData.parachute = buildParachute(hero, outline);
      g.add(g.userData.parachute);
    }
    if (ph === 'lift' && anim.reset !== 'lift' && anim.reset !== 'fall') anim.chuteOpen = 0.05;
    anim.reset = ph;
    return g;
  };
  g.userData.resetState = () => anim.reset;
  g.userData.dispose = () => {
    g.userData.parachute?.userData.dispose();
    shellGroup.userData.dispose();
    realHero?.userData?.dispose?.();
    for (const x of owned) x.dispose();
    wheelMesh.dispose();
    owned.length = 0;
  };
  return g;
}

// ---------------------------------------------------------------------------------------
// RESET parachute
const RESET_PHASES = ['none', 'lift', 'fall', 'land'];
const CHUTE_Y = 2.35; // canopy rim height above the kart origin when fully open
function buildParachute(hero, outline, real = false) {
  const accent = new THREE.Color(hero.colors.accent === '#111111' ? '#ff4d6d' : hero.colors.accent);
  const main = new THREE.Color(hero.colors.main);
  const white = new THREE.Color('#fffaf0');
  const gores = 10;
  const parts = [];
  // canopy: shallow dome of gores alternating accent / white (one piece per gore keeps the
  // stripes crisp), slightly scalloped rim; plus a darker flipped copy for the underside
  const shape = (g) => {
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = pos.getY(i);
      const a = Math.atan2(z, x);
      const rim = 1 - Math.max(0, Math.min(1, (y - 0.3) / 0.9));
      const scallop = 1 + 0.06 * rim * Math.abs(Math.sin(a * gores * 0.5));
      pos.setXYZ(i, x * scallop, y * 0.62, z * scallop);
    }
    g.computeVertexNormals();
    return g;
  };
  for (let i = 0; i < gores; i++) {
    const len = (Math.PI * 2) / gores;
    const top = shape(new THREE.SphereGeometry(1.2, 4, 7, i * len, len, 0, Math.PI * 0.42));
    const under = top.clone();
    const idx = under.index;
    for (let j = 0; j < idx.count; j += 3) {
      const t = idx.getX(j);
      idx.setX(j, idx.getX(j + 2));
      idx.setX(j + 2, t);
    }
    const nn = under.attributes.normal;
    for (let j = 0; j < nn.count; j++) nn.setXYZ(j, -nn.getX(j), -nn.getY(j), -nn.getZ(j));
    under.scale(0.985, 0.985, 0.985);
    parts.push({ g: top, k: i % 2 ? 'accent' : 'white' }, { g: under, k: i % 2 ? 'accentDk' : 'whiteDk' });
  }
  // vent cap on top + 4 lines to the kart corners + a little harness ring
  parts.push({ g: xf(new THREE.SphereGeometry(0.16, 12, 6), [0, 1.2 * 0.62, 0], [0, 0, 0], [1, 0.5, 1]), k: 'main' });
  const rimY = Math.cos(Math.PI * 0.42) * 1.2 * 0.62;
  const rimR = Math.sin(Math.PI * 0.42) * 1.2;
  for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const a = Math.atan2(sz, sx);
    parts.push({ g: tube([Math.cos(a) * rimR * 0.95, rimY, Math.sin(a) * rimR * 0.95], [0.32 * sx, -CHUTE_Y + 0.95, 0.24 * sz], 0.009, 4), k: 'line' });
  }
  parts.push({ g: xf(new THREE.TorusGeometry(0.12, 0.025, 5, 12), [0, -CHUTE_Y + 0.95, 0], [Math.PI / 2, 0, 0]), k: 'line' });
  const pal = { accent, accentDk: accent.clone().multiplyScalar(0.62), white, whiteDk: white.clone().multiplyScalar(0.7), top: main, main, line: new THREE.Color('#2a2238') };
  const geo = mergeParts(parts, pal);
  const mat = real
    ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0, side: THREE.DoubleSide, name: 'realChute' })
    : makeToonMaterial({ vertexColors: true, rim: 0.3 });
  const canopy = new THREE.Mesh(geo, mat);
  canopy.name = 'parachuteCanopy';
  canopy.castShadow = real;
  const root = new THREE.Group();
  root.name = 'parachute';
  root.position.y = CHUTE_Y;
  root.visible = false;
  root.add(canopy);
  if (outline) addOutline(canopy, { thickness: 0.02 });
  root.userData = { canopy, dispose() { geo.dispose(); if (real) mat.dispose(); } };
  return root;
}

function updateParachute(group, kart, dt) {
  const ud = group.userData;
  const a = ud.anim;
  const rt = kart?.resetTicks ?? 0;
  if (rt > 0) {
    a.autoReset = true;
    const ph = rt > 26 ? (a.reset === 'none' || a.reset === 'land' ? 'lift' : 'fall') : 'land';
    if (ph !== a.reset) ud.setResetState(ph);
    if (a.reset === 'lift' && a.chuteOpen > 0.8) a.reset = 'fall';
  } else if (a.autoReset) {
    a.autoReset = false;
    ud.setResetState('none');
  }
  const P = ud.parachute;
  if (!P) return;
  const target = a.reset === 'lift' || a.reset === 'fall' ? 1 : 0;
  const k = a.reset === 'lift' ? 260 : 120;
  const h = Math.min(dt, 1 / 60);
  for (let t = 0; t < dt - 1e-6; t += h) {
    const st = Math.min(h, dt - t);
    a.chuteV += ((target - a.chuteOpen) * k - a.chuteV * 14) * st;
    a.chuteOpen += a.chuteV * st;
  }
  a.chuteOpen = Math.max(0, Math.min(1.25, a.chuteOpen));
  a.t2 += dt;
  const o = a.chuteOpen;
  P.visible = o > 0.03 && a.reset !== 'none';
  if (!P.visible) return;
  // open: wide and high; collapsing: flattens and sinks onto the kart
  const sway = a.reset === 'fall' ? 1 : 0.3;
  P.position.y = 0.95 + (CHUTE_Y - 0.95) * Math.min(1, o);
  P.scale.set(0.3 + 0.7 * o, 0.25 + 0.75 * Math.min(1, o), 0.3 + 0.7 * o);
  P.rotation.x = Math.sin(a.t2 * 2.3) * 0.08 * sway;
  P.rotation.z = Math.cos(a.t2 * 1.9) * 0.07 * sway;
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
  if (group.userData.mode === 'realistic') return updateKartReal(group, kart, dt);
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
  updateParachute(group, kart, dt);
  if (a.reset === 'fall' || a.reset === 'lift') setExpr(ud, a, 'shocked', 0.6);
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
  disposeHeroCaches();
  wheelHullGeo?.dispose();
  wheelHullGeo = null;
}


// =======================================================================================
// REALISTIC kart (REALISM.md section 4): real body + real wheels + helmeted driver.
// Same userData contract as the cartoon kart; the sprung body pivots at axle height.
const REAL_PIVOT_Y = 0.14;
const REAL_MAX_STEER = 0.36; // road-wheel angle at full steer (rad)
const REAL_SW_LOCK = 0.95; // steering wheel angle at full steer (rad)
const _rm = new THREE.Matrix4();
const _rf = new THREE.Matrix4().makeRotationY(Math.PI);
const _rs = new THREE.Matrix4();

function makeKartReal(livery, opts = {}) {
  livery = { ...DEFAULT_PLAYER_LIVERY, ...livery };
  const character = defaultHeroFor(livery);
  const bodyId = defaultBodyFor(livery);
  livery.character = character;
  livery.body = bodyId;
  const realBodyId = REAL_BODY_OF[bodyId] || 'open';
  const hero = characterById(character);
  const quality = opts.quality || 'medium';
  const lite = opts.hero !== 'full';
  const g = new THREE.Group();
  g.name = 'kart';

  const body = new THREE.Group();
  body.name = 'body';
  body.position.y = REAL_PIVOT_Y;
  g.add(body);
  const bodyInner = new THREE.Group();
  bodyInner.position.y = -REAL_PIVOT_Y;
  body.add(bodyInner);

  const shellGroup = makeKartBodyReal(realBodyId, { color: livery.color, coin: livery.coin, number: livery.number, quality, lite });
  bodyInner.add(shellGroup);
  const layout = shellGroup.userData.layout;
  const steeringWheel = shellGroup.userData.steeringWheel;

  const driverRoot = makeCharacterReal(character, {
    quality, detail: lite ? 'lite' : 'full', number: livery.number,
    wheel: { center: [layout.steer.x - layout.seat[0], layout.steer.y - layout.seat[1], 0], radius: layout.steer.r * 0.93, tilt: layout.steer.tilt },
  });
  const driver = new THREE.Group();
  driver.name = 'driver';
  driver.position.set(layout.seat[0], layout.seat[1], 0);
  driver.add(driverRoot);
  bodyInner.add(driver);
  const head = driverRoot.userData.head;

  // wheels: 4 pivots (spin rotation.z, steer rotation.y); bots draw them as ONE InstancedMesh
  const wheelSet = makeWheelsReal(realBodyId, { lite, quality });
  const wheels = wheelSet.pivots;
  for (const w of wheels) g.add(w);
  let wheelMesh = null;
  let wheelMat = null;
  if (lite) {
    wheelMat = REAL_MATS().lite;
    wheelMesh = new THREE.InstancedMesh(wheelSet.mergedGeo, wheelMat, 4);
    wheelMesh.name = 'wheels';
    wheelMesh.frustumCulled = false;
    wheelMesh.castShadow = true;
    const syncWheels = () => {
      for (let i = 0; i < 4; i++) {
        const p = wheels[i];
        p.updateMatrix();
        _rm.copy(p.matrix);
        if (p.userData.side < 0) _rm.multiply(_rf);
        const sc = p.userData.instScale;
        if (sc) _rm.multiply(_rs.makeScale(sc[0], sc[1], sc[2]));
        wheelMesh.setMatrixAt(i, _rm);
      }
      wheelMesh.instanceMatrix.needsUpdate = true;
    };
    syncWheels();
    const baseUpdate = wheelMesh.updateMatrixWorld.bind(wheelMesh);
    wheelMesh.updateMatrixWorld = (force) => {
      syncWheels();
      baseUpdate(force);
    };
    g.add(wheelMesh);
  }

  const anim = {
    spinF: 0, spinR: 0, lat: 0, lon: 0, prevSpeed: null, steer: 0, t: 0, sy: 0, syV: 0, lift: 0,
    sq: 0, sqV: 0, popT: 9, prevSpin: 0, prevSlow: 0, prevBoost: 0, prevOnGround: true, prevVy: 0,
    prevPlace: 0, expr: 'focused', exprHold: 0, wallCd: 0,
    reset: 'none', chuteOpen: 0, chuteV: 0, autoReset: false, t2: Math.random() * 10,
  };
  const ud = g.userData;
  ud.mode = 'realistic';
  ud.real = true;
  ud.livery = livery;
  ud.character = character;
  ud.bodyId = bodyId;
  ud.realBodyId = realBodyId;
  ud.engineKind = shellGroup.userData.engineKind;
  ud.hero = driverRoot;
  ud.realHero = !lite;
  ud.wheels = wheels;
  ud.frontWheels = [wheels[0], wheels[1]];
  ud.rearWheels = [wheels[2], wheels[3]];
  ud.wheelRadius = { front: REAL_WHEELS.front.r, rear: REAL_WHEELS.rear.r };
  ud.driver = driver;
  ud.head = head;
  ud.body = body;
  ud.shell = shellGroup;
  ud.steeringWheel = steeringWheel;
  ud.anim = anim;
  ud.setOutlines = () => {}; // no inverted hulls in realistic mode
  ud.setBrake = shellGroup.userData.setBrake;
  ud.update = (kart, dt) => updateKart(g, kart, dt);
  ud.parachute = null;
  ud.setResetState = (phase) => {
    const ph = RESET_PHASES.includes(phase) ? phase : 'none';
    if (ph !== 'none' && !ud.parachute) {
      ud.parachute = buildParachute(hero, false, true);
      g.add(ud.parachute);
    }
    if (ph === 'lift' && anim.reset !== 'lift' && anim.reset !== 'fall') anim.chuteOpen = 0.05;
    anim.reset = ph;
    return g;
  };
  ud.resetState = () => anim.reset;
  ud.dispose = () => {
    ud.parachute?.userData.dispose();
    shellGroup.userData.dispose();
    driverRoot.userData.dispose();
    wheelSet.dispose();
    wheelMesh?.dispose();
  };
  g.traverse((o) => {
    if (o.isMesh) o.castShadow = true;
  });
  return g;
}

function setExprReal(ud, a, name, hold) {
  if (a.expr === 'dizzy' && name !== 'dizzy' && a.exprHold > 0) return;
  a.expr = name;
  a.exprHold = Math.max(hold, 0.6);
  ud.hero?.setExpression?.(name, name === 'focused' ? 0 : a.exprHold);
}

/** Realistic animation: wheels, steering wheel, g-sprung chassis, inner-wheel lift, brake light,
 *  helmet visor / expressions. Render-only (Math.* is fine here). */
export function updateKartReal(group, kart, dt = 1 / 60) {
  const ud = group.userData;
  const a = ud.anim;
  if (!a || !kart) return;
  dt = Math.min(Math.max(dt, 0), 0.1);
  const speed = kart.speed ?? Math.hypot(kart.vx || 0, kart.vz || 0);
  const steer = Math.max(-1, Math.min(1, kart.steer || 0));
  const slip = Math.abs(kart.slip || 0);
  const boosting = kart.boostTicks > 0;
  const rearExtra = 1 + Math.min(0.5, slip * 1.2) + (boosting ? 0.15 : 0);
  a.spinF = (a.spinF + (speed / REAL_WHEELS.front.r) * dt) % (Math.PI * 2);
  a.spinR = (a.spinR + ((speed * rearExtra) / REAL_WHEELS.rear.r) * dt) % (Math.PI * 2);
  ud.wheels[0].rotation.z = ud.wheels[1].rotation.z = -a.spinF;
  ud.wheels[2].rotation.z = ud.wheels[3].rotation.z = -a.spinR;
  const ks = 1 - Math.exp(-dt * 14);
  a.steer += (steer - a.steer) * ks;
  ud.frontWheels[0].rotation.y = ud.frontWheels[1].rotation.y = -a.steer * REAL_MAX_STEER;
  ud.steeringWheel.rotation.x = a.steer * REAL_SW_LOCK;
  // g-forces (sim snapshots carry latG / longG; fall back to v * yawRate and dv/dt)
  const latAcc = kart.latG !== undefined ? kart.latG * 9.81 : speed * (kart.yawRate || 0);
  let lonAcc = kart.longG !== undefined ? kart.longG * 9.81 : 0;
  if (kart.longG === undefined && a.prevSpeed !== null && dt > 0) lonAcc = (speed - a.prevSpeed) / dt;
  a.prevSpeed = speed;
  const kf = 1 - Math.exp(-dt * 7);
  a.lat += (Math.max(-20, Math.min(20, latAcc)) - a.lat) * kf;
  a.lon += (Math.max(-15, Math.min(15, lonAcc)) - a.lon) * kf;
  // stiff chassis: a degree or two of roll, a little dive under braking
  ud.body.rotation.x = Math.max(-0.045, Math.min(0.045, -a.lat * 0.0026));
  ud.body.rotation.z = Math.max(-0.035, Math.min(0.035, a.lon * 0.0028));
  // inner rear wheel lift (cornering load transfer from the sim)
  a.lift += ((kart.lift || 0) - a.lift) * (1 - Math.exp(-dt * 16));
  ud.shell.userData.lift(ud.wheels, a.lift);
  ud.setBrake?.(kart.brake || 0);

  // ---- events from snapshot edges
  const hit = kart.spinTicks > 0 && !(a.prevSpin > 0);
  const slowed = kart.slowTicks > 0 && !(a.prevSlow > 0);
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

  // ---- suspension bounce (landing / hit): a damped spring on the chassis height only
  if (landing) a.syV -= 1.4 * landing + 0.3;
  if (hit) a.syV -= 0.9;
  if (wall) a.syV -= 0.5;
  const h = Math.min(dt, 1 / 30);
  for (let t = 0; t < dt - 1e-6; t += h) {
    const st = Math.min(h, dt - t);
    a.syV += (-260 * a.sy - 18 * a.syV) * st;
    a.sy = Math.max(-0.05, Math.min(0.03, a.sy + a.syV * st));
  }
  ud.body.position.y = REAL_PIVOT_Y + a.sy;

  // ---- expressions: focused is the resting face; the visor flips for happy / shocked / dizzy
  a.exprHold = Math.max(0, a.exprHold - dt);
  if (kart.spinTicks > 0) setExprReal(ud, a, 'dizzy', 0.6);
  else if (hit || slowed || wall) setExprReal(ud, a, 'angry', 1.0);
  else if (landing > 0.4) setExprReal(ud, a, 'shocked', 0.6);
  let overtake = false;
  if (kart.place && a.prevPlace) {
    if (kart.place < a.prevPlace) {
      overtake = true;
      setExprReal(ud, a, 'happy', 1.2);
    } else if (kart.place > a.prevPlace && a.expr !== 'dizzy') setExprReal(ud, a, 'angry', 0.8);
  }
  a.prevPlace = kart.place || 0;
  if (a.exprHold <= 0 && a.expr !== 'focused' && !(kart.spinTicks > 0)) a.expr = 'focused';

  // ---- driver: thrown outward by lateral g, pushed back by acceleration (small)
  ud.driver.rotation.x = Math.max(-0.07, Math.min(0.07, -a.lat * 0.0016));
  ud.driver.rotation.z = Math.max(-0.05, Math.min(0.05, -a.lon * 0.0024));
  updateParachute(group, kart, dt);
  if (a.reset === 'fall' || a.reset === 'lift') setExprReal(ud, a, 'shocked', 0.6);
  ud.hero?.update?.(dt, {
    steer: a.steer, accel: kart.throttle ?? Math.min(1, speed / 20), hit, boost: boosting,
    overtake: false, finish: !!kart.finished, wheelAngle: ud.steeringWheel.rotation.x,
  });
}
