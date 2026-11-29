# Burn & Earn: decisions (from the founder)

- Name: **Burn & Earn**. "Earn" means rewards (trophies, rank, skins, sponsor prizes), never promised income.
- Kart racing game inspired by Crazy Chicken Kart 2; all art and characters original.
- Platform: phones first: Telegram Mini App + mobile browser. Landscape.
- View: 3D, chase camera behind the kart.
- Controls: on-screen left/right steering buttons; the kart accelerates by itself.
- STYLE UPDATE (founder feedback: "too plastic, needs to be fun and varied"): cartoon/toon style with outlines and bright saturated colours (Mario Kart / Crash Team Racing feel), NO humans in karts: 20 original cartoon heroes, one per popular meme coin (DOGE, SHIB, PEPE, BONK, WIF, FLOKI, BRETT, POPCAT, MOG, MEW, TURBO, FWOG, NEIRO, PNUT, MOODENG, PENGU, GOAT, NOT, DOGS, FART), our own designs inspired by each coin (no copied mascot art/logos, no real people), driving like in Crazy Chicken Kart, big heads and expressions; different kart bodies (rocket, bathtub, banana, coin barrel, shopping cart, sofa, classic...); several tracks (forest lake, moon base, night crypto city...); lively tracks (spectators, animals, balloons, flags, fireworks); funny comic effects (BOOM, TO THE MOON, REKT, coin rain). This replaces the earlier "real driver" and "realistic graphics" choices. Physics stays realistic-feeling.
- Realism: realistic kart physics (inertia, grip, slides, weight transfer, speed loss off-track) + good-looking graphics that stay fast on cheap phones.
- Style: real driver and real karts; crypto-meme flavour via liveries, stickers and trackside sponsor banners (original meme-coin-style logos).
- Weapons/bonuses: rocket (homing at kart ahead), oil slick, turbo ("to the moon" rocket boost), shield, bomb on track.
- Race: 8 karts, 3 laps, about 2 minutes.
- Opponents (v1): 7 smart deterministic bots; other entrants' results on a leaderboard (ghosts optional).
- First track: mountain forest by a lake (Caucasus-like): hills, lake, bridge.
- Kart customization: colour + coin logo sticker + race number (later sold as Stars cosmetics).
- Sound: realistic engine (pitch by RPM), tyre squeal, crashes + energetic background music (can be muted).
- Later (not MVP): events with TON meme-coin entry fees, 90% burned; requires deterministic replay verification on the server, so the simulation is deterministic from seed + input log.

## Round 3 (founder feedback after playing)
- Follow Crazy Chicken Kart 2 closely in feel and features (original art only).
- Controls: manual GAS and BRAKE buttons (brake becomes reverse at standstill); no auto-accelerate.
- RESET button: when stuck/flipped/off track, the kart is lifted and dropped from above onto the track (as in Crazy Kart), with a short time cost.
- Each hero has its own SKILL (separate from pickup items) on its own button with a cooldown.
- New pickup: throwable BALL (bounces along the track, knocks karts).
- Meme-coin heroes must be more recognisable and much better looking; every detail generated with care.
- All texts must be clearly readable on a phone; visuals must look clean.
- Online with friends in real time (Supabase project "burn-earn", ref zdtphgtnzpvwdcizzctt, URL https://zdtphgtnzpvwdcizzctt.supabase.co, publishable key sb_publishable_p9NMHekieYIjvGCwcvzg4g_-aau_5uj).

## Round 4 (founder: "build the maximally realistic version, look at other racing games")
- Camera modes CHASE / CLOSE / HELMET with a switch button (done), closer default chase camera (done), reverse indicator + hint (done).
- Keep the cartoon style as the DEFAULT; add a second preset "REALISTIC" selectable in settings (both modes in one game):
  - Physics: "Realistic physics v2" profile (driver aids reduced, 4-wheel load transfer, tyre relaxation, front friction ellipse, brake lock-up, slipstream, extra surfaces) selected by a deterministic race option in the replay header/room config so old replays and online rooms stay consistent.
  - Graphics: realistic look (PBR-ish materials from procedural canvas textures, normal-mapped asphalt, baked AO, env map reflections, filmic tone mapping + bloom, wind-swaying instanced trees, realistic tyres/kart model, skid marks, smoke, speed lines, motion blur on high tier), phone quality tiers + auto governor.
  - Heroes: in REALISTIC mode the meme-coin heroes are the same characters shown as stylised-realistic driver figures in racing suits with helmets, keeping each hero's signature colour/accessory/ticker (no copied logos).
- Research and audit reports from this round: realism ceiling is "premium mobile arcade-sim", not console realism; be honest about it with the founder.

## Round 4 integration (realistic mode)
- Mode switch is a hot swap inside one renderer (no reload); only allowed outside races.
- Offline physics follows the mode; online physics follows the room. Realistic bests are stored separately.
