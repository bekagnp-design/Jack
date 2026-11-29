// Kart name tags: small outlined labels floating above the rival karts (ROUND3.md 7.3).
// Bots show their hero's driver name (characters.js), online puppets / humans their own
// player name; never shown for the local player. At most MAX_TAGS at once (nearest first),
// fully visible between NEAR_FULL and FAR_FULL metres from the camera and fading out to
// FAR_HIDE. Canvas sprite 256 x 64, 40 px weight 900 text with an 8 px ink stroke, a thin
// colour bar in the hero accent under it. Constant size on screen (sizeAttenuation off:
// the sprite is 6.8% of the view height: name text >= 14 px on a 360 px phone), a little
// smaller with distance;
// tags that would overlap a nearer one on screen are skipped (no pile-up on the grid).
//
//   createNameTags(scene, {getKartObject(id)}) -> {sync(snapshot, camera, playerId, dt), reset(), dispose(), setVisible(on)}

import * as THREE from 'three';
import { CHARACTERS } from './characters.js';
import { makeCanvas, canvasTexture } from './world/textures.js';

export const MAX_TAGS = 7;
const NEAR_HIDE = 3.5; // m: closer than this the tag would cover the kart
const NEAR_FULL = 6;
const FAR_FULL = 26;
const FAR_HIDE = 42;
const TAG_SCREEN_H = 0.068; // sprite height as a fraction of the view height (~24 px of 360)
const LIFT = 1.95; // m above the kart origin (over the hero's head)
const INK = '#1b1030';
const MAX_CHARS = 12;
const HERO = new Map(CHARACTERS.map((c) => [c.id, c]));

function tagText(k) {
  const hero = HERO.get(k.hero) || HERO.get(k.livery?.character);
  let t = '';
  if (k.puppet || (k.isPlayer === false && k.human)) t = k.name || hero?.name || '';
  else t = hero?.name || k.name || '';
  t = String(t).trim();
  if (t.length > MAX_CHARS) t = t.slice(0, MAX_CHARS - 1) + '…';
  return t || '?';
}

function pill(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h);
  ctx.fill();
}

function drawTag(canvas, text, accent) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  let size = 40;
  const font = (s) => `900 ${s}px system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans Georgian', sans-serif`;
  ctx.font = font(size);
  while (ctx.measureText(text).width > W - 24 && size > 26) ctx.font = font(--size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const tw = Math.min(W - 20, ctx.measureText(text).width);
  // accent bar under the name (hero colour, ink outline)
  const bw = Math.max(40, tw * 0.7);
  ctx.fillStyle = INK;
  pill(ctx, W / 2 - bw / 2 - 3, H - 13, bw + 6, 11, 5);
  ctx.fillStyle = accent || '#ffd21f';
  pill(ctx, W / 2 - bw / 2, H - 10, bw, 5, 2.5);
  // text: 8 px ink stroke under a paper fill
  ctx.lineJoin = 'round';
  ctx.lineWidth = 8;
  ctx.strokeStyle = INK;
  ctx.strokeText(text, W / 2, H / 2 - 5, W - 20);
  ctx.fillStyle = '#fffaf0';
  ctx.fillText(text, W / 2, H / 2 - 5, W - 20);
}

