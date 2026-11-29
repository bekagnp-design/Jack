// Hero SKILL visuals (ROUND3.md sections 4.4 and 7.2). Render-only, original procedural art.
//
// CONTRACT
//   createSkillFx(scene, {quality='medium', getKartObject(kartId) -> Object3D|null, track?}) -> {
//     event(e, snapshot)              skill_use / skill_hit / skill_end / skill_land / skill_steal /
//                                     trap_drop / reset_start / reset_land / hop / drift_end
//     sync(prevSnap, snap, alpha, dt) tethers, ram shields, bounce stretch, drift sparks, traps
//                                     (snapshot.items type 'trap'), RESET parachute state on the
//                                     kart models (userData.setResetState), landing squash and
//                                     the ghost blink after a reset
//     trigger(heroId, kartSnapshot, targetSnapshot?)  fire a hero's skill visual right now
//                                     (showrooms, tests, online puppets without events)
//     update(dt, snapshot)            == sync(null, snapshot, 1, dt)
//     setQuality(q), reset(), activeCount(), dispose()
//   }
//   Eight behaviour rigs (burst, smash spin, smash push, grapple, trap, ram, bounce, magnet)
//   re-skinned per hero by SKILLS[id] (colour, words, props): see FLAVOUR below.
//
// Budget: everything is pooled and built once (no allocation per event after warm-up).
// Draw calls only while something is active: particles (1), billboard words (1), tethers (1),
// trap skins (<= 3), prop rigs (<= 4 visible at once) -> worst case 10.
import * as THREE from 'three';
import { SKILLS, HERO_SKILL } from '../sim/skills.js';
import { makeToonMaterial } from './toon.js';
import { mergeParts, xf, tube, roundBox, sphere, cyl } from './kart-bodies.js';

const PI = Math.PI;
const TAU = PI * 2;
const TICK = 1 / 60;

// ---------------------------------------------------------------------------------------
// Per-skill flavour: colours, words, trail particle kind, prop rig
const FLAVOUR = {
  much_wow: { col: '#ffc83d', col2: '#fff1a8', words: ['WOW', 'MUCH FAST', 'VERY ZOOM'], trail: 'streak' },
  leg_day: { col: '#7cff4d', col2: '#ffffff', words: ['LEG DAY!'], trail: 'streak', ring: '#7cff4d' },
  zoomies: { col: '#ff8fab', col2: '#ffffff', words: ['ZOOMIES!'], trail: 'paw' },
  gas_gas: { col: '#9be15d', col2: '#d8f7a8', words: ['GAS GAS!'], trail: 'puff' },
  bonk_bat: { col: '#c4823f', col2: '#ffd21f', words: ['BONK!'], rig: 'bat' },
  headbutt: { col: '#ffc83d', col2: '#ffffff', words: ['GOAT!'], rig: 'horns' },
  nut_cracker: { col: '#e8c07a', col2: '#a8642a', words: ['CRACK!'], rig: 'peanut' },
  sonic_pop: { col: '#ff4d6d', col2: '#ffffff', words: ['POP!'], pixel: false },
  mog_stare: { col: '#61f3ff', col2: '#1b1030', words: ['STARE'], pixel: true },
  tongue_grapple: { col: '#ff6f91', col2: '#ff9bb5', words: ['LICK!'], tether: 0.09, tip: 'splat' },
  sticky_lick: { col: '#ffb3c7', col2: '#ff6f91', words: ['SPLAT!'], tether: 0.07, tip: 'splat', wobble: 1 },
  yarn_hook: { col: '#7cc7ff', col2: '#3a6ea8', words: ['YOINK!'], tether: 0.025, tip: 'yarn' },
  ice_slide: { col: '#a8f0ff', col2: '#ffffff', words: ['ICE!'] },
  chill_puddle: { col: '#3b7bf0', col2: '#9ec5ff', words: ['CHILL'] },
  hat_trap: { col: '#ff8fc0', col2: '#ffffff', words: ['HAT!'] },
  viking_ram: { col: '#cfd6e4', col2: '#ffc83d', words: ['CHARGE!'], rig: 'shield' },
  samurai_dash: { col: '#e23b3b', col2: '#ffffff', words: ['SLASH!'], rig: 'slash' },
  boing: { col: '#2fc3e8', col2: '#ffffff', words: ['BOING!'] },
  coin_magnet: { col: '#3a8bff', col2: '#ff4d4d', words: ['YOINK!'], rig: 'magnet' },
  fetch: { col: '#ffffff', col2: '#1b1030', words: ['FETCH!'], rig: 'dog' },
};
const WORDS = [...new Set(Object.values(FLAVOUR).flatMap((f) => f.words).concat(['POW', 'RESET']))];
const ITEM_COLORS = { rocket: '#ff4d4d', oil: '#3a3150', turbo: '#ffd21f', shield: '#61f3ff', bomb: '#7a3cff', ball: '#ff8c1a' };

// ---------------------------------------------------------------------------------------
// Instanced, per-instance colour + alpha, optional camera-facing billboards / texture atlas
const VERT = /* glsl */ `
attribute vec4 aColor;
attribute vec4 aUv;
varying vec4 vColor;
varying vec2 vUv;
varying float vShade;
uniform float uBillboard;
void main() {
  vColor = aColor;
  vUv = aUv.xy + uv * aUv.zw;
  vec4 mv;
  if (uBillboard > 0.5) {
    vec4 c = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float sx = length(instanceMatrix[0].xyz);
    float sy = length(instanceMatrix[1].xyz);
    mv = c + vec4(position.x * sx, position.y * sy, 0.0, 0.0);
    vShade = 1.0;
  } else {
    mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vec3 n = normalize(mat3(instanceMatrix) * normal);
    vShade = 0.72 + 0.28 * max(n.y, 0.0) + 0.1 * n.x;
  }
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
uniform sampler2D map;
uniform float uUseMap;
varying vec4 vColor;
varying vec2 vUv;
varying float vShade;
void main() {
  vec4 c = vec4(vColor.rgb * vShade, vColor.a);
  if (uUseMap > 0.5) c *= texture2D(map, vUv);
  if (c.a < 0.02) discard;
  gl_FragColor = c;
  #include <colorspace_fragment>
}`;

