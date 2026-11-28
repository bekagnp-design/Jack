// Geometry builders for the city theme (each builds ONE mesh / draw call):
//   NeonBuilder   GeoBuilder whose triangles also carry aCol + aNeon (phase, mode)
//   GlowBuilder   wet-road light decals (createGlowMaterial)
//   SignBuilder   neon sign quads from the sign atlas (createSignMaterial)
//   ScreenBuilder flat screens with uv + one float per vertex (chart / tape materials)
import * as THREE from 'three';
import { GeoBuilder } from '../../builder.js';

export class NeonBuilder extends GeoBuilder {
  constructor() {
    super();
    this.neon = [];
    this.fx = [0, 0];
  }
  tri(a, b, c, color, uva, uvb, uvc) {
    super.tri(a, b, c, color, uva, uvb, uvc);
    for (let k = 0; k < 3; k++) this.neon.push(this.fx[0], this.fx[1]);
  }
  /** Disc (coin) centred at c with its face normal along the horizontal (ax, az). */
  disc(cx, cy, cz, ax, az, r, thick, n, color, rimColor) {
    const len = Math.hypot(ax, az) || 1;
    const nx = ax / len;
    const nz = az / len;
    const rx = -nz;
    const rz = nx;
    const P = (ang, d) => [cx + rx * Math.cos(ang) * r + nx * d, cy + Math.sin(ang) * r, cz + rz * Math.cos(ang) * r + nz * d];
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2;
      const a1 = ((k + 1) / n) * Math.PI * 2;
      for (const d of [-thick / 2, thick / 2]) {
        const cc = [cx + nx * d, cy, cz + nz * d];
        if (d > 0) this.tri(cc, P(a0, d), P(a1, d), color);
        else this.tri(cc, P(a1, d), P(a0, d), color);
      }
      this.quad(P(a0, -thick / 2), P(a1, -thick / 2), P(a1, thick / 2), P(a0, thick / 2), rimColor || color);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aNeon', new THREE.Float32BufferAttribute(this.neon, 2));
    g.computeBoundingSphere();
    return g;
  }
}

export class GlowBuilder {
  constructor() {
    this.center = [];
    this.corner = [];
    this.col = [];
    this.fx = [];
    this.idx = [];
    this.n = 0;
  }
  /** kind 0 streak (length, width), kind 1 pool (radius). color [r,g,b] (premultiplied strength). */
  add(x, y, z, color, length, width, kind = 0, phase = 0) {
    const b = this.n;
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      this.center.push(x, y, z);
      this.corner.push(cx, cy);
      this.col.push(color[0], color[1], color[2]);
      this.fx.push(length, width, kind, phase);
    }
    this.idx.push(b, b + 2, b + 1, b, b + 3, b + 2);
    this.n += 4;
  }
  build() {
    const g = new THREE.BufferGeometry();
    // position = centre so three's bounding sphere is sensible
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.center, 3));
    g.setAttribute('aCenter', new THREE.Float32BufferAttribute(this.center, 3));
    g.setAttribute('aCorner', new THREE.Float32BufferAttribute(this.corner, 2));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('aFx', new THREE.Float32BufferAttribute(this.fx, 4));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    g.boundingSphere.radius += 30;
    return g;
  }
}

export class SignBuilder {
  constructor(atlas) {
    this.atlas = atlas;
    this.pos = [];
    this.uv = [];
    this.neon = [];
  }
  /**
   * Vertical sign quad centred at (x, y, z) facing (fx, fz), height h (width from the atlas
   * aspect unless w given). rect = atlas.text(id) | atlas.icon(kind).
   */
  add(rect, x, y, z, fx, fz, h, { w, phase = 0, mode = 0 } = {}) {
    const width = w ?? h * rect.aspect;
    const len = Math.hypot(fx, fz) || 1;
    const nx = fx / len;
    const nz = fz / len;
    // viewer looks along -f; their right is (nz, -nx)... choose so text reads left-to-right
    const rx = -nz;
    const rz = nx;
    const hw = width / 2;
    const hh = h / 2;
    const p = [
      [x - rx * hw, y - hh, z - rz * hw],
      [x + rx * hw, y - hh, z + rz * hw],
      [x + rx * hw, y + hh, z + rz * hw],
      [x - rx * hw, y + hh, z - rz * hw],
    ];
    const t = [[rect.u1, rect.v0], [rect.u0, rect.v0], [rect.u0, rect.v1], [rect.u1, rect.v1]];
    for (const k of [0, 2, 1, 0, 3, 2]) {
      this.pos.push(...p[k]);
      this.uv.push(...t[k]);
      this.neon.push(phase, mode);
    }
    return width;
  }
  get empty() {
    return this.pos.length === 0;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aUv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aNeon', new THREE.Float32BufferAttribute(this.neon, 2));
    g.computeBoundingSphere();
    return g;
  }
}

export class ScreenBuilder {
  constructor(attr = 'aSeed') {
    this.attr = attr;
    this.pos = [];
    this.uv = [];
    this.val = [];
  }
  /** Quad from corners a (bottom-left), b (bottom-right), c (top-right), d (top-left) seen from the front. */
  quad(a, b, c, d, u0, u1, value) {
    const P = [a, b, c, d];
    const T = [[u0, 0], [u1, 0], [u1, 1], [u0, 1]];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      this.pos.push(...P[k]);
      this.uv.push(...T[k]);
      this.val.push(value);
    }
  }
  /** Screen centred at (x, y, z) facing (fx, fz), w x h. */
  panel(x, y, z, fx, fz, w, h, value, { u0 = 0, u1 = 1 } = {}) {
    const len = Math.hypot(fx, fz) || 1;
    const rx = fz / len;
    const rz = -fx / len;
    const hw = w / 2;
    const hh = h / 2;
    this.quad(
      [x - rx * hw, y - hh, z - rz * hw],
      [x + rx * hw, y - hh, z + rz * hw],
      [x + rx * hw, y + hh, z + rz * hw],
      [x - rx * hw, y + hh, z - rz * hw],
      u0, u1, value,
    );
  }
  get empty() {
    return this.pos.length === 0;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute(this.attr, new THREE.Float32BufferAttribute(this.val, 1));
    g.computeBoundingSphere();
    return g;
  }
}
