# Runbook: running Scroll to Earn (v0.1, testnet)

> **Testnet only. STE has no value.** Every key the tools below create is an **unencrypted DEV key** on
> disk. Never use them for anything real, never commit them (`.devnet/` and `.data/` are gitignored).

Contents: 0. quick start · 1. local devnet · 2. one node by hand · 3. data directory and recovery ·
4. node troubleshooting · 5. production gaps · 6. server · 7. explorer · 8. mobile app in Expo Go · 9. web builds
and GitHub Pages · 10. CI · 11. full local stack · 12. whole-system end-to-end run (Playwright).

## 0. Quick start (no servers at all)

```bash
nvm use            # Node 22 (.nvmrc); npm >= 10
npm install
npm test           # every workspace (core, node, server, explorer, mobile)
npm run dev -w @ste/explorer      # http://localhost:5173  -> explorer in DEMO mode (4 validators in your browser)
```

Demo mode runs the real core (consensus engine, state machine, Proof of Taste rewards) inside the browser or app,
with dev keys, so you can see the whole system without starting any server.

## 1. Local devnet (4 validators + 1 RPC node)

```bash
npm install
npm run devnet                                  # builds core + node, starts 5 processes
npm run devnet -w @ste/node -- --reset          # throw the old chain away and start a new one
STE_DEVNET_RESET=1 npm run devnet               # same, via env (root script does not forward flags)
npm run devnet -w @ste/node -- --block-ms 500 --epoch-blocks 60   # faster blocks / shorter epochs (new devnet only)
node packages/node/dist/cli.js status           # height, epoch, minted / pot / burned
```

What `npm run devnet` does (first run):
1. generates with a CSPRNG into `.devnet/keys/` (mode 0600): `validator-0..3`, `registrar`, `oracle`
   (moderation oracle), `governance-0..2` (2-of-3 multisig), `rpc-node`;
2. writes `.devnet/genesis.json` (chain `ste-devnet-1`, 1 s blocks, 300-block = 5 min epochs, **zero balances**:
   everything is mined, see `docs/TOKENOMICS.md`);
3. writes a home per node (`.devnet/validator-i/`, `.devnet/rpc/`) with `config.json`;
4. starts every node as its own process (`ste-node start --home ...`), logs to `.devnet/<node>/node.log`;
5. prints the URLs. Ctrl+C stops all nodes; the next `npm run devnet` continues the same chain.

| What | URL |
|---|---|
| RPC for the app / explorer / server | `http://127.0.0.1:8000/rpc`, `ws://127.0.0.1:8000/ws` |
| validator i RPC | `http://127.0.0.1:800(1+i)/rpc` |
| validator i p2p | `ws://127.0.0.1:700(1+i)/p2p` (RPC node p2p: 7000) |
| health | `GET http://127.0.0.1:8000/health` |

`.devnet/devnet.json` lists all of it (URLs, pubkeys, key file paths) for other tools. The server
(`packages/server`) signs registration attestations with `.devnet/keys/registrar.json` and moderation
flags with `.devnet/keys/oracle.json`; their pubkeys are in the genesis.

Users start with 0 STE. Validators (not registered, so they count as "old" accounts) receive the 15 %
validator share of every epoch's pot immediately; to fund test users, transfer from a validator key.

## 2. One node by hand

```bash
ste-node keygen --out mykey.json --label my-validator         # DEV key, 0600
ste-node init --home ./n1 --genesis genesis.json --key mykey.json --name n1 \
  --p2p-port 7101 --rpc-port 8101 \
  --peer <PUBKEY>@ws://10.0.0.2:7001/p2p --trusted <RPC_NODE_PUBKEY> --cors https://app.example
ste-node start --home ./n1
```
`--mode full` makes an RPC/full node (follows the chain, never signs). A validator's key must be in the
genesis validator set (or added later by a `validator_set_change` governance tx).

