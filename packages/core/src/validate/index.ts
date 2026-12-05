// OWNER: core-chain agent. Strict parsers: unknown JSON (wire form, see encoding/json.ts) -> typed
// values. Reject unknown fields, wrong types, out-of-range numbers, bad hex/addresses, oversize
// strings. Throw ValidationError with a dotted field path. Used by node RPC, p2p and server.
import { NotImplementedError } from '../errors.js';
import type { Block, ConsensusMessage, GenesisConfig, SignedTx, Tx } from '../types.js';

/** Structural + bounds validation of a Tx (no state, no signature). Throws ValidationError. */
export function validateTxShape(_tx: Tx): void {
  throw new NotImplementedError('validateTxShape');
}

export function parseTx(_json: unknown): Tx {
  throw new NotImplementedError('parseTx');
}

export function parseSignedTx(_json: unknown): SignedTx {
  throw new NotImplementedError('parseSignedTx');
}

export function parseBlock(_json: unknown): Block {
  throw new NotImplementedError('parseBlock');
}

export function parseConsensusMessage(_json: unknown): ConsensusMessage {
  throw new NotImplementedError('parseConsensusMessage');
}

export function parseGenesis(_json: unknown): GenesisConfig {
  throw new NotImplementedError('parseGenesis');
}
