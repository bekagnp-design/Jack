// Night match: the ball curls into the top corner, the net bulges, confetti and camera flashes.
scene('football-goal', {
  duration: 8,
  seed: 81,
  setup() {
    return { crowd: seeds(420, 82), confetti: seeds(160, 83), flashes: seeds(30, 84) };
  },
  draw(ctx, t, u, S) {
    vgrad(ctx, 0, 700, [
      [0, '#060a1e'],
      [1, '#1a2450'],
    ]);
    // floodlights
    for (const [x, y] of [[90, 90], [630, 70]]) {
      withCtx(ctx, () => {
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = linGrad(ctx, x, y, 360, 900, [
          [0, '#e8f0ff', 0.22],
          [1, '#e8f0ff', 0],
        ]);
        ctx.beginPath();
        ctx.moveTo(x - 20, y);
        ctx.lineTo(x + 20, y);
        ctx.lineTo(x < 360 ? 700 : 520, 1000);
        ctx.lineTo(x < 360 ? 200 : 20, 1000);
        ctx.fill();
      });
      ctx.fillStyle = '#c8d4ff';
      for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) ctx.fillRect(x - 28 + j * 15, y - 16 + i * 11, 12, 8);
      glow(ctx, x, y, 200, '#dfe8ff', 0.8 + 0.05 * osc(u, 4));
    }
    // stands with crowd dots, bouncing after the goal
    const goalT = 2.0;
    const cheer = t > goalT ? Math.exp(-(t - goalT) / 2.5) * (1 - smooth(6, 7.6, t)) : 0;
    ctx.fillStyle = '#121a3a';
    ctx.fillRect(0, 300, W, 330);
    for (const c of S.crowd) {
      const row = Math.floor(c.y * 12);
      const x = c.x * W;
      const y = 320 + row * 26 + 8 * cheer * Math.max(0, Math.sin(t * 14 + c.p * 9));
      const colr = ['#ff5a5a', '#ffffff', '#5aa0ff', '#ffd23a', '#c06aff'][c.i % 5];
      ctx.fillStyle = rgba(mix(colr, '#1a2450', 0.55 - row * 0.03), 1);
      circle(ctx, x, y, 6 + c.z * 2);
      ctx.fill();
    }
    // ad board strip (plain colors, no text)
    ctx.fillStyle = linGrad(ctx, 0, 0, W, 0, [
      [0, '#1aa0ff'],
      [0.5, '#7a3aff'],
      [1, '#ff3a8a'],
    ]);
    ctx.fillRect(0, 620, W, 26);
    ctx.fillStyle = rgba('#ffffff', 0.25 + 0.2 * osc(u, 4));
    ctx.fillRect(frac(u * 2) * W * 1.4 - 200, 620, 120, 26);
    // pitch with mowing stripes
    for (let i = 0; i < 12; i++) {
      const y0 = 646 + Math.pow(i / 12, 1.6) * 640;
      const y1 = 646 + Math.pow((i + 1) / 12, 1.6) * 640;
      ctx.fillStyle = i % 2 ? '#2f8f3e' : '#36a046';
      ctx.fillRect(0, y0, W, y1 - y0 + 1);
    }
    // penalty box lines
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-40, 900);
    ctx.lineTo(760, 900);
    ctx.moveTo(-40, 1120);
    ctx.lineTo(760, 1120);
    ctx.moveTo(-10, 900);
    ctx.lineTo(-60, 1290);
    ctx.stroke();
    // goal frame (posts at x 110..610, crossbar at y 470, goal line 760)
    const gl = 40;
    const gr = 680;
    const gt = 500;
    const gb = 900;
    // ball path: from bottom right to top-left corner of the goal
    const shotStart = 0.7;
    const shotEnd = goalT;
    const target = [gl + 120, gt + 90];
    let ball = null;
    let impact = 0;
    if (t >= shotStart && t < shotEnd) {
      const k = easeOut((t - shotStart) / (shotEnd - shotStart));
      const p0 = [520, 1380];
      const p1 = [820, 700];
      const x = (1 - k) * (1 - k) * p0[0] + 2 * (1 - k) * k * p1[0] + k * k * target[0];
      const y = (1 - k) * (1 - k) * p0[1] + 2 * (1 - k) * k * p1[1] + k * k * target[1];
      ball = { x, y, r: lerp(80, 28, k), spin: t * 20, a: 1 };
    } else if (t >= shotEnd) {
      const dt = t - shotEnd;
      impact = Math.exp(-dt * 2.2) * Math.cos(dt * 14);
      const fall = Math.min(dt, 1.2);
      const y = target[1] + 30 * Math.min(dt * 4, 1) + 0.5 * 500 * fall * fall;
      ball = { x: target[0] - 20 * Math.min(dt * 3, 1), y: Math.min(y, gb - 20 + 6 * Math.abs(Math.sin(dt * 6)) * Math.exp(-dt)), r: 28, spin: shotEnd * 20 + dt * 3, a: 1 - smooth(5.0, 5.8, t) };
    }
    // net (behind ball): grid with depth and bulge around impact
    const bulge = (x, y) => {
      const d = Math.hypot(x - target[0], y - target[1]);
      return impact * 50 * Math.exp(-(d * d) / (2 * 130 * 130));
    };
    withCtx(ctx, () => {
      ctx.fillStyle = 'rgba(10,20,40,0.35)';
      ctx.fillRect(gl, gt, gr - gl, gb - gt);
      ctx.strokeStyle = 'rgba(235,240,255,0.55)';
      ctx.lineWidth = 1.5;
      const sway = 2 * osc(u, 2);
      const span = gb - gt;
      for (let x = gl; x <= gr; x += 22) {
        ctx.beginPath();
        for (let y = gt; y <= gb; y += 10) {
          const b = bulge(x, y);
          ctx.lineTo(x + (x - 360) * -0.02 * b * 0.1 - b * 0.5 + sway * (y - gt) / span, y - b * 0.3);
        }
        ctx.stroke();
      }
      for (let y = gt; y <= gb; y += 22) {
        ctx.beginPath();
        for (let x = gl; x <= gr; x += 10) {
          const b = bulge(x, y);
          ctx.lineTo(x - b * 0.5 + sway * (y - gt) / span, y - b * 0.3);
        }
        ctx.stroke();
      }
    });
    // ball shadow on grass
    if (ball && ball.a > 0) {
      ctx.fillStyle = rgba('#000000', 0.25 * ball.a);
      ellipse(ctx, ball.x + 10, Math.max(ball.y + ball.r + 6, Math.min(1270, ball.y + 300 * (ball.r / 70))), ball.r * 0.9, ball.r * 0.25);
      ctx.fill();
    }
    // posts
    withCtx(ctx, () => {
      ctx.fillStyle = '#f4f6fa';
      ctx.fillRect(gl - 10, gt - 10, gr - gl + 20, 12);
      ctx.fillRect(gl - 10, gt - 10, 12, gb - gt + 10);
      ctx.fillRect(gr - 2, gt - 10, 12, gb - gt + 10);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(gl - 10, gt + 2, gr - gl + 20, 3);
    });
    // ball
    if (ball && ball.a > 0) {
      withCtx(ctx, () => {
        ctx.globalAlpha = ball.a;
        ctx.translate(ball.x, ball.y);
        ctx.fillStyle = radGrad(ctx, -ball.r * 0.3, -ball.r * 0.3, ball.r * 0.1, ball.r * 1.1, [
          [0, '#ffffff'],
          [1, '#b8c0cc'],
        ]);
        circle(ctx, 0, 0, ball.r);
        ctx.fill();
        ctx.save();
        circle(ctx, 0, 0, ball.r);
        ctx.clip();
        ctx.rotate(ball.spin);
        ctx.fillStyle = '#1d2230';
        for (let i = 0; i < 6; i++) {
          const a = (i / 5) * TAU;
          const rr = i === 5 ? 0 : ball.r * 0.75;
          const px = Math.cos(a) * rr;
          const py = Math.sin(a) * rr;
          ctx.beginPath();
          for (let j = 0; j < 5; j++) {
            const b = (j / 5) * TAU + a;
            ctx.lineTo(px + Math.cos(b) * ball.r * 0.3, py + Math.sin(b) * ball.r * 0.3);
          }
          ctx.fill();
        }
        ctx.restore();
        // motion streak
        if (t < shotEnd) {
          ctx.globalCompositeOperation = 'lighter';
          ctx.fillStyle = 'rgba(255,255,255,0.12)';
          ellipse(ctx, ball.r * 1.4, ball.r * 2.2, ball.r * 0.9, ball.r * 2.4, -0.5);
          ctx.fill();
        }
      });
    }
    // goal flash + camera flashes in the crowd
    if (t > goalT) {
      const f = Math.exp(-(t - goalT) * 4);
      ctx.fillStyle = rgba('#ffffff', 0.22 * f);
      ctx.fillRect(0, 0, W, H);
      for (const fl of S.flashes) {
        const tt = goalT + 0.2 + fl.p * 4;
        const a = Math.exp(-Math.abs(t - tt) * 12);
        if (a > 0.02) glow(ctx, fl.x * W, 320 + fl.y * 300, 30, '#ffffff', a);
      }
    }
    // confetti
    const ct = t - goalT;
    if (ct > 0) {
      for (const c of S.confetti) {
        const delay = c.s * 0.6;
        const tt = ct - delay;
        if (tt < 0) continue;
        const side = c.i % 2 ? 1 : -1;
        const x0 = side < 0 ? -20 : W + 20;
        const vx = -side * (150 + c.x * 350);
        const vy = -(500 + c.y * 500);
        const x = x0 + vx * tt * Math.exp(-tt * 0.6) + 30 * Math.sin(tt * 5 + c.p * 9);
        const y = 1100 + vy * tt + 0.5 * 600 * tt * tt * 0.9 - 120 * Math.min(tt, 1) * 0;
        const life = 1 - smooth(4.2, 5.6, ct);
        if (y > H + 30 || life <= 0) continue;
        withCtx(ctx, () => {
          ctx.translate(x, y);
          ctx.rotate(tt * (4 + c.q * 8));
          ctx.scale(1, Math.cos(tt * (6 + c.z * 6)));
          ctx.fillStyle = rgba(['#ff4a6a', '#ffd23a', '#3ad0ff', '#7aff7a', '#ffffff', '#c06aff'][c.i % 6], life);
          ctx.fillRect(-6, -3.5, 12, 7);
        });
      }
    }
    grain(ctx, 0.04);
    vignette(ctx, 0.45);
  },
});
