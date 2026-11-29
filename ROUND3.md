# Burn & Earn: ROUND 3 spec + contracts

Binding for every builder of this round. Read `DECISIONS.md` ("Round 3" is the founder's
word), `ARCHITECTURE.md` and `ART.md` first; where this file disagrees with them, this file
wins for round 3 and the owner of the touched module updates the older doc afterwards.

Founder feedback (phone play-test): copy Crazy Chicken Kart 2 more closely; add GAS and
BRAKE; add a RESET button that drops the kart from above; a separate hero SKILL; a throwable
BALL; meme-coin heroes must resemble their coins more and look much nicer; texts are hard
to read, visuals look bad; generate every detail carefully.

What we mirror from Crazy Chicken Kart 2 (feel only, all content original): pedals (gas,
brake/reverse) instead of auto-drive, tight arcade handling with no realism penalties,
a full weapon/extra slot filled from boxes, a put-me-back-on-track rescue, a compact HUD
(position + lap top-left, map top-right, item slot by the right thumb), seven rivals,
cheerful slapstick hits (short spins, never long stuns). No Moorhuhn characters, shapes,
names or item art: no chicken hero, no copied extras.

Hard rules unchanged: original procedural art only; `src/sim` deterministic (fixed 60 Hz,
`state.rng` only, trig via `sim/math.js`, no `Date` / `Math.random`, quantize with `q()`);
`npm test` and `npm run build` green; phone budget of ART.md section 0.

Priorities: **P1** must ship this round, **P2** ship if P1 is solid (cut without asking).

---

## 0. File ownership

| Builder | Owns (may edit) | Must not edit |
|---|---|---|
| **sim** | `src/sim/*` (new: `skills.js`, `reset.js`, `lineup.js`), `tests/*` for sim (`kart`, `race`, `determinism`, `sim-*`, `lookback`, new `tests/round3-*.test.js`) | render, ui, main |
| **ui** | `src/ui/*`, `tests/ui*.test.js` | sim, render |
| **heroes** | `src/render/characters.js`, `src/render/kart-bodies.js`, `src/render/kart-model.js`, `src/render/skills-fx.js` (NEW), `src/render/preview.js`, `tests/kart-bodies.test.js`, `tests/render-kart-fx.test.js` | world files, `render/index.js` |
| **world** | `src/render/world/*`, `src/render/fx.js`, `src/render/comic.js`, `src/render/index.js`, `src/render/toon.js`, `src/render/instance-lod.js` | hero files |
| **integration** | `src/main.js`, `src/lineup.js`, `src/audio/*`, `src/net/*` (minimal, section 9), `index.html`, docs (`ARCHITECTURE.md`, `README.md`) | everything else |

Shared read-only data lives in `src/sim/skills.js` and `src/sim/constants.js` (sim owns
them; everybody imports). If a contract here is wrong or missing, the builder who finds it
fixes it in THIS file in the same change and keeps the old shape working.

Every builder codes defensively against fields that are not there yet
(`snap.karts[i].skillCharge ?? 0`, `e.type` unknown => ignore), so modules can land in
any order.

---

## 1. Input contract (P1)

### 1.1 Input object (per tick)

```
Input = {
  left:bool, right:bool,
  gas?:bool,          // undefined = AUTO-GAS (legacy callers, old tests) == true
  brake?:bool|number, // true == 1; bots may pass 0..1
  useItem:bool,       // edge (true for one tick per press)
  useSkill?:bool,     // edge
  lookBack?:bool,     // held
  reset?:bool,        // edge
  steer?:number,      // analog -1..1, overrides left/right (bots)
  throttle?:number    // analog 0..1, overrides gas (bots)
}
```

Resolution in `kart.js` (exactly this):

```
throttle = input.throttle != null ? clamp(input.throttle, 0, 1)
         : input.gas === undefined ? 1 : input.gas ? 1 : 0
brakeIn  = input.brake === true ? 1 : typeof input.brake === 'number' ? clamp(input.brake, 0, 1) : 0
```

So every existing caller that passes `{left, right, useItem}` keeps auto-accelerating and
all existing tests keep their meaning.

### 1.2 Replay byte (one byte per tick, as before)

| bit | mask | field | since |
|---|---|---|---|
| 0 | 1 | left | v1 |
| 1 | 2 | right | v1 |
| 2 | 4 | useItem | v1 |
| 3 | 8 | lookBack | v1 |
| 4 | 16 | gas | v2 |
| 5 | 32 | brake | v2 |
| 6 | 64 | useSkill | v2 |
| 7 | 128 | reset | v2 |

```
// src/sim/replay.js
export const REPLAY_VERSION = 2;
encodeInput(input) -> byte          // bit4 = (input.gas === undefined || input.gas) ? 1 : 0
                                    //        (analog throttle: bit4 = throttle > 0.5)
                                    // bit5 = brakeIn >= 0.5
decodeInput(byte, version = REPLAY_VERSION) -> Input
  // version 1: {left, right, useItem, lookBack, gas:true, brake:false, useSkill:false, reset:false}
  //            (bits 4-7 are ignored: masked off)
  // version 2: all eight booleans explicit
createRecorder() -> {push, length, toArray, toBase64, version: 2}
record(seed, log, {version = REPLAY_VERSION, trackId, track, player, botCount, playerGridSlot, laps})
verify(seed, log, claimed, opts)    // opts.version as above
replayVersion(header) -> header?.v ?? 1
```

Replay header (what `main.js` stores in `lastReplay` and what a server will receive):

```
{ v: 2, seed, track, livery: {color, coin, number, character, body}, log: base64, hash }
```

`v` missing means 1. A version-1 log replays as AUTO-GAS (gas held on every tick, no
brake, no skill, no reset). Honest limit, write it in ARCHITECTURE.md: v1 logs replay
under the current rules, so result hashes of races recorded before round 3 are not
reproduced bit for bit (no stored results exist yet; nothing to migrate).

Tests (sim): v1 byte `0b0101` decodes with `gas:true`; a v2 byte round-trips all 8 bits;
`record(seed, v1log, {version:1})` finishes a race with a moving player; a live v2 race
with pedal/skill/reset inputs verifies from its log on every track.

### 1.3 UI polling

`ui.getInput()` returns all eight booleans, always explicit (`gas` is never undefined
from the UI). `useItem`, `useSkill`, `reset` are true for exactly one poll per press.
While paused it returns all false. **Auto-gas assist** is a UI setting only (section 6.6):
when ON the UI sends `gas = !brake`; the sim does not know about it.

---

## 2. Driving (P1)

All numbers are road, flat, no boost. Sim builder tunes inside the given ranges and pins
them with tests. Bots keep driving with analog `throttle` / `brake` and must lap about as
fast as before (existing `sim-feel` targets still pass).

