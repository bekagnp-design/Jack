// Transfer form validation (pure, unit tested). The chain validates again; this gives early, precise errors.
import { LIMITS, isValidAddress, parseSte, utf8Encode } from '@ste/core';
import type { MessageKey } from './i18n';

export interface SendInput {
  to: string;
  amount: string;
  memo: string;
}

export interface SendCheck {
  ok: boolean;
  errors: { to?: MessageKey; amount?: MessageKey; memo?: MessageKey };
  /** parsed amount in base units (when the amount field is valid) */
  amount: bigint | null;
  /** amount + fee */
  total: bigint | null;
}

/** Accepts "1,5" and surrounding spaces; at most 9 decimals (1 STE = 10^9). */
export function normalizeAmount(s: string): string {
  return s.trim().replace(',', '.');
}

export function checkSend(input: SendInput, ctx: { me: string; available: bigint; fee: bigint }): SendCheck {
  const errors: SendCheck['errors'] = {};
  const to = input.to.trim();
  if (!isValidAddress(to)) errors.to = 'send.badAddress';
  else if (to === ctx.me) errors.to = 'send.self';

  let amount: bigint | null = null;
  try {
    amount = parseSte(normalizeAmount(input.amount));
    if (amount <= 0n) {
      errors.amount = 'send.badAmount';
      amount = null;
    }
  } catch {
    errors.amount = 'send.badAmount';
  }
  const total = amount !== null ? amount + ctx.fee : null;
  if (total !== null && total > ctx.available) errors.amount = 'send.insufficient';

  if (utf8Encode(input.memo).length > LIMITS.memoMaxBytes) errors.memo = 'send.memoTooLong';
  return { ok: Object.keys(errors).length === 0, errors, amount, total };
}

/** Largest sendable amount (available - fee), never negative. */
export function maxSendable(available: bigint, fee: bigint): bigint {
  return available > fee ? available - fee : 0n;
}
