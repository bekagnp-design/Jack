// OWNER: consensus agent. In-memory multi-validator network on VIRTUAL time.
// Fully synchronous and deterministic for a given seed: used by tests, the explorer's
// in-browser mode and the mobile app's demo mode (no servers). DEV KEYS ONLY.
//
// Model:
// - N validators, each with its own consensus engine (src/consensus), its own copy of the
//   chain state and block validation (adapter.applyBlock), all wired through a virtual network
//   with seeded per-message latency, random drops, partitions and per-node online/offline.
// - Transactions: one shared mempool (models instant tx gossip). Proposers reap it.
// - Block sync: every `syncIntervalMs` a node that is behind a reachable peer receives
//   `{kind:'commit'}` catch-up messages (block + commit certificate) over the same network.
// - Byzantine modes: `byzantine` validators equivocate (two different proposals when they
//   propose, two conflicting votes for every vote, sent to different halves of the network);
//   `silent` validators run but never send anything.
// - "offline" = the node keeps running its timers but is cut off from the network.
// - The state machine is pluggable (`adapter`): the real one (A1's src/state) when available,
//   else the small dev ledger in ./adapter.ts.
import { DOMAIN } from '../constants.js';
import { toHex, utf8Encode } from '../bytes.js';
import { addressFromPubKey, devKey, hashDomain, sign, verifyHex } from '../crypto/index.js';
import { attestationSigningBytes, blockHash, evidenceHash, makeTx, proposalSigningBytes, signTx, voteSigningBytes } from '../encoding/ids.js';
import { epochEndHeight, epochOf, mergeParams, testParams } from '../genesis/params.js';
import { wilsonLowerBoundPpm } from '../rewards/index.js';
import { createEngine, type ConsensusEngine, type ConsensusTimeouts, type SigVerifier } from '../consensus/index.js';
import { Mempool } from '../mempool/index.js';
import { coreChainAdapter, devLedgerAdapter, isCoreChainAvailable, type ChainAdapter, type SimGenesisInput } from './adapter.js';
import { EventQueue, Prng } from './network.js';
import type { ChainNotification, ChainQuerySource, PostView, SubmitResult, TxLookup } from '../rpc/types.js';
import type {
  Address,
  ApplyBlockResult,
  Block,
  ChainParamsOverrides,
  ChainState,
  Commit,
  ConsensusMessage,
  EpochResult,
  Evidence,
  GenesisConfig,
  Hash,
  Height,
  KeyPair,
  Post,
  PubKeyHex,
  RegistrationAttestation,
  ReportReason,
  SignedTx,
  Tx,
  TxBody,
  TxReceipt,
  ValidatorInfo,
  Vote,
} from '../types.js';

export * from './adapter.js';
export * from './network.js';
export * from '../mempool/index.js';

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
  /**
   * demo accounts registered (dev registrar attestation) in the first block; default 0.
   * Under Proof of Taste they start with 0 STE and earn by mining rewards (core state machine only).
   */
  demoAccounts?: number;
  /** validator indexes that never send any message (silent byzantine / mute) */
  silent?: number[];
  /** state machine: 'auto' (default: core if implemented, else dev ledger), 'core', 'dev-ledger' or a custom adapter */
  adapter?: 'auto' | 'core' | 'dev-ledger' | ChainAdapter;
  /** consensus timeouts (default: propose 3000, prevote/precommit 1000, delta 500, commit = params.blockTimeMs) */
  timeouts?: Partial<ConsensusTimeouts>;
  /** how often lagging nodes are offered catch-up blocks (virtual ms, default 1000) */
  syncIntervalMs?: number;
  /** debug log of every engine */
  log?: (node: number, msg: string, data?: Record<string, unknown>) => void;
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

export interface SimNodeStatus {
  index: number;
  name: string;
  address: Address;
  height: Height;
  round: number;
  step: string;
  online: boolean;
  byzantine: boolean;
  silent: boolean;
  /** adapter.stateRoot of the node's committed state */
  stateRoot: Hash;
  lastBlockHash: Hash;
}