| Behaviour | Target |
|---|---|
| Gas held from standstill | 0 -> 20 m/s in 2.6-3.4 s, top speed unchanged (~33 m/s) |
| Gas released (coast, engine braking) | extra engine-brake force `P.engineBrake = 420 N` when throttle == 0 and u > 1; 30 m/s -> 16-22 m/s after 3.0 s; never stops dead: below 2 m/s only rolling resistance |
| Brake held, moving forward | `P.brakeForce` 2600 -> 3400 N; 30 -> 0 m/s in 2.2-3.2 s; brake light on (`kart.brake > 0`) |
| Gas + brake together, no drift | brake wins: drive force 0 |
| Brake at standstill | once `|u| < 0.6 m/s` with brake held and gas off for `REVERSE_DELAY_TICKS = 12`, the kart reverses: drive `-0.45 * peakForce`, reverse top speed `P.reverseTop = 7 m/s`. `kart.reverse = true` while reversing |
| Reverse then gas | gas brakes the backward roll, then drives forward (no delay) |
| Steering in reverse | same wheel angle; the kart naturally backs the other way (bicycle model). No inversion in the UI |
| Player aids | `autoLift` and `steerBrake` are scaled by `P.manualAidScale = 0.5` when `input.gas` is an explicit boolean (the player has pedals now); unchanged for analog/legacy inputs |
| Grid start | karts stand still at GO until gas (or auto-gas) |
| Rocket start (P2) | first gas press edge inside `[GO - 18, GO + 12]` ticks gives `boostTicks = 45`, event `boost {kartId, cause:'start'}`. Holding gas through the countdown gives nothing. Bots: chance = `botSkill * 0.6` via `state.rng` at GO (one draw per bot, id order) |

### 2.1 Hop + drift (P1 hop/slide, P2 mini-turbo)

Trigger: BRAKE press **edge** while gas is held, `left != right`, `u > 12 m/s`, on the
ground, not spinning. Then:

- `kart.hopTicks = 10`: a 0.14 m cosmetic hop (`kart.hop` 0..1 render hint; physics stays
  grounded), event `hop {kartId}`.
- `kart.drift = -1 | +1` (direction of the steer at the trigger). While drifting the brake
  input does not brake; rear grip x `P.driftGrip = 0.80`; yaw assist towards the drift side
  `P.driftYaw = 0.55 rad/s`; steering the drift way tightens, the other way widens (never
  flips side); speed loss at most 6% per second versus the same arc without drift.
- Ends when: gas released, brake released AND no steer for 12 ticks, `u < 8`, wall hit,
  spin, reset. Event `drift_end {kartId, ticks}`.
- P2 mini-turbo: if the drift lasted `>= 66` ticks, ending it with gas still held gives
  `boostTicks = 36` and event `boost {kartId, cause:'drift'}`; `>= 132` ticks gives 60.
- `kart.driftTicks` counts the current drift (snapshot: sparks colour by tier).

Bots do not drift in round 3.

New kart fields (all quantized/integers, all copied to the snapshot): `gas` (bool, resolved
throttle > 0.5), `reverse`, `hop`, `hopTicks`, `drift`, `driftTicks`.

---

## 3. RESET (P1)

New module `src/sim/reset.js`:

```
export const RESET_COOLDOWN_TICKS = 180;   // 3.0 s from the trigger
export const RESET_DROP_HEIGHT    = 4.0;   // m above the road
export const RESET_FALL_TICKS     = 46;    // parachute descent (0.77 s)
export const RESET_BOUNCE_TICKS   = 14;    // one bounce, apex 0.30 m
export const RESET_SETTLE_TICKS   = 12;    // wheels down, no control yet
export const RESET_TOTAL_TICKS    = 72;    // 1.2 s without control
export const RESET_GHOST_TICKS    = 45;    // after control returns: no item/skill hits (kart blinks)
export const AUTO_RESET_TICKS     = 240;   // 4.0 s of a bad condition
export const AUTO_RESET_OUT_TICKS = 60;    // 1.0 s when out of the world
canReset(state, kart) -> bool
startReset(state, kart, reason)      // 'manual' | 'stuck' | 'wrong_way' | 'out' | 'flipped'
stepReset(state, kart)               // one tick of the sequence (called instead of stepKart)
watchKart(state, kart, input)        // auto-reset detectors + safe-point tracking
```

Manual: `input.reset` edge, allowed when `phase === 'racing'`, kart not finished,
`resetTicks === 0`, `resetCooldown === 0`. Spinning does not block it.

Sequence (`kart.resetTicks` counts down from 72):

1. Trigger tick: the kart is **lifted** (render shows a hook/balloon pop at the old place
   from the event) and teleported to the reset point at `y = road + 4.0`, heading = track
   heading there, all velocity 0, `spinTicks = boostTicks = slowTicks = 0`, drift cleared,
   active skill cancelled, held item and skill charge kept, `resetCooldown = 180`.
   Event `reset_start {kartId, reason, auto:bool, fromX, fromY, fromZ, x, y, z}`.
2. Ticks 72..27: parachute descent over `RESET_FALL_TICKS`: with `p` = 0 at the trigger
   and 1 at touchdown, `y = road + 4.0 * (1 - p) * (1 - p)` (fast first, soft at the end);
   `kart.onGround = false`.
3. Tick 26: touchdown, event `reset_land {kartId, x, z}`; ticks 26..13 one bounce
   (`0.30 * 4 * p * (1 - p)`), ticks 12..1 settle on the road.
4. `resetTicks === 0`: control returns, `ghostTicks = 45`.

During `resetTicks > 0`: input ignored, no kart-kart collision, no item/skill hits, no box
pickup, no skill charge, checkpoints/lap untouched, `kart.speed = 0`.
During `ghostTicks > 0`: immune to item/skill hits, collides normally.

**Reset point** ("last valid centerline point"): `kart.safeS` is refreshed on every tick
where the kart is on the ground on `road` or `kerb`, heading within 100 degrees of the
track direction, `speed > 2`, not spinning, not resetting. Placement = centerline sample at
`safeS`, but never ahead of where the kart is now: if `raceProgress(safeS) > kart.progress`
use the centerline sample nearest to the kart instead. The reset never changes `lap`,
`lastCheckpoint`, or adds progress. Lateral offset: 0; if another kart's centre is within
2.4 m of that spot try `+1.6`, `-1.6`, then 3 m further back (first free, fixed order).

**Auto-reset** (same code path, `auto:true`), counters per kart, each resets to 0 when its
condition is false:

| reason | condition (per tick) | fires after |
|---|---|---|
| `stuck` | racing, wants to move (`throttle > 0.2` or brake held) and `|speed| < 1.5 m/s` | 240 ticks |
| `stuck` (wall) | `surface === 'wall'` or `wallImpact > 0` on at least 180 of the last 240 ticks (`wallTicks` leaky counter: +1 on contact, -1 otherwise, floor 0) | counter 180 |
| `wrong_way` | heading more than 110 degrees off the track direction and `|speed| > 2`, or progress lower than 240 ticks ago by > 15 m | 240 ticks |
| `out` | past the wall line by > 3 m (`surfaceAt().edge > 3`), outside `track.scenery.bounds`, or `y < road - 3` | 60 ticks |
| `flipped` | airborne for more than 180 consecutive ticks, or `|roll| > 1.2 rad` for 60 ticks (the 2.5D physics cannot roll over today; this is the hook for it) | as stated |

