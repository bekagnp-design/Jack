// SteNode: one validator or full (RPC) node.
//   ChainStore (block log + snapshots) -> committed state
//   core consensus engine (real timers / clock) <-> P2P (consensus msgs, tx gossip, block sync)
//   NodeMempool (checkTx against committed state)
//   JSON-RPC server (core createRpcHandler over this node as ChainQuerySource)
import { join } from 'node:path';
import {
  applyBlock,
  blockBodyMismatch,
  blockHash,
  blockSummary,
  buildBlock,
  createEngine,
  createRpcHandler,
  parseBlock,
  parseCommit,
  parseConsensusMessage,
  parseSignedTx,
  postViewOf,
  toJson,
  ValidationError,
  type ApplyBlockResult,
  type Block,
  type ChainNotification,
  type ChainQuerySource,
  type ChainState,
  type Commit,
  type ConsensusEngine,
  type GenesisConfig,
  type Hash,
  type Height,
  type SignedTx,
  type SubmitResult,
  type TxLookup,
  type ValidatorInfo,
} from '@ste/core';
import type { NodeConfig } from './config.js';
import type { LoadedKey } from './keys.js';
import { NodeMempool } from './mempool.js';
import { P2P, type PeerInfo } from './p2p.js';
import { startRpcServer, type RpcServer } from './rpc-server.js';
import { SignGuard } from './sign-guard.js';
import { ChainStore } from './storage/store.js';
import { KeyedRateLimiter, NODE_VERSION, silentLogger, type Logger } from './util.js';

type AppliedOk = Extract<ApplyBlockResult, { ok: true }>;

/** blocks per sync response */
const SYNC_BATCH = 32;
const SYNC_MAX_BYTES = 8 * 1024 * 1024;
const SYNC_TIMEOUT_MS = 5000;
const STATUS_INTERVAL_MS = 1000;
/** behind the best credible peer by more than this -> "syncing" (RPC refuses writes) */
const SYNCING_LAG = 3;
/** a peer that announced a height and then did not serve it is not believed for this long (doubles per failure) */
const DISTRUST_BASE_MS = 5_000;
const DISTRUST_MAX_MS = 10 * 60_000;
/**
 * Consensus messages per peer: a validator sends a proposal and two votes per round plus
 * rebroadcasts, so a few dozen per second is plenty. Each costs an Ed25519 verify (~0.1-1 ms):
 * the budget caps the CPU one peer can burn; messages over it are dropped unverified.
 */
const CONS_MSGS_PER_SEC = 50;
const CONS_MSGS_BURST = 200;

export interface NodeOptions {
  /** node home directory (data dir and relative paths resolve here) */
  home: string;
  config: NodeConfig;
  genesis: GenesisConfig;
  key: LoadedKey;
  log?: Logger;
  /** called when the node cannot continue safely (e.g. disk failure); default: log + stop */
  onFatal?: (e: unknown) => void;
}

export interface NodeStatus {
  name: string;
  mode: 'validator' | 'full';
  address: string;
  height: Height;
  lastBlockHash: Hash;
  peers: { name: string; id: string; height: number }[];
  syncing: boolean;
  mempool: number;
  round: number;
  step: string;
}

