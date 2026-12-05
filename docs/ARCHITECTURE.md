# Scroll to Earn: architecture and contracts (v0.1 prototype)

Binding product spec: [SYSTEM.md](SYSTEM.md). Wire APIs: [API.md](API.md).
This file is the contract between the agents that build the system in parallel.
**Testnet only: STE has no value, nothing is sold.**

## 1. Module map

```
packages/core (@ste/core)  ISOMORPHIC: Node + browser + React Native. No Node built-ins.
  src/constants.ts         STE, TOTAL_SUPPLY, DOMAIN tags, enums, LIMITS            [scaffold, frozen]
  src/types.ts             the whole data model (Tx union, Block, ChainState, ...)  [scaffold, frozen]
  src/errors.ts            NotImplementedError, ValidationError, TxError, EncodingError [scaffold]
  src/bytes.ts             hex / utf8 / concat / compare                            [scaffold, implemented]
  src/crypto/              Ed25519, SHA-256, domainBytes, addresses, devKey          [scaffold, implemented]
  src/encoding/            canonical encode/decode, txId, blockHash, signing bytes,
                           merkleRoot, signTx/verifySignedTx, JSON wire helpers       [scaffold, implemented]
  src/genesis/params.ts    defaultParams, testParams, mergeParams, epoch math         [scaffold, implemented]
  src/genesis/index.ts     buildGenesis, validateGenesis                              [core-chain]
  src/validate/            parseTx/parseSignedTx/parseBlock/... strict parsers        [core-chain]
  src/state/               createState, applyTx, checkTx, applyBlock, buildBlock,
                           endEpoch, stateRoot, cloneState, getAccountView            [core-chain]
  src/rewards/             computeEpochRewards, wilsonLowerBoundPpm, rankPosts,
                           emissionCapForEpoch                                        [core-chain]
  src/consensus/           createEngine (Tendermint-style), verifyCommit,
                           proposerFor/quorumPower (implemented)                      [consensus]
  src/simulator/           createSimulator: N validators on virtual time              [consensus]
  src/rpc/types.ts         JSON-RPC method map, view types, ChainQuerySource          [scaffold, frozen]
  src/rpc/index.ts         createRpcHandler, createRpcClient, http/ws/in-process transports [node]
packages/node (@ste/node)      validator/full node: p2p WS, mempool, block store, RPC server, CLI, devnet [node]
packages/server (@ste/server)  media store, registrar (OTP + passkeys), attestation, moderation oracle   [server]
apps/mobile (@ste/mobile)      Expo app (iOS/Android/web), demo mode = simulator in-app                 [mobile]
apps/explorer (@ste/explorer)  Vite + vanilla TS explorer (RPC URL or in-browser simulator)              [explorer]
```

## 2. Data flow

```
 phone ──OTP──▶ server/registrar ──passkey──▶ attestation{pubKey,phoneHash,height} (signed by registrar key)
   │                                                     │
   │  wallet key created ON DEVICE (secure store + biometrics), never leaves it
   │                                                     ▼
 app ── SignedTx(register) ──────────────▶ node RPC ste_submitTx ──▶ mempool (checkTx)
 app ── upload file (signed HTTP) ─▶ server/media: limits, re-encode, strip EXIF, SHA-256, AI check
   │        ◀── {mediaRef:"srv:<sha256>", contentHash, size, moderation}
 app ── SignedTx(post{contentHash, mediaRef}) / vote / report / moderation_vote ──▶ node RPC
                                                         │
 validators (4, permissioned): consensus engine  ◀──p2p WS──▶  other validators
   propose (buildBlock from mempool) → prevote → precommit → commit (>2/3)
   onCommit → applyBlock → block store → RPC subscriptions (blocks/txs/posts/epochs)
                                                         │
 server/moderation oracle watches posts ──▶ moderation_flag tx (oracle key) → case on chain → community vote
 end of every epoch (state machine, deterministic): rank posts, pay rewards from pool (cap, seniority, vesting)
 explorer / app read via JSON-RPC (HTTP + WS). Demo mode: createSimulator() + createRpcHandler() + inProcessTransport()
```

## 3. Ownership (who may edit what)

