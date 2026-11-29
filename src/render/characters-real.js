// REALISTIC drivers (REALISM.md section 4.3 / 4.4): the 20 heroes as stylised-realistic, helmeted
// race drivers: racing suit with the hero's side panels and piping, rib protector, gloves, boots,
// a glossy full-face helmet in the hero's signature colour, an accessory SHAPE on the shell (crest,
// horns, band, ...), the invented ticker printed on both sides and the back, and a dark visor that
// flips up to show a stylised face plate (eyes, brows) for the expressions. Everything is
// procedural and original: no logos, no mascot art, no real people. Render-only (Math.* is fine).
//
// CONTRACT (same shape as the cartoon makeCharacter so kart-model / fx / name tags keep working)
//   makeCharacterReal(id, {quality, wheel, detail:'full'|'lite', number, ticker}) -> THREE.Group
//     seated driver, origin at the hips, faces +x, y up, +z right. userData {id, hero, head (neck
//     pivot, hidden in the helmet view), body, armL, armR, arms, helmet, visor, face, triangles,
//     drawCalls, expression(), visorState(), maxTriangles(), dispose()}
//     .setExpression(name, hold=0)   happy | angry | shocked | dizzy | smug | focused | cheer
//                                    (unknown names are ignored; focused is the resting face)
//     .cheer(on)  .skillPose(t=0.8)  .update(dt, {steer, accel, hit, boost, finish, overtake, wheelAngle})
//   makeHeroLiteReal(id, opts) -> bot driver (merged, static arms), <= 3.0k triangles, 3 draw calls
//   HELMET_SPECS[20] (CHARACTERS order) + HELMET_SPEC_BY_ID, REAL_EXPRESSIONS, VISOR_FOR
//   Helmet parts are tagged userData.hideInHelmet = true (the camera sits inside the helmet).
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CHARACTERS, characterById } from './characters.js';
import { xf, tube, roundBox, cyl, sphere } from './kart-bodies.js';
import { mergeReal, REAL_MATS, rc, realCanvas, latheX } from './kart-bodies-real.js';

export const REAL_EXPRESSIONS = ['happy', 'angry', 'shocked', 'dizzy', 'smug', 'focused', 'cheer'];

/** Visor state per expression (REALISM.md 4.4). 'happy' is only up while its hold timer runs. */
export const VISOR_FOR = { focused: 'down', smug: 'down', angry: 'down', happy: 'up', cheer: 'up', shocked: 'up', dizzy: 'up' };

// ---------------------------------------------------------------------------------------
// helmet design table. shell = signature colour, trim = chin guard / secondary, acc = accessory key
export const HELMET_SPECS = [
  { id: 'doge', ticker: 'DOGE', shell: '#f0a83e', trim: '#fff1d6', suit: '#ff6b3d', acc: 'shibaCrest', accessory: 'two big shiba ears (cream inner) + cream eyebrow dots + tapered centre stripe + tail swoosh on the back' },
  { id: 'shib', ticker: 'SHIB', shell: '#e8692a', trim: '#fff4e6', suit: '#e23b3b', acc: 'headband', accessory: 'red shinobi headband with metal plate + long fluttering cloth tails + short round ears' },
  { id: 'pepe', ticker: 'PEPE', shell: '#52c241', trim: '#f6e27a', suit: '#ff6f91', acc: 'browRidges', accessory: 'heavy half-lids over a painted sad-smug stare visor + wide pink lips + jowl cheeks' },
  { id: 'bonk', ticker: 'BONK', shell: '#f0a338', trim: '#fff0d0', suit: '#6b3418', acc: 'batStripe', accessory: 'dark bat stripes + floppy ears (bandaged) + wooden bat strapped on the crown' },
  { id: 'wif', ticker: 'WIF', shell: '#e2a865', trim: '#fff3df', suit: '#ff8fc0', acc: 'knitBand', accessory: 'pink knit beanie with ribbed cuff and fluffy pom-pom + floppy ears under the hat' },
  { id: 'floki', ticker: 'FLOKI', shell: '#8d96a8', trim: '#fff0d8', suit: '#8a4f2a', acc: 'horns', accessory: 'curved ivory horns with steel collars + riveted brow band + nose guard, fur collar and braided beard' },
  { id: 'brett', ticker: 'BRETT', shell: '#3f95ff', trim: '#a9cdff', suit: '#ff9f1c', acc: 'hoodFlap', accessory: 'hooded cap: brow band, cheek flaps, tall rear hood + drawstring, white smile on the chin guard' },
  { id: 'popcat', ticker: 'POPCAT', shell: '#ffd79a', trim: '#fff6e8', suit: '#ff4d6d', acc: 'oDecal', accessory: 'cat ears + big O mouth with tongue on the chin guard + whiskers + gold bell collar' },
  { id: 'mog', ticker: 'MOG', shell: '#cfd6dc', trim: '#f2eee8', suit: '#61f3ff', acc: 'pixelVisor', frame: '#61f3ff', accessory: 'glowing pixel-grid shades visor + thick cyan edge lights + square chad jaw + swept crest fin' },
  { id: 'mew', ticker: 'MEW', shell: '#ffd9e8', trim: '#ffc2d4', suit: '#7cc7ff', acc: 'tinyEars', accessory: 'soft pink round ears + curly tail with bulb tip + blue bow + lilac visor' },
  { id: 'turbo', ticker: 'TURBO', shell: '#8fd13a', trim: '#e9d68a', suit: '#ff3b3b', acc: 'goggles', accessory: 'cyan goggles on a yellow strap + red sweatband + rear spoiler fin' },
  { id: 'fwog', ticker: 'FWOG', shell: '#a9e06f', trim: '#f4fbd8', suit: '#ff7fa8', acc: 'eyeBumps', accessory: 'two big derpy googly eye bumps + cream chin guard with a pink smile' },
  { id: 'neiro', ticker: 'NEIRO', shell: '#fbe2b0', trim: '#fffaf0', suit: '#ff8fab', acc: 'fluff', accessory: 'big round pup ears with pink inner + soft fluff-cloud ridge + pink cheeks' },
  { id: 'pnut', ticker: 'PNUT', shell: '#b8602a', trim: '#f6dcc0', suit: '#f0d28a', acc: 'tailFin', hq: true, decalX: [-0.1, 0.06], accessory: 'big curled bushy squirrel tail + ear tufts + peanut decal' },
  { id: 'moodeng', ticker: 'MOODENG', shell: '#9a8aa6', trim: '#f2b8c6', suit: '#ffd21f', acc: 'cheeks', hq: true, decalX: [-0.105, 0.045], accessory: 'round ears + pink snout pad with nostrils + blush cheeks, wide chubby head' },
  { id: 'pengu', ticker: 'PENGU', shell: '#2e4466', trim: '#ffffff', suit: '#ff9f1c', acc: 'beak', frame: '#ff9f1c', hq: true, accessory: 'two-part orange beak on the chin guard + white cheek patches + striped scarf, white belly' },
  { id: 'goat', ticker: 'GOAT', shell: '#f6f2e8', trim: '#e6d9bd', suit: '#d9a521', acc: 'goatHorns', hq: true, accessory: 'ridged curled golden ram horns + goatee + ear pegs + gold crown stripe, red collar' },
  { id: 'not', ticker: 'NOT', shell: '#ffd24a', trim: '#fff1a8', suit: '#2f7be8', acc: 'coinRing', hq: true, accessory: 'upright coin fin on the crown + embossed coin discs on the sides and chest' },
  { id: 'dogs', ticker: 'DOGS', shell: '#ffffff', trim: '#1b1b1f', suit: '#38b6ff', acc: 'inkPatch', accessory: 'black ink eye-patch + splat blots + one black / one outlined floppy ear + tapered ink stripe' },
  { id: 'fart', ticker: 'FART', shell: '#9be15d', trim: '#d8f7a8', suit: '#7b4dff', acc: 'swirl', frame: '#6a3dff', hq: true, accessory: 'five-ball puff-cloud crest + purple swirl decals + stink lines' },
];
export const HELMET_SPEC_BY_ID = Object.fromEntries(HELMET_SPECS.map((s) => [s.id, s]));
const HERO_SCALE = { mew: 0.9, turbo: 1.08 };
/** extra helmet stretch (x, y, z) on top of the 1.08 helmet scale: chubby baby-hippo head */
const HELMET_STRETCH = { moodeng: [1.05, 1.0, 1.12] };
/** per-hero suit looks (flat = hard-edged panels instead of the vertex-colour gradient) */
const SUIT_LOOK = {
  pnut: { main: '#a9552a', pipe: '#f0d28a', glove: '#3b2314', boot: '#3b2314', belly: '#f6dcc0' },
  moodeng: { main: '#7d6d8c', pipe: '#ff9fb5', cuff: '#ffd21f', glove: '#4a3a56', boot: '#4a3a56', belly: '#f2b8c6' },
  pengu: { main: '#2e4466', pipe: '#ff9f1c', glove: '#ff9f1c', boot: '#ff9f1c', belly: '#ffffff' },
  goat: { main: '#e4dccb', pipe: '#d9a521', glove: '#f6f2e8', boot: '#d9a521', belly: '#d9a521' },
  not: { main: '#d49a14', pipe: '#ffffff', cuff: '#2f7be8', glove: '#f4f1ea', boot: '#2f7be8', belly: '#ffd75e' },
  fart: { main: '#7fc13f', pipe: '#ffffff', cuff: '#7b4dff', glove: '#f4f1ea', boot: '#7b4dff', belly: '#d8f7a8' },
};

// ---------------------------------------------------------------------------------------
// helmet geometry in helmet space (origin = ellipsoid centre, +x forward, +y up, +z right)
const HR = { x: 0.165, y: 0.15, z: 0.13 };
const PORT = { phi: 0.93, t0: -0.24, t1: 0.46 }; // face-plate window
const VIS = { phi: 1.04, t0: -0.31, t1: 0.54 }; // visor patch (a bit larger than the window)
const E = (phi, th, s = 1) => [HR.x * Math.cos(th) * Math.cos(phi) * s, HR.y * Math.sin(th) * s, HR.z * Math.cos(th) * Math.sin(phi) * s];
const UPV = new THREE.Vector3(0, 1, 0);
const sstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function ellipsoidNormal(p) {
  return new THREE.Vector3(p[0] / (HR.x * HR.x), p[1] / (HR.y * HR.y), p[2] / (HR.z * HR.z)).normalize();
}
function onShell(p, lift = 1) {
  const L = Math.hypot(p[0] / HR.x, p[1] / HR.y, p[2] / HR.z) || 1;
  return [(p[0] / L) * lift, (p[1] / L) * lift, (p[2] / L) * lift];
}

// ---- accessory kit (all in helmet space; every helper returns {g, c} parts)
function aCone(p, d, r, len, c, seg = 6, flat = 1) {
  const g = new THREE.ConeGeometry(r, len, seg, 1);
  g.scale(1, 1, flat);
  const dir = new THREE.Vector3(...d).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UPV, dir));
  g.translate(p[0] + dir.x * len * 0.5, p[1] + dir.y * len * 0.5, p[2] + dir.z * len * 0.5);
  return { g, c };
}
function aBall(p, r, c, sc = [1, 1, 1], ws = 8, hs = 6) {
  return { g: xf(sphere(r, ws, hs), p, [0, 0, 0], sc), c };
}
function aBox(p, size, rot, c) {
  return { g: xf(roundBox(size[0], size[1], size[2], Math.min(...size) * 0.3, 1), p, rot), c };
}
/** ribbon over the shell: pts = 3D points near the ellipsoid, halfW metres, lift multiplier */
function aRibbon(pts, halfW, c, lift = 1.012, closed = false) {
  const pos = [];
  const idx = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    if (closed) {
      // tangent across the seam
    }
    const t = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const nrm = ellipsoidNormal(pts[i]);
    const lat = new THREE.Vector3().crossVectors(nrm, t).normalize().multiplyScalar(halfW);
    for (const s of [-1, 1]) {
      const q = onShell([pts[i][0] + lat.x * s, pts[i][1] + lat.y * s, pts[i][2] + lat.z * s], lift);
      pos.push(q[0], q[1], q[2]);
    }
  }
  const m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = i * 2;
    const b = ((i + 1) % n) * 2;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // ribbons are single sided facing outwards; make them visible from both sides
  return { g: doubleSide(g), c };
}
function doubleSide(g) {
  const idx = g.index.array;
  const n = idx.length;
  const out = new Uint16Array(n * 2);
  out.set(idx);
  for (let i = 0; i < n; i += 3) {
    out[n + i] = idx[i];
    out[n + i + 1] = idx[i + 2];
    out[n + i + 2] = idx[i + 1];
  }
  g.setIndex(new THREE.BufferAttribute(out, 1));
  return g;
}
const aBand = (th, halfTh, c, phi0 = -Math.PI, phi1 = Math.PI, n = 30, lift = 1.012) => {
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(E(phi0 + (phi1 - phi0) * (i / n), th));
  const hw = halfTh * HR.y * 1.0;
  return aRibbon(pts, hw, c, lift, Math.abs(phi1 - phi0 - Math.PI * 2) < 1e-6 ? false : false);
};
// great circle in the xy plane (front over the crown to the back): a0..a1 radians from +x toward +y
const aCrown = (a0, a1, halfW, c, n = 20, zOff = 0, lift = 1.012) => {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    pts.push(onShell([HR.x * Math.cos(a), HR.y * Math.sin(a), zOff]));
  }
  return aRibbon(pts, halfW, c, lift);
};
function aDisc(phi, th, r, c, lift = 1.014, sc = 1, seg = 10) {
  const p = onShell(E(phi, th), lift);
  const g = new THREE.CircleGeometry(r, seg);
  g.scale(sc, 1, 1);
  const n = ellipsoidNormal(p);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), n));
  g.translate(p[0], p[1], p[2]);
  return { g, c };
}
function aHorn(base, dir, bend, r, len, c, seg = 5, steps = 4) {
  // curved tapered horn: quadratic bezier from base along dir, bending toward `bend`
  const A = new THREE.Vector3(...base);
  const D = new THREE.Vector3(...dir).normalize();
  const B = new THREE.Vector3(...bend).normalize();
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push(A.clone().addScaledVector(D, len * t).addScaledVector(B, len * t * t * 0.9));
  }
  const parts = [];
  for (let i = 0; i < steps; i++) {
    const r0 = r * (1 - i / steps) + 0.002;
    const r1 = r * (1 - (i + 1) / steps) + 0.002;
    parts.push(tube(pts[i].toArray(), pts[i + 1].toArray(), r0, seg, r1));
  }
  return { g: mergeGeometries(parts.map((p) => p), false), c };
}

