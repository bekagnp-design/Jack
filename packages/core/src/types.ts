// FROZEN CONTRACT (scaffold). The shared data model of Scroll to Earn.
//
// Rules for everyone:
// - Changes are ADDITIVE ONLY (new optional fields, new union members) and must be
//   recorded in docs/ARCHITECTURE.md "Contract changes". Never rename or remove.
// - All token amounts are `bigint` base units (1 STE = 10^9). Never `number` for money.
// - Heights, rounds, nonces, counts, percents and epoch numbers are `number` but MUST be
//   non-negative safe integers (Number.isSafeInteger). No floating point anywhere in state.
// - Keys, hashes and signatures are lowercase hex strings (no 0x). Addresses are bech32m `ste1...`.
// - Data types contain no `undefined` values: optional fields are ABSENT, not undefined
//   (the canonical encoder skips undefined object values, so both hash the same).

import type { MEDIA_TYPES, POST_CATEGORIES, REPORT_REASONS } from './constants.js';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

/** Lowercase hex string (no 0x prefix). */
export type Hex = string;
/** 32-byte SHA-256 digest as 64 lowercase hex chars. */
export type Hash = Hex;
/** 32-byte Ed25519 public key as 64 lowercase hex chars. */
export type PubKeyHex = Hex;
/** 64-byte Ed25519 signature as 128 lowercase hex chars. */
export type SignatureHex = Hex;
/** bech32m address `ste1...` = bech32m('ste', sha256(domain(addr) || pubkey)[0..20]). */
export type Address = string;
/** Token amount in base units (1 STE = 10^9 base units). */
export type Amount = bigint;
/** Block height. 0 = genesis state (no block). First block is height 1. */
export type Height = number;
/** Epoch index. Epoch e covers heights [e*L + 1, (e+1)*L] where L = params.epochLengthBlocks. */
export type Epoch = number;

export interface KeyPair {
  /** 32-byte Ed25519 secret key. NEVER log, persist unencrypted, or send. */
  privKey: Uint8Array;
  /** 32-byte Ed25519 public key. */
  pubKey: Uint8Array;
}

export type PostCategory = (typeof POST_CATEGORIES)[number];
export type MediaType = (typeof MEDIA_TYPES)[number];
export type ReportReason = (typeof REPORT_REASONS)[number];

// ---------------------------------------------------------------------------
// Chain parameters & genesis
// ---------------------------------------------------------------------------

export interface RateLimits {
  /** per registered account per epoch */
  votesPerEpoch: number; // 500
  postsPerEpoch: number; // 20
  reportsPerEpoch: number; // 20
  moderationVotesPerEpoch: number; // 100
  /** per moderation-oracle key per epoch (added Dec 2026: a leaked oracle key cannot hide everything) */
  oracleFlagsPerEpoch: number; // 500
}

export interface RewardParams {
  /** paid to a voter for each counted vote */
  vote: Amount; // 1 STE
  /** early spotter (liked, among first `spotterWindow` voters) if post ends top 100 / top 10 / #1. Highest tier only. */
  spotterTop100: Amount; // 20 STE
  spotterTop10: Amount; // 200 STE
  spotterTop1: Amount; // 1,000 STE
  /** a dislike on a post that ends in the bottom `bottomPercent`% */
  correctDislike: Amount; // 5 STE
  /** creator, per like on a visible post */
  creatorPerLike: Amount; // 2 STE
  /** creator bonus, highest tier only */
  creatorTop10: Amount; // 500 STE
  creatorTop1: Amount; // 5,000 STE
  /** welcome bonus at registration (from the rewards pool, vests `welcomeVestEpochs`) */
  welcomeBonus: Amount; // 1,000 STE
  /** how many first voters of a post count as early spotters */
  spotterWindow: number; // 100
  /** size of the "bottom" group for correct dislikes, in percent of ranked posts */
  bottomPercent: number; // 20
  /** how many posts are ranked "top" for spotter rewards */
  topN: number; // 100
  /** min likes+dislikes for a post to be ranked at all */
  minVotesToRank: number; // 1
  /** year-1 emission budget; halves every year. Daily cap = budget(year) / epochsPerYear. */
  year1EmissionBudget: Amount; // 200,000,000 STE
}

