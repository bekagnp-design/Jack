// Validator p2p over WebSocket (`ws`), between configured peers only.
//
// Handshake (both sides, symmetric, before anything else is accepted):
//   -> {t:'hello', v:1, chainId, genesisHash, pubKey, nonce, name}     (nonce: 32 random bytes, fresh per connection)
//   -> {t:'auth', sig}  sig = Ed25519(nodeKey, domainBytes('STE/p2p/auth/v1', encode({chainId, genesisHash,
//                              signer, signerNonce, peer, peerNonce})))
// A connection is authenticated when the peer's hello matches our chain + genesis, its pubKey is
// allowed (validator set or trusted list; for outbound dials: exactly the configured pubKey) and
// its auth signature over OUR fresh nonce verifies (no replay). Then application messages flow.
//
// Limits: pre-auth messages <= 4 KiB and 5 s to finish, at most 32 unauthenticated connections
// (8 per IP); authenticated messages <= maxMessageBytes
// (enforced by ws); per-peer token buckets for messages and bytes; peers that exceed them or send
// too many invalid messages are disconnected and refused for a while. One connection per peer
// (duplicates resolved deterministically: keep the one dialed by the lower pubkey). Outbound
// dials reconnect with exponential backoff. Keepalive pings detect dead links.
import { randomBytes } from 'node:crypto';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { domainBytes, encode, isHex, sign, toHex, verifyHex, type KeyPair } from '@ste/core';
import { silentLogger, TokenBucket, type Logger } from './util.js';
import type { PeerConfig } from './config.js';

export const P2P_AUTH_DOMAIN = 'STE/p2p/auth/v1';
const PRE_AUTH_MAX_BYTES = 4096;
const HANDSHAKE_TIMEOUT_MS = 5000;
const PING_INTERVAL_MS = 10_000;
const MAX_INVALID = 20;
const BAN_MS = 30_000;
const MAX_CONNECTIONS = 128;
const MAX_PENDING = 32;
const MAX_PENDING_PER_IP = 8;

export interface P2PRateLimits {
  msgsPerSec: number;
  msgsBurst: number;
  bytesPerSec: number;
  bytesBurst: number;
}

export interface P2POptions {
  chainId: string;
  genesisHash: string;
  /** node identity key (the validator key for validators) */
  keys: KeyPair;
  name: string;
  /** listen address (port 0 = ephemeral); undefined = no listener */
  listen?: { host: string; port: number };
  /** outbound peers */
  peers: PeerConfig[];
  /** is this pubkey allowed to connect (inbound) */
  isAllowed(pubKeyHex: string): boolean;
  maxMessageBytes?: number;
  rate?: Partial<P2PRateLimits>;
  /** application message from an authenticated peer (already JSON-parsed, `t` is a string) */
  onMessage(peer: PeerInfo, msg: Record<string, unknown>, bytes: number): void;
  onPeerUp?(peer: PeerInfo): void;
  onPeerDown?(peer: PeerInfo): void;
  log?: Logger;
}

export interface PeerInfo {
  /** peer pubkey hex (identity) */
  id: string;
  name: string;
  outbound: boolean;
  remote: string;
}

interface Conn {
  ws: WebSocket;
  outbound: boolean;
  remote: string;
  /** configured pubkey for outbound dials */
  expected: string | null;
  myNonce: string;
  peerHello: { pubKey: string; nonce: string; name: string } | null;
  authed: boolean;
  sentAuth: boolean;
  info: PeerInfo | null;
  msgs: TokenBucket;
  bytes: TokenBucket;
  invalid: number;
  alive: boolean;
  timer: NodeJS.Timeout | null;
}

const HELLO_KEYS = ['t', 'v', 'chainId', 'genesisHash', 'pubKey', 'nonce', 'name'];

export function authPayload(p: { chainId: string; genesisHash: string; signer: string; signerNonce: string; peer: string; peerNonce: string }): Uint8Array {
  return domainBytes(P2P_AUTH_DOMAIN, encode(p));
}

