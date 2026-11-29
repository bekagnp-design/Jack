# Burn & Earn

Phone-first 3D cartoon kart racer (Telegram Mini App + mobile browser, landscape).
Twenty original cartoon heroes, one inspired by each of twenty popular meme coins, race
8-kart, 3-lap races of about two minutes on three tracks: **Lake Forest**, **Moon Base** and
**Crypto City Night**. All art is procedural (generated geometry, canvas textures, shaders);
there are no downloaded assets, real coin logos or real people.

"Earn" means in-game rewards (trophies, rank, skins). It never means promised income.

## How to play

1. **RACE ▶** on the title screen, or **Garage** first to pick your look:
   - **Driver**: one of 20 heroes (arrows, or tap a face). The card shows the hero's
     **skill** and what it does.
   - **Kart**: body style (classic, rocket, bathtub, banana, coin barrel, shopping cart, sofa...).
   - **Paint**: colour, coin sticker and race number.
2. **Choose track**, then **RACE ▶**.
3. After the 3-2-1-GO countdown, hold **GAS** to drive (the kart stands still until you do).
   Pressing GAS exactly at GO gives a rocket start. **BRAKE** slows you down; held at a
   standstill it **reverses**. Tapping BRAKE while holding GAS and steering at speed makes
   the kart **hop into a drift**; a long drift gives a mini-turbo when you let go.
   The first race shows a short coach (GAS, BRAKE, RESET).
4. Drive through **gift boxes** to get an item, then fire it with the big round
   **ITEM** button (bottom right, above GAS):
   - **Rocket**: homes in on the kart ahead. Hold **look back** (the eye button under the
     map) while firing and it flies **backward** at the kart behind you.
   - **Oil slick**: dropped behind you; karts that hit it spin out (REKT).
   - **Turbo**: 1.5 s "TO THE MOON" boost.
   - **Shield**: blocks one hit for 8 s (HODL!).
   - **Bomb**: left on the track, explodes when someone gets close.
   - **Ball**: thrown ahead (or behind while looking back), bounces off the barriers for
     6 s and spins whoever it hits, the thrower included once it is armed.