### `config.json`
| Field | Default | Meaning |
|---|---|---|
| `mode` | `validator` | `validator` signs with `keyFile`; `full` only follows |
| `genesisFile`, `keyFile`, `dataDir` | `genesis.json`, `node_key.json`, `data` | relative to the home |
| `p2p.host/port` | `127.0.0.1:7001` | listen address (`port: 0` = outbound only) |
| `p2p.peers[]` | `[]` | `{url, pubKey}` peers this node dials; the dialed key must match |
| `p2p.trustedPeers[]` | `[]` | extra pubkeys allowed inbound (validators are always allowed) |
| `p2p.maxMessageBytes` | 16 MiB | per p2p message |
| `rpc.enabled/host/port` | `true`, `127.0.0.1:8001` | JSON-RPC HTTP `/rpc` + WS `/ws` |
| `rpc.corsOrigins` | `["*"]` | **set real origins in production** |
| `rpc.maxBodyBytes` | 64 KiB | HTTP body / WS message |
| `rpc.ratePerSec/rateBurst` | 50 / 200 | per client IP (HTTP + WS share it) |
| `rpc.maxWsConnections/maxWsPerIp` | 256 / 32 | |
| `consensus.timeouts` | engine defaults | `proposeMs, prevoteMs, precommitMs, deltaMs, commitMs, rebroadcastMs` |
| `storage.snapshotInterval` | 100 | blocks between state snapshots |
| `mempool.maxTxs/maxPerSender/ttlMs` | 10 000 / 64 / 10 min | |
| `log.level` | `info` | `debug` shows every engine step |

## 3. Data directory and recovery

```
<home>/data/blocks.log            append-only: [magic 'STEB' | len | crc32 | canonical {height, hash, block, commit, receipts}]
<home>/data/snapshots/snap-*.bin  canonical state, every snapshotInterval blocks (2 kept), written atomically
<home>/data/sign_state.json       validators: last signed (height, round, type) per message (double-sign guard)
<home>/data/LOCK                  pid of the process using the directory
```
- Every committed block is appended and **fsync'd before** the node acts on it.
- On start: the log is scanned; a torn or corrupt tail (crash mid-write) is **truncated** to the last
  complete record; the hash chain is checked (block 1 must link to this genesis); the newest snapshot whose
  state root equals the root in that block's header is loaded (corrupt ones are skipped and deleted); the
  remaining blocks are replayed with full verification. Log line: `chain recovered {height, fromSnapshot, replayed, truncatedBytes}`.
- A node behind its peers catches up by block sync (32 blocks per request, each verified by its commit
  certificate and the state machine). While more than 3 blocks behind, `ste_chainInfo.syncing` is true and
  `ste_submitTx` answers `SYNCING`.
- `kill -9` is safe for the data. A restarted validator will not send a vote/proposal that conflicts
  with one it signed before the crash (sign guard).
- Start over: stop the node, delete `<home>/data` (it re-syncs from peers).

## 4. Node troubleshooting
| Symptom | Check |
|---|---|
| `data directory ... is in use by process N` | another node runs on this home; or delete a stale `LOCK` if N is gone |
| `belongs to a different genesis` | the data dir was made for another chain; delete `data/` |
| peers never connect | `node.log`: `peer not allowed` (add the key to `trustedPeers`), `different chain` (wrong genesis), `unexpected peer key` (peer pubkey in `peers[]` is wrong) |
| chain stalls | fewer than 3 of 4 validators online (BFT needs > 2/3); clocks more than `maxClockDriftMs` (10 s) apart |
| `double-sign prevented` warning | expected once after a validator crash mid-height |

## 5. Production gaps (do NOT run real value on v0.1)
- Validator keys are plain files: use an HSM / remote signer. p2p runs over plain `ws://` but every
  session is bound by an ephemeral X25519 key exchange signed with the node keys, and every frame
  after the handshake is sealed (ChaCha20-Poly1305), so relaying or injecting frames gets an
  attacker nothing. Still: **firewall the validator p2p ports to the known peer IPs** (or put
  validators behind sentry nodes) so strangers cannot even open sockets; list each peer in
  `p2p.peers` on BOTH sides of a pair so either end can re-establish the link.
