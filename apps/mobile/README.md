# @ste/mobile — Scroll to Earn app (Expo, TESTNET PROTOTYPE)

Expo SDK 58 / React Native 0.88 / expo-router, TypeScript strict. Georgian UI by default, English toggle.
Black theme of the approved mockup (bg `#0E0F13`, gold `#FFC83D`, like `#FF8A1F`, dislike `#6FA4FF`,
Noto Sans Georgian + Space Grotesk). STE is a testnet token with no value; nothing is sold.

| Onboarding | Feed (swipe) | Rewards | Wallet | Moderation |
|---|---|---|---|---|
| ![](docs/screenshots/welcome.png) | ![](docs/screenshots/feed-like.png) | ![](docs/screenshots/rewards.png) | ![](docs/screenshots/wallet.png) | ![](docs/screenshots/cases.png) |

## Run

```bash
npm install                      # at the repo root (npm workspaces)
cd apps/mobile
npx expo start                   # Expo Go (DEMO mode works without any server) / press w for web
npm run typecheck && npm test    # tsc strict + vitest
```

Web export (static, no server needed in DEMO mode):

```bash
npx expo export --platform web            # -> dist/ (base path /)
npm run export:pages                      # base path /Jack/app (GitHub Pages), also writes dist/404.html
STE_WEB_BASE_URL=/other/path npm run export:pages
node scripts/serve.mjs dist 8090 /Jack/app  # local check with the same base path (SPA fallback)
```

Full screen on iPhone: Safari cannot hide its own bars for a normal page, so the export is also a home-screen web
app. `public/index.html` (the HTML template of the `single` web output) adds `viewport-fit=cover`,
`apple-mobile-web-app-capable`, `black-translucent` status bar, the manifest and `apple-touch-icon` links, and a
`100dvh` root; everything in `public/` (manifest.webmanifest, icons from `node scripts/pwa-icons.cjs`) is copied to
the export root, next to index.html. The links and the manifest's `start_url`/`scope` are relative, so they work
under any base path (/Jack/app/). In Safari: Share → Add to Home Screen; the feed shows this hint once on iPhone.

Whole system end to end (devnet + server + this app in REAL mode + explorer, then DEMO with no network):
`scripts/e2e-real.cjs`, see docs/RUNBOOK.md §12.

Screenshots (Playwright, 390x844, walks every screen in DEMO mode through the real UI):
`node scripts/serve.mjs dist 8090 & node scripts/screenshots.cjs http://127.0.0.1:8090 screenshots ka|en`
(needs `playwright` resolvable, e.g. `NODE_PATH=/path/to/global/node_modules`).

## Screens

- **Onboarding**: welcome (live chain status) -> phone -> SMS OTP -> passkey (WebAuthn on web through the
  registrar; a clearly labelled *demo bypass* in DEMO mode) -> wallet created on the device -> register tx
  (registrar attestation) -> recovery phrase (24 words + 3-word quiz) -> optional encrypted backup. Restore from
  phrase or encrypted backup.
