// OWNER: core-chain agent. Transaction rules (docs/ARCHITECTURE.md section 6).
//
// prepareTx runs EVERY check without touching the state and returns either a failure or an
// `apply` closure that performs the effects. That makes applyTx atomic (all checks happen before
// the first mutation) and lets checkTx share exactly the same rules.
import { addressFromPubKey, verifyHex } from '../crypto/index.js';
import { encode } from '../encoding/canonical.js';
import {
  attestationSigningBytes,
  caseIdOf,
  governanceSigningBytes,
  txId,
  txSigningBytes,
  validatorsHash as validatorsHashOf,
} from '../encoding/ids.js';
import { epochOf, validateValidatorSet } from '../genesis/index.js';
import type {
  Account,
  Amount,
  CaseVote,
  ChainEvent,
  ChainState,
  CheckTxResult,
  Hash,
  Height,
  ModerationCase,
  Post,
  PostVote,
  ReportReason,
  SignedTx,
  TxContext,
  TxErrorCode,
  TxReceipt,
} from '../types.js';
import { isPlainObject, validateSignedTxShape } from '../validate/index.js';
import { addVesting, emptyAccount, lockedAfter, normalizedAccount } from './account.js';

export type TxFailure = { ok: false; txId: Hash | null; code: TxErrorCode; message: string };
export type PreparedTx = { ok: true; txId: Hash; fee: Amount; apply: () => ChainEvent[] };

// Derived lookup caches (never part of the state; rebuilt when the list was copied/changed).
const voterCache = new WeakMap<readonly PostVote[], Set<string>>();
const caseVoterCache = new WeakMap<readonly CaseVote[], Set<string>>();

function votersOf(list: readonly PostVote[]): Set<string> {
  let s = voterCache.get(list);
  if (!s || s.size !== list.length) {
    s = new Set(list.map((v) => v.voter));
    voterCache.set(list, s);
  }
  return s;
}

function caseVotersOf(list: readonly CaseVote[]): Set<string> {
  let s = caseVoterCache.get(list);
  if (!s || s.size !== list.length) {
    s = new Set(list.map((v) => v.voter));
    caseVoterCache.set(list, s);
  }
  return s;
}

/** Index of `x` in sorted `list`, or the insertion point as -(i+1). */
function bsearch(list: readonly string[], x: string): number {
  let lo = 0;
  let hi = list.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const v = list[mid] as string;
    if (v === x) return mid;
    if (v < x) lo = mid + 1;
    else hi = mid - 1;
  }
  return -(lo + 1);
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function hasOpenCase(state: ChainState, post: Post): boolean {
  if (post.caseId === null) return false;
  return state.cases.get(post.caseId)?.status === 'open';
}

/** Open a moderation case on `post` (MUTATES state). */
export function openCase(
  state: ChainState,
  post: Post,
  openedBy: 'oracle' | 'reports',
  reason: ReportReason,
  aiScore: number | null,
  height: Height,
): ModerationCase {
  const c: ModerationCase = {
    id: caseIdOf(post.id, height),
    postId: post.id,
    openedBy,
    reason,
    aiScore,
    openedHeight: height,
    closesHeight: height + state.params.moderation.votingPeriodBlocks,
    keepWeight: 0n,
    removeWeight: 0n,
    votes: [],
    status: 'open',
    resolvedHeight: null,
    escrow: [],
  };
  state.cases.set(c.id, c);
  post.caseId = c.id;
  return c;
}

/**
 * Run every check for `stx` as if included in block `ctx.height`. Never mutates `state`.
 * `expectedNonce` overrides the account nonce (mempool pending nonces).
 */