export class SteNode implements ChainQuerySource {
  readonly config: NodeConfig;
  readonly genesis: GenesisConfig;
  readonly log: Logger;
  readonly store: ChainStore;
  readonly mempool: NodeMempool;
  readonly isValidator: boolean;
  private readonly key: LoadedKey;
  private readonly home: string;
  private engine: ConsensusEngine | null = null;
  private p2p: P2P | null = null;
  private rpc: RpcServer | null = null;
  private readonly guard: SignGuard | null;
  private readonly listeners = new Set<(n: ChainNotification) => void>();
  private readonly proposalCache = new Map<Hash, AppliedOk>();
  private readonly valHistory = new Map<Height, ValidatorInfo[]>();
  /** heights peers CLAIM in 'status' (unproven); see credibleHeight */
  private readonly peerHeights = new Map<string, { height: number; name: string }>();
  /** peers that failed to serve a height they announced: ignored until `until`, penalty doubles */
  private readonly distrust = new Map<string, { until: number; penaltyMs: number }>();
  private readonly consLimiter = new KeyedRateLimiter(CONS_MSGS_PER_SEC, CONS_MSGS_BURST, 1024);
  private sync: { peer: string; from: number; deadline: number } | null = null;
  /** block-sync requests served per peer (each can cost up to SYNC_BATCH blocks of disk reads) */
  private readonly syncServeLimiter = new KeyedRateLimiter(20, 40, 1000);
  private statusTimer: NodeJS.Timeout | null = null;
  private stopped = false;
  private readonly onFatal: (e: unknown) => void;
  rpcPort: number | null = null;
  p2pPort: number | null = null;

  constructor(opts: NodeOptions) {
    this.config = opts.config;
    this.genesis = opts.genesis;
    this.key = opts.key;
    this.home = opts.home;
    this.log = opts.log ?? silentLogger;
    this.onFatal =
      opts.onFatal ??
      ((e) => {
        this.log.error('FATAL', { error: e instanceof Error ? (e.stack ?? e.message) : String(e) });
        void this.stop();
      });
    const dataDir = join(this.home, this.config.dataDir);
    this.store = ChainStore.open(dataDir, this.genesis, {
      snapshotInterval: this.config.storage.snapshotInterval,
      log: (m, d) => this.log.warn(m, d),
    });
    const r = this.store.recovery;
    this.log.info('chain recovered', { height: r.height, fromSnapshot: r.fromSnapshot, replayed: r.replayedBlocks, truncatedBytes: r.truncatedBytes });
    this.mempool = new NodeMempool(this.config.mempool);
    const inSet = this.genesis.validators.some((v) => v.pubKey === this.key.pubKey) || this.state().validators.some((v) => v.pubKey === this.key.pubKey);
    this.isValidator = this.config.mode === 'validator';
    if (this.isValidator && !inSet) this.log.warn('node key is not in the validator set: it will only follow the chain', { address: this.key.address });
    this.guard = this.isValidator ? new SignGuard(join(dataDir, 'sign_state.json'), this.key.address) : null;
  }

  private state(): ChainState {
    return this.store.state;
  }

  private validatorsFor(state: ChainState, height: Height): ValidatorInfo[] {
    const p = state.pendingValidators;
    return p && p.effectiveHeight === height ? p.validators : state.validators;
  }

  // ---- lifecycle ------------------------------------------------------------------------------

  async start(): Promise<void> {
    const st = this.state();
    const params = st.params;
    this.valHistory.set(st.height + 1, this.validatorsFor(st, st.height + 1));
    const lastCommit = st.height === 0 ? null : (this.store.getCommit(st.height) ?? null);
    if (st.height > 0 && !lastCommit) throw new Error(`no commit stored for height ${st.height}`);

    this.engine = createEngine({
      chainId: st.chainId,
      validators: this.validatorsFor(st, st.height + 1),
      ...(this.isValidator ? { privKey: this.key.keys.privKey } : {}),
      height: st.height + 1,
      lastCommit,
      lastBlockTimeMs: st.lastBlockTimeMs,
      maxClockDriftMs: params.maxClockDriftMs,
      timeouts: { commitMs: params.blockTimeMs, ...this.config.consensus.timeouts },
      now: () => Date.now(),
      timers: {
        setTimeout: (cb, ms) => setTimeout(() => this.guarded(cb), ms),
        clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout),
      },
      app: {
        validatorsAt: (height) => {
          const s = this.state();
          if (height === s.height + 1) return this.validatorsFor(s, height);
          return this.valHistory.get(height) ?? s.validators;
        },
        createProposalBlock: (_height, round, timeMs, lc, evidence) => {
          return buildBlock(this.state(), {
            candidates: this.mempool.reap(this.state().params.maxBlockTxs),
            proposer: this.key.address,
            round,
            timeMs,
            lastCommit: lc,
            evidence,
          }).block;
        },
        validateProposalBlock: (block) => {
          const hash = blockHash(block.header);
          if (this.proposalCache.has(hash)) return { ok: true };
          const res = applyBlock(this.state(), block);
          if (!res.ok) return { ok: false, reason: res.error };
          if (this.proposalCache.size > 64) this.proposalCache.clear();
          this.proposalCache.set(hash, res);
          return { ok: true };
        },
      },
      onBroadcast: (msg) => {
        if (this.guard && !this.guard.allow(msg)) {
          this.log.warn('double-sign prevented: not sending a conflicting message', { kind: msg.kind });
          return;
        }
        this.p2p?.broadcast({ t: 'cons', m: toJson(msg) });
      },
      onCommit: (block, commit) => this.onCommit(block, commit),
      onEvidence: (ev) => this.log.warn('equivocation detected', { validator: ev.voteA.validator, height: ev.voteA.height }),
      log: (msg, data) => this.log.debug(`engine: ${msg}`, data),
    });

