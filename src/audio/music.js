// Original procedural music (no samples, no files). Not sim code.
//
//   createMusic(ctx, out, noiseBuf) -> {
//     setSong(name|null)        // 'lake' | 'moon' | 'city' | 'menu' | null (fade out); crossfades
//     jingle('win'|'lose', thenSong)   // one-shot finish jingle, then the given loop
//     tick()                    // call every ~25-50 ms: lookahead scheduler (~0.2 s ahead)
//     prime(untilTime)          // offline rendering helper: schedule everything up to a time
//     song                      // current song name or null
//   }
//
// Songs are data (SONGS below): chord progressions, 16-step melody strings, drum/bass/comp
// patterns and a form of sections. Each race loop is 48 bars (intro, verse, bridge, chorus,
// varied verse, varied chorus, breakdown) before it repeats; the second pass adds variations.
// Every note is a short-lived oscillator; nothing runs while no song is playing.

import { gainNode, filterNode, oscNode, midiHz } from './synth.js';

const LOOKAHEAD = 0.2;

// ------------------------------------------------------------------ notation
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const QUAL = {
  '': [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11],
  sus4: [0, 5, 7], sus2: [0, 2, 7], dim: [0, 3, 6],
};

/** 'F#m7' -> {bass: midi (C2..B2), tones: [midi...] voiced inside C4..B4, sorted} */
export function parseChord(sym) {
  const m = /^([A-G])([#b]?)(m7|maj7|m|7|sus4|sus2|dim)?$/.exec(sym);
  if (!m) throw new Error(`bad chord ${sym}`);
  const pc = (PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12;
  const tones = QUAL[m[3] || ''].map((i) => 60 + ((pc + i) % 12)).sort((a, b) => a - b);
  return { bass: 36 + pc, tones };
}

/** 'Eb5' -> 75 */
export function parseNote(tok) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(tok);
  if (!m) throw new Error(`bad note ${tok}`);
  return 12 * (+m[3] + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

/**
 * One bar of 16 steps: tokens separated by spaces. A note name (or, with numeric=true, a
 * semitone offset) starts a note, '-' holds the previous note, '.' is a rest.
 * -> [{s, v, len}] (v = midi or offset, len in steps)
 */
export function parseBar(str, numeric = false) {
  const toks = str.trim().split(/\s+/);
  if (toks.length !== 16) throw new Error(`bar needs 16 steps, got ${toks.length}: "${str}"`);
  const out = [];
  let cur = null;
  toks.forEach((tk, s) => {
    if (tk === '-') {
      if (cur) cur.len++;
    } else if (tk === '.') cur = null;
    else {
      cur = { s, v: numeric ? +tk : parseNote(tk), len: 1 };
      if (numeric && !Number.isFinite(cur.v)) throw new Error(`bad offset ${tk}`);
      out.push(cur);
    }
  });
  return out;
}

function parseHits(str) {
  if (!str) return null;
  if (str.length !== 16) throw new Error(`drum pattern needs 16 chars: "${str}"`);
  return str.split('').map((c) => (c === 'x' ? 1 : c === 'o' ? 0.5 : 0));
}

// ------------------------------------------------------------------ songs
// form entry: {p: progression key, m: melody key, d: drums, b: bass, c: comp, arp, dbl, crash, bars}
// arp: true | 2 (from the second pass on); dbl: lead doubled N semitones away.
export const SONGS = {
  // Lake: sunny C major pop, chip flute lead, marimba off-beats, bouncy octave bass.
  lake: {
    bpm: 128,
    inst: { lead: 'chip', chord: 'stab', bass: 'bouncy', snare: 'snare' },
    prog: {
      I: ['C', 'G', 'Am', 'F'],
      A: ['C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'F'],
      B: ['Dm', 'G', 'Em', 'Am', 'F', 'G', 'C', 'G'],
      C: ['F', 'G', 'C', 'Am', 'F', 'G', 'C', 'C'],
    },
    mel: {
      A: [
        'E5 - G5 . C6 - G5 . E5 - D5 . C5 - - .',
        'D5 - G5 . B5 - G5 . D5 - . . B4 D5 - .',
        'C5 - E5 . A5 - E5 . C5 - E5 . A5 - G5 .',
        'F5 - - . A5 - G5 . F5 - E5 . D5 - - .',
        'E5 - G5 . C6 - G5 . E5 - D5 . C5 - - .',
        'D5 - G5 . B5 - G5 . D5 - . . B4 D5 - .',
        'C5 - E5 . A5 - E5 . C5 - E5 . A5 - G5 .',
        'F5 - A5 . C6 - - . G5 - - . . . . .',
      ],
      B: [
        'A4 - - . D5 - - . F5 - - . E5 - D5 .',
        'D5 - - - B4 - - . G4 - - . . . . .',
        'G4 - - . B4 - - . E5 - - . D5 - E5 .',
        'C5 - - - - - - . . . E5 . A5 . G5 .',
        'A5 - - . F5 - - . C5 - - . A4 - C5 .',
        'B4 - - . D5 - - . G5 - - . F5 - D5 .',
        'E5 - - - - - - . G5 - - . E5 - C5 .',
        'D5 - - - - - - . . . . . G4 . B4 .',
      ],
      C: [
        'A5 . A5 . C6 . A5 . G5 - F5 . G5 - A5 .',
        'G5 - - . D5 . G5 . B5 - A5 . G5 - - .',
        'E5 . E5 . G5 . C6 . E6 - D6 . C6 - G5 .',
        'A5 - - - - - . . E5 . G5 . A5 . C6 .',
        'A5 . A5 . C6 . A5 . G5 - F5 . G5 - A5 .',
        'B5 - - . D6 . B5 . G5 - A5 . B5 - - .',
        'C6 - - - G5 - - . E5 - - . G5 - - .',
        'C6 - - - - - - - . . . . . . . .',
      ],
    },
    drums: {
      intro: { k: 'x...x...x...x...', h: '..o...o...o...o.' },
      main: { k: 'x...x...x...x...', s: '....x.......x...', h: 'o.x.o.x.o.x.o.x.' },
      chorus: { k: 'x...x...x...x.x.', s: '....x.......x...', h: 'oxoxoxoxoxoxoxox', o: '..............x.' },
      brk: { k: 'x.......x.......', h: '..o...o...o...o.' },
    },
    bass: {
      main: '0 . 12 . 7 . 12 . 0 . 12 . 7 . 12 .',
      half: '0 - - . . . . . 0 - . . 7 - . .',
    },
    comp: { main: '..x...x...x...x.', chorus: 'x.x...x.x.x...x.' },
    form: [
      { p: 'I', d: 'intro', b: 'half', c: 'main' },
      { p: 'A', m: 'A', d: 'main', b: 'main', c: 'main', crash: 1 },
      { p: 'B', m: 'B', d: 'main', b: 'half', c: 'main', arp: 2 },
      { p: 'C', m: 'C', d: 'chorus', b: 'main', c: 'chorus', crash: 1 },
      { p: 'A', m: 'A', d: 'main', b: 'main', c: 'main', arp: true, dbl: -12 },
      { p: 'C', m: 'C', d: 'chorus', b: 'main', c: 'chorus', arp: true, dbl: -12, crash: 1 },
      { p: 'I', d: 'brk', b: 'half', c: 'main', arp: true },
    ],
  },

  // Moon: spacey synthwave in A minor, detuned saw lead through a long echo, warm pads,
  // pulsing 8th bass, big snare, rolling arps.
  moon: {
    bpm: 122,
    echo: 0.42,
    inst: { lead: 'synth', chord: 'pad', bass: 'pulse', snare: 'big' },
    prog: {
      I: ['Am', 'F', 'C', 'G'],
      A: ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'],
      B: ['Dm', 'Am', 'F', 'E', 'Dm', 'Am', 'F', 'E'],
      C: ['F', 'G', 'Am', 'Am', 'F', 'G', 'E', 'Am'],
    },
    mel: {
      A: [
        'E5 - - - - - - - C5 - - - D5 - E5 -',
        'F5 - - - - - - - E5 - - - C5 - - -',
        'G5 - - - - - - - E5 - - - G5 - A5 -',
        'B5 - - - - - - - A5 - - - G5 - D5 -',
        'E5 - - - - - - - C5 - - - D5 - E5 -',
        'F5 - - - - - - - A5 - - - C6 - - -',
        'B5 - - - G5 - - - E5 - - - G5 - - -',
        'D5 - - - - - - - - - - - . . . .',
      ],
      B: [
        'D5 . F5 . A5 . F5 . D5 . F5 . A5 . C6 .',
        'C6 - - - B5 - A5 - E5 - - - - - . .',
        'F5 . A5 . C6 . A5 . F5 . A5 . C6 . D6 .',
        'B5 - - - - - G#5 - E5 - - - - - . .',
        'D5 . F5 . A5 . F5 . D5 . F5 . A5 . C6 .',
        'C6 - - - B5 - A5 - E5 - - - - - . .',
        'A5 . C6 . F6 . C6 . A5 . C6 . E6 - D6 -',
        'E6 - - - - - - - D6 - - - B5 - G#5 -',
      ],
      C: [
        'C6 - - - A5 - C6 - D6 - - - C6 - A5 -',
        'B5 - - - G5 - B5 - D6 - - - E6 - D6 -',
        'C6 - - - - - - - B5 - A5 - - - - -',
        'E5 - - - A5 - - - B5 - - - C6 - - -',
        'C6 - - - A5 - C6 - D6 - - - C6 - A5 -',
        'B5 - - - G5 - B5 - D6 - - - E6 - - -',
        'G#5 - - - - - B5 - E6 - - - D6 - B5 -',
        'A5 - - - - - - - - - - - . . . .',
      ],
    },
    drums: {
      intro: { k: 'x.......x.......', h: '..o...o...o...o.' },
      main: { k: 'x...x...x...x...', s: '....x.......x...', h: 'o.o.o.o.o.o.o.o.' },
      chorus: { k: 'x...x...x...x...', s: '....x.......x...', h: 'oooooooooooooooo', o: '..x...x...x...x.' },
      brk: { h: 'o.o.o.o.o.o.o.o.' },
    },
    bass: {
      main: '0 . 0 . 0 . 0 . 0 . 0 . 0 . 12 .',
      half: '0 - - - - - - - 0 - - - - - - -',
    },
    form: [
      { p: 'I', d: 'intro', b: 'half', arp: true },
      { p: 'A', m: 'A', d: 'main', b: 'main', crash: 1 },
      { p: 'B', m: 'B', d: 'main', b: 'main', arp: true },
      { p: 'C', m: 'C', d: 'chorus', b: 'main', arp: true, crash: 1 },
      { p: 'A', m: 'A', d: 'main', b: 'main', arp: true, dbl: 12 },
      { p: 'C', m: 'C', d: 'chorus', b: 'main', arp: true, dbl: -12, crash: 1 },
      { p: 'I', d: 'brk', b: 'half', arp: true },
    ],
  },

  // City: neon electro in G minor, punchy plucks, claps, off-beat chord chops, busy bass.
  city: {
    bpm: 134,
    inst: { lead: 'pluck', chord: 'chop', bass: 'wobble', snare: 'clap' },
    prog: {
      I: ['Gm', 'Eb', 'Bb', 'F'],
      A: ['Gm', 'Eb', 'Bb', 'F', 'Gm', 'Eb', 'Bb', 'F'],
      B: ['Cm', 'Gm', 'Eb', 'F', 'Cm', 'Gm', 'Eb', 'F'],
      C: ['Eb', 'F', 'Gm', 'Gm', 'Eb', 'F', 'D', 'Gm'],
      K: ['Eb', 'F', 'Gm', 'Gm'],
    },
    mel: {
      A: [
        'G5 . G5 . Bb5 . G5 . . . D6 . C6 . Bb5 .',
        'G5 - - . F5 . Eb5 - - . F5 . G5 - - .',
        'F5 . F5 . Bb5 . F5 . . . D6 . C6 . Bb5 .',
        'A5 - - . C6 . A5 . F5 - - . . . . .',
        'G5 . G5 . Bb5 . G5 . . . D6 . C6 . Bb5 .',
        'G5 - - . F5 . Eb5 - - . F5 . G5 - Bb5 .',
        'D6 . D6 . C6 . Bb5 . C6 . Bb5 . F5 - - .',
        'A5 - - - - - . . F5 . G5 . A5 . C6 .',
      ],
      B: [
        'Eb6 - - . D6 - - . C6 - - . G5 - - .',
        'D6 - - . Bb5 - - . G5 - - - - - . .',
        'G5 . Bb5 . Eb6 . Bb5 . G5 . Bb5 . Eb6 . F6 .',
        'F6 - - - Eb6 - - - D6 - - - C6 - - -',
        'Eb6 - - . D6 - - . C6 - - . G5 - - .',
        'D6 - - . Bb5 - - . G5 - - - - - . .',
        'G5 . Bb5 . Eb6 . Bb5 . G5 . Bb5 . Eb6 . F6 .',
        'A5 - - - C6 - - - F6 - - - - - . .',
      ],
      C: [
        'Bb5 . Bb5 . G5 . Bb5 . C6 . Bb5 . G5 . Eb5 .',
        'C6 . C6 . A5 . C6 . D6 . C6 . A5 . F5 .',
        'D6 - - . Bb5 - - . G5 - - . Bb5 - D6 .',
        'G6 - - - - - . . D6 . C6 . Bb5 . A5 .',
        'Bb5 . Bb5 . G5 . Bb5 . C6 . Bb5 . G5 . Eb5 .',
        'C6 . C6 . A5 . C6 . D6 . C6 . A5 . F5 .',
        'F#5 - - . A5 - - . D6 - - . C6 - A5 .',
        'G5 - - - - - - - . . . . . . . .',
      ],
    },
    drums: {
      intro: { k: 'x...x...x...x...', h: 'oooooooooooooooo' },
      main: { k: 'x...x...x...x...', s: '....x.......x...', h: 'o.x.o.x.o.x.o.x.' },
      chorus: { k: 'x...x...x...x...', s: '....x.......x..x', h: 'ooxoooxoooxoooxo', o: '..x...x...x...x.' },
      brk: { s: '....x.......x...', h: 'o.o.o.o.o.o.o.o.' },
    },
    bass: {
      main: '0 . . 0 . . 0 . 12 . 0 . 10 . 7 .',
      half: '0 . . . 0 . . . 0 . . . 0 . . .',
    },
    comp: { main: '..x...x...x...x.', chorus: '..x.x.x...x.x.x.' },
    form: [
      { p: 'I', d: 'intro', b: 'half', c: 'main' },
      { p: 'A', m: 'A', d: 'main', b: 'main', c: 'main', crash: 1 },
      { p: 'B', m: 'B', d: 'main', b: 'main', c: 'main', arp: 2 },
      { p: 'C', m: 'C', d: 'chorus', b: 'main', c: 'chorus', arp: true, crash: 1 },
      { p: 'K', d: 'brk', b: 'half', arp: true },
      { p: 'A', m: 'A', d: 'main', b: 'main', c: 'chorus', dbl: -12, crash: 1 },
      { p: 'C', m: 'C', d: 'chorus', b: 'main', c: 'chorus', arp: true, dbl: -12, crash: 1 },
    ],
  },

  // Menu / results: relaxed electric-piano groove, 20 bars.
  menu: {
    bpm: 120,
    inst: { lead: 'keys', chord: 'ep', bass: 'bouncy', snare: 'snare' },
    prog: { A: ['Cmaj7', 'Am7', 'Dm7', 'G7', 'Cmaj7', 'Am7', 'Dm7', 'G7'], I: ['Cmaj7', 'Am7', 'Dm7', 'G7'] },
    mel: {
      A: [
        'E5 - - - G5 - - - B5 - - - A5 - G5 -',
        'E5 - - - - - - - C5 - D5 - E5 - - -',
        'F5 - - - A5 - - - C6 - - - B5 - A5 -',
        'G5 - - - - - - - - - - - . . . .',
        'E5 - - - G5 - - - B5 - - - A5 - G5 -',
        'E5 - - - - - - - C5 - D5 - E5 - G5 -',
        'A5 - - - F5 - - - D5 - - - E5 - F5 -',
        'G5 - - - F5 - - - D5 - - - B4 - - -',
      ],
    },
    drums: {
      intro: { h: '..o...o...o...o.' },
      main: { k: 'x.....x...x.....', s: '....x.......x...', h: 'o.o.o.o.o.o.o.o.' },
    },
    bass: { main: '0 - - . . . 7 . 0 - - . 12 . 7 .' },
    comp: { main: 'x.....x...x.....' },
    form: [
      { p: 'I', d: 'intro', b: 'main', c: 'main' },
      { p: 'A', m: 'A', d: 'main', b: 'main', c: 'main' },
      { p: 'A', m: 'A', d: 'main', b: 'main', c: 'main', arp: true },
    ],
  },
};

// finish jingles: [step (16ths at 140 bpm), notes (midi or array), len steps]
const JINGLES = {
  win: {
    bpm: 140,
    lead: [[0, 67, 1], [1, 72, 1], [2, 76, 1], [3, 79, 2], [6, 76, 1], [7, 79, 1], [8, [72, 76, 79, 84], 10]],
    bass: [[0, 48, 3], [3, 43, 3], [8, 36, 10]],
    roll: [5, 6, 7],
    crash: 8,
    steps: 22,
  },
  lose: {
    bpm: 140,
    lead: [[0, 72, 2], [2, 71, 2], [4, 70, 2], [6, 69, 5], [12, [65, 69, 72], 6]],
    bass: [[0, 41, 2], [6, 41, 5], [12, 41, 6]],
    roll: [],
    crash: -1,
    steps: 20,
  },
};

/** Flatten a song into a list of bars (pure, cached). */
export function compileSong(song) {
  if (song._bars) return song._bars;
  const bars = [];
  const melCache = {};
  for (const sec of song.form) {
    const prog = song.prog[sec.p];
    if (!prog) throw new Error(`missing progression ${sec.p}`);
    const n = sec.bars || prog.length;
    if (sec.m && !melCache[sec.m]) melCache[sec.m] = song.mel[sec.m].map((b) => parseBar(b));
    for (let i = 0; i < n; i++) {
      const mel = sec.m ? melCache[sec.m] : null;
      const drums = song.drums[sec.d] || {};
      bars.push({
        chord: parseChord(prog[i % prog.length]),
        mel: mel ? mel[i % mel.length] : null,
        drums: { k: parseHits(drums.k), s: parseHits(drums.s), h: parseHits(drums.h), o: parseHits(drums.o) },
        bass: song.bass[sec.b] ? parseBar(song.bass[sec.b], true) : null,
        comp: song.comp?.[sec.c] ? parseHits(song.comp[sec.c]) : null,
        arp: sec.arp || false,
        dbl: sec.dbl || 0,
        crash: !!sec.crash && i === 0,
        fill: i === n - 1 && !!drums.s,
        first: i === 0,
      });
    }
  }
  Object.defineProperty(song, '_bars', { value: bars, enumerable: false });
  return bars;
}

// ------------------------------------------------------------------ player
export function createMusic(ctx, out, noiseBuf) {
  const master = gainNode(ctx, 1);
  master.connect(out);
  // shared echo (dotted 8th of the current song)
  const delay = ctx.createDelay(1.5);
  const fb = gainNode(ctx, 0.3);
  const echoLp = filterNode(ctx, 'lowpass', 2600, 0.5);
  const wet = gainNode(ctx, 0.3);
  delay.connect(echoLp).connect(fb).connect(delay);
  echoLp.connect(wet).connect(master);

  // REALISTIC mode (REALISM.md 6.6): lead 25 percent quieter + a subtle low drone on the city song
  let leadScale = 1;
  let droneOn = false;
  let drone = null; // {g, oscs} built on first use, then only re-levelled
  function updateDrone(now) {
    const want = droneOn && cur?.name === 'city';
    if (!drone) {
      if (!want) return;
      const g = gainNode(ctx, 0);
      g.connect(master);
      const a = oscNode(ctx, 'sine', 55);
      const b = oscNode(ctx, 'sine', 82.5);
      const gb = gainNode(ctx, 0.5);
      a.connect(g);
      b.connect(gb).connect(g);
      a.start();
      b.start();
      drone = { g, oscs: [a, b] };
    }
    drone.g.gain.setTargetAtTime(want ? 0.03 : 0, now, 0.4);
  }

  let cur = null; // {name, song, bars, step, bus, send, next, stepIdx}
  let jingleEnd = 0;
  let afterJingle = undefined;
  let nzOff = 0;

  // --- instruments (each note = a few short-lived nodes) ---
  function env(g, t, peak, a, len, r, sus = 0.7) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setTargetAtTime(peak * sus, t + a, Math.max(0.01, len * 0.4));
    g.gain.setTargetAtTime(0.0001, t + Math.max(a, len), r);
    return t + Math.max(a, len) + r * 5;
  }
  function osc(type, f, t, end, dest, det = 0) {
    const o = oscNode(ctx, type, f);
    if (det) o.detune.value = det;
    o.connect(dest);
    o.start(t);
    o.stop(end);
    return o;
  }
  function vibrato(o, t, end, depth = 6, delayT = 0.12) {
    const l = oscNode(ctx, 'sine', 5.5);
    const lg = gainNode(ctx, 0);
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(depth, t + delayT + 0.15);
    l.connect(lg).connect(o.detune);
    l.start(t);
    l.stop(end);
  }
  function nz(dest, type, freq, Q, t, dur, vol, a = 0.002) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = filterNode(ctx, type, freq, Q);
    const g = gainNode(ctx, 0);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.setTargetAtTime(0.0001, t + a, dur / 4);
    s.connect(f).connect(g).connect(dest);
    nzOff = (nzOff + 0.137) % 1.6;
    s.start(t, nzOff);
    s.stop(t + a + dur + 0.05);
  }

  const DRUM = {
    kick(bus, t, v) {
      const g = gainNode(ctx, 0);
      g.connect(bus);
      const end = env(g, t, 0.75 * v, 0.002, 0.05, 0.07, 0.8);
      const o = osc('sine', 160, t, end, g);
      o.frequency.setValueAtTime(160, t);
      o.frequency.exponentialRampToValueAtTime(45, t + 0.09);
    },
    snare(bus, t, v, kind) {
      if (kind === 'clap') {
        for (const d of [0, 0.011, 0.022]) nz(bus, 'bandpass', 1400, 1.1, t + d, 0.03, 0.3 * v);
        nz(bus, 'bandpass', 1300, 0.9, t + 0.03, 0.16, 0.28 * v);
        return;
      }
      const big = kind === 'big';
      nz(bus, 'bandpass', 1800, 0.7, t, big ? 0.42 : 0.15, (big ? 0.34 : 0.32) * v);
      const g = gainNode(ctx, 0);
      g.connect(bus);
      const end = env(g, t, 0.16 * v, 0.002, 0.03, 0.03, 0.5);
      const o = osc('triangle', 200, t, end, g);
      o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    },
    hat(bus, t, v) {
      nz(bus, 'highpass', 7500, 0.7, t, 0.04, 0.11 * v);
    },
    open(bus, t, v) {
      nz(bus, 'highpass', 6500, 0.7, t, 0.22, 0.08 * v);
    },
    crash(bus, t) {
      nz(bus, 'highpass', 4200, 0.6, t, 1.4, 0.11);
    },
  };

  function bassNote(p, t, midi, len, style) {
    const f = midiHz(midi);
    const g = gainNode(ctx, 0);
    const dur = len * p.step;
    if (style === 'pulse') {
      const lp = filterNode(ctx, 'lowpass', 900, 4);
      lp.frequency.setValueAtTime(1100, t);
      lp.frequency.exponentialRampToValueAtTime(260, t + Math.min(0.2, dur));
      lp.connect(g).connect(p.bus);
      const end = env(g, t, 0.26, 0.004, dur * 0.85, 0.04, 0.6);
      osc('sawtooth', f, t, end, lp, -7);
      osc('sawtooth', f, t, end, lp, 7);
      const g2 = gainNode(ctx, 0);
      g2.connect(p.bus);
      osc('sine', f, t, env(g2, t, 0.2, 0.004, dur * 0.85, 0.04), g2);
    } else if (style === 'wobble') {
      const lp = filterNode(ctx, 'lowpass', 700, 7);
      lp.frequency.setValueAtTime(1600, t);
      lp.frequency.exponentialRampToValueAtTime(220, t + Math.min(0.16, dur));
      lp.connect(g).connect(p.bus);
      const end = env(g, t, 0.24, 0.003, dur * 0.8, 0.03, 0.6);
      osc('square', f, t, end, lp);
      const g2 = gainNode(ctx, 0);
      g2.connect(p.bus);
      osc('sine', f, t, env(g2, t, 0.22, 0.003, dur * 0.8, 0.03), g2);
    } else {
      // bouncy: round triangle + sine, small pitch blip for bounce
      const lp = filterNode(ctx, 'lowpass', 1200, 1);
      lp.connect(g).connect(p.bus);
      const end = env(g, t, 0.34, 0.004, dur * 0.8, 0.05, 0.6);
      const o = osc('triangle', f * 1.03, t, end, lp);
      o.frequency.setValueAtTime(f * 1.03, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.03);
      osc('sine', f, t, end, lp);
    }
  }

  function chordHit(p, t, tones, style, lenSteps = 2) {
    const g = gainNode(ctx, 0);
    let end;
    if (style === 'pad') {
      const lp = filterNode(ctx, 'lowpass', 1100, 0.8);
      lp.connect(g).connect(p.bus);
      g.connect(p.send);
      const dur = lenSteps * p.step;
      end = env(g, t, 0.05, 0.35, dur - 0.1, 0.35, 0.9);
      for (const m of tones) {
        osc('sawtooth', midiHz(m), t, end, lp, -9);
        osc('sawtooth', midiHz(m), t, end, lp, 9);
      }
      return;
    }
    if (style === 'chop') {
      const lp = filterNode(ctx, 'lowpass', 2200, 2);
      lp.connect(g).connect(p.bus);
      end = env(g, t, 0.06, 0.003, 0.07, 0.03, 0.6);
      for (const m of tones) osc('square', midiHz(m + 12), t, end, lp, 5);
      return;
    }
    if (style === 'ep') {
      const lp = filterNode(ctx, 'lowpass', 2400, 0.7);
      lp.connect(g).connect(p.bus);
      end = env(g, t, 0.09, 0.004, lenSteps * p.step, 0.25, 0.5);
      for (const m of tones) {
        osc('triangle', midiHz(m), t, end, lp);
        osc('sine', midiHz(m + 12), t, end, lp, 3);
      }
      return;
    }
    // stab: marimba-like triangle
    const lp = filterNode(ctx, 'lowpass', 2600, 0.7);
    lp.connect(g).connect(p.bus);
    end = env(g, t, 0.085, 0.003, 0.06, 0.06, 0.4);
    for (const m of tones) osc('triangle', midiHz(m + 12), t, end, lp);
  }

  function leadNote(p, t, midi, lenSteps, style, vol = 1) {
    vol *= leadScale;
    const f = midiHz(midi);
    const dur = lenSteps * p.step;
    const g = gainNode(ctx, 0);
    if (style === 'synth') {
      const lp = filterNode(ctx, 'lowpass', 1900, 1.5);
      lp.connect(g);
      g.connect(p.bus);
      g.connect(p.send);
      const end = env(g, t, 0.075 * vol, 0.02, dur * 0.95, 0.12, 0.8);
      vibrato(osc('sawtooth', f, t, end, lp, -8), t, end, 9, 0.2);
      vibrato(osc('sawtooth', f, t, end, lp, 8), t, end, 9, 0.2);
    } else if (style === 'pluck') {
      const lp = filterNode(ctx, 'lowpass', 3500, 3);
      lp.frequency.setValueAtTime(4200, t);
      lp.frequency.exponentialRampToValueAtTime(900, t + 0.18);
      lp.connect(g);
      g.connect(p.bus);
      g.connect(p.send);
      const end = env(g, t, 0.085 * vol, 0.003, Math.min(dur, 0.5) * 0.9, 0.07, 0.5);
      osc('sawtooth', f, t, end, lp);
      const g2 = gainNode(ctx, 0.25);
      g2.connect(lp);
      osc('square', f * 2, t, end, g2, 4);
    } else if (style === 'keys') {
      const lp = filterNode(ctx, 'lowpass', 2600, 0.7);
      lp.connect(g);
      g.connect(p.bus);
      g.connect(p.send);
      const end = env(g, t, 0.08 * vol, 0.005, dur * 0.9, 0.18, 0.55);
      osc('triangle', f, t, end, lp);
      osc('sine', f * 2, t, end, lp, 2);
    } else {
      // chip flute: square through a gentle lowpass + triangle body, delayed vibrato
      const lp = filterNode(ctx, 'lowpass', 2800, 0.8);
      lp.connect(g);
      g.connect(p.bus);
      g.connect(p.send);
      const end = env(g, t, 0.05 * vol, 0.008, dur * 0.9, 0.06, 0.8);
      vibrato(osc('square', f, t, end, lp), t, end, 12, 0.15);
      const g2 = gainNode(ctx, 0.9);
      g2.connect(lp);
      vibrato(osc('triangle', f, t, end, g2), t, end, 12, 0.15);
    }
  }

  function arpNote(p, t, midi) {
    const g = gainNode(ctx, 0);
    const lp = filterNode(ctx, 'lowpass', p.name === 'moon' ? 1600 : 2400, 2);
    lp.connect(g);
    g.connect(p.bus);
    g.connect(p.send);
    const end = env(g, t, p.name === 'moon' ? 0.04 : 0.035, 0.003, p.step * 0.7, 0.04, 0.5);
    osc(p.name === 'moon' ? 'sawtooth' : 'triangle', midiHz(midi), t, end, lp);
  }

  // --- the step scheduler ---
  function schedule(p, t, n) {
    const bars = p.bars;
    const total = bars.length;
    const bi = Math.floor(n / 16) % total;
    const pass = Math.floor(n / 16 / total);
    const s = n % 16;
    const B = bars[bi];
    const inst = p.song.inst;
    // drums
    const d = B.drums;
    if (d.k?.[s]) DRUM.kick(p.bus, t, d.k[s]);
    const roll = B.fill && s >= 12 && !d.s?.[s];
    if (d.s?.[s] || roll) DRUM.snare(p.bus, t, roll ? 0.4 + (s - 12) * 0.12 : d.s[s], inst.snare);
    if (d.h?.[s]) DRUM.hat(p.bus, t, d.h[s]);
    if (d.o?.[s]) DRUM.open(p.bus, t, d.o[s]);
    if (B.crash && s === 0) DRUM.crash(p.bus, t);
    // bass
    if (B.bass) for (const e of B.bass) if (e.s === s) bassNote(p, t, B.chord.bass + e.v, e.len, inst.bass);
    // chords
    if (inst.chord === 'pad') {
      if (s === 0) chordHit(p, t, B.chord.tones, 'pad', 16);
    } else if (B.comp?.[s]) chordHit(p, t, B.chord.tones, inst.chord, inst.chord === 'ep' ? 5 : 2);
    // arpeggio
    const arpOn = B.arp === true || (B.arp === 2 && pass > 0);
    if (arpOn) {
      const tones = B.chord.tones;
      const seq = [0, 1, 2, 1, 0, 1, 2, 3];
      const i = seq[s % 8];
      const m = tones[i % tones.length] + 12 * (1 + Math.floor(i / tones.length));
      arpNote(p, t, s % 8 === 7 ? m + 12 : m);
    }
    // lead
    if (B.mel) {
      for (const e of B.mel)
        if (e.s === s) {
          leadNote(p, t, e.v, e.len, inst.lead);
          if (B.dbl) leadNote(p, t, e.v + B.dbl, e.len, inst.lead, 0.5);
        }
    }
  }

  function makePlayer(name, t0) {
    const song = SONGS[name];
    const bus = gainNode(ctx, 0);
    const send = gainNode(ctx, 1);
    bus.connect(master);
    send.connect(delay);
    const step = 60 / song.bpm / 4;
    delay.delayTime.setTargetAtTime(Math.min(1.4, step * 3), t0, 0.05);
    wet.gain.setTargetAtTime(song.echo ?? 0.28, t0, 0.1);
    return { name, song, bars: compileSong(song), step, bus, send, next: t0, n: 0 };
  }

  function fadeOut(p, t, tc = 0.25) {
    p.bus.gain.cancelScheduledValues(t);
    p.bus.gain.setTargetAtTime(0, t, tc);
    p.send.gain.setTargetAtTime(0, t, tc);
    setTimeout(() => {
      try {
        p.bus.disconnect();
        p.send.disconnect();
      } catch {}
    }, 3000)?.unref?.();
  }

  function setSong(name, opts = {}) {
    if (name && !SONGS[name]) return;
    afterJingle = undefined;
    if ((cur?.name ?? null) === (name ?? null)) return;
    const t = ctx.currentTime;
    if (cur) fadeOut(cur, t, opts.fade ?? 0.3);
    cur = null;
    if (!name) return;
    const start = Math.max(t + 0.08, jingleEnd);
    cur = makePlayer(name, start);
    cur.bus.gain.setValueAtTime(0, t);
    cur.bus.gain.setTargetAtTime(0.9, start, opts.fadeIn ?? 0.25);
  }

  function jingle(kind, then = 'menu') {
    const J = JINGLES[kind] || JINGLES.win;
    const t = ctx.currentTime + 0.05;
    if (cur) fadeOut(cur, t, 0.08);
    cur = null;
    const p = { name: 'jingle', step: 60 / J.bpm / 4, bus: gainNode(ctx, 0.95), send: gainNode(ctx, 1) };
    p.bus.connect(master);
    p.send.connect(delay);
    for (const [st, m, len] of J.lead) {
      const ms = Array.isArray(m) ? m : [m];
      for (const x of ms) {
        leadNote(p, t + st * p.step, x, len, 'chip', ms.length > 1 ? 0.8 : 1.2);
        leadNote(p, t + st * p.step, x - 12, len, 'keys', 0.6);
      }
    }
    for (const [st, m, len] of J.bass) bassNote(p, t + st * p.step, m, len, 'bouncy');
    for (const st of J.roll) DRUM.snare(p.bus, t + st * p.step, 0.6, 'snare');
    if (J.crash >= 0) {
      DRUM.crash(p.bus, t + J.crash * p.step);
      DRUM.kick(p.bus, t + J.crash * p.step, 1);
    }
    jingleEnd = t + J.steps * p.step;
    afterJingle = then;
    setTimeout(() => {
      try {
        p.bus.disconnect();
      } catch {}
    }, (J.steps * p.step + 3) * 1000)?.unref?.();
  }

  function prime(until) {
    if (!cur) return;
    while (cur.next < until) {
      schedule(cur, cur.next, cur.n);
      cur.next += cur.step;
      cur.n++;
    }
  }

  return {
    /** realistic: lead x0.75 and the city drone; cartoon: both off. */
    setRealistic(on) {
      leadScale = on ? 0.75 : 1;
      droneOn = !!on;
    },
    setSong,
    jingle,
    prime,
    get song() {
      return afterJingle !== undefined ? afterJingle : cur?.name ?? null;
    },
    get playing() {
      return !!cur;
    },
    tick() {
      const now = ctx.currentTime;
      if (afterJingle !== undefined && now >= jingleEnd - 0.1) {
        const next = afterJingle;
        afterJingle = undefined;
        if (next) setSong(next, { fadeIn: 0.6 });
      }
      updateDrone(now);
      if (!cur) return;
      if (cur.next < now - 0.5) cur.next = now + 0.05; // resumed after a stall: don't burst
      prime(now + LOOKAHEAD);
    },
  };
}
