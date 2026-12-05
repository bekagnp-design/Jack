// Long-exposure night city: headlight and taillight trails flowing along a curving road.
scene('night-trails', {
  duration: 8,
  seed: 121,
  setup(rng) {
    const blds = [];
    let x = -20;
    while (x < W + 20) {
      const w = rng.range(40, 90);
      const h = rng.range(120, 420) * (Math.abs(x - 360) < 160 ? 1.2 : 1);
      blds.push({ x, w, h, wins: seeds(Math.floor((w * h) / 500), rng.int(1, 9999)), top: rng.int(0, 2) });
      x += w + rng.range(-6, 4);
    }
    return { blds, stars: seeds(60, 122), bokeh: seeds(24, 123) };
  },
  draw(ctx, t, u, S) {
    const hz = 640;
    vgrad(ctx, 0, hz, [
      [0, '#050818'],
      [0.6, '#1a1648'],
      [0.9, '#5a2a5a'],
      [1, '#b0503a'],
    ]);
    for (const s of S.stars) {
      ctx.fillStyle = rgba('#ffffff', (0.2 + 0.6 * s.z) * (0.6 + 0.4 * osc(u, 1 + (s.i % 3), s.p)));
      ctx.fillRect(s.x * W, s.y * 360, 1.5, 1.5);
    }
    // skyline
    for (const b of S.blds) {
      const top = hz - b.h;
      ctx.fillStyle = '#0c0d22';
      ctx.fillRect(b.x, top, b.w, b.h);
      if (b.top === 1) {
        ctx.fillRect(b.x + b.w / 2 - 2, top - 40, 4, 40);
        ctx.fillStyle = rgba('#ff3a3a', 0.4 + 0.6 * Math.max(0, osc(u, 4, b.x * 0.01)));
        circle(ctx, b.x + b.w / 2, top - 42, 3);
        ctx.fill();
      }
      for (const w of b.wins) {
        const on = hash2(w.i, Math.floor(b.x), 3) < 0.55;
        if (!on) continue;
        ctx.fillStyle = rgba(w.q < 0.7 ? '#ffd890' : '#a0d8ff', 0.5 + 0.4 * w.z);
        ctx.fillRect(b.x + 4 + Math.floor(w.x * (b.w - 10) / 8) * 8, top + 6 + Math.floor((w.y * (b.h - 14)) / 12) * 12, 4, 6);
      }
    }
    glow(ctx, 360, hz, 500, '#ff8a4a', 0.25);
    // ground
    vgrad(ctx, hz, H, [
      [0, '#100c1e'],
      [1, '#05040c'],
    ]);
    // road geometry: centerline from the vanishing point down to the bottom, S-curve
    const road = (s) => {
      const x = 360 + 140 * Math.sin(s * Math.PI * 1.2) * s - 40 * s;
      const y = hz + Math.pow(s, 1.6) * (H - hz + 80);
      const w = 6 + 420 * Math.pow(s, 1.5);
      return [x, y, w];
    };
    // asphalt
    ctx.fillStyle = '#16141f';
    ctx.beginPath();
    for (let i = 0; i <= 60; i++) {
      const [x, y, w] = road(i / 60);
      ctx.lineTo(x - w, y);
    }
    for (let i = 60; i >= 0; i--) {
      const [x, y, w] = road(i / 60);
      ctx.lineTo(x + w, y);
    }
    ctx.fill();
    // street lamps along both edges with glow pools
    for (let i = 1; i < 9; i++) {
      const s = i / 8.5;
      const [x, y, w] = road(s);
      for (const side of [-1, 1]) {
        const lx = x + side * (w + 10 + 30 * s);
        const hgt = 20 + 200 * s;
        ctx.strokeStyle = '#2a2838';
        ctx.lineWidth = 1 + 4 * s;
        ctx.beginPath();
        ctx.moveTo(lx, y);
        ctx.lineTo(lx, y - hgt);
        ctx.lineTo(lx - side * 30 * s, y - hgt);
        ctx.stroke();
        glow(ctx, lx - side * 30 * s, y - hgt, 20 + 90 * s, '#ffb860', 0.5 + 0.1 * osc(u, 2, i * 0.13));
      }
    }
    // light trails: 4 lanes; inbound white-gold, outbound red; brightness pattern flows along the lane
    const lanes = [
      [-0.72, '#fff2d0', 1],
      [-0.38, '#ffd27a', 1],
      [0.38, '#ff3a3a', -1],
      [0.72, '#ff6a3a', -1],
    ];
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      const N = 140;
      for (const [off, c, dir] of lanes) {
        let prev = null;
        for (let i = 0; i <= N; i++) {
          const s = i / N;
          const [x, y, w] = road(s);
          const px = x + off * w;
          if (prev) {
            const ph = s * 6 - dir * u * 3;
            const pulse = 0.55 + 0.45 * Math.pow(0.5 + 0.5 * Math.sin(TAU * ph), 2);
            const lw = 1 + 10 * Math.pow(s, 1.3);
            for (const [k, a] of [[5, 0.08], [2.2, 0.22], [1, 0.9]]) {
              ctx.strokeStyle = rgba(c, a * pulse * (0.4 + 0.6 * s));
              ctx.lineWidth = lw * k;
              ctx.beginPath();
              ctx.moveTo(prev[0], prev[1]);
              ctx.lineTo(px, y);
              ctx.stroke();
            }
          }
          prev = [px, y];
        }
      }
      // moving car heads at the front of each trail
      for (const [off, c, dir] of lanes) {
        for (let k = 0; k < 3; k++) {
          const s = frac((dir > 0 ? u : 1 - u) * 3 + k / 3 + off);
          const [x, y, w] = road(s);
          glow(ctx, x + off * w, y, 10 + 60 * s, c, 0.6);
        }
      }
    });
    // lane markings
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      for (let i = 0; i < 30; i++) {
        const s0 = frac(i / 30 + u * 1);
        const s1 = s0 + 0.012;
        const [x0, y0] = road(s0);
        const [x1, y1] = road(Math.min(1, s1));
        ctx.lineWidth = 1 + 5 * s0;
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
      }
      ctx.stroke();
    });
    // bokeh foreground
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (const b of S.bokeh) {
        const x = b.x * W + 12 * osc(u, 1, b.p);
        const y = 760 + b.y * 520;
        const r = 20 + b.z * 50;
        ctx.fillStyle = radGrad(ctx, x, y, r * 0.7, r, [
          [0, b.q < 0.5 ? '#ffb860' : '#ff5a8a', 0.12 * (0.7 + 0.3 * osc(u, 2, b.s))],
          [1, '#ffb860', 0],
        ]);
        circle(ctx, x, y, r);
        ctx.fill();
      }
    });
    grain(ctx, 0.05);
    vignette(ctx, 0.5);
  },
});