export function prepareTx(state: ChainState, stx: SignedTx, ctx: TxContext, expectedNonce?: number): TxFailure | PreparedTx {
  const p = state.params;
  const h = ctx.height;
  const epoch = epochOf(h, p.epochLengthBlocks);
  const fail = (code: TxErrorCode, message: string, id: Hash | null = null): TxFailure => ({ ok: false, txId: id, code, message });

  // 1. size, shape and bounds
  if (!isPlainObject(stx)) return fail('MALFORMED', 'signed tx must be an object');
  let size: number;
  try {
    size = encode(stx).length;
  } catch (e) {
    return fail('MALFORMED', errMsg(e));
  }
  if (size > p.maxTxBytes) return fail('TOO_LARGE', `${size} > ${p.maxTxBytes} bytes`);
  try {
    validateSignedTxShape(stx);
  } catch (e) {
    return fail('MALFORMED', errMsg(e));
  }
  const tx = stx.tx;
  const id = txId(tx);
  if (tx.type === 'post' && tx.size > p.maxMediaBytes) return fail('MALFORMED', 'size above maxMediaBytes', id);

  // 2. chain id
  if (tx.chainId !== state.chainId) return fail('BAD_CHAIN_ID', `expected ${state.chainId}`, id);
  // 3. sender and signature
  if (addressFromPubKey(stx.pubKey) !== tx.from) return fail('SENDER_MISMATCH', 'from does not match pubKey', id);
  if (!verifyHex(stx.sig, txSigningBytes(tx), stx.pubKey)) return fail('BAD_SIGNATURE', 'invalid signature', id);
  // 4. expiry window
  if (h > tx.expiry || tx.expiry > h + p.maxTxLifetimeBlocks) {
    return fail('EXPIRED', `expiry must be in [${h}, ${h + p.maxTxLifetimeBlocks}]`, id);
  }
  // 5. nonce
  const stored = state.accounts.get(tx.from);
  const acc: Account = normalizedAccount(stored ?? emptyAccount(tx.from, epoch), h, epoch);
  const wantNonce = expectedNonce ?? acc.nonce;
  if (tx.nonce !== wantNonce) return fail('BAD_NONCE', `expected nonce ${wantNonce}`, id);
  // 6. fee
  const wantFee = tx.type === 'transfer' ? p.transferFee : 0n;
  if (tx.fee !== wantFee) return fail('FEE_MISMATCH', `fee must be ${wantFee}`, id);

  const done = (effects: () => ChainEvent[]): PreparedTx => ({
    ok: true,
    txId: id,
    fee: tx.fee,
    apply: () => {
      const events = effects();
      acc.nonce += 1;
      acc.pubKey = stx.pubKey;
      state.accounts.set(tx.from, acc);
      return events;
    },
  });
  const social = (kind: 'votes' | 'posts' | 'reports' | 'moderationVotes', limit: number): TxFailure | null => {
    if (!acc.registered) return fail('NOT_REGISTERED', 'account is not registered', id);
    if (acc.usage[kind] >= limit) return fail('RATE_LIMITED', `${kind} limit ${limit} per epoch reached`, id);
    return null;
  };

  // 7. per-type rules
  switch (tx.type) {
    case 'transfer': {
      if (tx.amount <= 0n) return fail('INVALID_AMOUNT', 'amount must be > 0', id);
      if (tx.to === tx.from) return fail('SELF_TRANSFER', 'cannot transfer to self', id);
      if (acc.balance < tx.amount + tx.fee) return fail('INSUFFICIENT_FUNDS', 'available balance too low', id);
      return done(() => {
        acc.balance -= tx.amount + tx.fee;
        const r = state.accounts.get(tx.to);
        const to = normalizedAccount(r ?? emptyAccount(tx.to, epoch), h);
        to.balance += tx.amount;
        state.accounts.set(tx.to, to);
        state.burned += tx.fee;
        return [{ type: 'transfer', from: tx.from, to: tx.to, amount: tx.amount, fee: tx.fee }];
      });
    }

    case 'register': {
      const a = tx.attestation;
      if (a.chainId !== state.chainId || a.pubKey !== stx.pubKey || !state.registrars.includes(a.registrar)) {
        return fail('BAD_ATTESTATION', 'attestation does not match chain, key or registrar', id);
      }
      const { sig, ...payload } = a;
      if (!verifyHex(sig, attestationSigningBytes(payload), a.registrar)) return fail('BAD_ATTESTATION', 'invalid registrar signature', id);
      if (h < a.height || h > a.height + p.attestationTtlBlocks) return fail('ATTESTATION_EXPIRED', 'attestation not valid at this height', id);
      if (acc.registered) return fail('ALREADY_REGISTERED', 'account already registered', id);
      if (state.phoneHashes.has(a.phoneHash)) return fail('PHONE_ALREADY_USED', 'phone already registered', id);
      return done(() => {
        acc.registered = true;
        acc.joinedHeight = h;
        state.phoneHashes.set(a.phoneHash, tx.from);
        // Proof of Taste: welcomeBonus is 0 by default; if a chain sets one it comes out of the pot.
        const bonus = p.rewards.welcomeBonus < state.rewardsPool ? p.rewards.welcomeBonus : state.rewardsPool;
        const unlockHeight = h + p.seniority.welcomeVestEpochs * p.epochLengthBlocks;
        if (bonus > 0n) {
          state.rewardsPool -= bonus;
          addVesting(acc, bonus, unlockHeight);
        }
        return [{ type: 'registered', address: tx.from, welcomeBonus: bonus, unlockHeight }];
      });
    }

    case 'post': {
      const s = social('posts', p.limits.postsPerEpoch);
      if (s) return s;
      if (state.contentIndex.has(tx.contentHash) || state.posts.has(id)) return fail('DUPLICATE_POST', 'content already posted', id);
      return done(() => {
        acc.usage.posts += 1;
        const post: Post = {
          id,
          author: tx.from,
          contentHash: tx.contentHash,
          mediaRef: tx.mediaRef,
          mediaType: tx.mediaType,
          category: tx.category,
          size: tx.size,
          height: h,
          timeMs: ctx.timeMs,
          epoch,
          likes: 0,
          dislikes: 0,
          reportCount: 0,
          status: 'visible',
          caseId: null,
        };
        state.posts.set(id, post);
        state.contentIndex.set(tx.contentHash, id);
        state.postVotes.set(id, []);
        return [{ type: 'post_created', postId: id, author: tx.from }];
      });
    }

    case 'vote': {
      const s = social('votes', p.limits.votesPerEpoch);
      if (s) return s;
      const post = state.posts.get(tx.postId);
      if (!post) return fail('UNKNOWN_POST', 'no such post', id);
      if (post.epoch !== epoch) return fail('POST_CLOSED', "voting closed: the post's epoch is over", id);
      if (post.status !== 'visible') return fail('POST_HIDDEN', 'post is hidden or removed', id);
      if (post.author === tx.from) return fail('SELF_VOTE', 'cannot vote on own post', id);
      const list = state.postVotes.get(post.id) ?? [];
      if (votersOf(list).has(tx.from)) return fail('ALREADY_VOTED', 'already voted on this post', id);
      return done(() => {
        acc.usage.votes += 1;
        if (tx.dir === 1) post.likes += 1;
        else post.dislikes += 1;
        const voters = votersOf(list);
        list.push({ voter: tx.from, dir: tx.dir, height: h, seq: list.length });
        voters.add(tx.from);
        state.postVotes.set(post.id, list);
        return [{ type: 'voted', postId: post.id, voter: tx.from, dir: tx.dir }];
      });
    }

    case 'report': {
      const s = social('reports', p.limits.reportsPerEpoch);
      if (s) return s;
      const post = state.posts.get(tx.postId);
      if (!post) return fail('UNKNOWN_POST', 'no such post', id);
      const reporters = state.postReports.get(post.id) ?? [];
      const at = bsearch(reporters, tx.from);
      if (at >= 0) return fail('ALREADY_REPORTED', 'already reported this post', id);
      return done(() => {
        acc.usage.reports += 1;
        reporters.splice(-(at + 1), 0, tx.from);
        state.postReports.set(post.id, reporters);
        post.reportCount += 1;
        const events: ChainEvent[] = [{ type: 'reported', postId: post.id, reporter: tx.from, reason: tx.reason }];
        // A case opens once the distinct reporters since the last case closed reach the threshold,
        // unless one is open already or the post is removed (reportCount is reset when a case
        // closes, so fresh reporters can reopen after a "kept" outcome). Report cases do not hide
        // the post; an oracle flag during the case escalates it (moderation_flag).
        if (post.reportCount >= p.moderation.reportThreshold && post.status !== 'removed' && !hasOpenCase(state, post)) {
          const c = openCase(state, post, 'reports', tx.reason, null, h);
          events.push({ type: 'case_opened', caseId: c.id, postId: post.id, openedBy: 'reports' });
        }
        return events;
      });
    }

    case 'moderation_flag': {
      if (!state.moderationOracles.includes(stx.pubKey)) return fail('NOT_ORACLE', 'sender is not a moderation oracle', id);
      if (acc.usage.flags >= p.limits.oracleFlagsPerEpoch) return fail('RATE_LIMITED', `oracle flag limit ${p.limits.oracleFlagsPerEpoch} per epoch reached`, id);
      const post = state.posts.get(tx.postId);
      if (!post) return fail('UNKNOWN_POST', 'no such post', id);
      if (post.status === 'removed') return fail('POST_HIDDEN', 'post already removed', id);
      const last = post.caseId === null ? undefined : state.cases.get(post.caseId);
      if (last && last.status === 'open') {
        if (last.openedBy === 'oracle') return fail('CASE_EXISTS', 'post already has an open oracle case', id);
        // An open REPORT case (which does not hide the post) must not shield it from the AI:
        // escalate that case instead of failing, and hide the post like any oracle case.
        return done(() => {
          acc.usage.flags += 1;
          last.openedBy = 'oracle';
          last.aiScore = tx.score;
          last.reason = tx.reason;
          const events: ChainEvent[] = [{ type: 'case_escalated', caseId: last.id, postId: post.id, score: tx.score }];
          if (post.status !== 'hidden') {
            post.status = 'hidden';
            events.push({ type: 'post_status', postId: post.id, status: 'hidden' });
          }
          return events;
        });
      }
      // the community already kept this post against an oracle flag: no re-flag without a new
      // report case (which the oracle may then escalate)
      if (last && last.status === 'kept' && last.openedBy === 'oracle') return fail('CASE_CLOSED', 'the community kept this post after an oracle flag', id);
      if (state.cases.has(caseIdOf(post.id, h))) return fail('CASE_EXISTS', 'post already had a case at this height', id);
      return done(() => {
        acc.usage.flags += 1;
        const c = openCase(state, post, 'oracle', tx.reason, tx.score, h);
        post.status = 'hidden';
        return [
          { type: 'case_opened', caseId: c.id, postId: post.id, openedBy: 'oracle' },
          { type: 'post_status', postId: post.id, status: 'hidden' },
        ];
      });
    }

    case 'moderation_vote': {
      const s = social('moderationVotes', p.limits.moderationVotesPerEpoch);
      if (s) return s;
      const c = state.cases.get(tx.caseId);
      if (!c) return fail('UNKNOWN_CASE', 'no such case', id);
      if (c.status !== 'open' || h > c.closesHeight) return fail('CASE_CLOSED', 'case is closed', id);
      const post = state.posts.get(c.postId);
      if (post && post.author === tx.from) return fail('AUTHOR_CANNOT_VOTE', 'the author cannot vote on own case', id);
      if (caseVotersOf(c.votes).has(tx.from)) return fail('ALREADY_VOTED', 'already voted on this case', id);
      // Weight counts available balance plus vesting still locked when the case closes, capped.
      // The counted balance part is locked until the case closes, so the same tokens cannot be
      // moved to another account and vote again on this case.
      const lockedThrough = lockedAfter(acc, c.closesHeight);
      const raw = acc.balance + lockedThrough;
      const cap = p.moderation.voteWeightCap;
      const weight = raw < cap ? raw : cap;
      return done(() => {
        acc.usage.moderationVotes += 1;
        const need = weight - lockedThrough;
        if (need > 0n) {
          acc.balance -= need;
          addVesting(acc, need, c.closesHeight + 1);
        }
        const voters = caseVotersOf(c.votes);
        c.votes.push({ voter: tx.from, choice: tx.choice, weight });
        voters.add(tx.from);
        if (tx.choice === 'keep') c.keepWeight += weight;
        else c.removeWeight += weight;
        return [{ type: 'case_voted', caseId: c.id, voter: tx.from, choice: tx.choice, weight }];
      });
    }

    case 'stake':
    case 'unstake': {
      if (!p.stakingEnabled) return fail('STAKING_DISABLED', 'staking is disabled in v0.1', id);
      if (tx.amount <= 0n) return fail('INVALID_AMOUNT', 'amount must be > 0', id);
      if (tx.type === 'stake' ? acc.balance < tx.amount : acc.staked < tx.amount) {
        return fail('INSUFFICIENT_FUNDS', tx.type === 'stake' ? 'available balance too low' : 'staked amount too low', id);
      }
      return done(() => {
        if (tx.type === 'stake') {
          acc.balance -= tx.amount;
          acc.staked += tx.amount;
        } else {
          acc.staked -= tx.amount;
          acc.balance += tx.amount;
        }
        return [];
      });
    }

    case 'keys_change': {
      const g = state.governance;
      if (!g.members.includes(stx.pubKey)) return fail('NOT_GOVERNANCE', 'sender is not a governance member', id);
      const payload = tx.payload;
      if (payload.chainId !== state.chainId) return fail('BAD_CHAIN_ID', 'payload chainId mismatch', id);
      if (h > payload.expiresHeight || payload.expiresHeight > h + p.maxTxLifetimeBlocks) {
        return fail('EXPIRED', `payload expiresHeight must be in [${h}, ${h + p.maxTxLifetimeBlocks}]`, id);
      }
      const msg = governanceSigningBytes(payload);
      const seen = new Set<string>();
      for (const ap of tx.approvals) {
        if (seen.has(ap.member) || !g.members.includes(ap.member) || !verifyHex(ap.sig, msg, ap.member)) {
          return fail('BAD_GOVERNANCE_APPROVALS', 'duplicate, unknown or invalid approval', id);
        }
        seen.add(ap.member);
      }
      if (seen.size < g.threshold) return fail('BAD_GOVERNANCE_APPROVALS', `needs ${g.threshold} approvals`, id);
      for (const list of [payload.registrars, payload.moderationOracles]) {
        if (new Set(list).size !== list.length) return fail('MALFORMED', 'duplicate key in payload', id);
      }
      return done(() => {
        state.registrars = payload.registrars.slice();
        state.moderationOracles = payload.moderationOracles.slice();
        return [{ type: 'keys_changed', registrars: payload.registrars.length, moderationOracles: payload.moderationOracles.length }];
      });
    }

    case 'validator_set_change': {
      const g = state.governance;
      if (!g.members.includes(stx.pubKey)) return fail('NOT_GOVERNANCE', 'sender is not a governance member', id);
      const payload = tx.payload;
      if (payload.chainId !== state.chainId) return fail('BAD_CHAIN_ID', 'payload chainId mismatch', id);
      const msg = governanceSigningBytes(payload);
      const seen = new Set<string>();
      for (const ap of tx.approvals) {
        if (seen.has(ap.member) || !g.members.includes(ap.member) || !verifyHex(ap.sig, msg, ap.member)) {
          return fail('BAD_GOVERNANCE_APPROVALS', 'duplicate, unknown or invalid approval', id);
        }
        seen.add(ap.member);
      }
      if (seen.size < g.threshold) return fail('BAD_GOVERNANCE_APPROVALS', `needs ${g.threshold} approvals`, id);
      try {
        validateValidatorSet(payload.validators, 'payload.validators');
      } catch (e) {
        return fail('INVALID_VALIDATOR_SET', errMsg(e), id);
      }
      let power = 0;
      for (const v of payload.validators) power += v.power;
      if (!Number.isSafeInteger(power)) return fail('INVALID_VALIDATOR_SET', 'total power overflow', id);
      if (payload.effectiveHeight < h + 2) return fail('INVALID_VALIDATOR_SET', 'effectiveHeight must be >= height + 2', id);
      return done(() => {
        const validators = payload.validators.map((v) => ({ ...v }));
        state.pendingValidators = { effectiveHeight: payload.effectiveHeight, validators };
        return [{ type: 'validator_set_scheduled', effectiveHeight: payload.effectiveHeight, validatorsHash: validatorsHashOf(validators) }];
      });
    }
  }
}