export interface SafetyViolation {
  height: Height;
  hashA: Hash;
  hashB: Hash;
  node: number;
}

export interface NetworkStats {
  sent: number;
  dropped: number;
  delivered: number;
}

export interface Simulator extends ChainQuerySource {
  readonly chainId: string;
  readonly genesis: GenesisConfig;
  readonly dev: SimulatorDev;
  /** which state machine runs: 'core' or 'dev-ledger' (or a custom adapter's name) */
  readonly adapterName: string;
  /** virtual clock (ms) */
  now(): number;
  /** validate (checkTx) and add to every validator's mempool */
  submitTx(stx: SignedTx): SubmitResult;
  /** advance virtual time by `ms`, delivering messages and firing timers in order (do not call from a listener) */
  tick(ms: number): void;
  /** alias of tick */
  advance(ms: number): void;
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
  /** commit certificate stored for `height` */
  getCommit(height: Height): Commit | undefined;
  /** partition the network: a message passes only if sender and receiver share a group; null heals */
  setPartition(groups: number[][] | null): void;
  /** change latency / drop rate at runtime */
  setNetwork(net: { minDelayMs?: number; maxDelayMs?: number; dropPercent?: number }): void;
  /** per-validator view (height, round, step, state root) */
  nodes(): SimNodeStatus[];
  /** committed state of one validator */
  nodeState(index: number): ChainState;
  /** block hash validator `index` committed at `height` (undefined if not yet) */
  nodeBlockHash(index: number, height: Height): Hash | undefined;
  /** conflicting commits observed (must stay empty while byzantine power < 1/3) */
  safetyViolations(): SafetyViolation[];
  /** evidence reported by any engine (deduplicated) */
  detectedEvidence(): Evidence[];
  networkStats(): NetworkStats;
  /** adapter.stateRoot of the latest committed state */
  stateRoot(): Hash;
}

interface ChainEntry {
  block: Block;
  commit: Commit;
  hash: Hash;
  receipts: TxReceipt[];
  epochResult: EpochResult | null;
}

type AppliedOk = Extract<ApplyBlockResult, { ok: true }>;

interface SimNode {
  index: number;
  name: string;
  keys: KeyPair;
  address: Address;
  pubKey: PubKeyHex;
  state: ChainState;
  hashes: Hash[];
  valHistory: Map<Height, ValidatorInfo[]>;
  cache: Map<Hash, AppliedOk>;
  engine: ConsensusEngine | null;
  online: boolean;
  silent: boolean;
  byzantine: boolean;
  /** byzantine: alternative block hash per "height/round" */
  alt: Map<string, Hash>;
}

const SYNC_BATCH = 16;
const VERIFY_CACHE_MAX = 50_000;