- Put the RPC behind a reverse proxy with TLS and its own limits; the node trusts the socket IP only.
- In-memory tx/address indexes and full-log scans on start are fine for a testnet, not for years of blocks.
- An external security audit of the chain is required before any launch (scope: [SECURITY.md](SECURITY.md) §6).

## 6. Server (registrar, media, moderation oracle)

```bash
npm run build                                                        # from the repo root
cp packages/server/.env.example packages/server/.env                 # non-secret settings only
node --env-file=packages/server/.env packages/server/dist/main.js    # http://127.0.0.1:8787, talks to STE_RPC_URL
npm run dev:sim -w @ste/server                                       # DEV ONLY: in-process simulator + POST /rpc
npx tsx packages/server/scripts/smoke-sim.ts http://127.0.0.1:8787   # end-to-end smoke over HTTP
```

- With the devnet: set `STE_RPC_URL=http://127.0.0.1:8000/rpc` and use the devnet's registrar and oracle keys
  (their **public** keys are in `.devnet/genesis.json`): `STE_REGISTRAR_KEY=$(jq -r .privKey .devnet/keys/registrar.json)`
  and `STE_ORACLE_KEY=$(jq -r .privKey .devnet/keys/oracle.json)` (never paste keys into chat or git).
- Without keys in env, a dev-mode server (`STE_DEV_MODE=1`) generates its own into `STE_DATA_DIR/keys/` (mode 0600,
  DEV ONLY) and logs their public keys; outside dev mode missing keys are a startup error. Those must then be in the genesis (`registrars`, `moderationOracles`), otherwise the chain rejects
  its attestations (`BAD_ATTESTATION`) and flags (`NOT_ORACLE`).
- Dev mode (`STE_DEV_MODE=1`, opt-in; off when unset) returns OTP codes in the API (`devCode`) and allows CORS `*`.
  **Never** in production (refused with `NODE_ENV=production`). Outside dev mode the console SMS provider is refused,
  so production needs a real `SmsProvider`.
- Behind a reverse proxy set `STE_TRUST_PROXY_HOPS` (number of proxies) or `STE_TRUST_PROXY_IPS` (their addresses),
  and firewall the server port so only the proxy reaches it. Never trust X-Forwarded-For blanket-wide.
- AI moderation: a local heuristic by default; set `ANTHROPIC_API_KEY` (env only) to add the Claude provider. It is
  optional and never required.
- Health: `GET /v1/health`; config the app reads: `GET /v1/config`.

## 7. Explorer

```bash
npm run dev -w @ste/explorer                       # http://localhost:5173 (demo mode)
open "http://localhost:5173/?rpc=http://127.0.0.1:8000/rpc"   # read the local devnet instead
npm run build -w @ste/explorer                     # apps/explorer/dist (base ./ : works from any path)
EXPLORER_BASE=/Jack/explorer/ npm run build -w @ste/explorer   # GitHub Pages base path
npm test -w @ste/explorer
npm run tokenomics -w @ste/explorer                # prints the TOKENOMICS.md tables
```

| Query parameter | Meaning |
|---|---|
| `?rpc=<http(s) URL>` | read a node over JSON-RPC (polls `ste_chainInfo` every 2 s). Anything else than an absolute http(s) URL without credentials is refused and the demo is shown |
| `?lang=ka` / `?lang=en` | language (Georgian default; the toggle in the header is remembered) |
| `?seed=<a-z0-9_->` | demo chain seed (same seed, same chain) |

- Demo mode: a Web Worker runs `createSimulator` with 4 validators, 2 s blocks, **30-block "days"** (1 minute)
  and the SYSTEM.md emission (3.1688 STE per block, 10-year halving). It warms up ~66 blocks (2 days) at full speed,
  then follows the wall clock. A small seeded population registers, posts, votes, reports, gets flagged by the dev
  oracle, votes in moderation cases and tips. Every ~3 minutes validator-3 goes offline for 30 blocks, so you
  can watch the chain keep finalizing with 3 of 4.
