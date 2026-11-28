# Burn & Earn

Phone-first 3D cartoon kart racer (Telegram Mini App + mobile browser, landscape).
Twenty original cartoon heroes, one inspired by each of twenty popular meme coins, race
8-kart, 3-lap races of about two minutes on three tracks: **Lake Forest**, **Moon Base** and
**Crypto City Night**. All art is procedural (generated geometry, canvas textures, shaders);
there are no downloaded assets, real coin logos or real people.

"Earn" means in-game rewards (trophies, rank, skins). It never means promised income.

## How to play

1. **Race ▶** on the title screen, or **Garage** first to pick your look:
   - **Driver**: one of 20 heroes (arrows, or tap a face).
   - **Kart**: body style (classic, rocket, bathtub, banana, coin barrel, shopping cart, sofa...).
   - **Paint**: colour, coin sticker and race number.
2. **Choose track**, then **RACE ▶**.
3. After the 3-2-1-GO countdown the kart **accelerates by itself**. You only steer and use items.
4. Drive through **? gift boxes** to get a spell (item), then fire it with the big round
   **spell button** (bottom right; it shows "?" while empty, rolls when you pick a box up
   and pulses when ready):
   - **Rocket**: homes in on the kart ahead. Hold **look back** (the mirror button above the
     spell button) while firing and it flies **backward** at the kart behind you.
   - **Oil slick**: dropped behind you; karts that hit it spin out (REKT).
   - **Turbo**: "TO THE MOON" boost.
   - **Shield**: blocks one hit (HODL!).
   - **Bomb**: left on the track and explodes when someone gets close.
5. Off-road (grass, sand, moon dust) slows you down; walls and other karts bump you.
6. After 3 laps the results table shows your place, total time and best lap. **Retry**
   races the same track again. Your best time per track is saved on the device.

## Controls

| Action | Phone (touch) | Keyboard |
|---|---|---|
| Steer left | ◀ button, bottom left | ← or A |
| Steer right | ▶ button (next to ◀, or bottom right with the "split" layout in Settings) | → or D |
| Use spell (item) | big round spell button, bottom right | Space, ↑, W, E or Enter |
| Look back (hold) | mirror button above the spell button | hold Q or B |
| Pause | ❚❚ button, top right | Esc |

Settings: music, sound effects, haptics, graphics quality (low / medium / high; the game
drops to low by itself if the phone is too slow), button layout, language (English / Georgian).
Portrait mode shows a "turn your phone sideways" screen.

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

Docs: `DECISIONS.md` (founder decisions), `ARCHITECTURE.md` (module contracts, test
hooks), `ART.md` (art direction, render budgets).

The simulation (`src/sim`) is deterministic: a race is fully defined by its seed and the
input log, so results can later be verified on a server.

### Automated playthrough

Add `?test=1` to the URL to get `window.__game` (see ARCHITECTURE.md), e.g. in Playwright:

```js
await page.goto('http://localhost:4173/Jack/?test=1');
await page.evaluate(() => { __game.lockQuality('medium'); __game.start('lake'); });
while (!(await page.evaluate(() => __game.tick(300).finished))) {}
```