- **Feed**: the post fills the screen edge to edge (short-video style) under a transparent floating header
  (logo, day countdown, balance pill). gesture-handler + reanimated: right = like, left = dislike, up = next,
  double-tap = like (big heart), LIKE/NOPE stamps, signed `vote` tx per like/dislike, "+1 points" burst. Action rail
  on the right: like / dislike with counts, save (private bookmark), share (Web Share API / native share sheet,
  else copy link), report, next. Author, category, early-spotter chip (#N of the first 100 voters) and SHA-256
  verified chip (media hash checked against the chain) sit bottom-left over a gradient.
- **Bookmarks**: private, on this device only (AsyncStorage `ste.bookmarks.v1`, with a snapshot of the post): no
  tx, no server, no public count. `src/lib/bookmarks.ts` (pure, tolerant of corrupt data) + `src/state/bookmarks.tsx`.
- **Create**: text card (generated gradient, emoji, palette) or photo/video -> signed upload to the media server ->
  app re-hashes the bytes and checks the server's SHA-256 -> signed `post` tx with the hash. AI flag note.
- **Rewards**: day countdown, live pot with the 45/40/15 split, my points today and the *estimated* STE value
  ("1 point ≈ X STE", final at day end), the points table read from chain params, limits, vesting schedule,
  reward history per day, mined supply.
- **Wallet**: total / available / vesting, send (validation, fee, review, biometric confirm on native, explicit
  confirm on web), receive (QR + copy/share), demo faucet, tx history.
- **Profile**: stats, tabs "my posts" (incl. hidden/removed, final rank) / "liked" (my like votes) / "saved"
  (bookmarks) as thumbnail grids; a thumbnail opens the full-screen viewer `post/[id]` with the same rail. My
  reports, links to moderation and settings.
- **Report**: reason grid, optional details (off-chain), on-chain `report` tx. **Moderation**: open/closed cases,
  keep/remove `moderation_vote` with my weight, quorum, author-cannot-vote. **Settings**: language, backend
  (DEMO / real node + server URLs), security (show phrase, encrypted backup, lock, wipe), chain info, honesty notes.

## Backends

- **DEMO** (default): `@ste/core`'s `createSimulator` runs IN the app — 4 BFT validators, real state machine,
  2 s blocks, a "day" (epoch) of 60 blocks = 2 minutes so rewards/vesting are visible quickly. Genesis is placed
  in the past and ~64 blocks are pre-filled in CPU-bounded steps while you onboard. 8 seeded people post bilingual
  cards, vote, and vote on moderation cases; one scam card per day is flagged by the local AI heuristic and goes
  to the oracle. A mock server (`src/lib/server/mock.ts`) implements the same `ServerApi` as the real REST server
  (OTP, registrar attestation, signed uploads, media, reports). The chain restarts on each launch; a wallet from an
  earlier launch is re-registered automatically with a derived demo phone.
- **REAL**: JSON-RPC 2.0 over HTTP to a node (`ste_*` methods, docs/API.md) + the REST server. One `ChainClient`
  interface for both (`src/lib/chain`). The app uses core's `createRpcClient` + `createRpcHandler`
  (`inProcessTransport` in DEMO, `httpTransport` in REAL); its own validated local handler / fetch client remain as
  fallbacks and are tested to behave the same.

## Security model

- Ed25519 key generated **on the device** (`generatePrivateKey`, CSPRNG = expo-crypto `getRandomValues`). It is
  never sent anywhere; every tx is built and signed locally (`src/lib/chain/txSender.ts`, local nonce tracking).
- Native: expo-secure-store, `WHEN_UNLOCKED_THIS_DEVICE_ONLY`, `requireAuthentication` when biometrics are
  enrolled; expo-local-authentication before signing a transfer and before showing the phrase; the in-memory key is
  dropped when the app goes to the background.
- Web: AES-GCM with a **non-extractable** WebCrypto key in IndexedDB — labelled *test only* in the UI.
- Recovery: BIP39 24 words (entropy = private key) + quiz. Optional encrypted backup: scrypt (N=2^15) +
  XChaCha20-Poly1305, AAD bound to the address, strict parser with bounded KDF cost.
- Server requests that need identity (upload, report) are signed with the wallet key (address, pubkey, timestamp,
  SHA-256 of the body); the mock verifies signature, clock skew (5 min) and replay.
- Media is shown only after its SHA-256 matches the on-chain `contentHash` ("tampered" state otherwise).
- All RPC responses are bounded (size, id match, JSON-RPC 2.0 shape); every RPC param is validated in the local
  handler; settings URLs are validated (http/https only); amounts are `bigint` (1 STE = 10^9), parsed strictly.
- No secrets in the repo: demo keys are derived at runtime from the public seed `ste-demo` (dev only).

## Layout

```
src/app/            expo-router routes: onboarding/*, (tabs)/{feed,rewards,create,wallet,profile}, send, receive,
                    report, cases, settings, backup
src/components/     UI kit (ui.tsx), SwipeDeck, PostCard, PostMedia, BackupFlow, QrCode, TxRow, Toast, Icon, Brand
src/lib/            pure logic (unit tested): chain/ (local + HTTP RPC, tx sender), server/ (REST client, mock,
                    media rules, heuristic), wallet/ (keystore, recovery), demo/ (network + bots), content/ (cards,
                    media verification), i18n/ (ka, en), format, rewards, sendForm, txView, qr, settings
src/lib/platform/   native vs *.web.ts: secure storage, device auth, passkey, file reading, polyfills
src/state/          React providers: settings, chain (backend + head), wallet, bookmarks
test/               vitest: demo network end-to-end, chain/RPC/signing, wallet crypto, pure lib
scripts/            serve.mjs (static SPA server with base path), screenshots.cjs (Playwright walk-through),
                    pwa-icons.cjs (home-screen icons in public/)
public/             web only: index.html template (PWA meta), manifest.webmanifest, icons
```

## Demo videos

DEMO posts are 16 short vertical videos in `assets/demo-videos/` (`<id>.mp4` H.264 High, yuv420p, 720x1280,
30 fps, 6-10 s, silent, seamless loop, `+faststart`; `<id>.jpg` first-frame poster). No stock footage: every clip is
an original canvas animation (`scripts/demo-videos/scenes/*.js`, flat-illustration style, no real people or brands,
text only in the code-editor joke) rendered frame by frame in headless Chromium on a virtual clock and encoded with
ffmpeg/libx264. Captions (ka + en), category, hidden quality and author live in `scripts/demo-videos/clips.cjs`; the
build writes `src/lib/demo/videoClips.ts` (`DEMO_CLIPS`) from it.

```bash
NODE_PATH=$(npm root -g) node scripts/demo-videos/build.cjs                     # all clips + manifest
NODE_PATH=$(npm root -g) node scripts/demo-videos/build.cjs --only coffee-steam  # one clip
NODE_PATH=$(npm root -g) node scripts/demo-videos/build.cjs --preview coffee-steam --at 0,0.5 --out /tmp/p  # stills
```

Needs `ffmpeg`/`ffprobe` with libx264 and Playwright's Chromium. Frames are a pure function of the frame time (seeded
PRNG, no `Math.random`/clock), so a rebuild is deterministic on the same Chromium/ffmpeg; the script nudges each
clip's CRF to land in 400 KB-1.15 MB, keeps posters under 120 KB and the set under 14 MB, and checks every file
with ffprobe (codec, profile, pix_fmt, size, fps, duration, no audio, `moov` before `mdat`).

## Known gaps

- `ste_subscribe` is not used yet (REAL mode polls every 2 s); core's `wsTransport` is ready for it.
- REAL mode has no live "today's estimate" (no RPC for `previewEpochRewards`); the Rewards screen says so.
- Native passkeys need a development build (Expo Go cannot); on native the passkey step explains this.
- DEMO chain restarts per launch; demo phones/OTP codes are shown on screen (clearly marked).
- 4 in-app validators on Hermes (low-end phones) are untested for speed; the pump is CPU-bounded.
- Video posts: verified by hash before display when the bytes are fetched; large videos are held in memory.
- Web key storage is not hardware backed (test only).
- Bookmarks are per device (not synced, not tied to the wallet); in DEMO a saved post from an earlier launch shows
  its snapshot, its media may be gone (the in-app chain and media restart per launch).
- A shared link opens the app's start page, not the post (posts of the DEMO chain exist on one device only).
