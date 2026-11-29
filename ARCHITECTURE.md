# Burn & Earn: architecture and contracts

Read `DECISIONS.md` first. Art direction and the cartoon-overhaul render contracts live in `ART.md`.
Round 3 (pedals, RESET, hero skills, ball, HUD boxes, text rules) is specified in `ROUND3.md`,
online rooms in `NETCODE.md`; where those are more specific than this file, they win.
This file is the binding contract between modules. If you need
to change a contract, change it here as well and keep the old shape working.

Stack: Vite 5, vanilla JS ES modules, three.js 0.169, Node 22 for tests (`node --test`).
Scripts: `npm run dev` / `build` / `preview` / `test`. `BASE_PATH` env sets the Vite base
(default `/Jack/`, for GitHub Pages).

## Module map

```
index.html              landscape viewport, #app > canvas#game + div#ui, Telegram WebApp script
src/main.js             wiring + fixed-tick loop (integration owner)
src/online.js           "Play with friends" glue (lazy chunk): room + lobby view; see NETCODE.md
src/lineup.js           bot line-up: 7 other heroes + varied bodies from the race seed (cosmetic)
src/sim/                DETERMINISTIC simulation, runs in browser and in Node (server replay)
  math.js               deterministic math: q(), sin/cos LUT, atan/atan2, wrapAngle, vec2 ...
  rng.js                mulberry32 createRng(seed) -> {next, range, int, bool, pick, fork}
  constants.js          tick rate, laps, item durations, event type list
  liveries.js           parody coin catalogue (COINS), colours, bot profiles (pure data)
  track.js              track model: buildTrack(def), nearestSample, project, surfaceAt, ...
  tracks/index.js       track registry: TRACKS, trackById(id) (unknown ids -> lake)
  tracks/lake.js        "Lake Forest" track definition + scenery metadata
  tracks/moon.js        "Moon Base" (craters, domes, Moon Jump)
  tracks/city.js        "Crypto City Night" (neon towers, overpass)
  race.js               createRace / step / snapshot / makeResult / stateHash
  kart.js               createKart, stepKart (physics), collideKarts, quantizeKart
  ai.js                 botInput(state, kart)
  items.js              pickupBoxes, useItem, stepItems, rollItem, hitKart
  replay.js             input log codec, record()/run(), verify()
  skills.js             round 3: HERO_IDS, SKILLS, HERO_SKILL, skill charge / use / step (ROUND3 4)
  reset.js              round 3: RESET parachute drop + auto-reset detectors (ROUND3 3)
  lineup.js             pickBotLineup(seed, playerSel) (own mulberry stream), KART_BODY_IDS
  puppet.js             online only: remote karts as puppets, remote items / hits / skills
src/render/             three.js renderer (reads snapshots only)
  index.js              createRenderer(canvas, track, opts)
  kart-model.js         makeKart(livery, {hero:'lite'|'full'}) -> THREE.Group (player = 'full')
  toon.js               cartoon toolkit: toon materials, outlines, vertex AO, PALETTE (see ART.md)
  instance-lod.js       per-frame culling of big static world meshes (createInstanceLod(root)):
                        packs in-view instances of long InstancedMeshes (tyres, rails, crowd,
                        rocks, flowers), draws merged meshes (props, terrain) by ground cell,
                        outlines only what is near; optional far geometry via
                        mesh.userData.lodFar = {geometry, distance} / lodMaxDistance.
                        index.js calls lod.update(camera, fog.far) right before every render.
  characters.js         20 driver heroes (CHARACTERS, makeCharacter)      -- contract in ART.md
  kart-bodies.js        8 cosmetic kart bodies (makeKartBody)             -- contract in ART.md
  comic.js              comic FX: BOOM/REKT bursts, coin rain, confetti   -- contract in ART.md
                        (words are clamped in the vertex shader to 15-23 % of the screen
                        height and kept whole inside the comic band, never over the HUD)
  skills-fx.js          hero skill visuals (bat, tongue, traps, parachute...) -- ROUND3 7.2
  name-tags.js          rival name tags (see "Render extras" below)
  fx.js                 particles (smoke, fire, sparks), skids, shields, blasts; renderer.event(e)
  preview.js            garage 3D card: createKartPreview(host, livery) (own small WebGL view)
  world/                track scenery per theme (world/themes/{lake,moon,city}), barriers,
                        gantry/grandstands, props
src/ui/index.js         DOM overlay: menu, garage, settings, HUD, results (+ ui.css)
  controls.js           touch (pointer events, multi-touch) + keyboard -> getInput()
  layout.js             HUD boxes of ROUND3 6.1 as data (layoutRects), tested for overlap
  minimap.js, icons.js, i18n.js (en + ka), roster.js (heroes / bodies for the garage),
  format.js (times, ordinals, settings defaults), telegram.js (WebApp helpers)
src/ui/lobby.js         online lobby screens (view only; driven by src/online.js)
src/audio/index.js      Web Audio: engine, sfx, music (procedural)
src/net/                online rooms (lazy chunk; supabase-js a further lazy chunk): config,
                        transport (Supabase / BroadcastChannel / memory), protocol, room,
                        interp, race-net -- contracts in NETCODE.md
tests/*.test.js         node:test suites
```