export interface SeniorityParams {
  /** accounts younger than this many epochs get their rewards vested */
  vestIfYoungerThanEpochs: number; // 30
  /** vesting length for rewards of young accounts, in epochs */
  rewardVestEpochs: number; // 7
  /** vesting length of the welcome bonus, in epochs */
  welcomeVestEpochs: number; // 7
  /** accounts younger than this many epochs earn at `youngWeightPercent` */
  youngAccountEpochs: number; // 7
  youngWeightPercent: number; // 50
}

export interface ModerationParams {
  /** community vote length in blocks (24 h = epochLengthBlocks by default) */
  votingPeriodBlocks: number;
  /** distinct reporters that open a case (reports-opened cases do NOT hide the post) */
  reportThreshold: number; // 5
  /** min total vote weight for a "remove" outcome; below quorum the post is kept (>= 3x voteWeightCap) */
  quorumWeight: Amount; // 30,000 STE
  /**
   * min DISTINCT voters for a "remove" outcome (added Dec 2026): one holder at the weight cap
   * can never remove a post alone
   */
  minVoters: number; // 3
  /** per-voter weight cap (weight = min(available + vesting, cap)) */
  voteWeightCap: Amount; // 10,000 STE
  /** SHA-256 of the published moderation rules text (docs/MODERATION_RULES.md), hex */
  rulesHash: Hash;
}

/**
 * "Proof of Taste" mining (docs/SYSTEM.md CHANGE 5 Dec 2026, supersedes the genesis allocation,
 * welcome bonus, fixed per-action STE amounts and the 400M-pool emission).
 * Points are plain integers; the epoch pot is split by `*Percent` and each share is paid
 * pro rata to (points x seniority weight).
 */
export interface PointParams {
  /** scroller: each counted vote */
  vote: number; // 1
  /** scroller: early spotter (liked among first `rewards.spotterWindow` voters), highest tier only */
  spotterTop100: number; // 20
  spotterTop10: number; // 200
  spotterTop1: number; // 1,000
  /** scroller: dislike on a post that ends in the bottom `rewards.bottomPercent`% */
  correctDislike: number; // 5
  /** creator: per like received on a visible post */
  creatorPerLike: number; // 2
  /** creator: post rank <= 10 / rank 1 (highest only) */
  creatorTop10: number; // 500
  creatorTop1: number; // 5,000
  /** validator: per precommit signature included in the epoch's commit certificates */
  validatorPerSig: number; // 1
}

export interface MiningParams {
  /** subsidy of every block before any halving, base units. R0 = floor(500M STE / 63,115,200) */
  blockSubsidy: Amount; // 7_922_021_953n
  /** subsidy halves (integer right shift) every this many blocks: 4 years of 2 s blocks */
  halvingIntervalBlocks: number; // 63_115_200
  /** daily pot split; must sum to 100 */
  scrollersPercent: number; // 45
  creatorsPercent: number; // 40
  validatorsPercent: number; // 15
  points: PointParams;
}

export interface ChainParams {
  /** target block time (proposer timestamps are validated against it, state never reads a clock) */
  blockTimeMs: number; // 2000
  /** blocks per epoch (1 day at 2 s = 43,200). Tests use small values. */
  epochLengthBlocks: number;
  /** epochs per emission year (halving period) */
  epochsPerYear: number; // 365
  /** flat fee for `transfer`, BURNED */
  transferFee: Amount; // 0.01 STE
  /** a tx is valid only while height <= tx.expiry and tx.expiry <= height + maxTxLifetimeBlocks */
  maxTxLifetimeBlocks: number; // 600
  /** canonical-encoded SignedTx size limit */
  maxTxBytes: number; // 4096
  maxBlockTxs: number; // 2000
  /** max media file size accepted in a `post` tx */
  maxMediaBytes: number; // 50 MiB
  /** registrar attestation is valid for this many blocks after its `height` */
  attestationTtlBlocks: number; // 300
  /** max allowed proposer clock skew vs. local clock (consensus-level check, not state) */
  maxClockDriftMs: number; // 10,000
  /** staking designed in but OFF in v0.1: stake/unstake txs are rejected while false */
  stakingEnabled: boolean;
  /** how many EpochResults the state keeps (older ones are pruned) */
  epochResultsKept: number; // 30
  limits: RateLimits;
  rewards: RewardParams;
  seniority: SeniorityParams;
  moderation: ModerationParams;
  /** Proof of Taste mining (added 2026-12-05, see ARCHITECTURE.md section 9) */
  mining: MiningParams;
}

