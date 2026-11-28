# Burn & Earn: art bible + render contracts (cartoon overhaul)

Read `DECISIONS.md` (STYLE UPDATE line is binding) and `ARCHITECTURE.md` first. This file
is the binding art direction and the contract between the render modules of the cartoon
overhaul. If you change a contract here, keep the old shape working.

Founder feedback on build 1: "too plastic". Target: **FUN, cartoon, colourful, VARIED**.
Think Saturday-morning cartoon / Crash Team Racing energy, but every shape, face and logo
is our own. **No humans in karts**: the cartoon hero itself drives, like in Crazy Chicken
Kart.

## 0. Hard rules

- Everything original and procedural: generated geometry, canvas textures, shaders.
  No downloaded models, textures, fonts or sounds.
- No real coin logos (no Doge photo, no Shiba Inu coin logo, no Pepe likeness by Matt Furie,
  no Bonk/WIF/Popcat/etc. artwork, no Notcoin or DOGS logo). The coin is evoked by its
  animal/idea plus the **ticker as plain text in our own procedural lettering**. Our designs
  are parody/inspired, never traced. No real people, no Nintendo/Moorhuhn IP (no chicken
  hero, no Mario shapes, no item-box "?" block).
- Fairness: heroes and kart bodies are cosmetic only. Identical physics, hitbox, speed.
- Phone budget: < ~120 draw calls total, few materials (share via `toon.js` caches),
  textures <= 1024 px, DPR cap 2 (`low` = 1), merged/instanced geometry, no realtime
  shadows except the optional player blob/one small shadow map on `high`.
  Long instanced/merged world meshes are culled per frame by `render/instance-lod.js`
  (nothing to do in builders); give big repeated props a cheap far geometry with
  `mesh.userData.lodFar = {geometry, distance}` (same attributes, same material).
- `src/sim` untouched by art work except the new track files (data only, deterministic).

## 1. Palettes (hex)

All colours are saturated, shadows are coloured (violet/blue), never grey-black. Outline
ink everywhere: `#1b1030`. Whites are warm: `#fffaf0`. Code source: `PALETTE` in
`src/render/toon.js` (keep both in sync).

### Lake Forest (forest-lake day)
| role | hex | role | hex |
|---|---|---|---|
| sky top | `#3aa8ff` | sky horizon | `#bfe9ff` |
| sun / key light | `#fff3c4` | fog | `#bfe3f5` |
| hemi sky / ground | `#cfeaff` / `#5f8f3a` | grass / dark grass | `#5fcf3a` / `#3e9e2a` |
| dirt path | `#d9a066` | rock | `#9a8f86` |
| road / line | `#5d5a6b` / `#fff6d8` | kerb | `#ff3b3b` + `#ffffff` |
| water / deep / foam | `#2fc3e8` / `#1478c8` / `#ffffff` | trees | `#2fae4a`, `#7ed957`, autumn `#ffb03b`, trunk `#8a5a33` |
| mountains / snow | `#7b8fd1` / `#ffffff` | accents | `#ff4d6d` `#ffd21f` `#38b6ff` `#a66cff` |

### Moon Base
| role | hex | role | hex |
|---|---|---|---|
| sky top / horizon | `#05051a` / `#1c1a4a` | key light | `#f4f1ff` |
| fog | `#1a1840` | hemi sky / ground | `#8a8cff` / `#3a3550` |
| regolith / dark | `#b9b6c8` / `#8c88a3` | crater rim / floor | `#a7a2bb` / `#7c7896` |
| rock | `#6f6a86` | road / line | `#3b3d58` / `#61f3ff` |
| kerb | `#ff8c1a` + `#2b2d44` | dome glass / frame | `#a8f0ff` / `#e8e8f4` |
| Earth in sky | ocean `#2f7bff`, land `#3ddc84`, cloud `#ffffff` | accents | `#ff8c1a` `#61f3ff` `#ff4dd2` `#ffd21f` |

### Crypto City Night
| role | hex | role | hex |
|---|---|---|---|
| sky top / horizon | `#0b0326` / `#3b0f5c` | moonlight | `#c7b8ff` |
| fog | `#2a0b4a` | hemi sky / ground | `#6a4cff` / `#1a0f2e` |
| road / wet sheen | `#24203a` / `#3a3466` | lane line | `#ffe14d` |
| kerb | `#ff2fb4` + `#22e6ff` | tower body / lit window | `#1d1838` / `#ffd76a` |
| candle up / down | `#2bff88` / `#ff3864` | neon | pink `#ff2fb4`, cyan `#22e6ff`, lime `#b6ff2b`, gold `#ffc83d` |