// ---- dog-family kit (doge / shib / bonk / wif / floki / neiro / dogs only)
/** ribbon with a width profile hw(t) (t 0..1 along the points): tapered stripes, spirals */
function aRibbonT(pts, hwFn, c, lift = 1.012, K = 3) {
  const pos = [];
  const idx = [];
  const n = pts.length;
  const row = K + 1;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(n - 1, i + 1)];
    const t = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const lat = new THREE.Vector3().crossVectors(ellipsoidNormal(pts[i]), t).normalize().multiplyScalar(hwFn(i / (n - 1)));
    // K cross segments so a wide ribbon follows the curved shell instead of cutting through it
    for (let j = 0; j <= K; j++) {
      const s = -1 + (2 * j) / K;
      const q = onShell([pts[i][0] + lat.x * s, pts[i][1] + lat.y * s, pts[i][2] + lat.z * s], lift);
      pos.push(q[0], q[1], q[2]);
    }
  }
  for (let i = 0; i < n - 1; i++) {
    for (let j = 0; j < K; j++) {
      const a = i * row + j;
      idx.push(a, a + row, a + 1, a + row, a + row + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { g: doubleSide(g), c };
}
/** shell-conformal blob (patch, cheek, ink splat) around (phi, th): radii in radians, optional wobble for a hand-drawn edge */
function aBlob(phi, th, rPhi, rTh, c, lift = 1.014, seg = 10, wob = 0, ph = 0) {
  const pos = [];
  const idx = [];
  const c0 = onShell(E(phi, th), lift);
  pos.push(c0[0], c0[1], c0[2]);
  for (const k of [0.55, 1]) {
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const w = 1 + wob * (Math.sin(3 * a + ph) * 0.7 + Math.sin(5 * a + ph * 2) * 0.3);
      const q = onShell(E(phi + Math.cos(a) * rPhi * k * w, th + Math.sin(a) * rTh * k * w), lift);
      pos.push(q[0], q[1], q[2]);
    }
  }
  for (let i = 0; i < seg; i++) {
    const n = (i + 1) % seg;
    idx.push(0, 1 + i, 1 + n);
    idx.push(1 + i, 1 + seg + i, 1 + n, 1 + n, 1 + seg + i, 1 + seg + n);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // outward facing check
  const nrm = g.attributes.normal;
  const ref = ellipsoidNormal(c0);
  if (nrm.getX(0) * ref.x + nrm.getY(0) * ref.y + nrm.getZ(0) * ref.z < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return { g, c };
}
/** ear: squashed pyramid, base at p, width across z, thin in x (so it reads as a triangle from the front) */
function aEar(p, dir, w, len, thick, c, seg = 4) {
  const g = new THREE.ConeGeometry(w, len, seg, 1);
  g.scale(thick, 1, 1);
  const d = new THREE.Vector3(...dir).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UPV, d));
  g.translate(p[0] + d.x * len * 0.5, p[1] + d.y * len * 0.5, p[2] + d.z * len * 0.5);
  return { g, c };
}
/** rotated ellipsoid (floppy ears, tufts) */
function aBallR(p, r, c, sc, rot, ws = 8, hs = 6) {
  return { g: xf(sphere(r, ws, hs), p, rot, sc), c };
}
/** torus ring around `axis` (horn collars, fur collars) */
function aRing(p, axis, R, r, c, rs = 5, ts = 12) {
  const g = new THREE.TorusGeometry(R, r, rs, ts);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...axis).normalize()));
  g.translate(p[0], p[1], p[2]);
  return { g, c };
}
/** spiral swoosh ribbon on the back of the shell (centre cy, cz) */
function aSwoosh(cy, cz, r0, r1, a0, turns, hw, c, lift = 1.02, n = 18) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = a0 + t * turns * Math.PI * 2;
    const rr = r0 + (r1 - r0) * t;
    pts.push(onShell([-HR.x, cy + Math.sin(a) * rr, cz + Math.cos(a) * rr]));
  }
  return aRibbonT(pts, (t) => hw * (0.45 + 0.55 * Math.sin(Math.min(1, t * 1.2) * Math.PI * 0.5)), c, lift);
}
// ---- true-shell surface kit (frogs + cats): points follow the DEFORMED shell (chin guard pushed
// forward / narrowed), so decals on the chin sit on the real surface. (phi, th) are the usual
// helmet angles; `off` pushes outwards along the surface normal, in metres.
const CHIN_Z = { mog: 0.12, pepe: 0.1 }; // chin-guard narrowing (default 0.25; smaller = squarer jaw)
function deformShell(ux, uy, uz, id) {
  let x = HR.x * ux;
  let y = HR.y * uy;
  let z = HR.z * uz;
  const w = sstep(0.1, 0.75, ux) * sstep(-0.3, -0.8, uy);
  x += 0.075 * w;
  y -= 0.05 * w;
  z *= 1 - (CHIN_Z[id] ?? 0.25) * w;
  x -= (DECAL_X[id] ? 0 : 0.018) * sstep(0.4, 1, -ux); // dog family: no rear stretch, so back decals/swooshes sit on the shell
  if (y < -HR.y * 0.8) {
    y = -HR.y * 0.8 - (y + HR.y * 0.8) * 0.2;
    x *= 0.92;
    z *= 0.92;
  }
  return [x, y, z];
}
function surf(id) {
  const P = (phi, th) => deformShell(Math.cos(th) * Math.cos(phi), Math.sin(th), Math.cos(th) * Math.sin(phi), id);
  const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  const frame = (phi, th, off = 0) => {
    const e = 0.02;
    const dPhi = V(P(phi + e, th)).sub(V(P(phi - e, th))).normalize();
    const dTh = V(P(phi, th + e)).sub(V(P(phi, th - e))).normalize();
    // outward normal: dPhi x dTh points inward on this parametrisation, so flip
    const n = new THREE.Vector3().crossVectors(dTh, dPhi).normalize();
    const p = V(P(phi, th)).addScaledVector(n, off);
    return { p, X: dPhi, Y: dTh, N: n };
  };
  const basis = (f) => new THREE.Matrix4().makeBasis(f.X.clone().negate(), f.Y, f.N).setPosition(f.p);
  return {
    P,
    frame,
    /** ribbon along [[phi, th], ...] */
    ribbon(pairs, halfW, c, off = 0.004) {
      const pos = [];
      const idx = [];
      const n = pairs.length;
      for (let i = 0; i < n; i++) {
        const a = pairs[Math.max(0, i - 1)];
        const b = pairs[Math.min(n - 1, i + 1)];
        const t = V(P(b[0], b[1])).sub(V(P(a[0], a[1]))).normalize();
        const f = frame(pairs[i][0], pairs[i][1], off);
        const lat = new THREE.Vector3().crossVectors(f.N, t).normalize().multiplyScalar(halfW);
        for (const sg of [-1, 1]) pos.push(f.p.x + lat.x * sg, f.p.y + lat.y * sg, f.p.z + lat.z * sg);
      }
      for (let i = 0; i < n - 1; i++) {
        const a = i * 2;
        idx.push(a, a + 2, a + 1, a + 2, a + 3, a + 1);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      return { g: doubleSide(g), c };
    },
    /** flattened ellipsoid sitting on the shell: r = base radius, sc = [along phi, along th, along normal] */
    ell(phi, th, off, r, sc, c, ws = 9, hs = 6) {
      const g = new THREE.SphereGeometry(r, ws, hs);
      g.scale(sc[0], sc[1], sc[2]);
      g.applyMatrix4(basis(frame(phi, th, off)));
      return { g, c };
    },
    /** flat disc on the shell */
    disc(phi, th, off, rx, ry, c, seg = 12) {
      const g = new THREE.CircleGeometry(1, seg);
      g.scale(rx, ry, 1);
      g.applyMatrix4(basis(frame(phi, th, off)));
      return { g, c };
    },
  };
}
const arcPairs = (phi0, phi1, fn, n = 14) => Array.from({ length: n + 1 }, (_, i) => {
  const phi = phi0 + ((phi1 - phi0) * i) / n;
  return [phi, fn(phi)];
});
/** continuous swept tube along pts with per-point radii; returns one closed-ish geometry per segment
 *  (rings are shared exactly, so segments can carry different colours without gaps); last gets a tip cap */
function aSweep(pts, radii, seg = 8) {
  const P = pts.map((q) => new THREE.Vector3(...q));
  const n = P.length;
  const T = P.map((q, i) => P[Math.min(n - 1, i + 1)].clone().sub(P[Math.max(0, i - 1)]).normalize());
  let nrm = new THREE.Vector3(0, 0, 1);
  if (Math.abs(T[0].dot(nrm)) > 0.9) nrm.set(0, 1, 0);
  const rings = [];
  for (let i = 0; i < n; i++) {
    nrm = nrm.clone().addScaledVector(T[i], -nrm.dot(T[i])).normalize();
    const bn = new THREE.Vector3().crossVectors(T[i], nrm);
    const ring = [];
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2;
      ring.push(P[i].clone().addScaledVector(nrm, Math.cos(a) * radii[i]).addScaledVector(bn, Math.sin(a) * radii[i]));
    }
    rings.push(ring);
  }
  const out = [];
  for (let i = 0; i < n - 1; i++) {
    const pos = [];
    for (const q of rings[i]) pos.push(q.x, q.y, q.z);
    for (const q of rings[i + 1]) pos.push(q.x, q.y, q.z);
    const idx = [];
    for (let j = 0; j < seg; j++) {
      const a = j;
      const b = (j + 1) % seg;
      idx.push(a, seg + a, b, b, seg + a, seg + b);
    }
    if (i === n - 2) {
      const tip = P[n - 1].clone().addScaledVector(T[n - 1], radii[n - 1] * 1.4);
      const ti = pos.length / 3;
      pos.push(tip.x, tip.y, tip.z);
      for (let j = 0; j < seg; j++) idx.push(seg + j, ti, seg + ((j + 1) % seg));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // make sure the surface faces outwards
    const nn = g.attributes.normal;
    const c0 = P[i];
    const v0 = new THREE.Vector3(pos[0], pos[1], pos[2]).sub(c0);
    if (v0.x * nn.getX(0) + v0.y * nn.getY(0) + v0.z * nn.getZ(0) < 0) {
      const ia = g.index.array;
      for (let k = 0; k < ia.length; k += 3) {
        const t = ia[k + 1];
        ia[k + 1] = ia[k + 2];
        ia[k + 2] = t;
      }
      g.computeVertexNormals();
    }
    out.push(g);
  }
  return out;
}

const ACCESSORIES = {
  shibaCrest(s, lite) {
    const o = [];
    for (const z of [-1, 1]) {
      // big shiba ears: wide triangles (seen from the front), cream inner, flared outward
      const base = onShell(E(z * 1.0, 0.86), 0.97);
      o.push(aEar(base, [0.08, 1, z * 0.55], 0.056, 0.115, 0.5, s.shell, 4));
      const ib = [base[0] + 0.011, base[1] + 0.004, base[2] - z * 0.002];
      o.push(aEar(ib, [0.08, 1, z * 0.55], 0.034, 0.088, 0.95, s.trim, 4));
    }
    // cream centre stripe, tapering to a point before it reaches the visor
    const pts = [];
    for (let i = 0; i <= (lite ? 10 : 20); i++) {
      const a = 0.66 + (Math.PI - 0.55 - 0.66) * (i / (lite ? 10 : 20));
      pts.push(onShell([HR.x * Math.cos(a), HR.y * Math.sin(a), 0]));
    }
    o.push(aRibbonT(pts, (t) => 0.004 + 0.015 * Math.min(1, t * 4), s.trim, 1.012));
    // Doge's signature raised eyebrow dots (survive with the visor down)
    for (const z of [-1, 1]) o.push(aDisc(z * 0.5, 0.78, 0.019, s.trim, 1.014, 1.0, lite ? 7 : 10));
    // curled shiba tail swoosh on the back of the helmet
    o.push(aSwoosh(0.102, 0, 0.012, 0.034, -2.0, 1.2, 0.013, '#ef5a24', 1.022, lite ? 12 : 22));
    return o;
  },
  headband(s, lite) {
    const o = [aBand(0.78, 0.15, '#d21f2c', -Math.PI, Math.PI, lite ? 24 : 36, 1.016)];
    // shinobi plate on the forehead
    const pp = onShell(E(0, 0.78), 1.03);
    o.push({ g: xf(roundBox(0.012, 0.04, 0.062, 0.004, 1), pp, [0, 0, 0.78]), c: '#cfd3da' });
    const pq = onShell(E(0, 0.78), 1.045);
    o.push({ g: xf(roundBox(0.008, 0.026, 0.042, 0.003, 1), pq, [0, 0, 0.78]), c: '#8a909c' });
    // short, sharp, forward-leaning ears with cream inner (clearly smaller than doge's big flared ones)
    for (const z of [-1, 1]) {
      const e = onShell(E(z * 1.2, 0.95), 0.97);
      o.push(aEar(e, [0.22, 1, z * 0.3], 0.04, 0.068, 0.7, s.shell, 4));
      o.push(aEar([e[0] + 0.01, e[1] + 0.003, e[2]], [0.22, 1, z * 0.3], 0.024, 0.052, 1.0, s.trim, 4));
    }
    return o;
  },
  browRidges(s) {
    const S = surf(s.id);
    const o = [];
    const dark = '#2f8f2c';
    for (const z of [-1, 1]) {
      // heavy frog lids: wide flattened ellipsoids hugging the top of the visor, overhanging it
      o.push(S.ell(z * 0.6, 0.6, -0.004, 0.05, [1.2, 0.55, 0.75], dark));
      o.push(S.ell(z * 0.6, 0.68, -0.012, 0.045, [1.1, 0.5, 0.7], s.shell));
    }
    // pale lid line along the visor top
    o.push(S.ribbon(arcPairs(-0.98, 0.98, () => 0.5), 0.0075, '#f6e27a', 0.011));
    // jowl cheeks widen the lower outline
    for (const z of [-1, 1]) o.push(S.ell(z * 0.85, -0.3, -0.006, 0.042, [1.0, 0.9, 0.8], s.shell, 9, 6));
    // wide pink lips on the chin guard with a darker lower lip line
    o.push(S.ribbon(arcPairs(-0.52, 0.52, (p) => -0.5 + 0.1 * (p / 0.52) ** 2, 12), 0.01, '#ff5d86', 0.004));
    o.push(S.ribbon(arcPairs(-0.46, 0.46, (p) => -0.545 + 0.08 * (p / 0.46) ** 2, 10), 0.0045, '#b32850', 0.0075));
    return o;
  },
  batStripe(s, lite) {
    // one bold dark-wood diagonal stripe from the right brow over the crown to the left rear
    const pts = [];
    const A = E(0.62, 0.82);
    const B = E(-2.55, 0.5);
    for (let i = 0; i <= 18; i++) {
      const t = i / 18;
      pts.push(onShell([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t + Math.sin(t * Math.PI) * 0.06, A[2] + (B[2] - A[2]) * t]));
    }
    const o = [aRibbonT(pts, () => 0.03, s.suit, 1.013, lite ? 3 : 4)];
    // floppy dog ears flopping over the top corners
    for (const z of [-1, 1]) {
      const p = onShell(E(z * 1.15, 0.8), 1.06);
      o.push(aBallR(p, 0.052, '#d98a22', [0.55, 1.35, 0.8], [z * 0.7, 0, z * 0.5], 8, 6));
    }
    // bandage cross on the right ear
    const ep = onShell(E(1.15, 0.8), 1.06);
    const bz = ep[2] + 0.034;
    o.push({ g: xf(roundBox(0.05, 0.014, 0.01, 0.003, 1), [ep[0], ep[1] - 0.012, bz], [0, 0, 0.78]), c: '#fff0d0' });
    o.push({ g: xf(roundBox(0.05, 0.014, 0.01, 0.003, 1), [ep[0], ep[1] - 0.012, bz + 0.001], [0, 0, -0.78]), c: '#fff0d0' });
    // little wooden bat strapped across the back of the crown, nail-stud barrel
    const h0 = [-0.105, 0.106, -0.065];
    const b0 = [0.045, 0.142, 0.088];
    o.push({ g: tube(h0, b0, 0.011, lite ? 5 : 6, 0.02), c: '#b5793a' });
    o.push({ g: xf(sphere(0.02, 6, 4), b0), c: '#b5793a' });
    o.push({ g: xf(sphere(0.012, 5, 4), h0), c: '#8a5a28' });
    for (const [t, ang] of [[0.7, 0.5], [0.85, -0.4]]) {
      const q = [h0[0] + (b0[0] - h0[0]) * t, h0[1] + (b0[1] - h0[1]) * t + 0.014, h0[2] + (b0[2] - h0[2]) * t + ang * 0.012];
      o.push(aBall(q, 0.006, '#aeb3bd', [1, 1, 1], 5, 4));
    }
    // strap round the crown under the bat
    o.push(aBand(0.95, 0.045, '#4a2e18', -Math.PI, Math.PI, lite ? 20 : 28, 1.014));
    return o;
  },
  knitBand(s, lite) {
    const o = [];
    // the actual hat: a knit cap over the crown, folded cuff band, pom-pom
    const nu = lite ? 14 : 24;
    const capG = surfacePatch(-Math.PI, Math.PI, 0.82, Math.PI / 2, nu, lite ? 3 : 4, 1.045);
    o.push({ g: capG, c: s.suit });
    const cuff = aBand(0.72, 0.1, '#ffb0d2', -Math.PI, Math.PI, lite ? 20 : 30, 1.062);
    o.push(cuff);
    if (!lite) {
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        const w = 0.016;
        o.push(aRibbonT([E(a, 0.63), E(a, 0.81)].map((q) => onShell(q)), () => w * 0.4, '#e870a5', 1.068, 1));
      }
    }
    // pom-pom with fluff bumps
    const top = [0, HR.y * 1.06 + 0.012, 0];
    o.push(aBall(top, 0.05, '#ffe3ef', [1, 0.95, 1], 9, 6));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      o.push(aBall([top[0] + Math.cos(a) * 0.036, top[1] + 0.004, top[2] + Math.sin(a) * 0.036], 0.02, '#fff0f6', [1, 1, 1], 5, 4));
    }
    // floppy tan dog ears hanging under the cap at the sides
    for (const z of [-1, 1]) {
      const p = onShell(E(z * 1.8, 0.12), 1.07);
      o.push(aBallR(p, 0.05, '#b57a3c', [0.45, 1.5, 0.6], [-z * 0.4, 0, 0], 8, 6));
    }
    return o;
  },
  horns(s, lite) {
    const o = [];
    for (const z of [-1, 1]) {
      // curved ivory viking horns, steel collar at the base
      o.push(aHorn([0, 0.045, z * 0.108], [0, 0.55, z], [0, 1, z * 0.15], 0.036, 0.115, '#efe9d8', lite ? 5 : 7, 4));
      o.push(aRing([0, 0.05, z * 0.114], [0, 0.55, z], 0.034, 0.0085, '#7d8392', 5, lite ? 8 : 12));
    }
    // brow band + rivets
    o.push(aBand(0.66, 0.09, '#6c7180', -Math.PI, Math.PI, lite ? 24 : 36, 1.016));
    for (let i = 0; i < 7; i++) {
      const phi = -1.3 + (i / 6) * 2.6;
      o.push(aBall(onShell(E(phi, 0.66), 1.026), 0.0085, '#e0e0e0', [1, 1, 1], 5, 4));
    }
    // nose guard: a flat bar from the brow band down over the visor
    const NG = lite ? 3 : 5;
    let prev = onShell(E(0, 0.74), 1.03);
    for (let i = 1; i <= NG; i++) {
      const th = 0.74 - (0.74 - 0.14) * (i / NG);
      const cur = onShell(E(0, th), 1.03 + 0.06 * sstep(0.7, 0.35, th));
      o.push({ g: tube(prev, cur, 0.011, 4), c: '#6c7180' });
      prev = cur;
    }
    return o;
  },
  hoodFlap(s) {
    const S = surf(s.id);
    const o = [];
    const hood = '#2d63c9';
    const hood2 = '#3d79e0';
    // hood: brow band across the front, cheek flaps at the sides, tall rear flap
    o.push(S.ribbon(arcPairs(-1.55, 1.55, () => 0.6, 20), 0.016, hood, 0.012));
    for (const z of [-1, 1]) {
      o.push(S.ell(z * 1.62, 0.06, 0.002, 0.058, [0.8, 1.45, 0.6], hood2));
      o.push(S.ell(z * 1.12, -0.36, -0.002, 0.026, [1, 1, 1], '#ffffff', 7, 5)); // drawstring bead
      o.push({ g: tube([0.1, -0.075, z * 0.052], [0.115, -0.13, z * 0.05], 0.004, 4), c: '#ffffff' });
    }
    const g = new THREE.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55);
    g.rotateZ(Math.PI / 2);
    g.scale(0.09, 0.14, 0.14);
    g.rotateZ(-0.35);
    g.translate(-0.115, 0.045, 0);
    o.push({ g, c: hood2 });
    o.push(aCone([-0.2, 0.06, 0], [-1, 0.35, 0], 0.026, 0.06, s.suit, 6, 1));
    // wide white smile on the chin guard
    o.push(S.ribbon(arcPairs(-0.45, 0.45, (p) => -0.54 + 0.15 * (p / 0.45) ** 2, 12), 0.0085, '#ffffff', 0.004));
    return o;
  },
  oDecal(s) {
    const S = surf(s.id);
    const o = [];
    // cat ears: rounded triangles with pink inner
    for (const z of [-1, 1]) {
      o.push(aCone(onShell(E(z * 0.8, 1.0), 1.0), [0.1, 1, z * 0.6], 0.056, 0.07, s.shell, 5, 0.5));
      o.push(aCone(onShell(E(z * 0.8, 1.0), 1.04), [0.1, 1, z * 0.6], 0.032, 0.052, '#ff9fb5', 5, 0.5));
    }
    // big O mouth on the chin guard: black ring, deep red mouth, tiny tongue
    o.push(S.disc(0, -0.46, 0.004, 0.044, 0.05, '#1a1415', 18));
    o.push(S.disc(0, -0.46, 0.008, 0.031, 0.038, '#7a2a3a', 16));
    o.push(S.disc(0, -0.5, 0.011, 0.016, 0.01, '#ff8fa8', 10));
    // whiskers: three per cheek
    for (const z of [-1, 1]) {
      for (const [i, th] of [[0, -0.02], [1, -0.14], [2, -0.26]]) {
        o.push(S.ribbon(arcPairs(z * 1.12, z * 1.5, (p) => th - 0.09 * (i - 1) * ((Math.abs(p) - 1.12) / 0.4), 4), 0.0035, '#2b2b2b', 0.003));
      }
    }
    return o;
  },
  pixelVisor(s) {
    const S = surf(s.id);
    const o = [];
    const cy = '#61f3ff';
    for (const z of [-1, 1]) {
      o.push({ g: tube(onShell(E(z * 1.22, 0.4), 1.012), onShell(E(z * 1.36, 0.0), 1.012), 0.011, 5), c: cy });
      o.push({ g: tube(onShell(E(z * 1.36, 0.0), 1.012), onShell(E(z * 1.4, -0.3), 1.012), 0.011, 5), c: cy });
      o.push({ g: tube(onShell(E(z * 1.22, 0.4), 1.012), onShell(E(z * 1.36, 0.0), 1.012), 0.005, 4), c: '#e6ffff' });
    }
    o.push(aCrown(0.5, Math.PI - 0.4, 0.012, cy, 18));
    // swept-back crest fin
    o.push(aCone([-0.045, 0.145, 0], [-1, 0.5, 0], 0.034, 0.12, s.shell, 4, 0.3));
    o.push(aCone([-0.045, 0.145, 0], [-1, 0.5, 0], 0.016, 0.1, cy, 4, 0.34));
    // chad chin: cyan trim line
    o.push(S.ribbon(arcPairs(-0.75, 0.75, (p) => -0.62 + 0.05 * (p / 0.75) ** 2, 10), 0.006, cy, 0.004));
    return o;
  },
  tinyEars(s) {
    const o = [];
    const S = surf(s.id);
    for (const z of [-1, 1]) {
      // soft rounded ears with pink inner
      const base = onShell(E(z * 0.85, 1.05), 1.0);
      const dir = new THREE.Vector3(0.05, 1, z * 0.75).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(UPV, dir);
      const ear = new THREE.SphereGeometry(0.05, 10, 7);
      ear.scale(0.85, 1.0, 0.5);
      ear.applyQuaternion(q);
      ear.translate(base[0] + dir.x * 0.035, base[1] + dir.y * 0.035, base[2] + dir.z * 0.035);
      o.push({ g: ear, c: s.shell });
      const inner = new THREE.SphereGeometry(0.032, 8, 6);
      inner.scale(0.8, 0.95, 0.5);
      inner.applyQuaternion(q);
      inner.translate(base[0] + dir.x * 0.036 + 0.006, base[1] + dir.y * 0.036, base[2] + dir.z * 0.036);
      o.push({ g: inner, c: '#ffb3c9' });
    }
    // curly tail with a bulb tip rising from the helmet rear
    const pts = [[-0.14, -0.04, 0], [-0.24, -0.07, 0.01], [-0.33, -0.03, 0.03], [-0.38, 0.05, 0.04], [-0.37, 0.13, 0.03]];
    for (let i = 0; i < pts.length - 1; i++) o.push({ g: tube(pts[i], pts[i + 1], 0.01 + i * 0.002, 6, 0.01 + (i + 1) * 0.002), c: '#ff9ec4' });
    o.push({ g: xf(sphere(0.03, 8, 6), pts[pts.length - 1]), c: '#ff7fb0' });
    // bright blue bow on the right cheek
    for (const sg of [-1, 1]) {
      o.push(S.ell(1.6 + sg * 0.14, 0.82, 0.004, 0.034, [1, 1.0, 0.45], '#5fb7ff', 8, 5));
    }
    o.push(S.ell(1.6, 0.82, 0.008, 0.016, [1, 1, 0.7], '#2f7fd8', 7, 5));
    return o;
  },
  goggles(s) {
    const S = surf(s.id);
    const o = [];
    // wide yellow strap above the visor, bright red sweatband higher up with white edge lines
    o.push(S.ribbon(arcPairs(-Math.PI, Math.PI, () => 0.62, 48), 0.0095, '#ffd21f', 0.004));
    o.push(S.ribbon(arcPairs(-Math.PI, Math.PI, () => 1.0, 40), 0.0095, '#ff3b3b', 0.004));
    o.push(S.ribbon(arcPairs(-Math.PI, Math.PI, () => 0.9, 40), 0.002, '#ffffff', 0.0075));
    o.push(S.ribbon(arcPairs(-Math.PI, Math.PI, () => 1.1, 40), 0.002, '#ffffff', 0.0075));
    for (const z of [-1, 1]) {
      // goggle housings sit on the strap, lenses face forward
      o.push(S.ell(z * 0.34, 0.62, 0.006, 0.052, [1, 1, 0.7], '#262932', 10, 7));
      o.push(S.ell(z * 0.34, 0.62, 0.05, 0.04, [1, 0.95, 0.2], '#7ff3ff', 12, 6));
      o.push(S.disc(z * 0.34 - z * 0.12, 0.7, 0.062, 0.011, 0.011, '#ffffff', 6));
    }
    // spoiler fin at the rear
    o.push(aCone([-0.085, 0.135, 0], [-1, 0.45, 0], 0.04, 0.15, '#ff3b3b', 4, 0.32));
    o.push(aCone([-0.09, 0.14, 0], [-1, 0.45, 0], 0.02, 0.12, '#ffd21f', 4, 0.36));
    return o;
  },
  eyeBumps(s) {
    const S = surf(s.id);
    const o = [];
    // derpy googly eyes: big green bumps on the brow with white eyeballs and pupils looking two ways
    const spec = [[-1, 0.055, 0.56, 0.3, [0.5, 0.7]], [1, 0.068, 0.62, 0.4, [-0.6, -0.5]]];
    for (const [z, r, th, phi, look] of spec) {
      o.push(S.ell(z * phi, th, -0.012, r, [1, 1, 1], s.shell, 10, 7));
      const f = S.frame(z * phi, th, 0);
      const eye = new THREE.Vector3().copy(f.p).addScaledVector(f.N, r * 0.45);
      o.push({ g: xf(sphere(r * 0.86, 10, 7), eye.toArray()), c: '#fffdf4' });
      const pc = eye.clone().addScaledVector(f.N, r * 0.52).addScaledVector(f.X, -look[0] * r * 0.34).addScaledVector(f.Y, look[1] * r * 0.34);
      o.push({ g: xf(sphere(r * 0.42, 8, 6), pc.toArray()), c: '#18141d' });
    }
    // pink smile on the cream chin guard
    o.push(S.ribbon(arcPairs(-0.42, 0.42, (p) => -0.52 + 0.13 * (p / 0.42) ** 2, 12), 0.0085, '#ff6f9f', 0.004));
    return o;
  },

  fluff(s, lite) {
    const o = [];
    // big rounded pup ears with pink inner
    for (const z of [-1, 1]) {
      const p = onShell(E(z * 1.15, 0.85), 1.0);
      o.push(aBallR(p, 0.056, s.shell, [0.6, 1.3, 0.95], [z * 0.35, 0, z * 0.45], 8, 6));
      o.push(aBallR([p[0] + 0.024, p[1] - 0.002, p[2] - z * 0.004], 0.036, '#ffb8c9', [0.5, 1.1, 0.8], [z * 0.35, 0, z * 0.45], 8, 6));
      // soft pink cheek
      o.push(aBlob(z * 1.3, -0.12, 0.2, 0.16, '#ffb3c7', 1.014, lite ? 8 : 10));
    }
    // soft cloud ridge: overlapping fluff balls, kept well clear of the visor
    const n = lite ? 5 : 6;
    for (let i = 0; i < n; i++) {
      const a = 0.78 + (i / (n - 1)) * (Math.PI - 0.78 - 0.5);
      const r = 0.03 + 0.004 * Math.sin(i * 1.7);
      const p = onShell([HR.x * Math.cos(a), HR.y * Math.sin(a), 0], 1.0);
      o.push(aBall([p[0], p[1] + 0.004, p[2]], r, s.trim, [1, 0.85, 1.15], 8, 5));
    }
    return o;
  },
  tailFin(s) {
    // big curled bushy squirrel tail: chained ellipsoids rising behind the crown and curling forward
    const pts = [[-0.14, 0.02, 0.05], [-0.18, 0.05, 0.057], [-0.215, 0.09, 0.064], [-0.235, 0.135, 0.07], [-0.235, 0.18, 0.073], [-0.215, 0.222, 0.07], [-0.18, 0.248, 0.064], [-0.14, 0.258, 0.055], [-0.105, 0.252, 0.042]];
    const cols = [s.shell, s.shell, s.shell, '#7a3d18', s.shell, '#7a3d18', s.trim, s.trim, s.trim];
    const o = pts.map((q, i) => aBall([q[0], q[1], 0], q[2], cols[i], [1, 1, 0.92], 9, 6));
    for (const z of [-1, 1]) {
      // ear tufts + inner ear
      o.push(aBall(onShell(E(z * 0.9, 1.05), 1.0), 0.036, s.shell, [1, 1.15, 0.8], 8, 6));
      o.push({ g: xf(sphere(0.02, 7, 5), onShell(E(z * 0.9, 1.05), 1.03), [0, 0, 0], [0.5, 0.9, 0.7]), c: s.trim });
      // peanut: two lobes (horizontal figure 8) with a brown outline, below the ticker
      const py = -0.2;
      const pl = (dp) => z * (Math.PI / 2 + 0.3 + dp);
      // peanut shell: three overlapping lobes (big, waist, big) outlined, then filled on top
      const lobes = [[-0.13, 0.034], [0.0, 0.026], [0.13, 0.031]];
      for (const [dp, r] of lobes) o.push(aDisc(pl(dp), py, r + 0.006, '#8a4b22', 1.012, 1, 12));
      for (const [dp, r] of lobes) o.push(aDisc(pl(dp), py, r, '#e8c07a', 1.03, 1, 12));
      o.push(aDisc(pl(-0.13), py + 0.005, 0.008, '#c99a55', 1.036, 1, 6), aDisc(pl(0.13), py - 0.004, 0.008, '#c99a55', 1.036, 1, 6));
    }
    return o;
  },
  cheeks(s) {
    const o = [];
    // wide pink snout pad on the chin guard with two nostrils
    o.push(aBall([0.19, -0.062, 0], 0.05, '#f2b8c6', [0.8, 0.62, 1.75], 12, 8));
    for (const z of [-1, 1]) {
      o.push(aBall([0.226, -0.045, z * 0.024], 0.0085, '#4a2a3a', [1, 1, 1], 6, 5));
      // round ears with pink inner
      const ep = onShell(E(z * 1.0, 1.0), 1.0);
      o.push({ g: xf(sphere(0.042, 10, 7), ep, [0, 0, 0], [1, 1, 0.6]), c: s.shell });
      o.push({ g: xf(sphere(0.026, 8, 6), onShell(E(z * 1.0, 1.0), 1.025), [0, 0, 0], [0.9, 0.9, 0.5]), c: '#f2b8c6' });
      // blush cheek + highlight, clearly visible below the visor edge
      o.push(aDisc(z * 1.3, -0.17, 0.05, '#ff8fae', 1.014, 1.15, 12));
      o.push(aDisc(z * 1.3 - z * 0.05, -0.14, 0.016, '#ffd0de', 1.018, 1, 8));
    }
    return o;
  },
  beak(s) {
    // two-part beak under the visor on the chin guard + white cheek patches
    const o = [
      aCone([0.165, -0.05, 0], [1, -0.12, 0], 0.052, 0.12, '#ff9f1c', 10, 0.7),
      aCone([0.165, -0.082, 0], [1, -0.06, 0], 0.042, 0.095, '#e07b00', 8, 0.6),
    ];
    for (const z of [-1, 1]) o.push(aDisc(z * 1.3, -0.03, 0.042, '#ffffff', 1.014, 1.0, 12));
    return o;
  },
  goatHorns(s) {
    const o = [];
    for (const z of [-1, 1]) {
      // ram horn: C-curve rising, sweeping back and curling down/out; ridged, tip lighter
      const base = [0.012, 0.085, z * 0.085];
      const R = 0.075;
      const steps = 12;
      const pts = [];
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 0.95;
        pts.push([base[0] - R * (1 - Math.cos(a)) * 1.05, base[1] + R * Math.sin(a) * 1.15, base[2] + z * 0.04 * Math.sin(a * 0.9)]);
      }
      const radii = pts.map((_, i) => 0.04 * Math.pow(1 - i / steps, 0.85) + 0.007);
      aSweep(pts, radii, 9).forEach((g, i) => o.push({ g, c: i >= steps - 2 ? '#ffe27a' : i % 2 ? '#f2c24d' : '#c99a1e' }));
      // gold collar over the base seam
      o.push({ g: tube([base[0], base[1] - 0.02, base[2]], [base[0], base[1] + 0.012, base[2]], 0.05, 10, 0.044), c: '#c99a1e' });
      // ear peg
      o.push({ g: xf(sphere(0.042, 9, 6), onShell(E(z * 1.7, -0.2), 1.14), [0, 0, z * 0.25], [1.5, 0.4, 1.0]), c: '#e6d9bd' });
    }
    // goatee under the chin guard
    o.push(aCone([0.165, -0.1, 0], [0.2, -1, 0], 0.03, 0.065, '#f1eee6', 7, 1.0));
    o.push(aCrown(0.4, Math.PI - 0.35, 0.02, '#f2c24d', 22));
    return o;
  },
  coinRing(s) {
    const o = [];
    // upright coin fin on the crown (reads from every angle) with a blue rim and embossed face
    const cy = HR.y * 0.98 + 0.042;
    o.push({ g: xf(cyl(0.07, 0.07, 0.014, 20), [-0.02, cy, 0], [Math.PI / 2, 0, 0]), c: '#ffd75e' });
    o.push({ g: xf(new THREE.TorusGeometry(0.07, 0.0105, 6, 22), [-0.02, cy, 0]), c: '#2f7be8' });
    for (const z of [-1, 1]) {
      o.push({ g: xf(new THREE.TorusGeometry(0.047, 0.005, 5, 18), [-0.02, cy, z * 0.0085]), c: '#e2a91d' });
      o.push({ g: xf(cyl(0.032, 0.032, 0.004, 14), [-0.02, cy, z * 0.0085], [Math.PI / 2, 0, 0]), c: '#ffb61e' });
    }
    // neck of the fin: a short stem into the shell
    o.push({ g: tube([-0.02, HR.y * 0.9, 0], [-0.02, cy - 0.03, 0], 0.012, 6), c: '#e2a91d' });
    // side coin decals, below the ticker band
    for (const z of [-1, 1]) {
      o.push(aDisc(z * (Math.PI / 2 + 0.05), -0.4, 0.066, '#2f7be8', 1.012, 1, 16));
      o.push(aDisc(z * (Math.PI / 2 + 0.05), -0.4, 0.056, '#e2a91d', 1.016, 1, 16));
      o.push(aDisc(z * (Math.PI / 2 + 0.05), -0.4, 0.04, '#ffd75e', 1.02, 1, 14));
      o.push(aDisc(z * (Math.PI / 2 + 0.05), -0.4, 0.02, '#ffb61e', 1.024, 1, 10));
    }
    return o;
  },
  inkPatch(s, lite) {
    const o = [];
    const ink = '#14141a';
    const sg = lite ? 8 : 12;
    // ink eye-patch sitting on the shell above the window (+z side) + splat blots
    o.push(aBlob(1.4, 0.6, 0.4, 0.33, ink, 1.014, sg, 0.22, 0.6));
    o.push(aBlob(1.05, 0.86, 0.14, 0.12, ink, 1.015, 8, 0.2, 1.3));
    o.push(aBlob(1.78, 0.42, 0.1, 0.08, ink, 1.015, 8, 0.2, 2.1));
    o.push(aBlob(1.18, 1.05, 0.07, 0.06, ink, 1.015, 6, 0.1, 0.2));
    // floppy ears: one black (ink), one white with a thick ink outline
    for (const z of [-1, 1]) {
      const p = onShell(E(z * 1.95, 0.78), 1.04);
      const rot = [z * 0.6, 0, z * 0.5];
      if (z > 0) o.push(aBallR(p, 0.05, ink, [0.5, 1.4, 0.8], rot, 9, 7));
      else {
        o.push(aBallR(p, 0.058, ink, [0.5, 1.4, 0.85], rot, 9, 7));
        o.push(aBallR([p[0] + 0.01, p[1] + 0.0, p[2]], 0.05, '#f4f4f6', [0.5, 1.33, 0.8], rot, 9, 7));
      }
    }
    // thick ink centre stripe, tapering to a point before the visor
    const pts = [];
    const nn = lite ? 12 : 22;
    for (let i = 0; i <= nn; i++) {
      const a = 0.64 + (Math.PI - 0.25 - 0.64) * (i / nn);
      pts.push(onShell([HR.x * Math.cos(a), HR.y * Math.sin(a), 0]));
    }
    o.push(aRibbonT(pts, (t) => 0.003 + 0.011 * Math.min(1, t * 4), ink, 1.012));
    return o;
  },
  swirl(s) {
    const o = [];
    // purple swirl above the ticker band on both sides
    for (const z of [-1, 1]) {
      const pts = [];
      for (let i = 0; i <= 26; i++) {
        const t = i / 26;
        const a = t * 8.4;
        const rr = 0.007 + t * 0.03;
        pts.push(onShell([-0.005 + z * 0 + rr * Math.cos(a) * 1.0, HR.y * 0.8 + rr * Math.sin(a) * 1.0, z * HR.z * 0.99]));
      }
      o.push(aRibbon(pts, 0.0065, '#6a3dff', 1.02));
    }
    // five-ball puff cloud crest on the crown
    const crest = [[-0.1, 0.05, -0.02, '#e8ffc0'], [-0.05, 0.065, 0.022, '#e8ffc0'], [0.0, 0.075, -0.01, '#ffffff'], [0.05, 0.065, 0.02, '#e8ffc0'], [0.1, 0.05, -0.018, '#e8ffc0']];
    for (const [x, r, zz, c] of crest) o.push(aBall([x * 0.9 - 0.01, HR.y * 0.92 + r * 0.7, zz], r, c, [1, 0.9, 1], 10, 7));
    // drifting puffs behind the helmet
    o.push(aBall([-0.19, 0.05, 0.03], 0.032, '#d8f7a8', [1, 0.9, 1], 8, 6));
    o.push(aBall([-0.215, 0.1, -0.03], 0.022, '#ffffff', [1, 0.9, 1], 8, 6));
    // stink lines: three short wavy strokes rising behind the crown
    for (const zz of [-0.06, 0, 0.06]) {
      let prev = null;
      for (let i = 0; i <= 6; i++) {
        const t = i / 6;
        const q = [-0.215 - 0.012 * t, 0.13 + 0.12 * t, zz + Math.sin(t * 7 + zz * 30) * 0.024];
        if (prev) o.push({ g: tube(prev, q, 0.012 * (1 - t * 0.5), 5, 0.012 * (1 - t * 0.5 - 0.08)), c: '#e4ffa8' });
        prev = q;
      }
    }
    return o;
  },
};