/** Deep-partial overrides for params (simulator / tests). */
export type ChainParamsOverrides = {
  [K in keyof ChainParams]?: ChainParams[K] extends object
    ? ChainParams[K] extends bigint
      ? ChainParams[K]
      : Partial<ChainParams[K]>
    : ChainParams[K];
};

export interface ValidatorInfo {
  address: Address;
  pubKey: PubKeyHex;
  /** voting power; 1 for every validator in v0.1 */
  power: number;
  /** display name, <= 64 UTF-8 bytes */
  name: string;
}

export interface GovernanceConfig {
  /** governance multisig members (Ed25519 pubkeys) */
  members: PubKeyHex[];
  /** approvals needed (k of n) */
  threshold: number;
}

export type AllocationLabel =
  | 'rewards_pool'
  | 'team'
  | 'validators_ecosystem'
  | 'liquidity'
  | 'treasury_community'
  | 'partners_airdrops';

export interface GenesisAllocation {
  label: AllocationLabel;
  address: Address;
  /** immediately available part */
  amount: Amount;
  /** locked parts (e.g. team: 1-year cliff then monthly over 4 years) */
  vesting: Vesting[];
}

export interface GenesisConfig {
  chainId: string;
  /** ms since Unix epoch; block 1 time must be > this */
  genesisTimeMs: number;
  params: ChainParams;
  validators: ValidatorInfo[];
  /** registrar Ed25519 pubkeys allowed to sign registration attestations */
  registrars: PubKeyHex[];
  /** moderation-oracle pubkeys allowed to send `moderation_flag` */
  moderationOracles: PubKeyHex[];
  governance: GovernanceConfig;
  /**
   * Proof of Taste (100% mined, no premine): MUST be empty. Kept for wire compatibility.
   */
  allocations: GenesisAllocation[];
  /** Proof of Taste: MUST be 0n (everything is mined block by block). */
  rewardsPool: Amount;
}

// ---------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------

export interface Vesting {
  amount: Amount;
  /** funds become available once state.height >= unlockHeight */
  unlockHeight: Height;
}

export interface EpochUsage {
  epoch: Epoch;
  votes: number;
  posts: number;
  reports: number;
  moderationVotes: number;
  /** moderation_flag txs sent (oracle keys only) */
  flags: number;
}

export interface Account {
  address: Address;
  /** known after the account's first signed tx (or registration); null for receive-only accounts */
  pubKey: PubKeyHex | null;
  /** available balance */
  balance: Amount;
  /**
   * Locked amounts sorted by unlockHeight asc, one entry per unlockHeight (merged).
   * Release is LAZY: the state machine moves entries with unlockHeight <= height into
   * `balance` whenever it touches the account; read APIs show the normalized view.
   */
  vesting: Vesting[];
  /** next expected tx nonce (starts at 0) */
  nonce: number;
  registered: boolean;
  /** height of the `register` tx, null if not registered */
  joinedHeight: Height | null;
  /** v0.1 rule: +1 per spotter reward earned, -10 per removed post as author (may go negative) */
  reputation: number;
  /** staked amount (always 0n while params.stakingEnabled is false) */
  staked: Amount;
  /** rate-limit counters for the current epoch (reset when epoch differs) */
  usage: EpochUsage;
}

// ---------------------------------------------------------------------------
// Transactions
// ---------------------------------------------------------------------------

