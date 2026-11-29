# Burn & Earn: online rooms (netcode)

Real-time races with friends: 2-8 humans per room, bots fill the grid, no money, casual
trust (nothing is verified). Paid events later use the deterministic replay path
(`src/sim/replay.js`), not this. Single-player is untouched: no puppet, no net code runs,
replays and hashes stay bit-for-bit identical.

```
src/net/config.js      Supabase URL + publishable key, plan budget, netAvailable()
src/net/transport.js   Transport interface: SupabaseTransport, LocalTransport, NetError
src/net/memory.js      MemoryTransport + hub with a virtual clock (tests, soak runs)
src/net/protocol.js    wire format: envelopes, 17-byte kart records, event tuples, results
src/net/room.js        rooms: codes / links, lobby, host election + migration, clock sync, GO
src/net/interp.js      puppet buffers: interpolation ~100 ms behind, extrapolation, snapping
src/net/race-net.js    the online race core the game loop drives (no rendering / UI)
src/sim/puppet.js      sim side: remote karts as puppets, remote items / hits / skills
src/online.js          game glue (lazy chunk): transport + room per lobby visit, lobby view,
                       share, start / back-to-lobby; main.js runs the race loop
src/ui/lobby.js(.css)  lobby screens (home / join by code / connecting / error / room)
tests/net-*.test.js    protocol, room, interp + puppets, headless 3-client races
```

## Backend

Supabase project "burn-earn" (ref `zdtphgtnzpvwdcizzctt`), Realtime only: one channel
`be:<ROOMCODE>` per room, **broadcast** (`self: false`, no acks) for messages and
**presence** (keyed by peer id) for the lobby. No tables, no auth, no RLS: public channels
with the publishable key (`sb_publishable_...`, safe in the client). Realtime must allow
public channels (dashboard: Realtime settings, "allow public access"; default on).
`@supabase/supabase-js` v2 is imported dynamically on the first join, so it is a separate
chunk and costs single-player nothing.

## Transport

```js
import { createTransport, netAvailable, NetError } from './net/transport.js';
netAvailable()            // false -> hide / grey out "Play with friends"
const t = createTransport()   // SupabaseTransport, or LocalTransport with ?net=local; null if unavailable
```

Interface (all three implementations):

| member | meaning |
|---|---|
| `join(code, me) -> Promise` | resolves once joined and the member list arrived; rejects with `NetError` |
| `send(type, payload) -> bool` | broadcast to the others (never echoed); false if not joined / over the cap |
| `on(type, fn) -> off` | `fn(payload, fromId)`; reserved: `'presence'` `fn(list)`, `'status'` `fn({status, error?})` |
| `presence()` | members incl. me, sorted by id |
| `track(patch)` | merge into my presence meta |
| `leave()` | |
| `status` | `idle` `connecting` `online` `reconnecting` `offline` `closed` |
| `stats()` | `{sent, received, dropped, sentPerSec, peakPerSec}` |
| `kind` | `'supabase'` `'local'` `'memory'` |

`NetError.code` / friendly `message` (show the message as is, or map the code in i18n):
`unavailable` (library failed to load / not configured), `unreachable` (join timed out
after 10 s, e.g. no network or supabase.co blocked), `refused` (plan limits:
too_many_connections / too many channels / rate limits / tenant events, `isRefusal()`),
`offline` (connection lost for good), `bad_code`, `full`, `closed` (also what a join still in
flight ends with when `leave()` is called: back pressed while connecting never leaves a
half-open channel or a ghost presence behind).

SupabaseTransport details (QA round): `presence()` always lists me (my own entry from my
local meta, also right after a (re)subscribe before my track is synced: a list without me
made the room / race elect another host for a moment); `track()` is coalesced to one
publish per 200 ms (newest meta wins; rapid ready toggling burned ~26 presence msgs/s,
the Free plan allows 20/s per project); a track that never answers fails the join at the
10 s join timeout.

