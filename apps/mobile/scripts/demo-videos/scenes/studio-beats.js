// Music visualizer: spinning record, radial spectrum and equalizer bars on a 120 BPM beat.
scene('studio-beats', {
  duration: 8,
  seed: 91,
  setup() {
    return { sparks: seeds(120, 92), blobs: seeds(5, 93) };
  },
  draw(ctx, t, u, S) {
    // 16 beats per loop (120 BPM over 8 s); kick on every beat, snare on 2 and 4
    const beats = 16;
    const bp = u * beats;
    const beatPhase = frac(bp);
    const kick = Math.exp(-beatPhase * 7);
    const snare = Math.floor(bp) % 2 ? Math.exp(-beatPhase * 10) : 0;
    vgrad(ctx, 0, H, [
      [0, '#12052a'],
      [0.5, '#220a44'],
      [1, '#07021a'],
    ]);
    // moving color blobs
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      const cols = ['#ff2a8a', '#2ad8ff', '#8a3aff', '#ff8a2a', '#2aff9a'];
      for (const b of S.blobs) {
        const x = W / 2 + 260 * Math.sin(TAU * (u + b.p));
        const y = H / 2 + 420 * Math.sin(TAU * (u * 2 + b.q) * 0.5 + b.x * 3);
        glow(ctx, x, y, 380 + 60 * kick, cols[b.i], 0.22);
      }
    });
    const spec = (i, n) => {
      const f = i / n;
      const bass = Math.exp(-f * 6) * (0.4 + 0.6 * kick);
      const mid = 0.35 * (0.5 + 0.5 * Math.sin(TAU * (f * 5 + u * 4))) * (0.5 + 0.5 * snare);
      const hi = 0.25 * loopNoise(u * 4 + f, i, 1.5);
      return clamp(bass + mid + hi + 0.08);
    };
    const cx = W / 2;
    const cy = 560;
    // radial spectrum
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      const n = 96;
      ctx.lineCap = 'round';
      for (let i = 0; i < n; i++) {
        const sym = i < n / 2 ? i : n - 1 - i;
        const v = spec(sym, n / 2);
        const a = (i / n) * TAU - Math.PI / 2 + TAU * u;
        const r0 = 200 + 10 * kick;
        const r1 = r0 + 20 + v * 170;
        ctx.strokeStyle = rgba(mix('#2ad8ff', '#ff2a8a', i / n), 0.85);
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        ctx.stroke();
      }
    });
    glow(ctx, cx, cy, 380, '#8a3aff', 0.25 + 0.3 * kick);
    // record
    withCtx(ctx, () => {
      ctx.translate(cx, cy);
      const s = 1 + 0.04 * kick;
      ctx.scale(s, s);
      ctx.rotate(TAU * u * 4);
      ctx.fillStyle = '#0c0c12';
      circle(ctx, 0, 0, 185);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let r = 70; r < 182; r += 5) {
        circle(ctx, 0, 0, r);
        ctx.stroke();
      }
      // sheen
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 182, -0.4, 0.2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 182, Math.PI - 0.4, Math.PI + 0.2);
      ctx.fill();
      // label
      ctx.fillStyle = linGrad(ctx, -64, -64, 64, 64, [
        [0, '#ff2a8a'],
        [1, '#ff8a2a'],
      ]);
      circle(ctx, 0, 0, 64);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.beginPath();
      ctx.arc(0, 0, 44, -0.6, 0.6);
      ctx.arc(0, 0, 34, 0.6, -0.6, true);
      ctx.fill();
      ctx.fillStyle = '#0c0c12';
      circle(ctx, 0, 0, 8);
      ctx.fill();
    });
    // sparks thrown out on beats
    withCtx(ctx, () => {
      ctx.globalCompositeOperation = 'lighter';
      for (const p of S.sparks) {
        const born = Math.floor(p.p * beats);
        const age = frac(bp - born) ;
        const life = age * 2;
        if (life > 1) continue;
        const a = p.x * TAU;
        const r = 220 + easeOut(life) * (260 + p.z * 200);
        ctx.fillStyle = rgba(p.q < 0.5 ? '#2ad8ff' : '#ff6ad8', (1 - life) * 0.9);
        circle(ctx, cx + Math.cos(a) * r, cy + Math.sin(a) * r, 2 + p.s * 3);
        ctx.fill();
      }
    });
    // bottom equalizer with reflection
    const n = 24;
    const bw = (W - 80) / n;
    for (let i = 0; i < n; i++) {
      const v = spec(i, n);
      const h = 40 + v * 260;
      const x = 40 + i * bw;
      const base = 1060;
      ctx.fillStyle = linGrad(ctx, 0, base - h, 0, base, [
        [0, '#ff2a8a'],
        [1, '#8a3aff'],
      ]);
      roundRect(ctx, x + 3, base - h, bw - 6, h, 6);
      ctx.fill();
      ctx.fillStyle = linGrad(ctx, 0, base + 8, 0, base + 8 + h * 0.6, [
        [0, '#8a3aff', 0.35],
        [1, '#8a3aff', 0],
      ]);
      roundRect(ctx, x + 3, base + 8, bw - 6, h * 0.6, 6);
      ctx.fill();
      // peak caps
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(x + 3, base - h - 12 - 10 * kick, bw - 6, 4);
    }
    // scanline floor
    withCtx(ctx, () => {
      ctx.strokeStyle = 'rgba(42,216,255,0.18)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 10; i++) {
        const y = 1100 + Math.pow(frac(i / 10 + u * 2), 2) * 200;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
    });
    grain(ctx, 0.04);
    vignette(ctx, 0.5);
  },
});
