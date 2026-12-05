// Mountain sunrise: snow peak catching first light, drifting clouds and mist, a hilltop church.
scene('kazbegi-sunrise', {
  duration: 8,
  seed: 21,
  setup(rng) {
    const clouds = [];
    for (let i = 0; i < 6; i++) clouds.push({ x: rng(), y: rng.range(520, 760), s: rng.range(70, 140), puffs: makePuffs(rng, 10), a: rng.range(0.5, 0.8), k: rng() < 0.5 ? 1 : 2 });
    const high = [];
    for (let i = 0; i < 4; i++) high.push({ x: rng(), y: rng.range(120, 330), s: rng.range(60, 110), puffs: makePuffs(rng, 8) });
    const grass = seeds(90, 31);
    return { clouds, high, grass };
  },
  draw(ctx, t, u, S) {
    vgrad(ctx, 0, 900, [
      [0, '#1d2b5e'],
      [0.35, '#5a63a8'],
      [0.62, '#d59ab0'],
      [0.82, '#ffc29a'],
      [1, '#ffe6b8'],
    ]);
    const sx = 560;
    const sy = 430;
    glow(ctx, sx, sy, 560, '#ffcf9a', 0.5 + 0.05 * osc(u, 2));
    glow(ctx, sx, sy, 140, '#fffbe0', 0.9);
    // rays
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 9; i++) {
        const a = Math.PI * (0.55 + i * 0.09) + 0.04 * osc(u, 1, i * 0.2);
        const len = 1200;
        const wd = 0.03 + 0.012 * osc(u, 2, i * 0.31);
        ctx.fillStyle = linGrad(ctx, sx, sy, sx + Math.cos(a) * len, sy + Math.sin(a) * len, [
          [0, '#fff2cf', 0.2],
          [1, '#fff2cf', 0],
        ]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(a - wd) * len, sy + Math.sin(a - wd) * len);
        ctx.lineTo(sx + Math.cos(a + wd) * len, sy + Math.sin(a + wd) * len);
        ctx.fill();
      }
    });
    // high wispy clouds
    ctx.filter = 'blur(8px)';
    for (const c of S.high) {
      const x = frac(c.x + u) * (W + 400) - 200;
      cloud(ctx, x, c.y, c.s, '#ffd6c8', 0.35, c.puffs);
    }
    ctx.filter = 'none';
    // flat-illustration peaks: shaded west face, sun-lit east face, snow caps with jagged edges
    const peak = (ax, ay, bl, br, by, lit, shade, snow, seed) => {
      const r = makeRng(seed);
      const spineX = ax + (br - bl) * r.range(-0.05, 0.08);
      const midX = lerp(ax, spineX, 0.5) + r.range(-18, 18);
      const midY = lerp(ay, by, 0.5);
      // whole peak in shade
      ctx.fillStyle = linGrad(ctx, 0, ay, 0, by, [
        [0, shade[0]],
        [1, shade[1]],
      ]);
      ctx.beginPath();
      ctx.moveTo(bl, by);
      ctx.lineTo(lerp(bl, ax, 0.5) - 10, lerp(by, ay, 0.5) + 6);
      ctx.lineTo(ax, ay);
      ctx.lineTo(lerp(br, ax, 0.55) + 12, lerp(by, ay, 0.55) + 4);
      ctx.lineTo(br, by);
      ctx.closePath();
      ctx.fill();
      // lit east face
      ctx.fillStyle = linGrad(ctx, ax, ay, br, by, [
        [0, lit[0]],
        [1, lit[1]],
      ]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(midX, midY);
      ctx.lineTo(spineX, by);
      ctx.lineTo(br, by);
      ctx.lineTo(lerp(br, ax, 0.55) + 12, lerp(by, ay, 0.55) + 4);
      ctx.closePath();
      ctx.fill();
      if (!snow) return;
      // snow cap: zigzag lower edge, split by the spine
      const sy = lerp(ay, by, snow);
      const edge = [];
      const xl = lerp(ax, bl, snow * 1.05);
      const xr = lerp(ax, br, snow * 1.05);
      const n = 9;
      for (let i = 0; i <= n; i++) edge.push([lerp(xl, xr, i / n), sy + (i % 2 ? r.range(18, 46) : r.range(-14, 6))]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      for (const [x, y] of edge) ctx.lineTo(x, y);
      ctx.closePath();
      ctx.fillStyle = '#b8b2e0';
      ctx.fill();
      ctx.save();
      ctx.clip();
      ctx.fillStyle = linGrad(ctx, ax, ay, xr, sy, [
        [0, '#fff8f0'],
        [1, '#ffcbb6'],
      ]);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(midX, midY);
      ctx.lineTo(xr + 40, sy + 60);
      ctx.lineTo(xr + 40, ay);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    peak(640, 500, 420, 900, 900, ['#d69ab4', '#7e6aa6'], ['#6c6aa8', '#4a4a86'], 0.28, 4);
    peak(100, 540, -200, 330, 900, ['#c98fb0', '#76649e'], ['#605e9c', '#44447e'], 0.25, 6);
    peak(380, 330, 60, 760, 900, ['#ffb3a0', '#9a6c9c'], ['#5d5a9e', '#3e3f78'], 0.3, 8);
    glow(ctx, 400, 360, 170, '#ffe2c8', 0.2 + 0.12 * osc(u, 1));
    // drifting cloud band in front of the mountain foot
    ctx.filter = 'blur(6px)';
    for (const c of S.clouds) {
      const x = frac(c.x + u * c.k) * (W + 500) - 250;
      cloud(ctx, x, c.y + 6 * osc(u, 1, c.x), c.s, '#f6dfe6', c.a * 0.8, c.puffs);
      cloud(ctx, x + 10, c.y + c.s * 0.18, c.s * 0.9, '#a89ac8', c.a * 0.35, c.puffs);
    }
    ctx.filter = 'none';
    // mid ridges
    ctx.fillStyle = '#4e4a86';
    ridge(ctx, (x) => 800 - 60 * Math.sin(x * 0.008 + 2) - 20 * Math.sin(x * 0.031), H);
    ctx.fill();
    ctx.fillStyle = '#3a3a6e';
    ridge(ctx, (x) => 870 - 40 * Math.sin(x * 0.011 + 0.5) - 14 * Math.sin(x * 0.045 + 1), H);
    ctx.fill();
    // mist layer
    withCtx(ctx, () => {
      for (let i = 0; i < 3; i++) {
        const y = 830 + i * 40;
        const off = frac(u * (i + 1)) * W;
        ctx.fillStyle = linGrad(ctx, 0, y - 40, 0, y + 40, [
          [0, '#e8d8f0', 0],
          [0.5, '#e8d8f0', 0.12],
          [1, '#e8d8f0', 0],
        ]);
        ctx.beginPath();
        for (let x = -W; x <= W * 2; x += 20) ctx.lineTo(x - off, y - 20 + 14 * Math.sin((x / W) * TAU * 2 + i));
        for (let x = W * 2; x >= -W; x -= 20) ctx.lineTo(x - off, y + 40 + 10 * Math.sin((x / W) * TAU * 3 + i));
        ctx.fill();
      }
    });
    // church hill (foreground left), green with warm rim light
    const hill = (x) => 960 + 0.0009 * Math.pow(x - 220, 2) * 1.6 - 10 * Math.sin(x * 0.02);
    ctx.fillStyle = linGrad(ctx, 0, 940, 0, H, [
      [0, '#3f6a4a'],
      [1, '#132a22'],
    ]);
    ridge(ctx, hill, H);
    ctx.fill();
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(255,214,160,0.45)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let x = 0; x < W; x += 6) ctx.lineTo(x, hill(x) + 1);
      ctx.stroke();
    });
    // church silhouette: nave, drum with conical roof, bell tower
    withCtx(ctx, () => {
      const cx = 200;
      const cy = hill(200) + 6;
      ctx.fillStyle = '#1e2433';
      ctx.fillRect(cx - 50, cy - 46, 100, 46);
      ctx.beginPath();
      ctx.moveTo(cx - 56, cy - 46);
      ctx.lineTo(cx, cy - 66);
      ctx.lineTo(cx + 56, cy - 46);
      ctx.fill();
      ctx.fillRect(cx - 14, cy - 96, 28, 40);
      ctx.beginPath();
      ctx.moveTo(cx - 18, cy - 96);
      ctx.lineTo(cx, cy - 126);
      ctx.lineTo(cx + 18, cy - 96);
      ctx.fill();
      ctx.fillRect(cx - 1.5, cy - 142, 3, 18);
      ctx.fillRect(cx - 6, cy - 136, 12, 3);
      // bell tower
      ctx.fillRect(cx + 74, cy - 50, 22, 50);
      ctx.beginPath();
      ctx.moveTo(cx + 70, cy - 50);
      ctx.lineTo(cx + 85, cy - 68);
      ctx.lineTo(cx + 100, cy - 50);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,205,140,0.55)';
      ctx.fillRect(cx - 5, cy - 86, 3, 12);
      ctx.fillRect(cx + 3, cy - 86, 3, 12);
      ctx.fillRect(cx + 81, cy - 42, 8, 12);
    });
    // grass blades swaying in the foreground
    withCtx(ctx, () => {
      ctx.lineCap = 'round';
      for (const g of S.grass) {
        const x = g.x * (W + 40) - 20;
        const base = H + 10;
        const h = 90 + g.y * 170;
        const sway = (10 + g.z * 16) * osc(u, 1, g.p * 0.3) + 5 * osc(u, 3, g.q);
        ctx.strokeStyle = rgba(mix('#0c1a14', '#2f4d33', g.s * 0.6), 1);
        ctx.lineWidth = 2 + g.z * 3;
        ctx.beginPath();
        ctx.moveTo(x, base);
        ctx.quadraticCurveTo(x + sway * 0.3, base - h * 0.6, x + sway, base - h);
        ctx.stroke();
      }
    });
    // birds gliding
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(40,40,80,0.8)';
      ctx.lineWidth = 2;
      for (const b of seeds(4, 41)) {
        const x = frac(b.x - u) * (W + 200) - 100;
        const y = 200 + b.y * 220 + 10 * osc(u, 2, b.p);
        const s = 9 + b.z * 6;
        const flap = Math.sin(TAU * (u * 8 + b.q)) * 0.5;
        ctx.beginPath();
        ctx.moveTo(x - s, y - s * flap);
        ctx.quadraticCurveTo(x - s * 0.4, y - s * 0.3, x, y);
        ctx.quadraticCurveTo(x + s * 0.4, y - s * 0.3, x + s, y - s * flap);
        ctx.stroke();
      }
    });
    grain(ctx, 0.05);
    vignette(ctx, 0.35);
  },
});