export interface TxCommon {
  chainId: string;
  /** sender; must equal addressFromPubKey(SignedTx.pubKey) */
  from: Address;
  /** must equal the sender account's nonce */
  nonce: number;
  /** transfer: exactly params.transferFee (burned). every other kind: 0n */
  fee: Amount;
  /** last height at which the tx may be included */
  expiry: Height;
}

export interface TransferTx extends TxCommon {
  type: 'transfer';
  to: Address;
  /** > 0 */
  amount: Amount;
  /** optional, <= 140 UTF-8 bytes */
  memo?: string;
}

/** Signed by a registrar over attestationSigningBytes({chainId, pubKey, phoneHash, height, registrar}). */
export interface RegistrationAttestation {
  chainId: string;
  /** the wallet pubkey being registered (== SignedTx.pubKey of the register tx) */
  pubKey: PubKeyHex;
  /** HMAC-SHA256(registrar pepper, E.164 phone) — the raw phone never goes on chain */
  phoneHash: Hash;
  /** chain height when the registrar signed; valid for params.attestationTtlBlocks */
  height: Height;
  /** registrar pubkey (must be in genesis.registrars) */
  registrar: PubKeyHex;
  sig: SignatureHex;
}

/** Fee-free. Sent by the new account itself. One phoneHash once ever. Pays the welcome bonus. */
export interface RegisterTx extends TxCommon {
  type: 'register';
  attestation: RegistrationAttestation;
}

/** Fee-free, rate-limited. postId = txId of this tx. */
export interface PostTx extends TxCommon {
  type: 'post';
  /** SHA-256 of the stored file bytes (after server re-encode) */
  contentHash: Hash;
  /** where the file lives: `srv:<contentHash>` (our server) or `ipfs:<cid>` later; ASCII <= 128 */
  mediaRef: string;
  mediaType: MediaType;
  category: PostCategory;
  /** file size in bytes, 1..params.maxMediaBytes */
  size: number;
}

/** Fee-free, rate-limited. One vote per account per post, final. Only on posts of the current epoch. */
export interface VoteTx extends TxCommon {
  type: 'vote';
  postId: Hash;
  dir: 1 | -1;
}

/** Fee-free, rate-limited. One report per account per post. */
export interface ReportTx extends TxCommon {
  type: 'report';
  postId: Hash;
  reason: ReportReason;
}

/** Oracle only (from = a genesis moderation oracle). Hides the post and opens a case. */
export interface ModerationFlagTx extends TxCommon {
  type: 'moderation_flag';
  postId: Hash;
  reason: ReportReason;
  /** AI confidence 0..100 (integer) */
  score: number;
}

/** Fee-free, rate-limited. Registered accounts; the post author may not vote on own case. */
export interface ModerationVoteTx extends TxCommon {
  type: 'moderation_vote';
  caseId: Hash;
  choice: 'keep' | 'remove';
}

/** Rejected with STAKING_DISABLED while params.stakingEnabled is false (v0.1). */
export interface StakeTx extends TxCommon {
  type: 'stake';
  amount: Amount;
}

export interface UnstakeTx extends TxCommon {
  type: 'unstake';
  amount: Amount;
}

/** Governance approval: a member's signature over governanceSigningBytes(payload). */
export interface GovernanceApproval {
  member: PubKeyHex;
  sig: SignatureHex;
}

export interface ValidatorSetChangePayload {
  chainId: string;
  kind: 'validator_set_change';
  /** the complete new validator set (1..LIMITS.maxValidators, unique addresses/pubkeys) */
  validators: ValidatorInfo[];
  /** set takes effect from this height; must be > inclusion height + 1 */
  effectiveHeight: Height;
}

/**
 * Governance rotation of the off-chain trust anchors (added Dec 2026): the complete new lists of
 * registrar and moderation-oracle keys. Valid only while inclusion height <= expiresHeight
 * (<= inclusion + maxTxLifetimeBlocks), so old approvals cannot be replayed later.
 */
export interface KeysChangePayload {
  chainId: string;
  kind: 'keys_change';
  registrars: PubKeyHex[];
  moderationOracles: PubKeyHex[];
  expiresHeight: Height;
}

