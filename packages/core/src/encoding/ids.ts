// FROZEN CONTRACT + IMPLEMENTATION (scaffold). Hashes, ids and signing payloads.
// Every signature in the system is over one of the *SigningBytes functions below.
import { DOMAIN, HASH_BYTES } from '../constants.js';
import { fromHex, toHex } from '../bytes.js';
import { addressFromPubKey, domainBytes, getPublicKey, hashDomain, sha256, sign, verifyHex } from '../crypto/index.js';
import type {
  Address,
  BlockHeader,
  Commit,
  Evidence,
  GenesisConfig,
  Hash,
  Height,
  KeysChangePayload,
  RegistrationAttestation,
  SignedTx,
  Tx,
  TxBody,
  TxCommon,
  ValidatorInfo,
  ValidatorSetChangePayload,
  Vote,
  VoteType,
} from '../types.js';
import { encode } from './canonical.js';

// ---- transactions ---------------------------------------------------------

export function txSigningBytes(tx: Tx): Uint8Array {
  return domainBytes(DOMAIN.tx, encode(tx));
}

/** Transaction id (also the postId of a `post` tx). Independent of the signature. */
export function txId(tx: Tx): Hash {
  return hashDomain(DOMAIN.txId, encode(tx));
}

/** Hash of the full signed tx (tx + pubKey + sig): the leaf of the block txRoot. */
export function signedTxHash(stx: SignedTx): Hash {
  return hashDomain(DOMAIN.signedTx, encode(stx));
}

/** Sign a tx. The caller must have set tx.from = addressFromPubKey(pubKey). */
export function signTx(tx: Tx, privKey: Uint8Array): SignedTx {
  const sig = sign(txSigningBytes(tx), privKey);
  return { tx, pubKey: pubKeyHexOf(privKey), sig: toHex(sig) };
}

/** Checks signature AND that tx.from == address(pubKey). Never throws. */
export function verifySignedTx(stx: SignedTx): boolean {
  try {
    if (addressFromPubKey(stx.pubKey) !== stx.tx.from) return false;
    return verifyHex(stx.sig, txSigningBytes(stx.tx), stx.pubKey);
  } catch {
    return false;
  }
}

// ---- registration / governance / http auth ---------------------------------

export type AttestationPayload = Omit<RegistrationAttestation, 'sig'>;

export function attestationSigningBytes(a: AttestationPayload): Uint8Array {
  const { chainId, pubKey, phoneHash, height, registrar } = a;
  return domainBytes(DOMAIN.attestation, encode({ chainId, pubKey, phoneHash, height, registrar }));
}

export function governanceSigningBytes(p: ValidatorSetChangePayload | KeysChangePayload): Uint8Array {
  return domainBytes(DOMAIN.governance, encode(p));
}

/** Signed-request auth for the off-chain server (see docs/API.md "Request signing"). */
export interface HttpAuthPayload {
  method: string;
  /** path + query, e.g. /v1/media */
  path: string;
  /** sha256 hex of the raw request body ('' body -> sha256 of empty) */
  bodySha256: Hash;
  /** client clock ms; server accepts +-5 min and rejects replays */
  timestampMs: number;
  address: Address;
}

export function httpAuthSigningBytes(p: HttpAuthPayload): Uint8Array {
  const { method, path, bodySha256, timestampMs, address } = p;
  return domainBytes(DOMAIN.httpAuth, encode({ method, path, bodySha256, timestampMs, address }));
}

/**
 * The description an uploader signs for its video file (off-chain, stored by the media server): the caption as the
 * server stores it ('' = none) and the SHA-256 of the poster JPEG bytes ('' = none). The post on chain commits to the
 * video bytes only; clients show a caption / poster only when this signature verifies against the post's author, so
 * neither the server operator nor anyone with access to its database can put words or a picture under someone's post.
 */
export interface VideoMetaPayload {
  contentHash: Hash;
  caption: string;
  posterSha256: Hash | '';
}

export function videoMetaSigningBytes(p: VideoMetaPayload): Uint8Array {
  const { contentHash, caption, posterSha256 } = p;
  return domainBytes(DOMAIN.videoMeta, encode({ contentHash, caption, posterSha256 }));
}

/** Verify an uploader's description signature. Never throws. */
export function verifyVideoMetaSig(p: VideoMetaPayload, sigHex: string, pubKeyHex: string): boolean {
  try {
    return verifyHex(sigHex, videoMetaSigningBytes(p), pubKeyHex);
  } catch {
    return false;
  }
}

// ---- consensus ---------------------------------------------------------------

