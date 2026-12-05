// OWNER: core-chain agent. Account helpers (pure; never mutate their inputs).
import type { Account, Address, Amount, ChainState, Epoch, Height, Vesting } from '../types.js';

/** Zero account for an address that does not exist yet (not inserted into state). */
export function emptyAccount(address: Address, epoch: Epoch): Account {
  return {
    address,
    pubKey: null,
    balance: 0n,
    vesting: [],
    nonce: 0,
    registered: false,
    joinedHeight: null,
    reputation: 0,
    staked: 0n,
    usage: { epoch, votes: 0, posts: 0, reports: 0, moderationVotes: 0, flags: 0 },
  };
}

/** Deep copy of an account. */
export function copyAccount(a: Account): Account {
  return { ...a, vesting: a.vesting.map((v) => ({ ...v })), usage: { ...a.usage } };
}

/**
 * Copy of `a` with every vesting entry whose unlockHeight <= height moved into balance, and the
 * rate-limit counters reset when `epoch` differs. The input is not touched.
 */
export function normalizedAccount(a: Account, height: Height, epoch?: Epoch): Account {
  const out = copyAccount(a);
  let released = 0n;
  const keep: Vesting[] = [];
  for (const v of out.vesting) {
    if (v.unlockHeight <= height) released += v.amount;
    else keep.push(v);
  }
  out.balance += released;
  out.vesting = keep;
  if (epoch !== undefined && out.usage.epoch !== epoch) {
    out.usage = { epoch, votes: 0, posts: 0, reports: 0, moderationVotes: 0, flags: 0 };
  }
  return out;
}

/** Add a locked amount (MUTATES `a`): entries stay sorted by unlockHeight, one per height. */
export function addVesting(a: Account, amount: Amount, unlockHeight: Height): void {
  if (amount <= 0n) return;
  const i = a.vesting.findIndex((v) => v.unlockHeight >= unlockHeight);
  if (i === -1) a.vesting.push({ amount, unlockHeight });
  else if (a.vesting[i]!.unlockHeight === unlockHeight) a.vesting[i] = { amount: a.vesting[i]!.amount + amount, unlockHeight };
  else a.vesting.splice(i, 0, { amount, unlockHeight });
}

/** Sum of locked vesting. */
export function lockedOf(a: Account): Amount {
  let s = 0n;
  for (const v of a.vesting) s += v.amount;
  return s;
}

/** Sum of vesting entries still locked after `height` (unlockHeight > height). */
export function lockedAfter(a: Account, height: Height): Amount {
  let s = 0n;
  for (const v of a.vesting) if (v.unlockHeight > height) s += v.amount;
  return s;
}

/**
 * Read view of an account at state.height with vesting normalized (unlocked entries moved
 * into balance). Unknown address -> emptyAccount. Does not mutate state.
 */
export function getAccountView(state: ChainState, address: Address): Account {
  const a = state.accounts.get(address);
  if (!a) return emptyAccount(address, state.epoch);
  return normalizedAccount(a, state.height);
}