// ---------------------------------------------------------------------------------------
// the hero atlas (256 x 128): white block | ticker strip | number plate. null without a DOM.
const AT = { W: 256, H: 128, white: [232, 104, 24, 24], ticker: [0, 0, 256, 52], num: [0, 60, 64, 64], tag: [72, 60, 120, 40] };
const AT_WHITE = [(AT.white[0] + AT.white[2] / 2) / AT.W, 1 - (AT.white[1] + AT.white[3] / 2) / AT.H];
function lum(c) {
  const k = new THREE.Color(c);
  return 0.299 * k.r + 0.587 * k.g + 0.114 * k.b;
}
function paintHeroAtlas(spec, number, ticker) {
  const cv = realCanvas(AT.W, AT.H);
  const ctx = cv && cv.getContext && cv.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, AT.W, AT.H);
  const dark = lum(spec.shell) > 0.55;
  const ink = dark ? '#16171c' : '#ffffff';
  const edge = dark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.5)';
  const [tx, ty, tw, th] = AT.ticker;
  ctx.font = '900 40px "Arial Black", Impact, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  let size = 40;
  while (ctx.measureText(ticker).width > tw - 16 && size > 14) {
    size -= 2;
    ctx.font = `900 ${size}px "Arial Black", Impact, system-ui, sans-serif`;
  }
  ctx.lineWidth = 5;
  ctx.strokeStyle = edge;
  ctx.strokeText(ticker, tx + tw / 2, ty + th / 2 + 2);
  ctx.fillStyle = ink;
  ctx.fillText(ticker, tx + tw / 2, ty + th / 2 + 2);
  // race number plate
  const [nx, ny, nw, nh] = AT.num;
  ctx.fillStyle = '#f4f1ea';
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(nx + 2, ny + 2, nw - 4, nh - 4, 10) : ctx.rect(nx + 2, ny + 2, nw - 4, nh - 4);
  ctx.fill();
  ctx.fillStyle = '#16171c';
  const ns = String(number ?? 0);
  ctx.font = `900 ${ns.length > 2 ? 30 : 42}px "Arial Black", Impact, system-ui, sans-serif`;
  ctx.fillText(ns, nx + nw / 2, ny + nh / 2 + 3);
  // brand tag on the suit
  const [gx, gy, gw, gh] = AT.tag;
  ctx.font = '800 22px "Arial Black", Impact, system-ui, sans-serif';
  ctx.fillStyle = '#f4f1ea';
  ctx.fillText('BURN&EARN', gx + gw / 2, gy + gh / 2);
  const [wx, wy, ww, wh] = AT.white;
  ctx.fillStyle = '#fff';
  ctx.fillRect(wx, wy, ww, wh);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function atlasQuad(w, h, rect, flipU = false) {
  const g = new THREE.PlaneGeometry(w, h);
  const uv = g.attributes.uv;
  const [x, y, rw, rh] = rect;
  for (let i = 0; i < uv.count; i++) {
    let u = uv.getX(i);
    if (flipU) u = 1 - u;
    uv.setXY(i, (x + u * rw) / AT.W, 1 - (y + rh) / AT.H + (uv.getY(i) * rh) / AT.H);
  }
  return g;
}