export class P2P {
  private readonly opts: P2POptions;
  private readonly log: Logger;
  private readonly myPub: string;
  private readonly rate: P2PRateLimits;
  private readonly maxBytes: number;
  private server: WebSocketServer | null = null;
  private readonly conns = new Set<Conn>();
  /** authenticated connection per peer id */
  private readonly byPeer = new Map<string, Conn>();
  private readonly banned = new Map<string, number>();
  private readonly dialState = new Map<string, { backoff: number; next: number; dialing: boolean }>();
  private dialTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(opts: P2POptions) {
    this.opts = opts;
    this.log = opts.log ?? silentLogger;
    this.myPub = toHex(opts.keys.pubKey);
    this.maxBytes = opts.maxMessageBytes ?? 16 * 1024 * 1024;
    this.rate = { msgsPerSec: 1000, msgsBurst: 5000, bytesPerSec: 32 * 1024 * 1024, bytesBurst: 128 * 1024 * 1024, ...(opts.rate ?? {}) };
  }

  get pubKey(): string {
    return this.myPub;
  }

  /** start listening (if configured) and dialing peers; resolves once the listener is bound */
  async start(): Promise<{ port: number | null }> {
    let port: number | null = null;
    if (this.opts.listen) {
      const { host } = this.opts.listen;
      const srv = new WebSocketServer({ host, port: this.opts.listen.port, maxPayload: this.maxBytes, perMessageDeflate: false });
      await new Promise<void>((resolve, reject) => {
        srv.once('listening', () => resolve());
        srv.once('error', reject);
      });
      srv.on('error', (e) => this.log.warn('p2p server error', { error: String(e) }));
      srv.on('connection', (ws, req) => {
        const ip = req.socket.remoteAddress ?? '?';
        const remote = `${ip}:${req.socket.remotePort ?? '?'}`;
        const pendingList = [...this.conns].filter((c) => !c.authed);
        const pendingFromIp = pendingList.filter((c) => !c.outbound && c.remote.startsWith(`${ip}:`)).length;
        if (this.conns.size >= MAX_CONNECTIONS || pendingList.length >= MAX_PENDING || pendingFromIp >= MAX_PENDING_PER_IP) {
          ws.close(1013, 'busy');
          return;
        }
        this.setup(ws, false, remote, null);
      });
      this.server = srv;
      const addr = srv.address();
      port = typeof addr === 'object' && addr ? addr.port : null;
    }
    for (const p of this.opts.peers) this.dialState.set(p.pubKey, { backoff: 250, next: 0, dialing: false });
    this.dialTimer = setInterval(() => this.dialLoop(), 250);
    this.pingTimer = setInterval(() => this.pingLoop(), PING_INTERVAL_MS);
    this.dialLoop();
    return { port };
  }

  private dialLoop(): void {
    if (this.stopped) return;
    const t = Date.now();
    for (const p of this.opts.peers) {
      const st = this.dialState.get(p.pubKey);
      if (!st || st.dialing || this.byPeer.has(p.pubKey) || t < st.next) continue;
      if ((this.banned.get(p.pubKey) ?? 0) > t) continue;
      st.dialing = true;
      let ws: WebSocket;
      try {
        ws = new WebSocket(p.url, { maxPayload: this.maxBytes, perMessageDeflate: false, handshakeTimeout: HANDSHAKE_TIMEOUT_MS });
      } catch (e) {
        st.dialing = false;
        st.next = t + st.backoff;
        st.backoff = Math.min(10_000, st.backoff * 2);
        this.log.warn('dial failed', { url: p.url, error: String(e) });
        continue;
      }
      const conn = this.setup(ws, true, p.url, p.pubKey);
      ws.once('close', () => {
        st.dialing = false;
        if (!conn.authed) {
          st.next = Date.now() + st.backoff + Math.floor(Math.random() * 200);
          st.backoff = Math.min(10_000, st.backoff * 2);
        } else {
          st.backoff = 250;
          st.next = Date.now() + 250;
        }
      });
      ws.on('error', () => {
        /* close follows */
      });
    }
  }

