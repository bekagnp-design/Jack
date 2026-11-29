// Round 3 HUD (ROUND3.md 6): layout table, controls (multi-touch, thumb roll, keyboard,
// auto gas), skill metadata + strings, icons. No DOM: controls run on fake elements.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HUD_REF, TOUCH_CONTROLS, MIN_TOUCH, layoutRects, layoutK, rectsIntersect, rectGap } from '../src/ui/layout.js';
import { createControls, KEY_HELD, KEY_EDGE } from '../src/ui/controls.js';
import { UI_SKILLS, HERO_SKILL_UI, SKILL_BEHAVIOURS, skillForHero, skillText, skillDescKey } from '../src/ui/skills.js';
import { ITEM_ICONS, SKILL_ICONS, RESET_ICON } from '../src/ui/icons.js';
import { STRINGS, t } from '../src/ui/i18n.js';
import { HERO_IDS } from '../src/ui/roster.js';
import { sanitizeSettings, DEFAULT_SETTINGS } from '../src/ui/format.js';

const SIZES = [['big', 844, 390], ['small', 740, 360]];

test('layoutRects reproduces the reference table exactly at 844x390 and 740x360', () => {
  for (const [col, w, h] of SIZES) {
    const r = layoutRects(w, h);
    for (const [name, def] of Object.entries(HUD_REF)) {
      const [x, y, bw, bh] = def[col];
      assert.deepEqual(r[name], { x, y, w: bw, h: bh }, `${name} @${w}x${h}`);
    }
  }
  assert.equal(layoutK(360), 0);
  assert.equal(layoutK(390), 1);
  assert.equal(layoutK(375), 0.5);
});

test('no two HUD boxes intersect, all are on screen, touch controls keep 6 px clear', () => {
  const sizes = [...SIZES.map(([, w, h]) => [w, h]), [800, 375], [932, 430], [667, 375], [896, 414]];
  for (const [w, h] of sizes) {
    for (const autoGas of [false, true]) {
      const r = layoutRects(w, h, { autoGas });
      const names = Object.keys(r).filter((n) => HUD_REF[n].kind !== 'zone');
      for (const n of Object.keys(r)) {
        const q = r[n];
        assert.ok(q.x >= 0 && q.y >= 0 && q.x + q.w <= w && q.y + q.h <= h, `${n} on screen @${w}x${h}`);
      }
      for (let i = 0; i < names.length; i++) {
        for (let j = i + 1; j < names.length; j++) {
          const a = names[i];
          const b = names[j];
          assert.equal(rectsIntersect(r[a], r[b]), false, `${a} x ${b} @${w}x${h} autoGas=${autoGas}`);
          if (HUD_REF[a].kind === 'touch' || HUD_REF[b].kind === 'touch') {
            assert.ok(rectGap(r[a], r[b]) >= 6, `${a} / ${b} gap ${rectGap(r[a], r[b])} @${w}x${h}`);
          }
        }
      }
      // the countdown / banner zone never reaches a touch control
      for (const n of TOUCH_CONTROLS) if (r[n]) assert.equal(rectsIntersect(r.center, r[n]), false, `center x ${n}`);
      for (const n of TOUCH_CONTROLS) if (r[n]) assert.ok(Math.min(r[n].w, r[n].h) >= (n === 'pause' ? 44 : MIN_TOUCH), n);
    }
  }
});

test('auto gas: the gas pedal is gone and the brake takes its box', () => {
  const a = layoutRects(844, 390);
  const b = layoutRects(844, 390, { autoGas: true });
  assert.equal(b.gas, undefined);
  assert.deepEqual(b.brake, a.gas);
  assert.deepEqual(b.item, a.item);
});

test('short screens scale the small column but keep 48 px touch targets', () => {
  const r = layoutRects(640, 320);
  for (const n of TOUCH_CONTROLS) assert.ok(Math.min(r[n].w, r[n].h) >= (n === 'pause' ? 44 : MIN_TOUCH), n);
  assert.ok(r.gas.w < HUD_REF.gas.small[2]);
});

