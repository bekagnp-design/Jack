# STE tokenomics: Proof of Taste (v0.1, testnet)

> **მხოლოდ ტესტნეტი / Testnet only.** STE has no value and nothing is sold. A real launch needs legal
> advice (a token can be a security; rules on rewards for user actions differ by country) and an external audit.

**ქართულად მოკლედ.** STE წინასწარ არ იქმნება. გენეზისში ყველა ბალანსი ნულია, და გუნდს, ხაზინას თუ
ეარდროპს წილი არ აქვს. ყოველი ბლოკი "მოიპოვებს" ბლოკის ჯილდოს (3.1688 STE) დღის ქვაბში. დღის ბოლოს ქვაბი
ასე იყოფა: 45% მომხმარებლებს (გემოვნებისთვის), 40% ავტორებს, 15% ვალიდატორებს. თითოეული ჯგუფის შიგნით
წილი ქულების პროპორციულად ნაწილდება. ბლოკის ჯილდო ყოველ **10 წელიწადში ნახევრდება**: პირველ 10 წელში
მოიპოვება 500 მილიონი STE, 100 წელში კი ≈ 99.9%. ჯამში მოიპოვება ≈ 999,999,997.19 STE, ამიტომ
1,000,000,000 STE-ის ზღვარი არასოდეს გადაიჭარბება. გადარიცხვის საკომისიო (0.01 STE) იწვება. ახალი ანგარიშები
პირველ 7 დღეს ქულების 50%-ს იღებენ, 30 დღემდე კი მათი ჯილდოები 7 დღით იბლოკება. ერთ ტელეფონზე მხოლოდ ერთი
ანგარიშია. აპლიკაცია ქულებს და სავარაუდო STE-ს აჩვენებს ("დღეს 1 ქულა ≈ X STE, საბოლოო დღის ბოლოს"), და
არა ფიქსირებულ "+1 STE"-ს.

The binding spec is [SYSTEM.md](SYSTEM.md), section "CHANGE 5 Dec 2026: Proof of Taste mining", which includes
the founder's change from a 4-year to a **10-year halving**. The tables on this page come from
`npm run tokenomics -w @ste/explorer` (`apps/explorer/scripts/tokenomics-tables.ts`). That script uses the same
bigint math as core's `mintedThrough`, and `apps/explorer/test/emission.test.ts` checks that both give the same
numbers.

> **Implementation status (5 Dec 2026).** The SYSTEM.md values are `blockSubsidy = 3_168_808_781`
> and `halvingIntervalBlocks = 157_788_000`. `defaultParams()` in `packages/core/src/genesis/params.ts`
> **still holds the older 4-year values** (`7_922_021_953` / `63_115_200`), and the core owner must update
> it. A genesis built with the SYSTEM.md values already passes `validateGenesis`; there is a test for this.
> The explorer's demo chain uses the SYSTEM.md values. Every number below is the SYSTEM.md (10-year) schedule.

## 1. Supply and allocation