- The node's CORS must allow the explorer's origin (`rpc.corsOrigins`). The page's CSP allows `connect-src` to
  any http(s)/ws(s) host because the RPC URL is user-chosen.

## 8. Mobile app in Expo Go

The app lives in `apps/mobile` (owner: mobile agent; check `apps/mobile/README.md` for its exact scripts).

```bash
npm install                         # at the repo root (workspaces)
cd apps/mobile
npx expo start                      # QR code in the terminal
```

1. Install **Expo Go** on the phone (App Store / Google Play). Phone and computer on the same Wi-Fi.
2. Scan the QR code (iOS: Camera app; Android: Expo Go). The app starts in **demo mode** (simulator in-app,
   no servers).
3. To use the local devnet + server instead, the phone must reach your computer:
   - node RPC: set `rpc.host` to `0.0.0.0` in `.devnet/rpc/config.json` (or run a node with `--rpc-host`), restart;
   - server: `HOST=0.0.0.0` and add `http://<LAN-IP>:8081` / the Expo origin to `STE_WEBAUTHN_ORIGINS`, `STE_CORS_ORIGINS`;
   - in the app's backend switch, enter `http://<LAN-IP>:8000/rpc` and `http://<LAN-IP>:8787`.
   Do this only on a trusted network: dev mode returns OTP codes.
4. If the network blocks LAN traffic, `npx expo start --tunnel` serves the JS bundle, but RPC/server still need
   a reachable URL; stay in demo mode.
5. Limits of Expo Go: passkeys and hardware-backed key storage need a **development build**
   (`npx expo run:ios` / `npx expo run:android`, or EAS Build). In Expo Go, secure storage works but biometrics-bound
   keys and WebAuthn behave differently; treat Expo Go as a UI preview.

## 9. Web builds and GitHub Pages

```bash
npm run build -w @ste/explorer                                     # explorer -> apps/explorer/dist
cd apps/mobile && npx expo export --platform web --output-dir dist-web   # app -> apps/mobile/dist-web
```

`.github/workflows/pages.yml` publishes on every push to `main` (and by hand: Actions → pages → Run workflow):

| URL | Content | Source |
|---|---|---|
| `https://<owner>.github.io/Jack/` | landing page (Georgian + English, testnet disclaimer) | `apps/explorer/landing/index.html` |
| `…/Jack/explorer/` | explorer, demo mode | `apps/explorer` built with `EXPLORER_BASE=/Jack/explorer/` |
| `…/Jack/app/` | app web export, demo mode | `apps/mobile`, `expo export --platform web`, `experiments.baseUrl=/Jack/app` (patched into `app.json` in CI; `EXPO_BASE_URL` is also set for an `app.config.*`) |

- One-time setup: repository **Settings → Pages → Source: GitHub Actions**.
- The workflow runs `npm test` first and does not deploy if tests fail.
- If `apps/mobile` is not an Expo app yet, `/app/` is a placeholder page; once it is, an export failure fails the deploy.
- `404.html` sends deep links under `/Jack/app/…` back to the app and everything else to the landing page.
- Preview the Pages layout locally: build the explorer with `EXPLORER_BASE=/Jack/explorer/`, copy the landing page
  to `www/Jack/index.html` and `apps/explorer/dist` to `www/Jack/explorer/`, then `python3 -m http.server -d www` and
  open `http://localhost:8000/Jack/`.

## 10. CI

`.github/workflows/ci.yml` runs on pushes to `main` and on pull requests: `npm ci` → `npm run typecheck` →
`npm run build` → `npm test`. It also fails if a dev key or `.env` file is tracked by git. Runs on Node from `.nvmrc`.
The core suite takes ~1.5 min (pure-JS signature checks in a 1,000-block soak test).

## 11. Full local stack (devnet + server + explorer + app)