  private pingLoop(): void {
    for (const c of this.conns) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      try {
        c.ws.ping();
      } catch {
        /* closed */
      }
    }
  }

  private setup(ws: WebSocket, outbound: boolean, remote: string, expected: string | null): Conn {
    const conn: Conn = {
      ws,
      outbound,
      remote,
      expected,
      myNonce: randomBytes(32).toString('hex'),
      peerHello: null,
      authed: false,
      sentAuth: false,
      info: null,
      msgs: new TokenBucket(this.rate.msgsPerSec, this.rate.msgsBurst),
      bytes: new TokenBucket(this.rate.bytesPerSec, this.rate.bytesBurst),
      invalid: 0,
      alive: true,
      timer: null,
    };
    this.conns.add(conn);
    conn.timer = setTimeout(() => {
      if (!conn.authed) this.drop(conn, 4008, 'handshake timeout');
    }, HANDSHAKE_TIMEOUT_MS);
    const sendHello = () =>
      this.sendRaw(conn, {
        t: 'hello',
        v: 1,
        chainId: this.opts.chainId,
        genesisHash: this.opts.genesisHash,
        pubKey: this.myPub,
        nonce: conn.myNonce,
        name: this.opts.name.slice(0, 64),
      });
    if (ws.readyState === WebSocket.OPEN) sendHello();
    else ws.once('open', sendHello);
    ws.on('pong', () => {
      conn.alive = true;
    });
    ws.on('message', (data: RawData, isBinary: boolean) => this.onRaw(conn, data, isBinary));
    ws.on('close', () => this.onClose(conn));
    ws.on('error', (e) => this.log.debug('p2p socket error', { remote, error: String(e) }));
    return conn;
  }

  private onClose(conn: Conn): void {
    this.conns.delete(conn);
    if (conn.timer) clearTimeout(conn.timer);
    if (conn.info && this.byPeer.get(conn.info.id) === conn) {
      this.byPeer.delete(conn.info.id);
      this.log.info('peer disconnected', { peer: conn.info.name, id: conn.info.id.slice(0, 12) });
      this.opts.onPeerDown?.(conn.info);
    }
  }

  private drop(conn: Conn, code: number, reason: string, ban = false): void {
    // only AUTHENTICATED identities are banned: an unauthenticated hello could name any key, and
    // banning it would let an attacker lock an honest validator out
    if (ban && conn.authed && conn.peerHello) this.banned.set(conn.peerHello.pubKey, Date.now() + BAN_MS);
    this.log.warn('dropping peer connection', { remote: conn.remote, reason, peer: conn.info?.name ?? null });
    try {
      conn.ws.close(code, reason.slice(0, 100));
    } catch {
      /* already closed */
    }
    setTimeout(() => conn.ws.terminate(), 1000).unref();
  }

  private onRaw(conn: Conn, data: RawData, isBinary: boolean): void {
    conn.alive = true;
    const buf = Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer);
    if (!conn.authed && buf.length > PRE_AUTH_MAX_BYTES) return this.drop(conn, 1009, 'pre-auth message too large');
    if (!conn.msgs.take(1) || !conn.bytes.take(buf.length)) return this.drop(conn, 4029, 'rate limit exceeded', true);
    if (isBinary) return this.invalid(conn, 'binary frame');
    let msg: unknown;
    try {
      msg = JSON.parse(buf.toString('utf8'));
    } catch {
      return this.invalid(conn, 'not JSON');
    }
    if (msg === null || typeof msg !== 'object' || Array.isArray(msg) || typeof (msg as { t?: unknown }).t !== 'string') {
      return this.invalid(conn, 'no message type');
    }
    const m = msg as Record<string, unknown>;
    if (!conn.authed) return this.onHandshake(conn, m);
    if (m.t === 'hello' || m.t === 'auth') return this.invalid(conn, 'handshake after auth');
    try {
      this.opts.onMessage(conn.info as PeerInfo, m, buf.length);
    } catch (e) {
      this.log.error('message handler failed', { error: String(e) });
    }
  }

  /** count an invalid message; too many -> disconnect + ban */
  invalid(conn: Conn, why: string): void {
    conn.invalid++;
    this.log.debug('invalid p2p message', { remote: conn.remote, why });
    if (!conn.authed || conn.invalid > MAX_INVALID) this.drop(conn, 4002, `protocol violation: ${why}`, conn.authed);
  }

  /** report an invalid application message from an authenticated peer */
  reportInvalid(peerId: string, why: string): void {
    const conn = this.byPeer.get(peerId);
    if (conn) this.invalid(conn, why);
  }

  private onHandshake(conn: Conn, m: Record<string, unknown>): void {
    if (m.t === 'hello') {
      if (conn.peerHello) return this.drop(conn, 4002, 'duplicate hello');
      for (const k of Object.keys(m)) if (!HELLO_KEYS.includes(k)) return this.drop(conn, 4002, 'unknown hello field');
      if (m.v !== 1) return this.drop(conn, 4002, 'unsupported protocol version');
      if (m.chainId !== this.opts.chainId || m.genesisHash !== this.opts.genesisHash) return this.drop(conn, 4001, 'different chain');
      if (!isHex(m.pubKey, 32) || !isHex(m.nonce, 32) || typeof m.name !== 'string' || m.name.length > 64) {
        return this.drop(conn, 4002, 'malformed hello');
      }
      const pub = m.pubKey;
      if (pub === this.myPub) return this.drop(conn, 4004, 'connected to self');
      if (conn.expected !== null && pub !== conn.expected) return this.drop(conn, 4003, 'unexpected peer key');
      if (conn.expected === null && !this.opts.isAllowed(pub)) return this.drop(conn, 4003, 'peer not allowed');
      if ((this.banned.get(pub) ?? 0) > Date.now()) return this.drop(conn, 4029, 'peer temporarily banned');
      conn.peerHello = { pubKey: pub, nonce: m.nonce as string, name: m.name };
      const sig = sign(
        authPayload({
          chainId: this.opts.chainId,
          genesisHash: this.opts.genesisHash,
          signer: this.myPub,
          signerNonce: conn.myNonce,
          peer: pub,
          peerNonce: conn.peerHello.nonce,
        }),
        this.opts.keys.privKey,
      );
      this.sendRaw(conn, { t: 'auth', sig: toHex(sig) });
      conn.sentAuth = true;
      return;
    }
    if (m.t === 'auth') {
      const hello = conn.peerHello;
      if (!hello || !conn.sentAuth) return this.drop(conn, 4002, 'auth before hello');
      if (Object.keys(m).length !== 2 || !isHex(m.sig, 64)) return this.drop(conn, 4002, 'malformed auth');
      const ok = verifyHex(
        m.sig as string,
        authPayload({
          chainId: this.opts.chainId,
          genesisHash: this.opts.genesisHash,
          signer: hello.pubKey,
          signerNonce: hello.nonce,
          peer: this.myPub,
          peerNonce: conn.myNonce,
        }),
        hello.pubKey,
      );
      if (!ok) return this.drop(conn, 4005, 'bad auth signature');
      this.authenticated(conn, hello);
      return;
    }
    this.drop(conn, 4002, 'message before handshake');
  }

  private authenticated(conn: Conn, hello: { pubKey: string; name: string }): void {
    if (conn.timer) clearTimeout(conn.timer);
    conn.timer = null;
    const info: PeerInfo = { id: hello.pubKey, name: hello.name, outbound: conn.outbound, remote: conn.remote };
    const existing = this.byPeer.get(hello.pubKey);
    if (existing) {
      // keep the connection dialed by the lower pubkey; both sides reach the same decision
      const initiator = (c: Conn) => (c.outbound ? this.myPub : hello.pubKey);
      const keepNew = initiator(conn) < initiator(existing);
      const loser = keepNew ? existing : conn;
      if (!keepNew) {
        this.drop(loser, 4009, 'duplicate connection');
        return;
      }
      existing.info = null; // its close must not report the peer as down
      this.drop(existing, 4009, 'duplicate connection');
    }
    conn.authed = true;
    conn.info = info;
    this.byPeer.set(hello.pubKey, conn);
    this.log.info('peer connected', { peer: hello.name, id: hello.pubKey.slice(0, 12), outbound: conn.outbound });
    this.opts.onPeerUp?.(info);
  }

  private sendRaw(conn: Conn, msg: unknown): boolean {
    if (conn.ws.readyState !== WebSocket.OPEN) return false;
    try {
      conn.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  /** send to one authenticated peer */
  send(peerId: string, msg: unknown): boolean {
    const c = this.byPeer.get(peerId);
    return c ? this.sendRaw(c, typeof msg === 'string' ? msg : JSON.stringify(msg)) : false;
  }

  /** send to every authenticated peer (except one) */
  broadcast(msg: unknown, exceptPeer?: string): void {
    const text = JSON.stringify(msg);
    for (const [id, c] of this.byPeer) if (id !== exceptPeer) this.sendRaw(c, text);
  }

  peers(): PeerInfo[] {
    return [...this.byPeer.values()].map((c) => c.info as PeerInfo);
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.dialTimer) clearInterval(this.dialTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    for (const c of this.conns) {
      if (c.timer) clearTimeout(c.timer);
      c.ws.terminate();
    }
    this.conns.clear();
    this.byPeer.clear();
    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise<void>((r) => srv.close(() => r()));
    }
  }
}
