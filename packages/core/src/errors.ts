// FROZEN CONTRACT (scaffold).
import type { TxErrorCode } from './types.js';

/** Thrown by scaffold stubs. Remove the stub, not this class. */
export class NotImplementedError extends Error {
  constructor(what: string) {
    super(`not implemented: ${what}`);
    this.name = 'NotImplementedError';
  }
}

/** Input failed validation (parsers, decoders, bounds checks). `field` is a dotted path. */
export class ValidationError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(`${field}: ${message}`);
    this.name = 'ValidationError';
    this.field = field;
  }
}

/** A transaction was rejected by the state machine. */
export class TxError extends Error {
  readonly code: TxErrorCode;
  constructor(code: TxErrorCode, message?: string) {
    super(message ? `${code}: ${message}` : code);
    this.name = 'TxError';
    this.code = code;
  }
}

/** Canonical encoding/decoding failure. */
export class EncodingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EncodingError';
  }
}
