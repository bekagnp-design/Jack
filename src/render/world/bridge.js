// Wooden bridge over the mountain stream: plank walkways, deck slab, fascia beams,
// post-and-rail railings on the wall line, timber trestles down to the stream bed.
import { KERB_WIDTH } from '../../sim/track.js';
import { GeoBuilder, hex } from './builder.js';

export function buildBridges(track, heightAt, b = new GeoBuilder()) {
  // painted cartoon bridge (ART.md: wooden bridge painted red), cream rails, warm planks
  const wood = hex('#e8304a');
  const woodDark = hex('#a8203a');
  const plank = hex('#f0b071');
  const rail = hex('#fffaf0');
  const n = track.n;
  for (const br of track.bridges || []) {
    const len = (br.i1 - br.i0 + n) % n;
    const i0 = (br.i0 - 3 + n) % n;
    const total = len + 6;
    const mid = (br.i0 + (len >> 1)) % n;
    const wlB = track.pw[mid] + KERB_WIDTH + track.pr[mid];
    for (let k = 0; k < total; k++) {
      const i = (i0 + k) % n;
      const j = (i + 1) % n;
      const ax = track.px[i];
      const az = track.pz[i];
      const bx = track.px[j];
      const bz = track.pz[j];
      const y = (track.py[i] + track.py[j]) / 2;
      const w = track.pw[i];
      const heading = Math.atan2(bz - az, bx - ax);
      const segLen = Math.hypot(bx - ax, bz - az) / 2 + 0.03;
      const cx = (ax + bx) / 2;
      const cz = (az + bz) / 2;
      const nx = track.nx[i];
      const nz = track.nz[i];
      const wl = Math.max(wlB, w + 0.8);
      // deck slab under the asphalt
      b.box(cx, y - 0.4, cz, heading, segLen, 0.36, wl + 0.15, { top: woodDark, side: woodDark });
      // plank walkways (between road edge and railing)
      for (const s of [-1, 1]) {
        const wm = (w + wl) / 2;
        b.box(cx + nx * wm * s, y - 0.03, cz + nz * wm * s, heading, segLen, 0.04, (wl - w) / 2 + 0.05, k % 2 ? plank : hex('#e09a5c'));
        // fascia beam
        b.box(cx + nx * (wl + 0.12) * s, y - 0.35, cz + nz * (wl + 0.12) * s, heading, segLen, 0.42, 0.1, woodDark);
        // railing: top rail + mid rail, post every 2 samples
        b.box(cx + nx * (wl - 0.05) * s, y + 1.0, cz + nz * (wl - 0.05) * s, heading, segLen, 0.1, 0.1, rail);
        b.box(cx + nx * (wl - 0.05) * s, y + 0.5, cz + nz * (wl - 0.05) * s, heading, segLen, 0.05, 0.05, wood);
        if (k % 2 === 0) b.box(ax + nx * (wl - 0.05) * s, y + 0.55, az + nz * (wl - 0.05) * s, heading, 0.13, 0.6, 0.13, wood);
      }
      // trestles every 6 m below the deck
      if (k % 6 === 3) {
        for (const lat of [-(wl - 0.4), -w * 0.33, w * 0.33, wl - 0.4]) {
          const px = cx + nx * lat;
          const pz = cz + nz * lat;
          const gy = heightAt(px, pz) - 0.6;
          if (gy < y - 0.8) b.box(px, (y - 0.75 + gy) / 2, pz, heading, 0.18, (y - 0.75 - gy) / 2, 0.18, woodDark);
        }
        // cross braces
        const lx = cx - nx * (wl - 0.4);
        const lz = cz - nz * (wl - 0.4);
        const rx = cx + nx * (wl - 0.4);
        const rz = cz + nz * (wl - 0.4);
        const gl = heightAt(lx, lz) - 0.3;
        const gr = heightAt(rx, rz) - 0.3;
        const top = y - 0.8;
        if (Math.min(gl, gr) < top - 1) {
          b.beam(lx, top, lz, rx, Math.max(gr, top - 4), rz, 0.08, wood);
          b.beam(rx, top, rz, lx, Math.max(gl, top - 4), lz, 0.08, wood);
        }
      }
    }
  }
  return b;
}
