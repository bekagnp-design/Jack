// A watercolor of old-town carved wooden balconies painting itself stroke by stroke, then fading
// back to blank paper so the loop restarts on the same frame.
scene('balcony-watercolor', {
  duration: 10,
  seed: 111,
  setup(rng) {
    // paper texture (low-res fbm, scaled up)
    const paper = document.createElement('canvas');
    paper.width = 360;
    paper.height = 640;
    const pg = paper.getContext('2d');
    const img = pg.createImageData(360, 640);
    for (let y = 0; y < 640; y++)
      for (let x = 0; x < 360; x++) {
        const n = fbm2(x * 0.06, y * 0.06, 3, 4) * 0.7 + noise2(x * 0.5, y * 0.5, 4) * 0.3;
        const o = (y * 360 + x) * 4;
        img.data[o] = 244 - n * 18;
        img.data[o + 1] = 236 - n * 18;
        img.data[o + 2] = 220 - n * 20;
        img.data[o + 3] = 255;
      }
    pg.putImageData(img, 0, 0);

    const wob = (pts, amt) => {
      const out = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 18));
        for (let k = 0; k < n; k++) out.push([lerp(a[0], b[0], k / n) + rng.range(-amt, amt), lerp(a[1], b[1], k / n) + rng.range(-amt, amt)]);
      }
      return out;
    };
    const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
    const strokes = [];
    let clock = 0.5;
    const wash = (pts, color, dir = 'h', dur = 0.32, alpha = 0.55) => {
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      const bb = [Math.min(...xs) - 12, Math.min(...ys) - 12, Math.max(...xs) + 12, Math.max(...ys) + 12];
      const c = document.createElement('canvas');
      c.width = Math.ceil(bb[2] - bb[0]);
      c.height = Math.ceil(bb[3] - bb[1]);
      const g = c.getContext('2d');
      g.translate(-bb[0], -bb[1]);
      for (let layer = 0; layer < 3; layer++) {
        const p = wob(pts, 4 + layer * 2);
        g.beginPath();
        smoothPath(g, p, true);
        g.fillStyle = rgba(color, alpha * 0.5);
        g.fill();
        if (layer === 0) {
          g.strokeStyle = rgba(mix(color, '#2a1a10', 0.35), 0.35);
          g.lineWidth = 2;
          g.stroke();
        }
      }
      // pigment blooms
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 4; i++) {
        const x = rng.range(bb[0], bb[2]);
        const y = rng.range(bb[1], bb[3]);
        g.fillStyle = radGrad(g, x, y, 2, 40, [
          [0, '#000000', 0.25],
          [1, '#000000', 0],
        ]);
        g.fillRect(x - 40, y - 40, 80, 80);
      }
      strokes.push({ kind: 'wash', c, bb, dir, t0: clock, dur });
      clock += dur * 0.8;
    };
    const line = (pts, dur = 0.25, width = 2.5, color = '#3a2414') => {
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      strokes.push({ kind: 'line', pts: wob(pts, 1.2).slice(0, -1).concat([pts[pts.length - 1]]), len: len * 1.1, t0: clock, dur, width, color });
      clock += dur * 0.7;
    };

    // sky and side houses
    wash([[-20, -20], [740, -20], [740, 330], [-20, 400]], '#8fb8e0', 'h', 0.45, 0.6);
    wash(rect(-20, 180, 132, 1000), '#e0b070', 'v', 0.35);
    wash(rect(608, 140, 132, 1040), '#e89a8a', 'v', 0.35);
    // main house wall + roof
    wash(rect(110, 250, 500, 900), '#f0dcb0', 'v', 0.5, 0.5);
    wash([[90, 260], [360, 150], [630, 260], [620, 290], [100, 290]], '#b5543a', 'h', 0.35, 0.7);
    // windows
    for (const [x, y] of [[170, 330], [330, 330], [490, 330]]) wash([[x, y + 30], [x + 30, y], [x + 60, y + 30], [x + 60, y + 120], [x, y + 120]], '#5a7a9a', 'v', 0.18, 0.7);
    // big carved balcony: floor, lattice band, posts, roof
    wash(rect(90, 520, 540, 300), '#9a6a40', 'h', 0.4, 0.45);
    wash(rect(90, 700, 540, 26), '#6a3e20', 'h', 0.22, 0.75);
    wash(rect(100, 530, 520, 50), '#3a8a8a', 'h', 0.3, 0.7);
    for (let i = 0; i < 7; i++) wash(rect(108 + i * 85, 580, 16, 120), '#6a3e20', 'v', 0.1, 0.8);
    wash(rect(100, 640, 520, 60), '#3a8a8a', 'h', 0.28, 0.55);
    // lower floor
    for (const [x, y] of [[170, 820], [440, 820]]) wash(rect(x, y, 110, 180), '#4a6a8a', 'v', 0.18, 0.7);
    wash(rect(290, 860, 110, 220), '#7a4a2a', 'v', 0.2, 0.8);
    // vine and flowers
    wash([[600, 1180], [640, 900], [610, 700], [660, 560], [700, 600], [690, 900], [680, 1180]], '#5a9a4a', 'v', 0.35, 0.6);
    for (const [x, y] of [[150, 690], [250, 690], [470, 690], [560, 690]]) wash([[x - 18, y - 30], [x + 18, y - 30], [x + 22, y], [x - 22, y]], '#d04a4a', 'h', 0.08, 0.8);
    // street shadow
    wash([[-20, 1080], [740, 1040], [740, 1300], [-20, 1300]], '#7a7aa0', 'h', 0.4, 0.45);
    // ink details
    clock = Math.max(clock, 5.6);
    line([[90, 520], [630, 520]]);
    line([[90, 726], [630, 726]]);
    for (let i = 0; i < 7; i++) line([[116 + i * 85, 580], [116 + i * 85, 700]], 0.08, 2);
    for (let i = 0; i < 26; i++) {
      const x = 104 + i * 20;
      if (i % 2) line([[x, 540], [x + 10, 570], [x + 20, 540]], 0.04, 1.6);
    }
    line([[90, 260], [360, 150], [630, 260]], 0.3);
    line([[110, 290], [110, 1080]], 0.2);
    line([[610, 290], [610, 1080]], 0.2);
    return { paper, strokes, end: Math.max(...strokes.map((s) => s.t0 + s.dur)) };
  },
  draw(ctx, t, u, S) {
    ctx.drawImage(S.paper, 0, 0, W, H);
    // dappled window light drifting slowly over the paper (keeps the still moments alive)
    glow(ctx, 360 + 260 * osc(u, 1), 520 + 220 * osc(u, 1, 0.25), 620, '#fff2d0', 0.1);
    glow(ctx, 360 - 220 * osc(u, 1, 0.4), 980, 380, '#ffe0b0', 0.07);
    const fade = 1 - smooth(8.7, 9.85, t);
    let brush = null;
    let lastEnd = null;
    withCtx(ctx, () => {
      ctx.globalAlpha = fade;
      ctx.globalCompositeOperation = 'multiply';
      for (const s of S.strokes) {
        const p = clamp((t - s.t0) / s.dur);
        if (p <= 0) continue;
        if (s.kind === 'wash') {
          const [x0, y0, x1, y1] = s.bb;
          const w = x1 - x0;
          const h = y1 - y0;
          if (p >= 1) {
            ctx.drawImage(s.c, x0, y0);
            lastEnd = s.dir === 'h' ? [x1, (y0 + y1) / 2] : [(x0 + x1) / 2, y1];
            continue;
          }
          const e = easeInOut(p);
          ctx.save();
          ctx.beginPath();
          if (s.dir === 'h') {
            const fx = x0 + w * e;
            ctx.moveTo(x0, y0);
            for (let y = y0; y <= y1; y += 16) ctx.lineTo(fx + 14 * Math.sin(y * 0.07 + s.t0 * 9), y);
            ctx.lineTo(x0, y1);
            brush = [fx, lerp(y0, y1, 0.5 + 0.4 * Math.sin(p * TAU * 2))];
          } else {
            const fy = y0 + h * e;
            ctx.moveTo(x0, y0);
            ctx.lineTo(x1, y0);
            for (let x = x1; x >= x0; x -= 16) ctx.lineTo(x, fy + 14 * Math.sin(x * 0.07 + s.t0 * 9));
            brush = [lerp(x0, x1, 0.5 + 0.4 * Math.sin(p * TAU * 2)), fy];
          }
          ctx.closePath();
          ctx.clip();
          ctx.drawImage(s.c, x0, y0);
          ctx.restore();
        } else {
          ctx.globalCompositeOperation = 'source-over';
          ctx.strokeStyle = rgba(s.color, 0.85);
          ctx.lineWidth = s.width;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          ctx.setLineDash([s.len * easeInOut(p), s.len * 2]);
          ctx.beginPath();
          smoothPath(ctx, s.pts);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalCompositeOperation = 'multiply';
          if (p >= 1) lastEnd = s.pts[s.pts.length - 1];
          if (p < 1) {
            // pen tip follows the line end
            let acc = s.len * easeInOut(p) / 1.1;
            let tip = s.pts[0];
            for (let i = 1; i < s.pts.length; i++) {
              const d = Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]);
              if (acc <= d) {
                tip = [lerp(s.pts[i - 1][0], s.pts[i][0], acc / d), lerp(s.pts[i - 1][1], s.pts[i][1], acc / d)];
                break;
              }
              acc -= d;
              tip = s.pts[i];
            }
            brush = tip;
          }
        }
      }
    });
    // the brush: enters from the corner, follows the active stroke, leaves before the fade
    const rest = [W + 140, H + 200];
    let bp = brush;
    if (!bp) {
      // between strokes or outside the painting window: glide toward/away from the rest point
      const first = S.strokes[0];
      const k = t < first.t0 ? 1 - smooth(0, first.t0, t) : smooth(S.end, S.end + 0.8, t);
      const anchor = t < first.t0 ? [first.bb[0], (first.bb[1] + first.bb[3]) / 2] : lastEnd || [360, 640];
      bp = [lerp(anchor[0], rest[0], k), lerp(anchor[1], rest[1], k)];
    }
    withCtx(ctx, () => {
      ctx.translate(bp[0], bp[1]);
      ctx.rotate(-0.6 + 0.08 * Math.sin(t * 6));
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.filter = 'blur(6px)';
      roundRect(ctx, 20, 6, 22, 380, 11);
      ctx.fill();
      ctx.filter = 'none';
      // bristles
      ctx.fillStyle = '#3a2a24';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(-12, 30, -9, 60);
      ctx.lineTo(9, 60);
      ctx.quadraticCurveTo(12, 30, 0, 0);
      ctx.fill();
      // ferrule
      ctx.fillStyle = linGrad(ctx, -10, 0, 10, 0, [
        [0, '#8a8a90'],
        [0.5, '#e8e8f0'],
        [1, '#7a7a80'],
      ]);
      ctx.fillRect(-10, 58, 20, 60);
      // handle
      ctx.fillStyle = linGrad(ctx, -9, 0, 9, 0, [
        [0, '#a83a2a'],
        [0.5, '#e86a4a'],
        [1, '#8a2a1a'],
      ]);
      roundRect(ctx, -9, 116, 18, 300, 9);
      ctx.fill();
    });
    grain(ctx, 0.04);
    vignette(ctx, 0.2, '#5a4030');
  },
});
