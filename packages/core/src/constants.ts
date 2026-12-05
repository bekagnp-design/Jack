// FROZEN CONTRACT (scaffold). Additive changes only; coordinate via docs/ARCHITECTURE.md.

/** Protocol version written into every block header. */
export const PROTOCOL_VERSION = 1;

export const STE_TICKER = 'STE';
export const STE_DECIMALS = 9;
/** 1 STE in base units (10^9). All amounts are bigint base units. */
export const STE = 1_000_000_000n;
/**
 * Hard cap: 1,000,000,000 STE. Proof of Taste: nothing exists at genesis; block subsidies are
 * mined with a 4-year halving and the total ever minted stays just below this cap.
 */
export const TOTAL_SUPPLY = 1_000_000_000n * STE;

/** Bech32m human-readable part of addresses: `ste1...`. */
export const ADDRESS_HRP = 'ste';
/** Address payload length in bytes (first 20 bytes of the domain-separated SHA-256 of the pubkey). */
export const ADDRESS_BYTES = 20;
export const PUBKEY_BYTES = 32;
export const PRIVKEY_BYTES = 32;
export const SIGNATURE_BYTES = 64;
export const HASH_BYTES = 32;

/**
 * Validator-set bounds shared by the state machine (genesis + validator_set_change) and the
 * consensus engine (weighted proposer schedule). A set the state accepts must be schedulable,
 * otherwise activating it halts every engine.
 */
export const MAX_TOTAL_VOTING_POWER = 100_000;
export const MAX_VALIDATORS = 100; // = LIMITS.maxValidators (parse limit)
/** Equivocation evidence older than this many blocks is not accepted in a block (state + consensus). */
export const MAX_EVIDENCE_AGE_BLOCKS = 100_000;

/**
 * Domain-separation tags. Every hash/signature is over `utf8(tag) || 0x00 || payload`
 * (see `domainBytes` in encoding). Never reuse a tag for a different payload type.
 */
export const DOMAIN = {
  address: 'STE/addr/v1',
  tx: 'STE/tx/v1',
  txId: 'STE/txid/v1',
  signedTx: 'STE/stx/v1',
  block: 'STE/block/v1',
  vote: 'STE/vote/v1',
  proposal: 'STE/proposal/v1',
  attestation: 'STE/attest/v1',
  governance: 'STE/gov/v1',
  httpAuth: 'STE/http/v1',
  videoMeta: 'STE/video-meta/v1',
  caseId: 'STE/case/v1',
  validators: 'STE/validators/v1',
  commit: 'STE/commit/v1',
  evidence: 'STE/evidence/v1',
  merkleLeaf: 'STE/merkle/leaf/v1',
  merkleNode: 'STE/merkle/node/v1',
  merkleEmpty: 'STE/merkle/empty/v1',
  state: 'STE/state/v1',
  genesis: 'STE/genesis/v1',
  phone: 'STE/phone/v1',
} as const;

export type DomainTag = (typeof DOMAIN)[keyof typeof DOMAIN];

/** Allowed post categories (on-chain enum). */
export const POST_CATEGORIES = [
  'general',
  'humor',
  'art',
  'music',
  'sports',
  'news',
  'tech',
  'food',
  'travel',
  'nature',
  'other',
] as const;

/** Allowed media types of a post (the file lives on the media server, its SHA-256 on chain). */
export const MEDIA_TYPES = ['image', 'video', 'text'] as const;

/** Allowed report / moderation reasons (on-chain enum). */
export const REPORT_REASONS = [
  'spam',
  'scam',
  'nudity',
  'violence',
  'hate',
  'harassment',
  'illegal',
  'copyright',
  'misinformation',
  'other',
] as const;

/** Hard limits that are protocol constants (not params). */
export const LIMITS = {
  /** max length of chainId string (ASCII [a-z0-9-]) */
  chainIdMaxLen: 32,
  /** max bytes of a transfer memo (UTF-8) */
  memoMaxBytes: 140,
  /** max length of mediaRef (ASCII, e.g. `srv:<sha256hex>` or `ipfs:<cid>`) */
  mediaRefMaxLen: 128,
  /** max length of a validator name (UTF-8 bytes) */
  validatorNameMaxBytes: 64,
  /** max validators in a set */
  maxValidators: 100,
  /** max nesting depth accepted by the canonical decoder */
  maxDecodeDepth: 32,
} as const;