| | value |
|---|---|
| Hard cap | `TOTAL_SUPPLY` = **1,000,000,000 STE** (1 STE = 10^9 base units, all amounts are bigint) |
| Ever minted (`maxMintable`) | **999,999,997.19046 STE** (99.9999997 % of the cap; the integer halving rounds down, like Bitcoin's 21M) |
| Genesis balances | **zero**: `allocations: []`, `rewardsPool: 0`. `validateGenesis` rejects any premine |
| Block time | 2 s → 43,200 blocks per day, 15,778,800 blocks per 365.25-day year |
| Block subsidy R0 | **3.168808781 STE** = floor(500,000,000 STE / 157,788,000 blocks) |
| Halving | every **157,788,000 blocks (10 years)**, by integer right shift |
| Subsidy reaches 0 | after 32 halvings (≈ 320 years; the last centuries are dust) |
| Day-1 emission | 136,892.53 STE |
| Transfer fee | 0.01 STE per transfer, **burned** |

### Allocation (100 % mined, no premine)

| Bucket | % | STE at genesis | How it is created |
|---|---:|---:|---|
| Proof of Taste mining (scrollers 45 / creators 40 / validators 15, every day) | **100 %** | 0 | minted block by block into the daily pot |
| Team / founders | 0 % | 0 | none: the team earns like everyone else (and validators earn their 15 % share) |
| Investors / private sale | 0 % | 0 | none: nothing is sold |
| Treasury / ecosystem | 0 % | 0 | none in v0.1 (a treasury would require a governance change and new SYSTEM.md decision) |
| Liquidity / exchanges | 0 % | 0 | none: testnet only |
| Airdrops / welcome bonus | 0 % | 0 | none: `rewards.welcomeBonus = 0` |

The older allocation model (40 % rewards pool, 15 % team, and so on) is superseded. Its fields
(`ALLOCATION_PERCENT`, `GenesisConfig.allocations`, `params.rewards.*` STE amounts) are only kept so older
code still compiles. `SupplyInfo.allocations` is always `[]`.

### Invariant (checked after every block, in core tests and in the explorer's demo tests)

```
sum(balance + vesting + staked over all accounts) + rewardsPool + burned == state.totalSupply
state.totalSupply == mintedThrough(height) <= TOTAL_SUPPLY,   rewardsPool >= 0
circulating = totalSupply − rewardsPool − burned
```

`state.totalSupply` is everything minted so far. `state.rewardsPool` is what has been minted but not yet paid
out: the current day's pot plus any rollover. The explorer's home and supply pages show the cap, the amount
mined, the amount still to mine, today's pot, the amount burned and the circulating supply from exactly these fields.

## 2. Emission schedule (halving every 10 years)

All amounts are in STE. Values are rounded down to whole STE; for example, year 1 is 49,999,999.97.

| Year | Block subsidy (STE) | Per day (STE) | Mined that year (STE) | Mined total (STE) | % of 1B cap |
|---:|---:|---:|---:|---:|---:|
| 1 | 3.1688 | 136,892 | 49,999,999 | 49,999,999 | 4.999% |
| 2 | 3.1688 | 136,892 | 49,999,999 | 99,999,999 | 9.999% |
| 3 | 3.1688 | 136,892 | 49,999,999 | 149,999,999 | 14.999% |
| 4 | 3.1688 | 136,892 | 49,999,999 | 199,999,999 | 19.999% |
| 5 | 3.1688 | 136,892 | 49,999,999 | 249,999,999 | 24.999% |
| 6 | 3.1688 | 136,892 | 49,999,999 | 299,999,999 | 29.999% |
| 7 | 3.1688 | 136,892 | 49,999,999 | 349,999,999 | 34.999% |
| 8 | 3.1688 | 136,892 | 49,999,999 | 399,999,999 | 39.999% |
| 9 | 3.1688 | 136,892 | 49,999,999 | 449,999,999 | 44.999% |
| 10 | 3.1688 | 136,892 | 49,999,999 | 499,999,999 | 49.999% |
| 11 | 1.5844 | 68,446 | 24,999,999 | 524,999,999 | 52.499% |
| 12 | 1.5844 | 68,446 | 24,999,999 | 549,999,999 | 54.999% |
| 13 | 1.5844 | 68,446 | 24,999,999 | 574,999,999 | 57.499% |
| 14 | 1.5844 | 68,446 | 24,999,999 | 599,999,999 | 59.999% |
| 15 | 1.5844 | 68,446 | 24,999,999 | 624,999,999 | 62.499% |
| 16 | 1.5844 | 68,446 | 24,999,999 | 649,999,999 | 64.999% |
| 17 | 1.5844 | 68,446 | 24,999,999 | 674,999,999 | 67.499% |
| 18 | 1.5844 | 68,446 | 24,999,999 | 699,999,999 | 69.999% |
| 19 | 1.5844 | 68,446 | 24,999,999 | 724,999,999 | 72.499% |
| 20 | 1.5844 | 68,446 | 24,999,999 | 749,999,999 | 74.999% |
| 21–30 (each) | 0.7922 | 34,223 | 12,499,999 | 874,999,999 after year 30 | 87.499% |
| 40 | 0.3961 | 17,111 | 6,249,999 | 937,499,999 | 93.749% |
| 50 | 0.1980 | 8,555 | 3,124,999 | 968,749,999 | 96.874% |
| 60 | 0.0990 | 4,277 | 1,562,499 | 984,374,999 | 98.437% |
| 70 | 0.0495 | 2,138 | 781,249 | 992,187,499 | 99.218% |
| 80 | 0.0247 | 1,069 | 390,624 | 996,093,749 | 99.609% |
| 90 | 0.0123 | 534 | 195,312 | 998,046,874 | 99.804% |
| 100 | 0.0061 | 267 | 97,656 | 999,023,436 | **99.902%** |

The same numbers grouped by halving era:

| Era | Years | Subsidy / block | Per day | Mined in era | Total after era |
|---:|---|---:|---:|---:|---:|
| 1 | 0–10 | 3.168808781 | 136,892 | 499,999,999 | 499,999,999 (49.9999%) |
| 2 | 10–20 | 1.584404390 | 68,446 | 249,999,999 | 749,999,999 (74.9999%) |
| 3 | 20–30 | 0.792202195 | 34,223 | 124,999,999 | 874,999,999 (87.4999%) |
| 4 | 30–40 | 0.396101097 | 17,111 | 62,499,999 | 937,499,999 (93.7499%) |
| 5 | 40–50 | 0.198050548 | 8,555 | 31,249,999 | 968,749,999 (96.8749%) |
| 6 | 50–60 | 0.099025274 | 4,277 | 15,624,999 | 984,374,999 (98.4374%) |
| 7 | 60–70 | 0.049512637 | 2,138 | 7,812,499 | 992,187,499 (99.2187%) |
| 8 | 70–80 | 0.024756318 | 1,069 | 3,906,249 | 996,093,749 (99.6093%) |
| 9 | 80–90 | 0.012378159 | 534 | 1,953,124 | 998,046,874 (99.8046%) |
| 10 | 90–100 | 0.006189079 | 267 | 976,562 | 999,023,436 (99.9023%) |
| 11–32 | 100–320 | → 0 | | 976,561 in total | 999,999,997.19 (99.9999997%) |

All of these are chain parameters (`params.mining`). Tests and devnets use tiny epochs and halving intervals.
`validateGenesis` refuses params whose `maxMintable` is above `TOTAL_SUPPLY`, and the state machine also clamps
the subsidy at the cap. The explorer's **Supply** page computes this table and the cumulative chart from the
live chain's own params.

## 3. The daily pot and the reward table

Block `h` mints `blockSubsidy(h)` into `rewardsPool`. At the end of every epoch (1 day = 43,200 blocks), the
whole pool becomes that day's **pot**:

| Share | % of pot | Who | Points (`params.mining.points`) |
|---|---:|---|---|
| Scrollers (curators) | **45** | registered users who vote | each counted vote (max 500 a day): **1**. Early spotter (liked a post as one of its first 100 voters) when the post ends rank ≤ 100 / ≤ 10 / #1: **+20 / +200 / +1,000** (highest tier only). Dislike on a post that ends in the bottom 20 %: **+5** |
| Creators | **40** | registered authors | **2** per like received; post rank ≤ 10: **+500**, #1: **+5,000** (highest only); hidden or removed posts earn **0** |
| Validators | **15** | the permissioned validator set | **1** per precommit signature included in that day's blocks (`block.lastCommit`, verified by the state machine) |

- `share = floor(pot × percent / 100)`, and each entry gets `floor(share × weightedPoints / totalWeightedPoints)`.
  A full-weight point counts 100 and a young account's point counts 50.
- If a share has no points that day (for example, no posts), it pays nothing and **rolls over**. Every remainder
  from integer division rolls over too. Nothing is lost and nothing extra is minted:
  `rollover = pot − paidTotal`, and the next day's pot is `rollover + that day's subsidies`.
- Ranking: posts created that day, visible at its end, with at least `minVotesToRank` votes. They are ordered by
  the Wilson score lower bound (z = 1.96, integer ppm using bigint fixed point), then likes − dislikes, then
  height, then postId. Votes are only accepted on posts from the current day.
- The app shows **points** and an **estimate**: "today 1 point ≈ X STE, final at the end of the day"
  (`previewEpochRewards`). It never shows a fixed "+1 STE". The explorer's epoch page shows the real value after
  the day ends ("1 point ≈ …" for each share).

### Worked examples (day 1, so pot = 136,892.53 STE)

The split is scrollers 61,601.64, creators 54,757.01 and validators 20,533.88 STE. The activity levels below are
**assumptions** chosen to show the arithmetic. They are not forecasts.

| Assumption for the day | Result |
|---|---|
| Scrollers earn 2,000,000 full-weight points in total | 1 scroller point ≈ **0.0308 STE** |
| Creators earn 1,500,000 full-weight points in total | 1 creator point ≈ **0.0365 STE** |
| 4 validators all sign every block (4 × 43,200 = 172,800 points) | 1 validator point ≈ **0.1188 STE** |
| Ana: 300 counted votes + early spotter of a top-10 post (200) = 500 points | ≈ **15.40 STE** |
| Ana's account is 3 days old (50 % weight) | ≈ **7.70 STE**, vesting for 7 days |
| Giorgi's video ends #1 with 1,000 likes: 2,000 + 5,000 = 7,000 creator points | ≈ **255.53 STE** |
| A validator that signed all 43,200 blocks | ≈ **5,133.47 STE** for the day (15 % ÷ 4) |
| Nobody posted that day | the creators' 40 % (54,757 STE) rolls over to the next day's pot |

Everyone shares the same daily emission, so the more people earn points, the less each point is worth. That
is the design: the emission does not grow with the number of bots.

## 4. Sybil resistance and seniority

| Rule | Value | Where enforced |
|---|---|---|
| One account per phone | registrar attestation over `{pubKey, phoneHash, height}`; a `phoneHash` can register **once, ever** (`PHONE_ALREADY_USED`) | state machine (`register` tx) |
| Phone privacy | `phoneHash = HMAC-SHA256(server pepper, E.164 phone)`; the number never goes on chain | server/registrar |
| Passkey | WebAuthn passkey bound at registration (sign-in and recovery), wallet key generated on the device | app + server |
| No welcome bonus | `rewards.welcomeBonus = 0` (so a new account is worth nothing until it earns) | params |
| Young accounts earn half | accounts younger than **7 days**: scroller **and** creator points count **50 %** (`weightPercent` on each entry); validator points always 100 % | `computeEpochRewards` |
| Young accounts' rewards vest | accounts younger than **30 days**: rewards vest for **7 days** (vesting entries, released lazily) | `endEpoch` |
| Rate limits (fee-free social txs) | per account per day: 500 votes, 20 posts, 20 reports, 100 moderation votes | state machine |
| Unregistered accounts | can only receive and transfer (no votes, posts or reports, so they earn no social points) | state machine |
| Moderation vote weight | `min(available + vesting locked past the case close, 10,000 STE)`; the balance part is **locked until the case closes**, so the same tokens cannot vote twice through a second account | state machine |
| Moderation payouts | voters on the winning side get **nothing extra** in v0.1 (no bribery market) | design |

What this does **not** stop: someone who controls many real phone numbers (SIM farms) can still create many
accounts. The 50 % weight, the vesting and the rate limits make this slower and less profitable, but do not
make it impossible. See [SECURITY.md](SECURITY.md) §3 for the threat and the planned mitigations (registrar
risk scoring, reputation-weighted points, stake-to-earn).

## 5. Fees and burn

- `transfer` pays exactly `params.transferFee` = **0.01 STE**, and the fee is **burned** (`state.burned += fee`).
  It is not paid to validators, so validator income comes only from the 15 % share.
- `post`, `vote`, `report` and `moderation_vote` are **fee-free** but rate-limited. Oracle and governance
  transactions are fee-free too.
- Burning makes circulating supply ≤ minted supply. Over a long time, burned fees can exceed the shrinking block
  subsidy, so the circulating supply can go down.

## 6. Where it lives in code

| what | function |
|---|---|
| subsidy, cumulative mint, ever mintable, epoch emission | `blockSubsidy`, `mintedThrough`, `maxMintable`, `emissionCapForEpoch` (core `src/rewards`) |
| ranking | `wilsonLowerBoundPpm`, `rankPosts` |
| payout (pure) | `computeEpochRewards` → `EpochResult` with `pot`, `minted`, `rollover`, `split` |
| payout (state) | `endEpoch` (called by `applyBlock` at the day's last block) |
| live estimate for the app | `previewEpochRewards(state)`: "today 1 point ≈ `split.X.share / (split.X.weightedPoints / 100)`" |
| invariant | `supplyInvariant(state)` |
| explorer display math | `apps/explorer/src/emission.ts` (same closed form, tested against core) |
| tables on this page | `npm run tokenomics -w @ste/explorer` |

## 7. Superseded (kept only for wire compatibility)

The pre-CHANGE model is **not** used by the state machine. It had a 40 % rewards pool,
team/treasury/liquidity/partner allocations, a 1,000 STE welcome bonus, fixed STE amounts per action, a 200M
year-1 emission budget and a 4-year halving.