export interface KeysChangeTx extends TxCommon {
  type: 'keys_change';
  payload: KeysChangePayload;
  approvals: GovernanceApproval[];
}

/** Sent by any governance member; needs >= governance.threshold distinct member approvals. */
export interface ValidatorSetChangeTx extends TxCommon {
  type: 'validator_set_change';
  payload: ValidatorSetChangePayload;
  approvals: GovernanceApproval[];
}

export type Tx =
  | TransferTx
  | RegisterTx
  | PostTx
  | VoteTx
  | ReportTx
  | ModerationFlagTx
  | ModerationVoteTx
  | StakeTx
  | UnstakeTx
  | ValidatorSetChangeTx
  | KeysChangeTx;

export type TxType = Tx['type'];

/** Tx body without the common fields — what wallets fill in before `buildTx`. */
export type TxBody<T extends Tx = Tx> = T extends Tx ? Omit<T, keyof TxCommon> : never;

export interface SignedTx {
  tx: Tx;
  /** signer pubkey; addressFromPubKey(pubKey) must equal tx.from */
  pubKey: PubKeyHex;
  /** Ed25519 over txSigningBytes(tx) */
  sig: SignatureHex;
}

export type TxErrorCode =
  | 'MALFORMED' // failed structural validation / parse
  | 'TOO_LARGE'
  | 'BAD_CHAIN_ID'
  | 'BAD_SIGNATURE'
  | 'SENDER_MISMATCH' // tx.from != address(pubKey)
  | 'BAD_NONCE'
  | 'EXPIRED' // height > expiry, or expiry too far in the future
  | 'FEE_MISMATCH'
  | 'INSUFFICIENT_FUNDS'
  | 'INVALID_AMOUNT'
  | 'SELF_TRANSFER'
  | 'NOT_REGISTERED'
  | 'ALREADY_REGISTERED'
  | 'PHONE_ALREADY_USED'
  | 'BAD_ATTESTATION'
  | 'ATTESTATION_EXPIRED'
  | 'RATE_LIMITED'
  | 'DUPLICATE_POST' // same contentHash already posted
  | 'UNKNOWN_POST'
  | 'POST_CLOSED' // post's epoch is over
  | 'POST_HIDDEN'
  | 'ALREADY_VOTED'
  | 'SELF_VOTE'
  | 'ALREADY_REPORTED'
  | 'NOT_ORACLE'
  | 'CASE_EXISTS'
  | 'UNKNOWN_CASE'
  | 'CASE_CLOSED'
  | 'AUTHOR_CANNOT_VOTE'
  | 'STAKING_DISABLED'
  | 'NOT_GOVERNANCE'
  | 'BAD_GOVERNANCE_APPROVALS'
  | 'INVALID_VALIDATOR_SET';

// ---------------------------------------------------------------------------
// Social objects
// ---------------------------------------------------------------------------

export type PostStatus = 'visible' | 'hidden' | 'removed';

export interface Post {
  /** txId of the post tx */
  id: Hash;
  author: Address;
  contentHash: Hash;
  mediaRef: string;
  mediaType: MediaType;
  category: PostCategory;
  size: number;
  height: Height;
  /** block time of the including block (ms) — display only */
  timeMs: number;
  epoch: Epoch;
  likes: number;
  dislikes: number;
  /**
   * distinct reporters since the last case on this post closed (reset when a case closes, so
   * FRESH reporters can open a new case after a "kept" outcome; everyone reports a post once)
   */
  reportCount: number;
  status: PostStatus;
  /** open or last case, if any */
  caseId: Hash | null;
}

/** One vote on a post, stored in cast order (seq 0 = first voter). */
export interface PostVote {
  voter: Address;
  dir: 1 | -1;
  height: Height;
  seq: number;
}

export type CaseStatus = 'open' | 'kept' | 'removed';

export interface CaseVote {
  voter: Address;
  choice: 'keep' | 'remove';
  /** weight snapshot at vote time */
  weight: Amount;
}