| Agent | Owns (may create/edit freely) | Must not edit |
|---|---|---|
| **scaffold** (done) | root files, `packages/core/src/{constants,types,errors,bytes,index}.ts`, `src/crypto/`, `src/encoding/`, `src/genesis/params.ts`, `src/rpc/types.ts`, `docs/ARCHITECTURE.md`, `docs/API.md` | n/a |
| **A1 core-chain** | `packages/core/src/{state,rewards,validate}/**`, `src/genesis/index.ts`, their tests `packages/core/test/{state,rewards,validate,genesis}*.test.ts`, `docs/TOKENOMICS.md` | frozen files |
| **A2 consensus** | `packages/core/src/{consensus,simulator}/**` (except the implemented `proposerFor`/`quorumPower` semantics), tests `packages/core/test/{consensus,simulator}*.test.ts` | frozen files, A1 modules |
| **A3 node** | `packages/node/**`, `packages/core/src/rpc/index.ts` (+ new files under `src/rpc/` except `types.ts`), tests `packages/core/test/rpc*.test.ts`, `docs/RUNBOOK.md` | frozen files |
| **A4 server** | `packages/server/**`, `docs/MODERATION_RULES.md` (its SHA-256 becomes `params.moderation.rulesHash`) | everything else |
| **A5 mobile** | `apps/mobile/**` | everything else |
| **A6 explorer + docs** | `apps/explorer/**`, `docs/SECURITY.md` (threat model), `docs/ROADMAP.md` | everything else |

