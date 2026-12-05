// Jazz club: a saxophonist silhouette swaying under a spotlight, neon shapes on brick, floating notes.
scene('jazz-neon', {
  duration: 8,
  seed: 101,
  setup() {
    return { haze: seeds(80, 102), notes: seeds(9, 103), bricks: seeds(200, 104) };
  },
  draw(ctx, t, u, S) {
    // brick wall
    ctx.fillStyle = '#1a0f1c';
    ctx.fillRect(0, 0, W, H);
    for (let r = 0; r < 40; r++) {
      for (let c = -1; c < 8; c++) {
        const x = c * 100 + (r % 2 ? 50 : 0);
        const y = r * 34;
        const v = hash2(r, c, 7);
        ctx.fillStyle = rgba(mix('#2a1624', '#3e1e2c', v), 1);
        ctx.fillRect(x + 2, y + 2, 96, 30);
      }
    }
    // neon: saxophone outline + notes on the wall (soft flicker)
    const flick = 0.85 + 0.15 * (loopNoise(u * 6, 3, 2) > 0.25 ? 1 : 0.3);
    const neon = (path, c, w = 6) => {
      withCtx(ctx, () => {
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.globalCompositeOperation = 'lighter';
        for (const [lw, a] of [[w * 6, 0.08], [w * 3, 0.16], [w, 0.9]]) {
          ctx.strokeStyle = rgba(c, a * flick);
          ctx.lineWidth = lw;
          path();
          ctx.stroke();
        }
        ctx.strokeStyle = rgba('#ffffff', 0.7 * flick);
        ctx.lineWidth = w * 0.35;
        path();
        ctx.stroke();
      });
    };
    // neon frame
    neon(() => roundRect(ctx, 70, 110, 580, 300, 40), '#2ad8ff', 5);
    // neon sax
    neon(() => {
      ctx.beginPath();
      ctx.moveTo(300, 150);
      ctx.lineTo(330, 175);
      ctx.bezierCurveTo(360, 200, 370, 250, 365, 320);
      ctx.bezierCurveTo(360, 370, 410, 380, 430, 340);
      ctx.lineTo(450, 300);
      ctx.moveTo(430, 300);
      ctx.lineTo(475, 300);
    }, '#ff3ab0', 7);
    // neon notes
    neon(() => {
      ctx.beginPath();
      ctx.ellipse(170, 330, 22, 16, -0.4, 0, TAU);
      ctx.moveTo(190, 325);
      ctx.lineTo(190, 210);
      ctx.lineTo(240, 230);
      ctx.moveTo(540, 300);
      ctx.ellipse(522, 300, 18, 13, -0.4, 0, TAU);
      ctx.moveTo(540, 300);
      ctx.lineTo(540, 200);
      ctx.lineTo(590, 190);
      ctx.lineTo(590, 285);
      ctx.moveTo(608, 285);
      ctx.ellipse(590, 285, 18, 13, -0.4, 0, TAU);
    }, '#ffd23a', 5);
    // stage floor
    ctx.fillStyle = linGrad(ctx, 0, 1040, 0, H, [
      [0, '#2a1410'],
      [1, '#0a0506'],
    ]);
    ctx.fillRect(0, 1040, W, H - 1040);
    // spotlight cone
    const sx = 360 + 30 * osc(u, 1);
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = linGrad(ctx, 0, 0, 0, 1100, [
        [0, '#ffe8c0', 0.05],
        [1, '#ffe8c0', 0.2],
      ]);
      ctx.beginPath();
      ctx.moveTo(sx - 40, 0);
      ctx.lineTo(sx + 40, 0);
      ctx.lineTo(sx + 260, 1100);
      ctx.lineTo(sx - 260, 1100);
      ctx.fill();
      ctx.fillStyle = radGrad(ctx, sx, 1100, 10, 280, [
        [0, '#ffe8c0', 0.45],
        [1, '#ffe8c0', 0],
      ]);
      ctx.save();
      ctx.scale(1, 0.25);
      circle(ctx, sx, 1100 / 0.25, 280);
      ctx.restore();
      ctx.fill();
    });
    // haze particles drifting in the light
    for (const h of S.haze) {
      const y = frac(h.y - u) * 1100;
      const spread = 40 + (y / 1100) * 240;
      const x = sx + (h.x - 0.5) * 2 * spread + 12 * osc(u, 2, h.p);
      ctx.fillStyle = rgba('#fff0d8', 0.2 + 0.4 * h.z);
      circle(ctx, x, y, 1 + h.z * 2);
      ctx.fill();
    }
    // musician silhouette: sways with the beat (4 sways per loop), sax raised
    const sway = 0.06 * osc(u, 4);
    const lift = 0.06 * osc(u, 2, 0.25);
    withCtx(ctx, () => {
      ctx.translate(360, 1110);
      ctx.fillStyle = '#07040a';
      // legs
      ctx.beginPath();
      ctx.moveTo(-50, 0);
      ctx.lineTo(-30, -300);
      ctx.lineTo(30, -300);
      ctx.lineTo(56, 0);
      ctx.lineTo(18, 0);
      ctx.lineTo(0, -220);
      ctx.lineTo(-14, 0);
      ctx.fill();
      ctx.translate(0, -290);
      ctx.rotate(sway);
      // torso
      ctx.beginPath();
      ctx.moveTo(-50, 0);
      ctx.bezierCurveTo(-70, -120, -60, -230, -30, -250);
      ctx.lineTo(36, -250);
      ctx.bezierCurveTo(64, -230, 70, -120, 52, 0);
      ctx.fill();
      // head in profile (facing right), tilted back with the phrase, hat
      withCtx(ctx, () => {
        ctx.translate(0, -255);
        ctx.rotate(-lift * 2);
        ctx.fillRect(-12, -14, 26, 20);
        ellipse(ctx, 2, -44, 34, 40);
        ctx.fill();
        // nose / lips toward the mouthpiece
        ctx.beginPath();
        ctx.moveTo(30, -56);
        ctx.lineTo(44, -40);
        ctx.lineTo(32, -34);
        ctx.fill();
        ellipse(ctx, 0, -78, 60, 11);
        ctx.fill();
        roundRect(ctx, -30, -126, 62, 50, 10);
        ctx.fill();
        ctx.fillStyle = rgba('#ff3ab0', 0.85);
        ctx.fillRect(-30, -88, 62, 8);
      });
      // back arm
      ctx.strokeStyle = '#07040a';
      ctx.lineCap = 'round';
      ctx.lineWidth = 24;
      ctx.beginPath();
      ctx.moveTo(-10, -225);
      ctx.quadraticCurveTo(10, -120, 70, -110);
      ctx.stroke();
      // saxophone in front of the body, brass lit by the spotlight
      withCtx(ctx, () => {
        ctx.rotate(-lift);
        const sax = () => {
          ctx.beginPath();
          ctx.moveTo(40, -290);
          ctx.quadraticCurveTo(66, -284, 74, -250);
          ctx.bezierCurveTo(80, -200, 82, -140, 80, -90);
          ctx.bezierCurveTo(78, -40, 130, -30, 140, -80);
          ctx.lineTo(150, -120);
        };
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = '#6a4210';
        ctx.lineWidth = 26;
        sax();
        ctx.stroke();
        ctx.strokeStyle = linGrad(ctx, 60, -300, 160, -40, [
          [0, '#ffe7a0'],
          [0.5, '#e0a030'],
          [1, '#ffd870'],
        ]);
        ctx.lineWidth = 18;
        sax();
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,230,0.8)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(70, -240);
        ctx.bezierCurveTo(74, -190, 76, -140, 74, -95);
        ctx.stroke();
        // bell
        ctx.fillStyle = '#e0a030';
        ctx.beginPath();
        ctx.moveTo(134, -100);
        ctx.lineTo(132, -150);
        ctx.quadraticCurveTo(152, -158, 176, -148);
        ctx.lineTo(158, -96);
        ctx.fill();
        ctx.fillStyle = '#5a3408';
        ellipse(ctx, 154, -150, 22, 7, 0.25);
        ctx.fill();
        glow(ctx, 154, -150, 60, '#ffd28a', 0.35 + 0.2 * osc(u, 4));
        // keys
        ctx.fillStyle = '#fff2c0';
        for (let i = 0; i < 5; i++) {
          circle(ctx, 86, -220 + i * 26, 4);
          ctx.fill();
        }
        // mouthpiece
        ctx.fillStyle = '#111';
        ctx.fillRect(30, -294, 14, 7);
      });
      // front arm with hands on the keys
      ctx.strokeStyle = '#07040a';
      ctx.lineWidth = 24;
      ctx.beginPath();
      ctx.moveTo(14, -230);
      ctx.quadraticCurveTo(30, -190, 80, -195);
      ctx.stroke();
      ctx.fillStyle = '#07040a';
      circle(ctx, 84, -195, 13);
      ctx.fill();
      circle(ctx, 76, -110, 13);
      ctx.fill();
      // rim light on the shoulder
      ctx.strokeStyle = 'rgba(255,220,170,0.5)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-30, -250);
      ctx.bezierCurveTo(-60, -230, -70, -120, -50, 0);
      ctx.stroke();
    });
    // notes rising from the bell
    for (const n of S.notes) {
      const k = frac(n.p + u * 1);
      const x = 525 + n.x * 130 + 40 * Math.sin(TAU * (k + n.q));
      const y = 660 - k * 520;
      const a = Math.sin(Math.PI * k);
      const c = ['#ff3ab0', '#2ad8ff', '#ffd23a'][n.i % 3];
      withCtx(ctx, () => {
        ctx.translate(x, y);
        ctx.rotate(0.3 * Math.sin(TAU * (k * 2 + n.s)));
        const s = 0.7 + n.z * 0.6;
        ctx.scale(s, s);
        ctx.globalCompositeOperation = 'lighter';
        glow(ctx, 0, -10, 40, c, 0.35 * a);
        ctx.fillStyle = rgba(c, a);
        ctx.strokeStyle = rgba(c, a);
        ctx.lineWidth = 4;
        ellipse(ctx, 0, 0, 11, 8, -0.4);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(10, -2);
        ctx.lineTo(10, -40);
        if (n.i % 2) ctx.quadraticCurveTo(24, -30, 22, -16);
        ctx.stroke();
      });
    }
    grain(ctx, 0.06);
    vignette(ctx, 0.6);
  },
});
