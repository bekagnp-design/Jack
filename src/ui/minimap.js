// Canvas minimap: track outline (cached to an offscreen canvas once) + kart dots per frame.

export function createMinimap(canvas) {
  const ctx = canvas.getContext('2d');
  let track = null;
  let cache = null;
  let fit = null; // {scale, ox, oz}
  let cssW = 0;
  let cssH = 0;
  let dpr = 1;

  function layout() {
    const r = canvas.getBoundingClientRect();
    const w = Math.round(r.width);
    const h = Math.round(r.height);
    if (!w || !h) return false;
    const d = Math.min(2, window.devicePixelRatio || 1);
    if (w === cssW && h === cssH && d === dpr && cache) return true;
    cssW = w;
    cssH = h;
    dpr = d;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    buildCache();
    return !!cache;
  }

  function buildCache() {
    cache = null;
    if (!track || !cssW) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < track.n; i++) {
      const x = track.px[i];
      const z = track.pz[i];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const pad = 11;
    const scale = Math.min((cssW - 2 * pad) / (maxX - minX || 1), (cssH - 2 * pad) / (maxZ - minZ || 1));
    fit = {
      scale,
      ox: cssW / 2 - ((minX + maxX) / 2) * scale,
      oz: cssH / 2 - ((minZ + maxZ) / 2) * scale,
    };
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    const g = c.getContext('2d');
    g.scale(dpr, dpr);
    const lake = track.scenery?.lake;
    // only a lake that sits inside the panel (a sliver cut by the border looks like a glitch)
    const lx = lake && fit.ox + lake.cx * scale;
    const lz = lake && fit.oz + lake.cz * scale;
    if (lake && lx - lake.rx * scale > -4 && lx + lake.rx * scale < cssW + 4 && lz - lake.rz * scale > -4 && lz + lake.rz * scale < cssH + 4) {
      g.fillStyle = '#2f6fb8';
      g.beginPath();
      g.ellipse(lx, lz, lake.rx * scale, lake.rz * scale, 0, 0, Math.PI * 2);
      g.fill();
    }
    const path = new Path2D();
    const step = Math.max(1, Math.floor(track.n / 300));
    for (let i = 0; i < track.n; i += step) {
      const x = fit.ox + track.px[i] * scale;
      const y = fit.oz + track.pz[i] * scale;
      i === 0 ? path.moveTo(x, y) : path.lineTo(x, y);
    }
    path.closePath();
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.strokeStyle = '#1b1030';
    g.lineWidth = 8.5;
    g.stroke(path);
    g.strokeStyle = '#fffaf0';
    g.lineWidth = 4;
    g.stroke(path);
    // start line
    const sx = fit.ox + track.px[0] * scale;
    const sz = fit.oz + track.pz[0] * scale;
    for (const [col, lw, len] of [['#1b1030', 6.5, 7.5], ['#ffd23f', 3.5, 6.5]]) {
      g.strokeStyle = col;
      g.lineWidth = lw;
      g.beginPath();
      g.moveTo(sx - track.nx[0] * len, sz - track.nz[0] * len);
      g.lineTo(sx + track.nx[0] * len, sz + track.nz[0] * len);
      g.stroke();
    }
    cache = c;
  }

  return {
    setTrack(t) {
      track = t;
      cssW = 0;
      cache = null;
    },
    get hasTrack() {
      return !!track;
    },
    draw(snap, playerId) {
      if (!track || !layout()) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(cache, 0, 0);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const { scale, ox, oz } = fit;
      let me = null;
      for (const k of snap.karts) {
        if (k.id === playerId) {
          me = k;
          continue;
        }
        ctx.fillStyle = k.livery?.color || '#ccc';
        ctx.strokeStyle = '#1b1030';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(ox + k.x * scale, oz + k.z * scale, 3.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      if (me) {
        const x = ox + me.x * scale;
        const y = oz + me.z * scale;
        const c = Math.cos(me.heading);
        const s = Math.sin(me.heading);
        // the player: a big yellow arrow with an ink outline (always on top)
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(x + c * 8.5, y + s * 8.5);
        ctx.lineTo(x - c * 5 - s * 5.5, y - s * 5 + c * 5.5);
        ctx.lineTo(x - c * 2.2, y - s * 2.2);
        ctx.lineTo(x - c * 5 + s * 5.5, y - s * 5 - c * 5.5);
        ctx.closePath();
        ctx.strokeStyle = '#1b1030';
        ctx.lineWidth = 4.5;
        ctx.stroke();
        ctx.fillStyle = '#ffd23f';
        ctx.fill();
      }
    },
  };
}
