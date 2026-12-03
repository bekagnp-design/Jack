// KartCoin site: lightweight animated 2D race preview for the "Daily race" hero card.
// Pseudo-3D road in the style of the game (cartoon, bright, ink outlines), themed per daily
// track (lake / moon / city), three karts with the original team emblems as driver heads.
// No three.js. Runs only while on screen and the page is visible; one still frame when the
// user prefers reduced motion.
import { drawEmblem } from '../emblems.js';
import { coinById } from '../sim/liveries.js';

const INK = '#1b1030';

const THEMES = {
  lake: {
    sky: ['#3d8bff', '#8fd0ff', '#ffe2b0'],
    grass: ['#46b347', '#3a9d3c'],
    road: ['#55575f', '#4d4f57'],
    kerb: ['#ff3b3b', '#ffffff'],
    line: '#ffffff',
    far: '#5c7fa8',
    near: '#2f7d3a',
  },
  moon: {
    sky: ['#06041a', '#1b1146', '#3a1f6b'],
    grass: ['#8a8798', '#7b7889'],
    road: ['#3b3a4a', '#34333f'],
    kerb: ['#22e1ff', '#ff3fd2'],
    line: '#9ff3ff',
    far: '#4a3f7a',
    near: '#6d6a7d',
  },
  city: {
    sky: ['#0a0620', '#2a0f4f', '#ff3d7f'],
    grass: ['#1d1a33', '#18162b'],
    road: ['#2c2b3b', '#262534'],
    kerb: ['#ffd400', '#ff2fa0'],
    line: '#ffe66b',
    far: '#1a1238',
    near: '#120d26',
  },
};

// deterministic pseudo random (stable scenery between frames)
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

function emblemSprite(ticker, px = 96) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d');
  try {
    drawEmblem(g, coinById(ticker), px / 2, px / 2, px / 2 - 1, { ticker: false });
  } catch {
    g.fillStyle = '#ffb21e';
    g.beginPath();
    g.arc(px / 2, px / 2, px / 2 - 2, 0, Math.PI * 2);
    g.fill();
  }
  return c;
}