// ---------------------------------------------------------------- controls on fake elements
function fakeEl(rect) {
  const ls = {};
  const cls = new Set();
  return {
    hidden: false,
    rect,
    classList: { toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) },
    addEventListener: (type, fn) => (ls[type] ||= []).push(fn),
    getBoundingClientRect() {
      const [x, y, w, h] = this.rect;
      return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h };
    },
    setPointerCapture() {},
    fire(type, e) {
      for (const fn of ls[type] || []) fn({ preventDefault() {}, currentTarget: this, ...e });
    },
  };
}
function fakeWin() {
  const ls = {};
  return { addEventListener: (t2, fn) => (ls[t2] ||= []).push(fn), removeEventListener() {}, fire: (t2, e) => (ls[t2] || []).forEach((fn) => fn({ preventDefault() {}, ...e })) };
}
function rig(opts = {}) {
  const R = layoutRects(844, 390);
  const el = Object.fromEntries(['left', 'right', 'gas', 'brake', 'item', 'skill', 'reset', 'lookBack'].map((n) => [n, fakeEl([R[n].x, R[n].y, R[n].w, R[n].h])]));
  const win = fakeWin();
  const doc = fakeWin();
  const log = [];
  const c = createControls({
    leftBtn: el.left, rightBtn: el.right, gasBtn: el.gas, brakeBtn: el.brake, itemBtn: el.item, skillBtn: el.skill,
    resetBtn: el.reset, backBtn: el.lookBack, env: { window: win, document: doc },
    onPedal: (w, d) => log.push(`${w}:${d}`), isActive: () => !opts.inactive,
  });
  const mid = (n) => ({ clientX: R[n].x + R[n].w / 2, clientY: R[n].y + R[n].h / 2 });
  return { c, el, win, doc, R, mid, log };
}

test('getInput returns the 8 explicit booleans', () => {
  const { c } = rig();
  assert.deepEqual(c.getInput(), { left: false, right: false, gas: false, brake: false, useItem: false, useSkill: false, lookBack: false, reset: false });
});

test('multi-touch: gas held by one pointer while others press item, skill, reset and steer', () => {
  const { c, el, mid } = rig();
  el.gas.fire('pointerdown', { pointerId: 1, ...mid('gas') });
  el.left.fire('pointerdown', { pointerId: 2, ...mid('left') });
  el.item.fire('pointerdown', { pointerId: 3, ...mid('item') });
  let i = c.getInput();
  assert.deepEqual([i.gas, i.left, i.useItem, i.useSkill, i.brake], [true, true, true, false, false]);
  i = c.getInput(); // edges last exactly one poll, held controls stay
  assert.deepEqual([i.gas, i.left, i.useItem], [true, true, false]);
  el.skill.fire('pointerdown', { pointerId: 4, ...mid('skill') });
  el.reset.fire('pointerdown', { pointerId: 5, ...mid('reset') });
  el.lookBack.fire('pointerdown', { pointerId: 6, ...mid('lookBack') });
  i = c.getInput();
  assert.deepEqual([i.gas, i.left, i.useSkill, i.reset, i.lookBack], [true, true, true, true, true]);
  el.item.fire('pointerup', { pointerId: 3 });
  el.left.fire('pointerup', { pointerId: 2 });
  el.lookBack.fire('pointerup', { pointerId: 6 });
  i = c.getInput();
  assert.deepEqual([i.gas, i.left, i.lookBack, i.useSkill, i.reset], [true, false, false, false, false]);
  el.gas.fire('pointerup', { pointerId: 1 });
  assert.equal(c.getInput().gas, false);
});

test('a thumb sliding from GAS to BRAKE switches pedals; both pedals with two fingers', () => {
  const { c, el, mid } = rig();
  el.gas.fire('pointerdown', { pointerId: 1, ...mid('gas') });
  el.gas.fire('pointermove', { pointerId: 1, ...mid('brake') });
  let i = c.getInput();
  assert.deepEqual([i.gas, i.brake], [false, true]);
  el.gas.fire('pointermove', { pointerId: 1, ...mid('gas') });
  el.brake.fire('pointerdown', { pointerId: 2, ...mid('brake') });
  i = c.getInput();
  assert.deepEqual([i.gas, i.brake], [true, true]);
});

