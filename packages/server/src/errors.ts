// REST error model (docs/API.md section 2): HTTP status + {"error":{"code","message","details"}}.

export type ApiErrorCode =
  | 'BAD_REQUEST'
  | 'OTP_INVALID'
  | 'OTP_EXPIRED'
  | 'PASSKEY_FAILED'
  | 'HASH_MISMATCH'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_REGISTERED'
  | 'NOT_FOUND'
  | 'PHONE_ALREADY_REGISTERED'
  | 'CONFLICT'
  | 'CAPTION_TOO_LONG'
  | 'CAPTION_INVALID'
  | 'VIDEO_TOO_LONG'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'RATE_LIMITED'
  | 'CHAIN_UNAVAILABLE'
  | 'INTERNAL';

const STATUS: Record<ApiErrorCode, number> = {
  BAD_REQUEST: 400,
  OTP_INVALID: 400,
  OTP_EXPIRED: 400,
  PASSKEY_FAILED: 400,
  HASH_MISMATCH: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_REGISTERED: 403,
  NOT_FOUND: 404,
  PHONE_ALREADY_REGISTERED: 409,
  CONFLICT: 409,
  CAPTION_TOO_LONG: 400,
  CAPTION_INVALID: 400,
  VIDEO_TOO_LONG: 400,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  RATE_LIMITED: 429,
  CHAIN_UNAVAILABLE: 502,
  INTERNAL: 500,
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown>;
  /** seconds, only for RATE_LIMITED */
  readonly retryAfterSec: number | undefined;

  constructor(code: ApiErrorCode, message: string, details: Record<string, unknown> = {}, retryAfterSec?: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
    this.retryAfterSec = retryAfterSec;
  }

  toBody(): { error: { code: ApiErrorCode; message: string; details: Record<string, unknown> } } {
    return { error: { code: this.code, message: this.message, details: this.details } };
  }
}

export function badRequest(message: string, field?: string): ApiError {
  return new ApiError('BAD_REQUEST', message, field === undefined ? {} : { field });
}

export function rateLimited(retryAfterSec: number): ApiError {
  return new ApiError('RATE_LIMITED', 'too many requests, try again later', { retryAfterSec }, retryAfterSec);
}
