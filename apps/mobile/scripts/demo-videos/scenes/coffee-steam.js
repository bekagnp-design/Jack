// A cup of coffee by the window: curling steam, latte heart, warm bokeh.
scene('coffee-steam', {
  duration: 8,
  seed: 41,
  setup() {
    return { bokeh: seeds(26, 9), dust: seeds(40, 10) };
  },
  draw(ctx, t, u, S) {
    // warm cafe background
    vgrad(ctx, 0, H, [
      [0, '#2a1a14'],
      [0.45, '#5a3524'],
      [0.75, '#3a2218'],
      [1, '#1d120d'],
    ]);
    // window light from the upper left
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = linGrad(ctx, 0, 0, 500, 700, [
        [0, '#ffcf8a', 0.32],
        [1, '#ffcf8a', 0],
      ]);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(380, 0);
      ctx.lineTo(720, 760);
      ctx.lineTo(0, 900);
      ctx.fill();
    });
    // bokeh
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (const b of S.bokeh) {
        const x = b.x * W + 20 * osc(u, 1, b.p);
        const y = 80 + b.y * 560 + 14 * osc(u, 1, b.q);
        const r = 14 + b.z * 46;
        const a = (0.08 + 0.1 * b.s) * (0.75 + 0.25 * osc(u, 2, b.p));
        ctx.fillStyle = radGrad(ctx, x, y, r * 0.6, r, [
          [0, b.s < 0.6 ? '#ffb45a' : '#ffe2a8', a],
          [1, '#ffb45a', 0],
        ]);
        circle(ctx, x, y, r);
        ctx.fill();
      }
    });
    // table
    ctx.fillStyle = linGrad(ctx, 0, 820, 0, H, [
      [0, '#7a4a2c'],
      [1, '#3a2214'],
    ]);
    ctx.fillRect(0, 820, W, H - 820);
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(40,20,10,0.35)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 14; i++) {
        const y = 840 + i * 32;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 20) ctx.lineTo(x, y + 6 * Math.sin(x * 0.01 + i) + 3 * Math.sin(x * 0.037 + i * 2));
        ctx.stroke();
      }
      ctx.fillStyle = linGrad(ctx, 0, 820, 0, 860, [
        [0, '#ffd6a0', 0.25],
        [1, '#ffd6a0', 0],
      ]);
      ctx.fillRect(0, 820, W, 40);
    });
    const cx = 360;
    // saucer
    withCtx(ctx, () => {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ellipse(ctx, cx + 20, 1066, 250, 60);
      ctx.fill();
      ctx.fillStyle = linGrad(ctx, 0, 990, 0, 1080, [
        [0, '#fbf6ef'],
        [1, '#cbbfb2'],
      ]);
      ellipse(ctx, cx, 1040, 240, 62);
      ctx.fill();
      ctx.fillStyle = 'rgba(150,130,115,0.35)';
      ellipse(ctx, cx, 1034, 150, 36);
      ctx.fill();
    });
    // cup body
    const top = 760;
    const rx = 170;
    const ry = 44;
    withCtx(ctx, () => {
      // handle
      ctx.strokeStyle = '#e9e1d6';
      ctx.lineWidth = 26;
      ctx.beginPath();
      ctx.ellipse(cx + 160, 860, 56, 62, 0, -1.25, 1.35);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(120,100,90,0.35)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.ellipse(cx + 160, 860, 46, 50, 0, -1.1, 1.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - rx, top);
      ctx.bezierCurveTo(cx - rx, top + 200, cx - 120, top + 270, cx, top + 272);
      ctx.bezierCurveTo(cx + 120, top + 270, cx + rx, top + 200, cx + rx, top);
      ctx.closePath();
      ctx.fillStyle = linGrad(ctx, cx - rx, 0, cx + rx, 0, [
        [0, '#d8cfc4'],
        [0.25, '#fffdf8'],
        [0.6, '#efe7dc'],
        [1, '#a89a8c'],
      ]);
      ctx.fill();
      // window reflection on porcelain
      ctx.fillStyle = 'rgba(255,255,255,0.5)';
      roundRect(ctx, cx - 120, top + 40, 16, 150, 8);
      ctx.fill();
      // rim
      ctx.fillStyle = '#f7f1e8';
      ellipse(ctx, cx, top, rx, ry);
      ctx.fill();
      // coffee
      ctx.fillStyle = radGrad(ctx, cx - 30, top + 4, 10, rx, [
        [0, '#c78a52'],
        [0.55, '#8a522c'],
        [1, '#4a2814'],
      ]);
      ellipse(ctx, cx, top + 6, rx - 14, ry - 10);
      ctx.fill();
      // latte heart, slowly turning
      ctx.translate(cx, top + 6);
      ctx.scale(1, (ry - 10) / (rx - 14));
      ctx.rotate(0.15 * osc(u, 1));
      ctx.fillStyle = 'rgba(250,232,205,0.92)';
      ctx.beginPath();
      ctx.moveTo(0, 70);
      ctx.bezierCurveTo(-110, 10, -80, -80, -10, -50);
      ctx.quadraticCurveTo(0, -42, 10, -50);
      ctx.bezierCurveTo(80, -80, 110, 10, 0, 70);
      ctx.fill();
      ctx.strokeStyle = 'rgba(160,100,60,0.5)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(0, -60);
      ctx.lineTo(0, 80);
      ctx.stroke();
    });
    // spoon on the saucer
    withCtx(ctx, () => {
      ctx.translate(cx - 170, 1050);
      ctx.rotate(-0.25);
      ctx.fillStyle = linGrad(ctx, -60, 0, 60, 0, [
        [0, '#9aa0a8'],
        [0.5, '#f0f2f5'],
        [1, '#8a9098'],
      ]);
      roundRect(ctx, -70, -5, 110, 10, 5);
      ctx.fill();
      ellipse(ctx, 52, 0, 26, 15);
      ctx.fill();
    });
    // steam: soft wisps whose shape travels upward (integer cycles per loop), fading in and out
    softLayer(ctx, 14, (c) => {
      c.lineCap = 'round';
      for (let w = 0; w < 3; w++) {
        const bx = cx - 40 + w * 40;
        let prev = null;
        for (let i = 0; i <= 48; i++) {
          const k = i / 48;
          const y = top - 4 - k * 560;
          const ph = k * (1.4 + w * 0.3) - u * 2 + w * 0.37;
          const x =
            bx +
            (8 + 55 * k) * Math.sin(TAU * ph) * (0.7 + 0.3 * Math.sin(TAU * (u + w * 0.3))) +
            22 * k * Math.sin(TAU * (k * 2.6 - u * 3 + w * 0.5)) +
            40 * k * k * (w - 1);
          if (prev) {
            const a = Math.pow(Math.sin(Math.PI * Math.min(1, k * 1.15)), 1.5) * (0.11 + 0.05 * Math.sin(TAU * (k * 2 - u * 2 + w)));
            c.strokeStyle = rgba('#fff4e8', a);
            c.lineWidth = 26 + 80 * k;
            c.beginPath();
            c.moveTo(prev[0], prev[1]);
            c.lineTo(x, y);
            c.stroke();
          }
          prev = [x, y];
        }
      }
    }, 'screen');
    // dust motes in the light beam
    for (const d of S.dust) {
      const x = d.x * 520 + 40 * osc(u, 1, d.p);
      const y = d.y * 800 + 26 * osc(u, 1, d.q) - 10 * osc(u, 2, d.p);
      ctx.fillStyle = rgba('#ffe6b8', 0.25 + 0.4 * d.z);
      circle(ctx, x, y, 1 + d.z * 1.8);
      ctx.fill();
    }
    grain(ctx, 0.06);
    vignette(ctx, 0.5);
  },
});
