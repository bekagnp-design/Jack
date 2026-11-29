// REALISTIC mode UI (REALISM.md 5): settings sanitising, HUD layout extras (no overlaps),
// rev colours / arc painter, G-dot, lap delta profile, strings in both languages, garage maps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HUD_REF, HUD_REF_REAL, layoutRects, rectsIntersect, rectGap } from '../src/ui/layout.js';
import { sanitizeSettings, DEFAULT_SETTINGS } from '../src/ui/format.js';
import {
  normalizeMode, physicsForMode, normalizePhysics, revColor, drawRevArc, createGDot, createLapDelta, formatDelta, deltaClass,
  REAL_BODY_CARDS, realBodyOf, lapProfKey, GDOT_TRAIL,
} from '../src/ui/realhud.js';
import { STRINGS, t } from '../src/ui/i18n.js';
import { BODY_IDS } from '../src/ui/roster.js';
import { realBodyIcon, helmetFace } from '../src/ui/art.js';
import { HEROES } from '../src/ui/roster.js';

test('mode helpers: cartoon is the default, unknown values read as cartoon', () => {
  assert.equal(normalizeMode(undefined), 'cartoon');
  assert.equal(normalizeMode('garbage'), 'cartoon');
  assert.equal(normalizeMode('realistic'), 'realistic');
  assert.equal(physicsForMode('realistic'), 'real');
  assert.equal(physicsForMode('cartoon'), 'arcade');
  assert.equal(normalizePhysics('real'), 'real');
  assert.equal(normalizePhysics(undefined), 'arcade');
  assert.equal(DEFAULT_SETTINGS.mode, 'cartoon');
  assert.equal(DEFAULT_SETTINGS.telemetry, false);
  assert.equal(sanitizeSettings({ mode: 'realistic', telemetry: true }).mode, 'realistic');
  assert.equal(sanitizeSettings({ mode: 7, telemetry: 'x' }).mode, 'cartoon');
  assert.equal(sanitizeSettings(null).telemetry, false);
});

test('cartoon layoutRects is unchanged; real adds gdot + delta that never intersect anything', () => {
  const sizes = [[844, 390], [740, 360], [800, 375], [932, 430], [667, 375], [896, 414]];
  for (const [w, h] of sizes) {
    const base = layoutRects(w, h);
    assert.equal(base.gdot, undefined);
    assert.equal(base.delta, undefined);
    for (const autoGas of [false, true]) {
      const r = layoutRects(w, h, { autoGas, real: true });
      for (const [k, v] of Object.entries(base)) if (!autoGas) assert.deepEqual(r[k], v, `${k} unchanged`);
      const all = { ...HUD_REF, ...HUD_REF_REAL };
      const names = Object.keys(r).filter((n) => all[n].kind !== 'zone');
      for (const n of ['gdot', 'delta']) {
        const q = r[n];
        assert.ok(q.x >= 0 && q.y >= 0 && q.x + q.w <= w && q.y + q.h <= h, `${n} on screen @${w}x${h}`);
        for (const m of names) if (m !== n) assert.equal(rectsIntersect(q, r[m]), false, `${n} x ${m} @${w}x${h}`);
        assert.equal(rectsIntersect(q, r.center), false, `${n} x center @${w}x${h}`);
      }
      assert.ok(rectGap(r.gdot, r.speedo) >= 2);
    }
  }
  const big = layoutRects(844, 390, { real: true });
  assert.deepEqual(big.gdot, { x: HUD_REF_REAL.gdot.big[0], y: HUD_REF_REAL.gdot.big[1], w: 60, h: 60 });
});

test('rev colour ramp: white below 9000, amber, red from 11500', () => {
  assert.equal(revColor(3000), '#f2f5f8');
  assert.equal(revColor(9000), '#ffb020');
  assert.equal(revColor(11000), '#ffb020');
  assert.equal(revColor(11500), '#ff3b30');
  assert.equal(revColor(12600), '#ff3b30');
});

function fakeG() {
  const calls = { arcs: 0, strokes: 0 };
  const g = new Proxy({}, {
    get(_, k) {
      if (k === 'arc') return () => calls.arcs++;
      if (k === 'stroke') return () => calls.strokes++;
      return () => {};
    },
    set() { return true; },
  });
  return { g, calls };
}

test('rev arc and G-dot painters run on a fake context', () => {
  const a = fakeG();
  for (const rpm of [0, 2200, 9500, 12600, 20000]) drawRevArc(a.g, 112, 62, rpm, 12600);
  assert.ok(a.calls.arcs > 10);
  const gd = createGDot();
  const b = fakeG();
  for (let i = 0; i < 40; i++) {
    gd.push(Math.sin(i / 5) * 3, Math.cos(i / 7) * 3, 1 / 60); // beyond the range: clamped
    gd.draw(b.g, 60, 60, { gripUse: i / 40, lock: i > 35 ? 1 : 0 });
  }
  assert.ok(Math.abs(gd.x) <= 1.6 + 1e-6 && Math.abs(gd.y) <= 1.6 + 1e-6);
  assert.ok(b.calls.arcs > GDOT_TRAIL);
  gd.reset();
  assert.equal(gd.x, 0);
});

test('G-dot smoothing follows the target at ~8 /s', () => {
  const gd = createGDot();
  for (let i = 0; i < 60; i++) gd.push(1, 0, 1 / 60);
  assert.ok(gd.x > 0.99 && gd.x <= 1, 'settled near 1 g after 1 s: ' + gd.x);
  const g2 = createGDot();
  g2.push(1, 0, 1 / 60);
  assert.ok(g2.x > 0.1 && g2.x < 0.2, 'first step ' + g2.x);
});

