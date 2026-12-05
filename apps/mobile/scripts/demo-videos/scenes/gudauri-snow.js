// Ski slope in fresh snow: a skier carves S-turns leaving a trail, chairlift rolls, snowfall.
scene('gudauri-snow', {
  duration: 8,
  seed: 71,
  setup(rng) {
    const trees = [];
    for (let i = 0; i < 34; i++) {
      const side = i % 2 ? 1 : -1;
      const d = rng();
      trees.push({ d, side, off: rng.range(0, 160), s: rng.range(0.8, 1.2) });
    }
    trees.sort((a, b) => a.d - b.d);
    return { trees, flakes: seeds(260, 72) };
  },
  draw(ctx, t, u, S) {
    vgrad(ctx, 0, 620, [
      [0, '#3d7fd0'],
      [0.6, '#8cc4f0'],
      [1, '#dcefff'],
    ]);
    glow(ctx, 600, 120, 360, '#ffffff', 0.55);
    glow(ctx, 600, 120, 80, '#ffffff', 0.9);
    // far mountains
    const far = (x) => 470 - 110 * Math.exp(-Math.pow((x - 200) / 140, 2)) - 80 * Math.exp(-Math.pow((x - 560) / 120, 2)) - 18 * Math.sin(x * 0.05);
    ctx.fillStyle = linGrad(ctx, 0, 340, 0, 600, [
      [0, '#ffffff'],
      [1, '#a8c4e8'],
    ]);
    ridge(ctx, far, 700);
    ctx.fill();
    ctx.fillStyle = 'rgba(100,130,190,0.35)';
    ridge(ctx, (x) => far(x) + 18 + 30 * Math.max(0, Math.sin(x * 0.03)), 700);
    ctx.fill();
    // main slope
    const top = 560;
    ctx.fillStyle = linGrad(ctx, 0, top, 0, H, [
      [0, '#e8f2ff'],
      [0.5, '#ffffff'],
      [1, '#d6e6fa'],
    ]);
    ridge(ctx, (x) => top + 30 * Math.sin(x * 0.006), H);
    ctx.fill();
    // soft slope shading
    withCtx(ctx, () => {
      ctx.fillStyle = 'rgba(120,160,220,0.18)';
      ctx.beginPath();
      ctx.moveTo(0, 620);
      ctx.bezierCurveTo(200, 800, 80, 1000, 0, 1280);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(W, 600);
      ctx.bezierCurveTo(560, 800, 680, 1100, W, 1280);
      ctx.fill();
    });
    // perspective helper: d in [0,1] from far (top) to near (bottom)
    const persp = (d) => ({ y: top + 20 + Math.pow(d, 1.7) * 760, s: 0.25 + d * 1.2 });
    // chairlift on the right
    withCtx(ctx, () => {
      const A = [W - 40, 590];
      const B = [W - 150, H + 40];
      ctx.strokeStyle = '#3a4660';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(...A);
      ctx.lineTo(...B);
      ctx.stroke();
      for (const k of [0.25, 0.6]) {
        const x = lerp(A[0], B[0], k);
        const y = lerp(A[1], B[1], k);
        ctx.fillStyle = '#4a556e';
        ctx.fillRect(x - 3, y, 6 + k * 6, 200 * k + 40);
        ctx.fillRect(x - 20 * k - 6, y - 4, 40 * k + 18, 5);
      }
      for (let i = 0; i < 5; i++) {
        const k = frac(i / 5 - u);
        const x = lerp(A[0], B[0], k);
        const y = lerp(A[1], B[1], k);
        const sc = 0.4 + k * 1.2;
        ctx.strokeStyle = '#3a4660';
        ctx.lineWidth = 1.5 * sc;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 24 * sc);
        ctx.stroke();
        ctx.fillStyle = '#e24a3a';
        roundRect(ctx, x - 12 * sc, y + 24 * sc, 24 * sc, 10 * sc, 3 * sc);
        ctx.fill();
      }
    });
    // pines along both sides
    for (const tr of S.trees) {
      const p = persp(tr.d);
      const x = tr.side < 0 ? 40 + tr.off * (0.3 + tr.d) - 60 * tr.d : W - 40 - tr.off * (0.3 + tr.d) + 40 * tr.d - 120 * (1 - tr.d);
      const s = p.s * tr.s * 70;
      withCtx(ctx, () => {
        ctx.translate(x, p.y);
        ctx.fillStyle = 'rgba(60,90,140,0.25)';
        ellipse(ctx, s * 0.3, 0, s * 0.7, s * 0.14);
        ctx.fill();
        ctx.fillStyle = '#5a3a24';
        ctx.fillRect(-s * 0.06, -s * 0.3, s * 0.12, s * 0.3);
        for (let l = 0; l < 4; l++) {
          const yy = -s * (0.2 + l * 0.45);
          const ww = s * (0.65 - l * 0.13);
          ctx.fillStyle = l % 2 ? '#1f5a46' : '#245f4a';
          ctx.beginPath();
          ctx.moveTo(-ww, yy);
          ctx.lineTo(0, yy - s * 0.75);
          ctx.lineTo(ww, yy);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.moveTo(-ww * 0.7, yy - s * 0.2);
          ctx.lineTo(0, yy - s * 0.75);
          ctx.lineTo(ww * 0.5, yy - s * 0.32);
          ctx.quadraticCurveTo(0, yy - s * 0.4, -ww * 0.7, yy - s * 0.2);
          ctx.fill();
        }
      });
    }
    // skier path: d goes far -> near over the loop, x carves a sine (3 turns)
    const skier = (q) => {
      const d = q;
      const p = persp(d);
      const x = 360 + Math.sin(TAU * q * 3) * (40 + 170 * d) - 40 * d;
      return { x, y: p.y, s: p.s, lean: Math.cos(TAU * q * 3) };
    };
    // trail: last ~45% of the path, drawn with two ski lines
    const head = frac(u * 1);
    withCtx(ctx, () => {
      ctx.lineCap = 'round';
      for (const off of [-1, 1]) {
        ctx.beginPath();
        let prevQ = null;
        for (let i = 0; i <= 90; i++) {
          // the trail of the previous run (q < 0 -> q + 1) stays on the slope across the loop seam
          const q = frac(head - (i / 90) * 0.7);
          const sk = skier(q);
          const x = sk.x + off * 4 * sk.s;
          if (prevQ === null || q > prevQ) ctx.moveTo(x, sk.y);
          else ctx.lineTo(x, sk.y);
          prevQ = q;
        }
        ctx.strokeStyle = 'rgba(120,150,200,0.55)';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    });
    // skier
    const sk = skier(head);
    const vis = smooth(0, 0.06, head) * (1 - smooth(0.93, 1, head));
    withCtx(ctx, () => {
      ctx.globalAlpha = smooth(0, 0.04, head);
      ctx.translate(sk.x, sk.y);
      const s = sk.s * 34;
      ctx.scale(s / 30, s / 30);
      // spray
      for (const f of seeds(18, 5)) {
        const a = -Math.PI / 2 - sk.lean * (0.8 + f.p * 0.6);
        const r = 10 + f.z * 40 * Math.abs(sk.lean);
        ctx.fillStyle = rgba('#ffffff', 0.8 * Math.abs(sk.lean) * vis);
        circle(ctx, Math.cos(a) * r, Math.sin(a) * r * 0.5 - 2, 1.5 + f.q * 3);
        ctx.fill();
      }
      ctx.rotate(sk.lean * 0.35);
      // skis
      ctx.strokeStyle = '#1d2433';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-18, 0);
      ctx.lineTo(18, 2);
      ctx.moveTo(-16, 5);
      ctx.lineTo(20, 7);
      ctx.stroke();
      // legs + body
      ctx.fillStyle = '#1f2a44';
      roundRect(ctx, -8, -26, 16, 26, 5);
      ctx.fill();
      ctx.fillStyle = '#ff4a3a';
      roundRect(ctx, -11, -50, 22, 28, 8);
      ctx.fill();
      ctx.fillStyle = '#ffd23a';
      ctx.fillRect(-11, -40, 22, 4);
      // head + helmet + goggles
      ctx.fillStyle = '#ffffff';
      circle(ctx, 0, -58, 9);
      ctx.fill();
      ctx.fillStyle = '#3ad0ff';
      roundRect(ctx, -7, -60, 14, 5, 2);
      ctx.fill();
      // poles
      ctx.strokeStyle = '#8890a0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-10, -38);
      ctx.lineTo(-24, 0);
      ctx.moveTo(10, -38);
      ctx.lineTo(24, -2);
      ctx.stroke();
    });
    // snowfall: three depth layers, each falls whole screens per loop
    for (const f of S.flakes) {
      const layer = f.i % 3;
      const speed = [1, 2, 3][layer];
      const y = frac(f.y + u * speed) * (H + 40) - 20;
      const x = frac(f.x + 0.03 * Math.sin(TAU * (u * speed + f.p))) * W;
      const r = [1.4, 2.4, 4][layer] * (0.7 + f.z * 0.6);
      ctx.fillStyle = rgba('#ffffff', [0.6, 0.8, 0.9][layer]);
      circle(ctx, x, y, r);
      ctx.fill();
    }
    grain(ctx, 0.03);
    vignette(ctx, 0.25, '#203860');
  },
});
