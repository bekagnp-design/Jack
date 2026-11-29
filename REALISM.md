# Burn & Earn: REALISTIC mode (round 4 contracts)

Binding for the four builders (physics, graphics, heroes, ui) and the integrator. Read
`DECISIONS.md` (Round 4 section), `ARCHITECTURE.md` (determinism rules), `ROUND3.md`, `ART.md`,
`NETCODE.md` first. Where this file is more specific about REALISTIC mode, it wins. CARTOON mode
is the default and must behave EXACTLY as before: same sim hashes, same look, same budgets.

Honest ceiling (tell the founder): "premium mobile arcade-sim", not console realism. Physics is
a deterministic 4-substep model shared with server replay verification; graphics is procedural
only (no downloaded assets), about the level of a good 2014-2016 mobile racer on a mid phone.
Numbers marked [E] are engineering estimates for a Snapdragon 700 / A13 class phone at 60 fps and
MUST be profiled; the auto governor (3.10) is the safety net, not a licence to overspend.

Founder decisions this file implements: cartoon stays default; REALISTIC is a second preset chosen
in settings; both live in one codebase; items, hero skills, RESET, reverse, cameras, online rooms
all keep working in both modes.

---

## 1. The setting `mode`

### 1.1 Values and storage

- Type `Mode = 'cartoon' | 'realistic'`. Default `'cartoon'`. Any other / missing / corrupt value
  reads as `'cartoon'`.
- Stored in `localStorage` key **`be.mode`**, written with the project's JSON helper (so the raw
  value is `"realistic"` with quotes). The reader must also accept an unquoted raw string.
- It is a PER-CLIENT presentation choice (graphics, HUD, audio, hero look). It is NOT part of the
  sim. The sim only sees `physics` (1.3).
- New module **`src/mode.js`** (integrator, no three, no DOM beyond a guarded `localStorage`):

```js
export const MODES = ['cartoon', 'realistic'];
export function normalizeMode(v) -> Mode                 // unknown -> 'cartoon'
export function getMode() -> Mode                        // reads be.mode, safe without window
export function setMode(m) -> Mode                       // validates, persists, notifies, returns it
export function onModeChange(cb) -> unsubscribe          // cb(mode, prevMode)
export function physicsForMode(m) -> 'arcade' | 'real'   // 'realistic' -> 'real', else 'arcade'
export function modeParam(search) -> Mode | null         // ?mode=realistic|cartoon (QA, links)
```

  `?mode=` in the URL overrides for that page load only (not persisted), like `?lang=`.
- `ui/format.js`: `DEFAULT_SETTINGS.mode = 'cartoon'` mirrors the value for the settings screen;
  `sanitizeSettings` validates it with `normalizeMode`. `be.mode` stays the single source of truth;
  the settings object just reflects it (ui calls `setMode` from `src/mode.js`).
- Telemetry toggle: `be.telemetry` (boolean, default false), ui-owned (5.3).

### 1.2 Who reads it and how

| Consumer | Reads | Effect |
|---|---|---|
| `main.js` (integrator) | `getMode()` at boot, `onModeChange` | passes `mode` to `createRenderer`, `ui.setMode`, `audio.setMode`; picks `physics` for new races (1.3) |
| `renderer` | `createRenderer(canvas, track, { quality, mode })`, `renderer.mode` getter | builds REALISTIC world/materials/post, or the cartoon one. No runtime switching inside one renderer instance |
| `makeKart(livery, { hero, quality, mode })` | `opts.mode` (default `'cartoon'`) | `'realistic'` dispatches to `kart-bodies-real.js` + `characters-real.js`, same `userData` contract |
| `createKartPreview(host, livery, { mode })` | garage 3D card | shows the realistic kart in realistic mode |
| `ui` | `ui.setMode(mode)` / `ui.getMode()` | sets `data-mode` attribute on the UI root (CSS skin), HUD extras, garage toggle, settings row |
| `audio` | `audio.setMode(mode)` | engine voice, extra layers (6) |
| comic FX | renderer passes `mode` | cartoon: unchanged. realistic: BOOM/REKT words and coin rain are suppressed, hits get sparks + camera shake instead (3.9) |

### 1.3 Switching (rules)

1. Changing the mode (settings row or garage toggle) calls `handlers.onMode(mode)`. main.js does
   `setMode(mode)`, `audio.setMode`, `ui.setMode`, and REBUILDS the renderer
   (`renderer.dispose()` then `createRenderer(...)`) when no race is running: in the menu /
   garage / results this happens at once (show the existing loading state; texture generation is
   chunked, 3.2). The kart preview is recreated.
2. During a race or pause the switch is disabled (row greyed, hint "applies to the next race").
3. The next race started by `startRace` uses `physics = physicsForMode(getMode())` for OFFLINE
   play. Practice and leaderboards are separated by `physics` (`'arcade'` vs `'real'` best times
   use different storage keys: `be.best.<track>.<physics>`; ui-owned).
4. Mode never changes a race already created.

### 1.4 Replay header and race option (`physics`)

- New race option **`physics: 'arcade' | 'real'`**, default `'arcade'`.
- `createRace({ ..., physics })` stores `state.physics` and `state.profile = getProfile(physics)`
  (2.1). Unknown values are treated as `'arcade'`.
- Replay header becomes `{ v, seed, track, livery, log, hash, physics }`. A MISSING `physics`
  means `'arcade'` (old logs keep arcade physics bit for bit). `REPLAY_VERSION` stays 2 (the
  input byte layout is unchanged); `replayPhysics(header)` returns `header?.physics === 'real' ? 'real' : 'arcade'`.
  `record(seed, log, opts)` / `run` / `verify` accept `opts.physics`; callers pass
  `replayPhysics(header)`. `RaceResult` gains `physics`.
- `stateHash`: for `'arcade'` the hash function is UNCHANGED (existing fixtures must still
  pass). For `'real'` it additionally mixes `1` (profile marker) and, per kart in id order,
  `engRpm`, `alphaF`, `alphaR`, `draft`, `lock`.
- `main.js` recorder output includes `physics` in the header it stores / submits.

### 1.5 Online rooms (NETCODE.md addendum)

- Room config becomes `{ track, laps, physics }` (`physics` default `'arcade'`). Host only
  (`room.setConfig({ track, laps, physics })`); changing it un-readies guests like track / laps
  do. The lobby shows a "REALISTIC PHYSICS" / "ARCADE PHYSICS" chip; the host's default is
  `physicsForMode(getMode())` when the room is created, then editable in the lobby.
- GO carries `physics`; `race-net.js` calls `createRace({..., physics: go.physics})`; every
  client runs that profile no matter its own `be.mode`. A guest in cartoon mode still sees
  cartoon graphics on realistic physics (graphics is per client).
- `protocol.js` validates `physics in {'arcade','real'}`, unknown or missing -> `'arcade'`.
  Mixed-version rooms: an old client ignores the field and would desync, so the protocol version
  constant is bumped; a client that does not know `physics` must refuse to join a `'real'` room
  (friendly NetError "update the game").
- Snapshot interpolation / puppets (`puppet.js`, `interp.js`) are profile agnostic: remote karts
  carry the extra render fields (2.8) as plain numbers, default 0.

### 1.6 Cartoon invariants (regression guard)

With `physics:'arcade'` every new code path is skipped (`if (prof.real) { ... }`), and the
existing tests (`determinism`, `sim-feel`, `kart`, `race`, all `round3-*`, `net-*`) pass without
changes or fixture regeneration. With `mode:'cartoon'` the renderer takes the old code path with
no new allocations (no post RT, no env map, no new textures).

---

## 2. PHYSICS v2 ("real" profile)

Owner: physics builder. Files: `src/sim/*` (+ `src/sim/tracks/*` optional fields), `tests/*`.

### 2.1 Structure

- New `src/sim/profiles.js`: `ARCADE_PROFILE`, `REAL_PROFILE`, `getProfile(id)`.
  `Profile = { id, real:boolean, P:params, SURF:surfaces, speedScale, ai, notes }`.
  `ARCADE_PROFILE.P === KART_PARAMS` (the very same object) and `SURF === SURFACES`.
  `REAL_PROFILE.P = { ...KART_PARAMS, ...REAL_OVERRIDES }` (2.3), frozen.
- `stepKart(kart, input, track, dt = DT, prof = ARCADE_PROFILE)`; `collidePair(a, b, prof)`;
  `collideKarts(state)` passes `state.profile`. Exported `KART_PARAMS` keeps its meaning (arcade).
- `race.step` computes slipstream (2.5) BEFORE the kart loop from the previous tick's quantized
  positions, in id order, and writes `kart._draftTarget`; `stepKart` only reads it.