export function createSimulator(opts: SimulatorOptions = {}): Simulator {
  const n = opts.validators ?? 4;
  if (!Number.isSafeInteger(n) || n < 1 || n > 100) throw new Error('validators must be 1..100');
  const seed = opts.seed ?? 'ste-sim';
  const chainId = opts.chainId ?? 'ste-sim-1';
  const genesisTimeMs = opts.genesisTimeMs ?? 1_800_000_000_000;
  const params = mergeParams(testParams(), opts.params ?? {});
  const net = { minDelayMs: 5, maxDelayMs: 50, dropPercent: 0, ...(opts.network ?? {}) };
  const syncIntervalMs = opts.syncIntervalMs ?? 1000;
  const prng = new Prng(`${seed}/network`);
  const queue = new EventQueue();
  let now = genesisTimeMs;

  // ---- dev keys + genesis ------------------------------------------------------
  const validatorKeys = Array.from({ length: n }, (_, i) => devKey(`${seed}/validator/${i}`));
  const registrar = devKey(`${seed}/registrar`);
  const oracle = devKey(`${seed}/oracle`);
  const governance = [0, 1, 2].map((i) => devKey(`${seed}/governance/${i}`));
  const validators: ValidatorInfo[] = validatorKeys.map((k, i) => ({
    address: addressFromPubKey(k.pubKey),
    pubKey: toHex(k.pubKey),
    power: 1,
    name: `validator-${i}`,
  }));
  const allocAddr = (label: string): Address => addressFromPubKey(devKey(`${seed}/alloc/${label}`).pubKey);
  const genesisInput: SimGenesisInput = {
    chainId,
    genesisTimeMs,
    params,
    validators,
    registrars: [toHex(registrar.pubKey)],
    moderationOracles: [toHex(oracle.pubKey)],
    governance: { members: governance.map((k) => toHex(k.pubKey)), threshold: 2 },
    allocationAddresses: {
      team: allocAddr('team'),
      validators_ecosystem: allocAddr('validators_ecosystem'),
      liquidity: allocAddr('liquidity'),
      treasury_community: allocAddr('treasury_community'),
      partners_airdrops: allocAddr('partners_airdrops'),
    },
  };
  const adapter: ChainAdapter = pickAdapter(opts.adapter ?? 'auto', genesisInput);
  const genesis = adapter.buildGenesis(genesisInput);
  const genesisState = adapter.createState(genesis);

  // ---- shared signature cache (verification is a pure function) ----------------------
  const verifyCache = new Map<string, boolean>();
  const cachedVerify: SigVerifier = (sig, msg, pub) => {
    const key = `${sig}${pub}${toHex(msg)}`;
    const hit = verifyCache.get(key);
    if (hit !== undefined) return hit;
    const ok = verifyHex(sig, msg, pub);
    if (verifyCache.size >= VERIFY_CACHE_MAX) verifyCache.clear();
    verifyCache.set(key, ok);
    return ok;
  };

  // ---- global (observer) chain ------------------------------------------------------
  const chain: ChainEntry[] = []; // chain[h-1]
  const byHash = new Map<Hash, Height>();
  const txIndex = new Map<Hash, TxLookup>();
  const addrIndex = new Map<Address, TxLookup[]>();
  let globalState = genesisState;
  const violations: SafetyViolation[] = [];
  const evidenceSeen = new Map<Hash, Evidence>();
  const stats: NetworkStats = { sent: 0, dropped: 0, delivered: 0 };
  const mempool = new Mempool();
  const simListeners = new Set<(ev: SimulatorEvent) => void>();
  const chainListeners = new Set<(n: ChainNotification) => void>();
  let partition: number[][] | null = null;

  const byz = new Set(opts.byzantine ?? []);
  const silent = new Set(opts.silent ?? []);
  const offline = new Set(opts.offline ?? []);

  const nodes: SimNode[] = validatorKeys.map((k, i) => ({
    index: i,
    name: `validator-${i}`,
    keys: k,
    address: (validators[i] as ValidatorInfo).address,
    pubKey: toHex(k.pubKey),
    state: genesisState,
    hashes: [''],
    valHistory: new Map([[1, validatorsFor(genesisState, 1)]]),
    cache: new Map(),
    engine: null,
    online: !offline.has(i),
    silent: silent.has(i),
    byzantine: byz.has(i),
    alt: new Map(),
  }));

  function validatorsFor(state: ChainState, height: Height): ValidatorInfo[] {
    const p = state.pendingValidators;
    return p && p.effectiveHeight === height ? p.validators : state.validators;
  }

  function emitSim(ev: SimulatorEvent): void {
    for (const l of [...simListeners]) {
      try {
        l(ev);
      } catch {
        /* listener errors never break the chain */
      }
    }
  }

  function emitChain(nf: ChainNotification): void {
    for (const l of [...chainListeners]) {
      try {
        l(nf);
      } catch {
        /* ignore */
      }
    }
  }

  // ---- network ------------------------------------------------------------------------

  function canTalk(a: number, b: number): boolean {
    if (!partition) return true;
    return partition.some((g) => g.includes(a) && g.includes(b));
  }

  function send(from: SimNode, to: SimNode, msg: ConsensusMessage): void {
    if (from.index === to.index || !from.online || from.silent || !to.online || !canTalk(from.index, to.index)) return;
    stats.sent++;
    if (prng.chance(net.dropPercent)) {
      stats.dropped++;
      return;
    }
    const delay = prng.range(net.minDelayMs, net.maxDelayMs);
    queue.push(now + delay, () => {
      if (!to.online || !to.engine) return;
      stats.delivered++;
      to.engine.handleMessage(msg, from.name);
    });
  }

  function broadcast(from: SimNode, msg: ConsensusMessage): void {
    if (from.byzantine) {
      byzantineBroadcast(from, msg);
      return;
    }
    for (const to of nodes) send(from, to, msg);
  }

  /** equivocation: conflicting proposal/vote to half of the peers (and both votes to everyone, in opposite order) */
  function byzantineBroadcast(from: SimNode, msg: ConsensusMessage): void {
    const peers = nodes.filter((x) => x.index !== from.index);
    if (msg.kind === 'proposal' && msg.proposal.polRound === -1) {
      const p = msg.proposal;
      let altMsg: ConsensusMessage | null = null;
      try {
        const alt = adapter.buildBlock(from.state, {
          candidates: [],
          proposer: from.address,
          round: p.round,
          timeMs: p.block.header.timeMs + 1,
          lastCommit: p.block.lastCommit,
          evidence: [],
        }).block;
        const altHash = blockHash(alt.header);
        const sig = toHex(sign(proposalSigningBytes({ chainId, height: p.height, round: p.round, polRound: -1, blockHash: altHash }), from.keys.privKey));
        from.alt.set(`${p.height}/${p.round}`, altHash);
        altMsg = { kind: 'proposal', proposal: { ...p, block: alt, sig } };
      } catch {
        altMsg = null;
      }
      peers.forEach((to, k) => send(from, to, k % 2 === 1 && altMsg ? altMsg : msg));
      return;
    }
    if (msg.kind === 'vote') {
      const v = msg.vote;
      const altKey = from.alt.get(`${v.height}/${v.round}`);
      let altHash: Hash | null;
      if (altKey !== undefined && altKey !== v.blockHash) altHash = altKey;
      else if (v.blockHash !== null) altHash = null;
      else altHash = hashDomain('STE/sim/fake-block/v1', utf8Encode(`${v.height}/${v.round}/${v.type}`));
      const sig = toHex(sign(voteSigningBytes({ chainId, type: v.type, height: v.height, round: v.round, blockHash: altHash }), from.keys.privKey));
      const altVote: Vote = { ...v, blockHash: altHash, sig };
      const altMsg: ConsensusMessage = { kind: 'vote', vote: altVote };
      peers.forEach((to, k) => {
        if (k % 2 === 0) {
          send(from, to, msg);
          send(from, to, altMsg);
        } else {
          send(from, to, altMsg);
          send(from, to, msg);
        }
      });
      return;
    }
    for (const to of peers) send(from, to, msg);
  }

  function syncRound(): void {
    for (const lagging of nodes) {
      if (!lagging.online || !lagging.engine) continue;
      const h = lagging.state.height;
      let best: SimNode | null = null;
      for (const peer of nodes) {
        if (peer.index === lagging.index || !peer.online || peer.silent || !canTalk(peer.index, lagging.index)) continue;
        if (peer.state.height > h && (!best || peer.state.height > best.state.height)) best = peer;
      }
      if (!best) continue;
      const top = Math.min(best.state.height, h + SYNC_BATCH, chain.length);
      for (let x = h + 1; x <= top; x++) {
        const e = chain[x - 1] as ChainEntry;
        send(best, lagging, { kind: 'commit', block: e.block, commit: e.commit });
      }
    }
    queue.push(now + syncIntervalMs, syncRound);
  }

  // ---- per-node application -------------------------------------------------------------

  function makeEngine(node: SimNode): ConsensusEngine {
    return createEngine({
      chainId,
      validators: validatorsFor(node.state, node.state.height + 1),
      privKey: node.keys.privKey,
      height: node.state.height + 1,
      lastCommit: null,
      lastBlockTimeMs: node.state.lastBlockTimeMs,
      maxClockDriftMs: params.maxClockDriftMs,
      verifySig: cachedVerify,
      timeouts: { commitMs: params.blockTimeMs, ...(opts.timeouts ?? {}) },
      now: () => now,
      timers: {
        setTimeout: (cb, ms) => queue.push(now + ms, cb),
        clearTimeout: (h) => queue.cancel(h as number),
      },
      app: {
        validatorsAt(height) {
          if (height === node.state.height + 1) return validatorsFor(node.state, height);
          return node.valHistory.get(height) ?? node.state.validators;
        },
        createProposalBlock(_height, round, timeMs, lastCommit, evidence) {
          return adapter.buildBlock(node.state, {
            candidates: mempool.reap(node.state.params.maxBlockTxs),
            proposer: node.address,
            round,
            timeMs,
            lastCommit,
            evidence,
          }).block;
        },
        validateProposalBlock(block) {
          const hash = blockHash(block.header);
          if (node.cache.has(hash)) return { ok: true };
          const r = adapter.applyBlock(node.state, block);
          if (!r.ok) return { ok: false, reason: r.error };
          node.cache.set(hash, r);
          return { ok: true };
        },
      },
      onBroadcast: (msg) => broadcast(node, msg),
      onCommit: (block, commit) => onNodeCommit(node, block, commit),
      onEvidence: (ev) => {
        const key = evidenceHash(ev);
        if (!evidenceSeen.has(key)) evidenceSeen.set(key, ev);
      },
      ...(opts.log ? { log: (msg: string, data?: Record<string, unknown>) => opts.log?.(node.index, msg, data) } : {}),
    });
  }

  function onNodeCommit(node: SimNode, block: Block, commit: Commit): void {
    const hash = blockHash(block.header);
    let res = node.cache.get(hash);
    if (!res) {
      const r = adapter.applyBlock(node.state, block);
      if (!r.ok) throw new Error(`validator ${node.index} cannot apply committed block ${block.header.height}: ${r.error}`);
      res = r;
    }
    node.cache.clear();
    node.state = res.state;
    const h = block.header.height;
    node.hashes[h] = hash;
    node.valHistory.set(h + 1, validatorsFor(node.state, h + 1));
    node.valHistory.delete(h - 1000);
    recordGlobal(node, block, commit, hash, res);
  }

  function recordGlobal(node: SimNode, block: Block, commit: Commit, hash: Hash, res: AppliedOk): void {
    const h = block.header.height;
    const existing = chain[h - 1];
    if (existing) {
      if (existing.hash !== hash) violations.push({ height: h, hashA: existing.hash, hashB: hash, node: node.index });
      return;
    }
    if (h !== chain.length + 1) return; // cannot happen: a node commits h only after h-1
    chain.push({ block, commit, hash, receipts: res.receipts, epochResult: res.epochResult });
    byHash.set(hash, h);
    globalState = res.state;

    const lookups: TxLookup[] = [];
    block.txs.forEach((stx, index) => {
      const receipt = res.receipts[index] as TxReceipt;
      const lk: TxLookup = { txId: receipt.txId, stx, height: h, index, blockHash: hash, timeMs: block.header.timeMs, receipt };
      txIndex.set(lk.txId, lk);
      for (const a of involved(stx.tx)) {
        const list = addrIndex.get(a);
        if (list) list.push(lk);
        else addrIndex.set(a, [lk]);
      }
      lookups.push(lk);
    });

    mempool.removeIncluded(block.txs);
    const dropped = mempool.recheck((stx, pendingNonce) =>
      adapter.checkTx(globalState, stx, pendingNonce === undefined ? {} : { pendingNonce }),
    );

    emitSim({ type: 'block', block, blockHash: hash });
    emitChain({
      topic: 'blocks',
      block: { height: h, hash, timeMs: block.header.timeMs, round: block.header.round, proposer: block.header.proposer, txCount: block.txs.length },
    });
    for (const lk of lookups) {
      emitSim({ type: 'tx_included', txId: lk.txId, height: h });
      emitChain({ topic: 'txs', tx: lk });
      for (const ev of lk.receipt.events) {
        if (ev.type === 'post_created') {
          const post = globalState.posts.get(ev.postId);
          if (post) emitChain({ topic: 'posts', post: postView(post) });
        }
      }
    }
    for (const d of dropped) emitSim({ type: 'tx_rejected', txId: d.txId, code: d.code });
    if (res.epochResult) {
      emitSim({ type: 'epoch_ended', epoch: res.epochResult.epoch, height: h });
      emitChain({ topic: 'epochs', result: res.epochResult });
    }
  }

  function involved(tx: Tx): Address[] {
    if (tx.type === 'transfer' && tx.to !== tx.from) return [tx.from, tx.to];
    return [tx.from];
  }

  function postView(post: Post): PostView {
    let scorePpm = 0;
    try {
      scorePpm = wilsonLowerBoundPpm(post.likes, post.dislikes);
    } catch {
      scorePpm = 0; // rewards module not implemented yet
    }
    return { ...post, scorePpm, finalRank: null };
  }

  // ---- start --------------------------------------------------------------------------------

  for (const node of nodes) node.engine = makeEngine(node);

  // ---- transactions -------------------------------------------------------------------------

  function submitTx(stx: SignedTx): SubmitResult {
    const res = mempool.add(stx, (s, pendingNonce) => adapter.checkTx(globalState, s, pendingNonce === undefined ? {} : { pendingNonce }));
    if (!res.accepted) emitSim({ type: 'tx_rejected', txId: res.txId, code: res.code });
    return res;
  }

  function buildAndSign(body: TxBody, keys: KeyPair): SignedTx {
    const from = addressFromPubKey(keys.pubKey);
    const st = globalState;
    const nonce = mempool.pendingNonce(from) ?? st.accounts.get(from)?.nonce ?? 0;
    const fee = body.type === 'transfer' ? st.params.transferFee : 0n;
    const tx = makeTx(body, { chainId, from, nonce, fee, expiry: st.height + st.params.maxTxLifetimeBlocks }) as Tx;
    return signTx(tx, keys.privKey);
  }

  function attestRegistration(pubKey: PubKeyHex, phoneHash: Hash): RegistrationAttestation {
    const payload = { chainId, pubKey, phoneHash, height: globalState.height, registrar: toHex(registrar.pubKey) };
    return { ...payload, sig: toHex(sign(attestationSigningBytes(payload), registrar.privKey)) };
  }

  const demoAccounts: DemoAccount[] = [];
  for (let i = 0; i < (opts.demoAccounts ?? 0); i++) {
    const label = `demo-${i}`;
    const keys = devKey(`${seed}/demo/${i}`);
    const address = addressFromPubKey(keys.pubKey);
    demoAccounts.push({ label, address, keys });
    const phoneHash = hashDomain(DOMAIN.phone, utf8Encode(`${seed}/demo-phone/${i}`));
    const stx = buildAndSign({ type: 'register', attestation: attestRegistration(toHex(keys.pubKey), phoneHash) }, keys);
    submitTx(stx);
  }

  // start consensus after the demo registrations are in the mempool (so block 1 carries them)
  for (const node of nodes) node.engine?.start();
  queue.push(now + syncIntervalMs, syncRound);

  // ---- time ------------------------------------------------------------------------------------

  let running = false;
  function runUntil(limit: number, done: () => boolean): boolean {
    if (running) throw new Error('simulator: tick/advance called re-entrantly (e.g. from a subscribe listener)');
    running = true;
    try {
      for (;;) {
        if (done()) return true;
        const t = queue.peekTime();
        if (t === null || t > limit) return false;
        const ev = queue.pop();
        if (!ev) return false;
        now = ev.time;
        ev.fn();
      }
    } finally {
      running = false;
    }
  }

  function tick(ms: number): void {
    if (!Number.isSafeInteger(ms) || ms < 0) throw new Error('tick: ms must be a non-negative integer');
    const limit = now + ms;
    runUntil(limit, () => false);
    now = limit;
  }

  function advanceBlocks(count: number, maxVirtualMs?: number): void {
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('advanceBlocks: count must be a non-negative integer');
    const target = chain.length + count;
    const budget = maxVirtualMs ?? 60_000 + count * 30_000;
    const deadline = now + budget;
    if (!runUntil(deadline, () => chain.length >= target)) {
      now = Math.max(now, deadline);
      throw new Error(`liveness: only reached height ${chain.length} of ${target} within ${budget} virtual ms`);
    }
  }

  const dev: SimulatorDev = {
    validatorKeys,
    registrar,
    oracle,
    governance,
    demoAccounts,
    attestRegistration,
    buildAndSign,
    oracleFlag(postId, reason, score) {
      return submitTx(buildAndSign({ type: 'moderation_flag', postId, reason, score }, oracle));
    },
  };

  return {
    chainId,
    genesis,
    dev,
    adapterName: adapter.name,
    now: () => now,
    submitTx,
    tick,
    advance: tick,
    advanceBlocks,
    advanceToEpochEnd() {
      const h = chain.length;
      const end = epochEndHeight(epochOf(h + 1, params.epochLengthBlocks), params.epochLengthBlocks);
      advanceBlocks(end - h);
    },
    getState: () => globalState,
    getHeight: () => chain.length,
    getBlock: (height) => chain[height - 1]?.block,
    getCommit: (height) => chain[height - 1]?.commit,
    getBlockByHash(hash) {
      const h = byHash.get(hash);
      return h === undefined ? undefined : chain[h - 1]?.block;
    },
    getTx: (id) => txIndex.get(id),
    getAccountTxs(address, limit, beforeHeight) {
      const list = addrIndex.get(address) ?? [];
      const out: TxLookup[] = [];
      for (let i = list.length - 1; i >= 0 && out.length < limit; i--) {
        const lk = list[i] as TxLookup;
        if (beforeHeight === undefined || lk.height < beforeHeight) out.push(lk);
      }
      return out;
    },
    getMempool: () => mempool.list().map((e) => e.stx),
    onChainEvent(listener) {
      chainListeners.add(listener);
      return () => {
        chainListeners.delete(listener);
      };
    },
    nodeInfo: () => ({ nodeVersion: `ste-simulator/0.1.0 (${adapter.name})`, syncing: false }),
    setOnline(i, online) {
      const node = nodes[i];
      if (!node) throw new Error(`no validator ${i}`);
      node.online = online;
    },
    subscribe(listener) {
      simListeners.add(listener);
      return () => {
        simListeners.delete(listener);
      };
    },
    setPartition(groups) {
      if (groups !== null) {
        for (const g of groups) for (const i of g) if (!Number.isSafeInteger(i) || i < 0 || i >= n) throw new Error(`bad validator index ${i}`);
      }
      partition = groups === null ? null : groups.map((g) => [...g]);
    },
    setNetwork(x) {
      if (x.minDelayMs !== undefined) net.minDelayMs = x.minDelayMs;
      if (x.maxDelayMs !== undefined) net.maxDelayMs = x.maxDelayMs;
      if (x.dropPercent !== undefined) net.dropPercent = x.dropPercent;
    },
    nodes: () =>
      nodes.map((node) => {
        const st = node.engine?.status();
        return {
          index: node.index,
          name: node.name,
          address: node.address,
          height: node.state.height,
          round: st?.round ?? 0,
          step: st?.step ?? 'propose',
          online: node.online,
          byzantine: node.byzantine,
          silent: node.silent,
          stateRoot: adapter.stateRoot(node.state),
          lastBlockHash: node.state.lastBlockHash,
        };
      }),
    nodeState(i) {
      const node = nodes[i];
      if (!node) throw new Error(`no validator ${i}`);
      return node.state;
    },
    nodeBlockHash(i, height) {
      return nodes[i]?.hashes[height];
    },
    safetyViolations: () => [...violations],
    detectedEvidence: () => [...evidenceSeen.values()],
    networkStats: () => ({ ...stats }),
    stateRoot: () => adapter.stateRoot(globalState),
  };
}

function pickAdapter(choice: NonNullable<SimulatorOptions['adapter']>, probe: SimGenesisInput): ChainAdapter {
  if (typeof choice === 'object') return choice;
  if (choice === 'core') return coreChainAdapter;
  if (choice === 'dev-ledger') return devLedgerAdapter;
  return isCoreChainAvailable(probe) ? coreChainAdapter : devLedgerAdapter;
}