export function createNameTags(scene, { getKartObject } = {}) {
  const group = new THREE.Group();
  group.name = 'name-tags';
  scene.add(group);
  /** kart id -> {canvas, tex, text} */
  const labels = new Map();
  const sprites = [];
  for (let i = 0; i < MAX_TAGS; i++) {
    const mat = new THREE.SpriteMaterial({ transparent: true, depthWrite: false, depthTest: true, sizeAttenuation: false, fog: false });
    const s = new THREE.Sprite(mat);
    s.center.set(0.5, 0);
    s.renderOrder = 20;
    s.visible = false;
    group.add(s);
    sprites.push(s);
  }
  let visible = true;
  const tmp = new THREE.Vector3();
  const _dir = new THREE.Vector3();
  const near = [];
  const placed = [];

  function labelFor(k) {
    const text = tagText(k);
    let L = labels.get(k.id);
    if (!L) {
      const canvas = makeCanvas(256, 64);
      L = { canvas, tex: canvasTexture(canvas, { repeat: false, aniso: 1 }), text: null };
      labels.set(k.id, L);
    }
    if (L.text !== text) {
      L.text = text;
      const hero = HERO.get(k.hero) || HERO.get(k.livery?.character);
      drawTag(L.canvas, text, hero?.colors?.accent || k.livery?.color);
      L.tex.needsUpdate = true;
    }
    return L;
  }

  function sync(snap, camera, playerId = 0) {
    for (const s of sprites) s.visible = false;
    if (!visible || !snap || !camera) return;
    near.length = 0;
    const cp = camera.position;
    camera.getWorldDirection(_dir);
    for (const k of snap.karts) {
      if (k.id === playerId) continue;
      const obj = getKartObject?.(k.id);
      if (!obj || !obj.visible) continue;
      const dx = obj.position.x - cp.x;
      const dy = obj.position.y - cp.y;
      const dz = obj.position.z - cp.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < NEAR_HIDE || d > FAR_HIDE) continue;
      // in front of the camera only
      if (dx * _dir.x + dy * _dir.y + dz * _dir.z <= 0) continue;
      near.push({ k, obj, d });
    }
    near.sort((a, b) => a.d - b.d);
    // declutter: nearest first; a tag whose screen box overlaps an already placed one is
    // skipped (a pack of karts on the grid shows the closest names only)
    placed.length = 0;
    let used = 0;
    const tanHalf = Math.tan(((camera.fov || 60) * Math.PI) / 360);
    for (let i = 0; i < near.length && used < MAX_TAGS; i++) {
      const { k, obj, d } = near[i];
      const lift0 = LIFT + ((k.resetTicks ?? 0) > 0 ? 1.4 : 0);
      tmp.set(obj.position.x, obj.position.y + lift0, obj.position.z).project(camera);
      // sprite height = TAG_SCREEN_H of the view height (fov independent), a little smaller far
      // away: the 40 px name in the 64 px canvas stays >= 14 CSS px on a 360 px tall phone
      const h0 = TAG_SCREEN_H * 2 * tanHalf * (1 - 0.1 * Math.min(1, Math.max(0, (d - NEAR_FULL) / (FAR_HIDE - NEAR_FULL))));
      // NDC box (sizeAttenuation off: NDC height = scale / tan(fov / 2)), width 4 x height / aspect
      const bh = h0 / tanHalf;
      const bw = (bh * 4) / (camera.aspect || 1);
      const box = { x0: tmp.x - bw / 2, x1: tmp.x + bw / 2, y0: tmp.y, y1: tmp.y + bh };
      let clash = false;
      for (const o of placed) if (box.x0 < o.x1 && box.x1 > o.x0 && box.y0 < o.y1 && box.y1 > o.y0) clash = true;
      if (clash) continue;
      placed.push(box);
      const s = sprites[used++];
      const L = labelFor(k);
      if (s.material.map !== L.tex) {
        s.material.map = L.tex;
        s.material.needsUpdate = true;
      }
      const fadeIn = Math.min(1, (d - NEAR_HIDE) / (NEAR_FULL - NEAR_HIDE));
      const fadeOut = d <= FAR_FULL ? 1 : Math.max(0, 1 - (d - FAR_FULL) / (FAR_HIDE - FAR_FULL));
      // (a kart hanging under the RESET parachute: the tag sits above the canopy)
      s.material.opacity = Math.max(0, Math.min(1, fadeIn * fadeOut)) * (k.finished ? 0.6 : 1);
      // screen-space size (fraction of the view height): ~24 px tall on a 360 px screen
      s.scale.set(h0 * 4, h0, 1);
      s.position.set(obj.position.x, obj.position.y + lift0, obj.position.z);
      s.visible = s.material.opacity > 0.02;
    }
  }

  return {
    group,
    sync,
    setVisible(on) {
      visible = !!on;
      if (!visible) for (const s of sprites) s.visible = false;
    },
    reset() {
      for (const L of labels.values()) L.tex.dispose();
      labels.clear();
      for (const s of sprites) {
        s.material.map = null;
        s.visible = false;
      }
    },
    dispose() {
      for (const L of labels.values()) L.tex.dispose();
      labels.clear();
      for (const s of sprites) s.material.dispose();
      scene.remove(group);
    },
  };
}