export interface VotePayload {
  chainId: string;
  type: VoteType;
  height: Height;
  round: number;
  blockHash: Hash | null;
}

export function voteSigningBytes(p: VotePayload): Uint8Array {
  const { chainId, type, height, round, blockHash } = p;
  return domainBytes(DOMAIN.vote, encode({ chainId, type, height, round, blockHash }));
}

/** Convenience: verify a Vote's signature against a validator pubkey. Never throws. */
export function verifyVoteSig(chainId: string, vote: Vote, pubKey: string): boolean {
  try {
    return verifyHex(vote.sig, voteSigningBytes({ chainId, ...vote }), pubKey);
  } catch {
    return false;
  }
}

export interface ProposalPayload {
  chainId: string;
  height: Height;
  round: number;
  polRound: number;
  blockHash: Hash;
}

export function proposalSigningBytes(p: ProposalPayload): Uint8Array {
  const { chainId, height, round, polRound, blockHash } = p;
  return domainBytes(DOMAIN.proposal, encode({ chainId, height, round, polRound, blockHash }));
}

export function blockHash(header: BlockHeader): Hash {
  return hashDomain(DOMAIN.block, encode(header));
}

export function genesisHash(genesis: GenesisConfig): Hash {
  return hashDomain(DOMAIN.genesis, encode(genesis));
}

export function validatorsHash(validators: readonly ValidatorInfo[]): Hash {
  return hashDomain(DOMAIN.validators, encode(validators));
}

export function commitHash(commit: Commit | null): Hash {
  return commit === null ? merkleRoot([]) : hashDomain(DOMAIN.commit, encode(commit));
}

export function evidenceHash(ev: Evidence): Hash {
  return hashDomain(DOMAIN.evidence, encode(ev));
}

export function caseIdOf(postId: Hash, openedHeight: Height): Hash {
  return hashDomain(DOMAIN.caseId, encode({ postId, openedHeight }));
}

// ---- merkle ------------------------------------------------------------------

/**
 * Binary Merkle root over 32-byte hex leaves:
 * leaf = H(leafTag, leaf), node = H(nodeTag, left || right), odd node promoted unchanged,
 * empty = H(emptyTag, '').
 */
export function merkleRoot(leaves: readonly Hash[]): Hash {
  if (leaves.length === 0) return hashDomain(DOMAIN.merkleEmpty, new Uint8Array(0));
  let level: Uint8Array[] = leaves.map((l) => sha256(domainBytes(DOMAIN.merkleLeaf, fromHex(l, HASH_BYTES))));
  while (level.length > 1) {
    const next: Uint8Array[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i] as Uint8Array;
      const right = level[i + 1];
      if (right === undefined) next.push(left);
      else {
        const both = new Uint8Array(left.length + right.length);
        both.set(left, 0);
        both.set(right, left.length);
        next.push(sha256(domainBytes(DOMAIN.merkleNode, both)));
      }
    }
    level = next;
  }
  return toHex(level[0] as Uint8Array);
}

export function txRootOf(txs: readonly SignedTx[]): Hash {
  return merkleRoot(txs.map(signedTxHash));
}

export function evidenceRootOf(evidence: readonly Evidence[]): Hash {
  return merkleRoot(evidence.map(evidenceHash));
}

/**
 * Does the block body (txs, evidence, lastCommit) match the roots in its header? The header
 * hash (what proposals and commits sign) covers only the header, so every holder of a block
 * object must check this before trusting the body. Returns null when it matches, else the
 * mismatching part. Never throws (malformed bodies report 'malformed body').
 */
export function blockBodyMismatch(block: { header: BlockHeader; txs: readonly SignedTx[]; evidence: readonly Evidence[]; lastCommit: Commit | null }): string | null {
  try {
    if (!Array.isArray(block.txs) || !Array.isArray(block.evidence)) return 'malformed body';
    if (block.header.txRoot !== txRootOf(block.txs)) return 'txRoot mismatch';
    if (block.header.evidenceRoot !== evidenceRootOf(block.evidence)) return 'evidenceRoot mismatch';
    if (block.header.lastCommitHash !== commitHash(block.lastCommit)) return 'lastCommitHash mismatch';
    return null;
  } catch {
    return 'malformed body';
  }
}

function pubKeyHexOf(privKey: Uint8Array): string {
  return toHex(getPublicKey(privKey));
}

// ---- wallet helper -------------------------------------------------------------

/** Assemble a Tx from its body and the common fields (no validation; use validateTxShape). */
export function makeTx<B extends TxBody>(body: B, common: TxCommon): B & TxCommon {
  return { ...common, ...body };
}