### FX colours
BOOM `#ff4d2e`, POW `#ffd21f`, REKT `#e8304a`, TO THE MOON `#7c5cff`, HODL! `#20d3a8`,
GM `#ffb03b`, coin `#ffc83d` (rim `#c98a12`), confetti `#ff4d6d #ffd21f #3ddc84 #38b6ff
#a66cff #ff8c1a`, dust `#f3e3c3`, dizzy stars `#fff27a`.

## 2. Toon shading

- **Material**: `MeshToonMaterial` with a shared **3-band** gradient ramp (heroes use
  **4 bands** for softer faces). Darkest band is 42% brightness, so shadows read as
  colour, not black. Use `makeToonMaterial()` from `src/render/toon.js`; never create
  Phong/Standard materials for cartoon objects.
- **Rim light**: one hard-edged rim band (view fresnel, smoothstep 0.62-0.70) added to the
  toon material, strength 0.35 default (heroes 0.35-0.5, props 0.25, terrain 0).
- **Fake AO**: baked into vertex colours with `bakeVertexAO()` (darken low vertices and
  downward-facing faces: under chins, under kart bodies, base of props). Combine with
  `paintVertexColors()` so one merged mesh + one material can carry many colours.
- **Outlines**: inverted hull via `addOutline(meshOrGroup, {thickness, color})`. Back-face
  shell pushed out along *smoothed* normals (`outlineNormal` attribute), so flat/boxy
  geometry does not crack. Thickness (local units = metres):
  heroes **0.022-0.028**, karts **0.03**, small props **0.04**, big props/buildings
  **0.06-0.12**. Colour `#1b1030` (city may use `#0b0326`). **No outlines on terrain, road,
  water, sky, particles, transparent or double-sided meshes.** Each outline costs one draw
  call: outline merged meshes only. `low` quality: no outlines (`thickness: 0` or
  `setOutlineVisible(root, false)`).
- **Lights**: `makeToonLights(theme)` (hemisphere fill + one strong key light). Toon ramps
  need a dominant direction; keep the sun high and to the side of the chase camera.
- Texture use: canvas textures only for decals (ticker, number, faces if needed, signs),
  atlased, <= 1024 px, `NearestFilter` is fine for pixel-style signs (MOG shades, city).

## 3. Proportions

- **Heroes**: head ~45% of total (seated) height, seated height 0.8-0.95 m, eyes huge
  (each eye ~1/4 head width), hands are mitts (3 fingers or none), noodle arms that reach
  the wheel. Silhouette must be readable at 120 px on a phone: one strong shape per hero
  (ears, hat, bat, crown, cloud puff).
- **Karts**: chunky, ~2.0 m long x ~1.45 m wide, short wheelbase, fat bumpers, everything
  rounded/bevelled. **Exaggerated wheels**: front radius ~0.20, rear ~0.24-0.26, wide
  balloon tyres, coloured hubs.
- Props: 1.2-1.5x real scale, soft bevels, slight lean/tilt for life; nothing perfectly
  straight (towers taper, fences wobble).

## 4. Animation principles

- **Squash and stretch**: on landing (after crest/jump) body squashes 20% then overshoots
  10%; on hit the hero squashes, kart pops up, stars circle. Recovery ease-out-back ~0.3 s.
- **Idle**: heroes bob with the engine (amplitude ~1 cm, faster in boost), blink every
  2-5 s, ears/tail/hats lag behind (secondary motion, spring damped).
- **Steering**: hero leans into the turn (body roll ~0.12 rad, head looks 0.25 rad into
  the corner), arms follow the wheel.
- **Expressions** (`setExpression`): `happy` (default, smile, open eyes), `angry` (brows
  down, flat mouth; when hit by a rocket/oil or overtaken), `shocked` (big round eyes,
  O mouth; item incoming, near miss, falling behind), `dizzy` (spiral/X eyes, wobbling head,
  stars; after spin-out). Hold an expression >= 0.6 s; return to happy.
- Render-time animation may use `Math.sin` etc. freely (render is not deterministic).

## 5. The 20 driver heroes

