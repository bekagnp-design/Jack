// Sunset over an old-town skyline: fortress on the hill, cable car gliding, river shimmer, birds.
scene('tbilisi-sunset', {
  duration: 8,
  seed: 11,
  setup(rng) {
    const clouds = [];
    for (let i = 0; i < 7; i++) clouds.push({ x: rng(), y: rng.range(140, 560), s: rng.range(50, 120), sp: rng.int(1, 1), puffs: makePuffs(rng, 9), a: rng.range(0.25, 0.5) });
    const houses = [];
    let x = -20;
    while (x < W + 40) {
      const w = rng.range(46, 92);
      houses.push({ x, w, h: rng.range(60, 170), roof: rng.int(0, 3), wins: [] });
      x += w - rng.range(0, 12);
    }
    for (const h of houses) {
      const cols = Math.max(1, Math.floor(h.w / 22));
      const rows = Math.max(1, Math.floor(h.h / 32));
      for (let c = 0; c < cols; c++)
        for (let r = 0; r < rows; r++) if (rng() < 0.55) h.wins.push({ c, r, cols, ph: rng(), on: rng() });
    }
    const birds = seeds(14, 7);
    return { clouds, houses, birds };
  },
  draw(ctx, t, u, S) {
    // sky
    vgrad(ctx, 0, 860, [
      [0, '#24164a'],
      [0.3, '#6a2c74'],
      [0.55, '#d4507a'],
      [0.78, '#ff8f4a'],
      [1, '#ffd27a'],
    ]);
    const sunX = 470;
    const sunY = 770 + 6 * osc(u);
    glow(ctx, sunX, sunY, 520, '#ff9a3c', 0.55 + 0.05 * osc(u, 2));
    glow(ctx, sunX, sunY, 180, '#fff1b8', 0.7);
    ctx.fillStyle = radGrad(ctx, sunX, sunY - 20, 10, 78, [
      [0, '#fffbe8'],
      [1, '#ffd36b'],
    ]);
    circle(ctx, sunX, sunY, 74);
    ctx.fill();
    // sun rays
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 14; i++) {
        const a = (i / 14) * TAU + 0.05 * osc(u) + 0.3;
        const len = 900;
        const wd = 0.035 + 0.015 * osc(u, 1, i * 0.37);
        ctx.fillStyle = linGrad(ctx, sunX, sunY, sunX + Math.cos(a) * len, sunY + Math.sin(a) * len, [
          [0, '#ffd9a0', 0.09],
          [1, '#ffd9a0', 0],
        ]);
        ctx.beginPath();
        ctx.moveTo(sunX, sunY);
        ctx.lineTo(sunX + Math.cos(a - wd) * len, sunY + Math.sin(a - wd) * len);
        ctx.lineTo(sunX + Math.cos(a + wd) * len, sunY + Math.sin(a + wd) * len);
        ctx.fill();
      }
    });
    // clouds drifting (one screen-width per loop, wrapping)
    ctx.filter = 'blur(5px)';
    for (const c of S.clouds) {
      const x = frac(c.x + u) * (W + 400) - 200;
      const lit = mix('#ffb3a0', '#ffe0b0', clamp((c.y - 140) / 420));
      cloud(ctx, x, c.y, c.s, lit, c.a * 0.55, c.puffs);
      cloud(ctx, x, c.y + c.s * 0.12, c.s * 0.95, '#7b3a78', c.a * 0.35, c.puffs);
    }
    ctx.filter = 'none';
    // far ridge
    ctx.fillStyle = '#8a3f6e';
    ridge(ctx, (x) => 820 - 40 * Math.sin(x * 0.006 + 1) - 25 * Math.sin(x * 0.017), 1000);
    ctx.fill();
    // fortress hill (left)
    const hill = (x) => 690 + Math.pow((x - 170) / 260, 2) * 260 - 30 * Math.exp(-Math.pow((x - 160) / 90, 2));
    ctx.fillStyle = '#4a1f52';
    ridge(ctx, (x) => Math.min(hill(x), 1000), 1000, 4, -10, 520);
    ctx.fill();
    // fortress walls and towers
    withCtx(ctx, () => {
      ctx.fillStyle = '#3a1744';
      ctx.beginPath();
      ctx.moveTo(30, 720);
      const pts = [
        [30, 690], [60, 690], [60, 676], [90, 676], [90, 640], [118, 640], [118, 668], [180, 662], [180, 630],
        [206, 630], [206, 660], [260, 672], [260, 650], [282, 650], [282, 690], [330, 720],
      ];
      for (const [px, py] of pts) ctx.lineTo(px, py);
      ctx.lineTo(330, 760);
      ctx.lineTo(30, 760);
      ctx.fill();
      // crenellations
      for (const [x0, x1, y] of [[90, 118, 640], [180, 206, 630], [260, 282, 650]]) {
        for (let x = x0; x < x1; x += 8) ctx.fillRect(x, y - 7, 5, 7);
      }
      // small church with conical dome
      ctx.fillRect(130, 642, 30, 26);
      ctx.beginPath();
      ctx.moveTo(136, 642);
      ctx.lineTo(145, 616);
      ctx.lineTo(154, 642);
      ctx.fill();
      ctx.fillRect(143, 606, 4, 12);
      ctx.fillRect(139, 610, 12, 3);
    });
    // rim light on hill
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(255,170,120,0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let x = 300; x < 520; x += 4) ctx.lineTo(x, hill(x));
      ctx.stroke();
    });
    // old town houses (mid layer)
    const baseY = 1000;
    for (const h of S.houses) {
      const top = baseY - h.h - (h.x > 380 ? 40 : 0);
      ctx.fillStyle = '#2b1236';
      ctx.fillRect(h.x, top, h.w, baseY - top);
      ctx.beginPath();
      if (h.roof === 0) {
        ctx.moveTo(h.x - 4, top);
        ctx.lineTo(h.x + h.w / 2, top - h.w * 0.35);
        ctx.lineTo(h.x + h.w + 4, top);
      } else if (h.roof === 1) {
        ctx.arc(h.x + h.w / 2, top, h.w * 0.28, Math.PI, 0);
        ctx.rect(h.x + h.w / 2 - 2, top - h.w * 0.28 - 14, 4, 14);
      } else {
        ctx.rect(h.x - 3, top - 6, h.w + 6, 6);
      }
      ctx.fill();
      // carved balcony band
      ctx.fillStyle = '#3a1a44';
      ctx.fillRect(h.x + 4, top + 26, h.w - 8, 5);
      for (const wv of h.wins) {
        const on = 0.55 + 0.45 * Math.sin(TAU * (u * 2 + wv.ph));
        const a = wv.on < 0.75 ? 0.9 : clamp(on);
        const wx = h.x + 8 + wv.c * ((h.w - 16) / wv.cols);
        const wy = top + 40 + wv.r * 30;
        if (wy + 14 > baseY - 6) continue;
        ctx.fillStyle = rgba('#ffcf7a', a);
        ctx.fillRect(wx, wy, 9, 13);
      }
    }
    // river
    vgrad(ctx, 1000, H, [
      [0, '#e07a5a'],
      [0.3, '#8c3a66'],
      [1, '#2a1540'],
    ]);
    // sun reflection column
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 26; i++) {
        const y = 1010 + i * 10.5;
        const k = 1 - i / 26;
        const w = (60 + 30 * Math.sin(i * 1.7 + TAU * u * 3)) * (0.6 + k * 0.6);
        const x = sunX + 18 * Math.sin(i * 0.9 + TAU * u * 2);
        ctx.fillStyle = rgba('#ffd59a', 0.35 * k + 0.08);
        roundRect(ctx, x - w / 2, y, w, 3, 2);
        ctx.fill();
      }
      // drifting shimmer
      for (const p of seeds(70, 5)) {
        const y = 1010 + p.y * 270;
        const x = frac(p.x + u * (p.z < 0.5 ? 1 : 2)) * (W + 80) - 40;
        const len = 10 + p.q * 30;
        ctx.fillStyle = rgba('#ffc8a0', 0.12 + 0.18 * p.p * (1 - (y - 1000) / 300));
        ctx.fillRect(x, y, len, 1.5);
      }
    });
    // cable car: from fortress hill down across the river
    const A = [300, 700];
    const B = [780, 1010];
    const sag = (p) => [lerp(A[0], B[0], p), lerp(A[1], B[1], p) + 40 * Math.sin(Math.PI * p)];
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(40,15,40,0.8)';
      ctx.lineWidth = 2;
      for (const dy of [0, 10]) {
        ctx.beginPath();
        for (let i = 0; i <= 40; i++) {
          const [x, y] = sag(i / 40);
          ctx.lineTo(x, y + dy);
        }
        ctx.stroke();
      }
      for (const [p, dy] of [[pingpong(u) * 0.75 + 0.08, 0], [0.83 - pingpong(u) * 0.75, 10]]) {
        const [x, y] = sag(p);
        const sway = 0.06 * osc(u, 2, p);
        ctx.translate(x, y + dy);
        ctx.rotate(sway);
        ctx.strokeStyle = '#2a1030';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, 22);
        ctx.stroke();
        ctx.fillStyle = '#2a1030';
        roundRect(ctx, -12, -4, 24, 8, 3);
        ctx.fill();
        roundRect(ctx, -26, 22, 52, 36, 9);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,214,140,0.9)';
        roundRect(ctx, -21, 28, 42, 13, 3);
        ctx.fill();
        ctx.fillStyle = '#2a1030';
        ctx.fillRect(-1, 28, 2, 13);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
      }
    });
    // birds
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(40,15,45,0.85)';
      ctx.lineCap = 'round';
      for (const b of S.birds) {
        const x = frac(b.x + u) * (W + 200) - 100;
        const y = 260 + b.y * 260 + 12 * osc(u, 2, b.p);
        const s = 7 + b.z * 8;
        const flap = Math.sin(TAU * (u * 12 + b.q)) * 0.6;
        ctx.lineWidth = 1.5 + b.z;
        ctx.beginPath();
        ctx.moveTo(x - s, y - s * flap * 0.8);
        ctx.quadraticCurveTo(x - s * 0.4, y - s * 0.3, x, y);
        ctx.quadraticCurveTo(x + s * 0.4, y - s * 0.3, x + s, y - s * flap * 0.8);
        ctx.stroke();
      }
    });
    // foreground cypresses swaying at the edges
    for (const [bx, hgt, ph] of [[34, 420, 0], [92, 330, 0.3], [W - 40, 380, 0.6]]) {
      withCtx(ctx, () => {
        ctx.translate(bx, H + 20);
        const sway = 0.025 * osc(u, 1, ph) + 0.01 * osc(u, 3, ph);
        ctx.fillStyle = '#14071a';
        ctx.beginPath();
        ctx.moveTo(-6, 0);
        const n = 24;
        for (let i = 0; i <= n; i++) {
          const k = i / n;
          const w = 34 * Math.sin(Math.PI * Math.pow(k, 0.75)) * (1 - k * 0.35) + 3;
          const bend = sway * hgt * k * k;
          ctx.lineTo(bend - w + 4 * Math.sin(i * 2.3), -k * hgt);
        }
        for (let i = n; i >= 0; i--) {
          const k = i / n;
          const w = 34 * Math.sin(Math.PI * Math.pow(k, 0.75)) * (1 - k * 0.35) + 3;
          const bend = sway * hgt * k * k;
          ctx.lineTo(bend + w + 4 * Math.sin(i * 1.7), -k * hgt);
        }
        ctx.fill();
      });
    }
    grain(ctx, 0.05);
    vignette(ctx, 0.4);
  },
});
