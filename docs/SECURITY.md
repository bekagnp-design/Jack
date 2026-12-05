# Security: threat model and mitigations (v0.1 prototype)

> **Testnet only. STE has no value.** v0.1 is a prototype built to be audited, not a system that is safe to
> hold real value. This page says honestly what is protected, what is not yet protected, and what an external
> audit must cover before any mainnet.

**ქართულად მოკლედ.** სისტემის უსაფრთხოება ეყრდნობა: (1) BFT კონსენსუსს: ჯაჭვი უსაფრთხოა, სანამ
ვალიდატორების 1/3-ზე ნაკლებია მავნე; (2) საფულის გასაღებს, რომელიც მხოლოდ მოწყობილობაზე იქმნება და
ინახება, ბიომეტრიით დაცული; (3) ყველა ხელმოწერის შემოწმებას და შეყვანის მკაცრ შემოწმებას; (4) "ერთი ტელეფონი
= ერთი ანგარიში" წესს და სტაჟის წესებს ბოტების წინააღმდეგ. სუსტი წერტილები v0.1-ში: მხოლოდ 4 ნებადართული
ვალიდატორია, რეგისტრატორი და მოდერაციის ორაკული ცენტრალიზებულია, მედია ჩვენს სერვერზეა. მეინნეტამდე
აუცილებელია დამოუკიდებელი აუდიტი (იხ. §6).

## 1. What we protect

| Asset | Why it matters |
|---|---|
| Users' wallet keys | whoever holds the key controls the account (non-custodial: we cannot restore a lost key) |
| Ledger integrity | balances, vesting, the 1B cap, the mining schedule, the supply invariant |
| Fair rewards | the daily pot is split by points; bots and collusion would take honest users' share |
| Phone numbers and privacy | registration needs a phone; only an HMAC hash goes on chain |
| Content integrity | the post a user liked must be the file others see (SHA-256 on chain) |
| Availability | the chain, RPC, media and registrar must stay up under abuse |
| Moderation legitimacy | the hide/remove process must not be a censorship or extortion tool |

## 2. Trust assumptions (v0.1)

- **Validators:** 4 known operators, permissioned. Safety holds while fewer than 1/3 of the voting power is
  Byzantine (with 4 validators, at most 1). Liveness needs more than 2/3 online and honest (at least 3 of 4).
  **If 2 of the 4 operators collude or are compromised, they can halt the chain.** Breaking safety (finalizing
  two different blocks) needs 2 Byzantine validators *and* a network split, and it leaves signed evidence.
- **Registrar:** trusted to give out one attestation per real phone. A compromised registrar can mint
  registered accounts (see §3.4).
- **Moderation oracle:** trusted to flag in good faith. It can only *hide pending a vote*, not delete.
- **Governance multisig (2 of 3):** can change the validator set. It cannot touch balances.
- **Media server:** stores files. It cannot change them undetectably, but it can withhold them.
- **Cryptography:** Ed25519 (RFC 8032 strict verification, `zip215:false`), SHA-256, bech32m, all from the audited
  `@noble/*` / `@scure/*` libraries. There is no custom cryptography, only custom encoding and domain separation.

## 3. Threats and mitigations

Status: ✅ implemented in v0.1 · 🟡 partial · ⛔ planned (not in v0.1).
Rows about the node, server and app describe the contract in API.md/ARCHITECTURE.md that those packages implement;
re-check each ✅ against the merged code before relying on it.