/** Ellipsoid surface patch (helmet space) mapped to uv 0..1. */
function surfacePatch(phi0, phi1, th0, th1, nu, nv, lift, flipU = false) {
  const pos = [];
  const uvs = [];
  const idx = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const u = i / nu;
      const v = j / nv;
      const p = E(phi0 + (phi1 - phi0) * u, th0 + (th1 - th0) * v, lift);
      pos.push(p[0], p[1], p[2]);
      uvs.push(flipU ? 1 - u : u, v);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + 1;
      const c = a + nu + 1;
      const d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Decal patch on the helmet side (z sign) / back mapped to an atlas rect. */
function helmetDecal(kind, rect, lift = 1.008, xr = [-0.1, 0.09]) {
  const nx = 7;
  const ny = 3;
  const pos = [];
  const uvs = [];
  const idx = [];
  const [x0, y0, rw, rh] = rect;
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const u = i / nx;
      const v = j / ny;
      let p;
      if (kind === 'right' || kind === 'left') {
        const x = xr[0] + (xr[1] - xr[0]) * (kind === 'right' ? u : 1 - u);
        const y = 0.018 + 0.062 * v;
        const zz = HR.z * Math.sqrt(Math.max(0.01, 1 - (x / HR.x) ** 2 - (y / HR.y) ** 2));
        p = [x * lift, y, (kind === 'right' ? 1 : -1) * zz * lift];
      } else {
        // back: z from left to right as seen from behind (viewer behind looking +x: right = +z)
        const z = -0.075 + 0.15 * u;
        const y = 0.0 + 0.07 * v;
        const xx = -HR.x * Math.sqrt(Math.max(0.01, 1 - (z / HR.z) ** 2 - (y / HR.y) ** 2));
        p = [xx * lift, y, z * lift];
      }
      pos.push(p[0], p[1], p[2]);
      uvs.push((x0 + u * rw) / AT.W, 1 - (y0 + rh) / AT.H + (v * rh) / AT.H);
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i;
      const b = a + 1;
      const c = a + nx + 1;
      const d = c + 1;
      if (kind === 'right') idx.push(a, b, c, b, d, c);
      else if (kind === 'left') idx.push(a, c, b, b, c, d);
      else idx.push(a, b, c, b, d, c);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // make sure the patch faces outwards (flip when its first normal points inward)
  const n = g.attributes.normal;
  const p0 = g.attributes.position;
  const cx = p0.getX(0);
  const cz = p0.getZ(0);
  if (n.getX(0) * cx + n.getZ(0) * cz < 0) {
    const ia = g.index.array;
    for (let i = 0; i < ia.length; i += 3) {
      const t = ia[i + 1];
      ia[i + 1] = ia[i + 2];
      ia[i + 2] = t;
    }
    g.computeVertexNormals();
  }
  return { g, decal: true };
}

// side-ticker x range per hero (default -0.1..0.09 runs into the visor edge on the dog family)
const DECAL_X = { doge: [-0.105, 0.04], shib: [-0.105, 0.04], bonk: [-0.105, 0.04], wif: [-0.05, 0.045], floki: [-0.105, 0.04], neiro: [-0.105, 0.04], dogs: [-0.105, 0.04] };
function buildShell(spec, { lite, withDecals, frameColor }) {
  const ws = lite ? 16 : spec.hq ? 36 : 30;
  const hs = lite ? 9 : spec.hq ? 22 : 18;
  const g = new THREE.SphereGeometry(1, ws, hs);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const ux = p.getX(i);
    const uy = p.getY(i);
    const uz = p.getZ(i);
    const [x, y, z] = deformShell(ux, uy, uz, spec.id);
    p.setXYZ(i, x, y, z);
  }
  g.deleteAttribute('uv');
  // weld seams for smooth normals
  const shell = weld(g);
  g.dispose();
  const trim = rc(spec.trim);
  const base = rc(spec.shell);
  const tmp = new THREE.Color();
  const parts = [{
    g: shell,
    c: (x, y, z) => {
      // hq heroes get a crisp chin-guard edge (narrow transition) instead of a foggy wedge
      const t = spec.hq ? sstep(-0.066, -0.072, y) * sstep(0.045, 0.051, x) : sstep(-0.062, -0.088, y) * sstep(0.03, 0.07, x);
      return tmp.copy(base).lerp(trim, t);
    },
  }];
  // port frame: a rounded loop around the face-plate window
  if (!lite) {
    const pts = [];
    const N = 44;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const phi = (PORT.phi + 0.04) * Math.sign(c) * Math.pow(Math.abs(c), 0.42);
      const th = (PORT.t0 + PORT.t1) / 2 + ((PORT.t1 - PORT.t0) / 2 + 0.03) * Math.sign(s) * Math.pow(Math.abs(s), 0.42);
      pts.push(new THREE.Vector3(...onShell(E(phi, th), 1.012)));
    }
    const curve = new THREE.CatmullRomCurve3(pts, true);
    parts.push({ g: new THREE.TubeGeometry(curve, 44, 0.0075, 5, true), c: frameColor || '#101114' });
  }
  const acc = ACCESSORIES[spec.acc];
  if (acc) for (const part of acc(spec, lite)) parts.push(part);
  if (withDecals) {
    const xr = DECAL_X[spec.id] ?? spec.decalX;
    parts.push(helmetDecal('right', AT.ticker, 1.008, xr), helmetDecal('left', AT.ticker, 1.008, xr), helmetDecal('back', AT.ticker, 1.01));
  }
  return mergeReal(parts, AT_WHITE);
}