Auto-reset ignores the cooldown. A player standing still with no pedal is never reset.
Bots: identical rules through the same `watchKart`; additionally `ai.js` sets
`reset:true` after 150 stuck ticks when the cooldown allows it (so bots recover a little
before the 4 s rule, like a human who knows the button).

Kart fields: `resetTicks, resetCooldown, ghostTicks, safeS, stuckTicks, wallTicks,
wrongTicks, outTicks, airTicks, resetCount`. Snapshot gets `resetTicks, resetCooldown,
ghostTicks`. `stateHash` mixes `resetTicks`.

Tests: manual reset lands on the road facing forward with no progress gain; cooldown
blocks a second press for 3 s; a kart parked against a wall with gas is auto-reset within
4.2 s; a kart driving backwards is reset after 4 s; no hit lands during reset/ghost; the
200-seed sweep still finishes with every bot; determinism with reset inputs.

---

## 4. Hero skills (P1)

### 4.1 The sim knows the hero now

- `src/sim/skills.js` (pure data + logic) exports `HERO_IDS` (the 20 ids, same order as
  `render/characters.js`; a test asserts the two lists are equal), `SKILLS`, `HERO_SKILL`,
  `skillOf(heroId)`, constants, `canUseSkill`, `useSkill`, `stepSkills`, `addCharge`.
- `src/sim/lineup.js`: the pure pick logic moved from `src/lineup.js`
  (`pickBotLineup(seed, playerSel, count)` with its own mulberry stream, **not**
  `state.rng`), plus `KART_BODY_IDS` as data (test asserts equality with the render list).
  `src/lineup.js` (integration) becomes a re-export; `applyLineup` stays and is idempotent.
- `createRace` sets `kart.hero` for everyone: player = `livery.character` (unknown or
  missing -> `'doge'`), bots = `pickBotLineup(seed, playerLivery)`, and writes
  `livery.character`, `livery.body`, `name` on the bots itself. Online puppets take
  `livery.character` from `makePuppet`.
- The replay header already carries `livery.character`, so server replays see the same
  skills.

### 4.2 Charge meter

```
SKILL_FULL = 1200                 // charge points; 1 point per racing tick = 20 s
SKILL_START = 300                 // every kart starts the race 25% charged
passive: +1 per tick, x (1 + 0.04 * (place - 1))   // last place: +28%; accumulate in 1/100 points (integers)
drifting: +2 per tick extra
overtake: +150 per position gained on track (the passed kart must be racing, not resetting,
          not finished), at most once per 120 ticks per kart
no charge while: countdown, finished, resetTicks > 0, spinTicks > 0, skillTicks > 0
on use: charge = 0. Event skill_ready {kartId} on the tick it reaches SKILL_FULL.
```

Use: `input.useSkill` edge with `skillCharge >= SKILL_FULL`, racing, not finished, not
spinning, not resetting, not already active. A press that cannot fire costs nothing.
Cooldown == the recharge: 20 s passive, about 13-16 s for an active mid-pack driver.

### 4.3 Six archetypes (identical numbers inside an archetype: heroes stay fair)

All skill hits use `hitKart(state, victim, 'skill', by)`: `SKILL_SPIN_TICKS = 48` (0.8 s,
half an item hit), speed x 0.6, a shield blocks it and is consumed, `ghostTicks`/reset/RAM
make the victim immune, and a victim gets `skillImmuneTicks = 120` (no second skill hit for
2 s: no chain stuns). Distances are kart-centre to kart-centre.

| Archetype | Variant | Effect (exact) |
|---|---|---|
| **BURST** | - | `boostTicks = 180` + `superTicks = 180` (3.0 s SUPER-boost, see 4.3.1; the turbo item is a 1.5 s normal boost). `skillTicks = 180`. |
| **SMASH** | `spin` | wind-up 8 ticks (telegraph), then every other kart within **4.5 m** takes a skill hit. `skillTicks = 24`. |
| **SMASH** | `push` | wind-up 8 ticks, then every other kart within **6.5 m**: +8 m/s velocity straight away from the user (same mechanism as collision impulses) and `slowTicks = 60`; no spin. World rockets/balls/bombs of other owners within 6.5 m are removed (bomb without explosion), event `item_pop {item, x, z}`. A shield blocks the push and is consumed. `skillTicks = 24`. |
| **GRAPPLE** | - | target = nearest racing kart ahead with track gap 6..45 m and straight distance < 50 m. Hit: `tetherTo = id`, `skillTicks = 84` (1.4 s), self `boostTicks = 84`, target `slowTicks = 48` (a shield blocks the slow, is consumed; the pull still works). Tether ends early when closer than 3 m. No target: `boostTicks = superTicks = 72`, `skillTicks = 72` (a miss still helps a little). Target `slowTicks = 72` (was 48). When the line lets go (reeled in < 3 m, or its time runs out) and the kart is on road/kerb heading within 60 degrees of the track: `boostTicks = superTicks = 90` slingshot (`grappleRelease`). |
| **TRAP** | `skin` | drops a `trap` world item 2.4 m behind: radius **2.0 m**, arms after 20 ticks, `ttl = 720` (12 s), owner immune for 60 ticks, first kart to touch it takes a skill hit (speed x 0.65 instead of 0.6) and the trap vanishes. Radius **2.5 m** (was 2.0). One trap per owner (a new one replaces the old). Self `boostTicks = superTicks = 90` (the slide away). `skillTicks = 90`. |
| **RAM** | `ram` | `ramTicks = 96` (1.6 s): immune to every item/skill hit (nothing consumed), `boostTicks = 60`, each kart whose centre comes within **2.2 m** takes one skill hit (once per victim per ram). `skillTicks = 96`. |
| **RAM** | `bounce` | jump: `vy` so that apex = 1.2-1.6 m and airtime = 54-66 ticks; `ramTicks` = until touchdown (immune, flies over karts, oil, traps, balls); on touchdown every other kart within **3.5 m** gets `slowTicks = 60` and speed x 0.7 (shield blocks). Steering works in the air at 50%. Event `skill_land {kartId, x, z}`. |
| **MAGNET** | - | needs an empty item slot (otherwise the press does nothing and keeps the charge). Steals the item of the nearest racing kart within **30 m** that holds one (shield on the victim blocks and is consumed; `ghost`/reset/RAM immune). Range **40 m** (was 30); the robbed kart gets `slowTicks = 60`. Nobody in range holds an item: `rollItem` for the user (one `state.rng` draw). `itemCooldown = 30`. Self `boostTicks = 60` either way. Events `skill_steal {kartId, from, item}` or `item_pickup {kartId, item, boxId:-1}`. `skillTicks = 30`. |