function rr(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Cartoon kart seen from behind; local units, ~130 wide, origin at the ground centre. */
function drawKart(g, x, y, s, color, accent, sprite, t, boost) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  g.lineJoin = 'round';
  // shadow
  g.fillStyle = 'rgba(0,0,0,.35)';
  g.beginPath();
  g.ellipse(0, 2, 70, 11, 0, 0, Math.PI * 2);
  g.fill();
  // dust puffs kicked up by the rear tyres
  for (let k = 0; k < 3; k++) {
    const ph = (t * 2.2 + k / 3) % 1;
    g.fillStyle = `rgba(235,225,210,${0.32 * (1 - ph)})`;
    for (const side of [-1, 1]) {
      g.beginPath();
      g.arc(side * (52 + ph * 26), -6 - ph * 22, 7 + ph * 14, 0, Math.PI * 2);
      g.fill();
    }
  }
  // exhaust flames
  const fl = 0.7 + Math.sin(t * 40) * 0.2 + Math.sin(t * 63) * 0.1 + (boost ? 0.6 : 0);
  for (const ex of [-20, 20]) {
    g.fillStyle = '#ff6a00';
    g.beginPath();
    g.ellipse(ex, -22 + 10 * fl, 8, 12 * fl, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffe14a';
    g.beginPath();
    g.ellipse(ex, -24 + 7 * fl, 4.5, 7 * fl, 0, 0, Math.PI * 2);
    g.fill();
  }
  // tyres
  g.strokeStyle = INK;
  g.lineWidth = 4;
  for (const tx of [-62, 38]) {
    g.fillStyle = '#17151f';
    rr(g, tx, -40, 24, 40, 7);
    g.fill();
    g.stroke();
    g.strokeStyle = '#3a3746';
    g.lineWidth = 3;
    const ph = (t * 90) % 10;
    for (let k = -40 + ph; k < 0; k += 10) {
      g.beginPath();
      g.moveTo(tx + 5, k);
      g.lineTo(tx + 19, k);
      g.stroke();
    }
    g.strokeStyle = INK;
    g.lineWidth = 4;
  }
  // body
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(-46, -14);
  g.lineTo(46, -14);
  g.lineTo(38, -50);
  g.lineTo(-38, -50);
  g.closePath();
  g.fill();
  g.stroke();
  // body highlight
  g.fillStyle = 'rgba(255,255,255,.28)';
  g.beginPath();
  g.moveTo(-34, -46);
  g.lineTo(34, -46);
  g.lineTo(31, -38);
  g.lineTo(-31, -38);
  g.closePath();
  g.fill();
  // bumper + exhaust pipes
  g.fillStyle = '#2a2836';
  rr(g, -40, -22, 80, 10, 4);
  g.fill();
  g.stroke();
  g.fillStyle = '#9aa0b0';
  for (const ex of [-20, 20]) {
    g.beginPath();
    g.arc(ex, -17, 5, 0, Math.PI * 2);
    g.fill();
    g.stroke();
  }
  // driver: torso in the team's dark colour, arms reaching for the wheel
  const bob = Math.sin(t * 9 + x * 0.05) * 2;
  g.fillStyle = accent;
  rr(g, -22, -82 + bob * 0.5, 44, 36, 14);
  g.fill();
  g.stroke();
  g.strokeStyle = INK;
  g.lineWidth = 12;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(-18, -68 + bob * 0.5);
  g.lineTo(-30, -56);
  g.moveTo(18, -68 + bob * 0.5);
  g.lineTo(30, -56);
  g.stroke();
  g.strokeStyle = accent;
  g.lineWidth = 7;
  g.stroke();
  g.strokeStyle = INK;
  g.lineWidth = 4;
  // driver head = team emblem
  g.fillStyle = INK;
  g.beginPath();
  g.arc(0, -106 + bob, 33, 0, Math.PI * 2);
  g.fill();
  if (sprite) g.drawImage(sprite, -31, -137 + bob, 62, 62);
  // rear wing (closest to the camera, so drawn over the driver's back)
  g.fillStyle = '#2a2836';
  g.fillRect(-30, -64, 7, 18);
  g.fillRect(23, -64, 7, 18);
  g.fillStyle = color;
  rr(g, -56, -72, 112, 15, 5);
  g.fill();
  g.stroke();
  g.fillStyle = 'rgba(255,255,255,.3)';
  g.fillRect(-50, -69, 100, 3);
  g.restore();
}

function drawCoin(g, x, y, s, t) {
  g.save();
  g.translate(x, y);
  g.scale(s, s);
  const w = Math.max(0.15, Math.abs(Math.cos(t * 4)));
  g.fillStyle = 'rgba(0,0,0,.25)';
  g.beginPath();
  g.ellipse(0, 0, 18, 4, 0, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = INK;
  g.lineWidth = 4;
  g.fillStyle = '#ffc531';
  g.beginPath();
  g.ellipse(0, -36, 20 * w, 20, 0, 0, Math.PI * 2);
  g.fill();
  g.stroke();
  if (w > 0.5) {
    g.fillStyle = '#b77400';
    g.font = 'bold 24px system-ui,sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('$', 0, -35);
  }
  g.restore();
}

function scenery(theme) {
  const r = rng(theme === 'moon' ? 7 : theme === 'city' ? 11 : 3);
  const items = [];
  if (theme === 'city') {
    for (let x = -0.05; x < 1.05;) {
      const w = 0.03 + r() * 0.06;
      const h = 0.25 + r() * 0.6;
      const win = [];
      for (let k = 0; k < 10; k++) win.push([r(), r(), r() < 0.55]);
      items.push({ x, w, h, win });
      x += w + 0.004;
    }
  } else if (theme === 'moon') {
    for (let k = 0; k < 60; k++) items.push({ x: r(), y: r(), s: r() });
  } else {
    for (let k = 0; k < 14; k++) items.push({ x: r(), s: 0.6 + r() * 0.6 });
  }
  return items;
}

function drawSky(g, W, hz, th, theme, items, t) {
  const sky = g.createLinearGradient(0, 0, 0, hz);
  sky.addColorStop(0, th.sky[0]);
  sky.addColorStop(0.6, th.sky[1]);
  sky.addColorStop(1, th.sky[2]);
  g.fillStyle = sky;
  g.fillRect(0, 0, W, hz + 1);
  if (theme === 'moon') {
    for (const st of items) {
      g.fillStyle = `rgba(255,255,255,${0.35 + 0.5 * Math.abs(Math.sin(t * 2 + st.s * 9))})`;
      g.fillRect(st.x * W, st.y * hz * 0.9, 1.6, 1.6);
    }
    // Earth
    g.fillStyle = '#2b7cff';
    g.beginPath();
    g.arc(W * 0.8, hz * 0.38, hz * 0.2, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#3fcf6a';
    g.beginPath();
    g.ellipse(W * 0.79, hz * 0.34, hz * 0.08, hz * 0.05, 0.6, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = th.far;
    g.beginPath();
    g.moveTo(0, hz);
    for (let i = 0; i <= 12; i++) g.lineTo((i / 12) * W, hz - (6 + 10 * Math.abs(Math.sin(i * 1.7))) * (hz / 60));
    g.lineTo(W, hz);
    g.fill();
  } else if (theme === 'city') {
    for (const b of items) {
      const bx = b.x * W;
      const bw = b.w * W;
      const bh = b.h * hz;
      g.fillStyle = '#140c2e';
      g.fillRect(bx, hz - bh, bw, bh);
      for (const [wx, wy, on] of b.win) {
        if (!on) continue;
        g.fillStyle = wy > 0.5 ? '#ffd76a' : '#5ce1ff';
        g.fillRect(bx + 2 + wx * (bw - 5), hz - bh + 3 + wy * (bh - 6), 2, 2);
      }
    }
    // neon billboard
    g.fillStyle = 'rgba(255,47,160,.9)';
    g.font = `800 ${Math.round(hz * 0.16)}px system-ui,sans-serif`;
    g.textAlign = 'center';
    g.fillText('TO THE MOON', W * 0.26, hz * 0.34);
  } else {
    // sun + Caucasus-like mountains + pines
    g.fillStyle = '#fff3c4';
    g.beginPath();
    g.arc(W * 0.72, hz * 0.55, hz * 0.18, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = th.far;
    g.beginPath();
    g.moveTo(0, hz);
    const peaks = [0.05, 0.55, 0.16, 0.8, 0.3, 0.45, 0.42, 0.9, 0.58, 0.5, 0.7, 0.75, 0.86, 0.4, 1, 0.6];
    for (let i = 0; i < peaks.length; i += 2) g.lineTo(peaks[i] * W, hz - peaks[i + 1] * hz * 0.55);
    g.lineTo(W, hz);
    g.fill();
    g.fillStyle = '#ffffff';
    for (let i = 2; i < peaks.length; i += 4) {
      const px = peaks[i] * W;
      const py = hz - peaks[i + 1] * hz * 0.55;
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(px - hz * 0.07, py + hz * 0.07);
      g.lineTo(px + hz * 0.07, py + hz * 0.07);
      g.fill();
    }
    g.fillStyle = th.near;
    for (const p of items) {
      const px = p.x * W;
      const ph = hz * 0.16 * p.s;
      g.beginPath();
      g.moveTo(px, hz - ph);
      g.lineTo(px - ph * 0.35, hz + 1);
      g.lineTo(px + ph * 0.35, hz + 1);
      g.fill();
    }
  }
}

/**
 * Start the preview on `canvas`. opts: { track: 'lake'|'moon'|'city', teams: [mine, rivalA, rivalB] }.
 * Returns a stop() function.
 */
export function startPreview(canvas, { track = 'lake', teams = ['PEPE', 'DOGE', 'BONK'] } = {}) {
  const g = canvas.getContext('2d');
  if (!g) return () => {};
  const theme = THEMES[track] ? track : 'lake';
  const th = THEMES[theme];
  const items = scenery(theme);
  const karts = teams.slice(0, 3).map((tk, i) => ({
    color: coinById(tk).color,
    accent: coinById(tk).accent,
    sprite: emblemSprite(tk),
    lane: [0, -0.55, 0.55][i],
    z: [0.9, 0.42, 0.6][i],
    ph: i * 1.7,
  }));
  const coins = [0, 0.33, 0.66].map((p, i) => ({ p, lane: [-0.5, 0.5, 0][i] }));
  const reduce = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let W = 0;
  let H = 0;
  let raf = 0;
  let visible = true;
  let last = performance.now();
  let t = 3.2;
  let off = 0;

  function resize() {
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width * dpr));
    H = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
  }

  function frame() {
    const hz = Math.round(H * 0.38);
    const curve = Math.sin(t * 0.45) * 0.55;
    drawSky(g, W, hz, th, theme, items, t);
    // road rows
    const step = Math.max(1, Math.round(H / 140));
    for (let y = hz; y < H; y += step) {
      const p = (y - hz) / (H - hz);
      const z = 1 / (p + 0.06);
      const band = Math.floor(z * 1.6 + off) & 1;
      const cx = W / 2 + curve * (1 - p) * (1 - p) * W * 0.45;
      const half = W * 0.035 + W * 0.42 * p;
      g.fillStyle = th.grass[band];
      g.fillRect(0, y, W, step);
      g.fillStyle = th.kerb[band];
      g.fillRect(cx - half * 1.14, y, half * 2.28, step);
      g.fillStyle = th.road[band];
      g.fillRect(cx - half, y, half * 2, step);
      if (band) {
        g.fillStyle = th.line;
        g.fillRect(cx - half * 0.015, y, Math.max(1, half * 0.03), step);
      }
    }
    if (theme === 'lake') {
      // lake glint on the far left
      g.fillStyle = 'rgba(120,200,255,.55)';
      g.beginPath();
      g.ellipse(W * 0.08, hz + (H - hz) * 0.12, W * 0.12, (H - hz) * 0.07, 0, 0, Math.PI * 2);
      g.fill();
    }
    const proj = (lane, p) => {
      const y = hz + (H - hz) * p;
      const cx = W / 2 + curve * (1 - p) * (1 - p) * W * 0.45;
      const half = W * 0.035 + W * 0.42 * p;
      return { x: cx + lane * half, y, s: (half / (W * 0.455)) * (H / 260) * 1.05 };
    };
    const objs = [];
    for (const c of coins) {
      const p = (c.p + off * 0.04) % 1;
      if (p > 0.08) objs.push({ p, draw: () => { const q = proj(c.lane, p); drawCoin(g, q.x, q.y, q.s, t); } });
    }
    karts.forEach((k, i) => {
      const p = k.z + Math.sin(t * 0.7 + k.ph) * 0.05;
      const lane = k.lane + Math.sin(t * 1.1 + k.ph) * 0.22;
      objs.push({ p, draw: () => { const q = proj(lane, p); drawKart(g, q.x, q.y, q.s, k.color, k.accent, k.sprite, t + i, i === 0 && Math.sin(t * 0.6) > 0.6); } });
    });
    objs.sort((a, b) => a.p - b.p).forEach((o) => o.draw());
  }

  function loop(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    t += dt;
    off += dt * 7;
    frame();
    if (visible && !document.hidden && !reduce) raf = requestAnimationFrame(loop);
  }
  const kick = () => {
    if (!raf && visible && !document.hidden && !reduce) {
      last = performance.now();
      raf = requestAnimationFrame(loop);
    }
  };

  resize();
  frame();
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { resize(); frame(); }) : null;
  ro?.observe(canvas);
  const io = typeof IntersectionObserver !== 'undefined'
    ? new IntersectionObserver(([e]) => { visible = e.isIntersecting; kick(); })
    : null;
  io?.observe(canvas);
  const onVis = () => kick();
  document.addEventListener('visibilitychange', onVis);
  kick();
  return () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    visible = false;
    ro?.disconnect();
    io?.disconnect();
    document.removeEventListener('visibilitychange', onVis);
  };
}
