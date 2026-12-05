// A code editor types a short function, the tests run green, "it works!" bursts with confetti,
// then everything fades back to the empty editor (first frame == last frame).
// The only clip with text in the picture (it is the joke).
scene('code-works', {
  duration: 10,
  seed: 161,
  setup() {
    const code = [
      '// vote.ts',
      'export async function vote(post: Post) {',
      '  const tx = await wallet.sign({',
      "    type: 'vote',",
      '    post: post.id,',
      '  });',
      '  return chain.send(tx);',
      '}',
    ];
    const KW = new Set(['export', 'async', 'function', 'const', 'await', 'return']);
    const tokens = code.map((line) => {
      const out = [];
      const re = /(\/\/.*$)|('[^']*')|([A-Za-z_]\w*)|(\s+)|(.)/g;
      let m;
      while ((m = re.exec(line))) {
        let c = '#d8dee9';
        if (m[1]) c = '#6a7590';
        else if (m[2]) c = '#a3e08a';
        else if (m[3]) {
          if (KW.has(m[3])) c = '#c792ea';
          else if (line[re.lastIndex] === '(') c = '#82aaff';
          else if (/^[A-Z]/.test(m[3])) c = '#ffcb6b';
          else if (line.slice(re.lastIndex).startsWith(':')) c = '#f78c6c';
        } else if (m[5]) c = '#89ddff';
        out.push({ s: m[0], c });
      }
      return out;
    });
    const total = code.reduce((a, l) => a + l.length, 0);
    return { code, tokens, total, confetti: seeds(180, 162) };
  },
  draw(ctx, t, u, S) {
    const MONO = '"JetBrains Mono", "DejaVu Sans Mono", monospace';
    const SANS = '"DejaVu Sans", "Liberation Sans", sans-serif';
    const fade = 1 - smooth(9.0, 9.8, t);
    // desk glow background
    vgrad(ctx, 0, H, [
      [0, '#0b0e1a'],
      [1, '#151a30'],
    ]);
    glow(ctx, 360 + 160 * osc(u, 1), 640 + 200 * osc(u, 1, 0.25), 700, '#3a4aa0', 0.25);
    glow(ctx, 360 - 200 * osc(u, 1, 0.1), 1100, 420, '#a03a8a', 0.18);
    // slow floating specks behind the window
    for (const d of S.confetti.slice(0, 40)) {
      ctx.fillStyle = rgba('#9ab0ff', 0.15 + 0.25 * d.z);
      circle(ctx, d.x * W + 20 * osc(u, 1, d.p), frac(d.y - u) * H, 1 + d.s * 2);
      ctx.fill();
    }
    // editor window
    const ex = 30;
    const ey = 150;
    const ew = W - 60;
    const eh = 720;
    withCtx(ctx, () => {
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.filter = 'blur(20px)';
      roundRect(ctx, ex + 10, ey + 20, ew, eh, 18);
      ctx.fill();
      ctx.filter = 'none';
      ctx.fillStyle = '#1e2233';
      roundRect(ctx, ex, ey, ew, eh, 18);
      ctx.fill();
      ctx.fillStyle = '#171a28';
      roundRect(ctx, ex, ey, ew, 48, [18, 18, 0, 0]);
      ctx.fill();
      for (const [i, c] of [[0, '#ff5f57'], [1, '#febc2e'], [2, '#28c840']]) {
        ctx.fillStyle = c;
        circle(ctx, ex + 26 + i * 22, ey + 24, 7);
        ctx.fill();
      }
      // tab
      ctx.fillStyle = '#1e2233';
      roundRect(ctx, ex + 110, ey + 10, 150, 38, [10, 10, 0, 0]);
      ctx.fill();
      ctx.fillStyle = '#c8d0e8';
      ctx.font = `20px ${MONO}`;
      ctx.fillText('vote.ts', ex + 135, ey + 36);
      // sidebar
      ctx.fillStyle = '#191c2b';
      ctx.fillRect(ex, ey + 48, 54, eh - 48 - 230);
    });
    // typing: 0.4s .. 4.6s
    const typed = Math.floor(S.total * clamp((t - 0.4) / 4.2)) * (t < 9 ? 1 : 1);
    const lh = 38;
    const x0 = ex + 74;
    const y0 = ey + 100;
    let left = typed;
    let caret = [x0, y0];
    withCtx(ctx, () => {
      ctx.globalAlpha = fade;
      ctx.font = `22px ${MONO}`;
      const cw = ctx.measureText('M').width;
      S.code.forEach((line, i) => {
        const y = y0 + i * lh;
        ctx.fillStyle = '#4a5270';
        ctx.globalAlpha = 1; // line numbers stay (they are on the empty editor too)
        ctx.fillText(String(i + 1).padStart(2, ' '), ex + 12, y);
        ctx.globalAlpha = fade;
        if (left <= 0) return;
        let x = x0;
        for (const tk of S.tokens[i]) {
          if (left <= 0) break;
          const s = tk.s.slice(0, left);
          left -= s.length;
          ctx.fillStyle = tk.c;
          ctx.fillText(s, x, y);
          x += s.length * cw;
        }
        caret = [x, y];
        if (left > 0) left -= 0;
      });
    });
    // caret blinks while idle, solid while typing
    const typing = t > 0.4 && t < 4.6;
    if (typing || frac(t * 1.6) < 0.55) {
      ctx.fillStyle = '#ffcc00';
      const c = t < 0.4 || t > 9.6 || fade < 0.02 ? [x0, y0] : caret;
      ctx.fillRect(c[0] + 1, c[1] - 22, 3, 28);
    }
    // terminal panel
    const ty = ey + eh - 230;
    withCtx(ctx, () => {
      ctx.fillStyle = '#12141f';
      roundRect(ctx, ex, ty, ew, 230, [0, 0, 18, 18]);
      ctx.fill();
      ctx.fillStyle = '#2a3048';
      ctx.fillRect(ex, ty, ew, 2);
      ctx.font = `22px ${MONO}`;
      const cmd = '$ npm test';
      const shown = cmd.slice(0, Math.max(1, Math.floor(cmd.length * clamp((t - 4.9) / 0.5))));
      ctx.fillStyle = '#c8d0e8';
      ctx.fillText('$', ex + 24, ty + 46); // prompt stays
      ctx.globalAlpha = fade;
      ctx.fillText(' ' + shown.slice(2), ex + 24 + ctx.measureText('$').width, ty + 46);
      if (t > 5.5) {
        const dots = Math.floor(clamp((t - 5.5) / 0.7) * 12);
        ctx.fillStyle = '#6a7590';
        ctx.fillText('running ' + '●'.repeat(dots), ex + 24, ty + 86);
      }
      if (t > 6.3) {
        ctx.fillStyle = '#28c840';
        ctx.fillText('✓ 12 passed  ✓ 0 failed', ex + 24, ty + 126);
        // progress bar
        ctx.fillStyle = '#28c840';
        roundRect(ctx, ex + 24, ty + 150, (ew - 48) * easeOut((t - 6.3) / 0.6), 12, 6);
        ctx.fill();
      }
    });
    // "it works!" celebration from 6.5s
    const ct = t - 6.5;
    if (ct > 0) {
      const pop = ct < 0.5 ? easeOut(ct / 0.5) * (1 + 0.25 * Math.sin((ct / 0.5) * Math.PI)) : 1;
      const wob = 0.04 * Math.sin(ct * 6) * Math.exp(-ct * 0.8);
      ctx.fillStyle = rgba('#05060c', 0.5 * smooth(0, 0.3, ct) * fade);
      roundRect(ctx, ex, ey, ew, eh, 18);
      ctx.fill();
      withCtx(ctx, () => {
        ctx.globalAlpha = fade;
        ctx.translate(360, 470);
        ctx.rotate(-0.06 + wob);
        ctx.scale(pop, pop);
        glow(ctx, 0, 0, 300, '#ffcc00', 0.35 * fade);
        ctx.font = `bold 104px ${SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round';
        ctx.lineWidth = 18;
        ctx.strokeStyle = '#1a1030';
        ctx.strokeText('it works!', 0, 0);
        ctx.fillStyle = linGrad(ctx, -260, -50, 260, 50, [
          [0, '#ffe04a'],
          [0.5, '#ff8a3a'],
          [1, '#ff4a8a'],
        ]);
        ctx.fillText('it works!', 0, 0);
      });
      // party poppers (drawn cones) and confetti
      for (const side of [-1, 1]) {
        withCtx(ctx, () => {
          ctx.globalAlpha = fade * smooth(0, 0.2, ct);
          ctx.translate(360 + side * 270, 720);
          ctx.rotate(side * -0.6);
          ctx.fillStyle = linGrad(ctx, -30, 0, 30, 0, [
            [0, '#ff4a8a'],
            [1, '#ffcc00'],
          ]);
          ctx.beginPath();
          ctx.moveTo(-34, -60);
          ctx.lineTo(34, -60);
          ctx.lineTo(0, 50);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 5;
          ctx.beginPath();
          ctx.moveTo(-24, -30);
          ctx.lineTo(20, -6);
          ctx.stroke();
        });
      }
      for (const c of S.confetti) {
        const tt = ct - c.s * 0.3;
        if (tt < 0) continue;
        const side = c.i % 2 ? 1 : -1;
        const a0 = -Math.PI / 2 - side * (0.25 + c.x * 0.6);
        const v = 700 + c.y * 700;
        const drag = (1 - Math.exp(-tt * 2.2)) / 2.2;
        const x = 360 + side * 270 + Math.cos(a0) * v * drag + 30 * Math.sin(tt * 4 + c.p * 9);
        const y = 680 + Math.sin(a0) * v * drag + 160 * tt * tt;
        if (y > H + 20) continue;
        withCtx(ctx, () => {
          ctx.globalAlpha = fade;
          ctx.translate(x, y);
          ctx.rotate(tt * (3 + c.q * 8));
          ctx.scale(1, Math.cos(tt * (5 + c.z * 6)));
          ctx.fillStyle = ['#ff4a6a', '#ffd23a', '#3ad0ff', '#7aff7a', '#ffffff', '#c06aff'][c.i % 6];
          if (c.i % 3 === 0) {
            circle(ctx, 0, 0, 5);
            ctx.fill();
          } else ctx.fillRect(-7, -4, 14, 8);
        });
      }
    }
    grain(ctx, 0.04);
    vignette(ctx, 0.4);
  },
});