### 3.1 Consensus faults
| Threat | Mitigation | Status |
|---|---|---|
| Double-signing (equivocation) | Tendermint-style lock-on-polka; the engine detects conflicting votes and creates `DuplicateVoteEvidence`, which is verified and recorded on chain | ✅ (no slashing yet ⛔) |
| Safety violation under f < n/3 | quorum `floor(2n/3)+1`; commit only on > 2/3 precommits; each block carries its previous commit certificate, which `applyBlock` verifies (signers in set, sorted, unique, valid sigs, quorum) | ✅ |
| Validator crash and restart signs something conflicting | the node's sign guard persists the last signed (height, round, type) and fsyncs before broadcasting | ✅ |
| Liveness attacks (silent proposer, network partitions) | round timeouts with backoff, proposer rotation, re-broadcast, block sync; simulator tests with offline, silent and Byzantine nodes and partitions | ✅ |
| Proposer manipulates block time | the state machine only requires `timeMs` > the previous block's; validators reject proposals more than `maxClockDriftMs` (10 s) from their clock; time is display-only, and rewards depend on heights, never time | ✅ |
| Long-range or fork rewrites after compromise of old keys | permissioned set + finality; ⛔ checkpoints and validator key rotation procedures | 🟡 |
| Non-determinism between validators (different results = halt) | bigint money, no floats, no `Date`/`Math.random`/I/O in state code, sorted encodings; a determinism-guard test; replay tests on identical roots | ✅ |
| Validator set takeover | changes need governance 2-of-3 approvals over domain-separated signing bytes, and take effect ≥ 2 blocks later | ✅ (multisig key custody ⛔) |

### 3.2 Key theft and wallet security
| Threat | Mitigation | Status |
|---|---|---|
| Server breach steals users' keys | keys are **generated on the device** and never leave it; the server only ever sees public keys and signatures | ✅ (by design) |
| Phone malware or theft | key in `expo-secure-store` (Keychain / Android Keystore, hardware-backed where available) with `requireAuthentication` (biometrics) | 🟡 (app agent; Expo Go cannot use all hardware features) |
| Lost phone → lost funds | passkey sign-in plus optional **encrypted** key backup: the server stores ciphertext only, and the key is derived on the device from the passkey PRF extension | 🟡 (optional in v0.1) |
| Phishing or a malicious "explorer" asks for keys | the explorer is read-only and never asks for keys; the app never shows the raw key by default | ✅ |
| Transaction replay on another chain or later | `chainId` in every tx and attestation, per-account nonce, expiry height ≤ 600 blocks, domain-separated signing bytes | ✅ |
| Signature malleability | strict RFC 8032 verification; `txId` excludes the signature, so a mutated signature cannot change ids | ✅ |
| Validator, registrar and oracle keys on disk | devnet keys are plain 0600 files, clearly marked DEV ONLY | ⛔ HSM / remote signer, key ceremony |