#### 4.3.1 Balance pass (integration, founder default: strengthen the weak, keep the strong)

New kart field `superTicks` (int, not in the snapshot): while `boostTicks > 0 && superTicks > 0`
the boost is a SKILL SUPER-boost: thrust `P.superForce = 2100 N` (normal boost 1500), fades
at `P.superTopSpeed = 46 m/s` (normal 42), rev limiter 20200 rpm, and tyre grip x
`P.superGrip = 1.4`, fading out over its last 30 ticks (it can corner on it; without the grip
a longer boost only made the karts brake or slide off, worth nothing). Cleared with the boost
(hits, reset). Bots (`ai.js`): during a super-boost their corner profile uses aLat x 1.35,
but they plan to be back on the normal profile where the super grip ends (braking envelope
4 m/s^2 over the distance it still covers).

Measurement: `tests/round3-bots.test.js` balance setup (autopilot hero with botSkill 0.75,
2 laps, grid slot `seed % 8`), 100 seeds x 3 tracks = 300 races per archetype, average
finishing place (lower is better; noise about +-0.15). NONE = the same hero never pressing
the skill.

| Archetype | before | after |
|---|---|---|
| SMASH spin | 4.18 | 4.48 |
| RAM ram | 4.35 | 4.52 |
| BURST | 4.89 | 4.50 |
| GRAPPLE | 5.06 | 4.68 |
| SMASH push | 4.43 | 4.73 |
| RAM bounce | 4.27 | 4.79 |
| TRAP | 4.78 | 4.88 |
| MAGNET | 4.77 | 4.89 |
| NONE (no skill) | 5.05 | 5.30 |
| **spread** | **0.88** | **0.41** |

(The strong skills did not change; their averages moved because every bot in the field now
also has the stronger BURST / GRAPPLE / TRAP / MAGNET.)

### 4.4 The 20 heroes

`SKILLS[id] = {id, hero, name, archetype, variant, icon, color}`; `HERO_SKILL[heroId] = id`.
`icon` is one of the 8 behaviour icons (`burst, smash, pop, grapple, trap, ram, bounce,
magnet`); `color` = hero accent. Names are English source strings; `ui/i18n.js` adds the
Georgian ones under `skill_<id>`.

| Hero | Skill id | Name | Archetype / variant | Flavour visual (skills-fx.js) |
|---|---|---|---|---|
| doge | `much_wow` | Much Wow | BURST | gold speed lines, floating "WOW" "MUCH FAST" words |
| turbo | `leg_day` | Leg Day Launch | BURST | toad kicks off, green shock ring behind |
| neiro | `zoomies` | Zoomies | BURST | pink paw-print trail, wagging blur |
| fart | `gas_gas` | Gas Gas Gas | BURST | green puff cloud trail (harmless) |
| bonk | `bonk_bat` | Bonk Bat | SMASH spin | wooden bat sweeps a full circle, "BONK!" burst |
| goat | `headbutt` | GOAT Headbutt | SMASH spin | golden horn arc, crown sparkle |
| pnut | `nut_cracker` | Nut Cracker | SMASH spin | giant peanut slam, shell shards |
| popcat | `sonic_pop` | Sonic Pop | SMASH push | mouth snaps to a huge O, expanding ring, "POP!" |
| mog | `mog_stare` | Mog Stare | SMASH push | pixel shades drop, cyan pixel shockwave |
| pepe | `tongue_grapple` | Tongue Grapple | GRAPPLE | long pink tongue to the target |
| fwog | `sticky_lick` | Sticky Lick | GRAPPLE | short wobbly tongue with a splat tip |
| mew | `yarn_hook` | Yarn Hook | GRAPPLE | blue yarn line and ball |
| pengu | `ice_slide` | Ice Slide | TRAP `ice` | belly-slide pose, shiny ice patch |
| brett | `chill_puddle` | Chill Puddle | TRAP `goo` | blue goo puddle with bubbles |
| wif | `hat_trap` | Hat Trap | TRAP `hat` | pink beanie on the road |
| floki | `viking_ram` | Viking Ram | RAM ram | horned shield at the nose, steel streaks |
| shib | `samurai_dash` | Samurai Dash | RAM ram | red headband trails, slash lines |
| moodeng | `boing` | Boing Bounce | RAM bounce | squash and stretch jump, splash ring on landing |
| not | `coin_magnet` | Coin Magnet | MAGNET | blue horseshoe magnet, the stolen icon flies over |
| dogs | `fetch` | Fetch! | MAGNET | ink doodle dog runs out and brings the item back |

### 4.5 State, events, order

Kart fields: `hero, skill (id), skillCharge (int, 1/100 points; full = SKILL_FULL * 100),
skillTicks, skillWindup, ramTicks, tetherTo (-1), skillImmuneTicks, overtakeCd`.
Snapshot adds `hero, skill, skillCharge01 (0..1), skillReady (bool), skillTicks, ramTicks,
tetherTo`. `stateHash` mixes `skillCharge` and `skillTicks`.

Events (append to `EVENT_TYPES`):

```
skill_ready {kartId}
skill_use   {kartId, skill, hero, archetype, variant, targetId (-1 if none)}
skill_hit   {kartId (victim), by, skill}          // plus the usual hit {cause:'skill'}
skill_end   {kartId, skill}
skill_land  {kartId, x, z}
skill_steal {kartId, from, item}
item_pop    {item, x, z}
trap_drop   {kartId, x, z, skin}
reset_start / reset_land (section 3), hop {kartId}, drift_end {kartId, ticks},
ball_throw {kartId, backward}, ball_bounce {item, x, z}, boost gains optional cause
// added by sim (round 3, already emitted):
reset_lift  {kartId, reason, auto, x, y, z}   // same tick as reset_start: the OLD place (hook / balloon)
reset_drop  {kartId, x, y, z}                 // same tick: the NEW place 4 m up (parachute opens)
ball_hit    {kartId (victim), by, item, x, z} // before the usual hit {cause:'ball'} (also when a shield blocks)
brake_skid  {kartId, speed}                   // pedal brake >= 0.5 above 10 m/s: on the edge, then every 20 ticks
reverse     {kartId, on}                      // kart.reverse toggled
```

Sim notes (round 3): the brake pedal also cancels boost thrust (`thrust *= 1 - brake`);
a kart whose centre is within 0.3 m of the barrier line counts as wall contact for the
`stuck (wall)` counter; the GRAPPLE pull acts along the kart's nose (not straight at the
target), only beyond 8 m, below 36 m/s and while not braking, and an early release (< 3 m)
also ends the tether boost; a bounce-skill kart in the air skips kart-kart collisions.

`hit.cause` may now be `'rocket' | 'bomb' | 'ball' | 'skill' | 'trap'`.

Tick order in `race.step` (replaces the comment block at the top of race.js):