- Everything the real profile adds lives behind `prof.real`. Numerics rule (ARCHITECTURE
  determinism): only `+ - * /`, `Math.sqrt`, `abs`, `min`, `max`, `floor`, math.js trig; NO
  `pow/exp/log/hypot`, no `Math.random`, no `Date`. All curves are linear / LUT. Every divisor is
  `max(x, eps)`; every sqrt argument is `max(0, x)`. All new state is `q()`-quantised in
  `quantizeKart` (same 1e-6 rule). Only IEEE `+ - * / sqrt` are used, so Node and browsers agree
  bit for bit; the existing `q()` rounding removes any residual drift ("fixed-point-safe").

### 2.2 New kart state (all plain numbers, all `q()`)

`alphaF, alphaR` (effective slip angles, relaxation), `engRpm` (engine speed; `kart.rpm`
mirrors it for audio), `draft` (0..1), `lock` (0..1 rear lock-up, with hysteresis flag
`_locked`), `lift` (-1..1 inner-wheel unload, + = right wheel lifts), `wl0..wl3` (normalised
wheel loads FL FR RL RR, static = 1), `gripUse` (0..1 how close the busiest axle is to its
peak), `flat` (flat-spot timer ticks, optional 2.9). Defaults in `createKart`: `alphaF=alphaR=0,
engRpm=2200, draft=0, lock=0, lift=0, wl*=1, gripUse=0`.
`race.snapshot` copies `rpm, rpmMax (profile limiter), draft, lock, lift, wl0..wl3, gripUse,
surface` (kart snapshots in arcade carry `rpmMax=14200, draft=0, lock=0, lift=0, wl*=1`).
`surface` may now also be `'gravel'` or `'wet'` in the real profile; consumers (fx, audio,
puppet, ui) treat any unknown surface string like `'road'` but gravel as grass-like dust.

### 2.3 Constants (REAL_OVERRIDES on top of KART_PARAMS)

Derived from the audit; values chosen so the tuning table in 2.10 holds. The builder may
adjust a value by <= 15% to hit the table; table wins over this list.

| Param | arcade | real | why |
|---|---|---|---|
| `mass` | 165 | 170 | kart + driver |
| `stabGain` | 1500 | 0 | the yaw stabiliser masks slides (audit 1) |
| `counterSteer` | 0.25 | 0.05 | small assist only, so the touch driver can still catch it |
| `counterSteerMax` | 0.3 | 0.1 | |
| `autoLift` | 0.8 | 0 | no throttle lift at full lock |
| `steerBrake` | 0.6 | 0 | no automatic rear brake at full lock |
| `manualAidScale` | 0.5 | 0 | |
| `yawDamp` | 150 | 110 | less artificial damping (relaxation now provides it) |
| `lowSpeedBlend` | 5 | 4 | keeps the low-speed numerics, shorter blend |
| `muFront` / `muRear` (= mu0) | 1.9 | 1.55 | with load sensitivity gives about 1.35 g steady state |
| `cLoad` (new) | - | 0.15 | `mu(Fz) = mu0 * (1 - cLoad*(Fz/Fz0 - 1))`, `Fz0 = m*g/4`, floor 0.6 |
| `peakSlipFront` / `Rear` | 0.12 / 0.10 | 0.13 / 0.11 | about 6-7 degrees, tuned per load: `alphaPeak = base + 0.02*(Fz0/Fz - 1)` clamped 0.8x..1.3x |
| `slideFalloff` | 0.08 | 0.12 | catchable, not snappy (8-15 percent past the peak) |
| `loadSens` | 0.12 | 0 | replaced by per-wheel `cLoad` |
| `sigmaF` / `sigmaR` (new) | - | 0.25 / 0.30 m | relaxation length |
| `rollShareFront` / `Rear` (new) | - | 0.45 / 0.55 | lateral transfer split. Deliberate deviation from the audit's 0.55/0.45: the live rear axle is torsionally stiff and is what lifts the inner REAR wheel on a real kart; the render shows the lift |
| `kDiff` (new) | - | 0.15 | solid-axle push under power (2.4.5) |
| `brakeForce` (rear pedal) | 2600 | 480 | total about 1.15 g |
| `frontBrake` | 800 | 1400 | front-biased 75/25: the rear axle unloads under braking and would lock otherwise |
| `brakeRise` (new) | instant | 5 /s | the brake button is digital: demand ramps 0 -> 1 in 0.2 s (release is instant, 12 /s) |
| `lockMuScale` (new) | - | 0.8 | rear grip while locked |
| `engineBrake` | 420 | 260 | |
| `limiterRpm` | 14200 | 12600 | 29.3 m/s = 105 km/h |
| `rpmPerMs` | 430 | 430 | unchanged |
| `idleRpm` (new) | 2200 | 2200 | |
| `jEng` / `revGain` (new) | - | 0.04 kg m^2 / 35 rpm per s per N | 2.4.7 |
| `clutchLo` / `clutchHi` (new) | - | 3500 / 5200 rpm | centrifugal clutch ramp |
| `clutchMax` (new) | - | 1.25 x `peakForce` | slip capacity |
| `launchBoost` | 0.45 | 0.12 | the clutch model now supplies most of the launch; tune to hit 0-60 in 3 s |
| `peakForce` | 1150 | 1150 | |
| `dragCoef` | 0.3 | 0.33 | `0.5 * 1.2 * CdA 0.55` |
| `rollCoef` | 0.018 | 0.015 | |
| `driftYaw` | 0.55 | 0.35 | drift hop + mini-turbo stay (they are gameplay), assist reduced |
| `driftGrip` | 0.8 | 0.85 | |
| `boostTopSpeed` / `boostLimiterRpm` | 42 / 18500 | 36 / 15500 | boost stays about +23 percent over top speed |
| `superTopSpeed` / `superLimiterRpm` | 46 / 20200 | 40 / 17200 | |
| `reverseTop` | 7 | 8 | |
| `REVERSE_DELAY_TICKS` | 12 | 8 | (founder: reverse should be easier to find) |
| `speedScale` | 1 | 0.89 | real top / arcade top (29.3 / 33) used for absolute speeds of items / skills (2.7) |

### 2.4 Model changes (formulas; SI units; per substep `h = dt/4`)

1. **Aids reduced.** Use the table above. `stabGain=0` also removes the `stabSoft` branch. The
   low-speed "tyres hold the kart below 0.6 m/s" hack stays (numerical safety), `lowSpeedBlend` 4.
2. **Per-axle lateral load transfer with inner wheel lift.** Per substep, from the PREVIOUS
   substep's body lateral acceleration `ay` (as the longitudinal transfer already does):
   `dT = m * ay * cgHeight / trackWidth` (N, signed), `dFront = rollShareFront * dT`,
   `dRear = rollShareRear * dT`. Static axle loads `FzF0, FzR0` already include the
   longitudinal transfer (existing). Per wheel: `FzOut = Fax/2 + |dAxle|`,
   `FzIn = Fax/2 - |dAxle|`. If `FzIn < 0`: `FzIn = 0`, the axle's outer load becomes
   `Fax - FzIn` capped at `1.0 * Fax` (lifted wheel carries nothing, the other takes it up to
   what the axle weighs; the excess is not created). Wheel force `F_w = muSurf * mu(Fz_w) * Fz_w * D(alpha_eff)`.
   Axle force is the SUM of its two wheels, which is smaller than `2 x` the mean load force:
   exactly the load-sensitive understeer. `wl0..wl3 = Fz_w / (m*g/4)`, `lift = clamp(dRear/ (FzR0/2), 0, 1) * sign(dT)` (rear inner wheel unload ratio), `gripUse` from the busier axle's `|alpha|/alphaPeak` and friction-circle fill.
3. **Tyre relaxation.** `alphaEff += (alphaRaw - alphaEff) * min(1, max(u, 3) * h / sigma)`
   with `sigma` 0.25 front / 0.30 rear; separate state per axle (`alphaF, alphaR`). The curve
   `D` is evaluated on `alphaEff`. (Removes the twitchy turn-in; also used for the render roll.)
4. **Front friction ellipse.** `Fxf` = front braking force (front pedal brake + engine brake does
   not act on the front). `FyfMax *= sqrt(max(0, 1 - (Fxf / (mu*Fzf_axle))^2))`. The rear keeps
   its friction circle (drive/brake force eats lateral); `tractionShare` unchanged.
5. **Solid rear axle yaw moment.** `Mdiff = -kDiff * Fdrive * (trackWidth/2) * s` with
   `s = clamp(steerAngle / maxSteerLow, -1, 1)`, only while `Fdrive > 0`; add to the yaw
   equation. Pushes the kart wide on power at the limit, then the rear lets go.
