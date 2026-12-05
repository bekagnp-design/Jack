// Test harness for the core state machine: a single-process chain driven by buildBlock +
// applyBlock with REAL precommit signatures from dev validator keys. DEV KEYS ONLY.
import { expect } from 'vitest';
import {
  addressFromPubKey,
  applyBlock,
  attestationSigningBytes,
  blockHash,
  buildBlock,
  buildGenesis,
  createState,
  devKey,
  governanceSigningBytes,
  hashDomain,
  sign,
  signTx,
  STE,
  stateRoot,
  supplyInvariant,
  toHex,
  utf8Encode,
  voteSigningBytes,
  type ApplyBlockResult,
  type Block,
  type ChainParamsOverrides,
  type ChainState,
  type Commit,
  type Evidence,
  type GenesisConfig,
  type KeyPair,
  type RegistrationAttestation,
  type SignedTx,
  type Tx,
  type TxBody,
  type ValidatorInfo,
  type ValidatorSetChangePayload,
  type KeysChangePayload,
} from '@ste/core';

export const CHAIN_ID = 'ste-test-1';
export const GENESIS_TIME = 1_800_000_000_000;

export interface User {
  label: string;
  keys: KeyPair;
  pubKey: string;
  address: string;
}

export function user(label: string): User {
  const keys = devKey(`test/user/${label}`);
  return { label, keys, pubKey: toHex(keys.pubKey), address: addressFromPubKey(keys.pubKey) };
}

export function validatorInfo(keys: KeyPair, name: string): ValidatorInfo {
  return { address: addressFromPubKey(keys.pubKey), pubKey: toHex(keys.pubKey), power: 1, name };
}

export function phoneHash(label: string): string {
  return hashDomain('STE/test/phone', utf8Encode(label));
}

export function contentHash(label: string): string {
  return hashDomain('STE/test/content', utf8Encode(label));
}

/** Small chain for tests: 10-block epochs, 5-block cases, 3 reports open a case. */
export const TEST_OVERRIDES: ChainParamsOverrides = {
  epochLengthBlocks: 10,
  maxTxLifetimeBlocks: 50,
  attestationTtlBlocks: 20,
  moderation: { votingPeriodBlocks: 5, reportThreshold: 3, quorumWeight: 10n * STE },
};

/** Two-level merge of params overrides (nested groups merged, `mining.points` too). */
export function mergeOverrides(a: ChainParamsOverrides, b: ChainParamsOverrides): ChainParamsOverrides {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const prev = out[k];
    if (v && typeof v === 'object' && prev && typeof prev === 'object') {
      const merged: Record<string, unknown> = { ...(prev as object), ...(v as object) };
      if (k === 'mining' && (prev as { points?: object }).points && (v as { points?: object }).points) {
        merged.points = { ...(prev as { points: object }).points, ...(v as { points: object }).points };
      }
      out[k] = merged;
    } else out[k] = v;
  }
  return out as ChainParamsOverrides;
}

export interface ChainOptions {
  validators?: number;
  params?: ChainParamsOverrides;
  chainId?: string;
}

export class TestChain {
  readonly genesis: GenesisConfig;
  readonly validatorKeys: KeyPair[];
  readonly registrar: KeyPair;
  readonly oracle: KeyPair;
  readonly governance: KeyPair[];
  state: ChainState;
  lastCommit: Commit | null = null;
  timeMs = GENESIS_TIME;
  /** per-address nonce for txs built but not yet in a block */
  private pendingNonce = new Map<string, number>();
  /** which validator indexes sign the next commits (default: all) */
  signers: number[] | null = null;
  readonly blocks: Block[] = [];

  constructor(opts: ChainOptions = {}) {
    const n = opts.validators ?? 4;
    this.validatorKeys = Array.from({ length: n }, (_, i) => devKey(`test/validator/${i}`));
    this.registrar = devKey('test/registrar');
    this.oracle = devKey('test/oracle');
    this.governance = [0, 1, 2].map((i) => devKey(`test/gov/${i}`));
    this.genesis = buildGenesis({
      chainId: opts.chainId ?? CHAIN_ID,
      genesisTimeMs: GENESIS_TIME,
      params: mergeOverrides(TEST_OVERRIDES, opts.params ?? {}),
      validators: this.validatorKeys.map((k, i) => validatorInfo(k, `v${i}`)),
      registrars: [toHex(this.registrar.pubKey)],
      moderationOracles: [toHex(this.oracle.pubKey)],
      governance: { members: this.governance.map((k) => toHex(k.pubKey)), threshold: 2 },
    });
    this.state = createState(this.genesis);
  }

  get params() {
    return this.state.params;
  }

  get height(): number {
    return this.state.height;
  }