export interface ModerationCase {
  /** caseIdOf(postId, openedHeight) */
  id: Hash;
  postId: Hash;
  openedBy: 'oracle' | 'reports';
  reason: ReportReason;
  /** AI score 0..100 for oracle cases, null for report cases */
  aiScore: number | null;
  openedHeight: Height;
  /** resolved at the end of block `closesHeight` = openedHeight + votingPeriodBlocks */
  closesHeight: Height;
  keepWeight: Amount;
  removeWeight: Amount;
  votes: CaseVote[];
  status: CaseStatus;
  resolvedHeight: Height | null;
  /**
   * Epoch rewards earned by the post (author + spotters) while it was hidden by this case at an
   * epoch end: held here, paid out if the case ends "kept", returned to the pot if "removed".
   * (added Dec 2026; a flag just before the epoch end can no longer erase a post's earnings)
   */
  escrow: RewardEntry[];
}

// ---------------------------------------------------------------------------
// Rewards
// ---------------------------------------------------------------------------

export type RewardKind =
  | 'welcome'
  | 'vote'
  | 'spotter_top100'
  | 'spotter_top10'
  | 'spotter_top1'
  | 'correct_dislike'
  | 'creator_like'
  | 'creator_top10'
  | 'creator_top1'
  /** Proof of Taste: validator share, 1 point per included precommit signature */
  | 'validator';

export interface RewardEntry {
  address: Address;
  kind: RewardKind;
  /** final amount after seniority weight and emission-cap scaling */
  amount: Amount;
  postId: Hash | null;
  /** null = immediately available; else vests until this height */
  unlockHeight: Height | null;
  /** Proof of Taste: raw points of this entry (before seniority weight) */
  points?: number;
  /** Proof of Taste: seniority weight in percent applied to `points` (100 or youngWeightPercent) */
  weightPercent?: number;
}

/** Proof of Taste: one share of the epoch pot (scrollers / creators / validators). */
export interface PotShare {
  /** floor(pot * percent / 100) */
  share: Amount;
  /** sum over entries of points * weightPercent (a full-weight point counts 100) */
  weightedPoints: number;
  /** actually paid from this share (<= share); the rest rolls over */
  paid: Amount;
}

export interface RankedPost {
  postId: Hash;
  author: Address;
  /** 1-based */
  rank: number;
  /** Wilson lower bound (z = 1.96) in parts per million, integer */
  scorePpm: number;
  likes: number;
  dislikes: number;
}

export interface EpochResult {
  epoch: Epoch;
  startHeight: Height;
  endHeight: Height;
  /** posts of the epoch that were visible at epoch end and had >= minVotesToRank votes */
  rankedCount: number;
  /** top `rewards.topN` ranked posts, best first */
  top: RankedPost[];
  /** posts with rank > this are "bottom" (correct-dislike) */
  bottomCutoffRank: number;
  /** sum of rewards before cap scaling (after seniority weight) */
  nominalTotal: Amount;
  /** min(daily emission cap for this epoch's year, pool balance before payout) */
  cap: Amount;
  /** actually paid (<= cap); pool decreases by exactly this */
  paidTotal: Amount;
  /** canonical order: by address asc, then kind asc, then postId asc */
  rewards: RewardEntry[];
  /** Proof of Taste: pot before payout (= rollover from earlier epochs + minted this epoch) */
  pot?: Amount;
  /** Proof of Taste: block subsidies minted during this epoch */
  minted?: Amount;
  /** Proof of Taste: pool left after payout, rolls over into the next epoch's pot */
  rollover?: Amount;
  /** Proof of Taste: the 45/40/15 split */
  split?: { scrollers: PotShare; creators: PotShare; validators: PotShare };
}

/** Everything computeEpochRewards needs. Pure input, no state handle. */
export interface EpochRewardInput {
  epoch: Epoch;
  startHeight: Height;
  endHeight: Height;
  params: ChainParams;
  /** pool balance before payout */
  rewardsPool: Amount;
  /** all posts created in this epoch (any status) */
  posts: Post[];
  /** votes per postId, in cast order */
  votes: Map<Hash, PostVote[]>;
  /** joinedHeight of every author/voter that appears in posts/votes */
  joinedHeights: Map<Address, Height>;
  /** Proof of Taste: precommit signatures per validator address included during this epoch */
  validatorPoints?: Map<Address, number>;
  /** Proof of Taste: subsidies minted during this epoch (informational, part of rewardsPool) */
  minted?: Amount;
}