6. **Rear brake lock-up.** Rear demand `Fxr = brakeDemand * brakeForce` (after the 5 /s ramp).
   Rear longitudinal capacity `Cr = muSurf * mu(FzR) * FzR_axle`. If `Fxr > 0.95 * Cr` set
   `_locked = true` until `Fxr < 0.80 * Cr`. While locked: rear lateral grip x `lockMuScale`
   (0.8), `lock = 1` (render / audio), the rear longitudinal force is `0.8 * Cr`, the yaw
   stabiliser is off (already 0). `lock` ramps 0..1 over 4 ticks (smooth for audio). Optional
   flat spot: a lock lasting >= 20 ticks sets `flat = 180` ticks (3 s): rear grip x 0.95.
   With the table brake split this only happens when braking while cornering, on wet / gravel /
   grass, or after a hit, so it is a skill element, not a constant.
7. **Engine inertia + clutch slip.** State `engRpm`. `wheelRpm = max(0, u) * rpmPerMs`.
   `engage = clamp((engRpm - clutchLo) / (clutchHi - clutchLo), 0, 1)`.
   `Ffree = peakForce * torqueCurve(engRpm) * throttle` (throttle 0..1, includes boost-limiter
   rules as today). `Fxfer = min(Ffree, clutchMax * engage)` while `engRpm > wheelRpm + 150`
   (slipping), otherwise locked: `engRpm = wheelRpm` (floored at `idleRpm`), `Fxfer = Ffree`.
   While slipping: `engRpm += (Ffree - Fxfer - Ffric(engRpm)) * revGain * h` with
   `Ffric = 120 + 160 * engRpm / limiterRpm`. Throttle closed: `engRpm` falls with `Ffric`
   (about 6000 rpm/s from the top). Rev limiter: clamp to `limiterRpm`, force cut above. `Fxfer`
   (not `Ffree`) is the drive force fed to the rear friction circle. `kart.rpm = engRpm`. Reverse
   uses the same path with `reverseForce`.
8. **Slipstream (draft), computed in `race.step`.** For kart `i` (id order) look at every other
   kart `j` that is ahead: `rel = pos_j - pos_i`, `gap = dot(rel, fwd_i) - 1.9` (centre distance
   minus a kart length), `lat = dot(rel, right_i)`. Eligible when `0 < gap < 14`, heading
   difference `cos >= 0.9`, and `|lat| < halfWidth(gap) = 1.1 - 0.02 * gap` (the cone narrows
   with distance). Strength `t = distLUT(gap) * (1 - |lat| / halfWidth)` with
   `distLUT` linear between knots gap 0, 2, 4, 6, 8, 10, 12, 14 m = 1.0, 1.0, 0.9, 0.75, 0.55,
   0.35, 0.15, 0.0. `_draftTarget = max over j` (id tie-break not needed: max is order free).
   `draft += clamp(_draftTarget - draft, -1 * dt, 2 * dt)` (ramps in over 0.5 s, out over 1 s).
   Effect in `stepKart`: aero drag `x (1 - 0.18 * draft)`, effective `limiterRpm x (1 + 0.03 * draft)`
   (top speed is limiter bound, so the tow must lift the limiter or it would do nothing).
   The leader is unaffected (no penalty). A shielded kart may still tow; a kart with `resetTicks > 0` is ignored as a leader. Cost O(n^2) = 56 pairs per tick.
9. **Surfaces** (`REAL_SURF`): per table; `grip` multiplies mu, `roll` adds to rolling
   coefficient, `visc` / `quad` as today.

   | surface | grip | extra roll | visc | quad | notes |
   |---|---|---|---|---|---|
   | road | 1.00 | 0 | 0 | 0 | rubbered racing line is cosmetic only |
   | kerb | 0.82 | 0.03 | 2.5 | 0 | camera / body bump stays render-only |
   | grass | 0.40 | 0.06 | 0 | 1.2 | caps speed at about 60 percent |
   | gravel | 0.30 | 0.09 | 2 | 2.0 | run-off beside the kerb on tracks that opt in |
   | wet | 0.65 | 0 | 0 | 0 | patches on the road, optional per track |
   | wall | 0.55 | 0.06 | 0 | 1.2 | unchanged |

   Mapping `surfaceReal(track, kart)`: start from `surfaceAt`; `'grass'` within
   `track.gravelBand` (m beyond the run-off edge, default 0 = none) becomes `'gravel'`;
   `'road'` inside a `track.wetPatches` entry becomes `'wet'`. New OPTIONAL data in track
   definitions (ignored by arcade): `gravelBand: number`, `wetPatches: [{ s0, s1 }]` (lap
   distance in m). Add 1-2 patches of 25-40 m per track, never within 40 m of the start line
   or after a blind crest; gravel band 8 m on lake and city, moon uses it as "loose regolith".
   Fixed data, no weather RNG. `ai.js` uses the same function for its grip estimate.