### 3.3 Sybil farming (bots taking rewards)
| Threat | Mitigation | Status |
|---|---|---|
| One person makes thousands of accounts | one account per phone (`phoneHash` once, ever; registrar attestation required on chain) + passkey | ✅ |
| SIM farms / virtual numbers | registrar-side risk checks (number type, carrier, velocity) | ⛔ (registrar has per-phone/IP rate limits only ✅) |
| Fresh accounts drain the pot | no welcome bonus; 50 % weight for 7 days; rewards vest 7 days for 30 days; daily emission is fixed (more bots = less per point, not more STE) | ✅ |
| Vote rings (bots like each other's posts) | per-account limits (500 votes/day), rewards favour **early** likes on posts that end up top, Wilson lower bound ranking | 🟡 (graph-based collusion detection and reputation-weighted points ⛔) |
| Self-dealing | `SELF_VOTE`, author cannot vote on own moderation case | ✅ |
| Validators earn by signing more | 1 point per included precommit only; at most one sig per validator per block, verified | ✅ |

### 3.4 Registrar compromise
| Threat | Mitigation | Status |
|---|---|---|
| Stolen registrar key mints accounts | attestations expire after `attestationTtlBlocks`; every registration is public on chain (auditable spikes); governance can rotate registrars | 🟡 (registrar rotation by governance tx ⛔; today it is a genesis list) |
| Registrar leaks phone numbers | only `HMAC-SHA256(pepper, phone)` is stored and published; the pepper lives in env or a 0600 file, never on chain | ✅ |
| OTP brute force / SMS pumping | 3 starts / phone / hour, 10 / IP / hour, 5 attempts, codes stored hashed | ✅ (SMS provider fraud controls ⛔) |
| Registrar censors users | ⛔ several independent registrars, appeal path | ⛔ |

### 3.5 Moderation oracle abuse
| Threat | Mitigation | Status |
|---|---|---|
| Oracle hides content unfairly | a flag only **hides pending a community vote**; the outcome is on chain; below quorum the post is **kept**; the rules text is hashed on chain (`rulesHash`) | ✅ |
| Rich voters censor | per-voter weight cap (10,000 STE), balance used as weight is locked until close (no double voting by moving funds), winners get nothing (no bribery market) | ✅ |
| Mass false reports | reports are rate-limited (20/day), need 3–5 distinct registered reporters, and do **not** hide the post | ✅ |
| AI provider outage or prompt injection through post text | local heuristic by default; the optional Claude provider can only raise, never lower, the local verdict; structured output | ✅ (server agent) |
| Illegal content stays available | removed-by-vote files are deleted from the media server and their hashes blocked | ✅ (legal takedown process ⛔) |

### 3.6 Server compromise (media / registrar / oracle host)
| Threat | Mitigation | Status |
|---|---|---|
| Attacker steals funds | not possible: the server holds no user keys and cannot sign user transactions | ✅ |
| Attacker forges registrations or flags | possible with the registrar or oracle keys → keep them in an HSM, separate hosts, monitor on-chain rates | ⛔ |
| Attacker serves malware as media | uploads are re-encoded (images), metadata stripped, magic bytes checked, `X-Content-Type-Options: nosniff`, strict CSP | ✅ |
| Request forgery / replay | wallet-signed requests (Ed25519 over method, path, body hash, timestamp), ±5 min, 10 min replay cache | ✅ |
| Web vulnerabilities | zod strict schemas, helmet CSP `default-src 'none'`, CORS allow-list, body limits, uniform errors without internals | ✅ |

### 3.7 Media tampering
| Threat | Mitigation | Status |
|---|---|---|
| Server swaps a file after it got likes | `contentHash` (SHA-256 of stored bytes) is in the post tx; clients SHOULD verify the hash before display; `srv:` mediaRef must equal `contentHash` | ✅ (client verification depends on the app ⛔ check) |
| Server deletes or withholds files | detectable but not preventable in v0.1 | ⛔ IPFS / multiple mirrors (storage interface ready) |
| Duplicate posting of the same file for rewards | `DUPLICATE_POST` (contentHash unique across the chain) | ✅ (perceptual near-duplicates ⛔) |

### 3.8 Denial of service
| Threat | Mitigation | Status |
|---|---|---|
| Transaction spam | social txs are fee-free but registered-only and rate-limited per account per day; transfers pay a burned fee; mempool caps (10k, 64 per sender), size limit 4 KiB per tx, 2,000 txs per block | ✅ |
| RPC flooding | per-IP rate limit, 64 KiB bodies, batch ≤ 20, WS connection caps, 16 subscriptions per socket | ✅ |
| p2p flooding / malformed messages | signed nonce handshake, allowlist, message size caps, future-height buffer caps (h+64, 4096 msgs), strict canonical decoder (depth, trailing bytes, `__proto__`) | ✅ |
| Upload flooding | registered accounts only, 30 uploads per hour, size caps per type, GC of unreferenced files | ✅ |
| Network-level DDoS on 4 validators | ⛔ sentry nodes, private validator network, DDoS protection in front of RPC | ⛔ |

### 3.9 App-store and distribution risks
| Risk | Mitigation | Status |
|---|---|---|
| Apple / Google reject "earn crypto by using the app" | testnet-only wording, no purchase or sale of tokens, no in-app exchange; on iOS, rewards must not look like payment for content; get store policy review before submission | ⛔ legal + policy review |
| Fake copies of the app steal keys | official links only from one domain; app signing keys kept offline; passkey RP ID bound to our domain (a fake app cannot use the user's passkey) | 🟡 |
| Malicious update ships a key-stealing build | code signing, reproducible builds, two-person release review, EAS update signing | ⛔ |
| Token treated as a security / gambling | **legal advice before launch**; no sale; documented utility | ⛔ |
| Name conflict ("Scroll" is an existing Ethereum L2) | trademark check before launch (noted in SYSTEM.md) | ⛔ |

### 3.10 Explorer and web
- All chain data (memos, names, hashes) is inserted as **text nodes only**; there is no `innerHTML` (a test injects
  an HTML memo and asserts no element is created). Links are restricted to in-app hash routes or http(s).
- The `?rpc=` URL must be an absolute http(s) URL without credentials, and JSON-RPC responses are checked for
  size and shape. The page has a strict CSP (`script-src 'self'`, `object-src 'none'`, no inline scripts) and
  `referrer: no-referrer`.
- The explorer is read-only and never signs or submits anything.

## 4. Supply-chain and repository security
- Dependencies are pinned by `package-lock.json` and installed with `npm ci` in CI. The core depends only on
  `@noble/curves`, `@noble/hashes` and `@scure/base`.
- There are no secrets in the repo. Dev keys come from `devKey(label)` (deterministic, test-only) or are generated
  into gitignored `.devnet/` / `.data/`. CI fails if `.devnet/`, `.data/`, `*.key`, `*.pem` or `.env*` files are tracked.
- GitHub Actions: least-privilege `permissions` (`contents: read`; Pages deploy has `pages: write` +
  `id-token: write` only in the deploy job), `persist-credentials: false`. ⛔ Pin actions by commit SHA before mainnet.

## 5. Known gaps in v0.1 (honest list)
1. Only 4 permissioned validators: decentralisation and censorship resistance are as strong as those operators.
2. No slashing: evidence is recorded but nobody is punished yet; staking is designed in but switched off.
3. The registrar, oracle and media server are single operators.
4. State root = a full hash of the state (not a Merkle tree), so there are no light-client proofs yet.
5. Plain `ws://` p2p and key files on disk (devnet). There is no HSM.
6. The mempool's `checkTx` ignores balance already spent by pending transactions of the same sender (the block
   builder skips them later; this is only a minor mempool-DoS concern).
7. The proposer rotation is checked by the consensus engine, not by `applyBlock`, so a syncing follower trusts
   the commit certificate for it.
8. No formal verification of the consensus engine; no fuzzing campaign yet.

## 6. What an external audit must cover (minimum scope)
1. **Consensus engine** (`packages/core/src/consensus`): safety and liveness proof sketch against the
   implementation, lock/unlock rules, round skipping, evidence handling, message buffering limits, timeouts;
   adversarial simulator scenarios (already partly in tests).
2. **State machine** (`src/state`, `src/rewards`, `src/genesis`): every tx rule in ARCHITECTURE.md §6, the supply
   invariant, the mining schedule and cap clamp, epoch payout rounding and rollover, vesting release, moderation
   weight locking, validator-set changes, determinism (no platform-dependent behaviour).
3. **Encoding and cryptography usage** (`src/encoding`, `src/crypto`): canonical encoder/decoder (non-canonical
   inputs, depth, size), domain separation, address derivation, signature verification paths, txId and blockHash
   stability.
4. **Node** (`packages/node`): p2p handshake and allowlist, block sync verification, storage crash-recovery,
   sign guard, RPC input validation and limits.
5. **Server** (`packages/server`): OTP flow, WebAuthn configuration (RP ID, origins, UV), attestation signing,
   request signing and replay cache, upload pipeline (image/video parsers are a big attack surface), moderation
   provider isolation, secrets handling.
6. **Mobile app**: key generation entropy (`react-native-get-random-values`), secure storage flags, biometric
   gating, backup encryption (PRF), deep-link handling, what is logged, release signing.
7. **Economic review**: sybil and collusion strategies against Proof of Taste (vote rings, early-like sniping,
   bot farms on real SIMs), validator incentives, moderation bribery.
8. **Operational review**: key ceremonies, HSM setup, validator hosting diversity, incident response, monitoring.

Budget and timing for the audit are in [ROADMAP.md](ROADMAP.md).

## 7. Reporting a vulnerability
This is a testnet prototype. Please report security issues privately to the maintainers (GitHub security
advisory on this repository) and not in public issues.