Each hero is our own original cartoon. The **ticker** appears only as plain text in our own
procedural lettering on the kart livery and in the UI. Gameplay is identical for all.
Ids are the lowercase ticker. `'frogo'` (old default) is an alias for `pepe`.

| # | id / ticker | hero name | design brief (own design) | colours (main / second / accent) | personality | signature taunt |
|---|---|---|---|---|---|---|
| 1 | `doge` DOGE | Biscuit | classic happy shiba: round face, curled tail, raised "eyebrow" dots, big smile | `#f2b04a` / `#fff1d6` / `#ff6b3d` | endlessly delighted, treats every crash as a new friend | "Much fast. Very lead. Wow!" |
| 2 | `shib` SHIB | Kenji | slimmer orange shiba with a red samurai headband (knot tails flutter) | `#e9762b` / `#fff4e6` / `#e23b3b` | disciplined little warrior, bows before overtaking | "My racing line is sharper than your blade!" |
| 3 | `pepe` PEPE | Lippo | round lime frog, huge glossy pink lips, cheerful wide eyes, orange belly. NOT Furie's Pepe: no droopy lids, no brown lips, no human body/shirt | `#5cc84a` / `#f6e27a` / `#ff6f91` | smooth-talking pond crooner, blows kisses | "Mwah! See you at the finish... from behind." |
| 4 | `bonk` BONK | Bonko | stocky dog, open grin, wooden baseball bat over shoulder (swings on overtakes) | `#f0a338` / `#fff0d0` / bat `#c4823f` | loud, bouncy slugger | "BONK! Go to slow lane!" |
| 5 | `wif` WIF | Wiffy | floppy-eared pup in a chunky pink knit beanie with a pom-pom | `#e8b36a` / `#fff3df` / `#ff8fc0` | unbothered, cosy | "Hat stays on. Lead stays mine." |
| 6 | `floki` FLOKI | Bjorn Barkson | broad dog with a round viking helmet (stubby horns), braided beard tuft | `#d98a3a` / `#fff0d8` / helmet `#9aa3b5` | booming raider, sings on straights | "To the great hall, via the inside line!" |
| 7 | `brett` BRETT | Blu | chill blue blob-frog, half-closed relaxed eyes, orange hoodie with hood up | `#3b7bf0` / `#9ec5ff` / `#ff9f1c` | laid-back, drives one-handed | "Chill, bro. You will catch me... eventually." |
| 8 | `popcat` POPCAT | Popper | round cat whose mouth pops into a giant O (animated on bumps/items) | `#f3c67a` / `#fff6e8` / `#ff4d6d` | hyper, can't stop popping | "POP! POP! POP!" |
| 9 | `mog` MOG | Mogsy | grey cool cat, smug half-smile, **pixel sunglasses** (canvas, nearest-filter) that drop on overtakes | `#c9c3bb` / `#f2eee8` / `#111111` | too cool to blink | "Deal with it." |
| 10 | `mew` MEW | Mewlet | tiny white kitten, pink ears, sits on a cushion to reach the wheel | `#fbfaf7` / `#ffd1dc` / `#7cc7ff` | polite, secretly ruthless | "mew." |
| 11 | `turbo` TURBO | Turbo Tad | muscular toad, huge arms, racing goggles on forehead, tank top | `#7fae3a` / `#e9d68a` / `#ff3b3b` | gym bro, flexes at checkpoints | "Leg day pays off!" |
| 12 | `fwog` FWOG | Fwoggy | tiny derpy frog, eyes looking two ways, tongue out | `#8fd46a` / `#e8f7c8` / `#ffb3c7` | clueless yet always on the line | "wat." |
| 13 | `neiro` NEIRO | Mochi | small fluffy shiba pup, huge cheeks, fluff tufts | `#f4c27a` / `#fffaf0` / `#ff8fab` | wags so hard the kart wobbles | "Smol but speedy!" |
| 14 | `pnut` PNUT | Nutty | squirrel with a giant tail and a peanut clutched to its chest | `#c8743a` / `#f6dcc0` / `#e8c07a` | twitchy, protective of the peanut | "Hands off my peanut!" |
| 15 | `moodeng` MOODENG | Boing | chubby baby pygmy hippo, pink cheeks, tiny ears, wet shine | `#8f7f9a` / `#f2b8c6` / `#ffd21f` | sassy, bitey, bouncy | "Splash zone, coming through!" |
| 16 | `pengu` PENGU | Waddles | round penguin ball, orange feet on the pedals, little scarf | `#26324a` / `#ffffff` / `#ff9f1c` | cheerful slider, flaps on jumps | "Slide left, slide right, slide past you!" |
| 17 | `goat` GOAT | Sir Gruff | white goat, curly horns, chin beard, tiny crooked gold crown | `#f1eee6` / `#c9b79a` / `#ffc83d` | self-declared greatest | "Greatest. Of. All. Track." |
| 18 | `not` NOT | Coinboy | a smiling gold coin (blank face, our own emboss) with noodle arms and legs | `#ffc83d` / `#fff1a8` / `#3a8bff` | taps the wheel, very upbeat | "Not even close!" |
| 19 | `dogs` DOGS | Sketch | black-and-white doodle dog: white body, thick wobbly ink lines (outline 1.5x), one black ear patch | `#ffffff` / `#1b1b1f` / `#38b6ff` | loyal to the pack | "Woof. Drawn to win." |
| 20 | `fart` FART | Puff | friendly green gas-cloud buddy made of 5-7 merged puffs, stubby arms, giggling | `#9be15d` / `#d8f7a8` / `#6a3dff` | giggly, leaves a harmless sparkle trail | "Smell ya later!" |