function weld(g) {
  // merge vertices at identical positions to get smooth normals across the uv seam
  const pos = g.attributes.position;
  const map = new Map();
  const out = [];
  const idx = [];
  const src = g.index;
  for (let i = 0; i < (src ? src.count : pos.count); i++) {
    const vi = src ? src.getX(i) : i;
    const key = `${Math.round(pos.getX(vi) * 1e5) + 0}|${Math.round(pos.getY(vi) * 1e5) + 0}|${Math.round(pos.getZ(vi) * 1e5) + 0}`; // +0: no "-0" keys at the sphere seam
    let id = map.get(key);
    if (id === undefined) {
      id = out.length / 3;
      map.set(key, id);
      out.push(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
    }
    idx.push(id);
  }
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  // drop degenerate triangles (poles)
  const clean = [];
  for (let i = 0; i < idx.length; i += 3) {
    if (idx[i] !== idx[i + 1] && idx[i + 1] !== idx[i + 2] && idx[i] !== idx[i + 2]) clean.push(idx[i], idx[i + 1], idx[i + 2]);
  }
  ng.setIndex(clean);
  ng.computeVertexNormals();
  return ng;
}

// ---------------------------------------------------------------------------------------
// the driver body (hips frame)
function loftY(secs, { radial = 14, n = 2.5 } = {}) {
  const pos = [];
  const idx = [];
  const e = 2 / n;
  for (const s of secs) {
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      pos.push((s.xc || 0) + s.rx * Math.sign(c) * Math.pow(Math.abs(c), e), s.y, (s.zc || 0) + s.rz * Math.sign(sn) * Math.pow(Math.abs(sn), e));
    }
  }
  for (let i = 0; i < secs.length - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j;
      const b = (i + 1) * radial + j;
      const c = i * radial + ((j + 1) % radial);
      const d = (i + 1) * radial + ((j + 1) % radial);
      idx.push(a, b, c, b, d, c);
    }
  }
  for (const [ri, up] of [[0, false], [secs.length - 1, true]]) {
    const s = secs[ri];
    const ci = pos.length / 3;
    pos.push(s.xc || 0, s.y, s.zc || 0);
    for (let j = 0; j < radial; j++) {
      const a = ri * radial + j;
      const b = ri * radial + ((j + 1) % radial);
      if (up) idx.push(ci, b, a);
      else idx.push(ci, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const SHOULDER = (side) => [-0.1, 0.47, side * 0.2];
const UPPER = 0.28;
const FORE = 0.27;
const FE = FORE + 0.025; // elbow to glove centre
const NECK = [-0.105, 0.54, 0];
const HEAD_OFF = [0.01, 0.125, 0];

// ---- dog-family suit designs: crisp panels instead of a muddy single tone (doge/shib/bonk/wif/floki/neiro/dogs)
const SUIT_STYLE = {
  doge: { main: '#e6a444', legs: '#f2dcae', panel: '#ff6b3d', edge: '#fff1d6', bib: '#fff1d6', pipe: '#ff6b3d', knee: '#ff6b3d', shoulder: '#ff6b3d' },
  shib: { main: '#ef7a34', legs: '#f2a15e', panel: '#fff4e6', edge: '#d21f2c', bib: '#fff4e6', pipe: '#d21f2c', knee: '#d21f2c', shoulder: '#d21f2c' },
  bonk: { main: '#e59a34', legs: '#a8672c', panel: '#6b3418', edge: '#fff0d0', bib: '#fff0d0', pipe: '#fff0d0', knee: '#6b3418', shoulder: '#6b3418' },
  wif: { main: '#d9a265', legs: '#f08cbb', panel: '#ff8fc0', edge: '#fff3df', bib: '#fff3df', pipe: '#ff8fc0', knee: '#fff3df', shoulder: '#ff8fc0' },
  floki: { main: '#8a4f2a', legs: '#5a3420', panel: '#6c7180', edge: '#b9bfcc', bib: '#6c7180', pipe: '#b9bfcc', knee: '#8d96a8', shoulder: '#8d96a8', collar: '#efe3cc', belt: true },
  neiro: { main: '#fbe9c4', legs: '#f7dca4', panel: '#ff8fab', edge: '#fffaf0', bib: '#fffaf0', pipe: '#ff8fab', knee: '#ff8fab', shoulder: '#ff8fab' },
  dogs: { main: '#f2f2f5', legs: '#f2f2f5', panel: '#14141a', edge: '#38b6ff', bib: null, pipe: '#38b6ff', knee: '#14141a', shoulder: '#14141a' },
};
// frogs + cats: explicit suit palettes (hard-edged panels, no toon-darkened body colour)
const SUIT_REAL = {
  pepe: { main: '#3f9d38', panel: '#ff6f91', pipe: '#f6e27a', pad: '#2c7a2a' },
  fwog: { main: '#8fcf5a', panel: '#ff7fa8', pipe: '#f4fbd8', pad: '#6aa83e' },
  turbo: { main: '#5a8f26', panel: '#ff3b3b', pipe: '#ffd21f', pad: '#36581a' },
  brett: { main: '#2f78e0', panel: '#ff9f1c', pipe: '#ffd08a', pad: '#1f4fa8' },
  popcat: { main: '#f0c488', panel: '#ff4d6d', pipe: '#fff6e8', pad: '#b9834a' },
  mog: { main: '#8d9aa8', panel: '#61f3ff', pipe: '#e6ffff', pad: '#5c6874' },
  mew: { main: '#ffc6dc', panel: '#7cc7ff', pipe: '#ffffff', pad: '#d98fb0' },
};
function suitColors(hero, spec) {
  const st = SUIT_STYLE[spec.id];
  if (st) {
    return {
      main: new THREE.Color(st.main), panel: new THREE.Color(st.panel), pipe: new THREE.Color(st.pipe),
      dark: new THREE.Color('#1c1d22'), glove: new THREE.Color('#202228'), boot: new THREE.Color(spec.id === 'dogs' ? '#16171b' : '#23242a'), st,
    };
  }
  const ov = SUIT_REAL[hero.id];
  if (ov) {
    return {
      main: new THREE.Color(ov.main), panel: new THREE.Color(ov.panel), pipe: new THREE.Color(ov.pipe), pad: new THREE.Color(ov.pad),
      dark: new THREE.Color('#1c1d22'), glove: new THREE.Color('#202228'), boot: new THREE.Color('#23242a'), hard: true,
    };
  }
  const main = new THREE.Color(hero.colors.main).multiplyScalar(0.55);
  // very bright heroes (white / cream) would glare: tone them down a touch
  const l = lum(main);
  if (l > 0.62) main.multiplyScalar(0.78);
  const out = {
    main,
    panel: new THREE.Color(hero.colors.second).multiplyScalar(0.85),
    pipe: new THREE.Color(hero.colors.accent === '#111111' ? spec.suit : hero.colors.accent),
    dark: new THREE.Color('#1c1d22'),
    glove: new THREE.Color('#202228'),
    boot: new THREE.Color('#23242a'),
  };
  const look = SUIT_LOOK[hero.id];
  if (look) {
    // hand-picked flat palette: no vertex gradients, hard-edged panels added as geometry
    out.main = new THREE.Color(look.main);
    out.pipe = new THREE.Color(look.pipe);
    out.glove = new THREE.Color(look.glove);
    out.boot = new THREE.Color(look.boot);
    out.dark = new THREE.Color(look.main).multiplyScalar(0.55);
    if (look.cuff) out.cuff = new THREE.Color(look.cuff);
    out.flat = true;
  }
  return out;
}

// torso loft sections (shared with the crisp colour panels below)
const TORSO_SECS = [
  { y: 0.0, xc: 0.0, rx: 0.1, rz: 0.15 }, { y: 0.14, xc: -0.02, rx: 0.1, rz: 0.145 },
  { y: 0.3, xc: -0.055, rx: 0.112, rz: 0.17 }, { y: 0.43, xc: -0.085, rx: 0.105, rz: 0.2 },
  { y: 0.5, xc: -0.1, rx: 0.08, rz: 0.17 }, { y: 0.54, xc: -0.105, rx: 0.058, rz: 0.075 },
];
function torsoPt(a, y, lift) {
  let i = 0;
  while (i < TORSO_SECS.length - 2 && y > TORSO_SECS[i + 1].y) i++;
  const A = TORSO_SECS[i];
  const B = TORSO_SECS[i + 1];
  const t = (y - A.y) / (B.y - A.y);
  const xc = A.xc + (B.xc - A.xc) * t;
  const rx = A.rx + (B.rx - A.rx) * t;
  const rz = A.rz + (B.rz - A.rz) * t;
  const c = Math.cos(a);
  const sn = Math.sin(a);
  const px = rx * Math.sign(c) * Math.pow(Math.abs(c), 0.8);
  const pz = rz * Math.sign(sn) * Math.pow(Math.abs(sn), 0.8);
  const nx = px / (rx * rx);
  const nz = pz / (rz * rz);
  const nl = Math.hypot(nx, nz) || 1;
  return [xc + px + (nx / nl) * lift, y, pz + (nz / nl) * lift];
}
/** flat-coloured panel hugging the torso between angles a0..a1 (0 = chest front, +-pi/2 = sides) and heights y0..y1 */
function torsoPatch(a0, a1, y0, y1, c, na = 6, ny = 5, lift = 0.004) {
  const pos = [];
  const idx = [];
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= na; i++) {
      const p = torsoPt(a0 + (a1 - a0) * (i / na), y0 + (y1 - y0) * (j / ny), lift);
      pos.push(p[0], p[1], p[2]);
    }
  }
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < na; i++) {
      const a = j * (na + 1) + i;
      idx.push(a, a + na + 1, a + 1, a + 1, a + na + 1, a + na + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // face outwards: flip when the first normal points at the torso axis
  const n = g.attributes.normal;
  const p0 = g.attributes.position;
  const mid = Math.floor(p0.count / 2);
  const cx = p0.getX(mid) - TORSO_SECS[2].xc;
  const cz = p0.getZ(mid);
  if (n.getX(mid) * cx + n.getZ(mid) * cz < 0) {
    for (let i = 0; i < idx.length; i += 3) {
      const t = idx[i + 1];
      idx[i + 1] = idx[i + 2];
      idx[i + 2] = t;
    }
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return { g, c };
}
/** recolour a styled hero's suit parts and add the crisp panels (parts order: see buildSuit) */
function styleSuit(parts, sc, lite) {
  const st = sc.st;
  const col = (h) => new THREE.Color(h);
  parts[0].c = sc.main;
  parts[1].c = col(st.legs);
  for (const k of [2, 10]) {
    parts[k].c = col(st.legs);
    parts[k + 1].c = col(st.legs);
    parts[k + 2].c = col(st.knee || st.legs);
    parts[k + 2].g.dispose();
    parts[k + 2].g = dotAt([0.37, 0.19, (k === 2 ? -1 : 1) * 0.125], 0.062, lite ? 8 : 10);
    parts[k + 3].c = col(st.legs);
  }
  for (const [k, sd] of [[21, -1], [22, 1]]) {
    parts[k].c = col(st.shoulder || '#1c1d22');
    parts[k].g.dispose();
    parts[k].g = dotAt([SHOULDER(sd)[0], SHOULDER(sd)[1] + 0.012, SHOULDER(sd)[2] + sd * 0.006], 0.054, lite ? 8 : 10);
  }
  if (st.collar) parts[19].c = col(st.collar);
  const na = lite ? 3 : 4;
  const ny = lite ? 2 : 3;
  for (const sd of [-1, 1]) {
    const c0 = sd * Math.PI / 2;
    // side panel with a coloured edge piping
    parts.push(torsoPatch(c0 - 0.62, c0 + 0.62, 0.05, 0.4, col(st.edge), na, ny, 0.0035));
    parts.push(torsoPatch(c0 - 0.5, c0 + 0.5, 0.075, 0.375, col(st.panel), na, ny, 0.0055));
  }
  if (st.bib) {
    parts.push(torsoPatch(-0.62, 0.62, 0.17, 0.44, col(st.bib), lite ? 4 : 6, lite ? 2 : 3, 0.0045));
    if (st.belt) parts.push(torsoPatch(-1.0, 1.0, 0.08, 0.14, col('#3a2414'), lite ? 6 : 12, 1, 0.0065));
  }
  if (st.belt && !st.bib) parts.push(torsoPatch(-1.0, 1.0, 0.08, 0.14, col('#3a2414'), lite ? 6 : 12, 1, 0.0065));
}

/** hard-edged side panel + piping laid on the torso loft (separate geometry: no vertex colour blending) */
function torsoPanels(secs, sc, lite) {
  const out = [];
  const e = 2 / 2.5;
  const at = (y, a, lift) => {
    let i = 0;
    while (i < secs.length - 2 && y > secs[i + 1].y) i++;
    const t = (y - secs[i].y) / (secs[i + 1].y - secs[i].y);
    const L = (k) => secs[i][k] + ((secs[i + 1][k]) - secs[i][k]) * t;
    const xc = (secs[i].xc || 0) + ((secs[i + 1].xc || 0) - (secs[i].xc || 0)) * t;
    const c = Math.cos(a);
    const sn = Math.sin(a);
    const rx = L('rx');
    const rz = L('rz');
    const x = rx * Math.sign(c) * Math.pow(Math.abs(c), e);
    const z = rz * Math.sign(sn) * Math.pow(Math.abs(sn), e);
    const n = new THREE.Vector2(x / (rx * rx), z / (rz * rz)).normalize();
    return [xc + x + n.x * lift, y, z + n.y * lift];
  };
  const strip = (side, a0, a1, y0, y1, lift, col, nu = 4, nv = 6) => {
    const pos = [];
    const idx = [];
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const a = side > 0 ? Math.PI / 2 + a0 + ((a1 - a0) * i) / nu : -Math.PI / 2 - a0 - ((a1 - a0) * i) / nu;
        pos.push(...at(y0 + ((y1 - y0) * j) / nv, a, lift));
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = j * (nu + 1) + i;
        const b = a + 1;
        const c = a + nu + 1;
        const d = c + 1;
        idx.push(a, b, c, b, d, c);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return { g: doubleSide(g), c: col };
  };
  const nv = lite ? 4 : 7;
  for (const side of [-1, 1]) {
    out.push(strip(side, -0.55, 0.55, 0.06, 0.45, 0.007, sc.panel, 3, nv));
    out.push(strip(side, -0.66, -0.55, 0.05, 0.46, 0.0095, sc.pipe, 1, nv));
    out.push(strip(side, 0.55, 0.66, 0.05, 0.46, 0.0095, sc.pipe, 1, nv));
  }
  return out;
}

function buildSuit(hero, spec, { lite, withTag, collar }) {
  const sc = suitColors(hero, spec);
  const hq = !!spec.hq && !lite;
  const ra = (n) => (lite ? Math.max(5, Math.round(n * 0.55)) : hq ? Math.round(n * 1.25) : n);
  const parts = [];
  const tmp = new THREE.Color();
  // torso
  const secs = [
    { y: 0.0, xc: 0.0, rx: 0.1, rz: 0.15 }, { y: 0.14, xc: -0.02, rx: 0.1, rz: 0.145 },
    { y: 0.3, xc: -0.055, rx: 0.112, rz: 0.17 }, { y: 0.43, xc: -0.085, rx: 0.105, rz: 0.2 },
    { y: 0.5, xc: -0.1, rx: 0.08, rz: 0.17 }, { y: 0.54, xc: -0.105, rx: 0.058, rz: 0.075 },
  ];
  parts.push({
    g: loftY(secs, { radial: ra(16) }),
    c: (x, y, z, nx, ny, nz) => {
      if (sc.flat) return sc.main;
      const az = Math.abs(nz);
      if (sc.hard) return sc.main;
      if (y > 0.04 && y < 0.46 && az > 0.62) return sc.panel;
      if (y > 0.04 && y < 0.46 && az > 0.5) return sc.pipe;
      return tmp.copy(sc.main);
    },
  });
  if (sc.hard) for (const pp of torsoPanels(secs, sc, lite)) parts.push(pp);
  // pelvis, thighs, shins, knees
  parts.push({ g: xf(sphere(0.15, ra(12), ra(8)), [0.0, 0.0, 0], [0, 0, 0], [0.78, 0.6, 1.08]), c: sc.main });
  const legSide = [];
  for (const s of [-1, 1]) {
    const hip = [0.0, 0.0, s * 0.085];
    const knee = [0.37, 0.19, s * 0.125];
    const ankle = [0.6, -0.02, s * 0.095];
    if (hq) {
      // matched radii at the joints + a knee ball and ankle sleeve that fully cover the seams
      parts.push({ g: tube(hip, knee, 0.076, ra(8), 0.062), c: sc.main });
      parts.push({ g: tube(knee, ankle, 0.062, ra(8), 0.046), c: sc.main });
      parts.push({ g: xf(sphere(0.07, 14, 9), [knee[0], knee[1] + 0.004, knee[2] + s * 0.004]), c: sc.main });
      const ad = new THREE.Vector3(ankle[0] - knee[0], ankle[1] - knee[1], ankle[2] - knee[2]).normalize();
      const a0 = [ankle[0] - ad.x * 0.035, ankle[1] - ad.y * 0.035, ankle[2] - ad.z * 0.035];
      const a1 = [ankle[0] + ad.x * 0.03, ankle[1] + ad.y * 0.03, ankle[2] + ad.z * 0.03];
      parts.push({ g: tube(a0, a1, 0.052, ra(8), 0.052), c: sc.pipe });
    } else {
      parts.push({ g: tube(hip, knee, 0.076, ra(8), 0.058), c: sc.main });
      parts.push({ g: tube(knee, ankle, 0.056, ra(8), 0.044), c: sc.main });
      parts.push({ g: dotAt(knee, 0.062, ra(8)), c: sc.main });
    }
    parts.push({ g: dotAt(hip, 0.078, ra(8)), c: sc.main });
    // leg stripe
    parts.push({ g: hq ? tube([0.1, 0.05, s * 0.158], [0.34, 0.2, s * 0.178], 0.011, 5) : tube([0.1, 0.05, s * 0.165], [0.34, 0.2, s * 0.185], 0.012, 4), c: sc.pipe });
    // boots: rounded box + sole + toe
    parts.push({ g: xf(roundBox(0.2, 0.075, 0.095, 0.03, 2), [ankle[0] + 0.05, ankle[1] - 0.02, ankle[2]], [0, 0, 0.12]), c: sc.boot });
    parts.push({ g: xf(roundBox(0.215, 0.018, 0.1, 0.008, 1), [ankle[0] + 0.052, ankle[1] - 0.065, ankle[2]], [0, 0, 0.12]), c: sc.pipe });
    parts.push({ g: xf(roundBox(0.06, 0.07, 0.085, 0.025, 2), [ankle[0] - 0.02, ankle[1] + 0.03, ankle[2]]), c: sc.boot });
    legSide.push(s);
  }
  // rib protector / back hump, neck collar
  parts.push({ g: xf(sphere(0.1, ra(12), ra(8)), [-0.2, 0.3, 0], [0, 0, 0], [0.7, 1.45, 1.55]), c: sc.dark });
  parts.push({ g: xf(cyl(0.064, 0.078, 0.07, ra(12)), [NECK[0], 0.545, 0]), c: collar || sc.dark });
  parts.push({ g: xf(cyl(0.067, 0.067, 0.014, ra(12)), [NECK[0], 0.585, 0]), c: sc.pipe });
  // shoulder pads / epaulettes
  for (const s of [-1, 1]) parts.push({ g: dotAt([SHOULDER(s)[0], SHOULDER(s)[1] + 0.012, SHOULDER(s)[2] + s * 0.006], 0.054, ra(8)), c: sc.pad || sc.dark });
  // chest belt + buckle
  if (withTag) {
    // number plate on the back, brand tag on the chest
    const g1 = atlasQuad(0.17, 0.17, AT.num);
    g1.rotateY(-Math.PI / 2);
    g1.translate(-0.275, 0.3, 0);
    parts.push({ g: g1, decal: true });
  }
  if (sc.st) styleSuit(parts, sc, lite);
  return { parts, colors: sc };
}
const dotAt = (p, r, seg) => xf(sphere(r, seg, Math.max(4, Math.round(seg * 0.7))), p);

/** per-hero extras on the suit (scarf, bell, red collar...) */
function suitExtras(spec) {
  const o = [];
  const look = SUIT_LOOK[spec.id];
  if (look && look.belly) {
    // hard-edged chest/belly panel as real geometry (centre on the torso front, slightly proud)
    const rx = spec.id === 'not' ? 0.012 : 0.05;
    o.push({ g: xf(sphere(1, 14, 9), [0.028, 0.27, 0], [0, 0, 0.16], [rx, 0.165, spec.id === 'goat' ? 0.1 : 0.115]), c: look.belly });
  }
  if (spec.id === 'not') {
    // embossed coin on the chest
    o.push({ g: xf(cyl(0.062, 0.062, 0.012, 20), [0.07, 0.29, 0], [0, 0, -Math.PI / 2 + 0.2]), c: '#ffd75e' });
    o.push({ g: xf(new THREE.TorusGeometry(0.062, 0.008, 5, 20), [0.077, 0.29, 0], [0, Math.PI / 2, 0.2]), c: '#2f7be8' });
    o.push({ g: xf(cyl(0.036, 0.036, 0.016, 14), [0.073, 0.29, 0], [0, 0, -Math.PI / 2 + 0.2]), c: '#ffb61e' });
  }
  if (spec.id === 'pengu') {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      o.push({ g: xf(new THREE.TorusGeometry(0.085, 0.026, 6, 8, Math.PI * 2 / 6 * 1.05), [NECK[0], 0.555, 0], [Math.PI / 2, 0, a]), c: i % 2 ? '#ffffff' : '#ff9f1c' });
    }
  } else if (spec.id === 'floki') {
    // fur collar + braided beard
    o.push({ g: xf(new THREE.TorusGeometry(0.076, 0.02, 5, 12), [NECK[0], 0.572, 0], [Math.PI / 2, 0, 0]), c: '#efe3cc' });
    // one broad fur beard with two braid tips
    o.push({ g: xf(sphere(0.05, 9, 6), [NECK[0] + 0.085, 0.51, 0], [0, 0, -0.15], [0.55, 1.25, 1.45]), c: '#efe3cc' });
    for (const z of [-1, 1]) o.push({ g: xf(sphere(0.02, 6, 4), [NECK[0] + 0.09, 0.44, z * 0.03], [0, 0, -0.15], [0.8, 1.7, 0.8]), c: '#d9c9a8' });
  } else if (spec.id === 'popcat') {
    o.push({ g: xf(sphere(0.02, 7, 5), [NECK[0] + 0.07, 0.55, 0.0]), c: '#f2c24d' });
  } else if (spec.id === 'goat') {
    o.push({ g: xf(new THREE.TorusGeometry(0.082, 0.03, 6, 14), [NECK[0], 0.56, 0], [Math.PI / 2, 0, 0]), c: '#c4392e' });
  } else if (spec.id === 'mew') {
    o.push({ g: xf(new THREE.TorusGeometry(0.07, 0.014, 5, 12), [NECK[0], 0.572, 0], [Math.PI / 2, 0, 0]), c: '#7cc7ff' });
  } else if (spec.id === 'brett') {
    o.push({ g: xf(new THREE.TorusGeometry(0.072, 0.02, 5, 12), [NECK[0], 0.572, 0], [Math.PI / 2, 0, 0]), c: '#2d63c9' });
  }
  return o;
}

// ---------------------------------------------------------------------------------------
// arms: ONE dynamic geometry (2 arms x [upper, fore + glove]); vertices re-posed per update
function buildArmRig(hero, spec, { lite }) {
  const sc = suitColors(hero, spec);
  const seg = lite ? 5 : spec.hq ? 10 : 8;
  const pieces = [];
  const mk = (kind, side) => {
    const parts = [];
    if (kind === 'upper') {
      const g = new THREE.CylinderGeometry(0.043, 0.052, UPPER, seg, 1, true);
      g.rotateZ(-Math.PI / 2);
      g.translate(UPPER / 2, 0, 0);
      parts.push({ g, c: sc.main });
      parts.push({ g: dotAt([0, 0, 0], 0.052, seg), c: sc.main });
      parts.push({ g: dotAt([UPPER, 0, 0], 0.043, seg), c: sc.main });
      parts.push({ g: tube([0.06, 0.0, 0], [0.18, 0.0, 0], 0.0545, seg, 0.0535), c: sc.pipe });
    } else {
      const g = new THREE.CylinderGeometry(0.036, 0.043, FORE, seg, 1, true);
      g.rotateZ(-Math.PI / 2);
      g.translate(FORE / 2, 0, 0);
      parts.push({ g, c: sc.main });
      parts.push({ g: tube([FORE - 0.07, 0, 0], [FORE - 0.02, 0, 0], 0.041, seg, 0.04), c: sc.cuff || sc.pipe });
      // glove: cuff + palm block + curled fingers + thumb
      parts.push({ g: xf(roundBox(0.085, 0.07, 0.078, 0.025, 2), [FORE + 0.025, 0, 0]), c: sc.glove });
      parts.push({ g: xf(roundBox(0.045, 0.034, 0.07, 0.014, 1), [FORE + 0.075, -0.016, 0]), c: sc.glove });
      parts.push({ g: xf(roundBox(0.06, 0.02, 0.02, 0.008, 1), [FORE + 0.02, 0.02, -side * 0.044], [0, 0.4 * side, 0]), c: sc.glove });
      parts.push({ g: xf(roundBox(0.026, 0.02, 0.07, 0.008, 1), [FORE + 0.04, 0.036, 0]), c: sc.pipe });
    }
    return mergeReal(parts, AT_WHITE);
  };
  const geos = [mk('upper', -1), mk('fore', -1), mk('upper', 1), mk('fore', 1)];
  const counts = geos.map((g) => g.attributes.position.count);
  const total = counts.reduce((a, b) => a + b, 0);
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const col = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  const idx = [];
  const base = [];
  const bnor = [];
  const owner = new Uint8Array(total);
  let o = 0;
  geos.forEach((g, pi) => {
    base.push(g.attributes.position.array.slice());
    bnor.push(g.attributes.normal.array.slice());
    col.set(g.attributes.color.array, o * 3);
    uv.set(g.attributes.uv.array, o * 2);
    for (let i = 0; i < g.index.count; i++) idx.push(g.index.getX(i) + o);
    owner.fill(pi, o, o + counts[pi]);
    o += counts[pi];
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0.2, 0.4, 0), 0.9);
  const offs = [0];
  counts.forEach((c, i) => offs.push(offs[i] + c));
  const m = new THREE.Matrix4();
  const R = new THREE.Matrix3();
  const ex = new THREE.Vector3();
  const ey = new THREE.Vector3();
  const ez = new THREE.Vector3();
  const v = new THREE.Vector3();
  const hint = new THREE.Vector3(0, 1, 0);
  const place = (piece, origin, dir, up) => {
    ex.copy(dir).normalize();
    ey.copy(up).addScaledVector(ex, -up.dot(ex));
    if (ey.lengthSq() < 1e-6) ey.set(0, 0, 1);
    ey.normalize();
    ez.crossVectors(ex, ey);
    m.makeBasis(ex, ey, ez);
    m.setPosition(origin);
    R.setFromMatrix4(m);
    const bp = base[piece];
    const bn = bnor[piece];
    for (let i = offs[piece], k = 0; i < offs[piece + 1]; i++, k += 3) {
      v.set(bp[k], bp[k + 1], bp[k + 2]).applyMatrix4(m);
      pos[i * 3] = v.x;
      pos[i * 3 + 1] = v.y;
      pos[i * 3 + 2] = v.z;
      v.set(bn[k], bn[k + 1], bn[k + 2]).applyMatrix3(R);
      nor[i * 3] = v.x;
      nor[i * 3 + 1] = v.y;
      nor[i * 3 + 2] = v.z;
    }
  };
  const S = [new THREE.Vector3(), new THREE.Vector3()];
  const H = [new THREE.Vector3(), new THREE.Vector3()];
  const elbow = new THREE.Vector3();
  const d = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const wristDir = new THREE.Vector3();
  const upv = new THREE.Vector3();
  /** hands: two target points (hips frame) for the glove centres */
  function pose(hands) {
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      S[i].set(...SHOULDER(side));
      // the glove centre sits ~0.04 m beyond the forearm's end: aim the forearm end a bit short
      d.subVectors(hands[i], S[i]);
      let dist = d.length();
      const reach = (UPPER + FE) * 0.995;
      if (dist > reach) {
        d.multiplyScalar(reach / dist);
        dist = reach;
      }
      const wu = d.clone().normalize();
      const L = Math.max(0.15, dist);
      const a = (UPPER * UPPER - FE * FE + L * L) / (2 * L);
      const h = Math.sqrt(Math.max(0, UPPER * UPPER - a * a));
      pole.set(-0.25, -0.7, side * 0.9);
      pole.addScaledVector(wu, -pole.dot(wu)).normalize();
      elbow.copy(S[i]).addScaledVector(wu, a).addScaledVector(pole, h);
      upv.copy(hint);
      place(i * 2, S[i], elbow.clone().sub(S[i]), upv);
      wristDir.copy(hands[i]).sub(elbow);
      place(i * 2 + 1, elbow, wristDir, upv);
    }
    geo.attributes.position.needsUpdate = true;
    geo.attributes.normal.needsUpdate = true;
  }
  return { geo, pose, dispose() { geo.dispose(); for (const g of geos) g.dispose(); } };
}

const DEFAULT_WHEEL = { center: [0.35, 0.44, 0], radius: 0.13, tilt: -0.85 };

/** Grip points on the wheel (hips frame) for steering angle `ang`. */
function gripPoints(W, ang, out = [new THREE.Vector3(), new THREE.Vector3()]) {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const ct = Math.cos(W.tilt);
  const st = Math.sin(W.tilt);
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    // rim point at 9 / 3 o'clock, a little above the horizontal axis
    const ly = W.radius * 0.38;
    const lz = side * W.radius * 0.925;
    const y = ly * ca - lz * sa;
    const z = ly * sa + lz * ca;
    out[i].set(W.center[0] - y * st, W.center[1] + y * ct, W.center[2] + z);
  }
  return out;
}