    const allowed = new Set<string>([...this.genesis.validators.map((v) => v.pubKey), ...this.config.p2p.trustedPeers]);
    this.p2p = new P2P({
      chainId: st.chainId,
      genesisHash: st.genesisHash,
      keys: this.key.keys,
      name: this.config.name,
      ...(this.config.p2p.port > 0 ? { listen: { host: this.config.p2p.host, port: this.config.p2p.port } } : {}),
      peers: this.config.p2p.peers,
      isAllowed: (pub) => allowed.has(pub) || this.state().validators.some((v) => v.pubKey === pub),
      // no message needs to be bigger than one full block (JSON roughly doubles the binary size)
      maxMessageBytes: Math.min(this.config.p2p.maxMessageBytes, 2 * params.maxBlockTxs * params.maxTxBytes + 1024 * 1024),
      onMessage: (peer, msg, bytes) => this.guarded(() => this.onPeerMessage(peer, msg, bytes)),
      onPeerUp: (peer) => this.p2p?.send(peer.id, this.statusMsg()),
      onPeerDown: (peer) => {
        // the distrust record stays (keyed by identity): reconnecting does not clear a penalty
        this.peerHeights.delete(peer.id);
        if (this.sync?.peer === peer.id) this.sync = null;
      },
      log: this.log.child('p2p'),
    });
    const { port } = await this.p2p.start();
    this.p2pPort = port;

    if (this.config.rpc.enabled) {
      const handler = createRpcHandler(this);
      this.rpc = await startRpcServer({
        handler,
        host: this.config.rpc.host,
        port: this.config.rpc.port,
        corsOrigins: this.config.rpc.corsOrigins,
        maxBodyBytes: this.config.rpc.maxBodyBytes,
        ratePerSec: this.config.rpc.ratePerSec,
        rateBurst: this.config.rpc.rateBurst,
        maxWsConnections: this.config.rpc.maxWsConnections,
        maxWsPerIp: this.config.rpc.maxWsPerIp,
        health: () => ({ name: this.config.name, height: this.state().height, syncing: this.isSyncing(), peers: this.p2p?.peers().length ?? 0 }),
        log: this.log.child('rpc'),
      });
      this.rpcPort = this.rpc.port;
    }