test('lap delta format and colours', () => {
  assert.equal(formatDelta(0.42), '+0.42');
  assert.equal(formatDelta(-0.18), '-0.18');
  assert.equal(formatDelta(0), '0.00');
  assert.equal(formatDelta(0.003), '0.00');
  assert.equal(formatDelta(NaN), '');
  assert.equal(deltaClass(0.42), 'pos');
  assert.equal(deltaClass(-0.18), 'neg');
  assert.equal(deltaClass(0), 'zero');
  assert.equal(lapProfKey('lake', 'real'), 'be.lapprof.lake.real');
  assert.equal(lapProfKey('lake', 'x'), 'be.lapprof.lake.arcade');
});

// drive a lap of `L` metres at constant speed v (m/s), 60 Hz, sampling like the HUD does
function driveLap(ld, L, v, { jumpAt = -1 } = {}) {
  ld.startLap();
  let s = 0;
  let tick = 0;
  while (s < L) {
    tick++;
    s += v / 60;
    if (jumpAt >= 0 && s > jumpAt && s < jumpAt + 1) s += 120; // RESET teleport
    ld.sample(Math.min(s, L - 0.001), tick);
  }
  return tick;
}

test('lap delta: no profile -> NaN; first clean lap becomes the best; slower later lap reads + at the line', () => {
  const L = 1000;
  const ld = createLapDelta({ length: L });
  assert.ok(Number.isNaN(ld.delta(100, 300)));
  assert.equal(ld.hasBest, false);
  const t1 = driveLap(ld, L, 20);
  const rec = ld.finishLap(t1);
  assert.ok(rec && rec.ticks === t1 && rec.p.length === ld.samples);
  assert.ok(ld.hasBest);
  // same pace: ~0 everywhere
  for (const s of [50, 333, 777]) assert.ok(Math.abs(ld.delta(s, (s / 20) * 60)) < 0.06, `delta at ${s}`);
  // 1 s slower after 500 m
  assert.ok(Math.abs(ld.delta(500, (500 / 20) * 60 + 60) - 1) < 0.06);
  // a slower lap is not a new best; a faster one is
  const ld2 = createLapDelta({ length: L, best: rec });
  const t2 = driveLap(ld2, L, 18);
  assert.equal(ld2.finishLap(t2), null);
  const t3 = driveLap(ld2, L, 22);
  const rec3 = ld2.finishLap(t3);
  assert.ok(rec3 && rec3.ticks < rec.ticks);
  // JSON round trip (localStorage) keeps working
  const ld3 = createLapDelta({ length: L, best: JSON.parse(JSON.stringify(rec3)) });
  assert.ok(ld3.hasBest);
  assert.ok(Math.abs(ld3.delta(500, (500 / 22) * 60)) < 0.06);
});

test('lap delta: a RESET teleport marks the lap dirty (never saved), a stored profile of another length is ignored', () => {
  const L = 800;
  const ld = createLapDelta({ length: L });
  const t1 = driveLap(ld, L, 20, { jumpAt: 300 });
  assert.equal(ld.dirty, true);
  assert.equal(ld.finishLap(t1), null);
  const good = createLapDelta({ length: L });
  const rec = good.finishLap(driveLap(good, L, 20));
  const other = createLapDelta({ length: 1200, best: rec });
  assert.equal(other.hasBest, false);
  assert.equal(createLapDelta({ length: L, best: { ticks: 10, p: [1, 2] } }).hasBest, false);
});

test('strings: every REALISTIC key exists in en and ka (non-empty), body cards map the 8 cartoon bodies', () => {
  const keys = ['mode_label', 'mode_cartoon', 'mode_realistic', 'mode_hint', 'mode_next_race', 'telemetry', 'telemetry_hint', 'physics_real', 'physics_arcade',
    'phys_real_s', 'phys_arcade_s', 'times_separate', 'draft_chip', 'surf_wet', 'surf_gravel', 'delta_vs_best', 'res_vs_best', 'net_physics', 'net_update_game',
    ...REAL_BODY_CARDS.flatMap((b) => ['real_' + b.id, 'real_' + b.id + '_d'])];
  for (const k of keys) for (const l of ['en', 'ka']) assert.ok(STRINGS[l][k] && STRINGS[l][k].length > 1, `${l}.${k}`);
  assert.equal(t('ka', 'mode_realistic'), 'რეალისტური');
  assert.equal(t('ka', 'mode_cartoon'), 'მულტფილმური');
  assert.equal(t('en', 'real_open'), 'Open Kart');
  for (const id of BODY_IDS) assert.ok(REAL_BODY_CARDS.some((b) => b.from.includes(id)), `${id} maps to a realistic body`);
  assert.equal(realBodyOf('banana'), 'open');
  assert.equal(realBodyOf('barrel'), 'electric');
  assert.equal(realBodyOf('unknown'), 'rental');
  for (const b of REAL_BODY_CARDS) assert.ok(BODY_IDS.includes(b.canon));
});

test('realistic garage art builders return SVG for all bodies and all heroes (no text under 14 px)', () => {
  for (const b of REAL_BODY_CARDS) assert.match(realBodyIcon(b.id, '#e8304a'), /<svg[\s\S]*<\/svg>/);
  for (const h of HEROES) {
    const svg = helmetFace(h);
    assert.match(svg, /<svg/);
    assert.equal(/<text/.test(svg), false);
  }
});
