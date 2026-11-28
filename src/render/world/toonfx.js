// World-side toon helpers built on src/render/toon.js:
//   worldTime                    shared {value} uniform (seconds), advanced by the theme
//   makeAnimatedToon(opts)       MeshToonMaterial (toon ramp + rim) with an extra vertex chunk
//   addAnimatedOutline(mesh, {thickness, chunk, uniforms}) inverted hull that runs the SAME
//                                vertex chunk, so swaying / bobbing meshes keep their outline
//   PartBuilder                  merges transformed primitive geometries into one
//                                vertex-coloured mesh with an `aAnim` attribute:
//                                aAnim = (phase, bob, wave, sway)  -> LIFE_CHUNK below
//
// Animation runs entirely in the vertex shader (no per-object CPU updates).
import * as THREE from 'three';
import { makeToonMaterial, ensureOutlineNormals, INK } from '../toon.js';

export const worldTime = { value: 0 };
/** Crowd excitement (1 = normal, ~1.8 at the start and finish). */
export const worldHype = { value: 1 };

/**
 * Generic "alive" vertex animation for merged props (world-space geometry):
 *   bob   : hop up and down (crowds, cheering animals)
 *   wave  : fast side-to-side (raised arms, flag tips, bunting)
 *   sway  : slow drift (balloons, inflatables, hot-air balloons)
 */
export const LIFE_CHUNK = /* glsl */ `
  {
    float lt = uWorldTime + aAnim.x;
    transformed.y += abs(sin(lt * 5.5)) * aAnim.y * uHype;
    transformed.x += sin(lt * 9.0) * aAnim.z;
    transformed.z += cos(lt * 7.3) * aAnim.z * 0.6;
    transformed.y += sin(lt * 0.9) * aAnim.w * 0.6;
    transformed.x += sin(lt * 0.55) * aAnim.w;
    transformed.z += cos(lt * 0.47) * aAnim.w * 0.8;
  }
`;
export const LIFE_PARS = 'attribute vec4 aAnim;\nuniform float uWorldTime;\nuniform float uHype;\n';

function inject(shader, pars, chunk, uniforms, colorChunk = '') {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('void main() {', `${pars}\nvoid main() {`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>\n${chunk}`)
    .replace('#include <color_vertex>', `#include <color_vertex>\n${colorChunk}`);
}

/**
 * Toon material with an injected vertex chunk (operates on `transformed`).
 * @param {{color?, vertexColors?, map?, rim?, bands?, emissive?, emissiveIntensity?, fog?,
 *          side?, pars: string, chunk: string, uniforms: object, key: string,
 *          colorChunk?: string (runs after <color_vertex>, may rewrite vColor)}} o
 */
export function makeAnimatedToon(o) {
  const mat = makeToonMaterial({ ...o, shared: false });
  const rimCompile = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, r) => {
    if (typeof rimCompile === 'function') rimCompile.call(mat, shader, r);
    inject(shader, o.pars, o.chunk, o.uniforms, o.colorChunk);
  };
  mat.customProgramCacheKey = () => `toonAnim_${o.key}_${mat.userData.rim > 0 ? 'rim' : 'flat'}`;
  return mat;
}

/** Outline hull (BackSide, expanded along smoothed normals) that also runs `chunk`. */
export function addAnimatedOutline(mesh, { thickness = 0.06, color = INK, pars = '', chunk = '', uniforms = {}, key = 'x' } = {}) {
  if (!(thickness > 0)) return null;
  ensureOutlineNormals(mesh.geometry);
  const uT = { value: thickness };
  const mat = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide, fog: true });
  mat.name = 'worldOutline';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uOutlineThickness = uT;
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('void main() {', `attribute vec3 outlineNormal;\nuniform float uOutlineThickness;\n${pars}\nvoid main() {`)
      .replace('#include <begin_vertex>', `vec3 transformed = vec3( position ) + outlineNormal * uOutlineThickness;\n${chunk}`);
  };
  mat.customProgramCacheKey = () => `worldOutline_${key}`;
  let hull;
  if (mesh.isInstancedMesh) {
    hull = new THREE.InstancedMesh(mesh.geometry, mat, mesh.instanceMatrix.count);
    hull.instanceMatrix = mesh.instanceMatrix;
    hull.count = mesh.count;
    hull.onBeforeRender = () => {
      hull.count = mesh.count;
    };
  } else {
    hull = new THREE.Mesh(mesh.geometry, mat);
  }
  hull.frustumCulled = mesh.frustumCulled;
  hull.name = `${mesh.name}_outline`;
  hull.userData.isOutline = true;
  hull.userData.thickness = uT;
  hull.renderOrder = mesh.renderOrder;
  hull.raycast = () => {};
  mesh.add(hull);
  return hull;
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _c = new THREE.Color();