  /** Build the next tx of `who` (nonce tracked across unconfirmed txs). */
  tx(who: User | KeyPair, body: TxBody, over: Partial<Pick<Tx, 'nonce' | 'fee' | 'expiry' | 'chainId'>> = {}): SignedTx {
    const keys = 'keys' in who ? who.keys : who;
    const from = addressFromPubKey(keys.pubKey);
    const confirmed = this.state.accounts.get(from)?.nonce ?? 0;
    const nonce = over.nonce ?? Math.max(confirmed, this.pendingNonce.get(from) ?? 0);
    if (over.nonce === undefined) this.pendingNonce.set(from, nonce + 1);
    const tx = {
      chainId: over.chainId ?? this.state.chainId,
      from,
      nonce,
      fee: over.fee ?? (body.type === 'transfer' ? this.params.transferFee : 0n),
      expiry: over.expiry ?? this.state.height + 20,
      ...body,
    } as Tx;
    return signTx(tx, keys.privKey);
  }

  /** Forget a built-but-unused tx so the next tx() reuses its nonce. */
  unqueue(stx: SignedTx): void {
    if (this.pendingNonce.get(stx.tx.from) === stx.tx.nonce + 1) this.pendingNonce.set(stx.tx.from, stx.tx.nonce);
  }

  attest(u: User, phone = u.label, height = this.state.height): RegistrationAttestation {
    const payload = { chainId: this.state.chainId, pubKey: u.pubKey, phoneHash: phoneHash(phone), height, registrar: toHex(this.registrar.pubKey) };
    return { ...payload, sig: toHex(sign(attestationSigningBytes(payload), this.registrar.privKey)) };
  }

  registerTx(u: User, phone = u.label): SignedTx {
    return this.tx(u, { type: 'register', attestation: this.attest(u, phone) });
  }

  postTx(u: User, label: string): SignedTx {
    const h = contentHash(label);
    return this.tx(u, { type: 'post', contentHash: h, mediaRef: `srv:${h}`, mediaType: 'image', category: 'humor', size: 1000 });
  }

  governanceApprovals(payload: ValidatorSetChangePayload | KeysChangePayload, members: number[]) {
    return members.map((i) => ({
      member: toHex(this.governance[i]!.pubKey),
      sig: toHex(sign(governanceSigningBytes(payload), this.governance[i]!.privKey)),
    }));
  }

  /** Real precommit commit for the last applied block, signed by `signers` (validator indexes). */
  commitFor(block: Block, signers: number[] | null = this.signers, round = block.header.round): Commit {
    const hash = blockHash(block.header);
    const idx = signers ?? this.validatorKeys.map((_, i) => i);
    const sigs = idx
      .map((i) => {
        const k = this.validatorKeys[i]!;
        const msg = voteSigningBytes({ chainId: this.state.chainId, type: 'precommit', height: block.header.height, round, blockHash: hash });
        return { validator: addressFromPubKey(k.pubKey), sig: toHex(sign(msg, k.privKey)) };
      })
      .sort((a, b) => (a.validator < b.validator ? -1 : 1));
    return { height: block.header.height, round, blockHash: hash, sigs };
  }

  proposer(): string {
    const vs = [...this.state.validators].sort((a, b) => (a.address < b.address ? -1 : 1));
    return vs[(this.state.height + 1) % vs.length]!.address;
  }

  /**
   * Build a block from `txs` (all must be valid unless allowSkip), re-apply it through applyBlock,
   * check both paths agree and the supply invariant, and advance the chain.
   */
  block(txs: SignedTx[] = [], opts: { allowSkip?: boolean; evidence?: Evidence[] } = {}) {
    this.timeMs += this.params.blockTimeMs;
    const built = buildBlock(this.state, {
      candidates: txs,
      proposer: this.proposer(),
      round: 0,
      timeMs: this.timeMs,
      lastCommit: this.lastCommit,
      evidence: opts.evidence ?? [],
    });
    if (!opts.allowSkip) expect(built.skipped, JSON.stringify(built.skipped)).toEqual([]);
    const applied = applyBlock(this.state, built.block);
    if (!applied.ok) throw new Error(`applyBlock failed: ${applied.error}`);
    expect(stateRoot(applied.state)).toBe(built.block.header.stateRoot);
    expect(stateRoot(built.state)).toBe(built.block.header.stateRoot);
    expect(applied.state.lastBlockHash).toBe(built.state.lastBlockHash);
    const inv = supplyInvariant(applied.state);
    expect(inv.ok, `supply invariant at ${applied.state.height}`).toBe(true);
    this.state = applied.state;
    this.blocks.push(built.block);
    this.lastCommit = this.commitFor(built.block);
    this.pendingNonce.clear();
    return { ...applied, built } as Extract<ApplyBlockResult, { ok: true }> & { built: typeof built };
  }

  /** Apply empty blocks until the given height. */
  advanceTo(height: number): void {
    while (this.state.height < height) this.block();
  }

  /** Apply empty blocks until the current epoch has ended (state.height is an epoch end). */
  advanceToEpochEnd() {
    const L = this.params.epochLengthBlocks;
    const target = Math.ceil((this.state.height + 1) / L) * L;
    let last: ReturnType<TestChain['block']> | null = null;
    while (this.state.height < target) last = this.block();
    return last!;
  }
}

/** Register users in one block. */
export function registerAll(chain: TestChain, users: User[]): void {
  chain.block(users.map((u) => chain.registerTx(u)));
}

/** Deterministic PRNG for property tests (mulberry32). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
