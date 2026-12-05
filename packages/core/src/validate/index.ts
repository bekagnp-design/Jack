// OWNER: core-chain agent. Strict parsers: unknown JSON (wire form, see encoding/json.ts) -> typed
// values. Reject unknown fields, wrong types, out-of-range numbers, bad hex/addresses, oversize
// strings. Throw ValidationError with a dotted field path. Used by node RPC, p2p and server.
//
// Every parser REBUILDS the value from an allow-list of fields (see schema.ts), so the result never
// shares objects with the untrusted input and can be hashed/encoded safely.
import { LIMITS, MEDIA_TYPES, POST_CATEGORIES, REPORT_REASONS, STE, TOTAL_SUPPLY } from '../constants.js';
import { ValidationError } from '../errors.js';
import type {
  Block,
  BlockHeader,
  ChainParams,
  Commit,
  ConsensusMessage,
  Evidence,
  GenesisConfig,
  SignedTx,
  Tx,
  ValidatorInfo,
  Vote,
} from '../types.js';
import { address, amount, array, bool, hex, int, nullable, object, oneOf, str, tagged, type Schema } from './schema.js';

export { isPlainObject } from './schema.js';


/** chainId: 1..32 chars of [a-z0-9-]. */
export const CHAIN_ID_RE = /^[a-z0-9-]{1,32}$/;
/** mediaRef: `srv:<64 hex>` (our server, must equal contentHash) or `ipfs:<cid>`; ASCII <= 128. */
export const MEDIA_REF_RE = /^(srv:[0-9a-f]{64}|ipfs:[A-Za-z0-9]{1,123})$/;

/** Parser-level caps (state rules apply the tighter chain params on top). */
export const PARSE_LIMITS = {
  maxBlockTxs: 100_000,
  maxEvidencePerBlock: 64,
  maxApprovals: 100,
  maxRound: 1_000_000,
  maxKeysInGenesisList: 100,
} as const;

const h32 = hex(32);
const sig64 = hex(64);
const chainId = str(LIMITS.chainIdMaxLen, CHAIN_ID_RE, 1);
const height = int(0);
const round = int(0, PARSE_LIMITS.maxRound);
const amt = amount(TOTAL_SUPPLY);

const common = { chainId, from: address, nonce: int(0), fee: amt, expiry: height };

const attestation = object({ chainId, pubKey: h32, phoneHash: h32, height, registrar: h32, sig: sig64 });

export const validatorInfoSchema: Schema<ValidatorInfo> = object({
  address,
  pubKey: h32,
  power: int(1, 1_000_000),
  name: str(LIMITS.validatorNameMaxBytes),
});

const txSchema: Schema<Tx> = tagged<Tx>('type', {
  transfer: object(
    { ...common, type: oneOf(['transfer'] as const), to: address, amount: amt },
    { memo: str(LIMITS.memoMaxBytes) },
  ),
  register: object({ ...common, type: oneOf(['register'] as const), attestation }),
  post: object(
    {
      ...common,
      type: oneOf(['post'] as const),
      contentHash: h32,
      mediaRef: str(LIMITS.mediaRefMaxLen, MEDIA_REF_RE),
      mediaType: oneOf(MEDIA_TYPES),
      category: oneOf(POST_CATEGORIES),
      size: int(1),
    },
    undefined,
    (o, path) => {
      if (o.mediaRef.startsWith('srv:') && o.mediaRef.slice(4) !== o.contentHash) {
        throw new ValidationError(path ? `${path}.mediaRef` : 'mediaRef', 'srv: reference must equal contentHash');
      }
    },
  ),
  vote: object({ ...common, type: oneOf(['vote'] as const), postId: h32, dir: oneOf([1, -1] as const) }),
  report: object({ ...common, type: oneOf(['report'] as const), postId: h32, reason: oneOf(REPORT_REASONS) }),
  moderation_flag: object({
    ...common,
    type: oneOf(['moderation_flag'] as const),
    postId: h32,
    reason: oneOf(REPORT_REASONS),
    score: int(0, 100),
  }),
  moderation_vote: object({
    ...common,
    type: oneOf(['moderation_vote'] as const),
    caseId: h32,
    choice: oneOf(['keep', 'remove'] as const),
  }),
  stake: object({ ...common, type: oneOf(['stake'] as const), amount: amt }),
  unstake: object({ ...common, type: oneOf(['unstake'] as const), amount: amt }),
  validator_set_change: object({
    ...common,
    type: oneOf(['validator_set_change'] as const),
    payload: object({
      chainId,
      kind: oneOf(['validator_set_change'] as const),
      validators: array(validatorInfoSchema, LIMITS.maxValidators, 1),
      effectiveHeight: height,
    }),
    approvals: array(object({ member: h32, sig: sig64 }), PARSE_LIMITS.maxApprovals),
  }),
  keys_change: object({
    ...common,
    type: oneOf(['keys_change'] as const),
    payload: object({
      chainId,
      kind: oneOf(['keys_change'] as const),
      registrars: array(h32, PARSE_LIMITS.maxKeysInGenesisList),
      moderationOracles: array(h32, PARSE_LIMITS.maxKeysInGenesisList),
      expiresHeight: height,
    }),
    approvals: array(object({ member: h32, sig: sig64 }), PARSE_LIMITS.maxApprovals),
  }),
});