class Pool {
  constructor(parent, geo, max, { billboard = false, map = null, additive = false, name = 'fxPool' } = {}) {
    this.max = max;
    const g = geo;
    this.aColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.aUv = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    for (let i = 0; i < max; i++) this.aUv.setXYZW(i, 0, 0, 1, 1);
    g.setAttribute('aColor', this.aColor);
    g.setAttribute('aUv', this.aUv);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT,
      fragmentShader: FRAG,
      uniforms: { uBillboard: { value: billboard ? 1 : 0 }, map: { value: map }, uUseMap: { value: map ? 1 : 0 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.InstancedMesh(g, this.mat, max);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.visible = false;
    this.mesh.renderOrder = billboard ? 12 : 10;
    this.mesh.userData.noOutline = true;
    parent.add(this.mesh);
    this.items = [];
    for (let i = 0; i < max; i++) this.items.push(newParticle());
    this.n = 0;
  }
  spawn() {
    if (this.n >= this.max) { // recycle the oldest-looking one (lowest remaining life)
      let k = 0;
      for (let i = 1; i < this.n; i++) if (this.items[i].life < this.items[k].life) k = i;
      return resetParticle(this.items[k]);
    }
    return resetParticle(this.items[this.n++]);
  }
  update(dt, cam) {
    const m = this.mesh;
    let i = 0;
    while (i < this.n) {
      const p = this.items[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.n--;
        const t = this.items[i];
        this.items[i] = this.items[this.n];
        this.items[this.n] = t;
        continue;
      }
      stepParticle(p, dt);
      i++;
    }
    for (let j = 0; j < this.n; j++) {
      const p = this.items[j];
      writeParticle(p, m, j, this.aColor, this.aUv);
    }
    m.count = this.n;
    m.visible = this.n > 0;
    if (this.n) {
      m.instanceMatrix.needsUpdate = true;
      this.aColor.needsUpdate = true;
      this.aUv.needsUpdate = true;
    }
    void cam;
  }
  clear() { this.n = 0; this.mesh.count = 0; this.mesh.visible = false; }
  dispose() { this.mesh.geometry.dispose(); this.mat.dispose(); this.mesh.removeFromParent(); }
}

function newParticle() {
  return {
    pos: new THREE.Vector3(), vel: new THREE.Vector3(), color: new THREE.Color(), alpha: 1,
    age: 0, life: 1, s0: 1, s1: 1, sy: 1, grav: 0, drag: 0, rotY: 0, spin: 0, tiltX: 0,
    uv: [0, 0, 1, 1], pop: false, fadeIn: 0, stretchDir: null, flat: false, follow: null, off: new THREE.Vector3(),
  };
}
function resetParticle(p) {
  p.vel.set(0, 0, 0); p.alpha = 1; p.age = 0; p.life = 1; p.s0 = 1; p.s1 = 1; p.sy = 1; p.grav = 0; p.drag = 0;
  p.rotY = 0; p.spin = 0; p.tiltX = 0; p.uv = UV_FULL; p.pop = false; p.fadeIn = 0; p.stretch = 0; p.flat = false; p.follow = null;
  return p;
}
const UV_FULL = [0, 0, 1, 1];
function stepParticle(p, dt) {
  if (p.drag) p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
  p.vel.y -= p.grav * dt;
  p.pos.addScaledVector(p.vel, dt);
  p.rotY += p.spin * dt;
}
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
function writeParticle(p, mesh, i, aColor, aUv) {
  const t = p.age / p.life;
  let sc = p.s0 + (p.s1 - p.s0) * t;
  if (p.pop) { // comic pop-in with overshoot (ease-out-back), then a small wobble
    const k = Math.min(1, p.age / 0.2);
    const c1 = 1.70158;
    sc *= k < 1 ? Math.max(0.05, 1 + (c1 + 1) * (k - 1) ** 3 + c1 * (k - 1) ** 2) : 1 + 0.06 * Math.sin(p.age * 18) * Math.exp(-p.age * 4);
  }
  _e.set(p.tiltX, p.rotY, 0);
  _q.setFromEuler(_e);
  if (p.stretch) _s.set(sc * p.stretch, sc * p.sy, sc);
  else _s.set(sc, sc * p.sy, sc);
  _p.copy(p.pos);
  if (p.follow) _p.add(p.follow.position);
  _m.compose(_p, _q, _s);
  mesh.setMatrixAt(i, _m);
  const fadeOut = 1 - Math.max(0, (t - 0.65) / 0.35);
  const fadeIn = p.fadeIn ? Math.min(1, p.age / p.fadeIn) : 1;
  aColor.setXYZW(i, p.color.r, p.color.g, p.color.b, p.alpha * fadeOut * fadeIn);
  aUv.setXYZW(i, p.uv[0], p.uv[1], p.uv[2], p.uv[3]);
}

// ---------------------------------------------------------------------------------------
// Word atlas (our own chunky lettering with an ink outline, like comic.js)
function makeWordAtlas() {
  const W = 1024;
  const H = 512;
  const cw = 256;
  const ch = 64;
  let cv = null;
  if (typeof document !== 'undefined' && document.createElement) {
    cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
  } else if (typeof OffscreenCanvas !== 'undefined') cv = new OffscreenCanvas(W, H);
  const uvs = new Map();
  const ctx = cv?.getContext?.('2d');
  WORDS.forEach((w, i) => {
    const cx = (i % 4) * cw;
    const cy = Math.floor(i / 4) * ch;
    uvs.set(w, [cx / W, 1 - (cy + ch) / H, cw / W, ch / H]);
    if (!ctx) return;
    const fl = Object.values(FLAVOUR).find((f) => f.words.includes(w));
    let fill = fl ? fl.col : '#ffd21f';
    if (fill === '#ffffff') fill = '#fffaf0';
    ctx.save();
    ctx.translate(cx + cw / 2, cy + ch / 2 + 2);
    ctx.font = '900 46px "Arial Rounded MT Bold", "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const mw = ctx.measureText(w).width;
    if (mw > cw - 24) ctx.scale((cw - 24) / mw, 1);
    ctx.lineJoin = 'round';
    ctx.lineWidth = 11;
    ctx.strokeStyle = '#1b1030';
    ctx.strokeText(w, 0, 0);
    ctx.fillStyle = fill;
    ctx.fillText(w, 0, 0);
    ctx.restore();
  });
  let tex = null;
  if (cv) {
    tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
  }
  return { tex, uvs, aspect: cw / ch };
}

// ---------------------------------------------------------------------------------------
// Prop rigs (vertex-coloured toon meshes, built once, reused)
function geoBat() {
  const P = [];
  P.push({ g: tube([0, 0, 0], [0, 0, 1.4], 0.06, 10, 0.13), k: '#d9934f' });
  P.push({ g: xf(sphere(0.13, 12, 8), [0, 0, 1.4]), k: '#d9934f' });
  P.push({ g: tube([0, 0, -0.05], [0, 0, 0.25], 0.065, 10), k: '#e23b3b' });
  P.push({ g: xf(sphere(0.08, 8, 6), [0, 0, -0.06], [0, 0, 0], [1, 1, 0.5]), k: '#2a2238' });
  return mergeParts(P);
}
function geoHorns() { // golden horn arc (a swept crescent) + two curled tips
  const P = [];
  P.push({ g: xf(new THREE.TorusGeometry(1.6, 0.12, 8, 28, PI * 0.9), [0, 0, 0], [PI / 2, 0, -PI * 0.45]), k: '#ffc83d' });
  P.push({ g: xf(new THREE.TorusGeometry(1.6, 0.05, 6, 28, PI * 0.9), [0, 0.1, 0], [PI / 2, 0, -PI * 0.45]), k: '#fff1a8' });
  return mergeParts(P);
}
function geoPeanut() {
  const P = [];
  const shell = (x, y, z) => (Math.sin(y * 18) * Math.sin(z * 18) > 0.55 ? '#c99a52' : '#e8c07a');
  P.push({ g: xf(sphere(0.55, 16, 12), [0, 0.55, 0], [0, 0, 0], [1, 1.05, 0.95]), k: shell });
  P.push({ g: xf(sphere(0.48, 16, 12), [0, 1.45, 0], [0, 0, 0], [1, 1.05, 0.95]), k: shell });
  P.push({ g: xf(new THREE.TorusGeometry(0.38, 0.12, 8, 16), [0, 1.0, 0], [PI / 2, 0, 0]), k: '#c99a52' });
  return mergeParts(P);
}
function geoShield() { // round viking shield + stubby horns, faces +x
  const P = [];
  P.push({ g: xf(cyl(0.62, 0.62, 0.08, 24), [0, 0, 0], [0, 0, PI / 2]), k: (x, y, z) => (Math.hypot(y, z) > 0.55 ? '#cfd6e4' : Math.floor((z + 0.62) / 0.22) % 2 ? '#c07a3a' : '#a8642a') });
  P.push({ g: xf(sphere(0.16, 12, 8), [0.05, 0, 0], [0, 0, 0], [0.6, 1, 1]), k: '#ffc83d' });
  for (const s of [-1, 1]) P.push({ g: tube([0, 0.35, 0.45 * s], [0.25, 0.85, 0.75 * s], 0.11, 8, 0.02), k: '#fff6e0' });
  return mergeParts(P);
}
function geoSlash() { // red crescent blade wedge, faces +x
  const P = [];
  P.push({ g: xf(new THREE.TorusGeometry(0.9, 0.06, 6, 24, PI * 0.8), [0, 0, 0], [0, PI / 2, PI * 0.6]), k: '#e23b3b' });
  P.push({ g: xf(new THREE.TorusGeometry(0.75, 0.035, 6, 24, PI * 0.7), [0.05, 0, 0], [0, PI / 2, PI * 0.65]), k: '#ffffff' });
  return mergeParts(P);
}
function geoMagnet() { // blue horseshoe with red-white tips, opening down
  const P = [];
  P.push({ g: xf(new THREE.TorusGeometry(0.42, 0.16, 10, 20, PI), [0, 0, 0], [0, 0, 0]), k: '#3a8bff' });
  for (const s of [-1, 1]) {
    P.push({ g: xf(cyl(0.16, 0.16, 0.3, 12), [0.42 * s, -0.15, 0]), k: '#3a8bff' });
    P.push({ g: xf(cyl(0.165, 0.165, 0.16, 12), [0.42 * s, -0.38, 0]), k: '#ff4d4d' });
    P.push({ g: xf(cyl(0.165, 0.165, 0.06, 12), [0.42 * s, -0.48, 0]), k: '#fffaf0' });
  }
  return mergeParts(P);
}
function geoDog() { // ink doodle pup carrying the item (DOGS fetch)
  const P = [];
  P.push({ g: xf(sphere(0.3, 12, 8), [0, 0.35, 0], [0, 0, 0], [1.3, 0.85, 0.85]), k: '#ffffff' });
  P.push({ g: xf(sphere(0.24, 12, 8), [0.38, 0.62, 0]), k: '#ffffff' });
  P.push({ g: xf(sphere(0.1, 8, 6), [0.6, 0.58, 0]), k: '#ffffff' });
  P.push({ g: xf(sphere(0.045, 6, 4), [0.69, 0.6, 0]), k: '#1b1030' });
  P.push({ g: xf(sphere(0.1, 8, 6), [0.32, 0.72, 0.2], [0.4, 0, 0], [0.6, 1.4, 0.5]), k: '#1b1030' });
  P.push({ g: xf(sphere(0.1, 8, 6), [0.32, 0.72, -0.2], [-0.4, 0, 0], [0.6, 1.4, 0.5]), k: '#ffffff' });
  for (const s of [-1, 1]) for (const x of [-0.22, 0.2]) P.push({ g: tube([x, 0.25, 0.14 * s], [x + 0.04, 0.02, 0.15 * s], 0.05, 6), k: '#ffffff' });
  P.push({ g: tube([-0.36, 0.42, 0], [-0.56, 0.62, 0], 0.04, 6, 0.02), k: '#ffffff' });
  P.push({ g: xf(new THREE.TorusGeometry(0.2, 0.035, 5, 12), [0.12, 0.5, 0], [0, PI / 2, 0]), k: '#38b6ff' });
  return mergeParts(P);
}
function geoYarn() {
  const P = [];
  P.push({ g: sphere(0.32, 14, 10), k: '#7cc7ff' });
  for (let i = 0; i < 4; i++) P.push({ g: xf(new THREE.TorusGeometry(0.32, 0.025, 4, 18), [0, 0, 0], [i * 0.8, i * 1.1, 0]), k: '#3a6ea8' });
  return mergeParts(P);
}
function geoTrap(skin) {
  const P = [];
  if (skin === 'ice') {
    P.push({ g: xf(cyl(1.9, 2.0, 0.06, 6), [0, 0.03, 0]), k: (x, y, z) => (Math.abs(x * 0.5 + z) < 0.25 || Math.abs(x - z * 0.3 - 0.8) < 0.12 ? '#ffffff' : '#a8f0ff') });
    for (const [x, z, r] of [[0.6, -0.4, 0.22], [-0.7, 0.5, 0.18], [0.1, 0.9, 0.14]]) P.push({ g: xf(new THREE.OctahedronGeometry(r, 0), [x, 0.12, z], [0.4, x, 0], [1, 0.7, 1]), k: '#e8fbff' });
  } else if (skin === 'hat') {
    const cap = new THREE.SphereGeometry(0.85, 24, 8, 0, TAU, 0, PI * 0.5);
    P.push({ g: xf(cap, [0, 0.12, 0], [0, 0, 0], [1, 0.85, 1]), k: (x, y, z) => (Math.cos(Math.atan2(z, x) * 14) > 0 ? '#ff8fc0' : '#e86fa4') });
    P.push({ g: xf(new THREE.TorusGeometry(0.86, 0.17, 8, 28), [0, 0.16, 0], [PI / 2, 0, 0]), k: (x, y) => (Math.cos(Math.atan2(y, x) * 22) > 0 ? '#ffa3cc' : '#e86fa4') });
    P.push({ g: xf(sphere(0.18, 10, 8), [0, 0.86, 0], [0, 0, 0], [1, 0.7, 1]), k: '#e86fa4' });
  } else { // goo puddle with bubbles (also the fallback for unknown skins)
    const blob = new THREE.CircleGeometry(1.9, 24);
    const p = blob.attributes.position;
    for (let i = 1; i < p.count; i++) {
      const a = Math.atan2(p.getY(i), p.getX(i));
      const r = 1 + 0.12 * Math.sin(a * 5) + 0.06 * Math.sin(a * 9 + 1);
      p.setXY(i, p.getX(i) * r, p.getY(i) * r);
    }
    blob.rotateX(-PI / 2);
    blob.translate(0, 0.04, 0);
    P.push({ g: blob, k: (x, y, z) => (Math.hypot(x, z) < 1.2 ? '#5b95ff' : '#3b7bf0') });
    for (const [x, z, r] of [[0.5, -0.3, 0.2], [-0.6, 0.4, 0.15], [0.2, 0.7, 0.12], [-0.2, -0.8, 0.1]]) P.push({ g: xf(sphere(r, 10, 6), [x, 0.06, z], [0, 0, 0], [1, 0.8, 1]), k: '#9ec5ff' });
  }
  return mergeParts(P);
}

// ---------------------------------------------------------------------------------------
export function createSkillFx(scene, { quality = 'medium', getKartObject = null, track = null } = {}) {
  const root = new THREE.Group();
  root.name = 'skillFx';
  scene.add(root);
  let q = quality;
  const rate = () => (q === 'low' ? 0.45 : q === 'high' ? 1.2 : 1);

  // pools
  const puffGeo = new THREE.IcosahedronGeometry(0.5, 1);
  const puffs = new Pool(root, puffGeo, 160, { name: 'fxPuffs' });
  const streakGeo = new THREE.BoxGeometry(1, 0.06, 0.06);
  const streaks = new Pool(root, streakGeo, 60, { name: 'fxStreaks', additive: true });
  const ringGeo = new THREE.TorusGeometry(1, 0.06, 4, 40).rotateX(PI / 2);
  const rings = new Pool(root, ringGeo, 16, { name: 'fxRings' });
  const pawGeo = (() => {
    const s = new THREE.Shape();
    s.absellipse(0, -0.05, 0.22, 0.18, 0, TAU);
    const g = new THREE.ShapeGeometry(s, 10);
    const toes = [[-0.2, 0.2], [-0.07, 0.3], [0.07, 0.3], [0.2, 0.2]].map(([x, y]) => {
      const t = new THREE.Shape();
      t.absellipse(x, y, 0.07, 0.085, 0, TAU);
      return new THREE.ShapeGeometry(t, 8);
    });
    const all = [g, ...toes].map((x) => x.rotateX(-PI / 2));
    const m = mergeGeoms(all);
    return m;
  })();
  const paws = new Pool(root, pawGeo, 40, { name: 'fxPaws' });
  const atlas = makeWordAtlas();
  const quad = new THREE.PlaneGeometry(atlas.aspect, 1);
  const words = new Pool(root, quad, 10, { billboard: true, map: atlas.tex, name: 'fxWords' });
  const pools = [puffs, streaks, rings, paws, words];

  // solid rigs (toon)
  const toon = makeToonMaterial({ vertexColors: true, rim: 0.35 });
  const rigGeos = {};
  const rigs = []; // {mesh, type, busy}
  const getRig = (type) => {
    let r = rigs.find((x) => x.type === type && !x.busy);
    if (!r) {
      if (rigs.filter((x) => x.type === type).length >= 3) return null;
      if (!rigGeos[type]) rigGeos[type] = { bat: geoBat, horns: geoHorns, peanut: geoPeanut, shield: geoShield, slash: geoSlash, magnet: geoMagnet, dog: geoDog, yarn: geoYarn }[type]();
      const mesh = new THREE.Mesh(rigGeos[type], toon);
      mesh.name = `skillRig_${type}`;
      mesh.visible = false;
      mesh.userData.noOutline = true;
      root.add(mesh);
      r = { mesh, type, busy: false };
      rigs.push(r);
    }
    r.busy = true;
    r.mesh.visible = true;
    r.mesh.scale.set(1, 1, 1);
    r.mesh.rotation.set(0, 0, 0);
    return r;
  };
  const freeRig = (r) => { if (r) { r.busy = false; r.mesh.visible = false; } };

  // tethers: instanced unit cylinders (y 0..1), toon shaded, colour per instance
  const tetherGeo = new THREE.CylinderGeometry(1, 1, 1, 8, 6, true).translate(0, 0.5, 0);
  const tetherMat = makeToonMaterial({ color: '#ffffff', rim: 0.3, shared: false });
  const tethers = new THREE.InstancedMesh(tetherGeo, tetherMat, 16);
  tethers.name = 'skillTethers';
  tethers.frustumCulled = false;
  tethers.count = 0;
  tethers.visible = false;
  tethers.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(16 * 3), 3);
  tethers.userData.noOutline = true;
  root.add(tethers);

  // traps: one instanced mesh per skin
  const trapMeshes = {};
  const trapMesh = (skin) => {
    const key = skin === 'ice' || skin === 'hat' ? skin : 'goo';
    if (!trapMeshes[key]) {
      const m = new THREE.InstancedMesh(geoTrap(key), toon, 8);
      m.name = `skillTrap_${key}`;
      m.frustumCulled = false;
      m.count = 0;
      m.userData.noOutline = true;
      root.add(m);
      trapMeshes[key] = m;
    }
    return trapMeshes[key];
  };

  // per-kart effect state
  const active = new Map(); // kartId -> {skill, fl, t, dur, rig, rig2, target, tetherLen, ...}
  const kartState = new Map(); // kartId -> {land, ghostWas, sparkAcc, bounceWas}
  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const col = new THREE.Color();
  let lastSnap = null;
  let time = 0;

  const kartById = (snap, id) => {
    if (!snap || !snap.karts || id === undefined || id === null || id < 0) return null;
    const k = snap.karts[id];
    if (k && k.id === id) return k;
    return snap.karts.find((x) => x.id === id) || null;
  };
  const kartObj = (id) => (getKartObject ? getKartObject(id) : null);
  const posOf = (k, out) => {
    const o = k ? kartObj(k.id) : null;
    if (o) return out.copy(o.position);
    return out.set(k?.x ?? 0, k?.y ?? 0, k?.z ?? 0);
  };
  const headingOf = (k) => {
    const o = k ? kartObj(k.id) : null;
    return o ? -o.rotation.y : k?.heading ?? 0;
  };

  // ---- spawners
  let realMode = false; // realistic mode: no comic words (setMode)
  const word = (text, at, up = 2.4, life = 1.1, scale = 0.62) => {
    if (realMode) return;
    const uv = atlas.uvs.get(text);
    if (!uv || !atlas.tex) return;
    const p = words.spawn();
    p.pos.copy(at).add(tmpC.set((Math.random() - 0.5) * 0.8, up, (Math.random() - 0.5) * 0.8));
    p.vel.set(0, 0.9, 0);
    p.drag = 1.5;
    p.life = life;
    p.s0 = scale;
    p.s1 = scale * 1.1;
    p.pop = true;
    p.color.set('#ffffff');
    p.uv = uv;
  };
  const puff = (at, color, { n = 6, speed = 2, size = 0.5, life = 0.7, up = 1, grav = -0.5, spread = 0.4 } = {}) => {
    const k = Math.max(1, Math.round(n * rate()));
    for (let i = 0; i < k; i++) {
      const p = puffs.spawn();
      const a = Math.random() * TAU;
      p.pos.copy(at).add(tmpC.set(Math.cos(a) * spread, Math.random() * 0.2, Math.sin(a) * spread));
      p.vel.set(Math.cos(a) * speed * (0.5 + Math.random() * 0.5), up * (0.5 + Math.random()), Math.sin(a) * speed * (0.5 + Math.random() * 0.5));
      p.drag = 2.5;
      p.grav = grav;
      p.life = life * (0.7 + Math.random() * 0.6);
      p.s0 = size * (0.6 + Math.random() * 0.5);
      p.s1 = p.s0 * 1.6;
      p.color.set(color);
      p.alpha = 0.95;
    }
  };
  const sparks = (at, color, n = 8, speed = 5, size = 0.12) => {
    const k = Math.max(1, Math.round(n * rate()));
    for (let i = 0; i < k; i++) {
      const p = puffs.spawn();
      const a = Math.random() * TAU;
      const e = Math.random() * 0.9;
      p.pos.copy(at);
      p.vel.set(Math.cos(a) * Math.cos(e) * speed, Math.sin(e) * speed + 1, Math.sin(a) * Math.cos(e) * speed);
      p.grav = 9;
      p.drag = 0.8;
      p.life = 0.45 + Math.random() * 0.3;
      p.s0 = size;
      p.s1 = size * 0.3;
      p.color.set(color);
    }
  };
  const ring = (at, color, { r0 = 0.6, r1 = 6, life = 0.5, y = 0.15, thick = 1 } = {}) => {
    const p = rings.spawn();
    p.pos.copy(at);
    p.pos.y += y;
    p.life = life;
    p.s0 = r0;
    p.s1 = r1;
    p.sy = thick;
    p.color.set(color);
    p.alpha = 0.95;
  };
  const pixelBurst = (at, color, n = 22, speed = 7) => {
    const k = Math.max(1, Math.round(n * rate()));
    for (let i = 0; i < k; i++) {
      const p = streaks.spawn();
      const a = (i / k) * TAU;
      p.pos.copy(at).add(tmpC.set(0, 0.5 + Math.random() * 0.6, 0));
      p.vel.set(Math.cos(a) * speed, 0.3, Math.sin(a) * speed);
      p.drag = 1.2;
      p.life = 0.6;
      p.s0 = 0.22;
      p.s1 = 0.12;
      p.stretch = 1.4;
      p.sy = 4;
      p.rotY = -a;
      p.color.set(i % 3 ? color : '#ffffff');
    }
  };
  const speedLines = (k, color, n = 2) => {
    const at = posOf(k, tmpA);
    const h = headingOf(k);
    const fx = Math.cos(h);
    const fz = Math.sin(h);
    for (let i = 0; i < n; i++) {
      if (Math.random() > rate()) continue;
      const p = streaks.spawn();
      const side = (Math.random() - 0.5) * 1.8;
      p.pos.set(at.x - fx * (1.1 + Math.random()) - fz * side, at.y + 0.25 + Math.random() * 0.9, at.z - fz * (1.1 + Math.random()) + fx * side);
      p.vel.set(-fx * 6, 0, -fz * 6);
      p.life = 0.28;
      p.s0 = 1.2;
      p.s1 = 0.4;
      p.rotY = -h;
      p.color.set(color);
      p.alpha = 0.9;
    }
  };

  // ---- casting
  function cast(skillId, k, target, snap) {
    const sk = SKILLS[skillId];
    const fl = FLAVOUR[skillId];
    if (!sk || !fl || !k) return;
    const at = posOf(k, new THREE.Vector3());
    const heroCtl = kartObj(k.id)?.userData?.hero;
    heroCtl?.skillPose?.(0.9);
    const prev = active.get(k.id);
    if (prev) endFx(k.id);
    const st = { skill: skillId, sk, fl, t: 0, dur: 1.8, rig: null, rig2: null, target: target ? target.id : -1, len: 0, at: at.clone(), heading: headingOf(k), wordT: 0 };
    word(fl.words[0], at);
    const arch = sk.archetype;
    if (arch === 'burst') {
      st.dur = 108 * TICK;
      if (fl.ring) ring(at, fl.ring, { r0: 0.5, r1: 4, life: 0.45 });
      puff(at, fl.col, { n: 8, speed: 3, size: 0.45 });
    } else if (arch === 'smash') {
      st.dur = 0.75;
      st.delay = 8 * TICK; // wind-up
      if (fl.rig) {
        st.rig = getRig(fl.rig);
        if (st.rig && fl.rig === 'peanut') st.rig.mesh.position.set(at.x, at.y + 6, at.z);
      }
      if (sk.variant === 'push') {
        for (let i = 0; i < 3; i++) ring(at, i === 1 ? fl.col2 : fl.col, { r0: 0.4 + i * 0.3, r1: 6.5 + i * 0.5, life: 0.45 + i * 0.12, y: 0.5 + i * 0.25, thick: 2.5 });
        if (fl.pixel) pixelBurst(at, fl.col);
        else sparks(tmpB.copy(at).setY(at.y + 0.9), fl.col, 14, 7, 0.16);
      }
    } else if (arch === 'grapple') {
      st.dur = target ? 84 * TICK : 0.6;
      st.len = 0;
    } else if (arch === 'trap') {
      st.dur = 0.5;
      puff(tmpB.copy(at), fl.col, { n: 10, speed: 2.5, size: 0.4 });
    } else if (arch === 'ram') {
      st.dur = sk.variant === 'bounce' ? 1.2 : 96 * TICK;
      if (fl.rig) st.rig = getRig(fl.rig);
      if (sk.variant === 'bounce') ring(at, fl.col, { r0: 0.4, r1: 3, life: 0.35 });
    } else if (arch === 'magnet') {
      st.dur = 0.9;
      st.rig = getRig(fl.rig === 'dog' ? 'dog' : 'magnet');
      if (st.rig && fl.rig === 'dog') st.rig.mesh.position.copy(at);
    }
    active.set(k.id, st);
    void snap;
  }

  function endFx(id) {
    const st = active.get(id);
    if (!st) return;
    freeRig(st.rig);
    freeRig(st.rig2);
    active.delete(id);
  }

  // ---- per frame
  let tetherN = 0;
  const _tm = new THREE.Matrix4();
  const _tq = new THREE.Quaternion();
  const _ts = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const _tsc = new THREE.Vector3();
  const vTo = new THREE.Vector3();
  const vEnd = new THREE.Vector3();
  function drawTether(a, b, radius, color, wobble = 0) {
    if (tetherN >= 16) return;
    const segs = wobble ? 4 : 1;
    for (let s = 0; s < segs && tetherN < 16; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      tmpC.lerpVectors(a, b, t0);
      _ts.lerpVectors(a, b, t1);
      if (wobble) {
        tmpC.y += Math.sin(t0 * PI) * 0.35 * Math.sin(time * 14 + t0 * 6) * wobble;
        _ts.y += Math.sin(t1 * PI) * 0.35 * Math.sin(time * 14 + t1 * 6) * wobble;
      }
      const d = tmpB.subVectors(_ts, tmpC);
      const len = d.length();
      if (len < 1e-4) continue;
      _tq.setFromUnitVectors(UP, d.multiplyScalar(1 / len));
      _tm.compose(tmpC, _tq, _tsc.set(radius, len, radius));
      tethers.setMatrixAt(tetherN, _tm);
      col.set(color);
      tethers.setColorAt(tetherN, col);
      tetherN++;
    }
  }

  function stepActive(id, st, snap, dt) {
    const k = kartById(snap, id) || kartById(lastSnap, id);
    st.t += dt;
    const at = k ? posOf(k, tmpA) : tmpA.copy(st.at);
    const h = k ? headingOf(k) : st.heading;
    const fx = Math.cos(h);
    const fz = Math.sin(h);
    const { sk, fl } = st;
    const arch = sk.archetype;
    if (arch === 'burst') {
      if (fl.trail === 'streak') speedLines(k || { x: at.x, y: at.y, z: at.z, heading: h }, fl.col, 2);
      else if (fl.trail === 'puff') {
        st.acc = (st.acc || 0) + dt * 18 * rate();
        while (st.acc > 1) {
          st.acc -= 1;
          puff(tmpB.set(at.x - fx * 1.2, at.y + 0.35, at.z - fz * 1.2), Math.random() < 0.5 ? fl.col : fl.col2, { n: 1, speed: 0.6, size: 0.5, life: 1.1, up: 0.6, spread: 0.2 });
        }
      } else if (fl.trail === 'paw') {
        st.acc = (st.acc || 0) + dt * 9;
        while (st.acc > 1) {
          st.acc -= 1;
          st.pawSide = -(st.pawSide || 1);
          const p = paws.spawn();
          p.pos.set(at.x - fx * 1.1 - fz * 0.35 * st.pawSide, at.y + 0.04, at.z - fz * 1.1 + fx * 0.35 * st.pawSide);
          p.rotY = -h - PI / 2;
          p.life = 1.4;
          p.s0 = 1.1;
          p.s1 = 1.0;
          p.color.set(fl.col);
        }
        if (Math.random() < 0.5 * rate()) speedLines(k || { x: at.x, y: at.y, z: at.z, heading: h }, '#ffffff', 1);
      }
      st.wordT += dt;
      if (fl.words.length > 1 && st.wordT > 0.5) {
        st.wordT = 0;
        word(fl.words[1 + Math.floor(Math.random() * (fl.words.length - 1))], at, 2.0 + Math.random() * 0.6, 0.9, 0.5);
      }
    } else if (arch === 'smash') {
      const t = st.t - (st.delay || 0);
      if (st.rig) {
        const m = st.rig.mesh;
        if (fl.rig === 'bat') {
          const a = t < 0 ? -0.4 * (st.t / st.delay) : Math.min(1, t / 0.35) * TAU;
          m.position.set(at.x, at.y + 0.7, at.z);
          m.rotation.set(0, -h - a, 0);
          m.rotation.order = 'YXZ';
          m.rotation.x = -0.15;
          // bat points sideways out from the kart (+z local after the yaw)
        } else if (fl.rig === 'horns') {
          const a = t < 0 ? 0 : Math.min(1, t / 0.32) * TAU;
          m.position.set(at.x, at.y + 0.6, at.z);
          m.rotation.set(0, -h - a, 0);
          const s = 0.6 + 0.4 * Math.min(1, Math.max(0, t) / 0.15);
          m.scale.set(s, s, s);
        } else if (fl.rig === 'peanut') {
          const fall = Math.min(1, Math.max(0, st.t) / 0.22);
          const y = at.y + 6 * (1 - fall * fall);
          m.position.set(at.x + fx * 1.6, y, at.z + fz * 1.6);
          const sq = fall >= 1 ? Math.max(0, 1 - (st.t - 0.22) / 0.4) : 0;
          m.scale.set(1 + 0.35 * sq, 1 - 0.4 * sq, 1 + 0.35 * sq);
          m.rotation.set(0, -h, 0.3);
          if (fall >= 1 && !st.slammed) {
            st.slammed = true;
            ring(tmpB.set(at.x + fx * 1.6, at.y, at.z + fz * 1.6), '#e8c07a', { r0: 0.5, r1: 4.5, life: 0.4 });
            sparks(tmpB.set(at.x + fx * 1.6, at.y + 0.5, at.z + fz * 1.6), '#a8642a', 16, 6, 0.16);
          }
        }
      }
      if (t >= 0 && !st.hitDone && sk.variant === 'spin') {
        st.hitDone = true;
        ring(at, fl.col, { r0: 0.5, r1: 4.5, life: 0.4, y: 0.4, thick: 1.5 });
        if (fl.rig !== 'peanut') sparks(tmpB.copy(at).setY(at.y + 0.8), fl.col2, 10, 6, 0.13);
      }
    } else if (arch === 'grapple') {
      const tgt = st.target >= 0 ? kartById(snap, st.target) : null;
      const from = tmpB.set(at.x + fx * 0.7, at.y + 0.85, at.z + fz * 0.7);
      const to = vTo;
      if (tgt && (k?.tetherTo ?? st.target) === st.target) { posOf(tgt, to); to.y += 0.6; }
      else { // miss: shoot out 7 m and snap back
        const ext = Math.sin(Math.min(1, st.t / st.dur) * PI) * 7;
        to.set(from.x + fx * ext, from.y, from.z + fz * ext);
      }
      const grow = Math.min(1, st.t / 0.15);
      const end = vEnd.lerpVectors(from, to, grow);
      drawTether(from, end, fl.tether, fl.col, fl.wobble || 0);
      if (st.t - (st.tipT || -1) > 0.08) { // tip blob / yarn trail
        st.tipT = st.t;
        const p = puffs.spawn();
        p.pos.copy(end);
        p.life = 0.12;
        p.s0 = fl.tip === 'yarn' ? 0.55 : 0.42;
        p.s1 = p.s0;
        p.color.set(fl.tip === 'yarn' ? fl.col : fl.col2);
      }
      if (!st.splat && grow >= 1 && tgt) {
        st.splat = true;
        puff(end, fl.col, { n: 6, speed: 2, size: 0.3, life: 0.4 });
        word(fl.words[0], end, 1.2, 0.9, 0.5);
      }
    } else if (arch === 'ram') {
      if (sk.variant === 'bounce') {
        const o = k ? kartObj(k.id) : null;
        if (o && k?.bounceAir) {
          const s = 1 + 0.12 * Math.sin(Math.min(1, st.t / 0.25) * PI * 0.5);
          o.scale.set(1 / Math.sqrt(s), s, 1 / Math.sqrt(s));
          st.stretched = true;
        } else if (o && st.stretched) {
          st.stretched = false;
          kartStateOf(k.id).land = 1;
        }
      } else if (st.rig) {
        const m = st.rig.mesh;
        const pulse = 1 + 0.06 * Math.sin(time * 30);
        m.position.set(at.x + fx * 1.25, at.y + 0.55, at.z + fz * 1.25);
        m.rotation.set(0, -h, 0);
        m.scale.setScalar(pulse * Math.min(1, st.t / 0.12));
        speedLines(k || { x: at.x, y: at.y, z: at.z, heading: h }, fl.col, 2);
        if (fl.rig === 'slash' && Math.random() < 0.3 * rate()) {
          const p = streaks.spawn();
          const side = (Math.random() - 0.5) * 2;
          p.pos.set(at.x + fx * 0.8 - fz * side, at.y + 0.4 + Math.random() * 0.8, at.z + fz * 0.8 + fx * side);
          p.life = 0.25;
          p.s0 = 1.6;
          p.s1 = 0.2;
          p.rotY = -h + (Math.random() - 0.5) * 1.2;
          p.tiltX = (Math.random() - 0.5) * 1.4;
          p.color.set(Math.random() < 0.5 ? '#ffffff' : fl.col);
        }
      }
    } else if (arch === 'magnet') {
      if (st.rig) {
        const m = st.rig.mesh;
        if (fl.rig === 'dog') {
          // runs out ahead and comes back
          const u = Math.min(1, st.t / st.dur);
          const out = Math.sin(u * PI) * 5;
          m.position.set(at.x + fx * (1 + out), at.y + Math.abs(Math.sin(st.t * 16)) * 0.25, at.z + fz * (1 + out));
          m.rotation.set(0, -h + (u > 0.5 ? PI : 0), 0);
        } else {
          const bob = Math.sin(st.t * 12) * 0.08;
          m.position.set(at.x, at.y + 2.1 + bob, at.z);
          m.rotation.set(0, -h + st.t * 4, 0);
          const s = Math.min(1, st.t / 0.12) * (1 - Math.max(0, (st.t - st.dur + 0.15) / 0.15));
          m.scale.setScalar(Math.max(0.01, s));
          if (Math.random() < 0.4 * rate()) sparks(tmpB.set(at.x, at.y + 1.6, at.z), '#9ec5ff', 1, 2, 0.1);
        }
      }
      if (st.steal) { // stolen item icon arcs over to the thief
        const u = Math.min(1, (st.t - st.steal.t0) / 0.6);
        if (u < 1) {
          const from = st.steal.from;
          const p = puffs.spawn();
          p.pos.lerpVectors(from, tmpB.set(at.x, at.y + 1.2, at.z), u);
          p.pos.y += Math.sin(u * PI) * 3;
          p.life = 0.05;
          p.s0 = p.s1 = 0.7;
          p.color.set(st.steal.color);
        }
      }
    }
    if (st.t >= st.dur + (st.delay || 0)) {
      if (arch === 'ram' && sk.variant === 'bounce') {
        const o = k ? kartObj(k.id) : null;
        if (o && st.stretched) o.scale.set(1, 1, 1);
      }
      endFx(id);
    }
  }

  function kartStateOf(id) {
    let s = kartState.get(id);
    if (!s) {
      s = { land: 0, ghost: false, spark: 0, resetWas: 0 };
      kartState.set(id, s);
    }
    return s;
  }

  // ---- public API
  const api = {
    /** 'realistic' | 'cartoon': realistic drops the comic words (BOOM / LICK! ...). */
    setMode(m) {
      realMode = m === 'realistic';
    },
    event(e, snap) {
      if (!e || !e.type) return;
      const s = snap || lastSnap;
      switch (e.type) {
        case 'skill_use': {
          const k = kartById(s, e.kartId);
          if (!k) return;
          cast(e.skill || HERO_SKILL[e.hero], k, kartById(s, e.targetId), s);
          break;
        }
        case 'skill_hit': {
          const v = kartById(s, e.kartId);
          if (!v) return;
          const at = posOf(v, tmpA);
          const fl = FLAVOUR[e.skill];
          sparks(tmpB.copy(at).setY(at.y + 1), '#fff27a', 10, 5, 0.14);
          word(e.skill === 'bonk_bat' ? 'BONK!' : 'POW', at, 1.9, 0.8, 0.5);
          if (fl) puff(at, fl.col, { n: 5, speed: 2, size: 0.35, life: 0.5 });
          break;
        }
        case 'skill_end':
          if (active.get(e.kartId)?.sk?.archetype === 'ram') endFx(e.kartId);
          break;
        case 'skill_land': {
          const at = tmpA.set(e.x ?? 0, 0, e.z ?? 0);
          const k = kartById(s, e.kartId);
          if (k) posOf(k, tmpA);
          ring(at, '#2fc3e8', { r0: 0.5, r1: 3.5, life: 0.45, y: 0.1, thick: 1.6 });
          ring(at, '#ffffff', { r0: 0.3, r1: 2.6, life: 0.35, y: 0.12 });
          sparks(tmpB.copy(at).setY(at.y + 0.2), '#7fe3ff', 14, 5, 0.12);
          word('BOING!', at, 1.6, 0.8, 0.55);
          if (k) kartStateOf(k.id).land = 1;
          break;
        }
        case 'skill_steal': {
          const thief = kartById(s, e.kartId);
          const victim = kartById(s, e.from);
          if (!thief) return;
          let st = active.get(thief.id);
          if (!st) {
            cast(thief.skill || HERO_SKILL[thief.hero] || 'coin_magnet', thief, null, s);
            st = active.get(thief.id);
          }
          if (st && victim) st.steal = { t0: st.t, from: posOf(victim, new THREE.Vector3()).setY((victim.y ?? 0) + 1.2), color: ITEM_COLORS[e.item] || '#ffd21f' };
          word('YOINK!', posOf(thief, tmpA), 2.2, 0.9, 0.55);
          break;
        }
        case 'trap_drop': {
          const fl = FLAVOUR[Object.keys(FLAVOUR).find((id) => SKILLS[id]?.variant === e.skin) || 'chill_puddle'];
          tmpA.set(e.x ?? 0, 0, e.z ?? 0);
          const k = kartById(s, e.kartId);
          if (k) tmpA.y = k.y ?? 0;
          puff(tmpA, fl.col, { n: 8, speed: 2, size: 0.4, life: 0.5, up: 0.6 });
          break;
        }
        case 'reset_start': {
          // balloon-pop at the old place: ring + puffs, the parachute opens on the kart
          tmpA.set(e.fromX ?? e.x ?? 0, e.fromY ?? 0, e.fromZ ?? e.z ?? 0);
          puff(tmpA, '#fffaf0', { n: 10, speed: 3, size: 0.45, life: 0.6 });
          ring(tmpA, '#ff9f1c', { r0: 0.3, r1: 2.5, life: 0.35, y: 0.6 });
          const o = kartObj(e.kartId);
          o?.userData?.setResetState?.('lift');
          break;
        }
        case 'reset_land': {
          const k = kartById(s, e.kartId);
          tmpA.set(e.x ?? k?.x ?? 0, k?.y ?? 0, e.z ?? k?.z ?? 0);
          if (k) posOf(k, tmpA);
          ring(tmpA, '#f3e3c3', { r0: 0.6, r1: 3.2, life: 0.4, y: 0.06, thick: 1.8 });
          puff(tmpA, '#f3e3c3', { n: 10, speed: 3.5, size: 0.45, life: 0.55, up: 0.5 });
          kartStateOf(e.kartId).land = 1;
          kartObj(e.kartId)?.userData?.setResetState?.('land');
          break;
        }
        case 'hop': {
          const k = kartById(s, e.kartId);
          if (k) puff(posOf(k, tmpA), '#f3e3c3', { n: 3, speed: 1.2, size: 0.25, life: 0.35, up: 0.3 });
          break;
        }
        case 'drift_end': {
          const k = kartById(s, e.kartId);
          if (k && (e.ticks ?? 0) >= 66) sparks(posOf(k, tmpA).setY((k.y ?? 0) + 0.3), (e.ticks ?? 0) >= 132 ? '#ff6fd8' : '#ff9f1c', 10, 4, 0.12);
          break;
        }
        default:
      }
    },

    sync(prevSnap, snap, alpha = 1, dt = 1 / 60) {
      dt = Math.max(0, Math.min(0.1, dt || 0));
      time += dt;
      if (snap) lastSnap = snap;
      const s = snap || lastSnap;
      tetherN = 0;
      for (const [id, st] of active) stepActive(id, st, s, dt);
      // per-kart persistent visuals: drift sparks, reset parachute state, squash, ghost blink
      if (s?.karts) {
        for (const k of s.karts) {
          const ks = kartStateOf(k.id);
          const o = kartObj(k.id);
          // drift sparks from the rear wheels (blue < 66 ticks, orange >= 66, pink >= 132)
          if (k.drift && (k.driftTicks ?? 0) > 6 && (k.onGround ?? true)) {
            ks.spark += dt * 26 * rate();
            const h = headingOf(k);
            const fx = Math.cos(h);
            const fz = Math.sin(h);
            const at = posOf(k, tmpA);
            const c = k.driftTicks >= 132 ? '#ff6fd8' : k.driftTicks >= 66 ? '#ff9f1c' : '#61c8ff';
            while (ks.spark > 1) {
              ks.spark -= 1;
              const side = Math.random() < 0.5 ? -1 : 1;
              const p = puffs.spawn();
              p.pos.set(at.x - fx * 0.55 - fz * 0.62 * side, at.y + 0.08, at.z - fz * 0.55 + fx * 0.62 * side);
              p.vel.set(-fx * 3 + (Math.random() - 0.5) * 2, 1.5 + Math.random() * 2, -fz * 3 + (Math.random() - 0.5) * 2);
              p.grav = 10;
              p.life = 0.3;
              p.s0 = 0.16;
              p.s1 = 0.05;
              p.color.set(c);
            }
          } else ks.spark = 0;
          // RESET: parachute on the kart model while falling, collapse at touchdown
          const rt = k.resetTicks ?? 0;
          if (o?.userData?.setResetState) {
            if (rt > 26 && ks.resetWas <= 26) o.userData.setResetState(ks.resetWas > 0 ? 'fall' : 'lift');
            else if (rt > 0 && rt <= 26 && (ks.resetWas > 26 || ks.resetWas === 0)) o.userData.setResetState('land');
            else if (rt === 0 && ks.resetWas > 0) o.userData.setResetState('none');
          }
          if (rt > 0 && rt <= 26 && ks.resetWas > 26) ks.land = Math.max(ks.land, 1);
          ks.resetWas = rt;
          // landing squash (reset drop or BOING bounce)
          if (o && ks.land > 0) {
            ks.land = Math.max(0, ks.land - dt * 3.2);
            const w = Math.sin((1 - ks.land) * PI * 3) * ks.land;
            o.scale.set(1 + 0.14 * w, 1 - 0.22 * w, 1 + 0.14 * w);
            if (ks.land <= 0) o.scale.set(1, 1, 1);
          }
          // ghost blink after a reset
          if (o) {
            const ghost = (k.ghostTicks ?? 0) > 0;
            if (ghost) o.visible = Math.floor(time * 12) % 2 === 0;
            else if (ks.ghost) o.visible = true;
            ks.ghost = ghost;
          }
        }
      }
      // traps from the snapshot items
      for (const key in trapMeshes) trapMeshes[key].count = 0;
      if (s?.items) {
        for (const it of s.items) {
          if (it.type !== 'trap') continue;
          const m = trapMesh(it.skin);
          if (m.count >= 8) continue;
          const armed = (it.armTicks ?? 0) <= 0;
          const sc = armed ? 1 + 0.04 * Math.sin(time * 6 + (it.id || 0)) : 0.6 + 0.4 * (1 - (it.armTicks ?? 0) / 20);
          _e.set(0, -(it.heading ?? 0), 0);
          _q.setFromEuler(_e);
          _m.compose(tmpA.set(it.x, groundY(it), it.z), _q, _s.set(sc, 1, sc));
          m.setMatrixAt(m.count++, _m);
        }
      }
      for (const key in trapMeshes) {
        const m = trapMeshes[key];
        m.visible = m.count > 0;
        if (m.count) m.instanceMatrix.needsUpdate = true;
      }
      tethers.count = tetherN;
      tethers.visible = tetherN > 0;
      if (tetherN) {
        tethers.instanceMatrix.needsUpdate = true;
        tethers.instanceColor.needsUpdate = true;
      }
      for (const p of pools) p.update(dt);
      void prevSnap;
      void alpha;
    },

    trigger(heroId, kartSnap, targetSnap = null) {
      const skillId = HERO_SKILL[heroId] || HERO_SKILL[String(heroId).toLowerCase()];
      if (!skillId || !kartSnap) return false;
      cast(skillId, kartSnap, targetSnap, lastSnap);
      return true;
    },

    update(dt, snap) {
      api.sync(null, snap, 1, dt);
    },

    setQuality(level) { q = level || 'medium'; },

    activeCount() {
      let n = active.size;
      for (const p of pools) n += p.n;
      return n;
    },

    reset() {
      for (const id of [...active.keys()]) endFx(id);
      for (const p of pools) p.clear();
      for (const [id, ks] of kartState) {
        const o = kartObj(id);
        if (o) {
          o.visible = true;
          if (ks.land > 0) o.scale.set(1, 1, 1);
          o.userData?.setResetState?.('none');
        }
      }
      kartState.clear();
      for (const key in trapMeshes) { trapMeshes[key].count = 0; trapMeshes[key].visible = false; }
      tethers.count = 0;
      tethers.visible = false;
    },

    dispose() {
      api.reset();
      for (const p of pools) p.dispose();
      for (const g of Object.values(rigGeos)) g.dispose();
      for (const key in trapMeshes) { trapMeshes[key].geometry.dispose(); trapMeshes[key].dispose(); }
      tetherGeo.dispose();
      tetherMat.dispose();
      tethers.dispose();
      atlas.tex?.dispose();
      root.removeFromParent();
    },
  };
  return api;

  function groundY(it) {
    // traps lie on the road: centreline height at the trap's track sample when known
    if (it.y !== undefined) return it.y + 0.02;
    const py = track?.py;
    if (py && it.trackIndex !== undefined && py[it.trackIndex] !== undefined) return py[it.trackIndex] + 0.02;
    return 0.02;
  }
}

function mergeGeoms(list) {
  // tiny local merge (position + normal only) so the module does not need BufferGeometryUtils
  let n = 0;
  for (const g of list) n += (g.index ? g.index.count : g.attributes.position.count);
  const pos = new Float32Array(n * 3);
  const nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    const ng = g.index ? g.toNonIndexed() : g;
    const p = ng.attributes.position;
    for (let i = 0; i < p.count; i++, o++) {
      pos[o * 3] = p.getX(i);
      pos[o * 3 + 1] = p.getY(i);
      pos[o * 3 + 2] = p.getZ(i);
      nor[o * 3 + 1] = 1;
    }
    if (ng !== g) ng.dispose();
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return out;
}