test('thumb roll: GAS pointer moving onto ITEM / SKILL fires once and keeps the gas', () => {
  const { c, el, mid } = rig();
  el.gas.fire('pointerdown', { pointerId: 1, ...mid('gas') });
  c.getInput();
  el.gas.fire('pointermove', { pointerId: 1, ...mid('item') });
  el.gas.fire('pointermove', { pointerId: 1, clientX: mid('item').clientX + 2, clientY: mid('item').clientY });
  let i = c.getInput();
  assert.deepEqual([i.gas, i.useItem], [true, true]);
  assert.equal(c.getInput().useItem, false); // still inside: no repeat
  el.gas.fire('pointermove', { pointerId: 1, ...mid('gas') }); // back on the pedal
  el.gas.fire('pointermove', { pointerId: 1, ...mid('item') }); // and in again
  assert.equal(c.getInput().useItem, true);
  el.gas.fire('pointermove', { pointerId: 1, ...mid('skill') });
  i = c.getInput();
  assert.deepEqual([i.gas, i.useSkill, i.useItem], [true, true, false]);
  // a BRAKE thumb does not roll
  el.gas.fire('pointerup', { pointerId: 1 });
  el.brake.fire('pointerdown', { pointerId: 2, ...mid('brake') });
  el.brake.fire('pointermove', { pointerId: 2, ...mid('skill') });
  i = c.getInput();
  assert.deepEqual([i.brake, i.useSkill], [true, false]);
});

test('steer thumb slides between the two buttons', () => {
  const { c, el, mid } = rig();
  el.left.fire('pointerdown', { pointerId: 1, ...mid('left') });
  assert.equal(c.getInput().left, true);
  el.left.fire('pointermove', { pointerId: 1, ...mid('right') });
  const i = c.getInput();
  assert.deepEqual([i.left, i.right], [false, true]);
});

test('keyboard map: arrows / WASD, Space item, Shift skill, R reset, Q look back', () => {
  const { c, win } = rig();
  assert.equal(KEY_HELD.ArrowUp, 'gas');
  assert.equal(KEY_HELD.KeyS, 'brake');
  assert.equal(KEY_EDGE.ShiftLeft, 'skill');
  assert.equal(KEY_EDGE.Enter, undefined);
  for (const code of ['ArrowUp', 'KeyA', 'KeyQ']) win.fire('keydown', { code });
  for (const code of ['Space', 'ShiftLeft', 'KeyR']) win.fire('keydown', { code });
  win.fire('keydown', { code: 'Space', repeat: true });
  let i = c.getInput();
  assert.deepEqual(i, { left: true, right: false, gas: true, brake: false, useItem: true, useSkill: true, lookBack: true, reset: true });
  i = c.getInput();
  assert.deepEqual([i.useItem, i.useSkill, i.reset, i.gas], [false, false, false, true]);
  win.fire('keyup', { code: 'ArrowUp' });
  win.fire('keydown', { code: 'ArrowDown' });
  i = c.getInput();
  assert.deepEqual([i.gas, i.brake], [false, true]);
  win.fire('blur', {});
  i = c.getInput();
  assert.deepEqual([i.left, i.brake, i.lookBack], [false, false, false]);
});

test('keys are ignored while the HUD is not active', () => {
  const { c, win } = rig({ inactive: true });
  win.fire('keydown', { code: 'ArrowUp' });
  win.fire('keydown', { code: 'Space' });
  const i = c.getInput();
  assert.deepEqual([i.gas, i.useItem], [false, false]);
});

test('auto gas: gas = !brake, the sim never sees the assist', () => {
  const { c, el, mid } = rig();
  c.setAutoGas(true);
  assert.equal(c.getInput().gas, true);
  el.brake.fire('pointerdown', { pointerId: 1, ...mid('brake') });
  let i = c.getInput();
  assert.deepEqual([i.gas, i.brake], [false, true]);
  el.brake.fire('pointerup', { pointerId: 1 });
  c.setAutoGas(false);
  i = c.getInput();
  assert.deepEqual([i.gas, i.brake], [false, false]);
});

test('settings: autoGas defaults to false, an old controls value is ignored', () => {
  assert.equal(DEFAULT_SETTINGS.autoGas, false);
  const s = sanitizeSettings({ controls: 'split', autoGas: true });
  assert.equal(s.autoGas, true);
  assert.equal('controls' in s, false);
  assert.equal(sanitizeSettings({ autoGas: 'yes' }).autoGas, false);
});

// ---------------------------------------------------------------- skills, strings, icons
test('every hero has a skill with localized name + effect and a behaviour icon', () => {
  assert.equal(Object.keys(UI_SKILLS).length, 20);
  for (const id of HERO_IDS) {
    const s = skillForHero(id);
    assert.equal(s.hero, id, `skill of ${id}`);
    assert.equal(HERO_SKILL_UI[id], s.id);
    assert.ok(SKILL_BEHAVIOURS.includes(s.icon));
    assert.match(SKILL_ICONS[s.icon], /^<svg/);
    for (const lang of ['en', 'ka']) {
      const tx = skillText(lang, s);
      assert.ok(STRINGS[lang]['skill_' + s.id], `skill_${s.id} ${lang}`);
      assert.ok(STRINGS[lang][skillDescKey(s)], `${skillDescKey(s)} ${lang}`);
      assert.ok(tx.name.length > 0 && tx.desc.length > 0);
    }
    assert.equal(skillText('en', s).name, s.name);
    assert.match(skillText('ka', s).name, /[ა-ჿ]/);
  }
  assert.equal(new Set(HERO_IDS.map((h) => skillDescKey(skillForHero(h)))).size, 8);
  assert.equal(skillForHero('nobody').id, 'much_wow');
});

