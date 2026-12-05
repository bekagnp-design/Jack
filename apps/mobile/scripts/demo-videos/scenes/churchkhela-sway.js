// Strings of grape-and-walnut candy hanging from a wooden beam in the sun, swaying gently.
scene('churchkhela-sway', {
  duration: 8,
  seed: 61,
  setup(rng) {
    const palettes = [
      ['#5a1430', '#8e2448', '#c24a6e'],
      ['#7a3410', '#b0561c', '#e08a3e'],
      ['#3e1238', '#6a2460', '#9a4a8a'],
      ['#6a1a1a', '#a02e2e', '#d65a4e'],
    ];
    const strings = [];
    const n = 7;
    for (let i = 0; i < n; i++) {
      const x = 70 + (i * (W - 140)) / (n - 1) + rng.range(-12, 12);
      const len = rng.range(640, 900);
      const nuts = [];
      let s = 40;
      while (s < len) {
        const r = rng.range(19, 25);
        nuts.push({ s, r, dx: rng.range(-3, 3), rot: rng() });
        s += r * rng.range(1.25, 1.5);
      }
      strings.push({ x, len, nuts, pal: palettes[i % palettes.length], ph: rng(), amp: rng.range(0.03, 0.06), k: rng.int(1, 2) });
    }
    return { strings, bokeh: seeds(22, 62), motes: seeds(50, 63) };
  },
  draw(ctx, t, u, S) {
    // sunny market background, out of focus
    vgrad(ctx, 0, H, [
      [0, '#7ec8f0'],
      [0.35, '#bfe4e8'],
      [0.6, '#f4d9a0'],
      [1, '#c88a4a'],
    ]);
    softLayer(ctx, 14, (c) => {
      // blurred awnings and foliage
      c.fillStyle = 'rgba(70,140,70,0.55)';
      for (let i = 0; i < 6; i++) {
        circle(c, i * 140 + 40, 300 + 40 * Math.sin(i * 2), 120);
        c.fill();
      }
      c.fillStyle = 'rgba(220,90,60,0.5)';
      c.fillRect(-20, 780, 300, 80);
      c.fillStyle = 'rgba(250,200,80,0.5)';
      c.fillRect(420, 820, 320, 70);
      c.fillStyle = 'rgba(120,70,40,0.45)';
      c.fillRect(0, 980, W, 300);
    });
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (const b of S.bokeh) {
        const x = b.x * W + 15 * osc(u, 1, b.p);
        const y = b.y * H;
        const r = 16 + b.z * 40;
        ctx.fillStyle = radGrad(ctx, x, y, r * 0.5, r, [
          [0, '#fff3c8', 0.16],
          [1, '#fff3c8', 0],
        ]);
        circle(ctx, x, y, r);
        ctx.fill();
      }
    });
    // sun rays from the top right
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 5; i++) {
        const x = 300 + i * 120 + 20 * osc(u, 1, i * 0.2);
        ctx.fillStyle = linGrad(ctx, x, 0, x - 400, H, [
          [0, '#fff6d0', 0.18],
          [1, '#fff6d0', 0],
        ]);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x + 40, 0);
        ctx.lineTo(x - 340, H);
        ctx.lineTo(x - 420, H);
        ctx.fill();
      }
    });
    // beam
    ctx.fillStyle = linGrad(ctx, 0, 120, 0, 170, [
      [0, '#a8743e'],
      [0.5, '#7a4e26'],
      [1, '#4a2c14'],
    ]);
    ctx.fillRect(-10, 120, W + 20, 50);
    ctx.fillStyle = 'rgba(40,20,8,0.25)';
    for (let x = 0; x < W; x += 90) ctx.fillRect(x + 20, 132, 40, 3);
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    ctx.fillRect(0, 170, W, 16);
    // strings: swing angle grows slightly toward the tip (a bit of bend)
    const posOf = (st) => {
      const ang = st.amp * Math.sin(TAU * (u * st.k + st.ph)) + 0.015 * osc(u, 3, st.ph);
      const bend = 0.6 * ang;
      return (s) => {
        const k = s / st.len;
        const a = ang + bend * k;
        return [st.x + Math.sin(a) * s, 160 + Math.cos(a) * s, a];
      };
    };
    // soft drop shadows of all strings in one blurred layer
    softLayer(ctx, 6, (c) => {
      c.fillStyle = 'rgba(40,10,10,0.22)';
      for (const st of S.strings) {
        const pos = posOf(st);
        for (const n of st.nuts) {
          const [x, y] = pos(n.s);
          circle(c, x + 14, y + 8, n.r);
          c.fill();
        }
      }
    });
    for (const st of S.strings) {
      const pos = posOf(st);
      // twine
      ctx.strokeStyle = '#d8c49a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(st.x, 150);
      const [tx, ty] = pos(st.len + 30);
      for (let s = 0; s <= st.len + 30; s += 20) ctx.lineTo(...pos(s).slice(0, 2));
      ctx.stroke();
      ctx.fillStyle = '#c8b080';
      circle(ctx, st.x, 150, 7);
      ctx.fill();
      // candy body (thick glossy rope), then the bumps
      ctx.lineCap = 'round';
      ctx.strokeStyle = st.pal[0];
      ctx.lineWidth = 34;
      ctx.beginPath();
      for (let s = st.nuts[0].s; s <= st.nuts[st.nuts.length - 1].s; s += 12) ctx.lineTo(...pos(s).slice(0, 2));
      ctx.stroke();
      for (const n of st.nuts) {
        const [x, y] = pos(n.s);
        ctx.fillStyle = radGrad(ctx, x - n.r * 0.35 + n.dx, y - n.r * 0.3, n.r * 0.1, n.r * 1.1, [
          [0, st.pal[2]],
          [0.6, st.pal[1]],
          [1, st.pal[0]],
        ]);
        ellipse(ctx, x + n.dx, y, n.r * 1.05, n.r * 0.9, n.rot);
        ctx.fill();
        // sun glint, moving with the sway
        ctx.fillStyle = rgba('#ffffff', 0.45 + 0.25 * Math.sin(TAU * (u * st.k + st.ph) + n.s * 0.01));
        ellipse(ctx, x + n.dx - n.r * 0.35, y - n.r * 0.35, n.r * 0.28, n.r * 0.16, -0.6);
        ctx.fill();
      }
      ctx.lineCap = 'butt';
      void tx;
      void ty;
    }
    // floating dust in the light
    for (const m of S.motes) {
      const x = m.x * W + 14 * osc(u, 1, m.p) + 6 * osc(u, 2, m.q);
      const y = frac(m.y - u) * H;
      ctx.fillStyle = rgba('#fff8e0', 0.35 + 0.4 * m.z);
      circle(ctx, x, y, 1 + m.z * 2);
      ctx.fill();
    }
    grain(ctx, 0.05);
    vignette(ctx, 0.35);
  },
});