Dependency rule: `src/sim/**` imports only `src/sim/**` (no three, no DOM, no window,
no Date, no Math.random, no performance.now). render/ui/audio may import sim *helpers*
(math.js, liveries.js, track.js read-only functions, constants.js) but never mutate sim state.

## Data flow

```
 touch/keys ──> ui.getInput() ──┐ (polled once per sim tick)
                                v
 main loop:  acc += frameTime; while (acc >= DT) { input = ui.getInput(); recorder.push(input);
                                                   step(race, input);            // 1 tick = 1/60 s
                                                   prev = cur; cur = snapshot(race);
                                                   cur.events.forEach(audio.event) ; acc -= DT }
             alpha = acc / DT
             renderer.setState(prev, cur, alpha, playerId)   // interpolate prev->cur
             ui.updateHud(cur, playerId); audio.update(cur, playerId)
             race.phase === 'finished' -> ui.showResults(race.result)
```

- Sim runs at a fixed 60 Hz (`DT = 1/60`), at most 5 ticks per frame (no spiral of death).
- Render runs at display rate, interpolating positions linearly and angles with
  `lerpAngle` between the two latest snapshots.
- `state.events` holds only the events of the latest tick. main.js forwards the events of
  every tick (even when several ticks run in one frame). Renderer FX may also read
  `cur.events` (only the last tick's) or get them forwarded by main.js later.
- Replay: the full race is a pure function of `(seed, trackId, player livery, input log)`.

## Coordinates and conventions

- Metres, seconds, radians. three.js world == sim world: x, y (up), z.
- Heading `h`: forward = `(cos h, sin h)` in (x, z); right = `(-sin h, cos h)`.
  Increasing heading = turning RIGHT (clockwise seen from above). Steering right => yawRate > 0.
- three.js: a model whose nose points to +x gets `object.rotation.y = -heading`.
- Track tangent `t` = racing direction; normal `n = (-t.z, t.x)` points to the RIGHT;
  `lateral > 0` = right of the centerline.
- Lap distance `s` in [0, length), 0 = start/finish line. Race distance
  `progress = (lap - 1) * length + s` (negative on the grid, where lap = 0).

## Determinism rules (src/sim)

1. Fixed tick, inputs per tick, `createRng(seed)` is the only randomness (`state.rng`).
2. Use `sin, cos, atan, atan2` from `math.js` (LUT/series built from + - * / only).
   Allowed directly: + - * /, `Math.sqrt`, `abs`, `floor`, `round`, `min`, `max`, `imul`,
   `sign`. Forbidden: `Math.sin/cos/tan/atan2/exp/log/pow/hypot`, `Math.random`, `Date`.
3. Quantize persisted physics state with `q()` (1e-6) at the end of each step
   (`quantizeKart`). Items: quantize x/z/vx/vz/heading.
4. Iterate karts in id order; sorts must be total orders (tie-break by id).
5. Never read render/UI state. Snapshots are copies; the sim never reads them back.
6. Tick order is fixed in `race.step` (see the comment block at the top of race.js).

## Sim API

### math.js
`PI, TAU, HALF_PI, DEG, q(x), qStep(x, step), clamp, clamp01, lerp, invLerp, smoothstep,
sign, approach(x, target, maxDelta), wrapAngle(a) -> [-PI, PI), angleDiff(a, b),
lerpAngle(a, b, t), ipow(x, n), dampFactor(rate, dt), sqrt, sin, cos, atan, atan2,
headingOf(dx, dz), v2, v2add, v2sub, v2scale, v2dot, v2cross, v2len, v2lenSq, v2dist,
v2distSq, v2norm, v2rotate, forward(h), right(h), len2(x, z), dist2, distSq2`.

### rng.js
`createRng(seed: number|string) -> { next() [0,1), range(a, b), int(n), bool(), pick(arr),
fork(salt), getState(), setState(s) }`, `hashSeed(v)`.

### track.js
```
buildTrack(def, {spacing=1}) -> Track
Track = { id, name, laps, length, n, spacing,
  px, pz, py, pw (half-width), pr (run-off), tx, tz, nx, nz, dist, curv (1/m, >0 right bend),
  heading, bridge (Uint8Array 0/1)            // Float64Array[n] per sample, sample 0 = start line
  cpS[]                                       // s of each control point
  grid[8]   {slot, x, z, y, heading, i}       // slot 0 = pole; 2 per row, staggered
  boxes[]   {row, col, x, z, y, i}            // item box rows (4 per row)
  checkpoints[] (s values, [0] = 0)
  bridges[] {i0, i1, s0, s1}
  banners[] {x, z, y, heading, side, coin, i} // heading = road tangent there; side +1 right
  scenery   (from def: lake, stream, trees, mountains, paddock, bounds, groundY)
  def
  // bound helpers: nearestSample(hint,x,z), project(x,z,hint,out), progressAt(x,z,hint),
  //                surfaceAt(x,z,hint,out), sampleAt(s)
}
nearestSample(track, hint, x, z, window=40) -> index   // hint<0 => global search
project(track, x, z, hint=-1, out?) -> {i, s, lateral, along, halfWidth, runoff, height, tx, tz, nx, nz}
progressAt(track, x, z, hint) -> s
surfaceAt(track, x, z, hint=-1, out?) -> {surface:'road'|'kerb'|'grass'|'wall', height, i, s,
                                          lateral, edge (>0 = past wall line), wallLine, nx, nz}
   road: |lat| <= w; kerb: <= w + KERB_WIDTH(1.2); grass: <= w + 1.2 + runoff; else wall
sampleAt(track, s) -> {x, z, y, w, r, tx, tz, nx, nz, i}   // interpolated centerline
wrapS(track, s), raceProgress(track, lap, s), distanceToCenterline(track, x, z)
updateCheckpoint(track, kart, s) -> 'lap' | null   // mutates kart.lap / kart.lastCheckpoint
KERB_WIDTH, DEFAULT_RUNOFF, CHECKPOINT_COUNT (8)
```
Off-road height = road height of the nearest sample (terrain must be modelled to match
near the road). 'wall' = barrier / trees / water edge: the kart is pushed back.

Track definition (`tracks/*.js`): `{ id, name, laps, startCp, points:[{x,z,y,w,r?}],
bridges:[{cpFrom,cpTo}], boxRows:[{u}], banners:[{u,side,coin,offset?}], scenery:{...} }`
(`u` = fraction of the lap from the start line).

**Lake Forest** (`tracks/lake.js`): ~1011 m lap, clockwise. Main straight (start at cp 1),
fast right sweeper, lake-shore run (lake ellipse to the east, short run-off = wall at the
water), climb to the summit hairpin (~17 m radius, y ~9.5), downhill chicane, bridge over
the stream (cp 16-17, run-off 0.6 m = barriers), crest, a dip (y -1.2) and the final right.
Scenery: `lake {cx,cz,rx,rz,y}`, `stream {y,width,points[],pond}`, `trees [{x,z,r,density}]`
(renderer must reject trees with `distanceToCenterline < w + KERB_WIDTH + r + 3`),
`mountains [{x,z,h,r}]`, `paddock {x,z,w,d}`, `bounds`, `groundY`.

### RaceState (src/sim/race.js)
```
RaceState = {
  tick, seed, laps, track, rng,
  phase: 'countdown' | 'racing' | 'finished',
  countdownTicks,                 // ticks left until GO
  karts: Kart[8],                 // index == id; id 0 = player
  items: WorldItem[],
  boxes: [{id, x, z, y, activeAtTick}],   // active when activeAtTick <= tick
  events: Event[],                // this tick only
  positions: number[],            // kart ids by rank (1st first)
  finishedCount, playerId: 0, playerFinishTick, result: RaceResult|null, nextItemId
}
Kart = {
  id, name, x, z, y, heading, vx, vz, speed, yawRate, steer (-1..1), slip (rad), rpm, throttle,
  onGround, surface, lap (0 on grid, 1..laps), s, lateral, trackIndex, progress,
  lastCheckpoint, lapTicks[], place (1-based), finished, finishTick (-1),
  item: null|'rocket'|'oil'|'turbo'|'shield'|'bomb', itemCooldown, lookBack (last input.lookBack),
  shieldTicks, spinTicks,
  boostTicks, slowTicks, isPlayer, botSkill (0..1), livery:{color, coin, number},
  input (last input), gridSlot
}
WorldItem = { id, type:'rocket'|'oil'|'bomb', x, z, vx, vz, heading, owner, targetId, ttl,
              armTicks, trackIndex, s, dir (+1 with the race, -1 = rocket fired backward) }
Event = { type, ... }   // types and payloads: constants.js EVENT_TYPES
  countdown{n:3|2|1|0}, item_pickup{kartId,item,boxId}, rocket_fire{kartId,targetId,backward?},
  oil_drop{kartId,x,z}, bomb_drop{kartId,x,z}, turbo{kartId}, shield_on{kartId},
  hit{kartId,by,cause}, oil_spin{kartId,by}, bomb_explode{x,z,owner}, boost{kartId},
  shield_block{kartId,cause}, lap{kartId,lap} (lap 1 = first line crossing),
  finish{kartId,rank,tick}, collide{a,b,impulse} (b = -1 for walls), surface{kartId,surface}
```

### Sim functions
```
createRace({seed, track (Track or TrackDef), player:{livery, name}, botCount=7, laps?,
            playerGridSlot? (default last)}) -> RaceState
step(state, input) -> state       // exactly one tick; Input below (round 3: ROUND3.md 1.1)
snapshot(state) -> Snapshot       // plain copy: {tick, phase, laps, countdownTicks, positions,
                                  //   karts:[render fields incl. lookBack, itemCooldown], items,
                                  //   boxes:[{id,x,y,z,active}],
                                  //   events, result}
makeResult(state) -> RaceResult   // {seed, ticks, order, finishTicks[], playerRank,
                                  //  playerFinishTick, table:[{id,name,rank,finishTick,livery,
                                  //  isPlayer,bestLapTicks}], hash}
stateHash(state) -> 8-hex string

Input = {left:bool, right:bool, useItem:bool, lookBack?:bool (missing = false),
         gas?:bool (missing = auto-gas), brake?:bool|0..1, useSkill?:bool (edge), reset?:bool (edge),
         steer?: -1..1 (analog, overrides left/right), throttle?: 0..1 (overrides gas)}
Replay byte (ROUND3 1.2, `REPLAY_VERSION = 2`): bit0 left, bit1 right, bit2 useItem, bit3
lookBack, bit4 gas, bit5 brake, bit6 useSkill, bit7 reset; header `{v: 2, seed, track, livery,
log, hash}`. A log without `v` is version 1 and replays as auto-gas. Honest limit: v1 logs replay
under the current (round 3) rules, so hashes of races recorded before round 3 are not reproduced
bit for bit (none were stored).

Look back: while input.lookBack is held the chase camera faces backward (render reads
snapshot kart.lookBack) and a ROCKET used on that tick is fired backward
(items.useItem(state, kart, backward)): it targets the kart directly behind in the ranking
(targetBehind) and follows the track in reverse (dir -1), homing in when close. Oil and
bomb are dropped behind as always; turbo and shield ignore it. Bots return lookBack:true
for the tick they fire a rocket backward (a kart 3-25 m behind, nobody ahead in range).

kart.js:  createKart(opts) -> Kart; stepKart(kart, input, track, dt=DT) (mutates, ends with
          quantizeKart); collideKarts(state); quantizeKart(kart)
ai.js:    botInput(state, kart) -> Input   (pure w.r.t. state; randomness only via state.rng)
items.js: pickupBoxes(state); useItem(state, kart, backward=false); stepItems(state);
          rollItem(state, kart); hitKart(state, kart, cause, by) -> bool; targetBehind(state, kart)
replay.js: encodeInput/decodeInput (bit0 left, bit1 right, bit2 useItem, bit3 lookBack; logs
          recorded before bit3 existed decode with lookBack = false and replay unchanged), createRecorder()
          -> {push(input), length, toArray(), toBase64()}, encodeLog/decodeLog (base64),
          record(seed, log, {trackId='lake', track?, player?, botCount?, playerGridSlot?})
          -> RaceResult (alias run), verify(seed, log, claimed, opts) -> {ok, result, reason?}
```
Race end: all karts finished, or `FINISH_GRACE_TICKS` (12 s) after the player finishes, or
`MAX_RACE_TICKS` (6 min). Timers (`shieldTicks`, `spinTicks`, `boostTicks`, `slowTicks`,
`itemCooldown`) are decremented by race.step after items; kart.js only reads them.

## Render contract (src/render)
```
createRenderer(canvas, track, {quality:'low'|'medium'|'high', maxDpr=1.75, playerId=0}) -> {
  setState(prevSnapshot, snapshot, alpha, playerId?), resize(), setQuality(level), dispose()
}
makeKart({character, body, color, coin, number}, {hero}) -> THREE.Group   // nose +x, origin at ground centre;
  userData: {wheels[4] FL,FR,RL,RR, frontWheels[2], driver, dispose()}
```
Performance budget (cheap phones): DPR capped at 1.5-2 (`low` = 1), < ~120 draw calls,
instanced trees/banners/boxes, merged static geometry, at most one small shadow map
(player kart, `high` only), Lambert/basic materials, fog to hide the far plane.
All art procedural (canvas textures, generated geometry). No downloaded assets.

## UI contract (src/ui)
```
createUI(root, {onStart(livery, trackId), onRestart(), onMenu(), onToggleMusic(on), onToggleSfx(on)}) -> {
  showMenu(), showGarage(), showHud(), hideAll(), updateHud(snapshot, playerId),
  showResults(result), getInput() -> {left, right, useItem, lookBack}, getLivery(), setLivery(l)
}
```
Round 3 (ROUND3.md 6.5, current): `getInput() -> {left, right, gas, brake, useItem, useSkill,
lookBack, reset}` (all explicit; `useItem` / `useSkill` / `reset` true for one poll per press;
all false while paused; Auto gas setting sends `gas = !brake`), `event(e, playerId)`,
`layoutRects(w, h)`, `setTrack(track)`, `drawMap(snap, playerId)` (minimap only: used during
the online "Get ready" wait, before `updateHud` runs).
Online extras (round 3): handlers `netAvailable`, `onFriends()`, `onNetLobby()`, `onNetLeave()`;
methods `tr(key, vars)`, `addScreen(name, el, back)`, `showScreen(name)`, `setOnline(on, {isHost,
note})` (results: lobby / leave instead of retry / garage), `netNote(text, kind)` (HUD note);
`showResults(result)` with `result.online` records no local stats.
`getInput()` is polled once per sim tick; `useItem` is true for exactly one poll per press;
`lookBack` is true while the look-back button (or Q / B) is held.
Camera view (round 4, render-only): `ui.getCameraMode()/setCameraMode(m)/cycleCamera()` + `handlers.onCamera(mode)` -> `renderer.setViewMode('chase'|'close'|'helmet')`; button + key `C`; see ROUND3.md "Round 4".
Round-3 HUD (current): exact boxes in ROUND3.md 6.1 / `ui/layout.js`: ◀ ▶ bottom-left; GAS
(biggest) + BRAKE bottom-right, ITEM above GAS, SKILL left of ITEM, look-back under the
minimap (camera-view button left of it), RESET + pause top-right. The "pair" / "split" setting was replaced by Auto gas.
Older (round 2) text, kept for history: landscape layout (default "pair"): ◀ ▶ bottom-left; the big round SPELL button (>= 84 px,
item icon + name, "?" when empty, roll on pickup, pulse when ready, cooldown ring)
bottom-right; the look-back mirror button just above it (same right thumb). "split" layout:
▶ bottom-right, spell above it, look-back left of the spell. All controls are cartoon ink
buttons (ART.md). HUD shows a "LOOKING BACK" tag under the clock while held, and a one-time
hint toast the first time a kart sits close behind. Multi-touch via pointer events (steer,
spell and look-back each track their own pointers). Keyboard fallback (arrows/A/D, Space/E,
hold Q or B to look back).

## Audio contract (src/audio)
```
createAudio() -> { unlock(), update(snapshot, playerId), event(e), setMusic(on), setSfx(on), dispose() }
```
`unlock()` from a user gesture. Engine pitch from `kart.rpm` / `throttle`, squeal from
`|slip|`, surface rumble from `surface`. All sounds synthesized (Web Audio), no files.
Must be a silent no-op when Web Audio is unavailable.

## Liveries / coins (src/sim/liveries.js)
`COINS[{id, ticker, name, color, accent, glyph}]` with ids PEPU, DOGO, MOONCAT, BURNZ,
HODLR, GMOON, FROGZ, LAMBRO (all invented parodies), `coinById(id)`, `KART_COLORS`,
`BOT_PROFILES[7] {name, livery, skill}`, `DEFAULT_PLAYER_LIVERY`.

## Testing
`npm test` runs `node --test "tests/**/*.test.js"` (Node 22 does not accept a bare
directory argument). Sim modules must stay importable in Node (no DOM).

### End-to-end / QA hooks (src/main.js, not used by gameplay)
- `window.__BE` (always): `race`, `snapshot`, `track`, `renderer`, `ui`, `audio`, `quality`,
  `lastReplay`, `bestTime()`, `steerHint()`, `autoFinish(maxTicks)`, `fastForward(n)`.
- `window.__game` (only with `?test=1` in the URL), for Playwright runs:
  - `state()` -> `{screen, track, running, paused, phase, tick, lap, laps, finished, quality,
    autoGas, lang, hero, skill, skillCharge01, skillReady, skillTicks, resetTicks,
    resetCooldown, item, speed, reverse, camera, place, audioScene, result}`
  - `start(trackId='lake')` starts a race directly (skips the menus)
  - `autopilot(on)` lets the bot brain drive the player inside the normal real-time loop
    with on/off GAS / BRAKE (its analog pedals turned into presses by error diffusion), and
    it uses items, the hero skill and RESET; held look-back and tapped ITEM / SKILL / RESET
    from the HUD still apply
  - `lockQuality(level)` pins render quality (stops the auto-drop on software GPUs)
  - `tick(n, input?)` runs n sim ticks now (autopilot input, or a fixed
    `{left,right,gas,brake,useItem,useSkill,lookBack,reset}`; missing `gas` = auto-gas;
    edges only on the first tick), with the same event fan-out to audio / fx / HUD as the
    real loop (`simTick` in main.js), then shows results when the race is over
  - `press('item'|'skill'|'reset')` one tick with that button edge now; `pressLater(name)`
    queues the edge for the next real-time tick
  - QA only (they change sim state outside the input log, so such a race no longer
    verifies): `chargeSkill()` fills the skill meter, `giveItem(name)` sets the held item
  - `lastReplay` -> `{v: 2, seed, track, livery, log, hash}`
  - `online()` online room / race view (NETCODE.md "Integration checklist"), `render(on)`
    stops / resumes the 3D draw (sim + UI keep running; for several pages on one software GPU)
- URL: `?lang=ka|en` forces the UI language (also without `?test=1`). `?net=local`
  (BroadcastChannel rooms between tabs, `&netloss=0.2&netlag=120`), `?net=off`, `?room=CODE`.
- Every sim tick in the real loop and in `__game.tick` goes through `simTick(input)`, so
  the input log (replay) stays complete.
- Recipe used for the final check: `npm run build`, `npx vite preview --port <port>`,
  open `http://localhost:<port>/Jack/?test=1`, `__game.lockQuality('medium')`,
  `__game.start('lake')`, then `__game.tick(300)` in a loop until `state().finished`.
  Chromium needs `--use-angle=swiftshader --enable-unsafe-swiftshader --ignore-gpu-blocklist`
  in a GPU-less sandbox; frame rate there is meaningless.
- Final round-3 check (Nov 2026, `shots-kart/final3-*.png`): a full 3-lap Lake Forest race
  driven only by CDP touch (GAS held, steer from `__BE.steerHint()`, real item / skill /
  RESET taps, look-back held while firing) finished, and its `lastReplay` verified in Node
  with `replay.verify` (same hash, rank and finish tick). Taps while `itemCooldown > 0`
  (right after a pickup) or while spinning are ignored by design. Then two `?net=local`
  pages (one Georgian) raced 2 laps to identical results and back to the lobby.
  Note for scripts: the steering loop stops while a screenshot is taken, so the kart can
  run wide then; that is the harness, not the game.
- Real multi-touch from Playwright: `context.newCDPSession(page)` and
  `Input.dispatchTouchEvent` (`touchStart` lists every active point; `touchEnd` lists only
  the point(s) being RELEASED, otherwise Chrome lifts the wrong finger). Hold GAS with id 1,
  steer with id 2, tap ITEM / SKILL / RESET with id 3 (`[data-h="gas"]` etc. give the rects).
- Render extras (round 3 integration): `render/name-tags.js` draws the rival name tags
  (bots: hero driver name, online puppets: player name), max 7, nearest first, outlined
  canvas sprites of constant screen size that fade out from 26 m to 42 m and skip tags that
  would overlap a nearer one; only in the chase camera, never for the player.


## Realistic mode wiring (round 4, integrator)
- `src/mode.js`: `getMode/setMode/onModeChange/physicsForMode/modeParam`. `be.mode` (JSON string) is the
  setting; `?mode=realistic|cartoon` overrides for one page load. Graphics, HUD, audio and hero look follow
  the mode and are per player; the sim only sees `physics` ('arcade' | 'real').
- `main.js`: `curMode` at boot -> `createRenderer({mode})`, `createUI({mode, onMode})`, `audio.setMode`.
  `applyMode(m)` (menus only; the HUD greys the switch) hot-switches: `renderer.setMode(m)` swaps materials,
  lights, post and drops the kart pool (karts are rebuilt per style via `makeKart(..., {mode})`),
  `audio.setMode`, `ui.setMode`; the garage 3D preview is recreated with `{mode}`.
- Offline `startRace` uses `physics = physicsForMode(curMode)`; it is stored in the replay header
  (`lastReplay.physics`) and best times use `be.best.<track>[.real]` (realistic physics is ranked separately).
  Online races take `physics` from the room (`go.physics`), whatever the local mode.
- QA hook (`?test=1`): `__game.state()` has `mode`, `rendererMode`, `physics`. In software GL the realistic
  textures stream one slice per frame: `__game.render(false)` then `await __BE.renderer.ready`.

## Round 4 final check (Nov 2026, `shots-kart/real-final-*.png`)
- Offline 3-lap Lake Forest races through the hook (`?test=1&mode=realistic|cartoon`, autopilot, `tick(200)` loops)
  finished in both modes (realistic: `physics:'real'`, REAL PHYSICS chip on results; cartoon: arcade).
- Two `?net=local` pages (host realistic graphics + REAL physics, guest cartoon graphics) raced 1 lap in the
  real profile; both clients saw `cfg.physics === 'real'`, `race.physics === 'real'` and identical standings.
- Fixed in the final pass: `roomLink()` now drops `mode` as well as `test`, so a shared link no longer forces
  the host's graphics mode on the guest.
- Perf notes: draw calls fit the REALISM.md budgets; triangles on lake/moon low exceed 150k (shared scenery);
  the realistic code ships in the main bundle (not lazy); governor is on in realistic mode only.
- Known limits: stylised low-poly world, fat helmet-cam arms, no real-device profiling, no protocol version
  bump (an old client in a real room would desync instead of being refused).