const signedTxSchema: Schema<SignedTx> = object({ tx: txSchema, pubKey: h32, sig: sig64 });

const voteSchema: Schema<Vote> = object({
  type: oneOf(['prevote', 'precommit'] as const),
  height,
  round,
  blockHash: nullable(h32),
  validator: address,
  sig: sig64,
});

const commitSchema: Schema<Commit> = object({
  height: int(1),
  round,
  blockHash: h32,
  sigs: array(object({ validator: address, sig: sig64 }), LIMITS.maxValidators),
});

const evidenceSchema: Schema<Evidence> = object({
  kind: oneOf(['duplicate_vote'] as const),
  voteA: voteSchema,
  voteB: voteSchema,
});

const headerSchema: Schema<BlockHeader> = object({
  version: int(0, 65_535),
  chainId,
  height: int(1),
  round,
  timeMs: int(0),
  prevHash: h32,
  proposer: address,
  txRoot: h32,
  stateRoot: h32,
  validatorsHash: h32,
  lastCommitHash: h32,
  evidenceRoot: h32,
});

const blockSchema: Schema<Block> = object({
  header: headerSchema,
  txs: array(signedTxSchema, PARSE_LIMITS.maxBlockTxs),
  lastCommit: nullable(commitSchema),
  evidence: array(evidenceSchema, PARSE_LIMITS.maxEvidencePerBlock),
});

const consensusMessageSchema: Schema<ConsensusMessage> = tagged<ConsensusMessage>('kind', {
  proposal: object({
    kind: oneOf(['proposal'] as const),
    proposal: object({
      height: int(1),
      round,
      polRound: int(-1, PARSE_LIMITS.maxRound),
      block: blockSchema,
      proposer: address,
      sig: sig64,
    }),
  }),
  vote: object({ kind: oneOf(['vote'] as const), vote: voteSchema }),
  commit: object({ kind: oneOf(['commit'] as const), block: blockSchema, commit: commitSchema }),
});

