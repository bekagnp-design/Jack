# Roadmap

> Honest estimates. They assume a small team (2–3 engineers + 1 part-time designer) and today's prototype as
> the starting point. Cost ranges are rough 2026 market figures for planning, not quotes. **Nothing here is a
> promise of a token sale or of any token value.**

**ქართულად მოკლედ.** ოთხი ეტაპი: (0) პროტოტიპი: ახლა, დემო და ლოკალური ქსელი; (1) ტესტნეტი მეგობრებთან:
~2–3 თვე, რეალური ტელეფონები, 4 სერვერი; (2) აუდიტი და იურიდიული შემოწმება: ~3–6 თვე, ყველაზე ძვირი ეტაპი;
(3) მეინნეტი: მხოლოდ აუდიტის შემდეგ. სტეიკინგი და IPFS მოდის ტესტნეტისა და აუდიტის ეტაპებზე. ტოკენი
ტესტნეტზე ღირებულების გარეშეა.

## Phase 0: Prototype (v0.1, now)

Done in this repository:
- Core chain library: canonical encoding, Ed25519/bech32m, the state machine (social txs, moderation, vesting,
  Proof of Taste mining and rewards), BFT consensus engine, mempool, deterministic simulator. Tests include
  invariants, determinism, Byzantine and partition scenarios.
- Node (p2p, storage, sync, JSON-RPC), registrar/media/moderation server, mobile app (Expo), explorer with an
  in-browser demo chain, docs, CI and GitHub Pages.

Exit criteria: a 4-node devnet runs for 24 h without a halt or invariant failure; the app registers, posts,
votes and transfers against it; the explorer shows everything.

## Phase 1: Testnet with friends (≈ 2–3 months)

| Work | Effort |
|---|---|
| Deploy 4 validators on 4 different providers/regions; sentry nodes; monitoring (Prometheus/Grafana), alerting, backups | 2–3 weeks |
| Real SMS provider and registrar risk checks; passkeys on our real domain | 1–2 weeks |
| Mobile: dev builds via EAS (not only Expo Go), TestFlight / internal Android track, crash reporting without personal data | 3–4 weeks |
| Client-side media hash verification, feed performance, push notifications | 2–3 weeks |
| Switch core `defaultParams` to the 10-year SYSTEM.md emission; testnet genesis ceremony | 1 week |
| Feedback loops with 50–200 invited users; tune reward weights, seniority and limits from real data | ongoing |
| Fuzzing of the decoder, RPC and upload parsers; long-running chaos tests (kill/partition validators) | 2–3 weeks |

Cost: servers ≈ $150–400 / month (4 validators + RPC + media + registrar), SMS ≈ $0.01–0.10 per OTP
depending on country, Apple developer $99 / year, Google Play $25 once. People time is the real cost.

Exit criteria: 30 days without a halt, no invariant failure, no unresolved security bug of high severity,
reward distribution looks fair to the testers (no obvious bot farms).

## Phase 2: Audit + legal (≈ 3–6 months, overlaps Phase 1)

| Work | Effort / cost |
|---|---|
| External security audit of core (consensus + state machine + encoding), node, server and app; scope in [SECURITY.md §6](SECURITY.md) | 4–8 weeks of auditor time; **≈ $60k–200k** for a reputable firm, depending on scope; plan for a second round after fixes |
| Economic / game-theory review of Proof of Taste (sybil, collusion, moderation bribery) | ≈ $15k–50k |
| Legal: token classification (securities / payment / gambling rules) in the target jurisdictions, terms of service, privacy policy (GDPR: phone hashes, media), content-moderation obligations (e.g. EU DSA) | **≈ $20k–100k+**, depends heavily on jurisdictions |
| App store policy review for crypto rewards (Apple 3.1.x / Google Play crypto policies) | part of legal + 1–2 weeks of product changes |
| Trademark check for the product name | ≈ $1k–5k |
| Bug bounty program after the audit | budget from $10k |
| Key ceremony: HSMs or remote signers for validators, registrar and oracle keys; governance multisig on hardware keys | 2–3 weeks + hardware ≈ $2k–10k |

Exit criteria: all critical/high audit findings fixed and re-checked; written legal opinion that allows launch
in the chosen countries; app store approval.

## Phase 3: Mainnet (only after Phase 2)

- New genesis (no premine; the testnet state is **not** carried over).
- Validator set grows beyond the 4 founders: independent operators chosen by governance, target 7–21 within
  the first year (quorum stays `floor(2n/3)+1`).
- Several independent registrars; an appeal process for moderation; public incident response policy.
- Ongoing cost: ≈ $1k–5k / month infrastructure at small scale, plus on-call people, plus legal upkeep.

## Feature tracks

### Staking (designed in, off in v0.1)
`staked` balances already exist in the state and the supply invariant. Plan:
1. Testnet: delegation to validators, voting power ∝ stake (with a cap per validator), unbonding period
   (e.g. 14 days) – about 4–6 weeks of core work + tests + simulator scenarios.
2. Slashing for double-signing (evidence is already recorded on chain) and for long downtime – about 3–4 weeks.
3. Validator rewards then follow stake *and* signatures; the 45/40/15 split stays, so scrollers and creators are
   not diluted by staking.
4. Only after the audit covers it. Staking changes the security model from "4 known operators" to
   "economic security", which needs enough honest stake to be meaningful.

### IPFS / decentralised media
The server's storage interface is already abstract, and posts carry a SHA-256 `contentHash`.
1. Pin every accepted upload to IPFS (own node + one pinning service), store the CID next to the hash
   (`ipfs:` mediaRef) – about 2–3 weeks.
2. Clients fetch from several gateways and verify the hash; the media server becomes one mirror of many.
3. Removed-by-vote content is unpinned by us, but **IPFS cannot guarantee deletion** if others pin it, which is a
   legal question for Phase 2.
Cost: a pinning service is ≈ $20–200 / month at testnet scale.

### Other later items
- Merkle state tree (light clients, proofs in the explorer): about 4–6 weeks.
- WebSocket live updates in the explorer (it polls today) and indexer-backed search: about 1–2 weeks.
- Reputation-weighted points and collusion detection on the vote graph: research + 6–10 weeks.
- Governance proposals on chain (parameter changes by vote): about 4–6 weeks + audit.

## Summary timeline

| Phase | Calendar | Main cost driver |
|---|---|---|
| 0 Prototype | done | engineering time |
| 1 Testnet with friends | months 1–3 | engineering time, small infra |
| 2 Audit + legal | months 3–8 | **audit and lawyers (≈ $100k–350k total)** |
| 3 Mainnet | month 8+ at the earliest | operations, legal upkeep |

These are lower bounds for a careful team. Skipping Phase 2 to go faster is the most common way crypto
projects lose their users' money. Do not skip it.