Reconnects: supabase-js reconnects the socket and rejoins the channel by itself
(`status` -> `reconnecting` -> `online`, presence is tracked again). A channel that ends up
`CLOSED` is rejoined with backoff 1/2/4/8/15 s; after that, or after 30 s of
`reconnecting`, `status` becomes `offline`. The race keeps running locally meanwhile
(puppets extrapolate, then hold); show a small "Reconnecting..." banner.

Dev / test: `?net=local` uses BroadcastChannel (two tabs of the same browser play
together), `?netloss=0.2` drops 20 % of incoming broadcast messages (presence is never lost, as on Supabase), `?netlag=120` adds 120 ms
latency (+ 30 ms jitter). `?net=off` hides online play.

## Rooms (`room.js`)

```js
const room = createRoom({ transport: t, profile: { name, hero, body, color, number } });
const code = await room.create();          // or await room.join(input)  (any case / dashes)
roomCodeFromUrl(location.search, tgStartParam)   // ?room=K7QX2M or Telegram start_param room_K7QX2M
room.link()  /  telegramShareUrl(room.link())    // share
room.on('change', (s) => renderLobby(s))         // s = room.state()
room.on('start', (go) => startOnlineRace(go))
room.on('full' | 'waiting' | 'host' | 'lobby' | 'clock' | 'unready', ...)   // unready: host changed track / laps after I was ready
room.setReady(bool); room.setProfile(patch)
room.setConfig({ track, laps })            // host only (returns false otherwise)
room.start({ hz })                         // host only: GO
room.backToLobby()                         // host only, after the results
await room.leave()
```

`room.state()`: `{code, phase ('lobby'|'racing'|'full'|'left'), me, hostId, isHost, cfg:
{track, laps}, players: [{id, name, hero, body, color, number, ready, isHost, isMe,
joinedAt}], hostPhase, allReady, waiting, clock: {offset, rtt}}`.

- Codes: 6 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O, 1/I).
- Lobby data lives in presence metas (late joiners see everything at once).
- Host = earliest settled joiner (`electHost`: `v` settled flag, `joinedAt`, id). A
  newcomer always ranks after everyone already there, even with a wrong clock. When the
  host leaves (or goes silent), everyone elects the next one; the config is kept.
- Max 8 humans: the 9th joiner gets `'full'` and leaves.
- Late joiners (race running): `state().waiting === true` / `'waiting'` event; they stay in
  the lobby ("race in progress, you are in the next one") and join the next GO.
- Clock: guests ping the host 5x in the lobby (min-RTT sample wins, NTP style), refresh
  every 10 s, no pings during a race. GO carries the host-clock start time (now + 2.5 s);
  `go.startAtLocal` is that moment on this client's clock.
- GO: `{startAtLocal, seed, track, laps, hz, grid: {peerId: slot}, mySlot, hostId,
  players}`. Humans take the LAST grid slots in join order, bots the front.

## Race (`race-net.js`)

```js
import { createNetRace, pickRates, roomFits } from './net/race-net.js';

// host, when starting:  room.start({ hz: pickRates(state.players.length, transport.kind) })
//                       (warn when !roomFits(n, transport.kind): the plan is too small)
room.on('start', (go) => {
  net = createNetRace({ transport, start: go, players: go.players,
                        player: { livery, name } });       // optional, default from lobby profile
  race = net.race;                                          // render / HUD this as usual
});

// game loop, per frame:
if (race.phase === 'finished') net.poll();                  // keep the network alive after the race
for (let n = net.ticksDue(); n > 0; n--) {                  // shared race clock, <= 8 per frame
  net.step(input);                                          // = beforeTick + sim step + afterTick
  cur = snapshot(race); cur.events.forEach(audio.event);    // same fan-out as single-player
}
// before the start: net.msToStart() > 0 (show "get ready"); tick 0 = countdown "3"
net.onEvent((type, data) => {
  // 'results' standings (final)   -> ui.showResults(net.result())
  // 'host'    {hostId, prev}      -> "X is the host now"
  // 'left'    {peerId, slot, kartId} -> "X left (a bot takes over)"
  // 'status'  transport status    -> reconnect banner
});
net.dispose();                                              // on leaving the race screen
```