test('the UI skill table matches src/sim/skills.js when the sim module is there', async () => {
  let sim = null;
  try {
    sim = await import('../src/sim/skills.js');
  } catch {
    return; // sim builder has not landed yet
  }
  if (!sim.HERO_SKILL) return;
  for (const id of HERO_IDS) assert.equal(sim.HERO_SKILL[id], HERO_SKILL_UI[id], `skill id of ${id}`);
  if (sim.SKILLS) for (const s of Object.values(UI_SKILLS)) if (sim.SKILLS[s.id]?.icon) assert.equal(sim.SKILLS[s.id].icon, s.icon, s.id);
});

test('round 3 strings exist in both languages; HUD labels stay short', () => {
  const keys = ['gas', 'brake', 'reverse', 'skill', 'ready', 'reset', 'reset_stuck', 'reset_wrong_way', 'reset_out', 'item_ball',
    'item_stolen', 'auto_gas', 'auto_gas_hint', 'coach_gas', 'coach_brake', 'coach_reset'];
  for (const lang of ['en', 'ka']) for (const k of keys) assert.ok(STRINGS[lang][k], `${k} ${lang}`);
  assert.equal(t('ka', 'gas'), 'გაზი');
  assert.equal(t('ka', 'brake'), 'მუხრუჭი');
  assert.equal(t('ka', 'item_ball'), 'ბურთი');
  for (const lang of ['en', 'ka']) {
    for (const k of ['item_rocket', 'item_oil', 'item_turbo', 'item_shield', 'item_bomb', 'item_ball', 'ready', 'gas', 'brake']) {
      assert.ok(STRINGS[lang][k].length <= 7, `${k} ${lang} fits its pill`);
    }
    assert.ok(STRINGS[lang].wrong_way.length <= 14);
  }
  assert.equal('ctl_pair' in STRINGS.en, false);
});

test('icons: ball, parachute, 8 skill behaviours, all with the ink outline', () => {
  assert.match(ITEM_ICONS.ball, /^<svg[\s\S]*#ff8c1a/);
  assert.match(RESET_ICON, /^<svg/);
  for (const k of SKILL_BEHAVIOURS) assert.match(SKILL_ICONS[k], /#1b1030/);
  for (const k of Object.keys(ITEM_ICONS)) assert.match(ITEM_ICONS[k], /stroke="#1b1030" stroke-width="3"/);
});

test('ui.css: no readable text under 14 px', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../src/ui/ui.css', import.meta.url), 'utf8');
  const bad = [];
  for (const m of css.matchAll(/font(?:-size)?:\s*([^;]+);/g)) {
    const v = m[1];
    if (/calc\(/.test(v)) {
      const base = /calc\((\d+(?:\.\d+)?)px/.exec(v);
      if (base && Number(base[1]) < 14) bad.push(v);
      continue;
    }
    const first = /(\d+(?:\.\d+)?)px/.exec(v); // clamp(min, ..) or a plain size
    if (first && Number(first[1]) < 14) bad.push(v);
  }
  assert.deepEqual(bad, []);
});

test('skill-ready toast "<skill name>: READY" stays one short line in both languages', () => {
  for (const lang of ['en', 'ka']) {
    for (const s of Object.values(UI_SKILLS)) {
      const line = `${skillText(lang, s).name}: ${t(lang, 'ready')}`;
      assert.ok(line.length <= 28, `${lang} ${s.id}: "${line}" is too long for the 280 px toast`);
    }
  }
});

test('round 4: camera button is a touch box in the layout and key C is an edge key', async () => {
  const { KEY_EDGE } = await import('../src/ui/controls.js');
  assert.equal(HUD_REF.camera.kind, 'touch');
  assert.equal(KEY_EDGE.KeyC, 'camera');
  const r = layoutRects(844, 390);
  assert.ok(r.camera.w >= MIN_TOUCH && r.camera.h >= MIN_TOUCH);
});
