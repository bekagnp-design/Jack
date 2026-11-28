// Small Web Audio building blocks shared by engine, sfx and music. Not sim code.

export const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

/** Looping white-noise buffer (xorshift, so identical on every load). */
export function makeNoiseBuffer(ctx, seconds = 2) {
  const n = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let s = 0x9e3779b9 | 0;
  for (let i = 0; i < n; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    d[i] = (s >>> 0) / 2147483648 - 1;
  }
  return buf;
}

/** Narrow pulse wave (duty 0..1) as a PeriodicWave: the "rasp" of a 2-stroke exhaust. */
export function makePulseWave(ctx, duty = 0.2, harmonics = 40) {
  const re = new Float32Array(harmonics + 1);
  const im = new Float32Array(harmonics + 1);
  for (let n = 1; n <= harmonics; n++) re[n] = ((2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty));
  return ctx.createPeriodicWave(re, im);
}

/** Soft-clip curve (k = drive). */
export function makeDriveCurve(k = 3, size = 1024) {
  const c = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    const x = (i / (size - 1)) * 2 - 1;
    c[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return c;
}

export function gainNode(ctx, v = 1) {
  const g = ctx.createGain();
  g.gain.value = v;
  return g;
}

export function filterNode(ctx, type, freq, Q = 1, gain = 0) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = Q;
  if (gain) f.gain.value = gain;
  return f;
}

export function oscNode(ctx, type, freq, wave) {
  const o = ctx.createOscillator();
  if (wave) o.setPeriodicWave(wave);
  else o.type = type;
  o.frequency.value = freq;
  return o;
}

/** Stereo panner, or a pass-through gain with a dummy .pan param on old WebKit. */
export function pannerNode(ctx) {
  if (ctx.createStereoPanner) return ctx.createStereoPanner();
  const g = ctx.createGain();
  g.pan = { value: 0, setTargetAtTime() {}, setValueAtTime() {} };
  return g;
}

/** Smoothly move an AudioParam (no clicks, cheap). */
export function glide(param, v, t, tc = 0.05) {
  param.setTargetAtTime(v, t, tc);
}

/** Attack/exponential-decay envelope on a gain param. */
export function envelope(param, t, peak, attack, decay) {
  param.cancelScheduledValues(t);
  param.setValueAtTime(0.0001, t);
  param.linearRampToValueAtTime(peak, t + attack);
  param.setTargetAtTime(0.0001, t + attack, decay / 4);
}
