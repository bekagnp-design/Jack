// OWNER: consensus agent. In-memory multi-validator network on VIRTUAL time.
// Fully synchronous and deterministic for a given seed: used by tests, the explorer's
// in-browser mode and the mobile app's demo mode (no servers). DEV KEYS ONLY.
import { NotImplementedError } from '../errors.js';
import type { ChainQuerySource } from '../rpc/types.js';
import type {
  Address,
  Block,
  ChainParamsOverrides,
  ChainState,
  GenesisConfig,
  Hash,
  Height,
  KeyPair,
  PubKeyHex,
  RegistrationAttestation,
  SignedTx,
  ReportReason,
  TxBody,
} from '../types.js';
import type { SubmitResult, TxLookup } from '../rpc/types.js';

export interface SimulatorOptions {
  /** number of validators (default 4) */
  validators?: number;
  /** default: testParams() (10-block epochs) */
  params?: ChainParamsOverrides;
  /** all dev keys derive from this (default 'ste-sim') -> same seed, same chain */
  seed?: string;
  chainId?: string; // default 'ste-sim-1'
  genesisTimeMs?: number; // default 1_800_000_000_000
  /** virtual network: per-message delay drawn from a seeded PRNG in [min,max]; drop percent 0..100 */
  network?: { minDelayMs?: number; maxDelayMs?: number; dropPercent?: number };
  /** validator indexes that start offline (crash faults) */
  offline?: number[];
  /** validator indexes that equivocate (double-sign) for tests */
  byzantine?: number[];
  /** pre-registered demo accounts with funds (welcome bonus) created in the first blocks; default 0 */
  demoAccounts?: number;
}

export interface DemoAccount {
  label: string;
  address: Address;
  keys: KeyPair;
}

export type SimulatorEvent =
  | { type: 'block'; block: Block; blockHash: Hash }
  | { type: 'tx_included'; txId: Hash; height: Height }
  | { type: 'epoch_ended'; epoch: number; height: Height }
  | { type: 'tx_rejected'; txId: Hash | null; code: string };

export interface SimulatorDev {
  readonly validatorKeys: KeyPair[];
  readonly registrar: KeyPair;
  readonly oracle: KeyPair;
  readonly governance: KeyPair[];
  readonly demoAccounts: DemoAccount[];
  /** registrar attestation for a pubkey + phoneHash at the current height (demo onboarding) */
  attestRegistration(pubKey: PubKeyHex, phoneHash: Hash): RegistrationAttestation;
  /** fill chainId/from/nonce(=next incl. mempool)/fee/expiry, sign, return */
  buildAndSign(body: TxBody, keys: KeyPair): SignedTx;
  /** submit a moderation_flag from the dev oracle */
  oracleFlag(postId: Hash, reason: ReportReason, score: number): SubmitResult;
}

export interface Simulator extends ChainQuerySource {
  readonly chainId: string;
  readonly genesis: GenesisConfig;
  readonly dev: SimulatorDev;
  /** virtual clock (ms) */
  now(): number;
  /** validate (checkTx) and add to every validator's mempool */
  submitTx(stx: SignedTx): SubmitResult;
  /** advance virtual time by `ms`, delivering messages and firing timers in order */
  tick(ms: number): void;
  /** advance until `n` more blocks are committed; throws if not reached within maxVirtualMs (liveness) */
  advanceBlocks(n: number, maxVirtualMs?: number): void;
  /** advance until the current epoch has ended */
  advanceToEpochEnd(): void;
  /** latest committed state (treat as read-only) */
  getState(): ChainState;
  getHeight(): Height;
  getBlock(height: Height): Block | undefined;
  getTx(txId: Hash): TxLookup | undefined;
  getMempool(): SignedTx[];
  setOnline(validatorIndex: number, online: boolean): void;
  /** returns unsubscribe */
  subscribe(listener: (ev: SimulatorEvent) => void): () => void;
}

export function createSimulator(_opts: SimulatorOptions = {}): Simulator {
  throw new NotImplementedError('createSimulator');
}
