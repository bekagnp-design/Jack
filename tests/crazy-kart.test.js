// Headless checks for the Crazy Kart trackside dressing (render/world/crazykart.js):
// cartoon-only flag, props clear of the drivable area on every track, tier budgets, seeded layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrack } from '../src/sim/track.js';
import { TRACKS } from '../src/sim/tracks/index.js';
import { buildCrazyKart, findCorners, KART_KITS } from '../src/render/world/crazykart.js';
import { createPlacer } from '../src/render/world/placement.js';
import { smoothCurvature } from '../src/render/world/road.js';

const roadHeight = (t) => (x, z) => t.py[t.nearestSample(-1, x, z)];

function visibleMeshes(group) {
  let n = 0;
  group.traverse((o) => {
    if (!o.isMesh || o.userData.isOutline) return;
    for (let p = o; p; p = p.parent) if (!p.visible) return;
    n++;
  });
  return n;
}

for (const def of TRACKS) {
  const theme = def.theme || 'lake';
  test(`crazy-kart ${def.id}: cartoon-only group with every kind of prop`, () => {
    const t = buildTrack(def);
    const ck = buildCrazyKart(t, roadHeight(t), { theme, quality: 'medium' });
    assert.equal(ck.group.name, 'crazy-kart');
    assert.equal(ck.group.userData.cartoonOnly, true);
    const st = ck.stats();
    assert.ok(st.cones > 0, 'cone piles');
    assert.ok(st.stacks > 0, 'bales / barrels');
    assert.ok(st.flags >= 8, `flags round the lap (${st.flags})`);
    assert.ok(st.tubeMen >= 2, 'tube men at the start');
    assert.ok(st.coins >= 3, 'spinning coins');
    assert.ok(st.crowd > 0, 'crowd blobs');
    assert.ok(st.balloons >= 4, `balloon bunches (${st.balloons})`);
    assert.ok(KART_KITS[theme], 'theme kit');
  });

  test(`crazy-kart ${def.id}: every prop stands outside the wall line (never on the drivable area)`, () => {
    const t = buildTrack(def);
    const ck = buildCrazyKart(t, roadHeight(t), { theme, quality: 'high' });
    const probe = createPlacer(t, roadHeight(t));
    const sp = ck.group.userData.spots;
    for (const kind of ['cones', 'stacks', 'flags', 'tubeMen', 'crowd', 'balloons']) {
      for (const p of sp[kind]) {
        const c = probe.trackClearance(p.x, p.z);
        assert.ok(c > 0.3, `${kind} at (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) is ${c.toFixed(2)} m from the wall line`);
      }
    }
    // coins on sticks stand beside the track; the big one floats over the start gantry
    for (const p of sp.coins.slice(1)) assert.ok(probe.trackClearance(p.x, p.z) > 0.3);
  });

  test(`crazy-kart ${def.id}: low tier stays cheap, layout is seeded`, () => {
    const t = buildTrack(def);
    const low = buildCrazyKart(t, roadHeight(t), { theme, quality: 'low' });
    assert.equal(low.stats().crowd, 0, 'no crowd blobs on low');
    assert.ok(visibleMeshes(low.group) <= 3, `low draws <= 3 meshes (${visibleMeshes(low.group)})`);
    let hulls = 0;
    low.group.traverse((o) => { if (o.userData.isOutline) hulls++; });
    assert.equal(hulls, 0, 'no outlines on low');
    const med = buildCrazyKart(t, roadHeight(t), { theme, quality: 'medium' });
    assert.ok(visibleMeshes(med.group) <= 5, 'medium draws <= 5 meshes (+ outlines)');
    med.setQuality('low');
    let hulls2 = 0;
    med.group.traverse((o) => { if (o.userData.isOutline) hulls2++; });
    assert.equal(hulls2, 0, 'setQuality(low) drops the outlines');
    const again = buildCrazyKart(t, roadHeight(t), { theme, quality: 'medium' });
    assert.deepEqual(again.group.userData.spots, med.group.userData.spots, 'same layout for every player');
  });
}

test('crazy-kart: corners found on every track, tightest first', () => {
  for (const def of TRACKS) {
    const t = buildTrack(def);
    const cs = findCorners(t, smoothCurvature(t), 1 / 130);
    assert.ok(cs.length >= 3, `${def.id}: ${cs.length} corners`);
    for (let k = 1; k < cs.length; k++) assert.ok(Math.abs(cs[k - 1].curv) >= Math.abs(cs[k].curv));
  }
});