```bash
npm install && npm run build
npm run devnet                                                         # terminal 1: chain (keys in .devnet/)
STE_RPC_URL=http://127.0.0.1:8000/rpc node packages/server/dist/main.js   # terminal 2: server (see §6 for keys)
npm run dev -w @ste/explorer                                           # terminal 3
open "http://localhost:5173/?rpc=http://127.0.0.1:8000/rpc"
cd apps/mobile && npx expo start                                       # terminal 4: app (switch backend to devnet)
```

Check in the explorer: the height grows every second, **validators online 4 / 4**, "mined" grows by the block
subsidy every block, and the pot is paid out at the end of each devnet day (300 blocks). Stop one validator
(Ctrl+C its process or `kill`): the chain continues with 3 / 4; stop two: it halts (safety over liveness) and
resumes when one comes back.

## 12. Whole-system end-to-end run (Playwright)

`apps/mobile/scripts/e2e-real.cjs` drives the **real UI** of the app's web export against the devnet and the
server, then the explorer against the same RPC, then DEMO mode with every network request blocked. DEV ONLY.

```bash
npm install && npm run build
node packages/node/dist/cli.js devnet --dir .devnet --epoch-blocks 60     # terminal 1: 1-minute "days"
# terminal 2: server with the devnet's registrar/oracle keys, the app origin allowed for WebAuthn, log to a file
STE_REGISTRAR_KEY=$(jq -r .privKey .devnet/keys/registrar.json) STE_ORACLE_KEY=$(jq -r .privKey .devnet/keys/oracle.json) \
STE_DEV_MODE=1 STE_DATA_DIR=.data/server-e2e STE_CHAIN_ID=ste-devnet-1 \
STE_WEBAUTHN_ORIGINS=http://localhost:8090 node packages/server/dist/main.js > .data/server.log 2>&1
(cd apps/mobile && npx expo export --platform web --output-dir dist && node scripts/serve.mjs dist 8090)   # terminal 3
node apps/mobile/scripts/serve.mjs apps/explorer/dist 8091                                                 # terminal 4
APP_URL=http://localhost:8090 EXPLORER_URL=http://localhost:8091 SERVER_LOG=.data/server.log OUT=.data/e2e \
  node apps/mobile/scripts/e2e-real.cjs                                                                    # ~3 min
```

What it checks (screenshots and `results.json` in `OUT`):
1. two people onboard in REAL mode: phone → OTP **read from the server log** (console SMS provider) → passkey
   through the registrar's real WebAuthn verification (Chromium virtual authenticator) → Ed25519 key made in the
   browser → registrar attestation → `register` tx in a block → recovery phrase quiz;
2. it waits for a fresh day, then A posts a video (a unique ffmpeg testsrc MP4 per run, with a title tag in
   `moov/udta` and a GPS `uuid` box; needs `ffmpeg` on PATH, or `VIDEO=clip.mp4`) and a caption: wallet-signed
   upload → the server blanks the metadata boxes in place → the app downloads the stored copy and checks its
   SHA-256 → caption, duration and a canvas poster are stored with the file (`PUT /v1/media/:hash/meta`) → `post`
   tx; the script checks the on-chain hash = the served bytes, that both metadata markers are gone, the stored
   caption and poster, and that the video plays muted inline (one `<video>` element) in A's viewer;
3. B **swipes right** on A's post in the feed (signed `vote` tx), the like is on chain;
4. the day ends: the epoch result ranks the post, A gets creator points, B early-spotter #1 + vote points
   (new accounts: 50 % weight and 7-day vesting); the Rewards and Wallet screens show it;
5. explorer with `?rpc=`: home, supply (mined vs the 1B cap), A's account, the post, today's top;
6. DEMO mode in a fresh browser with every non-app request aborted: onboarding, feed, like, rewards.

Screenshots of a passing run (2026-12-05): [docs/e2e/](e2e/).

Notes: the app must be opened as `http://localhost:<port>` (RP id `localhost`). The registrar allows 10 OTP
requests per IP per hour; restart the server (limits are in memory) if you rerun the script many times. The chain
refuses to post the same content twice (`DUPLICATE_POST`), which is why each run makes a new photo.