const pct = int(0, 100);
const count = int(0, 1_000_000);
const paramsSchema: Schema<ChainParams> = object({
  blockTimeMs: int(1, 3_600_000),
  epochLengthBlocks: int(1, 10_000_000),
  epochsPerYear: int(1, 100_000),
  transferFee: amount(1_000n * STE),
  maxTxLifetimeBlocks: int(1, 1_000_000),
  maxTxBytes: int(256, 1_048_576),
  maxBlockTxs: int(1, PARSE_LIMITS.maxBlockTxs),
  maxMediaBytes: int(1, 1_099_511_627_776),
  attestationTtlBlocks: int(1, 1_000_000),
  maxClockDriftMs: int(0, 3_600_000),
  stakingEnabled: bool,
  epochResultsKept: int(1, 10_000),
  limits: object({ votesPerEpoch: count, postsPerEpoch: count, reportsPerEpoch: count, moderationVotesPerEpoch: count, oracleFlagsPerEpoch: count }),
  rewards: object({
    vote: amt,
    spotterTop100: amt,
    spotterTop10: amt,
    spotterTop1: amt,
    correctDislike: amt,
    creatorPerLike: amt,
    creatorTop10: amt,
    creatorTop1: amt,
    welcomeBonus: amt,
    spotterWindow: count,
    bottomPercent: pct,
    topN: int(1, 1_000_000),
    minVotesToRank: int(0, 1_000_000_000),
    year1EmissionBudget: amt,
  }),
  seniority: object({
    vestIfYoungerThanEpochs: count,
    rewardVestEpochs: count,
    welcomeVestEpochs: count,
    youngAccountEpochs: count,
    youngWeightPercent: pct,
  }),
  moderation: object({
    votingPeriodBlocks: int(1, 10_000_000),
    reportThreshold: int(1, 1_000_000),
    quorumWeight: amt,
    voteWeightCap: amt,
    minVoters: int(1, 1_000_000),
    rulesHash: h32,
  }),
  mining: object({
    blockSubsidy: amt,
    halvingIntervalBlocks: int(1),
    scrollersPercent: pct,
    creatorsPercent: pct,
    validatorsPercent: pct,
    points: object({
      vote: int(0, 1_000_000_000),
      spotterTop100: int(0, 1_000_000_000),
      spotterTop10: int(0, 1_000_000_000),
      spotterTop1: int(0, 1_000_000_000),
      correctDislike: int(0, 1_000_000_000),
      creatorPerLike: int(0, 1_000_000_000),
      creatorTop10: int(0, 1_000_000_000),
      creatorTop1: int(0, 1_000_000_000),
      validatorPerSig: int(0, 1_000_000_000),
    }),
  }),
});

const genesisSchema: Schema<GenesisConfig> = object({
  chainId,
  genesisTimeMs: int(0),
  params: paramsSchema,
  validators: array(validatorInfoSchema, LIMITS.maxValidators, 1),
  registrars: array(h32, PARSE_LIMITS.maxKeysInGenesisList),
  moderationOracles: array(h32, PARSE_LIMITS.maxKeysInGenesisList),
  governance: object({ members: array(h32, PARSE_LIMITS.maxKeysInGenesisList, 1), threshold: int(1, PARSE_LIMITS.maxKeysInGenesisList) }),
  allocations: array(
    object({
      label: oneOf(['rewards_pool', 'team', 'validators_ecosystem', 'liquidity', 'treasury_community', 'partners_airdrops'] as const),
      address,
      amount: amt,
      vesting: array(object({ amount: amt, unlockHeight: height }), 1000),
    }),
    16,
  ),
  rewardsPool: amt,
});

// ---- TS-form validators (no state, no signatures) -------------------------------

/** Structural + bounds validation of a Tx (no state, no signature). Throws ValidationError. */
export function validateTxShape(tx: Tx): void {
  txSchema(tx, 'tx', false);
}

/** Structural validation of a SignedTx in TS form. Throws ValidationError. */
export function validateSignedTxShape(stx: SignedTx): void {
  signedTxSchema(stx, '', false);
}

/** Structural validation of a Block in TS form (e.g. from an in-process engine). Throws ValidationError. */
export function validateBlockShape(block: Block): void {
  blockSchema(block, 'block', false);
}

/** Structural + bounds validation of ChainParams in TS form. Throws ValidationError. */
export function validateParamsShape(params: ChainParams): void {
  paramsSchema(params, 'params', false);
}

/** Structural validation of a GenesisConfig in TS form (validateGenesis adds the semantic rules). */
export function validateGenesisShape(genesis: GenesisConfig): void {
  genesisSchema(genesis, 'genesis', false);
}

// ---- JSON wire parsers -------------------------------------------------------------

export function parseTx(json: unknown): Tx {
  return txSchema(json, 'tx', true);
}

export function parseSignedTx(json: unknown): SignedTx {
  return signedTxSchema(json, '', true);
}

export function parseBlock(json: unknown): Block {
  return blockSchema(json, 'block', true);
}

export function parseVote(json: unknown): Vote {
  return voteSchema(json, 'vote', true);
}

export function parseCommit(json: unknown): Commit {
  return commitSchema(json, 'commit', true);
}

export function parseConsensusMessage(json: unknown): ConsensusMessage {
  return consensusMessageSchema(json, '', true);
}

export function parseParams(json: unknown): ChainParams {
  return paramsSchema(json, 'params', true);
}

/** Parse the JSON wire form of a genesis file. Structural only: call validateGenesis for the rules. */
export function parseGenesis(json: unknown): GenesisConfig {
  return genesisSchema(json, 'genesis', true);
}