// ---------------------------------------------------------------------------
// Blocks & consensus
// ---------------------------------------------------------------------------

export interface BlockHeader {
  version: number;
  chainId: string;
  height: Height;
  /** consensus round in which the block was proposed */
  round: number;
  /** proposer's clock, ms; strictly > previous block time; within maxClockDriftMs of validators' clocks */
  timeMs: number;
  /** hash of previous header (genesisHash for height 1) */
  prevHash: Hash;
  proposer: Address;
  /** merkleRoot of signedTxHash(tx) for each tx */
  txRoot: Hash;
  /** stateRoot(state) AFTER applying this block (immediate execution) */
  stateRoot: Hash;
  /** hash of the validator set that must sign this block */
  validatorsHash: Hash;
  /** commitHash(lastCommit), or merkleRoot([]) at height 1 */
  lastCommitHash: Hash;
  /** merkleRoot of evidenceHash for each evidence */
  evidenceRoot: Hash;
}

export interface CommitSig {
  validator: Address;
  /** precommit signature over voteSigningBytes({chainId, type:'precommit', height, round, blockHash}) */
  sig: SignatureHex;
}

/** >2/3 voting power of precommits for blockHash at (height, round). */
export interface Commit {
  height: Height;
  round: number;
  blockHash: Hash;
  /** sorted by validator address, unique */
  sigs: CommitSig[];
}

export type VoteType = 'prevote' | 'precommit';

export interface Vote {
  type: VoteType;
  height: Height;
  round: number;
  /** null = nil vote */
  blockHash: Hash | null;
  validator: Address;
  sig: SignatureHex;
}

export interface Proposal {
  height: Height;
  round: number;
  /** proof-of-lock round, -1 if none */
  polRound: number;
  block: Block;
  proposer: Address;
  /** over proposalSigningBytes({chainId, height, round, polRound, blockHash}) */
  sig: SignatureHex;
}

/** Two conflicting signed votes by the same validator for the same (height, round, type). */
export interface DuplicateVoteEvidence {
  kind: 'duplicate_vote';
  voteA: Vote;
  voteB: Vote;
}

export type Evidence = DuplicateVoteEvidence;

export interface Block {
  header: BlockHeader;
  txs: SignedTx[];
  /** commit for height-1; null at height 1 */
  lastCommit: Commit | null;
  evidence: Evidence[];
}

/** Messages exchanged between validators (p2p gossip). */
export type ConsensusMessage =
  | { kind: 'proposal'; proposal: Proposal }
  | { kind: 'vote'; vote: Vote }
  /** catch-up: a committed block with its commit (lagging nodes apply it directly) */
  | { kind: 'commit'; block: Block; commit: Commit };

export type ConsensusStep = 'propose' | 'prevote' | 'precommit' | 'commit';

// ---------------------------------------------------------------------------
// State machine
// ---------------------------------------------------------------------------

export interface PendingValidatorSet {
  effectiveHeight: Height;
  validators: ValidatorInfo[];
}

/**
 * The full replicated state. Maps are keyed by address / hash hex.
 * `stateRoot(state)` hashes a canonical, sorted encoding of all of it (v0.1: full hash, Merkle later).
 */
