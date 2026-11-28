// Trackside placement helpers for props (render only): find spots beside the circuit that
// are clear of every part of the track (road + kerb + run-off), the lake, the pond and the
// stream. Keeps a list of reserved circles so trees can be kept out of props.
import { KERB_WIDTH } from '../../sim/track.js';

export function createPlacer(track, heightAt) {
  const sc = track.scenery || {};
  const lake = sc.lake;
  const st = sc.stream;
  const reserved = [];

  /** Distance (m) from (x, z) to the wall line of the nearest part of the circuit (<0 = inside). */
  function trackClearance(x, z) {
    let best = Infinity;
    const n = track.n;
    for (let i = 0; i < n; i += 2) {
      const dx = track.px[i] - x;
      const dz = track.pz[i] - z;
      const d = Math.sqrt(dx * dx + dz * dz) - (track.pw[i] + KERB_WIDTH + track.pr[i]);
      if (d < best) best = d;
    }
    return best;
  }

  function inWater(x, z, r = 0) {
    if (lake && Math.hypot((x - lake.cx) / (lake.rx + r), (z - lake.cz) / (lake.rz + r)) < 1.18) return true;
    if (st?.pond && Math.hypot(x - st.pond.x, z - st.pond.z) < st.pond.r + 4 + r) return true;
    if (st?.points) {
      for (let k = 0; k < st.points.length - 1; k++) {
        const a = st.points[k];
        const b = st.points[k + 1];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        let t = ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz);
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(a.x + dx * t - x, a.z + dz * t - z) < (st.width || 6) / 2 + 4 + r) return true;
      }
    }
    return false;
  }

  function overlapsReserved(x, z, r) {
    for (const c of reserved) if (Math.hypot(x - c.x, z - c.z) < c.r + r) return true;
    return false;
  }

  /** True if a circle of radius r at (x, z) is off the track (>= margin past the wall line) and dry. */
  function clearAt(x, z, r = 1, margin = 0.6) {
    return trackClearance(x, z) > r + margin && !inWater(x, z, r) && !overlapsReserved(x, z, r);
  }

  /**
   * Spot beside the track at lap distance s, on `side` (-1 left, +1 right), `extra` metres past
   * the wall line. Returns {x, y, z, fx, fz (unit vector facing the road), tx, tz, i, wl} or null.
   */
  function beside(s, side, extra, r = 1) {
    const c = track.sampleAt(s);
    const wl = c.w + KERB_WIDTH + c.r;
    const x = c.x + c.nx * (wl + extra) * side;
    const z = c.z + c.nz * (wl + extra) * side;
    if (!clearAt(x, z, r, 0.2)) return null;
    return { x, z, y: heightAt(x, z), fx: -c.nx * side, fz: -c.nz * side, tx: c.tx, tz: c.tz, i: c.i, wl, roadY: c.y };
  }

  function reserve(x, z, r) {
    reserved.push({ x, z, r });
  }

  return { trackClearance, inWater, clearAt, beside, reserve, reserved };
}