```
1. tick++, clear events            2. countdown (records gas edge for the rocket start)
3. per kart by id: input -> watchKart (auto-reset) -> reset edge
     resetting: stepReset, skip the rest of 3
     else: useItem -> useSkill -> stepKart -> surface / wall events
4. collideKarts (skips resetting karts; RAM contact hits happen here)
5. progress / checkpoints / laps / finish
6. stepItems (rocket, oil, bomb, ball, trap) -> pickupBoxes -> stepSkills (wind-ups,
   tether, ram, bounce landing)
7. timers (shield, spin, boost, slow, itemCooldown, skillTicks, ramTicks, ghostTicks,
   skillImmuneTicks, resetCooldown, hopTicks, overtakeCd)
8. ranking -> overtake charge + passive charge -> race end check
```

Bots (`ai.js`, one decision per tick, randomness only via the existing `dice`): use the
skill when charged and: BURST on a straight (`|curv|` small for 40 m) ; SMASH a kart inside
80% of the radius; GRAPPLE a valid target; TRAP a kart 3-14 m behind; RAM a kart 2-8 m
ahead; bounce: a kart/oil/trap 4-10 m ahead; MAGNET with an empty slot and a holder in
range. Reaction delay 12-40 ticks scaled by `1 - botSkill`.

Tests: one per archetype/variant with hand-placed karts (radius edge inside/outside,
shield block, immunity window, charge reset), charge reaches full in 1200 +- 5 ticks for
the leader, overtake bonus, MAGNET with a full slot keeps the charge, every hero id maps
to a skill, full-race determinism with skill inputs, 200-seed sweep unaffected.

---

## 5. Items (P1: BALL)

`ITEM_TYPES = ['rocket', 'oil', 'turbo', 'shield', 'bomb', 'ball']` (append only: indexes
are wire/hash codes; `ITEM_CODE.ball = 6`).

### 5.1 BALL

```
BALL_THROW_SPEED = 24      // m/s added to the kart's forward speed (min result 26, cap 52)
BALL_BACK_SPEED  = 22      // m/s against the race direction when thrown looking back
BALL_MIN_SPEED   = 16      // never rolls slower (keeps it lively)
BALL_RADIUS      = 0.6     // hit distance to a kart centre: 1.5 m
BALL_TTL         = 360     // 6 s
BALL_ARM_TICKS   = 30      // cannot hit its thrower before that
BALL_RESTITUTION = 0.9     // speed kept per barrier bounce
BALL_SPIN_TICKS  = 54      // 0.9 s spin for the victim, speed x 0.6
BALL_MAX         = 6       // on track; the oldest is removed
```

Thrown from 1.8 m ahead of the nose (behind the tail when `lookBack`), heading = kart
heading (or `+ PI`). Each tick: move, follow the road height (render adds the hop arc),
and when the next position is `surfaceAt(...) === 'wall'` reflect the velocity about the
track normal there and multiply by 0.9 (event `ball_bounce`). It rolls over grass
unslowed, ignores oil/traps, is destroyed by a bomb blast. First kart within 1.5 m:
`hitKart(..., 'ball', owner)` then the ball is gone; shield blocks (ball gone). After
`BALL_ARM_TICKS` it can hit its thrower too (that is the joke). Karts in reset / ghost /
RAM are passed through. World item: `{type:'ball', x, z, vx, vz, heading, owner, ttl,
armTicks, trackIndex, s, bounces}`, quantized like the others.

### 5.2 Final item table

| # | Item | What it does | Weight leader -> last (`t` = 0..1) | HUD icon (original SVG, 64 box, ink outline 3 px) | Label en / ka |
|---|---|---|---|---|---|
| 1 | rocket | homing at the kart ahead; backward when looking back | `0.05 + 0.33 t` | white rocket, red nose and fins, yellow flame, diagonal | Rocket / რაკეტა |
| 2 | oil | slick dropped behind, 1.2 s spin | `0.28 - 0.21 t` | black blob with a violet-cyan sheen and one drop | Oil / ზეთი |
| 3 | turbo | 1.5 s boost ("to the moon") | `0.07 + 0.37 t` | small rocket crossing a yellow moon, speed dashes | Turbo / ტურბო |
| 4 | shield | blocks one hit, 8 s | `0.22 - 0.15 t` | cyan bubble with a white highlight and a gold star | Shield / ფარი |
| 5 | bomb | dropped behind, 1.5 s fuse, 4 m blast | `0.20 - 0.14 t` | round violet-black bomb, lit orange fuse, angry eyes | Bomb / ბომბი |
| 6 | ball | thrown, bounces off barriers for 6 s, 0.9 s spin | `0.18` | bouncy ball: orange with a cream zigzag band, two motion arcs | Ball / ბურთი |

Weights are normalised by their sum (1.00 for the leader, 1.20 for last). The ball must
not look like any sports brand ball or a known game item: orange + cream zigzag only.
Bots: throw the ball forward at a kart 6-40 m ahead on a straight, backward (lookBack) at
a kart 3-25 m behind when nobody is ahead in range.

---

## 6. HUD layout (ui, P1)

Phone landscape only. All boxes are **left, top, width x height** in CSS px measured
inside the safe area (add `--sl/--sr/--st/--sb`). Build the HUD from CSS variables so the
two reference sizes below come out exactly and sizes interpolate between them
(`clamp()` on `vh`); below 360 px height use the 740x360 column scaled by `height / 360`
but never below the minimum sizes in 6.3.

### 6.1 Exact boxes

| Element | 844 x 390 | 740 x 360 | Notes |
|---|---|---|---|
| Position badge (`3rd /8`) | 10, 8, 96 x 56 | 8, 8, 88 x 52 | digit 44 / 40 px, ordinal + total 16 px |
| Lap pill (`LAP 2/3`) | 10, 68, 96 x 26 | 8, 64, 88 x 24 | 16 / 15 px bold on a solid ink pill |
| Timer pill | 356, 8, 132 x 30 | 310, 8, 120 x 28 | 18 / 17 px tabular digits |
| Lap time line | 372, 42, 100 x 18 | 320, 40, 100 x 18 | 14 px, outlined |
| Status tag (LOOKING BACK / REVERSE) | centred, top 64, h 24 | centred, top 60, h 22 | 14 px pill, only one at a time |
| RESET button | 622, 8, 48 x 48 | 536, 8, 48 x 48 | parachute icon + cooldown ring; hit slop 4 |
| Pause button | 680, 8, 44 x 44 | 592, 8, 44 x 44 | hit slop 4 |
| Minimap | 738, 8, 96 x 96 | 644, 8, 88 x 88 | solid dark panel, 3 px ink border |
| LOOK-BACK button | 786, 112, 48 x 48 | 684, 102, 48 x 48 | right edge under the map; held |
| CAMERA button (round 4) | 732, 112, 48 x 48 | 630, 102, 48 x 48 | left of look-back; tap cycles CHASE / CLOSE / HELMET, key `C` |
| ITEM button (round) | 748, 168, 84 x 84 | 650, 156, 80 x 80 | icon + 14 px name pill at its bottom edge |
| SKILL button (round) | 648, 198, 76 x 76 | 558, 180, 72 x 72 | charge ring, "READY" pill when full |
| BRAKE pedal | 636, 284, 84 x 96 | 548, 264, 78 x 88 | red, label 15 px |
| GAS pedal | 730, 260, 104 x 120 | 636, 244, 96 x 108 | green, label 18 px, biggest control |
| Steer LEFT | 10, 284, 96 x 96 | 8, 264, 88 x 88 | |
| Steer RIGHT | 120, 284, 96 x 96 | 108, 264, 88 x 88 | |
| Speedometer | 366, 318, 112 x 62 | 318, 296, 104 x 58 | number 22 px, `km/h` 14 px; never under a thumb |
| Wrong-way pill | centred, top 150, h 36 | centred, top 138, h 32 | 18 px |
| Countdown / comic words | inside 240..604 x 70..250 | inside 210..530 x 64..230 | never over buttons |
| Toasts | centred, top 96, max 300 x 32 | centred, top 90, max 280 x 30 | 15 px, one line, ellipsis |

