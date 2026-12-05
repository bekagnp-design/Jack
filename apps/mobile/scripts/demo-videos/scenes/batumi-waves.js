// Seaside at dusk: rolling waves, a lighthouse sweeping its beam, distant city lights, moon glitter.
scene('batumi-waves', {
  duration: 8,
  seed: 31,
  setup(rng) {
    const towers = [];
    let x = -10;
    while (x < 330) {
      const w = rng.range(14, 34);
      towers.push({ x, w, h: rng.range(30, 130), lights: seeds(8, rng.int(1, 999)) });
      x += w + rng.range(2, 10);
    }
    return { towers, stars: seeds(80, 3) };
  },
  draw(ctx, t, u, S) {
    const horizon = 700;
    vgrad(ctx, 0, horizon, [
      [0, '#0a1634'],
      [0.45, '#27387a'],
      [0.78, '#a85a8e'],
      [1, '#ffa07a'],
    ]);
    // stars
    for (const s of S.stars) {
      const y = s.y * 420;
      const a = (0.3 + 0.7 * (0.5 + 0.5 * osc(u, 1 + (s.i % 3), s.p))) * (1 - y / 460);
      ctx.fillStyle = rgba('#ffffff', a);
      ctx.fillRect(s.x * W, y, 1.5 + s.z * 1.5, 1.5 + s.z * 1.5);
    }
    // moon
    const mx = 170;
    const my = 250;
    glow(ctx, mx, my, 220, '#cfd8ff', 0.35);
    ctx.fillStyle = radGrad(ctx, mx - 10, my - 10, 4, 46, [
      [0, '#ffffff'],
      [1, '#dfe3f5'],
    ]);
    circle(ctx, mx, my, 42);
    ctx.fill();
    ctx.fillStyle = 'rgba(170,180,210,0.35)';
    for (const [dx, dy, r] of [[-12, -8, 8], [10, 12, 6], [14, -14, 4]]) {
      circle(ctx, mx + dx, my + dy, r);
      ctx.fill();
    }
    // distant skyline with twinkling lights
    for (const tw of S.towers) {
      const top = horizon - tw.h;
      ctx.fillStyle = '#1c1f45';
      ctx.fillRect(tw.x, top, tw.w, tw.h);
      if (tw.h > 112) {
        ctx.beginPath();
        ctx.moveTo(tw.x, top);
        ctx.lineTo(tw.x + tw.w / 2, top - tw.w * 0.9);
        ctx.lineTo(tw.x + tw.w, top);
        ctx.fill();
        ctx.fillStyle = rgba('#ff5a5a', 0.5 + 0.5 * osc(u, 4));
        ctx.fillRect(tw.x + tw.w / 2 - 1.5, top - tw.w * 0.9 - 4, 3, 3);
      } else if (tw.h > 60) {
        ctx.fillRect(tw.x + tw.w * 0.3, top - 16, tw.w * 0.4, 16);
      }
      for (const l of tw.lights) {
        const a = 0.5 + 0.5 * osc(u, 1 + (l.i % 2), l.p);
        ctx.fillStyle = rgba(l.q < 0.7 ? '#ffd58a' : '#9fe0ff', 0.5 + a * 0.5);
        ctx.fillRect(tw.x + 2 + l.x * (tw.w - 6), top + 4 + l.y * (tw.h - 10), 2.5, 2.5);
      }
    }
    // sea
    vgrad(ctx, horizon, H, [
      [0, '#c77a8c'],
      [0.12, '#3c4a8c'],
      [0.6, '#16285a'],
      [1, '#0a1430'],
    ]);
    // moon glitter path
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 70; i++) {
        const k = i / 70;
        const y = horizon + 4 + k * k * 520;
        const w = (14 + 60 * k) * (0.5 + 0.5 * Math.sin(i * 2.1 + TAU * u * 3));
        const x = mx + (10 + 40 * k) * Math.sin(i * 1.3 + TAU * u * 2);
        ctx.fillStyle = rgba('#dfe6ff', 0.25 * (1 - k * 0.5));
        ctx.fillRect(x - w / 2, y, w, 1.5 + k * 3);
      }
    });
    // wave layers (far to near), each a sum of looping sines
    const layers = 9;
    for (let L = 0; L < layers; L++) {
      const k = L / (layers - 1);
      const y0 = horizon + 30 + Math.pow(k, 1.6) * 520;
      const amp = 4 + k * 26;
      const dir = L % 2 ? 1 : -1;
      const wave = (x) =>
        y0 +
        amp * Math.sin((x / W) * TAU * (3 - k) + TAU * u * dir * 1 + L) +
        amp * 0.4 * Math.sin((x / W) * TAU * (7 - 2 * k) - TAU * u * 2 + L * 2);
      ctx.fillStyle = linGrad(ctx, 0, y0 - amp, 0, y0 + 140, [
        [0, mix('#3d5aa8', '#2a7fa0', k), 1],
        [1, mix('#16285a', '#0c2440', k), 1],
      ]);
      ridge(ctx, wave, H, 8);
      ctx.fill();
      // crest highlight / foam
      ctx.strokeStyle = rgba('#cfe8ff', 0.25 + 0.35 * k);
      ctx.lineWidth = 1 + k * 3;
      ctx.beginPath();
      for (let x = -10; x <= W + 10; x += 8) {
        const y = wave(x);
        const d = wave(x + 4) - y;
        if (d < -0.3) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      }
      ctx.stroke();
    }
    // shore with foam lace advancing and retreating
    const shore = 1150 + 30 * Math.sin(TAU * u * 2);
    withCtx(ctx, () => {
      ctx.fillStyle = linGrad(ctx, 0, shore - 20, 0, H, [
        [0, '#e8d6c0'],
        [1, '#a88a70'],
      ]);
      ridge(ctx, (x) => shore + 18 * Math.sin(x * 0.012 + 1) + 6 * Math.sin(x * 0.05), H);
      ctx.fill();
      // wet sand sheen
      ctx.fillStyle = 'rgba(120,140,190,0.25)';
      ridge(ctx, (x) => shore + 18 * Math.sin(x * 0.012 + 1) + 6 * Math.sin(x * 0.05), shore + 60);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let x = -10; x <= W + 10; x += 6) ctx.lineTo(x, shore - 2 + 18 * Math.sin(x * 0.012 + 1) + 6 * Math.sin(x * 0.05) + 4 * Math.sin(x * 0.11 + TAU * u * 2));
      ctx.stroke();
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      for (const f of seeds(60, 77)) {
        const x = f.x * W;
        const y = shore - 6 + 18 * Math.sin(x * 0.012 + 1) + 6 * Math.sin(x * 0.05) + f.y * 22;
        circle(ctx, x, y, 1 + f.z * 2.5 * (0.6 + 0.4 * osc(u, 2, f.p)));
        ctx.fill();
      }
    });
    // jetty rocks and lighthouse (right)
    const lx = 560;
    const ly = 640;
    withCtx(ctx, () => {
      ctx.fillStyle = '#121633';
      ctx.beginPath();
      ctx.moveTo(430, 740);
      ctx.quadraticCurveTo(470, 690, 540, 690);
      ctx.lineTo(620, 690);
      ctx.quadraticCurveTo(700, 690, W + 20, 730);
      ctx.lineTo(W + 20, 760);
      ctx.lineTo(430, 760);
      ctx.fill();
      // tower (tapered, banded)
      const bands = 6;
      for (let i = 0; i < bands; i++) {
        const y1 = ly + 50 - (i * 270) / bands;
        const y2 = y1 - 270 / bands;
        const w1 = 30 - i * 2.4;
        const w2 = 30 - (i + 1) * 2.4;
        ctx.fillStyle = i % 2 ? '#d94a4a' : '#f2ecf2';
        ctx.beginPath();
        ctx.moveTo(lx - w1, y1);
        ctx.lineTo(lx + w1, y1);
        ctx.lineTo(lx + w2, y2);
        ctx.lineTo(lx - w2, y2);
        ctx.fill();
      }
      // shade side
      ctx.fillStyle = 'rgba(10,15,50,0.45)';
      ctx.beginPath();
      ctx.moveTo(lx + 4, ly + 50);
      ctx.lineTo(lx + 30, ly + 50);
      ctx.lineTo(lx + 16, ly - 220);
      ctx.lineTo(lx + 2, ly - 220);
      ctx.fill();
      // lantern room
      ctx.fillStyle = '#1b1d3a';
      ctx.fillRect(lx - 24, ly - 226, 48, 8);
      ctx.fillStyle = '#ffe9a8';
      ctx.fillRect(lx - 14, ly - 254, 28, 28);
      ctx.fillStyle = '#1b1d3a';
      ctx.beginPath();
      ctx.moveTo(lx - 20, ly - 254);
      ctx.lineTo(lx, ly - 278);
      ctx.lineTo(lx + 20, ly - 254);
      ctx.fill();
    });
    // rotating beam: one turn per loop; projected width ~ |cos|
    const ang = TAU * u;
    const lampY = ly - 240;
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      const facing = Math.cos(ang);
      const side = Math.sin(ang);
      const len = 900 * Math.abs(side) + 80;
      const spread = 40 + 40 * Math.abs(facing);
      const dirX = side >= 0 ? 1 : -1;
      const g = linGrad(ctx, lx, lampY, lx + dirX * len, lampY, [
        [0, '#fff6c8', 0.6 * Math.pow(Math.abs(side), 0.7)],
        [1, '#fff6c8', 0],
      ]);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(lx, lampY - 6);
      ctx.lineTo(lx + dirX * len, lampY - spread);
      ctx.lineTo(lx + dirX * len, lampY + spread);
      ctx.lineTo(lx, lampY + 6);
      ctx.fill();
      glow(ctx, lx, lampY, 70 + 200 * Math.pow(Math.max(0, facing), 3), '#fff2b0', 0.6 + 0.4 * Math.pow(Math.max(0, facing), 3));
    });
    grain(ctx, 0.05);
    vignette(ctx, 0.45);
  },
});
