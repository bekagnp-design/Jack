// Turquoise river in a mossy canyon: a small boat glides upstream, waterfall, light from above.
scene('martvili-canyon', {
  duration: 8,
  seed: 131,
  setup(rng) {
    const walls = [];
    for (let L = 0; L < 5; L++) {
      const pts = [];
      for (let i = 0; i <= 30; i++) pts.push(rng.range(-1, 1));
      walls.push(pts);
    }
    const vines = [];
    for (let i = 0; i < 14; i++) vines.push({ x: rng.range(0, W), len: rng.range(120, 420), ph: rng(), side: rng() });
    return { walls, vines, mist: seeds(60, 132), sparkle: seeds(90, 133) };
  },
  draw(ctx, t, u, S) {
    const vx = 380;
    const vy = 560;
    // sky slit and light
    vgrad(ctx, 0, vy + 40, [
      [0, '#eaf8ff'],
      [0.6, '#a8e0d8'],
      [1, '#6ab8a8'],
    ]);
    glow(ctx, 380, 120, 520, '#ffffff', 0.6);
    // canyon wall layers: far (hazy, close to center) to near (dark, wide)
    const layers = 5;
    for (let L = 0; L < layers; L++) {
      const k = L / (layers - 1);
      const gap = lerp(60, 250, Math.pow(k, 0.9));
      const top = -40;
      const jag = S.walls[L];
      const shade = mix(mix('#8acaa8', '#1e4a34', k), '#0a2018', k * 0.5);
      for (const side of [-1, 1]) {
        ctx.fillStyle = linGrad(ctx, 0, 0, 0, H, [
          [0, mix(shade, '#c8f0d8', 0.4 * (1 - k))],
          [0.5, shade],
          [1, mix(shade, '#04100a', 0.5)],
        ]);
        ctx.beginPath();
        const edge = side < 0 ? -40 : W + 40;
        ctx.moveTo(edge, top);
        for (let i = 0; i <= 30; i++) {
          const y = lerp(top, H + 40, i / 30);
          const d = (y - vy) / (H - vy);
          const g = d >= 0 ? gap * (1 + 0.6 * d) : gap * (1 - 0.45 * Math.min(1, -d * (H - vy) / vy));
          const inward = g + 24 * jag[i] * (0.5 + k) + (side < 0 ? 0 : 20);
          const sway = L === layers - 1 ? 4 * osc(u, 1, i * 0.05) : 0;
          ctx.lineTo(vx + side * inward + sway, y);
        }
        ctx.lineTo(edge, H + 40);
        ctx.closePath();
        ctx.fill();
        // moss highlights on ledges
        ctx.strokeStyle = rgba('#a8e070', 0.25 * (1 - k * 0.5));
        ctx.lineWidth = 3 + k * 4;
        ctx.beginPath();
        for (let i = 2; i < 30; i += 3) {
          const y = lerp(top, H + 40, i / 30);
          const d = (y - vy) / (H - vy);
          const g = d >= 0 ? gap * (1 + 0.6 * d) : gap * (1 - 0.45 * Math.min(1, -d * (H - vy) / vy));
          const x = vx + side * (g + 24 * jag[i] * (0.5 + k) + (side < 0 ? 0 : 20));
          ctx.moveTo(x, y);
          ctx.lineTo(x + side * 50, y + 8);
        }
        ctx.stroke();
      }
      // haze between layers
      ctx.fillStyle = rgba('#d8f4ea', 0.1 * (1 - k));
      ctx.fillRect(0, 0, W, H);
    }
    // waterfall on the right wall
    withCtx(ctx, () => {
      const fx = 560;
      const fy0 = 380;
      const fy1 = 900;
      ctx.fillStyle = 'rgba(230,250,255,0.35)';
      ctx.beginPath();
      ctx.moveTo(fx - 18, fy0);
      ctx.lineTo(fx + 18, fy0);
      ctx.lineTo(fx + 40, fy1);
      ctx.lineTo(fx - 40, fy1);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineCap = 'round';
      for (let i = 0; i < 9; i++) {
        const x = fx - 16 + i * 4;
        ctx.lineWidth = 2 + (i % 3);
        const dash = [30 + (i % 4) * 12, 22 + (i % 3) * 10];
        ctx.setLineDash(dash);
        ctx.lineDashOffset = -u * (dash[0] + dash[1]) * (8 + (i % 3));
        ctx.beginPath();
        ctx.moveTo(x, fy0);
        ctx.lineTo(x + (x - fx) * 1.2, fy1);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      glow(ctx, fx, fy1, 120, '#ffffff', 0.5 + 0.1 * osc(u, 4), 'screen');
    });
    // river surface (widening toward the viewer)
    const river = (s) => {
      const y = vy + Math.pow(s, 1.5) * (H - vy + 60);
      const cx = vx + 50 * Math.sin(s * 3) * s;
      const w = 40 + s * 420;
      return [cx, y, w];
    };
    ctx.fillStyle = linGrad(ctx, 0, vy, 0, H, [
      [0, '#9ef0e0'],
      [0.4, '#2ac0b8'],
      [1, '#06706a'],
    ]);
    ctx.beginPath();
    for (let i = 0; i <= 40; i++) {
      const [x, y, w] = river(i / 40);
      ctx.lineTo(x - w, y);
    }
    for (let i = 40; i >= 0; i--) {
      const [x, y, w] = river(i / 40);
      ctx.lineTo(x + w, y);
    }
    ctx.fill();
    // reflections of the walls
    ctx.fillStyle = 'rgba(10,60,40,0.25)';
    ctx.fillRect(0, vy, 140, H);
    ctx.fillRect(W - 140, vy, 140, H);
    // ripples flowing downstream
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(220,255,250,0.45)';
      for (let i = 0; i < 26; i++) {
        const s = frac(i / 26 + u * 2);
        const [x, y, w] = river(s);
        ctx.lineWidth = 1 + s * 3;
        ctx.beginPath();
        const off = (hash2(i, 0, 5) - 0.5) * w;
        ctx.ellipse(x + off, y, 20 + s * 90, 3 + s * 8, 0, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'lighter';
      for (const p of S.sparkle) {
        const s = frac(p.y + u * (p.i % 2 ? 1 : 2));
        const [x, y, w] = river(s);
        const a = Math.max(0, Math.sin(TAU * (u * 4 + p.p))) * 0.8;
        ctx.fillStyle = rgba('#ffffff', a * s);
        circle(ctx, x + (p.x - 0.5) * 1.6 * w, y, 1 + s * 2.5);
        ctx.fill();
      }
    });
    // boat gliding upstream: near (bottom) at u=0 -> far (vanishing) at u=1
    {
      const s = 1.25 - u * 1.28;
      if (s > 0.02) {
        const [x, y] = river(s);
        const sc = 0.15 + s * 1.4;
        const a = smooth(0.0, 0.12, s);
        withCtx(ctx, () => {
          ctx.globalAlpha = a;
          ctx.translate(x + 20 * s, y);
          ctx.scale(sc, sc);
          ctx.rotate(0.02 * osc(u, 4));
          // wake
          ctx.strokeStyle = 'rgba(230,255,250,0.6)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(-60, 8);
          ctx.lineTo(-150, 70);
          ctx.moveTo(60, 8);
          ctx.lineTo(150, 70);
          ctx.stroke();
          // hull (seen from behind)
          ctx.fillStyle = '#7a3e1e';
          ctx.beginPath();
          ctx.moveTo(-70, -10);
          ctx.quadraticCurveTo(-60, 30, 0, 34);
          ctx.quadraticCurveTo(60, 30, 70, -10);
          ctx.closePath();
          ctx.fill();
          ctx.fillStyle = '#c87a3a';
          ctx.fillRect(-70, -14, 140, 8);
          // two passengers in yellow life vests, guide with an oar
          for (const [px, c] of [[-28, '#ffcf3a'], [26, '#ff7a3a']]) {
            ctx.fillStyle = c;
            roundRect(ctx, px - 16, -56, 32, 44, 10);
            ctx.fill();
            ctx.fillStyle = '#3a2a20';
            circle(ctx, px, -66, 12);
            ctx.fill();
          }
          const oar = 0.5 * osc(u, 6);
          ctx.strokeStyle = '#4a2a14';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(40, -40);
          ctx.lineTo(40 + 90 * Math.cos(0.6 + oar), -40 + 90 * Math.sin(0.6 + oar));
          ctx.stroke();
        });
      }
    }
    // mist
    softLayer(ctx, 10, (c) => {
      for (const m of S.mist) {
        const x = frac(m.x + u * (m.i % 2 ? 1 : -1)) * (W + 200) - 100;
        const y = 560 + m.y * 380;
        c.fillStyle = rgba('#ffffff', 0.05 + 0.06 * m.z);
        circle(c, x, y, 30 + m.s * 60);
        c.fill();
      }
    });
    // hanging vines from the top edge
    withCtx(ctx, () => {
      ctx.lineCap = 'round';
      for (const v of S.vines) {
        const sway = 14 * osc(u, 1, v.ph);
        ctx.strokeStyle = '#1e4a20';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(v.x, -10);
        ctx.quadraticCurveTo(v.x + sway * 0.5, v.len * 0.5, v.x + sway, v.len);
        ctx.stroke();
        for (let i = 1; i < 10; i++) {
          const k = i / 10;
          const x = v.x + sway * k * k;
          const y = v.len * k;
          ctx.fillStyle = i % 2 ? '#3a8a3a' : '#5aaa4a';
          ellipse(ctx, x + (i % 2 ? 9 : -9), y, 10, 5, i % 2 ? 0.6 : -0.6);
          ctx.fill();
        }
      }
    });
    // god rays
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 4; i++) {
        const x = 260 + i * 70 + 20 * osc(u, 1, i * 0.25);
        ctx.fillStyle = linGrad(ctx, 0, 0, 0, 1000, [
          [0, '#ffffff', 0.12],
          [1, '#ffffff', 0],
        ]);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 30, 0);
        ctx.lineTo(x + 120, 1000);
        ctx.lineTo(x + 40, 1000);
        ctx.fill();
      }
    });
    grain(ctx, 0.05);
    vignette(ctx, 0.5, '#021008');
  },
});