    this.statusTimer = setInterval(() => this.guarded(() => this.tickStatus()), STATUS_INTERVAL_MS);
    this.engine.start();
    this.log.info('node started', {
      name: this.config.name,
      mode: this.config.mode,
      address: this.key.address,
      height: st.height,
      p2p: this.p2pPort,
      rpc: this.rpcPort,
    });
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.engine?.stop();
    if (this.statusTimer) clearInterval(this.statusTimer);
    await this.rpc?.close().catch(() => {});
    await this.p2p?.stop().catch(() => {});
    try {
      this.store.snapshotNow();
    } catch (e) {
      this.log.warn('final snapshot failed', { error: String(e) });
    }
    this.store.close();
    this.log.info('node stopped', { height: this.state().height });
  }

  private guarded(fn: () => void): void {
    if (this.stopped) return;
    try {
      fn();
    } catch (e) {
      this.onFatal(e);
    }
  }

  // ---- commit path ------------------------------------------------------------------------------

  private onCommit(block: Block, commit: Commit): void {
    const hash = blockHash(block.header);
    // the cache below is keyed by header hash: re-check that this body is the one it validated
    const mismatch = blockBodyMismatch(block);
    if (mismatch !== null) throw new Error(`committed block ${block.header.height} body does not match its header: ${mismatch}`);
    let res = this.proposalCache.get(hash);
    if (!res) {
      const r = applyBlock(this.state(), block);
      if (!r.ok) throw new Error(`cannot apply committed block ${block.header.height}: ${r.error}`);
      res = r;
    }
    this.proposalCache.clear();
    // persist first (fsync), then act on it
    this.store.append(block, commit, res.receipts, res.state);
    const h = block.header.height;
    this.valHistory.set(h + 1, this.validatorsFor(res.state, h + 1));
    this.valHistory.delete(h - 1000);
    this.mempool.afterCommit(block.txs, res.state);
    this.log.debug('committed', { height: h, txs: block.txs.length, round: commit.round });
    if (h % 100 === 0) this.log.info('height', { height: h, peers: this.p2p?.peers().length ?? 0 });
    this.notify(block, hash, res);
    this.p2p?.broadcast(this.statusMsg());
  }

  private notify(block: Block, hash: Hash, res: AppliedOk): void {
    if (this.listeners.size === 0) return;
    const h = block.header.height;
    this.emit({ topic: 'blocks', block: blockSummary(block, hash) });
    block.txs.forEach((stx, index) => {
      const receipt = res.receipts[index];
      if (!receipt) return;
      const lk: TxLookup = { txId: receipt.txId, stx, height: h, index, blockHash: hash, timeMs: block.header.timeMs, receipt };
      this.emit({ topic: 'txs', tx: lk });
      for (const ev of receipt.events) {
        if (ev.type === 'post_created') {
          const post = res.state.posts.get(ev.postId);
          if (post) this.emit({ topic: 'posts', post: postViewOf(res.state, post) });
        }
      }
    });
    if (res.epochResult) this.emit({ topic: 'epochs', result: res.epochResult });
  }

  private emit(n: ChainNotification): void {
    for (const l of [...this.listeners]) {
      try {
        l(n);
      } catch (e) {
        this.log.warn('subscription listener failed', { error: String(e) });
      }
    }
  }

  // ---- p2p --------------------------------------------------------------------------------------

  private statusMsg(): Record<string, unknown> {
    const st = this.state();
    return { t: 'status', height: st.height, hash: st.lastBlockHash };
  }

  private tickStatus(): void {
    this.p2p?.broadcast(this.statusMsg());
    if (this.sync && Date.now() > this.sync.deadline) {
      this.distrustHeight(this.sync.peer);
      this.sync = null;
    }
    this.maybeSync();
  }

  /** a peer's claimed height, or null while it is distrusted for not serving an earlier claim */
  private credibleHeight(peerId: string): number | null {
    const p = this.peerHeights.get(peerId);
    if (!p) return null;
    const d = this.distrust.get(peerId);
    if (d && Date.now() < d.until) return null;
    return p.height;
  }

  private bestPeer(): { id: string; height: number } | null {
    let best: { id: string; height: number } | null = null;
    for (const id of this.peerHeights.keys()) {
      const h = this.credibleHeight(id);
      if (h !== null && (!best || h > best.height)) best = { id, height: h };
    }
    return best;
  }

  /**
   * A peer that announced a height but did not deliver a valid next block is ignored for a
   * penalty that doubles on every failure (5 s .. 10 min) and survives its later status messages
   * and reconnects. Otherwise one lying peer could keep this node "syncing" (RPC refuses writes)
   * and be picked as the only sync source forever. Serving a verified block resets the penalty.
   */
  private distrustHeight(peerId: string): void {
    const prev = this.distrust.get(peerId);
    const penaltyMs = prev ? Math.min(DISTRUST_MAX_MS, prev.penaltyMs * 2) : DISTRUST_BASE_MS;
    this.distrust.set(peerId, { until: Date.now() + penaltyMs, penaltyMs });
    if (this.distrust.size > 4096) this.distrust.delete(this.distrust.keys().next().value as string);
    this.log.debug('peer did not serve its announced height', { peer: this.peerHeights.get(peerId)?.name ?? peerId.slice(0, 12), penaltyMs });
  }

  /**
   * "Syncing" (RPC refuses writes) only while a credible peer is ahead by more than SYNCING_LAG.
   * A claim stops being credible as soon as the peer fails to serve it (see distrustHeight).
   */
  isSyncing(): boolean {
    const best = this.bestPeer();
    return best !== null && best.height > this.state().height + SYNCING_LAG;
  }

  private maybeSync(): void {
    if (this.sync || !this.p2p) return;
    const best = this.bestPeer();
    const h = this.state().height;
    if (!best || best.height <= h) return;
    const count = Math.min(SYNC_BATCH, best.height - h);
    this.sync = { peer: best.id, from: h + 1, deadline: Date.now() + SYNC_TIMEOUT_MS };
    this.p2p.send(best.id, { t: 'getBlocks', from: h + 1, count });
  }

  private onPeerMessage(peer: PeerInfo, msg: Record<string, unknown>, _bytes: number): void {
    const p2p = this.p2p as P2P;
    switch (msg.t) {
      case 'cons': {
        // per-peer budget BEFORE any parsing or signature work
        if (!this.consLimiter.take(peer.id)) return;
        let m;
        try {
          m = parseConsensusMessage(msg.m);
        } catch (e) {
          p2p.reportInvalid(peer.id, `bad consensus message: ${e instanceof ValidationError ? e.field : 'parse'}`);
          return;
        }
        const verdict = this.engine?.handleMessage(m, peer.name);
        // bad signatures / tampered bodies are never sent by an honest peer: count them (ban)
        if (verdict === 'invalid') p2p.reportInvalid(peer.id, `invalid consensus ${m.kind}`);
        return;
      }
      case 'tx': {
        let stx: SignedTx;
        try {
          stx = parseSignedTx(msg.tx);
        } catch {
          p2p.reportInvalid(peer.id, 'bad tx');
          return;
        }
        const res = this.mempool.add(stx, this.state());
        if (res.accepted) p2p.broadcast({ t: 'tx', tx: msg.tx }, peer.id);
        return;
      }
      case 'status': {
        const height = msg.height;
        if (typeof height !== 'number' || !Number.isSafeInteger(height) || height < 0) {
          p2p.reportInvalid(peer.id, 'bad status');
          return;
        }
        this.peerHeights.set(peer.id, { height, name: peer.name });
        this.maybeSync();
        return;
      }
      case 'getBlocks': {
        const from = msg.from;
        const count = msg.count;
        if (!Number.isSafeInteger(from) || !Number.isSafeInteger(count) || (from as number) < 1 || (count as number) < 1 || (count as number) > SYNC_BATCH) {
          p2p.reportInvalid(peer.id, 'bad getBlocks');
          return;
        }
        if (!this.syncServeLimiter.take(peer.id)) return; // too many sync requests: ignore
        const items: unknown[] = [];
        let size = 0;
        for (let h = from as number; h < (from as number) + (count as number) && h <= this.store.height; h++) {
          const rec = this.store.record(h);
          if (!rec) break;
          const item = { block: toJson(rec.block), commit: toJson(rec.commit) };
          size += JSON.stringify(item).length;
          if (items.length > 0 && size > SYNC_MAX_BYTES) break;
          items.push(item);
        }
        p2p.send(peer.id, { t: 'blocks', items });
        return;
      }
      case 'blocks': {
        const items = msg.items;
        if (!Array.isArray(items) || items.length > SYNC_BATCH) {
          p2p.reportInvalid(peer.id, 'bad blocks');
          return;
        }
        // only the peer we asked may answer, and only once per request (no unsolicited blocks)
        if (this.sync?.peer !== peer.id) return;
        this.sync = null;
        const startHeight = this.state().height;
        let stale = items.length > 0;
        for (const it of items) {
          let block: Block;
          let commit: Commit;
          try {
            const o = it as { block?: unknown; commit?: unknown };
            block = parseBlock(o.block);
            commit = parseCommit(o.commit);
          } catch {
            p2p.reportInvalid(peer.id, 'bad block in sync');
            return;
          }
          if (blockBodyMismatch(block) !== null) {
            p2p.reportInvalid(peer.id, 'sync block body does not match its header');
            break;
          }
          if (block.header.height > this.state().height) stale = false;
          if (block.header.height !== this.state().height + 1) continue;
          const before = this.state().height;
          // the engine verifies the commit certificate and the block, then decides it (onCommit)
          const verdict = this.engine?.handleMessage({ kind: 'commit', block, commit }, peer.name);
          if (verdict === 'invalid') p2p.reportInvalid(peer.id, 'invalid block or commit in sync');
          if (this.state().height === before) break; // rejected: stop this batch
        }
        if (this.state().height === startHeight) {
          // blocks we already have (consensus got there first) are not a failure to serve
          if (!stale) this.distrustHeight(peer.id);
        } else this.distrust.delete(peer.id); // proven: it served verified blocks above our height
        this.maybeSync();
        return;
      }
      default:
        p2p.reportInvalid(peer.id, 'unknown message type');
    }
  }

  // ---- ChainQuerySource (RPC) --------------------------------------------------------------------

  getState(): ChainState {
    return this.state();
  }

  getBlock(height: Height): Block | undefined {
    return this.store.getBlock(height);
  }

  getBlockByHash(hash: Hash): Block | undefined {
    const h = this.store.heightOf(hash);
    return h === undefined ? undefined : this.store.getBlock(h);
  }

  getTx(txId: Hash): TxLookup | undefined {
    return this.store.getTx(txId);
  }

  getAccountTxs(address: string, limit: number, beforeHeight?: Height): TxLookup[] {
    return this.store.getAccountTxs(address, limit, beforeHeight);
  }

  submitTx(stx: SignedTx): SubmitResult {
    const res = this.mempool.add(stx, this.state());
    if (res.accepted) this.p2p?.broadcast({ t: 'tx', tx: toJson(stx) });
    return res;
  }

  getMempool(): SignedTx[] {
    return this.mempool.list();
  }

  onChainEvent(listener: (n: ChainNotification) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  nodeInfo(): { nodeVersion: string; syncing: boolean } {
    return { nodeVersion: NODE_VERSION, syncing: this.isSyncing() };
  }

  status(): NodeStatus {
    const st = this.state();
    const es = this.engine?.status();
    return {
      name: this.config.name,
      mode: this.config.mode,
      address: this.key.address,
      height: st.height,
      lastBlockHash: st.lastBlockHash,
      peers: (this.p2p?.peers() ?? []).map((p) => ({ name: p.name, id: p.id, height: this.peerHeights.get(p.id)?.height ?? -1 })),
      syncing: this.isSyncing(),
      mempool: this.mempool.size,
      round: es?.round ?? 0,
      step: es?.step ?? 'propose',
    };
  }
}
