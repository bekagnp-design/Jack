# Scroll to Earn: system spec v0.1 (prototype, 5 Dec 2026)

A crypto social app: a feed of short posts (photos, short videos, text). Scroll down = next post,
swipe right = like, swipe left = dislike, create = upload. Everyone earns the app token for honest
activity; the big rewards go to good taste (liking early what later becomes the day's top) and to creators.
Founder's binding choices (asked and answered 5 Dec 2026):

| Topic | Choice |
|---|---|
| Chain | **Our own blockchain, written from scratch** (not an L2, not a fork) |
| Validators | **Permissioned at first** (4 known validators, BFT, 2/3 finality); staking designed in, switched on later |
| Token | **Fixed supply 1,000,000,000**, created at genesis, never minted again; **live from day one** (prototype = testnet only, no real value) |
| Wallet | **Most secure option** (decided by Claude): non-custodial key created on the device, kept in hardware-backed secure storage behind biometrics; passkey for sign-in/recovery; external import later |
| Media | **Our servers** (files), with the SHA-256 of every file written on chain; storage behind an interface so IPFS can replace it later |
| Anti-bot | **Phone + passkey** (one account per phone, registrar attestation required on chain) **and reward seniority** (welcome bonus and rewards vest; new accounts earn at reduced weight) |
| Moderation | **AI + community vote**: AI flags on upload, reports go to a token-holder vote; rules and outcomes on chain |
| Platform | **iOS/Android app** (Expo/React Native), also exported to web for testing |
| Name (working) | App **Scroll to Earn**, token ticker **STE** (note: "Scroll" is also an existing Ethereum L2; check the trademark before launch) |

## Repo layout (npm workspaces, TypeScript, Node 22, vitest)
- `packages/core`: ISOMORPHIC (runs in Node AND browser AND React Native; no Node built-ins). Crypto (Ed25519 via @noble/curves, SHA-256 via @noble/hashes), canonical encoding, addresses (bech32-like `ste1...` or base58), transaction types, state machine (deterministic apply + epoch rewards), blocks, BFT consensus engine (pure message-driven state machine, no I/O), genesis builder, in-memory multi-validator **simulator** (used by tests and by the app's demo mode).
- `packages/node`: validator/full node for Node.js: WebSocket p2p between validators, mempool, persistent block store + state snapshots, JSON-RPC over HTTP + WebSocket subscriptions, CLI (`ste-node`, `npm run devnet` starts 4 validators + 1 RPC node locally).
- `packages/server`: off-chain service: media upload/download (local disk store, SHA-256 checked, size/type limits, image re-encode/strip EXIF), registrar (phone OTP with pluggable SMS provider, dev mode prints code; WebAuthn passkeys via @simplewebauthn/server), registrar attestation signing, moderation (AI provider interface; default local heuristic + optional Claude API when ANTHROPIC_API_KEY is set; never required), reports intake; it submits oracle transactions with its own keys (registrar key, moderation-oracle key) whose public keys are in genesis.
- `apps/mobile`: Expo (SDK current) React Native app in TypeScript: onboarding (phone -> OTP -> passkey -> wallet created on device), feed with swipe gestures (right like, left dislike, up/scroll next), upload, rewards table and history, wallet (balance: available / vesting; send STE; receive QR), profile, report. Keys: expo-secure-store (requireAuthentication) + expo-local-authentication. Backend switch: real RPC/server URLs, or **demo mode** running the core simulator in-app (so it works on GitHub Pages and in Expo Go with no servers). Web export via `npx expo export --platform web`.
- `apps/explorer`: small Vite web explorer: blocks, transactions, accounts, validators, today's top posts, token supply/allocation; works against an RPC URL or the in-browser simulator.
- `docs/`: SYSTEM.md (this), ARCHITECTURE.md, TOKENOMICS.md, SECURITY.md (threat model), RUNBOOK.md (how to run devnet), ROADMAP.md.

## Chain rules (core)
- Accounts: address = hash of Ed25519 public key. Account = { balance, vesting[] (amount, unlockHeight), nonce, registered (bool), joinedHeight, reputation }.
- Transactions (signed, nonce, chainId, expiry height): `transfer`, `register` (needs registrar attestation signature over {pubkey, phoneHash, height}; one phoneHash once ever), `post` {contentHash, mediaRef, category, size}, `vote` {postId, dir: +1/-1}, `report` {postId, reason}, `moderation_flag` (oracle only), `moderation_vote` {caseId, keep/remove} (weight = vested+available stake, capped), `stake`/`unstake` (disabled by genesis flag in v0.1), validator set change (governance multisig in v0.1).
- Fees: social txs (`post`, `vote`, `report`, `moderation_vote`) are fee-free but rate-limited per registered account per epoch (votes 500/day, posts 20/day, reports 20/day); `transfer` pays a small fee that is BURNED. Unregistered accounts can only receive and transfer.
- Epoch = 1 day (in blocks; block time 2 s => 43,200 blocks; configurable, tests use small epochs). At epoch end the state machine deterministically ranks posts of that epoch (score = likes - dislikes with Wilson lower bound), and pays rewards from the Rewards Pool:
  - each vote: 1 STE; early spotter (among first 100 voters, liked) if post ends top 100 / top 10 / #1: 20 / 200 / 1,000; correct dislike (post in bottom 20%): 5
  - creator: 2 per like; top 10: 500; #1: 5,000; login streak not on chain (app-side, no reward in v0.1)
  - welcome bonus 1,000 at registration, vesting 7 days; all rewards vest 7 days for accounts younger than 30 days (seniority), and accounts younger than 7 days earn at 50% weight
  - daily emission cap = year budget / 365 with yearly halving (year 1 = 200M of the 400M pool, year 2 = 100M, ...); if nominal rewards exceed the cap, all are scaled down pro rata; pool can never go negative.
- Moderation: oracle `moderation_flag` hides a post pending a 24 h community vote; reports above threshold open a case too; outcome on chain; hidden posts earn nothing; voters on the winning side get nothing extra in v0.1 (avoid bribery markets).
- Genesis allocation (1,000,000,000 STE): Rewards pool 40%, Team 15% (4-year vesting, 1-year cliff), Validators & ecosystem 15%, Liquidity 10%, Treasury/community 15%, Partners & airdrops 5%.
- Consensus: fixed validator set (4 in devnet), Tendermint-style rounds: proposer rotation, propose / prevote / precommit, lock on polka, commit at >2/3 precommits, timeouts with backoff, equivocation evidence recorded. Safety holds with f < n/3 Byzantine. Deterministic: no wall-clock in state transitions (block time from proposer, validated within bounds).

## Honesty notes (must appear in docs and in-app where relevant)
- Testnet only: STE has no value; nothing is sold. A real launch needs legal advice (token could be a security; rewards-for-actions rules), an external security audit of the chain, and real validators.
- A new chain with 4 permissioned validators is only as safe as those operators; decentralisation grows with independent validators/staking.
- Media on our servers is a central point; content hashes on chain make tampering detectable, and the storage interface allows IPFS later.

## CHANGE 5 Dec 2026: "Proof of Taste" mining (SUPERSEDES the genesis allocation, welcome bonus, fixed per-action STE amounts and the 400M-pool emission above)
Founder's answers: **100% mined, no premine** (like Bitcoin/TAO), **halving every 10 years** (founder: spread over more years; changed from 4 on 5 Dec), daily split **45 / 40 / 15**, **no welcome bonus**.
- Genesis: ZERO token balances. No team, treasury, liquidity or airdrop allocations. Validators, registrar and moderation oracle keys are listed in genesis but hold no tokens.
- Emission ("mining"): every committed block mints the block subsidy into the current epoch's reward pot. Subsidy (base units, 1 STE = 10^9): `R0 = 3_168_808_781` per block (= floor(500,000,000 STE / 157,788,000 blocks)), halving every `HALVING_INTERVAL = 157_788_000` blocks (10 years of 2 s blocks, 365.25-day years) by integer right shift; it reaches 0 after 32 halvings (~320 years, dust only). Total ever minted ≈ 999,999,997.19 STE < 1,000,000,000 cap (like Bitcoin's rounding below 21M). Half is mined in the first 10 years; over 100 years (10 halvings) ≈ 99.9% is mined. Day-1 emission ≈ 136,900 STE/day. All intervals are chain params so tests/devnet can use tiny values.
- Epoch end (1 day): the epoch pot is split **45% scrollers (curators) / 40% creators / 15% validators**, each share paid **pro rata to points** earned in that epoch:
  - scroller points: each counted vote 1 (max 500 counted votes/day), early spotter (liked among first 100 voters) when the post ends top 100 / top 10 / #1: +20 / +200 / +1,000, correct dislike (post in bottom 20%): +5; accounts younger than 7 days get 50% weight;
  - creator points: 2 per like received, post in top 10: +500, #1: +5,000; hidden (moderated) posts earn 0;
  - validator points: 1 per precommit signature included in the epoch's commit certificates (blocks actually signed).
  - If a share has no points in an epoch (e.g. no creators), that share ROLLS OVER into the next epoch's pot (nothing is lost, nothing extra is minted). Integer division remainders also roll over.
- Seniority/anti-bot: rewards of accounts younger than 30 days vest for 7 days; one account per phone (registrar attestation) stays.
- Transfer fees are burned (so circulating supply can only go below the mined total).
- Invariant: sum(balances) + sum(vesting) + current pot + rollover + burned == total minted so far, at every block.
- App texts: rewards are shown as POINTS and an ESTIMATED STE value ("today 1 point ≈ X STE, final at the end of the day"); no fixed "+1 STE" promises.
- IMPLEMENTATION NOTE for the workflow: whoever merges core (core merger) must implement this in packages/core (params, genesis, rewards, invariant tests) even if the core builders implemented the older rules; later agents (node, server, app, explorer, docs) follow THIS section.
- VISUAL QUALITY (founder, 5 Dec): the prototype must look polished and premium on a phone (consistent black theme of the approved mockup, smooth swipe animations, clear typography, no rough edges). Mobile and explorer agents iterate on screenshots until it looks finished.