/**
 * Merge many small primitives into one indexed geometry with position/normal/color/aAnim.
 * add(geo, {pos:[x,y,z], rot:[x,y,z] | quat, scale:number|[x,y,z], color, anim:[phase,bob,wave,sway],
 *           animFn?(x,y,z) -> [phase,bob,wave,sway] (per vertex, world coords), shade?(y)->factor})
 */
export class PartBuilder {
  constructor() {
    this.pos = [];
    this.nor = [];
    this.col = [];
    this.anim = [];
    this.idx = [];
    this.count = 0;
  }
  add(geo, o = {}) {
    const g = geo.index ? geo : geo; // primitives are indexed; non-indexed handled below
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    _p.set(...(o.pos || [0, 0, 0]));
    if (o.quat) _q.copy(o.quat);
    else _q.setFromEuler(_e.set(...(o.rot || [0, 0, 0]), o.order || 'YXZ'));
    if (Array.isArray(o.scale)) _s.set(...o.scale);
    else _s.setScalar(o.scale ?? 1);
    _m.compose(_p, _q, _s);
    const nm = new THREE.Matrix3().getNormalMatrix(_m);
    _c.set(o.color ?? 0xffffff);
    const vc = g.getAttribute('color');
    const base = this.count;
    const v = new THREE.Vector3();
    const vn = new THREE.Vector3();
    const a = o.anim || [0, 0, 0, 0];
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(_m);
      vn.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.pos.push(v.x, v.y, v.z);
      this.nor.push(vn.x, vn.y, vn.z);
      let r = _c.r;
      let gg = _c.g;
      let b = _c.b;
      if (vc) {
        r *= vc.getX(i);
        gg *= vc.getY(i);
        b *= vc.getZ(i);
      }
      if (o.shade) {
        const f = o.shade(v.x, v.y, v.z, vn);
        r *= f;
        gg *= f;
        b *= f;
      }
      this.col.push(r, gg, b);
      if (o.animFn) this.anim.push(...o.animFn(v.x, v.y, v.z, a));
      else this.anim.push(a[0], a[1], a[2], a[3]);
    }
    if (g.index) for (let i = 0; i < g.index.count; i++) this.idx.push(base + g.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(base + i);
    this.count += p.count;
    return this;
  }
  get empty() {
    return this.count === 0;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aAnim', new THREE.Float32BufferAttribute(this.anim, 4));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}

/** Shared unit primitives (low poly, smooth normals) for PartBuilder. */
export const PRIM = {
  sphere: new THREE.SphereGeometry(1, 10, 7),
  sphereLo: new THREE.SphereGeometry(1, 7, 5),
  sphereMid: new THREE.SphereGeometry(1, 8, 6),
  tiny: new THREE.SphereGeometry(1, 5, 4),
  stem: new THREE.CylinderGeometry(1, 1, 1, 3, 1, true),
  cyl: new THREE.CylinderGeometry(1, 1, 1, 8, 1),
  cylLo: new THREE.CylinderGeometry(1, 1, 1, 5, 1),
  cone: new THREE.ConeGeometry(1, 1, 8, 1),
  box: new THREE.BoxGeometry(1, 1, 1),
  torus: new THREE.TorusGeometry(1, 0.3, 6, 16),
};
for (const k of Object.keys(PRIM)) {
  PRIM[k].deleteAttribute('uv');
}
