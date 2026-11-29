# Burn & Earn: Road map (28 Nov 2026)

Time = my working time with parallel agents (wall-clock), not the founder's time. "You" = things only the founder can do.
Estimates are honest ranges; the first real-phone and real-server tests will move them.

## Done
| Version | What | Status |
|---|---|---|
| v0.1 | Deterministic sim, 3 tracks, 8-kart race with smart bots, items, cartoon 3D look, 20 meme-coin heroes (original designs), audio + music, GitHub Pages | done |
| v0.2 | Gas/brake/reverse, reset from above, 20 hero skills, ball item, spell button, look-back, camera modes (chase/close/helmet), readable HUD, Georgian + English | done |
| v0.3 | Online core: rooms, share link, lobby, networked race (Supabase Realtime), tested locally with 2-8 pages and message loss | done, not yet tested on the real server |

## In progress
| Version | What | Time left |
|---|---|---|
| v0.4 REALISTIC mode | Second preset: realistic physics profile (load transfer, tyre relaxation, lock-up, slipstream, surfaces), realistic graphics (PBR-style materials, env reflections, bloom/vignette, wind trees, skid marks), helmeted drivers in realistic karts, quality tiers + auto governor | 4-6 h |

## Next
| Version | What | Time | You |
|---|---|---|---|
| v0.5 First real tests | Test online on the real Supabase with 2-4 friends; fix connection bugs; test on real phones (iPhone Safari, Android Chrome): fps, heat, touch feel, sound; tune tiers | 2-4 h fixes (+ your test sessions) | Play with friends and send screenshots/video; Supabase dashboard: check Realtime public channels |
| v0.6 Polish round | Fix everything found in v0.5; 290-330 px tall layouts on every screen; accessibility (colour-blind icons, reduce motion); tutorial for first race; better garage | 3-5 h | Feedback |
| v0.7 Telegram Mini App | Bot via BotFather, Mini App link, auto sign-in, share into chats as "challenge" link (startapp), haptics, fullscreen, "your turn/ready" notifications from the bot | 3-4 h | Create bot in @BotFather (10 min), give the bot username; token goes to Supabase secrets (never in chat) |
| v0.8 Accounts, progress, leaderboards | Telegram/guest accounts, daily deal race (same seed for all, verified by replay), global + friends leaderboards, best laps/ghosts, stats, achievements, coin/trophy progression | 6-8 h | - |
| v0.9 Monetisation (free-to-play) | Telegram Stars shop for cosmetics (kart paints, helmets, decals, trails), season pass, rewarded ads for retry/extra coins (Monetag/Adsgram), server-side purchase verification, no pay-to-win | 6-10 h | Accounts at Monetag/Adsgram; Stars payout (Fragment/TON wallet); tax/legal setup (accountant) |
| v1.0 Public launch | Hardening (rate limits, abuse protection, error monitoring, backups), privacy policy + terms, load test, Supabase Pro (~$25/mo) if rooms > 4 players, store listing text/art, launch posts | 6-8 h | Pro plan decision; approve legal texts; marketing budget (the $100) |

## Later (needs decisions)
| Item | What | Time | Notes |
|---|---|---|---|
| Events with meme-coin entry + burn | Paid events: entry in TON meme-coins, 90% burned, prizes by host. Deterministic replay verification (already in the sim), smart contract / burn flow, event creator tools | 20-40 h + audit | **Needs a lawyer first** (gambling/securities rules differ by country; skill-based prize games can still count as gambling). Smart contract audit costs thousands of $, far above the $100 budget. Do NOT launch before legal advice |
| More content | 3-6 more tracks, more kart bodies, more heroes (community-voted), weather, night races | 2-4 h per track | - |
| Real-time 8-player on Pro | Raise message rate budget, dedicated game server if popular | 8-15 h | Cost grows with players |
| iOS/Android apps | Capacitor wrapper, push notifications, Sign in with Apple, store review | 3-4 sessions + 2-5 weeks review | Apple $99/yr, Google $25; store rules restrict selling crypto-denominated items in apps |
| Photo mode, replay cameras, ghost kart, lap delta | UX realism items from the research | 6-10 h | - |

## Total to a public launch (v1.0)
About **30-45 hours of my work** from today, spread over roughly **2-4 weeks** of calendar time because real-phone testing, store/ad/Telegram accounts and legal steps depend on you.

## Honest risks
- Telegram mini-app games have low retention (typical D1 ~22%, D7 ~4%); most solo games earn little. Treat v0.9 income as an experiment.
- Free Supabase plan: about one 2-4 player room at a time. Fine for tests, not for growth.
- Phone GPUs vary: real-phone tests may force simpler graphics tiers.
- Realistic mode will look "premium mobile", not console-level.
- Meme-coin names/logos: our heroes are original designs; use official art only with permission.
