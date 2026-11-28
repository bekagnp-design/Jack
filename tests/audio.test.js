// Audio: pure data/logic checks plus a recording mock AudioContext (Node has no Web Audio).
// The real spectrum / loudness check runs in a browser: dev/audio.html?check=1 (src/audio/check.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { SONGS, compileSong, parseBar, parseChord, parseNote, createMusic } from '../src/audio/music.js';
import { SFX, HERO_VOICE, VOICE_KINDS, STINGER_KINDS } from '../src/audio/sfx.js';
import { createPlayerEngine, createBotEngine, engineHz, engineLevel, ENGINE_MAX_CUTOFF, IDLE_RPM, MAX_RPM } from '../src/audio/engine.js';
import { createAudio, skillKind } from '../src/audio/index.js';
import { loadSettings, saveSettings, DEFAULT_SETTINGS } from '../src/audio/settings.js';
import { HERO_IDS, SKILLS } from '../src/sim/skills.js';

// ---------------------------------------------------------------- mock Web Audio
function mockCtx() {
  const created = { osc: [], filters: [] };
  const param = (v = 0) => ({
    value: v,
    setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime(x) { assert.ok(x > 0, 'exp ramp to <= 0'); },
    setTargetAtTime(x) { assert.ok(Number.isFinite(x), 'non-finite target'); }, cancelScheduledValues() {}, setValueCurveAtTime() {},
  });
  const node = (extra = {}) => ({ connect(n) { return n; }, disconnect() {}, ...extra });
  const ctx = {
    currentTime: 0, sampleRate: 44100, state: 'running',
    createGain: () => node({ gain: param(1) }),
    createBiquadFilter: () => { const f = node({ type: 'lowpass', frequency: param(350), Q: param(1), gain: param(0) }); created.filters.push(f); return f; },
    createOscillator: () => {
      const o = node({ type: 'sine', frequency: param(440), detune: param(0), start() {}, stop() {}, setPeriodicWave() { o.type = 'custom'; } });
      created.osc.push(o);
      return o;
    },
    createWaveShaper: () => node({ curve: null, oversample: 'none' }),
    createStereoPanner: () => node({ pan: param(0) }),
    createDelay: () => node({ delayTime: param(0) }),
    createDynamicsCompressor: () => node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }),
    createBuffer: (ch, n) => ({ getChannelData: () => new Float32Array(n) }),
    createBufferSource: () => node({ buffer: null, loop: false, start() {}, stop() {} }),
    createPeriodicWave: () => ({}),
    destination: node(),
  };
  return { ctx, created };
}

// ---------------------------------------------------------------- engine: no buzz by construction
test('engine voices use only rounded waveforms and a low cutoff', () => {
  const { ctx, created } = mockCtx();
  const noise = ctx.createBufferSource();
  const eng = createPlayerEngine(ctx, ctx.destination, noise);
  const bot = createBotEngine(ctx, ctx.destination);
  for (const o of created.osc) assert.ok(['sine', 'triangle'].includes(o.type), `engine uses ${o.type}`);
  for (let rpm = 1500; rpm <= MAX_RPM * 1.1; rpm += 700)
    for (const thr of [0, 0.5, 1]) {
      eng.set(rpm, thr, 1, 1, 0.1, 0, false);
      bot.set(rpm, thr, 0.05, 0, 1, 0);
    }
  assert.ok(ENGINE_MAX_CUTOFF <= 1200);
  assert.ok(engineHz(MAX_RPM) < 250 && engineHz(IDLE_RPM) > 40);
  eng.crackle(0, 4);
  eng.beep(0);
  eng.stop();
  bot.stop();
});

test('engine is near-silent standing without gas and gets louder with gas', () => {
  const idle = engineLevel({ speed: 0, throttle: 0, rpm: IDLE_RPM });
  const full = engineLevel({ speed: 30, throttle: 1, rpm: MAX_RPM, boost: 1 });
  assert.ok(idle < full / 10, `idle ${idle} vs full ${full}`);
  assert.ok(engineLevel({ speed: 0, throttle: 1, rpm: 6000 }) > idle * 3);
  assert.ok(full < 0.15);
});

// ---------------------------------------------------------------- music data
test('notation parsers', () => {
  assert.equal(parseNote('A4'), 69);
  assert.equal(parseNote('Eb5'), 75);
  assert.equal(parseNote('F#5'), 78);
  assert.deepEqual(parseChord('Am'), { bass: 45, tones: [60, 64, 69] });
  assert.equal(parseChord('Cmaj7').tones.length, 4);
  const bar = parseBar('C5 - - . E5 . . . G5 - - - . . . .');
  assert.deepEqual(bar.map((e) => [e.s, e.v, e.len]), [[0, 72, 3], [4, 76, 1], [8, 79, 4]]);
  assert.throws(() => parseBar('C5 - -'));
});