5. Every hero has a **SKILL** (the round button left of ITEM, with the hero's face). Its
   ring fills while you race (about 20 s, faster when you are behind, drift or overtake;
   every kart starts 25 % charged). When it says **READY**, tap it. See the table below.
6. **RESET** (orange parachute, top right): when you are stuck, flipped, facing the wrong
   way or off the track, the kart is lifted and dropped by parachute onto the track at the
   last good spot (about 1.2 s without control, 3 s cooldown). The game also does this by
   itself after about 4 s stuck / wrong way, or 1 s out of the world.
7. Off-road (grass, sand, moon dust) slows you down; walls and other karts bump you.
8. After 3 laps the results table shows your place, total time and best lap. **Retry**
   races the same track again. Your best time per track is saved on the device.

## Game modes: Cartoon and Realistic

Settings -> **Mode** (also in the garage menu; only switchable outside a race). One codebase, two looks:

- **Cartoon** (default): bright toon art, comic HUD, arcade physics.
- **Realistic**: PBR-lit karts with helmeted drivers, filmic tone-mapping, bloom, wet-road
  reflections at night, a quieter HUD, and a different engine sound. It is still procedural,
  low-poly scenery (see limits in ARCHITECTURE.md), not console-level graphics.
- **Realistic physics** is a separate sim profile (`physics: 'real'`): weight transfer,
  tyre slip with understeer and lift-off oversteer, brake lock-up when trail-braking at full
  steer, loose gravel / grass / wet patches, slipstream behind a kart ahead, lower top speed and
  slower acceleration than arcade. Offline races use the profile of the selected mode; the choice is
  written into the replay header (old replays without it stay arcade). Realistic best times are
  kept apart from arcade ones. In an online room the **host** picks ARCADE or REAL for everybody
  (changing it un-readies guests); guests keep their own graphics mode.
- Add `?mode=realistic` or `?mode=cartoon` to the URL to force one for a page load. A shared room
  link does not carry the mode.
- In realistic mode an automatic quality governor lowers effects step by step (motion blur,
  bloom, shadows, normal maps, resolution) if the phone is slow.

**Camera modes**: CHASE, CLOSE and HELMET (first person, with the driver's arms and wheel) via the
yellow camera button or **C**. **Reverse**: hold BRAKE at a standstill (or **S** / down arrow).

## Controls

| Action | Phone (touch) | Keyboard |
|---|---|---|
| Steer left / right | ◀ ▶ buttons, bottom left | ← → or A D |
| Gas (hold) | big green GAS pedal, bottom right | ↑ or W |
| Brake / reverse (hold) | red BRAKE pedal, left of GAS (shows "R" while reversing) | ↓ or S |
| Use item | round ITEM button above GAS | Space or E |
| Use hero skill | round SKILL button left of ITEM | Shift or F |
| Reset (parachute drop) | orange button, top right | R |
| Look back (hold) | eye button under the minimap | hold Q or B |
| Camera view (CHASE / CLOSE / HELMET) | yellow camera button left of the eye button (remembered) | C |
| Pause | ❚❚ button, top right | Esc |

Touch is fully multi-touch: hold GAS with the right thumb, steer with the left, and tap
ITEM / SKILL / RESET with any free finger. A thumb on GAS can slide onto BRAKE (or roll
onto ITEM / SKILL to fire them) without lifting.

Settings: music, sound effects, engine volume, vibration (haptics), graphics quality
(low / medium / high; the game drops to low by itself if the phone is too slow),
**Auto gas** (the kart accelerates by itself; BRAKE still works), language (English /
Georgian). Portrait mode shows a "turn your phone sideways" screen.

## Hero skills

Six skill types; every hero of a type has exactly the same numbers (only the look
differs), so no hero is stronger than another of its type.

| Hero (coin) | Skill | What it does |
|---|---|---|
| Biscuit (DOGE), Turbo Tad (TURBO), Mochi (NEIRO), Puff (FART) | Much Wow, Leg Day Launch, Zoomies, Gas Gas Gas | **Burst**: 3 s super-boost (faster than turbo, extra grip) |
| Bonko (BONK), Nutty (PNUT), Sir Gruff (GOAT) | Bonk Bat, Nut Cracker, GOAT Headbutt | **Smash (spin)**: spins every kart within 4.5 m |
| Popper (POPCAT), Mogsy (MOG) | Sonic Pop, Mog Stare | **Smash (push)**: pushes karts within 6.5 m away and slows them, pops rockets / balls / bombs near you |
| Lippo (PEPE), Fwoggy (FWOG), Mewlet (MEW) | Tongue Grapple, Sticky Lick, Yarn Hook | **Grapple**: hooks the kart 6-45 m ahead, slows it and pulls you to it, then slingshots you past |
| Waddles (PENGU), Blu (BRETT), Wiffy (WIF) | Ice Slide, Chill Puddle, Hat Trap | **Trap**: drops a trap behind you (the first kart to touch it spins) and boosts you away |
| Kenji (SHIB), Bjorn Barkson (FLOKI) | Samurai Dash, Viking Ram | **Ram**: 1.6 s unstoppable dash, immune to hits, spins every kart you touch |
| Boing (MOODENG) | Boing Bounce | **Bounce**: big jump over karts and traps; karts where you land are slowed |
| Coinboy (NOT), Sketch (DOGS) | Coin Magnet, Fetch! | **Magnet** (needs an empty item slot): steals the item of the nearest kart within 40 m, or rolls you a new one |

Skill hits are short (0.8 s spin); a shield blocks them, and a kart that was just hit by a
skill is immune to skills for 2 s.

## Play with friends (online)

1. **Play with friends** on the title screen, type your name, **Create room**.
2. Share the room: **Share**, **Telegram** or **Copy link**. Friends open the link (or
   tap **Join with code** and type the 6-character code). The shared link is the game's
   web address with `?room=CODE`; a Telegram Mini App launch with the start parameter
   `room_CODE` also goes straight into the room.
3. Everyone picks a hero in the lobby and taps **Ready**. The host picks the track and
   1-5 laps and taps **START** (alone: "Start with bots"). Bots fill the empty seats of the
   8-kart grid. If the host changes the track or laps, guests have to tap Ready again.
4. After the race the host taps **Back to lobby** for the next one; **Leave** quits the
   room. Somebody who joins during a race waits in the lobby and races the next one. If the
   host leaves, another player takes over automatically.

Online races are for fun: nothing is verified, no best times or stats are saved.

**Backend and free-plan limits.** Online play uses Supabase Realtime only (no tables, no
login) of the project in `src/net/config.js` (publishable key; Realtime must allow public
channels, the default). On the **Supabase Free plan** the limit that matters is 100
Realtime messages per second for the whole project (every message sent *and* every
delivery counts), so the game lowers its send rate to stay inside it:
- **One room at a time with 2-4 players** works well (2 players at 12 updates/s; 3-4 at
  3-5 updates/s, remote karts then lag about 0.3-0.5 s). Bots do not cost messages.
- Rooms of 5-8 players exceed the free plan; the lobby warns "big rooms need the paid
  server" and Supabase may disconnect players until the rate drops.
- About 11 000 messages per 2-player race, so the 2 million free messages a month last
  about 180 such races. Other free limits (200 connections, 20 presence updates/s) are
  not reached by one room.
- After upgrading (Pro: 500/s, no spend cap / Team: 2500/s) raise
  `REALTIME_EVENTS_PER_SEC` in `src/net/config.js`; the rate adapts by itself.

Details: `NETCODE.md`. To try it without a server, open two tabs with `?net=local`
(BroadcastChannel between tabs; add `&netloss=0.2&netlag=120` to simulate a bad network).
`?net=off` hides online play.

## Development

Requirements: Node 20+ (22 used in CI/tests).

```sh
npm install
npm run dev       # dev server (open the printed URL; on a phone use the LAN address)
npm test          # node:test suites (sim determinism, physics, render/ui unit tests)
npm run build     # production build into dist/ (base /Jack/; BASE_PATH=/ to change)
npm run preview   # serve dist/ at http://localhost:4173/Jack/
```

Extra preview pages (also built): `dev/world.html`, `dev/karts.html`,
`dev/characters.html`, `dev/ui.html`, `dev/audio.html`.

Docs: `DECISIONS.md` (founder decisions), `ROUND3.md` (round-3 spec: pedals, reset,
skills, ball, HUD), `ARCHITECTURE.md` (module contracts, test hooks), `ART.md` (art
direction, render budgets), `NETCODE.md` (online rooms).

The simulation (`src/sim`) is deterministic: a race is fully defined by its seed and the
input log, so results can later be verified on a server.

### Automated playthrough

Add `?test=1` to the URL to get `window.__game` (see ARCHITECTURE.md), e.g. in Playwright:

```js
await page.goto('http://localhost:4173/Jack/?test=1');
await page.evaluate(() => { __game.lockQuality('medium'); __game.start('lake'); });
while (!(await page.evaluate(() => __game.tick(300).finished))) {}
```

For real touch input use a CDP session (`Input.dispatchTouchEvent`); the recipe is in
ARCHITECTURE.md ("End-to-end / QA hooks").
