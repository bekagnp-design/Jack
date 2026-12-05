# STE tokenomics: Proof of Taste (v0.1, testnet)

> **მხოლოდ ტესტნეტი / Testnet only.** STE has no value and nothing is sold. A real launch needs legal
> advice (a token can be a security; rewards-for-actions rules differ by country) and an external audit.

**ქართ. მოკლედ.** STE არ იქმნება წინასწარ: გენეზისში ნულოვანი ბალანსებია, გუნდის, ხაზინის ან ეარდროპის
წილი არ არსებობს. ყოველი ბლოკი "მოიპოვებს" ბლოკის ჯილდოს დღის ქვაბში. დღის ბოლოს ქვაბი იყოფა:
45% მომხმარებლებს (შეფასებისთვის), 40% ავტორებს, 15% ვალიდატორებს, თითოეულ ჯგუფში ქულების
პროპორციულად. ბლოკის ჯილდო ნახევრდება ყოველ 4 წელიწადში; ჯამში მოიპოვება ≈ 999,999,999.05 STE,
ზღვარი 1,000,000,000 STE არასოდეს გადაიჭარბება. აპლიკაცია აჩვენებს ქულებს და სავარაუდო STE-ს
("დღეს 1 ქულა ≈ X STE, საბოლოო დღის ბოლოს"), არა ფიქსირებულ "+1 STE"-ს.

Binding spec: [SYSTEM.md](SYSTEM.md), section "CHANGE 5 Dec 2026: Proof of Taste mining". This page
describes what `packages/core` implements (`src/rewards`, `src/state`, `src/genesis`).

## 1. Supply

| | value |
|---|---|
| Hard cap | `TOTAL_SUPPLY` = 1,000,000,000 STE (1 STE = 10^9 base units) |
| Genesis | **zero** balances, `allocations: []`, `rewardsPool: 0` (validateGenesis rejects any premine) |
| Block subsidy R0 | `7_922_021_953` base units ≈ 7.922 STE = floor(500,000,000 STE / 63,115,200) |
| Halving | every `63_115_200` blocks (4 × 365.25 days of 2 s blocks), integer right shift |
| Subsidy reaches 0 | after 33 halvings (≈ 132 years) |
| Mined in 4 / 8 years | 499,999,999.97 / 749,999,999.92 STE |
| Mined in 100 years (25 halvings) | 999,999,969.58 STE (99.999997 %) |
| Ever mined (`maxMintable`) | **999,999,999.0523584 STE** < cap (rounding, like Bitcoin's 21M) |
| Day 1 emission (43,200 blocks) | 342,231.348 STE |

All of these are chain params (`params.mining`), so tests and devnets use tiny epochs and halving intervals.
`validateGenesis` refuses params whose `maxMintable` exceeds `TOTAL_SUPPLY`, and the state machine clamps
the subsidy at the cap anyway.

Transfer fees (0.01 STE) are **burned**, so circulating supply is always below the mined total.

### Invariant (checked after every block in `applyBlock` and in every test block)

```
sum(balance + vesting + staked over all accounts) + rewardsPool + burned == state.totalSupply
state.totalSupply == mintedThrough(height) <= TOTAL_SUPPLY,   rewardsPool >= 0
```

`state.totalSupply` is the amount minted so far; `state.rewardsPool` is minted but not yet distributed
(the current epoch's pot including rollover).

## 2. The daily pot

Block `h` mints `blockSubsidy(h)` into `rewardsPool`. At the end of every epoch (1 day = 43,200 blocks) the
whole pool is the epoch's **pot**:

| share | % | points |
|---|---|---|
| scrollers (curators) | 45 | each vote on a post that is visible at epoch end: **1**; early spotter (liked among the first 100 voters) of a post that ends rank ≤ 100 / ≤ 10 / #1: **20 / 200 / 1,000** (highest tier only); dislike on a post in the bottom 20 % of the ranking: **5** |
| creators | 40 | **2** per like received; post rank ≤ 10: **+500**, #1: **+5,000** (highest only); hidden/removed posts earn 0 |
| validators | 15 | **1** per precommit signature included in the epoch's blocks (`block.lastCommit`, verified by the state machine) |

`share = floor(pot × percent / 100)`; each entry gets `floor(share × weightedPoints / totalWeightedPoints)`.
A share with no points (e.g. no posts that day) pays nothing and **rolls over**; every integer-division
remainder rolls over too. Nothing is lost and nothing extra is minted: `rollover = pot − paidTotal` stays in
`rewardsPool` and the next epoch's pot is `rollover + that epoch's subsidies`.

Ranking: posts created in the epoch, visible at its end, with at least `minVotesToRank` votes, ordered by the
Wilson score lower bound (z = 1.96, integer ppm via bigint fixed point and integer sqrt), then likes − dislikes,
then height, then postId. Votes are only accepted on posts of the current epoch, max 500 counted votes per
account per day (rate limit).

## 3. Seniority (anti-bot)

- One account per phone (registrar attestation on chain; a `phoneHash` can register once, ever).
- **No welcome bonus** (`rewards.welcomeBonus = 0`).
- Accounts younger than 7 days: scroller and creator points count **50 %** (`weightPercent` on each reward entry).
  Validator points always count 100 %.
- Accounts younger than 30 days: rewards **vest for 7 days** (vesting entries, released lazily into the balance).

## 4. Moderation voting weight

`weight = min(available balance + vesting locked beyond the case close, 10,000 STE)`. The balance part used
as weight is **locked until the case closes** (a vesting entry at `closesHeight + 1`), so the same tokens
cannot be moved to a second account to vote twice on the same case. Voters on the winning side get nothing
extra in v0.1 (no bribery market).

## 5. Where it lives in code

| what | function |
|---|---|
| subsidy, cumulative mint, ever mintable, epoch emission | `blockSubsidy`, `mintedThrough`, `maxMintable`, `emissionCapForEpoch` |
| ranking | `wilsonLowerBoundPpm`, `rankPosts` |
| payout (pure) | `computeEpochRewards` → `EpochResult` with `pot`, `minted`, `rollover`, `split` |
| payout (state) | `endEpoch` (called by `applyBlock` at the epoch's last block) |
| live estimate for the app | `previewEpochRewards(state)`: "today 1 point ≈ `split.X.share / split.X.weightedPoints × 100`" |
| invariant | `supplyInvariant(state)` |

## 6. Superseded (kept only for wire compatibility)

The pre-CHANGE model (40 % rewards pool, team/treasury/liquidity/partner allocations, 1,000 STE welcome bonus,
fixed STE amounts per action, 200M year-1 emission budget) is **not** used by the state machine.
`ALLOCATION_PERCENT`, `params.rewards.{vote,spotter*,correctDislike,creator*,year1EmissionBudget}` and
`GenesisConfig.allocations` remain in the types so older code compiles; genesis must have no allocations.