test('three race loops + menu: tempo, length, distinct melodies', () => {
  for (const name of ['lake', 'moon', 'city']) {
    const s = SONGS[name];
    assert.ok(s.bpm >= 120 && s.bpm <= 140, `${name} bpm`);
    const bars = compileSong(s);
    assert.ok(bars.length >= 32 && bars.length <= 64, `${name} has ${bars.length} bars`);
    assert.ok(bars.filter((b) => b.mel).length >= 24, `${name} melody coverage`);
    assert.ok(bars.every((b) => b.chord && b.drums), name);
    assert.ok(new Set(s.form.map((f) => f.p + (f.arp || '') + (f.dbl || ''))).size >= 4, `${name} has variation`);
  }
  assert.ok(compileSong(SONGS.menu).length >= 16);
  const hook = (n) => JSON.stringify(SONGS[n].mel.C);
  assert.notEqual(hook('lake'), hook('moon'));
  assert.notEqual(hook('moon'), hook('city'));
  assert.equal(new Set(['lake', 'moon', 'city'].map((n) => SONGS[n].bpm)).size, 3);
});

test('music scheduler runs, crossfades and plays jingles on a mock context', () => {
  const { ctx } = mockCtx();
  const m = createMusic(ctx, ctx.destination, {});
  m.setSong('lake');
  assert.equal(m.song, 'lake');
  for (const name of ['lake', 'moon', 'city', 'menu']) {
    m.setSong(name);
    m.prime(ctx.currentTime + 120); // > one full 48-bar pass for every song
    ctx.currentTime += 120;
  }
  m.jingle('win', 'menu');
  assert.equal(m.song, 'menu');
  m.jingle('lose', null);
  m.setSong(null);
  assert.equal(m.song, null);
});

// ---------------------------------------------------------------- sfx coverage
test('every hero has a voice and every skill maps to one of the 8 stingers', () => {
  for (const h of HERO_IDS) assert.ok(HERO_VOICE[h] && VOICE_KINDS.includes(HERO_VOICE[h][0]), h);
  assert.deepEqual([...STINGER_KINDS].sort(), ['bounce', 'burst', 'grapple', 'magnet', 'pop', 'ram', 'smash', 'trap']);
  for (const sk of Object.values(SKILLS)) {
    const a = skillKind({ archetype: sk.archetype, variant: sk.variant });
    const b = skillKind({ hero: sk.hero });
    assert.equal(a.kind, sk.icon, sk.id);
    assert.equal(b.kind, sk.icon, sk.id);
  }
});

test('every SFX builds its graph without throwing', () => {
  const { ctx } = mockCtx();
  const out = ctx.createGain();
  for (const [name, fn] of Object.entries(SFX)) fn(ctx, out, {}, { vol: 1 });
  for (const k of VOICE_KINDS) SFX.voice(ctx, out, {}, { kind: k });
  for (const h of HERO_IDS) SFX.voice(ctx, out, {}, { hero: h });
  for (const k of STINGER_KINDS) for (const v of [null, 'ice', 'goo', 'hat']) SFX.skill(ctx, out, {}, { kind: k, variant: v });
});

// ---------------------------------------------------------------- facade + settings
test('createAudio is a silent no-op in Node and accepts every event', () => {
  const a = createAudio();
  const snap = { phase: 'racing', tick: 10, laps: 3, karts: [{ id: 0, x: 0, z: 0, heading: 0, speed: 10, gas: true, brake: 0, reverse: false }] };
  a.update(snap, 0);
  for (const type of ['reset_lift', 'reset_drop', 'reset_start', 'reset_land', 'skill_use', 'ball_throw', 'ball_bounce', 'ball_hit', 'brake_skid', 'finish', 'nope'])
    a.event({ type, kartId: 0, hero: 'pepe' });
  a.ui('click');
  a.setTrack('moon');
  a.setScene('race');
  assert.equal(a.isUnlocked(), false);
  a.dispose();
});

test('settings persist, engine default is low, old saves get the quiet engine', () => {
  const store = {};
  globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => (store[k] = String(v)) };
  try {
    assert.ok(DEFAULT_SETTINGS.engine <= 0.4);
    store['be.audio'] = JSON.stringify({ master: 0.5, engine: 0.9, music: 0.3 }); // round-2 save (no v)
    let s = loadSettings();
    assert.equal(s.master, 0.5);
    assert.equal(s.music, 0.3);
    assert.equal(s.engine, DEFAULT_SETTINGS.engine);
    s.engine = 0.6;
    saveSettings(s);
    s = loadSettings();
    assert.equal(s.engine, 0.6);
  } finally {
    delete globalThis.localStorage;
  }
});
