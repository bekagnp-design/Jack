// Golden-hour vineyard: rows converge to the hills, sun rays, a grape cluster swaying up close.
scene('vineyard-rays', {
  duration: 8,
  seed: 141,
  setup(rng) {
    const grapes = [];
    for (let row = 0; row < 9; row++) {
      const n = Math.max(1, 6 - Math.floor(row * 0.6));
      for (let i = 0; i < n; i++) grapes.push({ x: (i - (n - 1) / 2) * 34 + rng.range(-5, 5), y: row * 30 + rng.range(-4, 4), r: rng.range(17, 21) });
    }
    return { grapes, pollen: seeds(70, 142), leaves: seeds(320, 143) };
  },
  draw(ctx, t, u, S) {
    const vpx = 360 + 14 * osc(u, 1);
    const vpy = 620;
    vgrad(ctx, 0, vpy, [
      [0, '#4a6ab0'],
      [0.45, '#e8a070'],
      [0.8, '#ffd08a'],
      [1, '#fff0c0'],
    ]);
    const sx = 200;
    const sy = 470;
    glow(ctx, sx, sy, 600, '#ffd890', 0.6);
    glow(ctx, sx, sy, 110, '#ffffff', 0.95);
    // rays
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + 0.06 * osc(u, 1) + 0.1;
        const wd = 0.04 + 0.02 * osc(u, 2, i * 0.3);
        ctx.fillStyle = linGrad(ctx, sx, sy, sx + Math.cos(a) * 1100, sy + Math.sin(a) * 1100, [
          [0, '#fff2c8', 0.18],
          [1, '#fff2c8', 0],
        ]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + Math.cos(a - wd) * 1100, sy + Math.sin(a - wd) * 1100);
        ctx.lineTo(sx + Math.cos(a + wd) * 1100, sy + Math.sin(a + wd) * 1100);
        ctx.fill();
      }
    });
    // hills with cypresses
    ctx.fillStyle = '#9a7aa0';
    ridge(ctx, (x) => 560 - 40 * Math.sin(x * 0.008 + 1) - 14 * Math.sin(x * 0.03), H);
    ctx.fill();
    ctx.fillStyle = '#6a6a7a';
    ridge(ctx, (x) => 600 - 26 * Math.sin(x * 0.012 + 3), H);
    ctx.fill();
    for (const cx of [520, 548, 600]) {
      ctx.fillStyle = '#3a4a3a';
      ellipse(ctx, cx, 560, 8, 30);
      ctx.fill();
    }
    // field base
    ctx.fillStyle = linGrad(ctx, 0, vpy, 0, H, [
      [0, '#8a6a3a'],
      [1, '#4a2e18'],
    ]);
    ctx.fillRect(0, vpy - 4, W, H - vpy + 4);
    // vine rows converging to the vanishing point
    const rows = 8;
    for (let i = -rows; i <= rows; i++) {
      if (i === 0) continue;
      const bx = vpx + i * 190;
      withCtx(ctx, () => {
        // hedge: thick near the bottom, thin near the horizon
        const top = (k) => [lerp(vpx + i * 4, bx, k), vpy + (H + 100 - vpy) * k];
        ctx.beginPath();
        for (let s = 0; s <= 20; s++) {
          const k = Math.pow(s / 20, 1.7);
          const [x, y] = top(k);
          ctx.lineTo(x, y - 6 - 230 * k);
        }
        for (let s = 20; s >= 0; s--) {
          const k = Math.pow(s / 20, 1.7);
          const [x, y] = top(k);
          ctx.lineTo(x + (i < 0 ? 1 : -1) * 0, y);
        }
        ctx.closePath();
        ctx.fillStyle = linGrad(ctx, 0, vpy, 0, H, [
          [0, '#6a8a3a'],
          [0.5, '#3e7a2a'],
          [1, '#1e4a1a'],
        ]);
        ctx.fill();
        // sunlit top edge
        ctx.strokeStyle = 'rgba(255,230,140,0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        for (let s = 0; s <= 20; s++) {
          const k = Math.pow(s / 20, 1.7);
          const [x, y] = top(k);
          ctx.lineTo(x, y - 6 - 230 * k);
        }
        ctx.stroke();
      });
    }
    // leaf texture rustling on the near rows
    for (const l of S.leaves) {
      const i = Math.round((l.x - 0.5) * 6) || 1;
      const k = 0.25 + 0.75 * l.y;
      const kk = Math.pow(k, 1.7);
      const x = lerp(vpx + i * 4, vpx + i * 190, kk) + 5 * osc(u, 2, l.p) * kk;
      const y = vpy + (H + 100 - vpy) * kk - 6 - 230 * kk * l.z;
      ctx.fillStyle = rgba(l.q < 0.5 ? '#5aa03a' : '#8ac04a', 0.7);
      ellipse(ctx, x, y, 3 + 8 * kk, 2 + 5 * kk, l.s * 3);
      ctx.fill();
    }
    // foreground branch with leaves and a grape cluster, swaying
    const sway = 0.05 * osc(u, 1) + 0.015 * osc(u, 3, 0.2);
    withCtx(ctx, () => {
      ctx.translate(560, -20);
      ctx.rotate(sway);
      ctx.strokeStyle = '#4a2e18';
      ctx.lineWidth = 14;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(220, 60);
      ctx.quadraticCurveTo(60, 80, -10, 250);
      ctx.stroke();
      const leaf = (x, y, s, rot, c) => {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.scale(s, s);
        ctx.fillStyle = c;
        ctx.beginPath();
        // five-lobed vine leaf
        for (let i = 0; i <= 10; i++) {
          const a = -Math.PI / 2 + (i / 10) * TAU;
          const r = i % 2 ? 46 : 80;
          ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(30,60,20,0.5)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (let i = 0; i < 5; i++) {
          const a = -Math.PI / 2 + (i / 5) * TAU;
          ctx.moveTo(0, 0);
          ctx.lineTo(Math.cos(a) * 66, Math.sin(a) * 66);
        }
        ctx.stroke();
        ctx.restore();
      };
      leaf(150, 110, 1.1, 0.4 + 0.05 * osc(u, 2), '#4a8a2a');
      leaf(40, 160, 0.9, -0.5 + 0.06 * osc(u, 2, 0.3), '#6aa83a');
      // cluster
      ctx.translate(-10, 250);
      ctx.rotate(-sway * 0.8 + 0.04 * osc(u, 2, 0.1));
      ctx.strokeStyle = '#4a2e18';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0, 40);
      ctx.stroke();
      ctx.translate(0, 56);
      for (const g of S.grapes) {
        ctx.fillStyle = radGrad(ctx, g.x - g.r * 0.4, g.y - g.r * 0.4, 2, g.r * 1.2, [
          [0, '#9a5ab8'],
          [0.6, '#5a2a7a'],
          [1, '#2a0e3a'],
        ]);
        circle(ctx, g.x, g.y, g.r);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,240,220,0.55)';
        circle(ctx, g.x - g.r * 0.35, g.y - g.r * 0.4, g.r * 0.22);
        ctx.fill();
      }
      // backlit rim from the sun
      glow(ctx, -40, 60, 120, '#ffcf80', 0.25);
    });
    // pollen in the air
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (const p of S.pollen) {
        const x = frac(p.x + u * (p.i % 2 ? 1 : 0) + 0.02 * osc(u, 2, p.p)) * W;
        const y = 300 + p.y * 800 + 20 * osc(u, 1, p.q);
        ctx.fillStyle = rgba('#fff2c0', 0.3 + 0.5 * p.z * (0.5 + 0.5 * osc(u, 3, p.s)));
        circle(ctx, x, y, 1 + p.z * 2.5);
        ctx.fill();
      }
    });
    // birds
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(60,40,50,0.8)';
      ctx.lineWidth = 2;
      for (const b of seeds(5, 144)) {
        const x = frac(b.x + u) * (W + 200) - 100;
        const y = 180 + b.y * 200;
        const s = 8 + b.z * 5;
        const flap = Math.sin(TAU * (u * 10 + b.q)) * 0.6;
        ctx.beginPath();
        ctx.moveTo(x - s, y - s * flap);
        ctx.quadraticCurveTo(x - s * 0.4, y - s * 0.3, x, y);
        ctx.quadraticCurveTo(x + s * 0.4, y - s * 0.3, x + s, y - s * flap);
        ctx.stroke();
      }
    });
    grain(ctx, 0.05);
    vignette(ctx, 0.4, '#2a1408');
  },
});