10. **Kart-kart collision yaw impulse (`collidePair`, real only).** Today: equal masses, circles,
    restitution 0.3. Add: contact normal `n`, impulse `J` (scalar, existing). For each kart the
    lever is `lever = clamp(dot(n_world_to_body_lateral, 0.9), -0.6, 0.6)` (lateral offset of the
    contact point in the kart's body frame, from `n` and heading). `dr = lever * J / yawInertia`,
    clamped to +-1.2 rad/s per contact, added to `yawRate` (sign: contact on the right pushes
    the nose left). Restitution 0.25. Optional "wheel kiss" (wheels interlock, small hop) is NOT
    done. Wall contact: restitution 0.2, plus a yaw kick `0.08 * wallImpact * sign(lever)` capped
    0.8 rad/s. Both are one-off impulses on the colliding tick, so determinism is trivial.
11. **Camera / body hints (render only).** `kart.pitch / roll` for the render derive from
    `longG / latG` as before; nothing new in the sim.

### 2.5 Items and hero skills in REALISTIC mode (they stay, they are the game)

Principle: relative gaps stay as in arcade, so every item and skill keeps its fairness and tuning.

- `prof.speedScale = 0.89`. Items and skills that use ABSOLUTE speeds multiply them by it
  when `prof.real`: `ROCKET_SPEED 45 -> 40` (still 1.37 x top, 1.11 x boosted top: rockets keep
  catching karts), ball throw / min / back speeds, skill dash targets, super thrust uses the
  profile params (`superForce/superTopSpeed`). Durations, radii, cooldowns, charge rates,
  `SPIN_TICKS`, `HIT_SPIN_TICKS`, shield, turbo ticks are UNCHANGED.
- Oil slick: grip factor 0.25 multiplies the surface grip as today (so oil is brutal on wet);
  spin-out is still scripted (`spinTicks`, sliding friction), hits still scale velocity with the
  same ratios (`SKILL_HIT_SPEED`, `TRAP_HIT_SPEED`, `BALL_HIT_SPEED`).
- Reset / auto-reset, reverse, drift hop + mini-turbo: unchanged logic. Only the profile
  numbers differ (2.3).
- `race.js` rubber-band / catch-up (if any) and `ai.js` use profile values. Bots: `AI_TUNE_REAL`
  = corner speed from `a_lat = 1.15 g x skill (0.82..0.94)`, braking plan `0.95 g`, brake-point
  look-ahead x 1.1, steering gain / damping retuned for relaxation (`sigma` lag), kerb
  cutting limited, wet / gravel aware (grip from `surfaceReal`), draft-seeking only on straights
  (small lateral offset <= 0.5 m). Bots must not spin themselves out more than once per 3 laps.
- Fairness checks (tests, 2.9): per-hero skill effect vs arcade ratio within +-10 percent, rocket
  hit rate on a fixed scenario within +-15 percent of arcade, oil spin recovery time identical.

### 2.6 Determinism and net

- Same seed + same input log + same `physics` = same hash everywhere (Node, Chrome, Safari,
  Telegram WebView). The profile is in the header / room GO, never inferred.
- Online prediction / puppets: remote kart extrapolation uses the common fields only; new fields
  are extrapolated as constants (they are render hints).

### 2.7 Test targets (owner: physics builder; add `tests/real-physics.test.js`)

Skidpad, straight-line and replay checks, each with the band below. All run `physics:'real'`
headless via `stepKart` or `createRace`.

### 2.8 Tuning target table (REAL profile, dry road, tolerance band)

| Quantity | Real kart reference | Target | Test band |
|---|---|---|---|
| Mass incl. driver | 165-175 kg | 170 kg | exact |
| Wheelbase / track / cg height | 1.0-1.05 / 1.2-1.4 / 0.12-0.2 m | 1.05 / 1.2 / 0.30 m (unchanged geometry, game scale) | exact |
| Top speed (flat, no boost) | 80-100 km/h | 29.3 m/s = 105 km/h | 25.0-30.5 m/s (90-110 km/h) |
| 0-60 km/h (16.7 m/s) | about 3 s | 3.0 s | 2.6-3.6 s |
| Braking 100 km/h -> 0 | 1.0-1.3 g | 1.15 g, about 2.5 s / 34 m | 2.2-2.9 s |
| Steady lateral grip (skidpad R 20 m, rising speed) | 1.2-1.5 g slicks | 1.35 g peak | 1.25-1.45 g |
| Grass / gravel lateral grip | n/a | 0.40 g / 0.30 g of road | +-0.05 |
| Yaw 90 percent rise at 15 m/s, step steer 0.2 rad | n/a | 0.20 s | 0.15-0.30 s |
| Inner rear unload at 1.2 g sustained (`lift`) | inner wheel lifts | >= 0.6 | 0.6-1.0 |
| Brake lock-up | rear locks when trail braking | at 22 m/s, full brake + 0.25 rad steer: `lock` > 0.5 and heading error > 25 deg after 1 s without correction | pass / fail |
| Straight brake (no steer) | no lock | `lock` stays 0 | pass / fail |
| Draft at gap 5 m, cone centre, 6 s behind a kart at constant top speed | 3-6 percent faster | +0.7-1.2 m/s | band |
| Kart-kart offset hit (0.3 m lateral lever, 8 m/s closing) | yaw kick | 0.3-1.2 rad/s | band |
| Lap time vs arcade (same bot skill, median of lap 2 of 5 seeded races, each track) | n/a | +5 to +15 percent | 1.05-1.15 on lake, moon, city |
| Player-style lap (replay from the best arcade log, driven by the AI at full skill) | n/a | >= +5 percent | >= 1.05 |
| Determinism | | 6000 random-input ticks, 2 runs, 2 profiles | identical hash; arcade hash == pre-change fixture |
| Bots | | 7 bots x 3 tracks x 3 laps | all finish; off-track time < 2 s per lap; spins <= 1 per 3 laps per bot |

Measured arcade baselines are recorded by the test (print the numbers into the test output) so
the +5-15 percent can be checked and the table adjusted by the builder if a track falls outside;
if one track needs an exception, document it in this table.

---

## 3. GRAPHICS preset (REALISTIC)

Owner: graphics builder. Files: `src/render/world/*`, `src/render/index.js`,
`src/render/post.js` NEW, `src/render/materials-real.js` NEW, `src/render/fx.js`,
`src/render/toon.js` (material factory switch), `src/render/instance-lod.js`.

Realistic mode keeps the world GEOMETRY of the three themes (same scenery layout) and swaps the
look. Everything procedural. Cartoon code paths are untouched when `mode === 'cartoon'`.

### 3.1 Tiers

`quality` (`low | medium | high`, existing setting and auto governor) still decides the tier in
realistic mode. `renderer.setQuality(level)` keeps working; `renderer.mode` is fixed per instance.

Budgets (ms are GPU+CPU per frame on the reference mid phone at the tier's pixel ratio [E];
frame total must stay <= 16.7 ms with >= 3 ms headroom, so the target mean is <= 13.5 ms):

| Budget | low | medium | high |
|---|---|---|---|
| Pixel ratio cap | 1.0 | min(dpr, 1.5) | min(dpr, 1.5) in post, 2.0 without post |
| Draw calls (whole frame, excl. UI) | <= 110 | <= 150 | <= 190 |
| Triangles on screen | <= 150k | <= 250k | <= 400k |
| Texture memory (GPU, all generated textures with mips) | <= 24 MB | <= 40 MB | <= 64 MB |
| Texture generation time at load | <= 250 ms | <= 380 ms | <= 450 ms (chunked, 3.2) |
| Extra cost vs cartoon medium | +1.5 ms | +3 ms | +6 ms |
| Anti-aliasing | off (FXAA-lite in post-less path not used) | MSAA if dpr <= 1.5 | MSAA off in post path, FXAA in composite (0.3 ms) |

### 3.2 Procedural textures and `materials-real.js`

`src/render/materials-real.js` NEW (three, no sim imports beyond math helpers):

```js
createRealMaterials({ theme, quality, anisotropy, onProgress? }) -> Promise<RealMaterials>
RealMaterials = {
  tex: { asphalt{map,normalMap,roughnessMap}, asphaltMacro, kerb, concrete, grassA, grassB,
         gravel, rock, rubber{map,normalMap}, metalPaint, carbon, decalAtlas },
  mat: { road, kerb, barrier, terrain(grass, dirt blend), rock, water, kartPaint(color),
         rubber, rim, plastic, carbon, glassVisor, fabric, leather } ,
  setEnvMap(texture), setExposure(x), update(dt, snapshot), dispose()
}
heightToNormal(canvas, strength) -> CanvasTexture   // 3x3 Sobel -> RGB normal map (helper, also exported)
```

- Textures are generated once per renderer on canvas (`makeCanvas` / `canvasTexture` helpers of
  `world/textures.js`) and spread over frames: an async generator yields after each ~8 ms slice
  (`await nextFrame()`); a loading bar callback `onProgress(0..1)` feeds the existing loading UI.
  Total budget in 3.1. Where `OffscreenCanvas` + worker exist they MAY be used; the main-thread
  path must work and is the tested one.
- Sizes (low / medium / high): asphalt albedo 512 / 1024 / 1024, asphalt normal 256 / 512 / 512
  (low: normal map omitted), detail tile 2 m, macro tile 25 m mixed in the shader
  (`onBeforeCompile`, no custom material class), anisotropy 4 / 8 / 8. Grass 256 / 512 / 512,
  kerb 256, rubber 128 + normal 128, paint noise 128. Roughness packed in the green channel of
  a single ORM-style texture where a material has one.
- Asphalt: 3-octave value-noise aggregate speckle, darker rubbered racing line along the
  centre-left of the lane (a texture column; the road UV already runs across), tyre marks,
  a few crack polylines (seeded by `theme` with a LOCAL mulberry in render; never the sim rng),
  patches, painted edge lines. Roughness 0.78-0.95, polished 0.6 on the line.
- Rubber: tread = height field of straight ribs + sipes, `heightToNormal`, roughness 0.9;
  sidewall text uses the tyre brand "BURN-EARN SLICK" (parody, invented).
- Paint: MeshStandardMaterial metalness 0.35, roughness 0.28 on high and medium (clearcoat via
  `MeshPhysicalMaterial` only for the PLAYER kart on high); low uses Standard with roughness 0.4.
- No texture larger than 1024. Dispose everything in `dispose()`; no leaks across mode switches.

### 3.3 Material factory in `toon.js`

`setStyle('real' | 'toon')` (module-level, set by `createRenderer` BEFORE any world/kart is
built, reset on dispose). In `'real'`: `makeToonMaterial(o)` returns a
`MeshStandardMaterial` (low tier: `MeshLambertMaterial` for scenery, Standard for road, kart,
props near the line) with the same `color / map / vertexColors / transparent / opacity / side`
and roughness 0.9 default; `rim`, `gradient bands` ignored; `addOutline` is a no-op (returns `[]`);
`bakeVertexAO` still runs (keep, 3.4). World builders that construct their own materials are
retargeted to the factory; the grep `Mesh(Toon|Basic|Lambert)Material` in themes/city and
themes/moon is part of the task. Shared-material caching is kept (never dispose shared).

### 3.4 Baked AO

Vertex-colour AO via `bakeVertexAO` on karts, props, barriers, buildings; for the road a
contact-shadow strip under barriers / kerbs baked into road vertex colours (darken 15-25 percent
within 0.8 m of the edge, 0 runtime cost). Karts get a sharp contact blob shadow (existing blob,
darker and tighter) plus a small per-wheel dark quad (one merged mesh).

### 3.5 Lighting, tone mapping, exposure, sky, environment

- `renderer.toneMapping = THREE.ACESFilmicToneMapping`, `outputColorSpace = SRGB`. When the post
  chain is active (high) tone mapping moves to the composite pass and `renderer.toneMapping`
  is set to `NoToneMapping` for the scene pass (materials keep `toneMapped = true` for the no-post path).
- Per-track exposure and light (HDR values; sun intensity before tone mapping):

  | Track | exposure | sun intensity | sun colour | hemi / ambient | fog |
  |---|---|---|---|---|---|
  | lake (day) | 1.00 | 3.0 | #fff1d6 | 0.30 | FogExp2 colour = horizon colour, density 0.0011 |
  | moon (hard sun, black sky) | 1.25 | 3.6 | #ffffff | 0.10 (+ earthshine #6a7cff x0.08) | none (linear far 900) |
  | city (night) | 0.85 | 0.35 moon + sodium and neon point-less (baked glow) | #9db4ff | 0.25 | FogExp2 colour #0b1030, density 0.0016 |

  Exposure is static per track (clamped 0.7..1.4), no auto exposure.
- HDR-style sky: the existing sky dome gets a realistic path in `world/sky.js`: gradient + sun
  disc and halo with values > 1 (rendered into the half-float target on high, clamped elsewhere),
  Preetham-style tint approximated by 3 colour stops, aerial perspective by fog colour = horizon.
  Clouds (`world/clouds.js`) in realistic: soft layered billboards, 2 draw calls, no outlines.
  Moon: star field points (1 draw call) + earth disc; city: star field + moon + sky glow rim.
- Environment: ONE baked cube map per track at renderer creation: `CubeCamera` renders sky +
  far scenery once (6 renders, 128 px on medium / high, 64 px low, `HalfFloatType` when
  available else `UnsignedByteType`), converted with `PMREMGenerator.fromCubemap`, assigned to
  `scene.environment` and `envMapIntensity` per material (kart paint 1.0, road 0.35, others 0.5).
  Camera and cube RT are disposed after the bake. Cost: one-off <= 150 ms. Feature-detect;
  on failure fall back to a hemisphere + fake reflection gradient texture. City: the bake sees
  the neon (emissive) scenery so reflections on paint pick up pink / cyan.
- Shadows: low = blob only; medium = one 1024 map, orthographic box 30 m around the player,
  texel snapping, `PCFSoftShadowMap`, casters = karts + props within 25 m, update every frame
  [about 1.2 ms]; high = 2048, box 45 m, casters as medium + trees within 30 m [about 2.5 ms].
  Karts farther than the shadow box keep their blob.

### 3.6 Post chain (`src/render/post.js` NEW, high tier only; medium gets CSS vignette)

```js
createPost(renderer, { width, height, quality, dirt }) -> Post | null   // null if unsupported
Post = { render(scene, camera, { speed01, boost01, dt, helmet }), setSize(w, h), setQuality(level),
         setEnabled(on), dispose(), active }
```

- Half-float render target (`HalfFloatType`, no MSAA) via feature detection
  (`EXT_color_buffer_half_float` / `EXT_color_buffer_float`); if unavailable `createPost`
  returns `null` and the renderer silently uses the no-post path (3.1 notes).
- Passes: (1) scene -> RT at render scale; (2) bright pass (threshold 1.0, soft knee) to a
  quarter-res target, then a 3-level dual-filter down / up blur; bloom is ONLY emphasised on
  lights, boost flames, brake lights, neon and the sun (strength lake 0.18, moon 0.22, city 0.55);
  (3) one composite full-screen pass: exposure, ACES, bloom add, vignette (strength 0.28, 0.4
  in helmet view), lens-dirt texture (procedural 256 px, multiplied by bloom, only visible near
  bright areas, strength 0.35, 0.6 in helmet view), radial motion blur (8 taps, strength
  `speed01^2 * 0.012 + boost01 * 0.01`, centre-weighted so the kart and road centre stay sharp),
  FXAA-lite. All of it in one fragment shader except bloom (so 4 passes total).
- Budget [E] at DPR 1.5: bloom 1.2 ms + composite 1.0 ms + RT bandwidth 0.4 ms = about 2.6 ms.
  Motion blur on high only AND disabled by the governor first (3.10).
- Medium / low: no RT; the UI adds a CSS radial-gradient vignette element (`.be-real-vignette`,
  ui-owned, hidden when `renderer.postActive`).
- A tiny API for UI: `renderer.postActive` (bool), `renderer.setPostEnabled(on)`.

### 3.7 World: trees, ground, water

- Wind-swaying trees (lake and city streets; moon has boulders only). Real species, one
  `InstancedMesh` per species and LOD, instance data from the existing `placement.js`
  (same positions as cartoon so gameplay sightlines are unchanged):
  lake: Norway spruce (tiered cone, 360 tris near), Scots pine (tall trunk + 3 foliage blobs,
  300 tris), silver birch (white trunk with dark marks + loose crown, 280 tris), beech
  (rounder crown, 320 tris). City: plane tree (260 tris) on the verge, planters. Mid LOD (> 35
  m): 2 crossed alpha-tested cards with a procedural foliage texture (40 tris); far (> 90 m):
  single billboard (2 tris) via `lodFar` in `instance-lod.js`.
- Foliage material: `MeshStandardMaterial` with vertex colours + procedural leaf texture
  (alpha test 0.5, no transparency sorting), roughness 0.85, `onBeforeCompile` vertex wind:
  `offset.xz += windDir * sin(uTime * f + instancePos.x * 0.31 + instancePos.z * 0.17) * amp * h^2`
  where `h` = normalised height above the trunk base, `amp` 0.06 m (spruce) to 0.14 m (birch),
  `f` 1.3-2.1 rad/s; trunk vertices (`h = 0`) never move. One shared `uTime` uniform
  (render time, not sim time; this is the only place trig is allowed freely because it is
  render-only). Cost: 0.5-1.2 ms with thousands of instances; counts by tier: low 45 percent,
  medium 75 percent, high 100 percent of the cartoon counts, frustum culled by `instance-lod.js`.
- Ground blends (`terrain.js` realistic path): grass A / grass B / dirt / gravel macro-blended by
  vertex colour channels (R = grass, G = dirt, B = gravel/rock, A = wetness) in the existing
  terrain meshes, detail tile 2 m + macro tile 25 m in the shader (`onBeforeCompile`), normal
  map on medium and high only. No extra draw calls. Realistic grass cards (alpha-tested
  instanced blades near the road) on HIGH only: <= 2500 instances within 25 m, 1 draw call.
- Kerbs: red / white painted concrete with chips and tyre scuffs (texture), gravel run-off
  texture where the physics `gravelBand` exists, wet patches from `track.wetPatches` rendered as
  darker, lower-roughness (0.25) asphalt with env reflection (the road shader reads a small
  per-vertex wetness attribute written by the road builder).
- Water (lake): `MeshStandardMaterial` roughness 0.08, env reflection + animated normal map,
  fresnel via the standard material; 1 draw call; low tier: flat coloured plane with env tint.
- Buildings (city) and props: standard materials, emissive windows (emissive map, 1 atlas),
  banner cloth flutter via the same vertex-wind hook. Grandstand crowd: stylised figures in
  realistic colours (no animal critters in realistic mode).

### 3.8 Effects (`fx.js`)

All of these are render-only and read kart snapshots (`slip, rearUse, lock, draft, surface, speed,
latG, brake`):

- Tyre smoke: pooled sprites, soft texture, cap 24 / 48 / 80 particles (low / medium / high),
  spawn from the rear wheels when `slip > 0.18 rad` and speed > 8, `lock > 0.2`, or burnouts at
  launch; life 0.7-1.1 s, alpha 0.35, grows 0.3 -> 1.2 m. Cost 0.3-0.8 ms.
- Skid marks: ring buffer of ribbon quads (decal strips, `polygonOffset`, darkening multiply),
  256 / 512 / 768 segments, ONE draw call, only for the player and bots within 40 m; spawned
  from the same slip / lock conditions, darker when `lock`. Marks persist for the race (ring
  overwrite oldest). 0.2 ms.
- Kerb dust / gravel spray: 16 / 24 / 40 particles, spawned when the surface is kerb or
  gravel and speed > 8 m/s, colour from the surface.
- Speed lines: 40 / 60 / 90 instanced streak quads in camera space, active above 22 m/s
  (about 75 percent of top) and during boost, alpha by speed01, 1 draw call, 0.2-0.4 ms.
  Slipstream: 12-20 thin white wind streaks flow past the kart with `draft > 0.3` (cue for the
  tow, also helps the player find it).
- Camera feel (render-only, in `index.js`): speed FOV kick +10 degrees idle -> top and +4 on
  boost (already partly there), layered noise shake by speed (0.0035 -> 0.011 m), kerb impulse
  shake, collision shake (0.04 m decaying 0.25 s, scaled by impulse). Keep amplitudes low
  (comfort). Helmet view keeps its rig and gets the lens dirt / visor in post.
- Comic FX in realistic: `comic.js` bursts / coin rain / confetti are suppressed (heroes
  builder, 4.8); hits and bomb blasts use sparks + a short fireball (existing fx) + the shake
  above. Pickup collect and finish stay subtle (small coin-spark + finish confetti allowed).
- Skill FX (`skills-fx.js`): realistic mode tones them to physical equivalents (4.8).

### 3.9 Cost summary check (mid phone, high tier, DPR 1.5) [E]

base scene 5.5 ms + PBR materials 1.5 + shadow 2.5 + post 2.6 + trees wind 0.9 + fx 1.0 +
karts 1.0 = 15.0 ms: that is AT the limit, so high is intended for flagship phones; mid phones
live on `medium` (about 10-11 ms). The governor decides, not this table.

### 3.10 Auto quality governor (realistic and cartoon)

`renderer.governor` (graphics builder, in `index.js`; the existing quality code and main.js
`userPickedQuality` stay the entry point):

- Sample frame time (EMA over a 90-frame window, excluding the first 2 s after load and any
  frame > 100 ms such as tab switches).
- If the window mean > 19 ms twice in a row: take the next STEP DOWN, in this order (undone in
  reverse): (1) motion blur off, (2) bloom off, (3) shadow 2048 -> 1024, (4) lens dirt / vignette
  to CSS, (5) shadows off (blob), (6) normal maps off, (7) render scale 1.0 -> 0.85 -> 0.7 (min
  0.7, `setPixelRatio`-based, never below 0.7), (8) tier high -> medium -> low via `setQuality`.
- Step UP only after 8 s with mean < 12.5 ms, one step at a time, never during the countdown
  or the last lap, at most 3 total changes per race (no oscillation). The result (stable tier)
  is stored per device in `be.gov` and used as the starting tier next boot when the user has not
  picked a quality (`userPickedQuality` false). Expose `renderer.stats()` fields `governorStep`,
  `frameMs`, `drawCalls`, `triangles`.
- `?perf=1` URL flag: show an on-screen stats line (QA).

---

## 4. HEROES and KARTS in REALISTIC mode

Owner: heroes builder. Files: `src/render/characters-real.js` NEW, `src/render/kart-bodies-real.js`
NEW, `src/render/kart-model.js` (dispatch), plus `src/render/comic.js`, `skills-fx.js`,
`preview.js` (mode awareness; flagged in 7).

All procedural, original, no copied mascot art or logos; tickers are plain invented text.

### 4.1 Contracts (same shape as cartoon so index.js, fx, name tags keep working)

```js
// characters-real.js
makeCharacterReal(id, { quality, wheel, detail: 'full'|'lite' }) -> Group
   // seated driver in suit + helmet, origin at the hips, faces +x, SAME userData as makeCharacter:
   // { id, hero, head, body, armL, armR, dispose() } and a hero controller
   // hero = { setExpression(name), update(dt, {steer, accel, hit, boost}), userData }
   // EXPRESSIONS are the cartoon ones (happy, angry, shocked, dizzy, smug, focused, cheer);
   // an unknown name is ignored.
HELMET_SPECS[20]  // the table in 4.3; export for tests
makeHeroLiteReal(id, opts)            // bots: merged, <= 3.0k tris
// kart-bodies-real.js
REAL_BODIES = [{id:'open'}, {id:'rental'}, {id:'sprint'}, {id:'electric'}]
REAL_BODY_OF = { rocket:'open', banana:'open', classic:'rental', bathtub:'rental',
                 chair:'sprint', cart:'sprint', sofa:'electric', barrel:'electric' }
REAL_BODY_CANON = { open:'rocket', rental:'classic', sprint:'chair', electric:'sofa' }  // garage cards
makeKartBodyReal(bodyId, { color, coin, number, hero, quality, ticker }) -> Group, nose +x,
   userData { bodyId, wheelAnchors[4], wheelRadius{front,rear}, seat, steeringWheel,
              liveryAnchors{left,right,front}, exhaust, dispose(), lift(wl, lift) }
```

- `makeKart(livery, { mode:'realistic' })` combines `makeKartBodyReal(REAL_BODY_OF[livery.body])`
  + real wheels + `makeCharacterReal`, writes the SAME `userData` keys as the cartoon `makeKart`
  (wheels[4] FL FR RL RR, frontWheels, rearWheels, driver, head, body, steeringWheel, anim,
  hero, update, dispose, setOutlines (no-op), setResetState, parachute) so `index.js`, `fx.js`,
  `skills-fx.js`, name tags, helmet camera keep working. `livery.character / body` stay the 8
  cartoon body ids and 20 hero ids (persistence, lineup, net all unchanged).
- `updateKart` gains realistic extras: wheel spin and steer as before; inner-rear wheel lift
  from `kart.lift` (raise the inner rear wheel up to 0.06 m, tilt 0.08 rad); body pitch / roll
  from `longG / latG` (sprung, `userData.body`); helmet and driver head lean into the corner
  (existing hooks); brake light intensity from `brake`; visor state (4.4); rain-less.
- Triangle and draw-call budgets (`countTriangles`, tested):

  | Item | Tris | Draw calls |
  |---|---|---|
  | Player kart (body + 4 wheels + driver, `'full'`) | <= 20 000 | <= 18 |
  | Bot kart near (`'lite'`, < 25 m) | <= 8 000 | <= 6 |
  | Bot kart mid LOD (25-60 m) | <= 2 500 | <= 3 |
  | Bot kart far LOD (> 60 m) | <= 700 | 1 |
  | Whole grid (player + 7 bots, worst case all near) | <= 76 000 | <= 60 |

  Player split [E]: chassis + bodywork 5.0k, 4 tyres 6.4k (32 radial x 12 profile, tread via
  normal map), rims / hubs / brake disc 1.6k, engine + exhaust + chain 1.6k, seat + steering
  wheel + pedals 1.2k, driver 3.6k (helmet 1.6k + suit / gloves / boots 2.0k) = 19.4k.
  Materials are MERGED by material (paint, rubber, rim metal, black plastic, carbon, decal atlas,
  visor glass, suit fabric, leather) with the vertex-colour AO baked; wheels are 4 separate
  Groups (they spin / steer) but share geometry. Bots use a shared wheel `InstancedMesh`-free
  approach (merged static wheel geometry per kart, 4 small meshes).

### 4.2 Kart bodies (4 variants, identical physics)

All with real tyres (slick: smooth with tread-line normal map; rental: slightly bigger
profile; front 10 x 4.50-5 look, rear 11 x 7.10-5 look), magnesium-look rims with spoke detail
and a hub nut, brake disc on the rear axle (and on front for `sprint`), an engine block with
cylinder fins + carburettor + air filter + exhaust pipe and silencer (`exhaust` anchor =
cartoon `EXHAUST_POINT` so exhaust FX stays put; electric has a battery box and motor instead),
bucket seat with a seat-back stay, a REAL steering wheel (3-spoke, grip bands, quick release hub;
angle driven by `steeringWheel.rotation.x`), pedals, tubular chassis rails, floor tray, a
front bumper and rear bumper bar, number plates (front nose cone, rear, both side pods), and
sponsor decals made from our invented tickers.

| Body | Look | Notes |
|---|---|---|
| `open` (open-wheel race kart) | nose cone + front fairing, side pods, full rear bumper, high seat | the hero "race" look, widest tyres |
| `rental` | rubber bumper ring all round, simpler plastic shell, thinner bodywork, bigger bumper | friendliest, chunkier tyres |
| `sprint` | low open chassis, big rear wing-free bodywork, large front brakes | thin, aggressive |
| `electric` | battery pack behind the seat, motor with orange cabling, no exhaust, `engineKind='electric'` for audio | audio hook (6) |

Decals: `drawLiveryAtlas`-style canvas atlas (<= 512 x 512) painted once per (body, livery):
paint base = livery colour, race number on the nose, sides and rear, TWO sponsor stickers made
from `COINS[].ticker` / the hero ticker in a bold sans-serif with the existing procedural coin
logo painter (`drawCoinLogo`); plus fictional brand strips ("BURN-EARN", "HODLR", "MOONCAT",
"FROG KING", "LAMBRO", "GOODMOON"): all invented parody tickers from `liveries.js`. No real
sponsor, no real coin logo. Reuse `paintLiveryAtlas` for the coin sticker and number; only the
body shells and wheels are new.

### 4.3 The 20 heroes as drivers

Common figure: human-proportioned (about 6.3 heads tall, seated), racing suit (suit colour =
hero `colors.main` darkened 25 percent with `second` side panels and `accent` piping), gloves,
boots, rib protector hump, neck collar, a full-face helmet (visor tinted dark, `second` colour
chin guard), hero-coloured helmet shell with the TICKER printed on both sides and the back, the
race number on the chest strap. Face is not visible with the visor down; with the visor up a
stylised face plate shows eye-line and brows from a 128 x 64 canvas (painted per expression,
hero eye colour `colors.eye`; skin/fur tone from `colors.main` desaturated, no cartoon snout:
the animal identity is carried by the helmet design). Scale per hero: mew 0.9, moodeng 0.95,
turbo 1.08 (broader shoulders), others 1.0. Hero silhouette must remain recognisable at 20 px
from the chase camera, so the HELMET SHELL colour is the hero's signature `colors.main` and the
accessory is a SHAPE (crest / horns / stripe), not just a decal.

| Hero (ticker) | Shell colour | Accessory translated to helmet | Suit accent |
|---|---|---|---|
| doge (DOGE) | #f0a83e gold, cream #fff1d6 centre stripe | two small shiba-ear crest fins on the crown + curled tail-swoosh decal | #ff6b3d |
| shib (SHIB) | #e8692a | red headband stripe wrapped round the shell with two cloth tails fluttering at the back (animated strip) + ear fins | #e23b3b |
| pepe (PEPE) | #5cc84a | two raised brow ridges over the visor, pink lip decal on the chin guard | #ff6f91 |
| bonk (BONK) | #f0a338 | diagonal bat stripe across the shell + bandage cross sticker | #c4823f |
| wif (WIF) | #e2a865 | pink knit-ribbed band across the crown with a small pom-pom knob | #ff8fc0 |
| floki (FLOKI) | #9aa3b5 steel | short curved horn crest on both sides (tube geometry) + nose-guard line | #d98a3a |
| brett (BRETT) | #4a8cf5 | hood-shaped rear fairing flap behind the helmet | #ff9f1c |
| popcat (POPCAT) | #f3c67a | round "O" decal on the chin guard, small bell charm on the collar | #ff4d6d |
| mog (MOG) | #b9b3ad | pixel-grid pattern on the visor, cyan edge light strips | #61f3ff |
| mew (MEW) | #fbfaf7 | tiny pink-tipped ear crest, blue bow decal | #7cc7ff |
| turbo (TURBO) | #7fae3a | goggles strap over the visor frame (goggles pushed up), red sweatband stripe | #ff3b3b |
| fwog (FWOG) | #9ad977 | two small asymmetrical eye bumps above the visor | #ffb3c7 |
| neiro (NEIRO) | #f4c27a | soft rounded ear nubs + fluffy tuft ridge (low-poly fins) | #ff8fab |
| pnut (PNUT) | #c8743a | curved squirrel-tail fin on the helmet rear (spoiler) + peanut decal | #e8c07a |
| moodeng (MOODENG) | #8f7f9a glossy | pink cheek decals + yellow ring stripe round the base | #ffd21f |
| pengu (PENGU) | #26324a navy, white chin guard | small orange beak-shaped chin spoiler + striped scarf collar | #ff9f1c |
| goat (GOAT) | #f1eee6 | small curled golden horns + gold crown stripe on the crown, red collar | #ffc83d |
| not (NOT) | #ffc83d | blue edge-ring stripe + embossed coin disc decal with "NOT" on both sides | #3a8bff |
| dogs (DOGS) | #ffffff | black ink patch decal over one eye and ear + thick outline stroke | #38b6ff |
| fart (FART) | #9be15d | purple swirl decals + a small puff-shaped crest | #6a3dff |

(Hero ids and tickers are exactly `CHARACTERS[]` in `characters.js`; no copied artwork, all
shapes invented.) Helmet shell geometry: one shared shell (about 900 tris, `LatheGeometry` +
chin guard + visor frame) with per-hero crest / accessory meshes (<= 250 tris each); crest
parts are merged into the shell mesh (vertex colours) for the lite version.

### 4.4 Visor and expression mapping

Visor states: `down` (default, speed driving), `up` (face visible), `half` (transition).
Transition by rotating the visor about its hinge, 0.18 s ease.

| Expression | Visor | Face plate |
|---|---|---|
| `focused` (default while racing) | down | n/a |
| `smug` | down | n/a (a brief light glint on the visor) |
| `angry` | down | n/a (visor tint slightly redder, helmet nod) |
| `happy` | up for 1.2 s after an overtake / pickup, else down | smile |
| `cheer` | up | open grin |
| `shocked` | up | wide eyes (after a hit) |
| `dizzy` | up | spiral-free half-closed eyes, head wobble |

Visor tint is `#10131c` at 85 percent opacity, env reflection (the visor is one transparent
mesh, the only transparent object per kart; sort order fixed).

### 4.5 Helmet camera (existing view mode)

Camera anchor = the real driver's head (hidden), same hooks as today (`userData.head`).
In realistic mode the visor frame overlay + lens dirt + vignette come from the post / CSS
(3.6), the steering wheel with gloves, the front nose cone, the left / right pods and the mirrorless
bodywork are in view. The helmet shell and visor frame
parts are tagged `userData.hideInHelmet = true` and hidden in this view (the camera is inside).

### 4.6 Garage preview, name tags, skill FX anchors

`createKartPreview(host, livery, { mode })` builds the realistic kart + driver (turntable,
studio env bake at 64 px, one key + one rim light, shadow plane) in realistic mode. Name tags
and skill FX keep using `userData.head / driver / body / wheels`. Skills that depend on
cartoon anatomy (tongue, ears, bat swing) get a realistic variant in `skills-fx.js`: the BAT
becomes a swung carbon bat without cartoon stretch, TONGUE becomes a tow-rope / grapple line from
the nose, parachute stays (RESET), `bonk/boom/pop` words are removed (3.8).

### 4.7 Tests (heroes builder)

`tests/characters-real.test.js`, `tests/kart-bodies-real.test.js`: 20 heroes build in both
`full` and `lite`, userData contract keys exist, triangle and draw-call budgets (4.1), no NaN,
no texture over 512 px in the kart atlas, `dispose()` frees geometry and textures, every hero
has a unique shell colour or accessory (ids vs `HELMET_SPECS` coverage), `REAL_BODY_OF` covers
all 8 cartoon body ids.

---

## 5. UI and settings

Owner: ui builder. Files: `src/ui/*`, `src/audio/*` (section 6). Readable-text rules from
ROUND3.md 6.4 are UNCHANGED in both modes (min 14 px, contrast, no text over busy art without a
panel). HUD box rects of ROUND3.md 6.1 are unchanged; new elements live inside or beside
existing boxes and must pass the layout overlap test (`layout.js` data + `ui-hud.test.js`).

### 5.1 Settings screen

- New row "Graphics style" under quality: two big segmented buttons CARTOON | REALISTIC
  (i18n `mode_cartoon`, `mode_realistic`, `mode_label`, `mode_hint`; en + ka; Georgian
  `რეალისტური` / `მულტფილმური`). Hint: "Realistic also uses the realistic physics for new races and
  rooms you host." Disabled while racing / paused with hint `mode_next_race`.
- Row "Telemetry" (toggle, `be.telemetry`, default off, shown only in realistic mode).
- Settings object: `mode` mirrored (1.1). `handlers.onMode(mode)` called after `setMode`.

### 5.2 Garage

- A BIG toggle at the top of the garage screen: two large buttons (min 56 px high, readable
  label) CARTOON | REALISTIC, selected one filled in the mode colour (cartoon: existing accent,
  realistic: dark steel + orange). Switching rebuilds the 3D card and the hero / body lists:
  realistic shows 4 body cards (`REAL_BODY_CANON` ids, names Open Kart, Rental, Sprint,
  Electric) instead of 8, and the 20 heroes as helmet portraits (the preview shows the driver;
  the roster thumbnail uses a flat canvas of the helmet with the ticker). Livery colour, coin
  sticker and race number work the same. Stored `livery.body` / `character` keep cartoon ids.
- The toggle also shows the physics chip "REAL PHYSICS" / "ARCADE PHYSICS" and the lap-time
  note "Times are ranked separately".

### 5.3 HUD in realistic mode

All new items are drawn with the existing HUD tech (DOM + one small canvas), updated at <= 30 Hz,
no per-frame allocations.

- Rev arc: a 240 degree arc around the speedometer (inside its box), 0 -> `rpmMax` (12 600),
  colour ramps white -> amber from 9 000 -> red from 11 500; the needle is a bright tick;
  below the arc the km/h number as today (`speed * 3.6`, REAL speeds read 0-105). No gears.
  In cartoon mode the HUD is unchanged.
- G-dot (optional telemetry, `be.telemetry`): 60 x 60 px circle with +-1.6 g range, dot at
  (`latG`, `longG`) smoothed 8 /s with a 12-sample fading trail, ring marks at 0.5 / 1.0 /
  1.5 g, dot turns amber near the grip limit (`gripUse > 0.9`) and red on `lock`; below it a small
  grip bar (`gripUse`). Placed above the speedometer box; rect registered in `layoutRects` as
  `gdot`.
- Lap delta: a pill under the lap / position box: `+0.42` red / `-0.18` green / `0.00` white,
  vs the best lap on this track + physics. Best lap profile: per sample of 10 m of lap
  distance `s` store the lap tick at which it was passed (array `Float` of `ceil(length/10)`
  entries); delta = (ticks since lap start now) - (best profile interpolated at `s`) in
  seconds; hidden until a first lap has been completed; the profile is saved with the best lap
  (`be.lapprof.<track>.<physics>`). Rect `delta` in `layoutRects`. Updates only when `s`
  advances (<= 30 Hz).
- Realistic skin: `[data-mode='realistic']` CSS custom properties give darker steel panels,
  thin 1 px lines, mono-spaced tabular numerals, orange accent; no cartoon blobs. Item box,
  skill button, pedals, RESET geometry and sizes are unchanged (touch targets unchanged).
- Draft cue on the HUD: a small "DRAFT" chip near the position when `draft > 0.3`
  (realistic only). Surface chips: "WET", "GRAVEL" toast for 1 s on entering them (once per
  entry, throttled).
- Reverse badge, camera button, pause, comic band: unchanged (comic band empty in realistic).

### 5.4 Other UI

- Results screen: shows the physics chip, "Best lap" and lap delta; leaderboard stub keys
  by physics (`leaderboardStub` call receives `physics`).
- Lobby (`lobby.js`): host sees a physics toggle next to track / laps, guests see the chip.
- `__game.state()` (QA) reports `mode` and `physics`.

---

## 6. AUDIO hooks (small additions, `src/audio/*`)

`audio.setMode('cartoon' | 'realistic')` (default cartoon; persisted by main via be.mode, not by
audio). Cartoon audio is unchanged. In realistic mode, per frame `update(snapshot, playerId)`
additionally reads the player kart fields `rpm, rpmMax, throttle, speed, lock, draft, slip,
latG, surface, brake` (all in the snapshot, 2.2). No per-frame allocation, <= 0.3 ms.

1. **Engine voice 'real'** (`engine.js` `createPlayerEngine(ctx, dest, noise, { kind })`):
   a combustion kart (bodies open / rental / sprint): firing frequency `rpm / 60` (2200-12600
   rpm = 37-210 Hz) with a sawtooth fundamental (sawtooth ALLOWED in this voice only), 2nd and
   3rd harmonic via a waveshaper, an exhaust formant (bandpass 900 Hz Q 2 + 2.2 kHz Q 1.5) whose
   gain follows throttle, intake noise (bandpass 1.2 kHz) on throttle, lowpass cutoff 900 ->
   3200 Hz with rpm, clutch-slip rise (rpm leaves the wheel speed: the pitch keeps rising while
   `rpm > speed * 430 + 300`), limiter chatter (a 14 Hz gate) at `rpm > 0.985 * rpmMax`, lift-off
   crackle (existing pops). Electric kart (`electric` body): sine whine 300 -> 2400 Hz with
   speed + a quiet gear-whine 3x partial, no pops. Level in the same range as the cartoon voice
   (headroom kept, compressor unchanged).
2. **Kerb rumble**: low-passed noise (cutoff 90 Hz) amplitude-modulated at `speed / 0.35` Hz
   (kerb stripe spacing 0.35 m) when `surface === 'kerb'`; plus a short bump on entry. Gain
   0.0 -> 0.18 by speed, fades in 80 ms. Gravel: bandpass noise 1.5 kHz Q 0.7, gain by speed,
   plus a stone-hit tick random in render time (render-only RNG allowed).
3. **Wind**: pink-ish noise -> bandpass 400-1800 Hz, gain `0.12 * (speed / topSpeed)^2`;
   x1.6 in HELMET view; the draft adds a short whoosh envelope on `draft` rising edges
   > 0.3.
4. **Tyre**: existing squeal driven by `slip`; add a distinct lock-up chirp on `lock > 0.3`
   (higher, rougher, bandpass 2.4 kHz) and a scrub on gravel / grass.
5. **Hits**: in realistic mode collision thumps are duller and shorter (bandpass 180 Hz), comic
   boing / BOOM sfx are replaced by a plastic crack + thud; the hero voices (`voice`) are muted in
   realistic mode (drivers do not squeak), pickups stay (short chirps).
6. Music: same procedural music, realistic mode lowers the lead gain by 25 percent and adds a
   subtle low drone on city; no new files.

Tests: `tests/audio.test.js` extension: `setMode` exists, engine params for real voice are
finite across the rpm range, no node churn per frame (node count stable), electric kind uses a
sine.

---

## 7. File ownership and integration

### 7.1 Ownership map

| Owner | Files (exclusive) | New files |
|---|---|---|
| physics | `src/sim/*` (`kart.js`, `race.js`, `ai.js`, `items.js`, `skills.js`, `replay.js`, `constants.js`, `track.js` optional fields, `tracks/*`, `puppet.js`), `tests/*` for sim | `src/sim/profiles.js`, `tests/real-physics.test.js`, `tests/real-replay.test.js`, `tests/real-bots.test.js` |
| graphics | `src/render/world/*`, `src/render/index.js`, `src/render/fx.js`, `src/render/toon.js`, `src/render/instance-lod.js`, `src/render/name-tags.js` | `src/render/post.js`, `src/render/materials-real.js`, `tests/real-render.test.js` |
| heroes | `src/render/kart-model.js`, `src/render/comic.js`, `src/render/skills-fx.js`, `src/render/preview.js` | `src/render/characters-real.js`, `src/render/kart-bodies-real.js`, `tests/characters-real.test.js`, `tests/kart-bodies-real.test.js` |
| ui | `src/ui/*`, `src/audio/*` | `tests/real-ui.test.js` |
| integrator | `src/main.js`, `src/online.js`, `src/net/*` (physics in room config, protocol, race-net), `src/mode.js`, `src/lineup.js`, docs (`DECISIONS.md`, `ARCHITECTURE.md`, `NETCODE.md` addenda, README) | `src/mode.js`, `tests/real-settings.test.js`, `tests/real-net.test.js` |

`characters.js` and `kart-bodies.js` (cartoon) are NOT touched. A builder who needs a change in
another owner's file asks the integrator (or adds a small hook function in their own file).

### 7.2 Cross-owner API list (who calls what)

- integrator -> sim: `createRace({ ..., physics })`, `record/verify(..., { physics })`,
  `replayPhysics(header)`, `physicsForMode(mode)`.
- integrator -> render: `createRenderer(canvas, track, { quality, mode })`,
  `renderer.mode / postActive / governor / stats()`, `makeKart(livery, { mode })`,
  `createKartPreview(host, livery, { mode })`.
- integrator -> ui: `createUI(root, { ..., onMode })`, `ui.setMode(mode)`, `ui.getMode()`,
  `ui.setPhysics(physics)` (chips), `ui.setBestLapProfile(...)` internal.
- integrator -> audio: `audio.setMode(mode)`.
- sim -> everyone (snapshot fields, 2.2): `rpm, rpmMax, draft, lock, lift, wl0..wl3, gripUse,
  surface (+ 'gravel' | 'wet')`; `state.physics`, `result.physics`.
- ui reads `kart.s`, `kart.lapTicks`, `latG`, `longG`, `gripUse`, `lock`, `draft`, `rpm`, `rpmMax`
  from the snapshot; ui never imports from `src/render`.

### 7.3 Order of work and definition of done

1. physics (2.x, tests) and ui settings / `src/mode.js` can start immediately and independently.
2. graphics (3.2-3.5 first: material factory + tone mapping + env, then textures, shadows,
   trees, fx, post, governor), heroes in parallel (4.1-4.4); both depend only on the cartoon
   `userData` contract that already exists.
3. integrator wires main / net / replay header last (1.3-1.5) and updates docs.

Every builder:

- `npm test` and `npm run build` pass; new test files are included; no existing fixture or test
  edited to make it pass (except where a test is explicitly extended).
- Cartoon mode regression: the same checks as before the change (1.6). Sim determinism: no
  `Math.random / Date / Math.sin / cos / atan2 / pow / exp / log / hypot` in `src/sim/**` outside
  `math.js`.
- Performance: realistic budgets (3.1, 4.1) asserted where testable in Node (triangle counts,
  draw-call counts by traversal, texture sizes, texture count); real-device numbers noted as
  not measured.
- No downloaded assets, no copied logos / artwork; text rules unchanged; both English and
  Georgian strings for every new UI string.
- Final report: files, APIs, how verified, gaps (what could not be tested on a real phone).

### 7.4 Known limits (accepted)

- Not photoreal: procedural textures, stylised-realistic. Real-phone timing for 3.1 is an
  estimate until profiled; governor protects the frame rate.
- Realistic physics on two touch pedals is harder than arcade; leaderboards and best laps are
  separate per physics, and cartoon + arcade stays the default for new players.
- Gravel / wet only where a track opts in; no weather, no tyre temperature or wear, no damage.
- The 4-wheel model is per-axle with per-wheel loads (not four independent tyre states); the
  inner-wheel lift is an unload ratio, not a rigid-body roll.
- Heroes in realistic mode are stylised drivers, not photoreal faces; the animal identity is
  carried by helmet shape and colour.
