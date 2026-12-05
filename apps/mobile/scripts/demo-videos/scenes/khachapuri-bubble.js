// Boat-shaped cheese bread seen from above: bubbling cheese, glossy yolk, butter swirl, steam, and a torn-off piece
// of crust dipped in and pulled up with long cheese strings (the hook of the clip).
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
    // cheese pull: a torn piece of crust comes in, dips into the cheese, lifts with stretching strings that snap
    withCtx(ctx, () => {
      const dip = [402, 585];
      const seg = (a, b) => clamp((u - a) / (b - a));
      let x;
      let y;
      let sc = 1;
      if (u < 0.15) {
        const k = easeInOut(seg(0, 0.15));
        x = lerp(820, 470, k);
        y = lerp(120, 470, k);
      } else if (u < 0.25) {
        const k = easeInOut(seg(0.15, 0.25));
        x = lerp(470, dip[0] + 18, k);
        y = lerp(470, dip[1] - 20, k);
        sc = lerp(1, 0.9, k);
      } else if (u < 0.75) {
        const k = easeInOut(seg(0.25, 0.75));
        x = lerp(dip[0] + 18, 520, k);
        y = lerp(dip[1] - 20, 230, k);
        sc = lerp(0.9, 1.08, k);
      } else {
        const k = easeIn(seg(0.75, 1));
        x = lerp(520, 860, k);
        y = lerp(230, 40, k);
        sc = 1.08;
      }
      // the dent the piece leaves in the cheese, filling back in
      const dent = u < 0.2 ? 0 : u < 0.3 ? smooth(0.2, 0.3, u) : 1 - smooth(0.5, 0.95, u);
      if (dent > 0) {
        ctx.fillStyle = rgba('#d9a443', 0.55 * dent);
        ellipse(ctx, dip[0], dip[1], 34 * dent, 22 * dent, 0.3);
        ctx.fill();
      }
      // strings: from the dent to the underside of the piece; thinner as they stretch, then they snap and drop
      const stretch = u >= 0.25 && u < 0.86 ? 1 : 0;
      if (stretch) {
        const snap = smooth(0.66, 0.74, u);
        const fall = smooth(0.7, 0.86, u);
        const bottom = [x - 6 * sc, y + 44 * sc];
        const len = Math.hypot(bottom[0] - dip[0], bottom[1] - dip[1]);
        for (let i = 0; i < 4; i++) {
          const off = (i - 1.5) * 15;
          const w = Math.max(1.2, (22 - i * 3) * (1 - clamp(len / 420)) + 3);
          // a snapped string: its lower half falls back into the cheese, its upper half curls under the piece
          const midY = lerp((dip[1] + bottom[1]) / 2, dip[1] + 10, fall);
          ctx.strokeStyle = linGrad(ctx, 0, bottom[1], 0, dip[1], [
            [0, '#fff3b8', 1 - snap * 0.6],
            [1, '#f2c75a', 1 - fall],
          ]);
          ctx.lineWidth = w * (1 - 0.5 * snap);
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(dip[0] + off, dip[1]);
          const sag = 30 + 50 * (i % 2) + 40 * osc(u, 2, i * 0.2) * 0.3;
          if (snap < 0.5) {
            ctx.quadraticCurveTo((dip[0] + bottom[0]) / 2 + off + sag * 0.4, midY + sag * 0.2, bottom[0] + off * 0.6, bottom[1]);
          } else {
            ctx.quadraticCurveTo(dip[0] + off + 10, midY - 20, dip[0] + off + 18, lerp(midY - 60, dip[1], fall));
          }
          ctx.stroke();
        }
        // the cheese hanging under the piece
        if (snap > 0.3) {
          ctx.fillStyle = rgba('#f7d36a', 0.9);
          for (let i = 0; i < 3; i++) {
            const dx = (i - 1) * 16 * sc;
            const dl = (24 + i * 10) * (1 - fall * 0.4) * sc;
            ellipse(ctx, bottom[0] + dx, bottom[1] + dl * 0.5, 7 * sc, dl * 0.6);
            ctx.fill();
          }
        }
      }
      // the piece of crust itself
      withCtx(ctx, () => {
        ctx.translate(x, y);
        ctx.rotate(-0.5 + 0.25 * seg(0.25, 0.75));
        ctx.scale(sc * 1.25, sc * 0.85);
        ctx.fillStyle = 'rgba(0,0,0,0.35)';
        ctx.filter = 'blur(10px)';
        ellipse(ctx, 18, 30, 70, 50);
        ctx.fill();
        ctx.filter = 'none';
        ctx.beginPath();
        ctx.moveTo(-62, -18);
        ctx.bezierCurveTo(-58, -58, 40, -66, 66, -30);
        ctx.bezierCurveTo(80, -2, 58, 40, 30, 46);
        ctx.lineTo(18, 34);
        ctx.lineTo(4, 50);
        ctx.lineTo(-12, 36);
        ctx.lineTo(-30, 48);
        ctx.bezierCurveTo(-60, 30, -70, 8, -62, -18);
        ctx.closePath();
        ctx.fillStyle = radGrad(ctx, -10, -30, 10, 90, [
          [0, '#f6c272'],
          [0.6, '#d98a3a'],
          [1, '#8a4a1c'],
        ]);
        ctx.fill();
        // soft torn crumb along the edge, coated in cheese after the dip
        ctx.fillStyle = u > 0.22 && u < 0.98 ? '#fbe08a' : '#f3dcb0';
        ctx.beginPath();
        ctx.moveTo(-36, 40);
        ctx.lineTo(-12, 30);
        ctx.lineTo(4, 44);
        ctx.lineTo(18, 28);
        ctx.lineTo(32, 40);
        ctx.quadraticCurveTo(0, 62, -36, 40);
        ctx.fill();
        // baked crust: darker blisters and a few sesame-like flour specks, so it reads as bread (not a shell)
        ctx.fillStyle = 'rgba(120,58,20,0.55)';
        for (const [bx, by, br] of [[-30, -20, 9], [6, -40, 7], [34, -22, 10], [-4, -8, 6], [46, 4, 6]]) {
          ellipse(ctx, bx, by, br * 1.3, br, 0.4);
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(255,240,210,0.7)';
        for (const [bx, by] of [[-44, -6], [-16, -46], [20, -50], [56, -14], [16, -12]]) {
          ellipse(ctx, bx, by, 3, 2, 0.5);
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(255,230,180,0.45)';
        ellipse(ctx, -14, -34, 30, 8, -0.2);
        ctx.fill();
      });
    });
    // steam
    softLayer(ctx, 18, (c) => {
      for (let w = 0; w < 4; w++) {
        for (let i = 0; i < 12; i++) {
          const k = frac(i / 12 + u * 1 + w * 0.13);
          const x = 220 + w * 90 + 40 * Math.sin(TAU * (k * 1.5 + w * 0.3));
          const y = 900 - k * 760;
          c.fillStyle = rgba('#ffffff', 0.13 * Math.sin(Math.PI * k));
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