If the loop needs its own step call, the order per tick is fixed:
`net.beforeTick(input)` -> `step(net.race, input)` -> `net.afterTick()` -> `snapshot()`.
(afterTick pushes remote FX events into `race.events`, so snapshot after it.)

Other members: `net.mySlot`, `net.isHost()`, `net.hostId`, `net.hz`, `kartOf(slot)`,
`slotOf(kartId)`, `peerOf(slot)`, `remoteKarts() -> [{kartId, slot, peerId, kind
('human'|'bot'), simulatedHere, name, gone, age (ticks since its last state)}]`,
`standings()`, `result()`, `stats()`.

`standings()` -> `{final, endTick, rows: [{rank, slot, kartId, peerId, name, livery,
isHuman, isMe, finishTick, bestLapTicks, estimated}]}` (provisional local ranking until the
host's final standings arrive). `result()` is a RaceResult-shaped object for
`ui.showResults` (`table` with local kart ids, `isPlayer`, `isHuman`, `estimated`,
`online: true`, `final`). When the final standings arrive a client still waiting for its
grace timer ends its race at once (`race.phase = 'finished'`).

### How it works

- **Shared race clock.** Every client runs the normal 60 Hz sim from the common start
  time; messages carry race ticks, so after GO no per-peer clock is needed.
  `ticksDue()` keeps the local tick on `(now - startAtLocal) * 60`.
- **Own kart.** Each client steps its own kart with the full sim (pedals, drift, items,
  skills, reset) and sends a 17-byte state at `hz` (default 15 Hz).
- **Puppets.** Remote karts are `kart.puppet = 'human' | 'bot'` (sim/puppet.js):
  kinematic, pose from `interp.js` ~1.5 send intervals behind (7 ticks at 15 Hz, bots
  13), extrapolated over gaps along the arc of their last turn rate (at least 24 ticks,
  `EXTRAP_MIN_TICKS`, or 2 intervals + 4, then hold), small
  corrections blended, > 6 m snapped, reset teleports never smeared. race.step skips their
  input / physics / laps; they push the local kart softly (kart.js `collidePuppet`). Flags
  carry shield / spin / boost / slow / air / gas / brake / reverse / drift / reset
  parachute / ghost / bounce / ram, so audio, FX and the parachute animate on puppets.
- **Bots.** The host simulates them and broadcasts all of them in one message at hz/2.
  Bot looks / names are canonical (`botLooks(seed, humanHeroes)`), same on every client.
- **Events** ride along with the next state message (each tuple three times, for loss; overflow
  in an extra `ev` message, < 1/s) and are re-created locally, scheduled for the moment the
  puppet that caused them is displayed: item use (rocket / oil / bomb / ball / trap with a
  network id `{owner slot, seq}`), turbo / shield, box pickups, skills, hits, bomb blasts,
  finishes. Remote items never hit puppets; they hit local karts only.
- **Hits are decided by the victim's client** (bots: the host): it runs the item / skill
  against its own kart and broadcasts the result (hit, shield block or slowed) naming the
  item, which is then removed everywhere. Remote SMASH / RAM / BOUNCE / GRAPPLE / MAGNET
  are evaluated on each client against its own karts (`stepPuppets`, `applyNetSkill`).
  Bombs blast on BOOM (contact) or their own fuse on every client.
- **Finishes** are reported by each client (repeated every 4th state message so loss
  cannot lose them); the host's race end waits for connected humans; the **host publishes
  the final standings** (5 times, 1 s apart), which every client shows.
- **Leaving.** A human who leaves becomes a bot driven by the host from where they are.
  When the host leaves, the next joiner becomes host and takes over all bots (fresh item
  ids) and the results. A human silent for 10 s no longer holds the race end.
  A racer missing from presence is only treated as gone after `LEAVE_GRACE_MS` (3 s) or
  at once on their BYE (`room.leave()`), so a reconnect (Supabase presence leave + join,
  a mobile network switch) does not hand a live player's kart to the bot brain. A departed
  racer whose states arrive again under the same peer id (a long reconnect, not a reload)
  is human again (`'back'` event), and a client that lost sight of everybody and made
  itself host hands the bots back (puppets again) when the earlier host reappears.

## Messages

Every message is one broadcast, envelope `{t, f, d}` (type, sender id, data), JSON, always
**< 200 bytes** (asserted in tests; race-net trims events to fit).

| t | from | d | size |
|---|---|---|---|
| `st` | everyone, hz | `[kartState, ...eventTuples]` | 58 B bare, <= 199 B |
| `bt` | host, hz/2 | bot records (tick, slot mask, 7 x 17 B) | 170 B |
| `ev` | anyone, < 1/s | `[tick, ...eventTuples]` (overflow) | < 200 B |
| `rs` | host, 5x | `[[slot, finishTick, bestLap, est], ..., endTick]` | ~162 B |
| `go` | host | `{at, seed, track, laps, hz, grid}` | 195 B for 8 humans |
| `pi`/`po` | lobby only | clock sync | ~60 B |
| `lb`, `by` | host / leaver | `{}` | 30 B |

Kart record (17 bytes, base64url): x, z (i16, 1/32 m), y (i16, 1/100 m), heading (u16),
speed (i16, 1/100 m/s), steer, slip (i8), progress (u16, 1/4 m, -64 m offset), lap (4 bits)
+ held item (3 bits), flags `PF`, flags2 `PF2` (sim/puppet.js).

Event tuple `[code, seq, age, ...]`: FIRE 13 numbers, USE 5, PICK 5, HIT 9, BOOM 7,
SKILL 5, FINISH 6 (protocol.js `encodeEvent` documents the fields). `seq` dedupes repeats,
`age` = ticks between the event and its carrier message.

## Budgets

Per client, at the default 15 Hz: guests ~16 msgs/s, host ~23 msgs/s (15 st + 7.5 bt +
overflow only while under 21/s); hard cap 24/s in race-net, 25/s in the transports.
After the race: one keep-alive per ~0.27 s plus the results.

### Supabase free plan fit (checked against the Realtime docs, Nov 2026)

| limit (Free) | value | our use |
|---|---|---|
| concurrent connections | 200 | 1 per player in a room or lobby |
| messages per second (project) | 100 | **counts every message sent AND every delivery** |
| presence messages per second | 20 | lobby only (ready / profile changes) |
| broadcast payload | 256 KB | < 200 B |
| messages per month | 2 million | see below |

A room of N humans costs about `N x (N x per-client rate)` events/s, because each message
is delivered to N - 1 others. So **the message rate, not connections, is the limit.**
`pickRates(humans, 'supabase')` picks the send rate from `REALTIME_EVENTS_PER_SEC`
(config.js, 100 for Free) x 0.8 for one room:

| humans | Free (100/s) | events/s | per 3-min race | Pro (500/s) | Pro no cap (2500/s) |
|---|---|---|---|---|---|
| 2 | 12 Hz | 62 | 11 k | 15 Hz, 77/s | 15 Hz |
| 3 | 5 Hz | 57 | 10 k | 15 Hz, 162/s | 15 Hz |
| 4 | 3 Hz | 62 | 11 k | 15 Hz, 278/s | 15 Hz |
| 6 | 3 Hz | 135 (too much) | 24 k | 6 Hz, 252/s | 15 Hz, 603/s |
| 8 | 3 Hz | 224 (too much) | 40 k | 3 Hz, 224/s | 15 Hz, 992/s |

- Free plan: **one room at a time** of 2-4 humans (2 at 12 Hz feels like 15 Hz; 3-4 at
  3-5 Hz are playable: puppets lag ~0.3-0.5 s, hits are still fair because victims decide).
  5+ humans exceed the per-second limit (`roomFits()` false -> the lobby should warn
  "big rooms need the paid server"); Supabase then disconnects clients until the rate
  drops (`tenant_events`, supabase-js reconnects).
- Monthly: ~11 k messages per 2-player race -> ~180 races / month on the 2 M free quota.
- Pro ($25/month): 500 events/s, 5 M messages included then $2.50 / M: an 8-human room at
  3 Hz, or ~6 concurrent 2-player rooms; ~450 two-player races per included 5 M.
  Spend-cap off / Team: 2500/s, every room at 15 Hz.
- After an upgrade change `REALTIME_EVENTS_PER_SEC` in config.js; the rate adapts.

## Trust and limits

Casual trust: a client can lie about its position, hits or finish time. Fine for friends;
paid events must use replay verification. Not covered (yet): rejoining a race in progress
after a reload (the returning player waits in the lobby), spectating a running race,
voice / chat, room passwords. Rocket targets use the shooter's ranking; a rocket fired in
a burst of loss may fly on for a moment on other screens before the victim's hit arrives.

## Testing

`npm test` runs `tests/net-protocol.test.js` (codecs, sizes, Supabase adapter against a
fake supabase-js incl. errors / reconnects), `tests/net-room.test.js` (lobby, election,
migration, clock sync, cap, late joiner over LocalTransport), `tests/net-interp.test.js`
(buffers, puppets, remote items / hits / skills) and `tests/net-race.test.js` (3 clients
over the in-memory hub with 60 ms latency, 40 ms jitter, 20 % loss: identical final
standings, budgets; host leaving mid-race; a guest reconnecting for 1.2 s / 5 s; a host
cut off for 5 s) and `tests/net-supabase.test.js` (SupabaseTransport against a fake
supabase-js: subscribe never answering / TIMED_OUT / CLOSED / CHANNEL_ERROR texts, late
SUBSCRIBED, `leave()` while loading / subscribing / waiting for presence, a track that
never answers, presence incl. me, track coalescing, rejoin backoff, a room on top).

### Adversarial browser QA (Playwright, `?net=local`, Nov 2026)

All with identical final standings on every page and everybody back in the lobby:
6 and 8 pages in one room; a guest closing the tab mid-race and coming back with the same
name (waits with the "race in progress" banner, races the next one); a late joiner; the
host closing its tab mid-race (the next joiner takes over bots + results ~5 s later, then
runs race 2 with all four); 30 % loss + 200 ms lag, two races (about one 8-16 m snap
per 4 s sample of a remote kart; one page sometimes misses a rocket); a CPU-throttled
(4x) guest at 1.7 fps (software GL) and a 4x-throttled host; 25 ready clicks in 1 s
(state converges everywhere); the host changing track / laps while guests are ready
(guests are un-readied with a toast, `'unready'`) and starting right after (everyone
races the new track); a duplicate tab (two "Beka" cards, works); a mistyped code (you
end up host of an empty room; a toast says nobody is there yet).

Measured per page during a race (sliding 1 s windows over every BroadcastChannel post):
host with bots ~20-22 msgs/s avg, peak 25; guests ~13-15 avg, peak 17; 8 humans (no
bots) host 14 avg / peak 17. Largest envelopes: `st` 198 B, `go` 195 B (8 humans),
`rs` 162 B, `ev` 156 B, `bt` 148 B, `po` 81 B, `pi` 62 B: all under 200 B. Lobby
presence is ~1/s per member (LocalTransport heartbeat).

Manual: `npm run dev`, open two tabs with `?net=local` (add `&netloss=0.2&netlag=120` to
feel a bad network).

## Integration checklist (main.js / ui) - done

All six points below are wired (round 3 online integration):

- Title: "Play with friends" (cyan cartoon button under RACE; greyed with a "Coming soon"
  badge when `!netAvailable()`, e.g. `?net=off`). `?room=CODE` or the Telegram start_param
  `room_CODE` opens the lobby and joins straight away. `src/online.js` (+ lobby UI, room,
  race-net) is a separate lazy chunk; supabase-js stays a further lazy chunk.
- Lobby (`ui/lobby.js`, Georgian + English, text >= 14 px): home (editable name, default
  Telegram first name or `Player####`, saved in `be.netname`; Create room / Join with code),
  join (big 6-character field, any case / dashes), connecting, friendly errors
  (`net_err_<NetError code>`: unavailable / unreachable / refused / offline / bad_code /
  full / closed) with Try again, room: code in big letters, Share (navigator.share, else
  copy), Telegram (t.me/share, `openTelegramLink` inside Telegram), Copy link (toast), up to
  8 player cards (hero portrait via `heroFace`, name, ready tick, host crown, connection dot:
  my clock RTT to the host), my hero stepper + name field, ready toggle (guests), host:
  track (3 cards) / laps 1-5 (saved `be.netlaps`) / START (1 human: "Start with bots" +
  confirm; not everyone ready: confirm "start anyway"). Banners: waiting (late joiner),
  `roomFits()` false ("big rooms need the paid server"), reconnecting / connection lost.
- Race (main.js `startOnlineRace` / `netFrame`): `createNetRace`, `ticksDue()` (<= 8 per
  frame, up to 240 when more than 30 ticks behind, e.g. a tab back from the background),
  `net.step` + the usual event fan-out, render alpha from the shared clock, "Get ready! N"
  note while `msToStart() > 0`, no replay / best time / local stats online, pause only shows
  the overlay (the clock cannot stop; tab hidden does not pause), HUD note "Reconnecting..."
  / "Connection lost" / "Waiting for the others...", toasts for 'left' and 'host'.
- Results: `net.onEvent('results')` -> `ui.showResults(net.result())` (friends marked);
  online buttons: host "Back to lobby" (`room.backToLobby()`), guests "Lobby" (local lobby
  view; they follow the host's LOBBY anyway), "Leave" (room.leave -> menu). Pause "Quit"
  and the Telegram back button leave the room too; `pagehide` leaves the room.
- Robustness added during integration: GO and LOBBY are re-sent after 350 / 900 ms (guests
  dedupe), a guest still "racing" whose host's presence says lobby (5 s after GO) returns
  too; race-net spaces its state / bot sends in wall-clock time (no bursts when a client
  catches up many ticks in one frame); puppet buffers adapt their delay to the measured
  arrival lateness (`interp.js`, up to +36 ticks) so a 120 ms link interpolates instead of
  extrapolate-and-snap; events are repeated 3x; LocalTransport loss no longer drops presence.
- QA hooks (`?test=1`): `__game.online()` (room, link, mySlot, remote karts, puppet poses,
  items, standings, remote events seen, stats, trail), `__game.render(false)` (skip the 3D
  draw: several pages on one software GPU), `press()` queues the edge online.
  Playwright: one context, 3 pages 844x390 `?net=local&test=1` (A creates, B joins by link,
  C types the code), Lake Forest 1 lap, autopilot, two races, then again with
  `&netloss=0.2&netlag=120`: identical final standings on every page, remote kart motion
  sampled per frame without jumps, A's rocket / skill seen on B and C.

### Original checklist


1. Menu: "Play with friends" (hidden when `!netAvailable()`): create room / join by code;
   auto-join on `roomCodeFromUrl(location.search, Telegram start_param)`.
2. Lobby screen from `room.on('change')`: code + share link (`room.link()`,
   `telegramShareUrl`), players (hero, name, ready, host crown), host: track / laps /
   start (enabled when `allReady`), `waiting` banner, `roomFits` warning, NetError text.
3. `room.on('start')`: `createNetRace`, countdown from `net.msToStart()`, loop with
   `net.ticksDue()` + `net.step(input)`; do not record a replay / submit a best time for
   online races (they are not replayable).
4. HUD / render: puppets are normal karts in the snapshot (`kart.puppet`); optional name
   tags and a lag icon from `net.remoteKarts()[i].age`.
5. Results: `net.onEvent('results')` -> `ui.showResults(net.result())`; host "back to
   lobby" -> `room.backToLobby()`; others follow on `room.on('lobby')`; `net.dispose()`.
6. `transport.on('status')` -> "Reconnecting..." / "Connection lost" banner;
   `room.leave()` on exit / page hide.

## Addendum: physics in the room config (round 4)
Room config is `{track, laps, physics}`; `physics` is `'arcade'` (default) or `'real'`, host only, un-readies
guests like track / laps. GO carries it as `px: 1` (omitted = arcade; short key to stay inside the message
budget); `createNetRace` passes it to `createRace`, so every client runs the host's profile regardless of its
own graphics mode. Gap: no protocol-version refusal yet, an old client ignores `px` and would desync in a
real room.