function safeTxId(stx: SignedTx): Hash {
  try {
    return txId(stx.tx);
  } catch {
    return '';
  }
}

/**
 * Apply one tx. ATOMIC: on success mutates `state` and returns ok receipt; on failure leaves
 * `state` untouched and returns ok:false with a TxErrorCode. Verifies the signature, chainId,
 * sender, nonce, expiry, fee, bounds, registration, rate limits, and per-type rules.
 */
export function applyTx(state: ChainState, stx: SignedTx, ctx: TxContext): TxReceipt {
  const r = prepareTx(state, stx, ctx);
  if (!r.ok) return { txId: r.txId ?? safeTxId(stx), ok: false, error: { code: r.code, message: r.message }, fee: 0n, events: [] };
  const events = r.apply();
  return { txId: r.txId, ok: true, fee: r.fee, events };
}

/**
 * Validate a signed tx against the state as if it were included in block `height`
 * (default state.height + 1). Does NOT mutate. Used by mempools. `pendingNonce` lets a
 * mempool accept consecutive nonces from one sender.
 */
export function checkTx(state: ChainState, stx: SignedTx, opts: { height?: Height; pendingNonce?: number } = {}): CheckTxResult {
  const height = opts.height ?? state.height + 1;
  const r = prepareTx(state, stx, { height, timeMs: state.lastBlockTimeMs + 1, proposer: '' }, opts.pendingNonce);
  if (!r.ok) return { ok: false, txId: r.txId, code: r.code, message: r.message };
  return { ok: true, txId: r.txId };
}
