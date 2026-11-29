// Sponsor banners with ORIGINAL parody coin logos (atlas texture, one merged mesh for the
// boards + one for the posts). Placed behind the barrier line, facing the road.
import * as THREE from 'three';
import { KERB_WIDTH } from '../../sim/track.js';
import { bannerAtlas } from './logos.js';
import { COINS } from '../../sim/liveries.js';
import { GeoBuilder, hex } from './builder.js';
import { makeToonMaterial } from '../toon.js';

/**
 * Banner board builder shared by trackside banners, the gantry and the paddock.
 * add(x, y, z, faceX, faceZ, w, h, coinId, {double}) : board centre, unit facing direction.
 */
export function createBoardBuilder() {
  const atlas = bannerAtlas();
  const pos = [];
  const uv = [];
  const nor = [];
  function quad(cx, cy, cz, fx, fz, w, h, u0, u1, v0, v1) {
    // right vector when looking at the board from the front: (fz, -fx)... viewer faces -f
    const rx = -fz;
    const rz = fx;
    const hw = w / 2;
    const hh = h / 2;
    const p = [
      [cx - rx * hw, cy - hh, cz - rz * hw],
      [cx + rx * hw, cy - hh, cz + rz * hw],
      [cx + rx * hw, cy + hh, cz + rz * hw],
      [cx - rx * hw, cy + hh, cz - rz * hw],
    ];
    const t = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    for (const k of [0, 2, 1, 0, 3, 2]) {
      pos.push(...p[k]);
      uv.push(...t[k]);
      nor.push(fx, 0, fz);
    }
  }
  return {
    atlas,
    add(cx, cy, cz, fx, fz, w, h, coin, { double = true } = {}) {
      const r = atlas.uv(coin);
      // front: viewer at +f looks along -f; their right is (-rx) ... choose u so text reads correctly
      quad(cx + fx * 0.03, cy, cz + fz * 0.03, fx, fz, w, h, r.u1, r.u0, r.v0, r.v1);
      if (double) quad(cx - fx * 0.03, cy, cz - fz * 0.03, -fx, -fz, w, h, r.u1, r.u0, r.v0, r.v1);
    },
    addTwoSided(cx, cy, cz, fx, fz, w, h, coinFront, coinBack) {
      const a = atlas.uv(coinFront);
      const b = atlas.uv(coinBack);
      quad(cx + fx * 0.03, cy, cz + fz * 0.03, fx, fz, w, h, a.u1, a.u0, a.v0, a.v1);
      quad(cx - fx * 0.03, cy, cz - fz * 0.03, -fx, -fz, w, h, b.u1, b.u0, b.v0, b.v1);
    },
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.computeBoundingSphere();
      const mat = makeToonMaterial({ map: atlas.texture, rim: 0.2, shared: false, name: 'banner-boards' });
      mat.emissive.set(0xffffff);
      mat.emissiveMap = atlas.texture;
      mat.emissiveIntensity = 0.3;
      const m = new THREE.Mesh(g, mat);
      m.name = 'banner-boards';
      return m;
    },
  };
}

export function buildBanners(track, boards, heightAt, limits) {
  const frame = new GeoBuilder();
  const postCol = hex('#38b6ff');
  const postTop = hex('#ffd21f');
  const W = 6.4;
  const H = 1.6;
  // The track defs only name the 8 older parody ids; boards show the whole 20-coin catalogue
  // (render-only choice: banners never affect the sim), staggered so neighbours differ.
  let salt = 0;
  for (const ch of String(track.id || track.name || 'track')) salt = (salt * 31 + ch.charCodeAt(0)) >>> 0;
  let bk = 0;
  for (const b of track.banners) {
    const i = b.i;
    const boardCoin = COINS[(salt + bk++ * 7) % COINS.length].id;
    const side = b.side;
    const si = side < 0 ? 0 : 1;
    const wl = track.pw[i] + KERB_WIDTH + track.pr[i];
    let x = b.x;
    let z = b.z;
    if (limits[si][i] >= wl + 0.2) {
      const off = (wl + 1.6) * side;
      x = track.px[i] + track.nx[i] * off;
      z = track.pz[i] + track.nz[i] * off;
    }
    const y = Math.max(track.py[i] - 0.1, Math.min(heightAt(x, z), track.py[i] + 1));
    // face the road: direction from banner towards the centerline
    const fx = -track.nx[i] * side;
    const fz = -track.nz[i] * side;
    const cy = y + 1.0 + H / 2;
    boards.add(x, cy, z, fx, fz, W, H, boardCoin);
    // posts + frame
    const rx = -fz;
    const rz = fx;
    for (const s of [-1, 1]) {
      const px = x + rx * (W / 2 - 0.3) * s - fx * 0.08;
      const pz = z + rz * (W / 2 - 0.3) * s - fz * 0.08;
      frame.box(px, y + (1.0 + H) / 2, pz, 0, 0.11, (1.0 + H) / 2 + 0.05, 0.11, postCol);
    }
    frame.box(x - fx * 0.08, cy + H / 2 + 0.07, z - fz * 0.08, Math.atan2(rz, rx), W / 2 + 0.1, 0.08, 0.08, postTop);
    frame.box(x - fx * 0.08, cy - H / 2 - 0.07, z - fz * 0.08, Math.atan2(rz, rx), W / 2 + 0.1, 0.08, 0.08, postTop);
  }
  return frame;
}