Checked by script for overlap: no two boxes intersect and all are inside the screen at
both sizes; every touch control is at least 6 px from any other box; only the stacked
text groups (position/lap, timer/lap time/status tag) sit 2-4 px apart. The status tag is
200 px wide, the wrong-way pill 240 px (both centred). The
right-thumb cluster (gas, brake, item, skill) sits inside a 200 x 220 arc from the bottom
right corner; nothing covers the minimap, speedometer or position/lap. A `tests/ui`
test must assert this with the table as data (rect intersection = none, for both sizes).

### 6.2 Touch behaviour

- GAS and BRAKE are held controls sharing one pointer logic like the steer pair: a thumb
  sliding from GAS to BRAKE switches pedals without lifting.
- **Thumb roll**: a pointer that went down on GAS and moves onto ITEM or SKILL fires that
  button once and keeps the gas held (the thumb can tip over without lifting). Moving back
  and in again fires again only after leaving the button rect.
- ITEM, SKILL, RESET are edge buttons (pointerdown). LOOK-BACK is held.
- Multi-touch: each control tracks its own pointer ids; `releaseAll` on blur/hidden.
- Keyboard: `Up / W` gas, `Down / S` brake, `Left Right / A D` steer, `Space / E` item,
  `Shift / F` skill, `R` reset, `Q / B` look back, `C` camera view. (`Up / W / Enter` no longer use the item.)
- Haptics (Telegram): light on pedal down, medium on item/skill, heavy on reset landing.

### 6.3 Button content and states

- GAS: pedal shape, green `#2fd35a` face, label `GAS` / `გაზი`; pressed = darker, 4 px down.
- BRAKE: red `#ff4d4d`, label `BRAKE` / `მუხრუჭი`; while `kart.reverse` the label is `R` and
  the status tag shows `REVERSE` / `უკუსვლა`.
- ITEM: grey + `?`-free empty state (an empty dashed slot, no question-mark block); with an
  item: big icon (60% of the button) and the item name in a 14 px pill; roll animation on
  pickup; cooldown ring.
- SKILL: hero accent colour, behaviour icon; ring fills clockwise with `skillCharge01`;
  not ready = 55% dim with the percentage hidden (ring only); ready = full colour, pulse,
  `READY` / `მზადაა` pill (14 px); active = ring drains over `skillTicks`. The full skill
  name appears as a toast on use and on the garage hero card (name + one-line effect).
- RESET: orange `#ff9f1c`, parachute icon; during the 3 s cooldown a ring drains and the
  button is 50% dim; during the drop the centre banner shows `RESET` with a parachute.
- Minimum touch size 48 x 48 (pause 44 x 44 + slop). Every control has the ink border
  (3 px) and the pressed drop shadow of ART.md.
- Auto-gas ON: the GAS pedal is hidden, BRAKE takes the GAS box, nothing else moves.

### 6.4 Text + contrast rules (apply to EVERY screen: menu, garage, tracks, settings, results, HUD)

- No readable text under **14 px CSS** anywhere. Body 15-16 px, buttons >= 16 px, titles
  >= 22 px. Remove every `clamp()` whose minimum is below 14 px (`.be-laptime`, `.be-lbtag`
  and friends).
- No network fonts. Display stack (already `--comic`) with weight 800-900 for labels; body
  stack `system-ui, -apple-system, 'Segoe UI', Roboto, 'Noto Sans Georgian', 'BPG Arial',
  sans-serif` weight 600+. Georgian strings must fit: test both languages at 740 x 360; a
  label that does not fit is shortened in i18n, never shrunk below 14 px.
- Text over the 3D view is always one of: (a) on a solid pill/panel (`#1b1030` at >= 88%
  opacity, or a solid colour) or (b) outlined: `-webkit-text-stroke: 3px #1b1030;
  paint-order: stroke fill;` plus `text-shadow: 0 2px 0 #1b1030`. No translucent glass
  under 80% opacity behind text, no gradient-clipped text without an ink stroke.
- Contrast >= 4.5:1 for text against its own pill/panel. Approved pairs: paper `#fffaf0`
  on ink `#1b1030`; ink on `#ffd23f`; ink on `#2fd35a`; ink on `#ff9f1c`; ink on
  `#61f3ff`; white on `#c81e3a`; white on `#3a3cff`. Do not put white on yellow, orange,
  light green or cyan.
- Numbers that change every frame use `font-variant-numeric: tabular-nums`.
- One line per label, no wrapping inside buttons; ellipsis for names (max 12 chars shown).
- Icons carry meaning together with a text label at least once (garage/help); on the HUD
  the pedals and item name always have text.

### 6.5 UI contract changes

```
createUI(root, {..., onToggleAutoGas?(on)}) -> {
  ..., getInput() -> {left, right, gas, brake, useItem, useSkill, lookBack, reset},
  updateHud(snapshot, playerId), event(e, playerId), layoutRects(w, h) -> {name: {x, y, w, h}}
}
```