Eye colour per hero is in `CHARACTERS[i].colors.eye`. Data source of truth:
`src/render/characters.js` (`CHARACTERS`).

## 6. Kart bodies (cosmetic, identical physics)

`classic` chunky go-kart (fat bumper, side pods) · `rocket` stubby rocket with fins and
flame nozzle (flame grows in turbo) · `bathtub` claw-foot tub, bubbles, rubber-duck hood
ornament · `banana` hollow giant banana, peel flaps as skirts · `barrel` coin barrel:
wooden barrel stuffed with gold coins, metal hoops as bumpers · `cart` shopping cart (hero
in the kid seat) · `sofa` puffy couch with cushion bumpers · `chair` executive office chair
with a desk-fan spoiler. All share the same wheel set (built by kart-model.js), hitbox and
stats. Livery: body colour + ticker text decal + race number plate.

## 7. Tracks

- **Lake Forest** (`lake`, existing sim track, restyled): candy-green hills, round lollipop
  and cone trees in 3 colours, turquoise lake with foam ring, wooden bridge painted red,
  mountains as soft lavender cones with snow caps, waterfall into the stream.
- **Moon Base** (`moon`): grey-lilac craters (crater rings as terrain decals/bumps), the
  Earth hanging big in the sky, glass domes with glowing interiors, antenna masts, landing
  pads, low-gravity *look only* (floaty dust, slow-falling particles; physics unchanged).
- **Crypto City Night** (`city`): neon skyscrapers (instanced towers, lit-window texture),
  candlestick-chart billboards (green/red animated bars), wet-look road without rain: fake
  reflections via a darker road with stretched emissive streaks under neon signs (no SSR,
  no planar reflection), elevated highway section, coin-shaped street lamps.

## 8. Lively props per theme

| Lake Forest | Moon Base | Crypto City Night |
|---|---|---|
| spectator stands with bobbing animal crowds (instanced, vertex-shader bob) | astronaut-animal crowd in bubble helmets behind glass | crowds on rooftops and balconies |
| cheering animals by the track (deer, bears, ducks waving) | rockets launching in the background (loop every ~20 s) | flying drones with blinking lights |
| hot-air and party balloons (gentle sway) | satellite dishes rotating | neon signs flickering (HODL, GM, WAGMI, our own glyphs) |
| flags and bunting along the straight | rover parked, blinking beacons | candlestick billboards, ticker tape screens |
| windmill on the hill (spinning blades) | cratered rocks, floating dust | blimp with scrolling text |
| waterfall + spray particles | Earth rotating slowly | searchlights sweeping the sky |
| fireworks at the finish (all tracks) | fireworks (all tracks) | fireworks (all tracks) |

Crowds and banners are instanced; animated props move in vertex shaders or via a few
transforms per frame (no per-object matrix updates for hundreds of instances).

## 9. Comic FX

