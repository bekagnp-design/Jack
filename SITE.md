# KartCoin site: build spec (v0.6, 3 Dec 2026)

KartCoin = a CoinMarketCap-style **meme-coin market site** (phone-app look, black theme) with the
kart game built in. Every meme coin is a **team**; races give the player's team points in a league.
Visual reference: `docs/kartcoin-mockup.html` (approved by the founder: dark CMC app, game first on home).
Language: Georgian (default) + English. All data must be honest: offline/sample data is labelled,
"not investment advice" is shown. No gambling, no paid entry, no wallets needed (wallet = "soon").

## Pages (vite multi-page, base /Jack/)
- `index.html` -> the KartCoin site, portrait, `src/site/main.js` + `src/site/site.css`. Must NOT import three.js
  (fast first load). Hash routes: `#/` home, `#/markets`, `#/coin/<coingeckoId>`, `#/league`, `#/me`.
- `race.html` -> the game (what index.html is today, `src/main.js`), landscape, full screen.
  Query params: `quick=1` (one-thumb quick race), `team=<TICKER>` (team/hero), `daily=1` (daily race seed),
  `from=site` (show a back-to-site button). Without params it behaves exactly like the game today.

## Shared modules and exact interfaces (each file has ONE owner)
- `src/kc/teams.js` (owner: data agent): `export const TEAMS` = 20 entries
  `{ ticker, name, cgId, emoji, color, hero }` for the 20 heroes in DECISIONS.md (hero = the hero id used by
  the game liveries in `src/sim/liveries.js`), `teamByTicker(t)`, `teamByCgId(id)`.
- `src/kc/market.js` (owner: data agent): `fetchMarkets({force}) -> Promise<{coins, source:'live'|'cache'|'sample', updatedAt}>`
  coin = `{ id, symbol, name, image, price, mcap, volume, ch1h, ch24h, ch7d, spark:number[], rank, solana:boolean }`.
  CoinGecko public API (`/coins/markets?vs_currency=usd&category=meme-token&sparkline=true&price_change_percentage=1h,24h,7d&per_page=100`),
  Solana flag from category `solana-meme-coins` ids; localStorage cache 120 s; on failure the bundled
  `public/data/memes-sample.json` with source 'sample'. `fetchChart(id, days) -> Promise<{points:[t,price][], source}>`
  (`/coins/{id}/market_chart`), sample fallback = synthesised from the sparkline and labelled.
  `formatPrice`, `formatUsd` (compact $1.2B), `formatPct`. Never throw to the UI.
- `src/kc/league.js` (owner: backend agent): Supabase RPC client (uses `src/net/config.js` URL/key, supabase-js):
  `submitResult({team, score, place, finishMs, name, hash, mode}) -> Promise<{ok, error?}>`,
  `teamStandings(period:'day'|'week') -> Promise<{rows:[{team, points, players, races}], source}>`,
  `topPlayers({period, team?, limit}) -> Promise<{rows:[{name, team, best, races}], source}>`.
  Player identity: `getPlayer()` -> `{ id (uuid in localStorage kc.player), name, team }`, `setPlayer(patch)`.
  Offline -> rows [] with source 'offline' (never throw). Daily key = UTC date.
- `src/kc/daily.js` (owner: game agent): `dailyKey(date=new Date())` UTC 'YYYY-MM-DD', `dailySeed(key)`,
  `dailyTrack(key)` (rotates the 3 tracks), `quickScore({place, finishTicks, coins})` 0..2000 integer.

## Quick race (owner: game agent)
One-thumb, ~45-60 s, auto-gas, tap/hold left or right half of the screen to steer, one round "⚡" button
(uses item, else skill). 1 lap (deterministic race option `laps`, carried in the replay header; default 3
keeps old replays valid). Daily race = same seed + track for everyone that UTC day. Result card: big score,
"+N points to TEAM", place, again (instant restart, <1 s), share (Telegram share / navigator.share / copy),
back to site. Submit via `src/kc/league.js`. Full screen: Fullscreen API + orientation lock on first tap where
supported, Telegram `requestFullscreen`/`lockOrientation` when available, iOS Safari: "Add to Home Screen" hint.
Cartoon mode is forced in quick mode (Crazy Chicken Kart 2 feel).

## Backend (owner: backend agent) Supabase project burn-earn
Migration `kartcoin_league`: table `kc_results` (RLS on, no direct client policies), security-definer RPCs
`kc_submit`, `kc_team_standings`, `kc_top_players` granted to anon; validation (team in allow-list, score
0..2000, place 1..8, name <= 20 chars, sane finish time), rate limit (1 result / 20 s / player, 80 / day / player).
Honest limit: v1 trusts the client inside these bounds; replay verification later.