`updateHud` reads from the player's snapshot kart: `item, itemCooldown, skill, hero,
skillCharge01, skillReady, skillTicks, resetTicks, resetCooldown, reverse, gas, brake,
drift, speed, place, lap`. `event` reacts to: `skill_ready` (pulse + haptic), `skill_use`
(toast with the skill name when it is the player; small "!" warning when the player is
`targetId`), `skill_steal` (toast "item stolen" for the victim), `reset_start` (banner;
`auto:true` adds the reason: stuck / wrong way / off track), `reset_land`, `hop`.
Skill metadata comes from `src/sim/skills.js`. Icons for the 8 skill behaviours and the
ball live in `src/ui/icons.js` (`SKILL_ICONS`, `ITEM_ICONS.ball`), original SVG, same ink
style as the existing ones.

### 6.6 Settings

Replace the "pair / split" control-layout row with **Auto gas** (`settings.autoGas`,
default **false**; i18n `auto_gas` = "Auto gas" / "ავტო გაზი", hint line "The kart
accelerates by itself; brake still works"). An old stored `settings.controls` is ignored.
First race only: a 3-step coach overlay (GAS, BRAKE = reverse when stopped, RESET) with
14 px+ text, dismissed by touching GAS.

New i18n keys (en + ka): `gas, brake, reverse, skill, ready, reset, reset_stuck,
reset_wrong_way, reset_out, item_ball, item_stolen, auto_gas, auto_gas_hint, coach_gas,
coach_brake, coach_reset`, `skill_<id>` x 20 and `skilldesc_<archetype>[_variant]` x 8.

---

## 7. Visual quality rules

### 7.1 Heroes: recognisable and much nicer (heroes builder, P1)

The coin is recognised by **species + one or two signature cues + colour + the ticker in
our own lettering**. Never trace or reproduce coin logos, mascot drawings, photos or meme
images; no real people. Each hero below must pass the "silhouette test" (recognisable as
its idea from the black silhouette of head + prop at 64 px) and the "ticker test" (the
ticker is readable on the kart plate/flag at chase-camera distance).

| Hero | Must-have cues (original design) |
|---|---|
| doge | shiba: golden coat, cream cheek/muzzle mask, curled tail, raised brows and a side-eye glance; no prop |
| shib | red-orange shiba, sharper cheek tufts, red headband with long tails, determined brows |
| pepe | green frog, wide head, heavy half-closed eyelids, big soft lips (our "Lippo" look), no smug-face copy |
| bonk | orange dog, tongue out, wooden bat on the shoulder, bandage on one ear |
| wif | tan dog with a knitted pink beanie pulled low (the hat is the cue), calm eyes |
| floki | dog with a horned steel helmet, braided fur "beard", round shield on the kart |
| brett | blue blob-frog, hoodie, relaxed half smile, chunky sneakers on the pedals |
| popcat | cream cat, mouth as a round "O" that pops open (animated on bumps and on the skill) |
| mog | grey cat, deadpan face, pixel shades (8-bit steps) that drop on overtakes |
| mew | tiny white cat, pink ears and nose, huge eyes, booster seat |
| turbo | muscular toad, racing goggles, red sweatband |
| fwog | small pale-green frog, eyes pointing two ways, tiny smile |
| neiro | fluffy cream shiba pup, round cheeks, pink collar, constant wag |
| pnut | russet squirrel, huge tail arc behind the seat, peanut in one paw |
| moodeng | round baby pygmy hippo, shiny grey-violet skin, pink cheeks, open-mouth sass |
| pengu | round navy penguin, white belly, orange beak and feet, striped scarf |
| goat | white goat, curled golden horns, tiny crooked crown, goatee |
| not | a gold coin body with noodle arms and legs, face embossed on the coin, blue edge accent; **no** real coin logo on it |
| dogs | white doodle dog drawn in wobbly black ink lines, one black ear patch |
| fart | friendly green cloud with a face, swirl cheeks, little trailing puffs |

Quality bar for every hero and kart body:

- Head >= 45% of the hero height; eyes >= 22% of the head width with white, iris, pupil and
  a highlight dot; brows and mouth are separate animated parts (idle blink every 2-5 s,
  expressions: happy, focused, smug, angry, dizzy, cheer, plus one skill pose).
- Smooth silhouettes: spheres >= 16 x 12 segments on the player's `full` model, 10 x 8 on
  `lite`; no visible faceting on heads; no z-fighting decals (offset or bake into texture).
- Inverted-hull ink outline on head, body and kart (thickness constant in screen space
  within 1-2.5 px at chase distance); 4-band toon ramp on faces; coloured shadows.
- Every hero has: a two-tone body, an accent colour used at least twice, and its ticker on
  the kart plate (canvas texture >= 256 x 96, letters >= 60% of the plate height, ink
  stroke, max 7 characters).
- Budget: player `full` hero + kart <= 14 draw calls, bots `lite` <= 6 each, shared
  materials through `toon.js` caches, textures <= 512 px per hero.
- Preview (`preview.js`) and garage face (`ui/art.js` via the existing `heroFace`) must
  show the same cues; if the ui builder needs new face art data, heroes exports it from
  `characters.js` (`CHARACTERS[i].cues`), ui only reads it.

### 7.2 skills-fx.js (heroes builder, NEW) and its wiring (world builder)

```
// src/render/skills-fx.js
createSkillFx(scene, {quality, getKartObject(kartId) -> THREE.Object3D|null}) -> {
  event(e, snapshot),             // skill_use / skill_hit / skill_end / skill_land / skill_steal /
                                  // trap_drop / reset_start / reset_land / hop / drift_end
  sync(prevSnap, snap, alpha, dt),// tethers, ram shields, parachutes, drift sparks, traps
  reset(), dispose()
}
```

It renders: the 20 flavour visuals of 4.4 (8 behaviour rigs, re-skinned by `SKILLS[id]`),
the trap world items (`snapshot.items` with `type === 'trap'`, by `skin`), the RESET
parachute (striped canopy in the hero accent colour + 4 lines, opens on `reset_start`,
collapses on `reset_land`, dust ring + squash on landing, blink while `ghostTicks > 0`)
and drift sparks (blue < 66 ticks, orange >= 66, pink >= 132). Pooled objects only, no
allocation per event after warm-up, <= 10 extra draw calls in the worst case, everything
disposed in `dispose()`.

`render/index.js` (world) creates it after the karts, forwards `event(e)` and calls
`sync` every frame; it applies `kart.y`, `hop` (visual lift `0.14 * sin`), `resetTicks`
(hide skid marks, no dust) and keeps the chase camera sane during a reset: the camera
eases to the new position over 0.35 s and looks down 10 degrees more while the kart
hangs, and it does not flip for a `lookBack` while `resetTicks > 0`.

`render/fx.js` (world): the BALL (`snapshot.items` `type === 'ball'`: orange + cream
zigzag sphere 0.6 m radius, real rolling rotation from its velocity, hop arc
`|sin|`-shaped 0.5 m per 6 m travelled, squash on `ball_bounce`, ink outline, blob
shadow), `item_pop` puff, ball hit burst ("BONK!"/"POW" via comic.js), max 6 instanced.

### 7.3 World + 3D text readability (world builder, P1)

- Trackside text only where it can be read: banners/signs show at most **6 characters**
  (a ticker or one word), letter height >= 55% of the board, world letter height >= 0.6 m,
  ink stroke >= 6% of the letter height, one of the approved contrast pairs of 6.4.
  Texture >= 512 x 128 for a 4 x 1 m board, mipmaps on, anisotropy `min(4, max)`,
  `LinearMipmapLinearFilter`. Delete small-print lines, slogans and fake URLs on boards.
- Start gantry: one word (`START`) + the lap count, letters >= 1.0 m.
- Kart name tags (if shown): canvas sprite 256 x 64, 40 px weight 900, 8 px ink stroke,
  shown for karts 6-40 m away, never for the player, max 4 at once (nearest first).
- Clean look: no z-fighting (road lines, kerbs, decals use `polygonOffset` or sit 2 cm
  up), no shimmering thin geometry far away (fade or LOD it), no texture stretched more
  than 2x, fog colour = horizon colour, road markings crisp (texture >= 1024 across the
  road width tile), kerb stripes >= 1 m long.
- Comic words (`comic.js`): 2 colours + ink stroke, >= 9% of the screen height tall,
  on screen >= 0.7 s, never more than 2 at once, never over the HUD boxes of 6.1.
  New words: `BONK!` (ball/bat), `POP!`, `YOINK!` (magnet), `SPLAT`, `BOING`, `RESET`.
- Item boxes keep the gift-box look (no "?" block).

### 7.4 Audio (integration, P1 minimal)

All synthesized. New cues on events: engine now follows the real throttle (idle burble when
coasting, deceleration pops on lift-off), brake squeal when `brake > 0.6` and speed > 8,
reverse beep-whirr while `reverse`, `hop` blip, drift sizzle while `drift != 0`,
`reset_start` (slide whistle up), parachute flutter, `reset_land` (boing + thud),
`skill_ready` chime (player only), `skill_use` per behaviour (8 short stingers),
`ball_throw` whoosh, `ball_bounce` rubber boing (rate-limited to 1 per 80 ms), ball hit bonk,
`skill_steal` cash-register blip, `item_pop`.

---

## 8. Integration contract (`src/main.js`)

- `simTick(input)` records and steps the full 8-field input; `lastReplay` gets `v: 2`.
- `botPlayerInput()` (autopilot / `__game.tick`) converts the bot's analog output:
  `gas = throttle > 0.5`, `brake = brake > 0.3`, plus `useSkill`, `reset`.
- `__game.tick(n, input?)` accepts the new fields (missing `gas` = auto-gas);
  `__game.state()` adds `skillCharge01, resetTicks, item, speed`; new
  `__game.press(name)` for `item | skill | reset` (one tick edge) to script screenshots.
- `applyLineup` call stays (now a no-op re-export path); the garage selection passes
  `livery.character` into `createRace` as today.
- Settings: `autoGas` persisted with the others; `onToggleAutoGas` only informs audio/QA.
- Events fan out unchanged (audio, renderer, ui) for every tick.

## 9. Net compatibility (integration, minimal; P2 beyond this list)

Online rooms are partial work in progress; this round must not break them:

- `ITEM_CODES` append `'ball'` (code 6; fits the 3 bits). `CAUSE_CODES` append `'ball',
  'skill', 'trap'`.
- `PF` (sim/puppet.js, sim builder): add `RESET: 128` = `resetTicks > 0`; puppets with the
  flag are skipped by collisions and hits and get `resetTicks = max(resetTicks, 8)` for the
  parachute.
- `encodeFire` carries balls like rockets (`type:'ball'`, heading, speed). Skill use is a
  new message `MSG.SKILL = 'sk'`: `[slot, skillIndex (index in HERO_IDS order), target, tick]`;
  the victim's client decides skill hits and reports them with `MSG.HIT` cause `'skill'`
  (same authority rule as items).
- `tests/net-*.test.js` stay green; add round-trip cases for the new codes.

---

## 10. Definition of done (every builder)

1. `npm test` and `npm run build` pass; no new warnings in the build.
2. Sim: all tests listed in sections 1-5 exist and pass; `grep -nE "Math\.(random|sin|cos|tan|atan2?|pow|exp|log|hypot)|Date\b|performance" src/sim` finds nothing new.
3. UI: the layout test of 6.1 passes for 844x390 and 740x360; no font-size under 14 px in
   `ui.css` for readable text (`grep` the clamps); both languages checked.
4. Render: a race on each track on `medium` shows heroes, skills, ball, reset without
   console errors (recipe in ARCHITECTURE.md "End-to-end / QA hooks"); draw calls within
   budget.
5. Report: files changed, exported APIs, how verified, known gaps. No git commit.

### Known limits accepted for this round

- The physics is 2.5D: a kart cannot really roll over, so "upside-down" is covered by the
  `flipped` hook and the stuck / out rules.
- v1 replay logs replay as auto-gas under the new rules (hashes of old races differ).
- Bots do not drift; bots use skills and reset by the simple rules above.
- Online play of skills/ball beyond section 9 is not part of this round's P1.


## Round 4: reverse clarity + camera views (founder: "reverse too, camera closer, helmet camera")

- **Reverse** is still "hold BRAKE at standstill" (engages after `REVERSE_DELAY_TICKS` = 12 ticks
  = 0.2 s; verified with real multi-touch). Steering is NOT inverted in the UI: the sim's bicycle
  model already backs like a real car (wheel left while reversing swings the nose right,
  `tests/round3-driving.test.js`). New: an orange "R" badge pops on the speedometer's corner and
  the speed turns orange while `kart.reverse`; the first time the player was moving and then
  sits still for 0.75 s without braking, a "Hold BRAKE to reverse" toast shows and the BRAKE
  pedal pulses (max 3 times ever, `be.revhint` in localStorage).
- **Camera views** (render-only, never in the sim, input log or net messages): `renderer.setViewMode(
  'chase' | 'close' | 'helmet')`, owned by the UI button / key `C` and remembered in
  `localStorage 'be.cam'`. `ui.getCameraMode() / setCameraMode(m) / cycleCamera()`,
  `handlers.onCamera(mode)`. `__game.state().camera` reports it.
  - CHASE (default): 27 % closer and lower than round 3 (dist 5.3 -> 3.85, height 2.45 -> 1.85,
    fov 66-78), speed pull-back 1.05 m instead of 1.3 m.
  - CLOSE: dist 2.75, height 1.4, fov 70-82.
  - HELMET: camera at the hero's (hidden) head, 0.12 m behind its centre so the arms / mitts,
    the steering wheel and the kart's nose are in front of the eyes; near plane 0.08; fov 84-96
    with speed; gaze 0.2 rad below the horizon; head turn (0.2 rad) and roll (max 0.16 rad) into
    corners; subtle speed-based shake; look-back turns the head round (the seat back / rear wing
    shows); a cartoon visor rim (CSS, `.be-hud.is-helmet::before`) frames the top. The head
    (`userData.head`, incl. outlines, stars, shades) is hidden, everything else stays drawn
    (`frustumCulled = false` on the wheel mesh), and the RESET ghost-blink does not hide the
    player's kart. After a RESET the view looks slightly down. The finish / menu orbit always
    uses the normal chase rig with the head shown. Name tags, minimap and speedo are unchanged.
