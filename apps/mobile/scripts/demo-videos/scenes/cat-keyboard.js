// A cute stylized cat lounging on a keyboard: one paw taps keys, gibberish lines appear on screen.
scene('cat-keyboard', {
  duration: 6,
  seed: 151,
  setup(rng) {
    const lines = [];
    for (let i = 0; i < 6; i++) {
      const segs = [];
      let x = 0;
      const n = rng.int(2, 5);
      for (let j = 0; j < n; j++) {
        const w = rng.range(20, 90);
        segs.push({ x, w, c: rng.pick(['#ff7ab0', '#7ad8ff', '#ffd27a', '#9aff9a', '#c8a0ff']) });
        x += w + 10;
      }
      lines.push({ segs, indent: rng.int(0, 2) });
    }
    const keys = [];
    for (let r = 0; r < 5; r++) for (let c = 0; c < 12; c++) keys.push({ r, c });
    return { lines, keys, motes: seeds(30, 152) };
  },
  draw(ctx, t, u, S) {
    const taps = 6;
    const tp = u * taps;
    const tapIdx = Math.floor(tp) % taps;
    const tf = frac(tp);
    // paw lifts then presses: down at tf ~0.55..0.75
    const pawLift = tf < 0.5 ? easeInOut(tf / 0.5) : 1 - easeInOut((tf - 0.5) / 0.25);
    const pressed = tf > 0.72 || tf < 0.05;
    const pressKey = [1 + ((tapIdx * 5) % 3), 3 + ((tapIdx * 7) % 5)];
    // cozy room
    vgrad(ctx, 0, H, [
      [0, '#2a2240'],
      [0.5, '#3a2a48'],
      [1, '#1a1424'],
    ]);
    glow(ctx, 600, 180, 520, '#ffb870', 0.35);
    // window with night sky and moon
    withCtx(ctx, () => {
      roundRect(ctx, 40, 60, 260, 300, 14);
      ctx.fillStyle = linGrad(ctx, 0, 60, 0, 360, [
        [0, '#1a2a5a'],
        [1, '#4a3a7a'],
      ]);
      ctx.fill();
      ctx.fillStyle = '#fff6d8';
      circle(ctx, 220, 140, 26);
      ctx.fill();
      glow(ctx, 220, 140, 90, '#fff6d8', 0.3);
      for (const m of S.motes.slice(0, 14)) {
        ctx.fillStyle = rgba('#ffffff', 0.4 + 0.5 * Math.max(0, osc(u, 2, m.p)));
        ctx.fillRect(50 + m.x * 240, 70 + m.y * 260, 2, 2);
      }
      ctx.strokeStyle = '#5a4a6a';
      ctx.lineWidth = 10;
      roundRect(ctx, 40, 60, 260, 300, 14);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(170, 60);
      ctx.lineTo(170, 360);
      ctx.moveTo(40, 210);
      ctx.lineTo(300, 210);
      ctx.stroke();
    });
    // lamp
    withCtx(ctx, () => {
      ctx.fillStyle = '#e8a050';
      ctx.beginPath();
      ctx.moveTo(540, 100);
      ctx.lineTo(660, 100);
      ctx.lineTo(690, 200);
      ctx.lineTo(510, 200);
      ctx.fill();
      ctx.fillStyle = '#3a2a30';
      ctx.fillRect(596, 40, 8, 60);
      glow(ctx, 600, 210, 200, '#ffd08a', 0.5);
    });
    // monitor
    withCtx(ctx, () => {
      ctx.fillStyle = '#121018';
      roundRect(ctx, 90, 400, 540, 340, 18);
      ctx.fill();
      ctx.fillStyle = '#1e1e2e';
      roundRect(ctx, 106, 416, 508, 300, 8);
      ctx.fill();
      ctx.fillStyle = '#121018';
      ctx.fillRect(330, 740, 60, 50);
      ctx.fillRect(280, 786, 160, 12);
      // gibberish lines: one new line per tap, scrolling smoothly
      ctx.save();
      ctx.beginPath();
      ctx.rect(106, 416, 508, 300);
      ctx.clip();
      const scroll = tapIdx + easeOut(clamp((tf - 0.72) / 0.2));
      for (let m = -1; m < 10; m++) {
        const j = Math.floor(scroll) - m;
        const L = S.lines[((j % 6) + 6) % 6];
        const y = 690 - (m + (1 - frac(scroll))) * 28 + 28;
        let x = 130 + L.indent * 30;
        const partial = m === -1 ? frac(scroll) : 1;
        for (const sg of L.segs) {
          ctx.fillStyle = rgba(sg.c, 0.85);
          roundRect(ctx, x + sg.x, y, sg.w * partial, 12, 6);
          ctx.fill();
        }
      }
      // caret blink
      if (frac(u * 6) < 0.5) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(130, 696, 10, 16);
      }
      ctx.restore();
      glow(ctx, 360, 560, 360, '#7ab8ff', 0.12);
    });
    // desk
    ctx.fillStyle = linGrad(ctx, 0, 800, 0, H, [
      [0, '#8a5a3a'],
      [1, '#4a2e1e'],
    ]);
    ctx.fillRect(0, 800, W, H - 800);
    // keyboard (slight perspective)
    const kb = { x: 60, y: 900, w: 500, h: 230 };
    withCtx(ctx, () => {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      roundRect(ctx, kb.x + 10, kb.y + 16, kb.w, kb.h, 18);
      ctx.fill();
      ctx.fillStyle = '#d8d8e4';
      roundRect(ctx, kb.x, kb.y, kb.w, kb.h, 18);
      ctx.fill();
      const kw = (kb.w - 30) / 12;
      const kh = (kb.h - 30) / 5;
      for (const k of S.keys) {
        const isP = pressed && k.r === pressKey[0] && k.c === pressKey[1];
        const x = kb.x + 15 + k.c * kw;
        const y = kb.y + 15 + k.r * kh + (isP ? 3 : 0);
        ctx.fillStyle = '#a8a8b8';
        roundRect(ctx, x + 2, y + 4, kw - 4, kh - 4, 6);
        ctx.fill();
        ctx.fillStyle = isP ? '#ffd27a' : '#f4f4fa';
        roundRect(ctx, x + 2, y + (isP ? 4 : 0), kw - 4, kh - 6, 6);
        ctx.fill();
        if (isP) glow(ctx, x + kw / 2, y + kh / 2, 60, '#ffd27a', 0.6);
      }
    });
    // cat: body lying across the right half of the keyboard
    const breathe = 1 + 0.015 * osc(u, 2);
    withCtx(ctx, () => {
      // tail behind, swishing
      ctx.strokeStyle = '#e88a3a';
      ctx.lineCap = 'round';
      ctx.lineWidth = 34;
      const tw = osc(u, 2);
      ctx.beginPath();
      ctx.moveTo(600, 1080);
      ctx.bezierCurveTo(700, 1060, 700 + 30 * tw, 940, 650 + 60 * tw, 880);
      ctx.stroke();
      ctx.strokeStyle = '#fff0e0';
      ctx.lineWidth = 30;
      ctx.beginPath();
      ctx.moveTo(650 + 60 * tw + 6, 878);
      ctx.lineTo(650 + 60 * tw - 4, 868);
      ctx.stroke();
      // body loaf
      ctx.translate(470, 1080);
      ctx.scale(breathe, breathe);
      ctx.fillStyle = '#f0963e';
      ellipse(ctx, 0, 0, 200, 120);
      ctx.fill();
      // stripes
      ctx.strokeStyle = '#c86a24';
      ctx.lineWidth = 12;
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(40 + i * 40, -40, 70, Math.PI * 1.2, Math.PI * 1.55);
        ctx.stroke();
      }
      // belly
      ctx.fillStyle = '#fff0e0';
      ellipse(ctx, -60, 60, 120, 50);
      ctx.fill();
    });
    // resting paw
    withCtx(ctx, () => {
      ctx.fillStyle = '#fff0e0';
      ellipse(ctx, 360, 1150, 44, 28);
      ctx.fill();
    });
    // tapping paw: arm from the body to a key
    {
      const kw = (kb.w - 30) / 12;
      const kh = (kb.h - 30) / 5;
      const tx = kb.x + 15 + pressKey[1] * kw + kw / 2;
      const ty = kb.y + 15 + pressKey[0] * kh + kh / 2;
      // ease between consecutive keys while lifted
      const prevKey = [1 + ((((tapIdx - 1) % taps) + taps) % taps * 5) % 3, 3 + ((((tapIdx - 1) % taps) + taps) % taps * 7) % 5];
      const px = kb.x + 15 + prevKey[1] * kw + kw / 2;
      const py = kb.y + 15 + prevKey[0] * kh + kh / 2;
      const mv = easeInOut(clamp(tf / 0.5));
      const x = lerp(px, tx, mv);
      const y = lerp(py, ty, mv) - 70 * pawLift;
      withCtx(ctx, () => {
        ctx.strokeStyle = '#f0963e';
        ctx.lineCap = 'round';
        ctx.lineWidth = 52;
        ctx.beginPath();
        ctx.moveTo(380, 1040);
        ctx.quadraticCurveTo((380 + x) / 2, Math.min(y, 1000) - 30, x, y);
        ctx.stroke();
        ctx.fillStyle = '#fff0e0';
        ellipse(ctx, x, y + 4, 34, 26);
        ctx.fill();
        ctx.fillStyle = '#ffa8b8';
        for (const [dx, dy] of [[-16, -6], [-5, -12], [7, -12], [17, -6]]) {
          circle(ctx, x + dx, y + dy + 4, 5);
          ctx.fill();
        }
        if (pressed) {
          ctx.strokeStyle = 'rgba(255,240,180,0.8)';
          ctx.lineWidth = 3;
          for (let i = 0; i < 5; i++) {
            const a = -Math.PI / 2 + (i - 2) * 0.45;
            const r0 = 44;
            const r1 = 44 + 20 * (tf > 0.72 ? (tf - 0.72) / 0.28 : 1);
            ctx.beginPath();
            ctx.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
            ctx.lineTo(x + Math.cos(a) * r1, y + Math.sin(a) * r1);
            ctx.stroke();
          }
        }
      });
    }
    // head
    withCtx(ctx, () => {
      const tilt = 0.08 * osc(u, 1) + 0.04 * pawLift;
      ctx.translate(560, 960);
      ctx.rotate(tilt);
      ctx.scale(breathe, breathe);
      // ears (one twitches)
      const tw = Math.max(0, Math.sin(TAU * (u * 2 - 0.1))) > 0.95 ? 0.25 : 0;
      for (const [side, rot] of [[-1, 0], [1, tw]]) {
        ctx.save();
        ctx.translate(side * 70, -70);
        ctx.rotate(side * (0.2 + rot));
        ctx.fillStyle = '#f0963e';
        ctx.beginPath();
        ctx.moveTo(-40, 20);
        ctx.lineTo(side * 6, -60);
        ctx.lineTo(40, 20);
        ctx.fill();
        ctx.fillStyle = '#ffa8b8';
        ctx.beginPath();
        ctx.moveTo(-22, 12);
        ctx.lineTo(side * 4, -36);
        ctx.lineTo(22, 12);
        ctx.fill();
        ctx.restore();
      }
      ctx.fillStyle = '#f0963e';
      ellipse(ctx, 0, 0, 120, 100);
      ctx.fill();
      // forehead stripes
      ctx.fillStyle = '#c86a24';
      for (const dx of [-24, 0, 24]) {
        roundRect(ctx, dx - 6, -96, 12, 36 - Math.abs(dx) * 0.5, 6);
        ctx.fill();
      }
      // muzzle
      ctx.fillStyle = '#fff0e0';
      ellipse(ctx, 0, 40, 64, 44);
      ctx.fill();
      // eyes: blink twice per loop, look at the paw
      const blink = 1 - smooth(0, 0.08, Math.abs(frac(u * 2) - 0.6));
      const open = 1 - blink;
      for (const side of [-1, 1]) {
        const ex = side * 46;
        ctx.fillStyle = '#2a1a10';
        ellipse(ctx, ex, -8, 22, 26 * Math.max(0.08, open));
        ctx.fill();
        if (open > 0.3) {
          ctx.fillStyle = '#6ad08a';
          ellipse(ctx, ex - 4, -4, 16, 20 * open);
          ctx.fill();
          ctx.fillStyle = '#1a1008';
          ellipse(ctx, ex - 8, -2, 6, 16 * open);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          circle(ctx, ex + 4, -16, 6);
          ctx.fill();
        }
      }
      // blush, nose, mouth, whiskers
      ctx.fillStyle = 'rgba(255,120,140,0.35)';
      ellipse(ctx, -80, 30, 18, 10);
      ctx.fill();
      ellipse(ctx, 80, 30, 18, 10);
      ctx.fill();
      ctx.fillStyle = '#ff7a90';
      ctx.beginPath();
      ctx.moveTo(-10, 22);
      ctx.lineTo(10, 22);
      ctx.lineTo(0, 34);
      ctx.fill();
      ctx.strokeStyle = '#5a3a2a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 34);
      ctx.quadraticCurveTo(-10, 48, -20, 40);
      ctx.moveTo(0, 34);
      ctx.quadraticCurveTo(10, 48, 20, 40);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 2;
      for (const side of [-1, 1])
        for (let i = 0; i < 3; i++) {
          ctx.beginPath();
          ctx.moveTo(side * 50, 40 + i * 8);
          ctx.lineTo(side * (120 + 4 * osc(u, 3)), 30 + i * 14);
          ctx.stroke();
        }
    });
    // floating hearts after each press
    for (let h = 0; h < 2; h++) {
      const k = frac(tf - 0.72 + h * 0.5);
      const x = 520 + 40 * Math.sin(TAU * (k + h * 0.3)) + h * 60;
      const y = 830 - k * 220;
      const a = Math.sin(Math.PI * k) * 0.9;
      withCtx(ctx, () => {
        ctx.translate(x, y);
        ctx.scale(0.8 + k * 0.4, 0.8 + k * 0.4);
        ctx.fillStyle = rgba('#ff6a9a', a);
        ctx.beginPath();
        ctx.moveTo(0, 12);
        ctx.bezierCurveTo(-24, -4, -12, -22, 0, -10);
        ctx.bezierCurveTo(12, -22, 24, -4, 0, 12);
        ctx.fill();
      });
    }
    grain(ctx, 0.04);
    vignette(ctx, 0.45);
  },
});