- Text bursts as camera-facing billboards from one canvas atlas: **BOOM** (bomb), **POW**
  (rocket hit), **REKT** (spin-out / oil), **TO THE MOON** (turbo), **HODL!** (shield
  block), **GM** (race start), plus WAGMI / ZOOM / BONK! / NGMI. Pop-in with overshoot,
  wobble, fade in ~0.9 s, thick ink outline baked into the atlas.
- **Coin rain** on overtakes (spinning gold coins arc and fall), **confetti** at finish
  and podium, **cartoon dust puffs** on kerbs/grass/landing, **stars circling** a dizzy
  driver, **speed lines** (screen-space streaks) during turbo.

## 10. Render contracts (cartoon overhaul)

```
src/render/toon.js            (implemented)
  PALETTE, INK, themePalette(theme)
  makeGradientTexture(bands=3) -> DataTexture (cached per band count, Nearest)
  makeToonMaterial({color, emissive?, emissiveIntensity?, map?, vertexColors?, bands=3,
                    rim=0.35, rimColor?, transparent?, opacity?, side?, fog?, shared=true})
       -> MeshToonMaterial; shared+cached when no map (userData.shared: never dispose)
  addOutline(meshOrGroup, {thickness=0.03, color=INK, filter?}) -> Mesh[] hulls
       (children of each mesh, userData.isOutline; InstancedMesh supported; skips
        transparent/double-sided/skinned/userData.noOutline; thickness<=0 -> [])
  removeOutline(root), setOutlineVisible(root, on), ensureOutlineNormals(geometry)
  paintVertexColors(geo, color), tintVertexColors(geo, color, amount),
  bakeVertexAO(geo, {minY?, maxY?, strength=0.45, downStrength=0.25, power=1.6})
  makeToonLights(theme) -> Group (userData.sun, userData.hemi), disposeToonCaches()

src/render/characters.js      (stub: placeholder big-head hero)
  CHARACTERS[20] {id, ticker, name, species, colors{main,second,accent,eye}, prop,
                  personality, taunt}, CHARACTER_IDS, DEFAULT_CHARACTER='frogo' (-> pepe),
  characterById(id), EXPRESSIONS
  makeCharacter(id, {outline, thickness}) -> Group, seated, origin at hips, faces +x;
    .setExpression('happy'|'angry'|'shocked'|'dizzy'),
    .update(dt, {steer, accel, hit, boost}); userData {id, hero, head, body, armL, armR, dispose}

src/render/kart-bodies.js     (stub: placeholder shells)
  KART_BODIES[8] {id, name, description}, KART_BODY_IDS, DEFAULT_BODY='classic'
  makeKartBody(bodyId, {color, coin, number, outline, thickness}) -> Group, nose +x;
    userData {bodyId, wheelAnchors[4] FL FR RL RR, wheelRadius{front,rear}, seat,
              steeringWheel, liveryAnchors{left,right,front}, exhaust, dispose}

src/render/kart-model.js      (to become)
  makeKart({character='frogo', body='classic', color, coin, number}) combines a body,
  the shared exaggerated wheel set at the wheel anchors and the hero at the seat.
  The old API (makeKart({color, coin, number}), userData.wheels/frontWheels/driver/head/
  body/steeringWheel/update/dispose, EXHAUST_OFFSET, REAR/FRONT_WHEEL_OFFSETS) keeps working.

src/render/world/themes/{lake,moon,city}.js
  buildTheme(scene, track, quality) -> {update(dt, snapshot), dispose()}
  world/index.js picks the theme by track.theme (default 'lake').

src/render/comic.js           (stub: sprite placeholders)
  COMIC_WORDS; createComic(scene, camera) -> {burst(text, position, color?),
  coinRain(position), confetti(position), update(dt), clear(), activeCount(), dispose()}

src/sim/tracks/moon.js, src/sim/tracks/city.js
  same TrackDef format as tracks/lake.js plus `theme: 'moon' | 'city'` (lake gets
  `theme: 'lake'`); registry src/sim/tracks/index.js -> {TRACKS, trackById(id)}.
  Pure deterministic data; scenery fields per theme are render hints only.
```

Draw-call budget per kart with the cartoon overhaul: body (1) + outline (1) + wheels
instanced (1) + hero merged (1) + hero outline (1) + decals (1) + blob shadow (1) <= 7-8.
Heroes should be merged into one vertex-coloured mesh (plus at most one decal mesh for
eyes/canvas parts); the placeholder stub is not yet merged.