// ---------------------------------------------------------------------------------------
// face plate (stylised eye strip behind the visor)
function skinFor(hero) {
  const c = new THREE.Color(hero.colors.main);
  const hsl = {};
  c.getHSL(hsl);
  return new THREE.Color().setHSL(hsl.h, Math.min(0.35, hsl.s * 0.45), Math.max(0.5, Math.min(0.78, hsl.l * 0.85 + 0.12)));
}
function paintFace(ctx, hero, expr, skin) {
  const W = 128;
  const H = 64;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#090a0d';
  ctx.fillRect(0, 0, W, H);
  // skin strip
  const g = ctx.createLinearGradient(0, 0, 0, H);
  const hex = (c) => `#${c.getHexString()}`;
  g.addColorStop(0, hex(skin.clone().multiplyScalar(0.8)));
  g.addColorStop(0.5, hex(skin));
  g.addColorStop(1, hex(skin.clone().multiplyScalar(0.85)));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(W / 2, H * 0.52, W * 0.46, H * 0.36, 0, 0, Math.PI * 2);
  ctx.fill();
  const eye = hero.colors.eye && hero.colors.eye !== '#111111' ? hero.colors.eye : '#2a1a10';
  const brow = '#2a1a14';
  const E2 = [[38, 34], [90, 34]];
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const eyeOpen = (x, y, rx, ry, iris) => {
    ctx.fillStyle = '#fbfaf5';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = eye;
    ctx.beginPath();
    ctx.arc(x + 1, y + 0.5, iris, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(x + 1 - iris * 0.35, y - iris * 0.3, iris * 0.28, 0, Math.PI * 2);
    ctx.fill();
  };
  const browLine = (x, y, ang, len, w = 4) => {
    ctx.strokeStyle = brow;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(x - Math.cos(ang) * len, y - Math.sin(ang) * len);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  };
  E2.forEach(([x, y], i) => {
    const s = i === 0 ? 1 : -1; // inner side sign
    if (expr === 'happy' || expr === 'cheer') {
      // smiling eyes: upward arcs
      ctx.strokeStyle = '#1e1410';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(x, y + 7, expr === 'cheer' ? 11 : 9, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
      browLine(x, y - 15, -0.1 * s, 10, 3.5);
    } else if (expr === 'shocked') {
      eyeOpen(x, y, 12, 13, 5.5);
      browLine(x, y - 21, 0.12 * s, 11);
    } else if (expr === 'dizzy') {
      ctx.fillStyle = '#fbfaf5';
      ctx.beginPath();
      ctx.ellipse(x, y + 2, 11, 7, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = eye;
      ctx.beginPath();
      ctx.arc(x + 3 * s, y + 4, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = skin.clone().multiplyScalar(0.9).getStyle();
      ctx.fillRect(x - 13, y - 9, 26, 9); // heavy lids
      ctx.strokeStyle = '#1e1410';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 12, y);
      ctx.lineTo(x + 12, y);
      ctx.stroke();
      browLine(x, y - 15, -0.25 * s, 10);
    } else if (expr === 'angry') {
      eyeOpen(x, y + 2, 11, 6.5, 4.5);
      ctx.fillStyle = skin.clone().multiplyScalar(0.92).getStyle();
      ctx.beginPath();
      ctx.moveTo(x - 13, y - 6);
      ctx.lineTo(x + 13 * -s * -1, y - 6 + 8 * s);
      ctx.lineTo(x + 13, y - 6);
      ctx.fill();
      browLine(x, y - 12, 0.38 * s, 12, 4.5);
    } else if (expr === 'smug') {
      eyeOpen(x, y + 2, 11, 5.5, 4.5);
      ctx.fillStyle = skin.clone().multiplyScalar(0.95).getStyle();
      ctx.fillRect(x - 13, y - 6, 26, 5);
      browLine(x, y - 12, i === 0 ? -0.22 : 0.05, 11);
    } else {
      // focused
      eyeOpen(x, y + 1, 11, 7.5, 4.8);
      browLine(x, y - 13, 0.14 * s, 11);
    }
  });
  // nose bridge shadow
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(W / 2 - 3, 24, 6, 30);
}

// ---------------------------------------------------------------------------------------
// painted visors (frogs + cats): the resting visor-down state carries the hero's face.
// canvas 256x128 maps to the visor patch (u: phi -1.04..1.04, v: th -0.31..0.54). null without a DOM.
function paintVisorArt(id) {
  const cv = realCanvas(256, 128);
  const ctx = cv && cv.getContext && cv.getContext('2d');
  if (!ctx) return null;
  const W = 256;
  const H = 128;
  const EX = [78, 178];
  const EY = 64;
  const base = { pepe: ['#16301a', '#0b140c'], fwog: ['#1d3a24', '#0e1a12'], turbo: ['#2b2a14', '#0f0f08'], brett: ['#10264f', '#070d1c'], popcat: ['#33202a', '#150d12'], mew: ['#8d7fe0', '#5a4fb0'] }[id] || ['#10131c', '#07080c'];
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, base[0]);
  g.addColorStop(1, base[1]);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.lineCap = 'round';
  const ell = (x, y, rx, ry, col) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  const glint = (x, y, r) => ell(x, y, r, r, '#ffffff');
  if (id === 'pepe') {
    // heavy half-lidded sad-smug stare
    for (const x of EX) {
      ell(x, EY + 4, 30, 19, '#f7f7ee');
      ell(x + 2, EY + 8, 9.5, 9.5, '#07070a');
      glint(x - 1, EY + 5, 2.6);
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, EY + 4, 30, 19, 0, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#3f9d38';
      ctx.fillRect(x - 34, EY - 20, 68, 25); // heavy lid
      ctx.restore();
      ctx.strokeStyle = '#13270f';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(x - 32, EY + 5);
      ctx.lineTo(x + 32, EY + 5);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(19,39,15,0.7)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(x, EY + 12, 24, 0.25, Math.PI - 0.25);
      ctx.stroke();
    }
  } else if (id === 'fwog') {
    // blushing cheeks + a tiny derp dot-nose: the googly eyes are on the helmet bumps
    for (const x of [58, 198]) ell(x, EY + 16, 17, 9, 'rgba(255,127,168,0.8)');
    for (const x of [118, 138]) ell(x, EY + 6, 2.6, 2.6, '#ffb8d0');
  } else if (id === 'turbo') {
    // narrow determined eyes under hard brows
    for (const [i, x] of EX.entries()) {
      const sg = i === 0 ? 1 : -1;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(x, EY + 4, 27, 12, sg * 0.12, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#fbf5d8';
      ctx.fillRect(x - 30, EY - 10, 60, 30);
      ell(x, EY + 4, 8.5, 8.5, '#0a0a0c');
      glint(x - 2, EY + 1, 2.4);
      ctx.restore();
      ctx.strokeStyle = '#ffd21f';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(x - sg * 30, EY - 13 - sg * 4);
      ctx.lineTo(x + sg * 30, EY - 13 + sg * 6);
      ctx.stroke();
    }
  } else if (id === 'brett') {
    // big oval white eyes, relaxed lids, reflections
    for (const x of EX) {
      ell(x, EY + 2, 25, 24, '#f3f8ff');
      ell(x + 2, EY + 8, 11, 12, '#0a1530');
      glint(x - 4, EY + 2, 4.2);
      ctx.fillStyle = '#10264f';
      ctx.fillRect(x - 28, EY - 24, 56, 15); // relaxed lid
      ctx.strokeStyle = '#3f95ff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x - 26, EY - 9);
      ctx.lineTo(x + 26, EY - 9);
      ctx.stroke();
    }
  } else if (id === 'popcat') {
    // big shiny round eyes
    for (const x of EX) {
      ell(x, EY + 2, 19, 21, '#f7f1e6');
      ell(x, EY + 4, 12, 14, '#14090d');
      glint(x - 4, EY - 2, 4.5);
      glint(x + 4, EY + 8, 2);
    }
  } else if (id === 'mew') {
    // huge blue eyes with highlights
    for (const x of EX) {
      ell(x, EY + 2, 26, 27, '#fdfbff');
      ell(x, EY + 4, 19, 21, '#2f6fd8');
      ell(x, EY + 5, 9.5, 12, '#0b1a3d');
      glint(x - 7, EY - 6, 5.5);
      glint(x + 6, EY + 12, 2.6);
    }
  }
  // glassy sheen on the upper edge
  const sh = ctx.createLinearGradient(0, 0, 0, H * 0.5);
  sh.addColorStop(0, 'rgba(255,255,255,0.20)');
  sh.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = sh;
  ctx.fillRect(0, 0, W, H * 0.5);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// ---------------------------------------------------------------------------------------
let heroCache = new Map(); // lite geometry cache per hero (shared between karts)

/**
 * @param {string} id hero id
 * @param {{quality?:string, wheel?:object, detail?:'full'|'lite', number?:number, ticker?:string}} [o]
 */
export function makeCharacterReal(id, o = {}) {
  const lite = o.detail === 'lite';
  const hero = characterById(id);
  const spec = HELMET_SPEC_BY_ID[hero.id] || HELMET_SPECS[0];
  const W = { ...DEFAULT_WHEEL, ...(o.wheel || {}) };
  if (o.wheel && o.wheel.center) W.center = o.wheel.center;
  const M = REAL_MATS();
  const scale = HERO_SCALE[hero.id] || 1;
  const ticker = o.ticker || spec.ticker;
  const atlas = paintHeroAtlas(spec, o.number ?? 0, ticker);
  const own = [];
  const mats = [];

  const root = new THREE.Group();
  root.name = `heroReal_${hero.id}`;
  root.scale.setScalar(scale);
  const rig = new THREE.Group();
  rig.name = 'leanRig';
  root.add(rig);

  // suit mesh
  const suit = buildSuit(hero, spec, { lite, withTag: !lite, collar: null });
  const extras = suitExtras(spec);
  const suitGeo = mergeReal([...suit.parts, ...extras], AT_WHITE);
  own.push(suitGeo);
  const suitMat = M.fabric.clone();
  suitMat.map = atlas;
  mats.push(suitMat);
  const bodyMesh = new THREE.Mesh(suitGeo, suitMat);
  bodyMesh.name = 'heroBody';
  bodyMesh.castShadow = true;
  rig.add(bodyMesh);

  // head pivot at the neck: helmet, visor and face plate (hidden in the helmet view)
  const head = new THREE.Group();
  head.name = 'head';
  head.position.set(...NECK);
  rig.add(head);
  const helmetRoot = new THREE.Group();
  helmetRoot.name = 'helmetRoot';
  helmetRoot.position.set(...HEAD_OFF);
  helmetRoot.scale.setScalar(1.08);
  if (HELMET_STRETCH[hero.id]) helmetRoot.scale.set(1.08 * HELMET_STRETCH[hero.id][0], 1.08 * HELMET_STRETCH[hero.id][1], 1.08 * HELMET_STRETCH[hero.id][2]);
  head.add(helmetRoot);
  const shellGeo = buildShell(spec, { lite, withDecals: !!atlas && !lite, frameColor: spec.frame });
  own.push(shellGeo);
  const helmetMat = new THREE.MeshPhysicalMaterial({
    name: 'realHelmet', vertexColors: true, map: atlas, metalness: 0.12, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.06, alphaTest: atlas ? 0.5 : 0,
  });
  mats.push(helmetMat);
  const helmet = new THREE.Mesh(shellGeo, helmetMat);
  helmet.name = 'heroHead';
  helmet.userData.hideInHelmet = true;
  helmet.castShadow = true;
  helmetRoot.add(helmet);
  helmet.geometry.computeBoundingSphere();

  // visor (pivot at the helmet centre, rotation.z = lift angle)
  const visorPivot = new THREE.Group();
  visorPivot.name = 'visorPivot';
  helmetRoot.add(visorPivot);
  const visorGeo = surfacePatch(-VIS.phi, VIS.phi, VIS.t0, VIS.t1, lite ? 8 : 16, lite ? 3 : 6, 1.055);
  own.push(visorGeo);
  const visorMat = M.visor.clone();
  mats.push(visorMat);
  let pixelTex = null;
  if (spec.acc === 'pixelVisor') {
    const cv = realCanvas(128, 64);
    const ctx = cv && cv.getContext && cv.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#10131c';
      ctx.fillRect(0, 0, 128, 64);
      ctx.strokeStyle = '#2f8da0';
      ctx.lineWidth = 1;
      for (let x = 0; x <= 128; x += 8) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 64);
        ctx.stroke();
      }
      for (let y = 0; y <= 64; y += 8) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(128, y);
        ctx.stroke();
      }
      // MOG: bright glowing slit across the mid-line + lit pixels (also fed to the emissive map)
      const cv2 = realCanvas(128, 64);
      const c2 = cv2.getContext('2d');
      c2.fillStyle = '#000';
      c2.fillRect(0, 0, 128, 64);
      for (const cx of [c2, ctx]) {
        cx.fillStyle = '#61f3ff';
        cx.fillRect(0, 26, 128, 10);
        cx.fillStyle = '#e6ffff';
        cx.fillRect(0, 29, 128, 4);
        cx.fillStyle = '#2f9fb0';
        for (const [px, py] of [[16, 8], [40, 48], [72, 12], [96, 52], [112, 16], [24, 44]]) cx.fillRect(px, py, 8, 8);
      }
      c2.strokeStyle = '#2f8da0';
      c2.lineWidth = 1;
      for (let x = 0; x <= 128; x += 8) {
        c2.beginPath();
        c2.moveTo(x, 0);
        c2.lineTo(x, 64);
        c2.stroke();
      }
      const emTex = new THREE.CanvasTexture(cv2);
      emTex.colorSpace = THREE.SRGBColorSpace;
      visorMat.emissive = new THREE.Color(0x61f3ff);
      visorMat.emissiveMap = emTex;
      visorMat.emissiveIntensity = 0.7;
      pixelTex = new THREE.CanvasTexture(cv);
      pixelTex.colorSpace = THREE.SRGBColorSpace;
      visorMat.map = pixelTex;
      visorMat.color.set(0xffffff);
    }
  }
  if (spec.acc !== 'pixelVisor' && SUIT_REAL[spec.id]) {
    pixelTex = paintVisorArt(spec.id);
    if (pixelTex) {
      visorMat.map = pixelTex;
      visorMat.color.set(0xffffff);
    }
  }
  const visor = new THREE.Mesh(visorGeo, visorMat);
  visor.name = 'visor';
  visor.userData.hideInHelmet = true;
  visor.renderOrder = 3;
  visorPivot.add(visor);
  const visorBase = new THREE.Color(visorMat.color);

  // face plate (full detail only)
  let face = null;
  let faceCtx = null;
  let faceTex = null;
  const skin = skinFor(hero);
  if (!lite) {
    const fcv = realCanvas(128, 64);
    faceCtx = fcv && fcv.getContext && fcv.getContext('2d');
    const faceGeo = surfacePatch(-PORT.phi, PORT.phi, PORT.t0, PORT.t1, 14, 5, 1.012, true);
    own.push(faceGeo);
    const fm = new THREE.MeshStandardMaterial({ name: 'realFace', color: faceCtx ? 0xffffff : skin, roughness: 0.6, metalness: 0 });
    if (faceCtx) {
      faceTex = new THREE.CanvasTexture(fcv);
      faceTex.colorSpace = THREE.SRGBColorSpace;
      fm.map = faceTex;
    }
    mats.push(fm);
    face = new THREE.Mesh(faceGeo, fm);
    face.name = 'facePlate';
    face.userData.hideInHelmet = true;
    face.visible = false;
    helmetRoot.add(face);
  }

  // shib's fluttering cloth tails (the only animated helmet accessory: +1 draw call)
  let tails = null;
  if (spec.acc === 'headband' && !lite) {
    const pos = [];
    const idx = [];
    // two long swallow-tail cloth strips; flat ribbons (wide in z, tilted) so they read from behind and the side
    const SEG = 8;
    for (const z of [-1, 1]) {
      const b = pos.length / 3;
      for (let i = 0; i <= SEG; i++) {
        const t = i / SEG;
        const cx = -t * 0.26;
        const cy = 0.0 - t * t * 0.06;
        const cz = z * (0.018 + t * 0.05);
        const hw = 0.03 * (1 - 0.35 * t) * (i === SEG ? 0.0 : 1);
        pos.push(cx, cy - hw * 0.45, cz - hw * 0.9, cx, cy + hw * 0.45, cz + hw * 0.9);
      }
      for (let i = 0; i < SEG; i++) {
        const a = b + i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3, a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    tg.setIndex(idx);
    tg.computeVertexNormals();
    const col = new Float32Array(pos.length).map(() => 1);
    const c = rc('#d21f2c');
    for (let i = 0; i < col.length; i += 3) {
      col[i] = c.r;
      col[i + 1] = c.g;
      col[i + 2] = c.b;
    }
    tg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    own.push(tg);
    const tm = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide });
    mats.push(tm);
    tails = new THREE.Mesh(tg, tm);
    tails.name = 'cloth';
    tails.position.set(-HR.x * 0.8, 0.103 * 0.9, 0);
    tails.userData.hideInHelmet = true;
    helmetRoot.add(tails);
  }

  // arms
  const armRig = buildArmRig(hero, spec, { lite });
  own.push(armRig.geo);
  let arms = null;
  const hands = [new THREE.Object3D(), new THREE.Object3D()];
  hands[0].name = 'handL';
  hands[1].name = 'handR';
  rig.add(hands[0], hands[1]);
  if (lite) {
    // bots: arms are baked at rest into the suit geometry (one mesh, no per-frame cost)
    const g0 = gripPoints(W, 0);
    armRig.pose([g0[0].clone().divideScalar(scale), g0[1].clone().divideScalar(scale)]);
    const merged = mergeGeometries([suitGeo, armRig.geo], false);
    merged.computeBoundingSphere();
    bodyMesh.geometry = merged;
    own.push(merged);
  } else {
    arms = new THREE.Mesh(armRig.geo, suitMat);
    arms.name = 'heroArms';
    arms.frustumCulled = false;
    arms.castShadow = true;
    rig.add(arms);
  }

  // ---------------- animation state
  let expression = 'focused';
  let holdT = 0;
  let visorAng = 0;
  let visorTarget = 'down';
  let cheerOn = false;
  let cheer = 0;
  let skillT = 0;
  let glint = 0;
  let t = Math.random() * 10;
  let lean = 0;
  let headRoll = 0;
  let headRollV = 0;
  let nod = 0;
  let nodV = 0;
  let sq = 0;
  let sqV = 0;
  let lastWheel = 9;
  let lastCheer = -1;
  let lastLean = 9;
  let lastSkill = 0;
  let paintedExpr = '';
  const grips = [new THREE.Vector3(), new THREE.Vector3()];
  const handPos = [new THREE.Vector3(), new THREE.Vector3()];
  const up1 = new THREE.Vector3();
  const redTint = new THREE.Color('#2a0c10');

  const applyFace = () => {
    if (!face || !faceCtx) return;
    const shown = expression === 'focused' || expression === 'smug' || expression === 'angry' ? 'focused' : expression;
    if (paintedExpr === shown) return;
    paintedExpr = shown;
    paintFace(faceCtx, hero, shown, skin);
    faceTex.needsUpdate = true;
  };

  const ctl = (root.setExpression = (name, hold = 0) => {
    if (!REAL_EXPRESSIONS.includes(name)) return root;
    if (expression === 'dizzy' && name !== 'dizzy' && holdT > 0) return root;
    expression = name;
    holdT = name !== 'focused' && hold > 0 ? hold : 0;
    visorTarget = VISOR_FOR[name];
    // happy only lifts the visor while its hold runs; without a hold it stays down
    if (name === 'happy' && hold <= 0) visorTarget = 'down';
    if (name === 'smug') glint = 0.35;
    if (name === 'angry') nodV -= 2.5;
    applyFace();
    return root;
  });
  root.cheer = (on = true) => {
    cheerOn = !!on;
    return root;
  };
  root.skillPose = (dur = 0.8) => {
    skillT = dur;
    visorTarget = 'up';
    glint = 0.4;
    if (expression !== 'cheer') {
      expression = 'cheer';
      holdT = dur;
      applyFace();
    }
    return root;
  };

  const qInv = new THREE.Quaternion();
  const setHands = (wheelAngle) => {
    if (lite) return;
    gripPoints(W, wheelAngle, grips);
    qInv.copy(rig.quaternion).invert();
    for (let i = 0; i < 2; i++) {
      handPos[i].copy(grips[i]);
      const s = i === 0 ? -1 : 1;
      const raise = Math.max(cheer, i === 1 ? Math.min(1, skillT / 0.25) * (skillT > 0 ? 1 : 0) : 0);
      if (raise > 0.001) {
        const sh = SHOULDER(s);
        up1.set(sh[0] + 0.1 + Math.sin(t * 11 + i * 2) * 0.05 * cheer, sh[1] + 0.34, sh[2] + s * 0.14);
        handPos[i].lerp(up1, raise);
      }
      handPos[i].applyQuaternion(qInv).divideScalar(scale);
      hands[i].position.copy(handPos[i]);
    }
    armRig.pose(handPos);
  };

  root.update = (dt, { steer = 0, accel = 1, hit = false, boost = false, finish = false, overtake = false, wheelAngle } = {}) => {
    dt = Math.max(0, Math.min(0.1, dt || 0));
    t += dt;
    if (hit) {
      sq = 1;
      sqV = 0;
      ctl('dizzy', 1.4);
    }
    if (overtake && expression !== 'dizzy') ctl('happy', 1.2);
    if (skillT > 0) skillT -= dt;
    if (glint > 0) glint -= dt;
    const nSub = Math.max(1, Math.ceil(dt * 60));
    const hs = dt / nSub;
    for (let i = 0; i < nSub; i++) {
      sqV += (-260 * sq - 13 * sqV) * hs;
      sq += sqV * hs;
      headRollV += ((lean * 0.1 - headRoll) * 110 - headRollV * 9) * hs;
      headRoll += headRollV * hs;
      nodV += (-nod * 130 - nodV * 10) * hs;
      nod += nodV * hs;
    }
    sq = Math.max(-1, Math.min(1, sq));
    const cheering = cheerOn || finish;
    cheer += ((cheering ? 1 : 0) - cheer) * Math.min(1, dt * 6);
    if (cheering && expression !== 'dizzy' && expression !== 'cheer') {
      expression = 'cheer';
      holdT = 0;
      visorTarget = 'up';
      applyFace();
    } else if (!cheering && expression === 'cheer' && holdT <= 0 && skillT <= 0 && cheer < 0.05) {
      expression = 'focused';
      visorTarget = 'down';
      applyFace();
    }
    if (holdT > 0) {
      holdT -= dt;
      if (holdT <= 0) {
        holdT = 0;
        expression = 'focused';
        visorTarget = 'down';
        applyFace();
      }
    }
    // body: breathing + engine buzz, lean into corners
    const bob = Math.sin(t * (boost ? 36 : 22)) * 0.0022 * (0.4 + accel) + cheer * Math.abs(Math.sin(t * 7)) * 0.05;
    root.position.y = bob;
    const k = sq * 0.04;
    root.scale.set(scale * (1 + k), scale * (1 - k * 1.2), scale * (1 + k));
    lean += (steer - lean) * Math.min(1, dt * 8);
    rig.rotation.x = lean * 0.1;
    rig.rotation.z = boost ? 0.04 : 0;
    // head: roll into the corner, look through it, nod on angry / dizzy wobble
    let hx = headRoll;
    let hy = -lean * 0.3;
    let hz = nod * 0.18;
    if (expression === 'dizzy') {
      hx += Math.sin(t * 9) * 0.14;
      hz += Math.cos(t * 7) * 0.1;
    }
    head.rotation.set(hx, hy + cheer * 0.2, hz - cheer * 0.18);
    // visor easing: 0.18 s
    const want = visorTarget === 'up' ? 1.15 : 0;
    visorAng += (want - visorAng) * (1 - Math.exp(-dt / 0.06));
    if (Math.abs(want - visorAng) < 0.003) visorAng = want;
    visorPivot.rotation.z = visorAng;
    const open = visorAng > 0.4;
    if (face) face.visible = open;
    // tint: slightly redder when angry, glint flash on smug
    const tint = expression === 'angry' ? 1 : 0;
    visorMat.color.copy(visorBase).lerp(redTint, tint * 0.8);
    visorMat.opacity = 0.88 - (glint > 0 ? 0.35 * Math.sin((glint / 0.4) * Math.PI) : 0);
    if (tails) {
      tails.rotation.z = Math.sin(t * 14) * 0.18 + Math.min(0.5, accel * 0.3 + (boost ? 0.3 : 0));
      tails.rotation.y = Math.sin(t * 11 + 1) * 0.2;
    }
    const wa = wheelAngle !== undefined ? wheelAngle : lean * 0.6;
    if (Math.abs(wa - lastWheel) > 1e-3 || Math.abs(lean - lastLean) > 2e-3 || Math.abs(cheer - lastCheer) > 1e-3 || skillT > 0 || lastSkill > 0) {
      lastWheel = wa;
      lastLean = lean;
      lastCheer = cheer;
      lastSkill = skillT > 0 ? 1 : 0;
      setHands(cheer > 0.999 ? 0 : wa);
    }
  };

  root.setExpression('focused');
  paintedExpr = '';
  applyFace();
  setHands(0);
  visorPivot.rotation.z = 0;

  const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
  const triangles = tris(bodyMesh.geometry) + tris(shellGeo) + tris(visorGeo) + (lite ? 0 : tris(armRig.geo)) + (face ? tris(face.geometry) : 0) + (tails ? tris(tails.geometry) : 0);
  const drawCalls = (lite ? 3 : 4) + (face ? 1 : 0) + (tails ? 1 : 0);
  root.userData = {
    id: hero.id, hero, head, body: bodyMesh, armL: hands[0], armR: hands[1], arms, helmet, visor, visorPivot, face,
    helmetRoot, scale, spec, triangles, drawCalls, detail: lite ? 'lite' : 'full', real: true,
    expression: () => expression,
    visorState: () => (visorAng > 0.6 ? 'up' : visorAng > 0.05 ? 'half' : 'down'),
    maxTriangles: () => triangles,
    dispose() {
      for (const g of own) g.dispose();
      for (const m of mats) m.dispose();
      atlas?.dispose();
      faceTex?.dispose();
      pixelTex?.dispose();
      visorMat.emissiveMap?.dispose();
    },
  };
  return root;
}

/** Bot driver: static merged pose, 3 draw calls (suit + arms, helmet, visor), <= 3.0k tris. */
export function makeHeroLiteReal(id, opts = {}) {
  return makeCharacterReal(id, { ...opts, detail: 'lite' });
}

export function disposeCharacterRealCaches() {
  heroCache.clear();
  heroCache = new Map();
}
