// Tiny flat-shaded geometry builder: append oriented boxes / prisms / cylinders with a
// vertex colour into one non-indexed BufferGeometry (one draw call per material).
import * as THREE from 'three';

export class GeoBuilder {
  constructor() {
    this.pos = [];
    this.col = [];
    this.uv = [];
  }
  tri(a, b, c, color, uva, uvb, uvc) {
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let k = 0; k < 3; k++) this.col.push(color[0], color[1], color[2]);
    this.uv.push(...(uva || [0, 0]), ...(uvb || [0, 0]), ...(uvc || [0, 0]));
  }
  /** Quad a-b-c-d in counter-clockwise order seen from the front. */
  quad(a, b, c, d, color, uvs) {
    this.tri(a, b, c, color, uvs?.[0], uvs?.[1], uvs?.[2]);
    this.tri(a, c, d, color, uvs?.[0], uvs?.[2], uvs?.[3]);
  }
  /**
   * Oriented box. (cx, cy, cz) centre; yaw = heading (forward = (cos, sin) in x/z);
   * hx along forward, hy up, hz along the right normal. color [r,g,b] or {top, side}.
   */
  box(cx, cy, cz, yaw, hx, hy, hz, color) {
    const fx = Math.cos(yaw);
    const fz = Math.sin(yaw);
    const rx = -fz;
    const rz = fx;
    const P = (sx, sy, sz) => [cx + fx * hx * sx + rx * hz * sz, cy + hy * sy, cz + fz * hx * sx + rz * hz * sz];
    const top = color.top || color;
    const side = color.side || color;
    const bottom = color.bottom || side;
    const p = [P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), P(-1, 1, -1), P(1, 1, -1), P(1, 1, 1), P(-1, 1, 1)];
    // top (+y)
    this.quad(p[4], p[7], p[6], p[5], top);
    // bottom
    this.quad(p[0], p[1], p[2], p[3], bottom);
    // front (+x local)
    this.quad(p[1], p[5], p[6], p[2], side);
    // back
    this.quad(p[0], p[3], p[7], p[4], side);
    // right (+z local)
    this.quad(p[3], p[2], p[6], p[7], side);
    // left
    this.quad(p[0], p[4], p[5], p[1], side);
  }
  /** Box between two points (a beam), square cross-section of half-size r. */
  beam(ax, ay, az, bx, by, bz, r, color) {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz) || 1;
    const d = new THREE.Vector3(dx / len, dy / len, dz / len);
    const up = Math.abs(d.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const u = new THREE.Vector3().crossVectors(d, up).normalize().multiplyScalar(r);
    const v = new THREE.Vector3().crossVectors(u, d).normalize().multiplyScalar(r);
    const A = (s, t) => [ax + u.x * s + v.x * t, ay + u.y * s + v.y * t, az + u.z * s + v.z * t];
    const B = (s, t) => [bx + u.x * s + v.x * t, by + u.y * s + v.y * t, bz + u.z * s + v.z * t];
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) {
      const [s0, t0] = corners[k];
      const [s1, t1] = corners[(k + 1) % 4];
      this.quad(A(s0, t0), A(s1, t1), B(s1, t1), B(s0, t0), color);
    }
  }
  /** Vertical cylinder (n sides) from y0 to y1. */
  cylinder(cx, cz, y0, y1, r, n, color, capColor, cap = true) {
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2;
      const a1 = ((k + 1) / n) * Math.PI * 2;
      const p0 = [cx + Math.cos(a0) * r, y0, cz + Math.sin(a0) * r];
      const p1 = [cx + Math.cos(a1) * r, y0, cz + Math.sin(a1) * r];
      const q0 = [p0[0], y1, p0[2]];
      const q1 = [p1[0], y1, p1[2]];
      this.quad(p0, q0, q1, p1, color);
      if (cap) this.tri([cx, y1, cz], q1, q0, capColor || color);
    }
  }
  build({ uv = false } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

export const hex = (h) => {
  const c = new THREE.Color(h);
  return [c.r, c.g, c.b];
};
