// Boat-shaped cheese bread seen from above: bubbling cheese, glossy yolk, butter swirl, steam.
scene('khachapuri-bubble', {
  duration: 6,
  seed: 51,
  setup(rng) {
    const bubbles = [];
    for (let i = 0; i < 46; i++) {
      // inside the cheese lens, avoiding the yolk
      let x;
      let y;
      do {
        x = rng.range(-150, 150);
        y = rng.range(-330, 330);
      } while ((x * x) / (150 * 150) + (y * y) / (330 * 330) > 0.8 || x * x + y * y < 85 * 85);
      bubbles.push({ x, y, r: rng.range(6, 18), ph: rng(), k: rng.int(1, 2) });
    }
    return { bubbles, herbs: seeds(18, 52), crumbs: seeds(60, 53) };
  },
  draw(ctx, t, u, S) {
    // rustic board
    ctx.fillStyle = linGrad(ctx, 0, 0, W, H, [
      [0, '#3a2416'],
      [0.5, '#5a3820'],
      [1, '#2a180e'],
    ]);
    ctx.fillRect(0, 0, W, H);
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(20,10,4,0.35)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 22; i++) {
        const x0 = i * 36;
        ctx.beginPath();
        for (let y = 0; y <= H; y += 20) ctx.lineTo(x0 + 8 * Math.sin(y * 0.008 + i) + 4 * Math.sin(y * 0.03 + i * 3), y);
        ctx.stroke();
      }
    });
    // herbs and flour scattered
    for (const h of S.herbs) {
      const x = h.x * W;
      const y = h.y * H;
      if (Math.abs(x - 360) < 230 && Math.abs(y - 640) < 470) continue;
      withCtx(ctx, () => {
        ctx.translate(x, y);
        ctx.rotate(h.p * TAU);
        ctx.fillStyle = h.q < 0.5 ? '#4f8a3a' : '#6aa84a';
        ellipse(ctx, 0, 0, 12 + h.z * 10, 5 + h.z * 3);
        ctx.fill();
      });
    }
    for (const c of S.crumbs) {
      ctx.fillStyle = rgba('#f2e6d0', 0.25 + 0.3 * c.z);
      circle(ctx, c.x * W, c.y * H, 1 + c.z * 2);
      ctx.fill();
    }
    const cx = 360;
    const cy = 650;
    withCtx(ctx, () => {
      ctx.translate(cx, cy);
      ctx.rotate(0.12 + 0.03 * osc(u, 1));
      const sc = 1 + 0.015 * osc(u, 1, 0.25);
      ctx.scale(sc, sc);
      // shadow
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.filter = 'blur(18px)';
      const boat = (w, h) => {
        ctx.beginPath();
        ctx.moveTo(0, -h);
        ctx.bezierCurveTo(w * 1.25, -h * 0.55, w * 1.25, h * 0.55, 0, h);
        ctx.bezierCurveTo(-w * 1.25, h * 0.55, -w * 1.25, -h * 0.55, 0, -h);
        ctx.closePath();
      };
      ctx.translate(16, 24);
      boat(230, 520);
      ctx.fill();
      ctx.translate(-16, -24);
      ctx.filter = 'none';
      // crust
      boat(230, 520);
      ctx.fillStyle = radGrad(ctx, -40, -60, 40, 520, [
        [0, '#f2b864'],
        [0.6, '#d98a3a'],
        [1, '#8a4a1c'],
      ]);
      ctx.fill();
      // twisted ends
      for (const dir of [-1, 1]) {
        ctx.fillStyle = '#c47a34';
        ellipse(ctx, 0, dir * 470, 36, 70);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,220,160,0.35)';
        ellipse(ctx, -10, dir * 460, 12, 40);
        ctx.fill();
      }
      // browned speckles
      for (const c of S.crumbs) {
        const a = c.p * TAU;
        const rr = 0.78 + c.q * 0.18;
        ctx.fillStyle = rgba('#7a3a12', 0.35);
        circle(ctx, Math.cos(a) * 180 * rr, Math.sin(a) * 430 * rr, 2 + c.z * 4);
        ctx.fill();
      }
      // cheese pool
      ellipse(ctx, 0, 0, 150, 330);
      ctx.fillStyle = radGrad(ctx, 0, 0, 30, 340, [
        [0, '#fff2b0'],
        [0.7, '#f6d46a'],
        [1, '#e0a840'],
      ]);
      ctx.fill();
      ctx.save();
      ellipse(ctx, 0, 0, 150, 330);
      ctx.clip();
      // golden toasted patches drifting slowly
      for (let i = 0; i < 9; i++) {
        const a = i * 2.1;
        ctx.fillStyle = 'rgba(214,150,60,0.28)';
        ellipse(ctx, Math.cos(a) * 90 + 6 * osc(u, 1, i * 0.1), Math.sin(a * 1.3) * 250, 40, 26, a);
        ctx.fill();
      }
      // bubbles: grow, glisten, pop (each periodic)
      for (const b of S.bubbles) {
        const p = frac(b.ph + u * b.k);
        const grow = smooth(0, 0.7, p);
        const pop = p > 0.85 ? 1 - smooth(0.85, 1, p) : 1;
        const r = b.r * grow * pop;
        if (r < 0.5) continue;
        ctx.fillStyle = 'rgba(214,160,60,0.6)';
        circle(ctx, b.x, b.y + r * 0.2, r * 1.08);
        ctx.fill();
        ctx.fillStyle = radGrad(ctx, b.x - r * 0.3, b.y - r * 0.3, r * 0.1, r, [
          [0, '#fffbe0'],
          [1, '#f8d870'],
        ]);
        circle(ctx, b.x, b.y, r);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        circle(ctx, b.x - r * 0.35, b.y - r * 0.35, r * 0.22);
        ctx.fill();
        if (p > 0.85 && p < 0.97) {
          ctx.strokeStyle = rgba('#fff6c8', 0.7 * (1 - smooth(0.85, 0.97, p)));
          ctx.lineWidth = 2;
          circle(ctx, b.x, b.y, b.r * (1 + (p - 0.85) * 6));
          ctx.stroke();
        }
      }
      ctx.restore();
      // butter swirl melting around the yolk (rotating ribbon)
      withCtx(ctx, () => {
        ctx.rotate(TAU * u);
        ctx.lineCap = 'round';
        for (let pass = 0; pass < 2; pass++) {
          ctx.strokeStyle = pass ? 'rgba(255,250,215,0.85)' : 'rgba(250,220,120,0.6)';
          ctx.lineWidth = pass ? 6 : 16;
          ctx.beginPath();
          for (let i = 0; i <= 80; i++) {
            const a = (i / 80) * TAU * 1.6;
            const rr = 82 + i * 0.9 + 4 * Math.sin(a * 3);
            ctx.lineTo(Math.cos(a) * rr * 0.9, Math.sin(a) * rr * 1.2);
          }
          ctx.stroke();
        }
        // butter pat, softening corners
        const soft = 6 + 6 * pingpong(u);
        ctx.fillStyle = '#fff1a8';
        roundRect(ctx, 70, -40, 56, 46, soft);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        roundRect(ctx, 76, -34, 22, 8, 4);
        ctx.fill();
      });
      // yolk
      ctx.fillStyle = 'rgba(255,255,240,0.95)';
      ellipse(ctx, 0, 0, 92, 100);
      ctx.fill();
      ctx.fillStyle = radGrad(ctx, -14, -16, 6, 64, [
        [0, '#ffd04a'],
        [0.7, '#ff9a14'],
        [1, '#e27400'],
      ]);
      circle(ctx, 0, 4, 60);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ellipse(ctx, -22, -18, 16, 9, -0.6);
      ctx.fill();
      glow(ctx, -22 + 3 * osc(u, 1), -18, 40, '#ffffff', 0.25 + 0.15 * osc(u, 2));
    });
    // steam
    softLayer(ctx, 18, (c) => {
      for (let w = 0; w < 4; w++) {
        for (let i = 0; i < 12; i++) {
          const k = frac(i / 12 + u * 1 + w * 0.13);
          const x = 220 + w * 90 + 40 * Math.sin(TAU * (k * 1.5 + w * 0.3));
          const y = 900 - k * 760;
          c.fillStyle = rgba('#ffffff', 0.09 * Math.sin(Math.PI * k));
          circle(c, x, y, 40 + k * 60);
          c.fill();
        }
      }
    }, 'screen');
    glow(ctx, 200, 200, 600, '#ffcf8a', 0.12);
    grain(ctx, 0.05);
    vignette(ctx, 0.55);
  },
});