export interface ChainState {
  chainId: string;
  params: ChainParams;
  genesisHash: Hash;
  /** height of the last applied block (0 = genesis) */
  height: Height;
  lastBlockHash: Hash;
  lastBlockTimeMs: number;
  /** current epoch = epochOf(height + 1) */
  epoch: Epoch;
  /**
   * Proof of Taste: total MINTED so far (block subsidies; 0 at genesis), never above TOTAL_SUPPLY
   * (the hard cap). Invariant: sum(balance + vesting + staked) + rewardsPool + burned == totalSupply.
   */
  totalSupply: Amount;
  /** Proof of Taste: minted but not yet distributed (current epoch pot incl. rollover) */
  rewardsPool: Amount;
  /** cumulative burned fees */
  burned: Amount;
  accounts: Map<Address, Account>;
  /** phoneHash -> registered address (one phone once ever) */
  phoneHashes: Map<Hash, Address>;
  posts: Map<Hash, Post>;
  /** contentHash -> postId (DUPLICATE_POST guard) */
  contentIndex: Map<Hash, Hash>;
  postVotes: Map<Hash, PostVote[]>;
  /** postId -> reporters (sorted, unique) */
  postReports: Map<Hash, Address[]>;
  cases: Map<Hash, ModerationCase>;
  validators: ValidatorInfo[];
  pendingValidators: PendingValidatorSet | null;
  registrars: PubKeyHex[];
  moderationOracles: PubKeyHex[];
  governance: GovernanceConfig;
  /** most recent first, at most params.epochResultsKept */
  epochResults: EpochResult[];
  /** recorded misbehaviour (no slashing in v0.1) */
  evidence: Evidence[];
  /**
   * Proof of Taste: precommit signatures per validator address included (via block.lastCommit)
   * in blocks of the current epoch. Reset at epoch end. (added 2026-12-05)
   */
  validatorPoints: Map<Address, number>;
}

/** Deterministic context of the block being applied. */
export interface TxContext {
  height: Height;
  timeMs: number;
  proposer: Address;
}

export type ChainEvent =
  | { type: 'transfer'; from: Address; to: Address; amount: Amount; fee: Amount }
  | { type: 'registered'; address: Address; welcomeBonus: Amount; unlockHeight: Height }
  | { type: 'post_created'; postId: Hash; author: Address }
  | { type: 'voted'; postId: Hash; voter: Address; dir: 1 | -1 }
  | { type: 'reported'; postId: Hash; reporter: Address; reason: ReportReason }
  | { type: 'case_opened'; caseId: Hash; postId: Hash; openedBy: 'oracle' | 'reports' }
  | { type: 'case_voted'; caseId: Hash; voter: Address; choice: 'keep' | 'remove'; weight: Amount }
  | { type: 'case_resolved'; caseId: Hash; postId: Hash; outcome: 'kept' | 'removed' }
  | { type: 'post_status'; postId: Hash; status: PostStatus }
  | { type: 'epoch_ended'; epoch: Epoch; paidTotal: Amount; rankedCount: number }
  | { type: 'validator_set_scheduled'; effectiveHeight: Height; validatorsHash: Hash }
  | { type: 'validator_set_changed'; validatorsHash: Hash }
  /** an oracle flag landed on a post with an open report case: the case is now oracle-backed and the post hidden */
  | { type: 'case_escalated'; caseId: Hash; postId: Hash; score: number }
  | { type: 'keys_changed'; registrars: number; moderationOracles: number };

export interface TxReceipt {
  txId: Hash;
  /** blocks only contain valid txs, so receipts in blocks are always ok; checkTx uses ok:false */
  ok: boolean;
  error?: { code: TxErrorCode; message: string };
  fee: Amount;
  events: ChainEvent[];
}

export type CheckTxResult = { ok: true; txId: Hash } | { ok: false; txId: Hash | null; code: TxErrorCode; message: string };

export type ApplyBlockResult =
  | {
      ok: true;
      /** NEW state object; the input state is never mutated */
      state: ChainState;
      receipts: TxReceipt[];
      /** events from end-of-block processing (case resolution, epoch end, validator set) */
      blockEvents: ChainEvent[];
      epochResult: EpochResult | null;
    }
  | { ok: false; error: string; txIndex?: number; code?: TxErrorCode };

export interface BuildBlockInput {
  /** candidate txs in priority order (mempool); invalid ones are skipped */
  candidates: SignedTx[];
  proposer: Address;
  round: number;
  timeMs: number;
  lastCommit: Commit | null;
  evidence: Evidence[];
}

export interface BuildBlockResult {
  block: Block;
  /** state after the block (same as applyBlock would produce) */
  state: ChainState;
  receipts: TxReceipt[];
  skipped: { txId: Hash | null; code: TxErrorCode; message: string }[];
}
