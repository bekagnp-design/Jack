// REALISTIC mode audio (REALISM.md 6): mode switch API, engine voices (combustion saw / electric
// sine), finite parameters over the rpm range, no node churn per frame, music hooks.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPlayerEngine, realEngineParams, realFiringHz, realCutoff, electricWhineHz, clutchSlip, REAL_MAX_RPM, REAL_IDLE_RPM,
} from '../src/audio/engine.js';
import { createAudio } from '../src/audio/index.js';
import { SFX } from '../src/audio/sfx.js';
import { createMusic } from '../src/audio/music.js';

function mockCtx() {
  const stats = { nodes: 0, osc: [] };
  const param = (v = 0) => ({
    value: v, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
    setTargetAtTime(x) { assert.ok(Number.isFinite(x), 'non-finite target ' + x); }, cancelScheduledValues() {}, setValueCurveAtTime() {},
  });
  const node = (extra = {}) => { stats.nodes++; return { connect(n) { return n; }, disconnect() {}, ...extra }; };
  const ctx = {
    currentTime: 0, sampleRate: 44100, state: 'running',
    createGain: () => node({ gain: param(1) }),
    createBiquadFilter: () => node({ type: 'lowpass', frequency: param(350), Q: param(1), gain: param(0) }),
    createOscillator: () => { const o = node({ type: 'sine', frequency: param(440), detune: param(0), start() {}, stop() {}, setPeriodicWave() { o.type = 'custom'; } }); stats.osc.push(o); return o; },
    createWaveShaper: () => node({ curve: null }),
    createStereoPanner: () => node({ pan: param(0) }),
    createDelay: () => node({ delayTime: param(0) }),
    createDynamicsCompressor: () => node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
    createBuffer: (ch, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => node({ buffer: null, loop: false, start() {}, stop() {} }),
    createPeriodicWave: () => ({}),
    destination: node(),
  };
  return { ctx, stats };
}

test('real engine params are finite over the whole rpm / speed / throttle range', () => {
  const P = {};
  for (let rpm = 0; rpm <= REAL_MAX_RPM * 1.1; rpm += 350)
    for (const thr of [0, 0.5, 1])
      for (const speed of [0, 5, 20, 40, -6]) {
        realEngineParams(P, rpm, thr, speed);
        for (const [k, v] of Object.entries(P)) assert.ok(Number.isFinite(v), `${k} @${rpm}/${thr}/${speed}`);
        assert.ok(P.cutoff >= 900 && P.cutoff <= 3200 * 1.25 + 1, 'cutoff ' + P.cutoff);
      }
  assert.ok(Math.abs(realFiringHz(2200) - 36.7) < 0.1 && Math.abs(realFiringHz(12600) - 210) < 0.1);
  assert.equal(realCutoff(REAL_IDLE_RPM), 900);
  assert.equal(realCutoff(REAL_MAX_RPM), 3200);
  assert.equal(electricWhineHz(0), 300);
  assert.equal(electricWhineHz(30), 2400);
  assert.equal(clutchSlip(3000, 20), 0);
  assert.ok(clutchSlip(9000, 3) > 0.9);
});

test('combustion voice uses a sawtooth; the electric voice and the cartoon voice never do', () => {
  const a = mockCtx();
  createPlayerEngine(a.ctx, a.ctx.destination, a.ctx.createBufferSource(), { kind: 'combustion' });
  assert.ok(a.stats.osc.some((o) => o.type === 'sine' || o.type === 'sawtooth'));
  const types = new Set(a.stats.osc.map((o) => o.type));
  assert.ok(types.has('sawtooth'));
  const b = mockCtx();
  createPlayerEngine(b.ctx, b.ctx.destination, b.ctx.createBufferSource(), { kind: 'electric' });
  for (const o of b.stats.osc) assert.equal(o.type, 'sine', 'electric voice is sine only');
  const c = mockCtx();
  createPlayerEngine(c.ctx, c.ctx.destination, c.ctx.createBufferSource());
  for (const o of c.stats.osc) assert.ok(['sine', 'triangle'].includes(o.type), 'cartoon voice unchanged');
});

test('real voices: set() over the rpm range never creates nodes (no churn) and never throws', () => {
  for (const kind of ['combustion', 'electric']) {
    const { ctx, stats } = mockCtx();
    const eng = createPlayerEngine(ctx, ctx.destination, ctx.createBufferSource(), { kind });
    const n0 = stats.nodes;
    for (let i = 0; i < 400; i++) {
      const rpm = 1500 + (i * 29) % 11500;
      eng.set(rpm, (i % 3) / 2, (i % 5) / 4, i % 7 === 0 ? 1 : 0, 0.05, i * 0.016, i % 50 === 0, (i * 0.07) % 32, REAL_MAX_RPM);
      if (i % 60 === 0) eng.beep(i * 0.016);
    }
    assert.equal(stats.nodes, n0, `${kind}: no node creation per frame`);
    eng.crackle(0, 3);
    eng.silence(0);
    eng.stop();
  }
});

test('audio.setMode: exists, normalises, is a safe no-op without Web Audio', () => {
  const a = createAudio();
  assert.equal(typeof a.setMode, 'function');
  assert.equal(a.getMode(), 'cartoon');
  assert.equal(a.setMode('realistic'), 'realistic');
  assert.equal(a.setMode('nonsense'), 'cartoon');
  a.setBody('sofa');
  a.setCamera('helmet');
  a.update({ karts: [{ speed: 10 }] }, 0);
  a.dispose();
});

test('realistic hit sounds exist and the music has the realistic hook', () => {
  assert.equal(typeof SFX.thump_real, 'function');
  assert.equal(typeof SFX.crack, 'function');
  assert.equal(typeof SFX.stone, 'function');
  const { ctx } = mockCtx();
  const m = createMusic(ctx, ctx.destination, ctx.createBuffer(1, 100, 44100));
  m.setRealistic(true);
  m.tick();
  m.setRealistic(false);
});

test('realistic one-shots run on a mock context with finite scheduling', () => {
  const { ctx } = mockCtx();
  const out = ctx.createGain();
  const buf = ctx.createBuffer(1, 64, 44100);
  for (const name of ['thump_real', 'crack', 'stone']) assert.doesNotThrow(() => SFX[name](ctx, out, buf, { vol: 0.8, pitch: 0.5 }), name);
});