Shared files everyone may touch, **additively only**: their own workspace `package.json` dependencies,
the root `package-lock.json` (conflicts: take main's version and re-run `npm install`), and
section 9 "Contract changes" of this file (append a line).

`packages/core/src/index.ts` already does `export * from` every module index; add new exports inside
your own module (e.g. `src/state/index.ts`), never in `index.ts`.

## 4. Engineering rules

- TypeScript strict (`tsconfig.base.json`: strict, noUncheckedIndexedAccess, verbatimModuleSyntax), Node >= 22.12, ESM.
- **Relative imports inside packages use the `.js` extension** (`import { x } from './y.js'`): the built
  `dist/` must run in plain Node.
- Tests: vitest. Each workspace has `vitest.config.ts` merging `vitest.shared.ts`; `@ste/core` is aliased
  to its **source**, so tests never need a build. Root `npm test` runs every workspace's `test` script.
- Build: `npm run build` (`tsc -b` for core/node/server, vite for explorer). Node/server import the
  built `@ste/core` `dist/` at runtime (`exports.default`); bundlers may use the `@ste/source` condition
  (explorer's tsconfig sets `customConditions`; Metro: add it to `resolver.unstable_conditionNames`).
- **Determinism** (state, rewards, genesis, encoding, validate): no `Date`, `Math.random`, floats, async,
  I/O; never depend on Map insertion order for anything hashed or paid out (sort keys); bigint for all
  amounts; numbers only as safe integers. `test/determinism-guard.test.ts` enforces part of this.
- **Security**: verify every signature (`verifySignedTx`, `verifyVoteSig`, `verifyHex` never throw);
  bounds-check every external input with the `validate/` parsers before use; reject unknown fields;
  cap every list/string; no secrets in the repo. Dev keys come only from `devKey(label)` (simulator/tests)
  or are generated into gitignored `.devnet/` / `.data/` files, and are clearly labelled DEV ONLY.
- UI text: Georgian by default, English option (mobile + explorer).

## 5. Cryptography and encoding (implemented, frozen)

- Ed25519 (`@noble/curves`, strict RFC 8032 verify, `zip215:false`), SHA-256 (`@noble/hashes`).
- Every signed or hashed payload is `utf8(DOMAIN.tag) || 0x00 || encode(payload)` (`domainBytes`).
- Address: `bech32m('ste', sha256(domainBytes('STE/addr/v1', pubkey))[0..20])` -> `ste1...` (lowercase only).
- Canonical encoding (`encoding/canonical.ts`): tagged binary, sorted unique object keys, minimal
  varints, bigint magnitude, strict decoder (rejects non-canonical input, trailing bytes, `__proto__`).
- `txId(tx)` = H(txid, encode(tx)) — signature not included, so it is stable; **postId = txId of the post tx**.
- `signedTxHash(stx)` = H(stx, encode(stx)); `txRoot = merkleRoot(signedTxHash[])`.
- `blockHash(header)`; `genesisHash(genesis)`; `validatorsHash(validators)`; `commitHash(commit|null)`;
  `caseIdOf(postId, openedHeight)`.
- Signing payloads: `txSigningBytes`, `voteSigningBytes({chainId,type,height,round,blockHash})`,
  `proposalSigningBytes({chainId,height,round,polRound,blockHash})`, `attestationSigningBytes`,
  `governanceSigningBytes`, `httpAuthSigningBytes` (server request auth).
- JSON wire form = TS shape with bigint -> decimal string, bytes -> hex (`toJson`, `Jsonify<T>`).

## 6. State machine rules (A1 implements, everyone relies on)

Heights: genesis state is height 0; block h has epoch `epochOf(h) = floor((h-1)/L)`, `L = epochLengthBlocks`.
`state.epoch` = epoch of the next block. Blocks contain **only valid txs**: one bad tx makes the block invalid.

Common checks for every SignedTx (in this order, first failure wins):
1. size `encode(stx).length <= maxTxBytes` (TOO_LARGE); shape/bounds (MALFORMED)
2. `tx.chainId == state.chainId` (BAD_CHAIN_ID)
3. `tx.from == addressFromPubKey(stx.pubKey)` (SENDER_MISMATCH); signature (BAD_SIGNATURE)
4. `height <= tx.expiry <= height + maxTxLifetimeBlocks` (EXPIRED)
5. `tx.nonce == account.nonce` (BAD_NONCE)
6. fee: `transfer` -> exactly `params.transferFee`; all others -> `0n` (FEE_MISMATCH)
7. per-type rules below; social types require `registered` (NOT_REGISTERED) and the epoch rate limit (RATE_LIMITED)
8. success: nonce += 1, account.pubKey set, usage counters updated (reset when `usage.epoch != current`)

Per type:
- `transfer`: amount > 0 (INVALID_AMOUNT), to valid address, to != from (SELF_TRANSFER), memo <= 140 bytes;
  available >= amount + fee (INSUFFICIENT_FUNDS); fee is **burned** (`state.burned += fee`). Unregistered accounts may transfer.
- `register`: attestation.chainId == chainId, attestation.pubKey == stx.pubKey, registrar in `state.registrars`,
  signature valid (BAD_ATTESTATION), `attestation.height <= height <= attestation.height + attestationTtlBlocks`
  (ATTESTATION_EXPIRED), account not registered (ALREADY_REGISTERED), phoneHash never used (PHONE_ALREADY_USED).
  Effect: registered = true, joinedHeight = height, phoneHashes[phoneHash] = address, welcome bonus
  `min(welcomeBonus, rewardsPool)` moved from pool into vesting unlocking at `height + welcomeVestEpochs*L`.
- `post`: registered, postsPerEpoch; contentHash 32-byte hex, unique across chain (DUPLICATE_POST);
  mediaRef ASCII `srv:<64hex>` or `ipfs:<cid>` <= 128 chars; `1 <= size <= maxMediaBytes`; enums valid.
  Effect: Post{id: txId, epoch: current, status: visible, ...}.
- `vote`: registered, votesPerEpoch; post exists (UNKNOWN_POST), `post.epoch == current epoch` (POST_CLOSED),
  status visible (POST_HIDDEN), voter != author (SELF_VOTE), first vote of this voter (ALREADY_VOTED).
  Effect: likes/dislikes += 1, PostVote{seq = previous count} appended.
- `report`: registered, reportsPerEpoch; post exists; not already reported by sender (ALREADY_REPORTED).
  When distinct reporters reach `reportThreshold` and the post has no open case: open case `openedBy:'reports'`
  (the post stays **visible**).
- `moderation_flag`: sender pubkey in `state.moderationOracles` (NOT_ORACLE); post exists; no open case
  (CASE_EXISTS); score 0..100. Effect: post status `hidden`, case `openedBy:'oracle'`. Oracles need not be registered.
- `moderation_vote`: registered, moderationVotesPerEpoch; case exists (UNKNOWN_CASE) and open (CASE_CLOSED);
  sender != post author (AUTHOR_CANNOT_VOTE); one vote per account (ALREADY_VOTED);
  weight = `min(balance + locked vesting, voteWeightCap)` snapshot now.
- `stake`/`unstake`: STAKING_DISABLED while `params.stakingEnabled == false` (v0.1).
- `validator_set_change`: sender pubkey is a governance member (NOT_GOVERNANCE); approvals from >= threshold
  distinct members with valid sigs over `governanceSigningBytes(payload)` (BAD_GOVERNANCE_APPROVALS);
  payload.chainId matches; set valid and `effectiveHeight >= height + 2` (INVALID_VALIDATOR_SET).
  Effect: `pendingValidators`; activated at the start of block `effectiveHeight`.

End of every block `h`: resolve cases with `closesHeight == h`: `removed` if
`removeWeight > keepWeight && keepWeight + removeWeight >= quorumWeight` and at least `minVoters` distinct voters
with weight > 0, else `kept`. removed -> post status `removed`, author reputation -10, escrowed rewards back to the
pool; kept -> post `visible`, escrowed rewards credited. Either way `post.reportCount` resets to 0. Then if `isEpochEnd(h)`: `endEpoch`.

Vesting release is lazy: whenever an account is touched, entries with `unlockHeight <= height` move into
`balance` first. Supply invariant (test it after every block): sum(balance + vesting + staked) + rewardsPool +
burned == TOTAL_SUPPLY.

## 7. Reward rules (exact; `computeEpochRewards`)

For epoch e ending at height `endHeight` (all integer/bigint math):
1. Eligible posts: created in e, status `visible` at epoch end, `likes + dislikes >= minVotesToRank`.
   Rank by `wilsonLowerBoundPpm` desc, then (likes - dislikes) desc, then height asc, then postId asc.
2. `bottomCutoffRank = rankedCount - floor(rankedCount * bottomPercent / 100)`; ranks above it are "bottom".
3. Nominal rewards (posts not visible at epoch end earn nothing for anyone):
   - voter: `vote` per vote on an eligible-or-unranked **visible** post;
   - spotter (dir +1, seq < spotterWindow): rank 1 -> `spotterTop1`, rank <= 10 -> `spotterTop10`, rank <= topN -> `spotterTop100` (highest only);
   - correct dislike (dir -1) on a post with rank > bottomCutoffRank: `correctDislike`;
   - creator: `creatorPerLike * likes` on visible posts; rank 1 -> `creatorTop1`, else rank <= 10 -> `creatorTop10`.
4. Seniority weight per recipient: if `endHeight - joinedHeight < youngAccountEpochs * L` amount = amount * youngWeightPercent / 100.
5. `cap = min(emissionCapForEpoch(e), rewardsPool)`; `emissionCapForEpoch = (year1EmissionBudget >> floor(e/epochsPerYear)) / epochsPerYear`.
   If `nominalTotal > cap`, each entry = entry * cap / nominalTotal (floor). `paidTotal = sum`; dust stays in pool.
6. Vesting: if `endHeight - joinedHeight < vestIfYoungerThanEpochs * L` then `unlockHeight = endHeight + rewardVestEpochs * L`, else immediately available.
7. Drop zero entries; sort by (address, kind, postId). Reputation: +1 per spotter entry.
Welcome bonus is paid at registration from the pool (outside the daily cap).

## 8. Consensus (A2)

Fixed set (4 on devnet), power 1 each, quorum `floor(2n/3)+1`, proposer `proposerFor(h, r)` = sorted-by-address
round robin. Rounds: propose -> prevote -> precommit, lock on polka (>2/3 prevotes), unlock only on a later
polka, commit on >2/3 precommits for one block. Timeouts `base + round*delta`. The engine is a pure state machine:
messages in (`handleMessage`), messages out (`onBroadcast`), decisions out (`onCommit`), time only via injected
`timers`/`now()`. Validity of a proposal = `app.validateProposalBlock` (= `applyBlock` ok + header checks +
`|timeMs - now()| <= maxClockDriftMs` + proposer correct + `verifyCommit(lastCommit)`). Equivocation ->
`onEvidence` -> included in a later block -> `state.evidence` (no slashing in v0.1). Safety with f < n/3.
The simulator wires N engines + state + mempools on a seeded virtual network; same seed => same chain.

## 9. Contract changes (append-only log)

- 2026-12-05 scaffold: initial contracts.
- 2026-12-05 core-state (A1): **Proof of Taste** (SYSTEM.md CHANGE) implemented in core; it supersedes the
  allocation/welcome-bonus/400M-pool parts of sections 6 and 7. Additive contract changes:
  - `types.ts`: new `MiningParams`/`PointParams`, required `ChainParams.mining` (filled by `defaultParams`;
    `mergeParams` merges `mining` and `mining.points`); required `ChainState.validatorPoints`
    (precommit sigs per validator in the current epoch, built by `createState`); `RewardKind` + `'validator'`;
    optional `RewardEntry.points/weightPercent`, `EpochResult.pot/minted/rollover/split` (`PotShare`),
    `EpochRewardInput.validatorPoints/minted`.
  - Semantics: genesis has **no allocations and rewardsPool 0n** (validateGenesis rejects a premine);
    `state.totalSupply` = minted so far (cap stays `TOTAL_SUPPLY`); `state.rewardsPool` = minted, not yet paid
    (epoch pot incl. rollover). Supply invariant: `sum(balance+vesting+staked) + rewardsPool + burned == totalSupply`.
    `ChainInfo.circulating = totalSupply - rewardsPool - burned` stays correct. `SupplyInfo.allocations` is empty.
  - Block `h` mints `blockSubsidy(h)` into the pot at end of block (before case resolution and endEpoch).
    `emissionCapForEpoch(e)` now = subsidies minted by epoch e's blocks. Epoch payout = 45/40/15 split of the pot,
    pro rata to points (`params.mining.points`); unpaid shares and remainders roll over. `EpochResult.cap` = pot,
    `nominalTotal` = sum of shares that had points. Reward entries: `vote` and `correct_dislike` are aggregated
    per address (`postId: null`); spotter/creator entries per post; `validator` per address.
  - Seniority 50 % weight applies to scroller AND creator points (not validators); unregistered recipients count as old.
  - `params.rewards.welcomeBonus` default **0n** (the code path still exists; a bonus would come out of the pot).
  - `applyBlock` now **verifies `lastCommit`** (height-1, blockHash = previous block, signers sorted/unique and in
    the set of height-1, valid precommit sigs, >= quorum; must be null at height 1) because validator rewards are
    paid per included signature. It also verifies evidence (same validator/height/round/type, different hash,
    valid sigs, signer in current set, not recorded before) and checks `proposer` is in the validator set.
  - `stateRoot` excludes `lastBlockHash` (the header that carries the root also determines that hash).
  - `moderation_vote` weight = `min(balance + vesting locked beyond closesHeight, voteWeightCap)`; the balance
    part is locked (vesting entry at `closesHeight + 1`) so tokens cannot be moved to vote twice on one case.
  - Report cases open when distinct reporters **reach** `reportThreshold` (once), not on every later report.
  - `moderation_flag` on a `removed` post -> `POST_HIDDEN`. Post `srv:` mediaRef must equal `contentHash`.
  - `testParams()` moderation quorum lowered to 10 STE (nobody holds 1,000 STE early on a fresh mined chain).
  - New exports: `blockSubsidy`, `mintedThrough`, `maxMintable`, `previewEpochRewards`, `checkLastCommit`,
    `checkEvidence`, `prepareTx`, `normalizedAccount`, `lockedOf`, `lockedAfter`, `canonicalStateForm`,
    `validateValidatorSet`, `MINING_SPLIT_PERCENT`, `HALVING_INTERVAL_BLOCKS`, `BLOCK_SUBSIDY_R0`,
    `validateSignedTxShape`, `validateBlockShape`, `validateParamsShape`, `validateGenesisShape`, `parseVote`,
    `parseCommit`, `parseParams`, `isPlainObject`, `CHAIN_ID_RE`, `MEDIA_REF_RE`, `PARSE_LIMITS`, `idiv`, `isqrt`,
    `compareRewardEntries`. `parseGenesis` is structural only: call `validateGenesis` (or `createState`) after it.
- 2026-12-05 consensus (A2): **engine-side proposal checks.** `ConsensusApp.validateProposalBlock(block)` is now
  DETERMINISTIC only (applyBlock on a copy + header roots); its result may be cached per block hash. The engine itself
  checks: `header.proposer == weightedProposerFor(h, header.round)`, `header.round` (== proposal round for fresh
  proposals, <= polRound for re-proposals), `timeMs > last block`, `prevHash == lastCommit.blockHash`,
  `verifyCommit(block.lastCommit, validatorsAt(h-1))` (null at h=1), every evidence via `verifyEvidence` (height < h,
  <= 100k blocks old, no duplicates, <= 16 per block) and, **only for fresh proposals (polRound -1)**,
  `|timeMs - now()| <= maxClockDriftMs` (re-proposals of a locked/valid block skip the drift check, else liveness can be
  lost after long rounds).
- 2026-12-05 consensus (A2): additive engine API: `EngineConfig.{lastBlockTimeMs?, maxClockDriftMs?, verifySig?}`,
  `ConsensusTimeouts.rebroadcastMs` (default 2000: own proposal/votes of the current and previous round are re-sent
  while undecided; minimal gossip), `syncedTo(height, commit, blockTimeMs?)`, `EngineStatus.pendingEvidence`; new exports
  `weightedProposerFor`, `proposerSchedule` (smooth weighted round robin; equals `proposerFor` for equal powers),
  `oneThirdPlusPower`, `verifyEvidence`, `makeDuplicateVoteEvidence` (canonical vote order), `CONSENSUS_LIMITS`,
  `SigVerifier`. Vote tallies count an equivocator's (at most 2) conflicting votes for each block they name (safe: two
  same-round quorums need > 1/3 equivocators; needed for liveness). Late precommits for the decided block extend the
  commit certificate put into the next block. Future-height messages buffered up to h+64 (4096 msgs), rounds up to
  round+64.
- 2026-12-05 consensus (A2): `src/mempool/` (`Mempool`, re-exported through `src/simulator/index.ts`). It calls
  `checkTx(state, stx, { pendingNonce })` with `pendingNonce = last pending nonce of the sender + 1` (absent when the
  sender has nothing pending), i.e. **A1: expected nonce = `opts.pendingNonce ?? account.nonce`**. Codes
  `DUPLICATE_TX` / `MEMPOOL_FULL` (10k txs, 64 per sender).
- 2026-12-05 consensus (A2): simulator additions: options `silent`, `adapter` ('auto' | 'core' | 'dev-ledger' |
  ChainAdapter), `timeouts`, `syncIntervalMs`, `log`; methods `advance` (= tick), `getCommit`, `setPartition`,
  `setNetwork`, `nodes`, `nodeState`, `nodeBlockHash`, `safetyViolations`, `detectedEvidence`, `networkStats`,
  `stateRoot`, `adapterName`. `ChainAdapter`/`coreChainAdapter`/`devLedgerAdapter`: 'auto' uses A1's state machine
  once `buildGenesis`/`createState`/`stateRoot` stop throwing NotImplementedError, else a small dev ledger (headers,
  signatures, nonces, fees, registration, transfers, evidence; no social rules/rewards/mining). One shared mempool
  (instant tx gossip). Expectations on A1 used by the simulator: `buildBlock` should drop evidence already in
  `state.evidence`; if `applyBlock` checks the proposer rotation it must use `weightedProposerFor(h, header.round)`
  (re-proposed blocks keep their original round and proposer); `state.pendingValidators.effectiveHeight == h` means block h is signed by the new set.
- 2026-12-05 core merger: both core branches merged. The simulator's `ChainAdapter` / `devLedgerAdapter` /
  `coreChainAdapter` / `isCoreChainAvailable` and the `adapter` option / `adapterName` field are **removed**: the
  simulator always runs the real state machine (`buildGenesis`, `createState`, `checkTx`, `buildBlock`, `applyBlock`,
  `stateRoot` from `src/state`), so blocks carry real commit certificates and every block mints the subsidy.
  Simulator genesis = `buildGenesis` with dev keys `${seed}/validator/i`, `${seed}/registrar`, `${seed}/oracle`,
  `${seed}/governance/0..2` (threshold 2), params `mergeParams(testParams(), opts.params)`; zero balances.
  `demoAccounts` are registered in block 1 but hold **0 STE** until they earn rewards (validators, which are
  unregistered and so count as "old", receive their 15 % share immediately available and can fund demo users).
  Integration test: `test/simulator-integration.test.ts` (4 validators, 6 epochs, register/post/vote/report/
  oracle flag/moderation vote/transfer; invariant after every block, identical roots, follower replay, determinism).
- 2026-12-05 node (A3): **RPC implemented** in `packages/core/src/rpc/` (`handler.ts`, `client.ts`, `views.ts`, `feed.ts`):
  `createRpcHandler`, `createRpcClient`, `httpTransport`, `wsTransport` (reconnect with backoff, re-subscribes, subscription ids
  stay stable for the caller), `inProcessTransport` (JSON round trip, async notifications: demo mode = `createSimulator()` +
  `createRpcHandler(sim)` + `inProcessTransport`). Additive: `ste_getFeed` gets `sort: 'mix'` (the app's feed: repeating
  [newest, fresh, top, fresh] where "fresh" = least-voted visible posts in seeded random order, so every new post gets exposure)
  and optional `seed` (`[A-Za-z0-9_-]{1,64}`; the cursor carries it). Cursors: `n:<height>:<postId>` (new), `t:<offset>` (top),
  `m:<offset>:<seed>` (mix); a cursor must match its sort. `AccountView.usage` shows the current epoch's counters. New exports:
  `RpcMethodError`, `CLIENT_ERROR` (-32099, client-side transport failure), `accountViewOf`, `blockSummary`, `chainInfoOf`,
  `epochResultOf`, `postViewOf`, `supplyOf`, `feedPage`, `mixOrder`, `parseFeedCursor`, `visiblePostsOf`, `compareNew`,
  `compareTop`, `FEED_FRESH_VOTES`, `FEED_SEED_RE`. `ste_getRewards` default limit 100 (max 500); `ste_getMempool` limit 1..1000.
- 2026-12-05 node (A3): `packages/node` = `ste-node` (`keygen | init | start | devnet | status`), `npm run devnet` writes
  `.devnet/` (keys 0600, `genesis.json`, `devnet.json` summary with URLs + key paths: **server agent: registrar key =
  `.devnet/keys/registrar.json`, oracle key = `.devnet/keys/oracle.json`**, format `{kind:'ste-ed25519-key', privKey, pubKey,
  address, devOnly:true}`; read with `readKeyFile` from `@ste/node`). Devnet chain id `ste-devnet-1`, 1 s blocks, 300-block
  epochs, moderation quorum 10 STE. Node wire protocol (p2p, JSON over WS, signed handshake domain `STE/p2p/auth/v1`, superseded by v2, see the 2026-12-05 review entry below):
  `hello`/`auth`, then `cons` (ConsensusMessage), `tx` (SignedTx gossip), `status`, `getBlocks`/`blocks` (sync). Storage and
  recovery: see `docs/RUNBOOK.md`.
- 2026-12-05 server (A4): `packages/server` implemented (Fastify 5, zod, helmet, @fastify/cors, @simplewebauthn/server 14,
  sharp, optional @anthropic-ai/sdk). Additive to API.md section 2: `/v1/config` also returns `uploadLimits` {image, video, text}
  and `rulesHash`; the wire `moderation` object is exactly {flagged, score, labels} (the server also stores which provider decided);
  `GET /v1/media/<hash>/meta` adds `posts` (on-chain post ids that reference the file). Status codes used beyond the table:
  401 `UNAUTHORIZED` for an unknown/expired `verificationToken`; 403 `FORBIDDEN` for re-uploading a file removed by a vote, a
  wallet that is already registered, or more than 3 wallet keys requested for one phone. `POST /v1/moderation/reports`
  requires a wallet registered on chain and an existing post (404 otherwise). Signed requests: `Content-Type` is NOT part of
  the signature (the body hash is), `path` includes the query string, method is upper-case. Text uploads are stored with
  CRLF -> LF (hash is of the stored bytes); control and bidi-override characters are rejected. `HASH_MISMATCH` is not used
  (the server re-encodes, so the client never knows the hash in advance; the oracle instead checks every on-chain `post`
  against the stored file's hash/size/type). The oracle needs RPC `ste_chainInfo`, `ste_getAccount`, `ste_getBlock`,
  `ste_getTx`, `ste_getPost`, `ste_listCases`, `ste_submitTx`. Dev mode `ste-server --sim` runs the core simulator in-process
  with the dev registrar/oracle keys and exposes that RPC subset at `POST /rpc` (DEV ONLY). Moderation rules:
  `docs/MODERATION_RULES.md`, SHA-256 `4e3c7046eaf3481b233fc26d16614b5207abd7929d4531109af3f60b7c50d829` (genesis builders
  should put it in `params.moderation.rulesHash`; the server logs a warning when the chain's value differs).
- 2026-12-05 explorer/docs/CI (A8): no core contract changes. `apps/explorer` answers the `ste_*` read methods of
  API.md itself (`src/api/dispatch.ts`, same wire form via `toJson`) on top of `createSimulator` in demo mode, so it
  does not depend on `packages/node`; after the node merge it should switch to the node's RPC handler (the dispatcher
  has no `mix` feed sort). Demo mode uses the SYSTEM.md emission (R0 = 3.168808781 STE, halving every 157,788,000
  blocks, 2 s blocks) via `mergeParams`; **core `defaultParams()` still uses the 4-year interval**, which
  TOKENOMICS.md flags. `docs/RUNBOOK.md` is a superset of the node branch's RUNBOOK (sections 1-5 identical): on merge
  take this version. New: `docs/SECURITY.md`, `docs/ROADMAP.md`, `.github/workflows/{ci,pages}.yml`.
- 2026-12-05 mobile: `apps/mobile` uses one `ChainClient` (`call(method, params)` with wire/JSON results) for both
  backends. It prefers core's `createRpcClient(inProcessTransport(createRpcHandler(sim)))` / `httpTransport(url)` and
  falls back, on `NotImplementedError`, to its own validated local handler (`src/lib/chain/localRpc.ts`, all `ste_*`
  methods except subscribe, feed cursor `o:<n>`) and fetch client. No contract change; DEMO mode = simulator + a mock
  of the REST server (`ServerApi`) in the app. Media stored as files whose SHA-256 is the `contentHash`; text posts
  are JSON "cards" (`{v:1,kind:'ste-card',ka,en,emoji,palette,salt}`, `mediaType: 'text'`, mime `text/plain`).
- 2026-12-05 merge (integration): `createRpcClient().call` now sends `toJson(params)` (the typed params carry TS
  forms, e.g. `ste_submitTx` with a bigint `SignedTx`; before, the in-process and HTTP transports threw "Do not
  know how to serialize a BigInt"). `ste-node devnet` writes `params.moderation.rulesHash` = SHA-256 of
  `docs/MODERATION_RULES.md` (flag `--rules <path>`), so the server's rules match the chain. App: after an upload
  the hash signed into the `post` tx is the server's hash of the stored (re-encoded) bytes, accepted only after the
  app downloads that copy and checks SHA-256, size, type and magic bytes (`verifyStoredUpload`). Whole-system e2e:
  RUNBOOK §12.
- 2026-12-05 review fixes (FIXER, consensus-breaking: new genesis needed). **Blocks**: the header hash covers only the
  header, so every consumer now checks `blockBodyMismatch(block)` (txRoot, evidenceRoot, lastCommitHash) before
  accepting a proposal, a commit or a synced block, and `ChainStore.append` refuses a mismatched body. Evidence must be
  from an earlier height (`a.height < height`) and at most `MAX_EVIDENCE_AGE_BLOCKS` (100,000) old; evidence is keyed by
  (validator, height, round, type). Validator sets: at most `MAX_VALIDATORS` (100), positive integer powers, total
  <= `MAX_TOTAL_VOTING_POWER` (100,000). **Consensus engine**: `handleMessage` returns `MessageVerdict`
  ('ok' | 'ignored' | 'invalid'; the node reports 'invalid' to p2p for banning); future-height messages are buffered only
  after full verification (`CONSENSUS_LIMITS`: 2 heights, proposal round <= 8, 32 commit heights, 4 pending evidence per
  validator); POL prevotes are relayed on rebroadcast (polka relay, liveness after partitions);
  `EngineStatus.bufferedMessages`. **P2P v2** (`STE/p2p/auth/v2`): `hello` carries an ephemeral X25519 key, the signed
  transcript binds both ephemeral keys, HKDF gives per-direction keys, every app frame after auth is a binary
  ChaCha20-Poly1305 frame with a counter nonce; a MAC failure drops the link. Pending (unauthenticated) slots are evicted
  oldest-first, hello deadline 1.5 s, per-IP connect limit (IPv6 per /64). Sync: only the asked peer may answer
  `getBlocks`; peers whose status height is not backed by blocks are distrusted (5 s doubling to 10 min). Devnet dials
  every validator from both ends. **Moderation**: new params `limits.oracleFlagsPerEpoch` (default 500) and
  `moderation.minVoters` (default 3; only voters with weight > 0 count); default `quorumWeight` 30,000 STE. An oracle
  `moderation_flag` on a post with an open REPORT case escalates it (`openedBy` -> 'oracle', post hidden, event
  `case_escalated {caseId, postId, score}`) instead of failing; `CASE_EXISTS` for an open oracle case or a case already
  opened at this height, `CASE_CLOSED` when the last case was kept and oracle-opened (no re-flag loop), `RATE_LIMITED`
  over the per-epoch budget (`EpochUsage.flags`). `Post.reportCount` resets to 0 when a case closes. Epoch rewards of a
  post hidden by an open case are computed as if visible and held in `ModerationCase.escrow: RewardEntry[]`: credited
  when the case keeps the post, returned to `rewardsPool` when it is removed (counted by `supplyInvariant`). New
  governance tx `keys_change` (`KeysChangePayload {chainId, kind:'keys_change', registrars, moderationOracles,
  expiresHeight}`, approvals like `validator_set_change`, expiry window [h, h + maxTxLifetimeBlocks], no duplicate keys)
  replaces `state.registrars` / `state.moderationOracles`; event `keys_changed`. `governanceSigningBytes` accepts both
  payloads. **Rewards**: spotter points only for posts that end in the top 50% of the ranking (`SPOTTER_TOP_PERCENT`)
  and have likes > dislikes, scaled by the voter's hit rate (hits / likes given). **Server**: `STE_TRUST_PROXY_HOPS` /
  `STE_TRUST_PROXY_IPS` replace a blanket X-Forwarded-For trust (`STE_TRUST_PROXY=1` is dev-only); dev mode is opt-in
  (`STE_DEV_MODE=1`, refused with `NODE_ENV=production`); outside dev mode the console SMS provider and generated
  secrets are startup errors; per-IP limits bucket IPv6 by /64; OTP/passkey limits use a fail-closed limiter; a signed
  request whose handler failed before acting (chain down, not registered) may be retried with the same signature;
  MP4 uploads keep only `ftyp/moov/mdat/free/skip/wide` at the top level and blank `udta/meta/uuid` in `moov`/`trak`.
  The oracle keeps `CASE_EXISTS` / `RATE_LIMITED` flags pending and retries them after 60 s. **App**: a post's
  `mediaRef` must equal `'srv:' + contentHash`; device auth fails closed (`lib/wallet/authPolicy.ts`).
