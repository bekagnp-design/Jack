// Validator p2p over WebSocket (`ws`), between configured peers only.
//
// Handshake v2 (both sides, symmetric, before anything else is accepted):
//   -> {t:'hello', v:2, chainId, genesisHash, pubKey, nonce, eph, name}
//        nonce: 32 random bytes; eph: a fresh X25519 public key, both new for every connection
//   -> {t:'auth', sig}  sig = Ed25519(nodeKey, domainBytes('STE/p2p/auth/v2', encode({chainId, genesisHash,
//        signer, signerNonce, signerEph, peer, peerNonce, peerEph})))
// A connection is authenticated when the peer's hello matches our chain + genesis, its pubKey is
// allowed (validator set or trusted list; for outbound dials: exactly the configured pubKey) and
// its auth signature over OUR fresh nonce AND both ephemeral keys verifies.
// Session keys: HKDF-SHA256 over X25519(myEph, peerEph), salted with both hellos, one key per
// direction. Every application frame after auth is a binary ChaCha20-Poly1305 frame with an
// implicit per-direction counter nonce. A party that only relays the handshake between two nodes
// (no keys, not even on the path) ends up with two sessions it cannot read or write: the
// signatures bind the ephemeral keys, and the DH secret never leaves the two endpoints.
// Replayed, reordered or injected frames fail the MAC and close the connection (without a ban:
// the injector is not the peer).
//
// Limits: pre-auth messages <= 4 KiB, the hello within 1.5 s, the whole handshake within 5 s;
// at most 32 unauthenticated connections (8 per IP) - when full, the OLDEST unauthenticated
// connection is evicted (preferring ones that sent no hello) instead of refusing the newcomer, so
// a flood of silent sockets cannot keep real peers out; new connections per IP are rate limited.
// Authenticated messages <= maxMessageBytes (enforced by ws); per-peer token buckets for messages
// and bytes; peers that exceed them or send too many invalid messages are disconnected and refused
// for a while. One connection per peer (duplicates resolved deterministically: keep the one dialed
// by the lower pubkey). Outbound dials reconnect with exponential backoff. Keepalive pings detect
// dead links.
import { createCipheriv, createDecipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from 'node:crypto';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import { domainBytes, encode, isHex, sign, toHex, verifyHex, type KeyPair } from '@ste/core';
import { KeyedRateLimiter, silentLogger, TokenBucket, type Logger } from './util.js';
import type { PeerConfig } from './config.js';

export const P2P_AUTH_DOMAIN = 'STE/p2p/auth/v2';
export const P2P_VERSION = 2;
const KDF_DOMAIN = 'STE/p2p/kdf/v2';
const PRE_AUTH_MAX_BYTES = 4096;
const HANDSHAKE_TIMEOUT_MS = 5000;
const HELLO_TIMEOUT_MS = 1500;
/** new inbound connections per source IP */
const CONNECT_PER_IP_PER_SEC = 4;
const CONNECT_PER_IP_BURST = 16;
const TAG_BYTES = 16;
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
  /** source IP of inbound connections (pending-slot accounting) */
  ip: string | null;
  openedAt: number;
  /** configured pubkey for outbound dials */
  expected: string | null;
  myNonce: string;
  myEph: { priv: KeyObject; pub: string };
  peerHello: { pubKey: string; nonce: string; eph: string; name: string } | null;
  /** per-direction session keys (set when authenticated) */
  session: { sendKey: Buffer; recvKey: Buffer; sendCtr: bigint; recvCtr: bigint } | null;
  authed: boolean;
  sentAuth: boolean;
  info: PeerInfo | null;
  msgs: TokenBucket;
  bytes: TokenBucket;
  invalid: number;
  alive: boolean;
  timer: NodeJS.Timeout | null;
}

const HELLO_KEYS = ['t', 'v', 'chainId', 'genesisHash', 'pubKey', 'nonce', 'eph', 'name'];
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');

export interface AuthFields {
  chainId: string;
  genesisHash: string;
  signer: string;
  signerNonce: string;
  signerEph: string;
  peer: string;
  peerNonce: string;
  peerEph: string;
}

export function authPayload(p: AuthFields): Uint8Array {
  return domainBytes(P2P_AUTH_DOMAIN, encode({ ...p }));
}

/** fresh X25519 key pair; public key as 32-byte hex */
export function ephemeralKey(): { priv: KeyObject; pub: string } {
  const { privateKey, publicKey } = generateKeyPairSync('x25519');
  const der = publicKey.export({ type: 'spki', format: 'der' });
  return { priv: privateKey, pub: der.subarray(der.length - 32).toString('hex') };
}

/**
 * Per-direction session keys from the X25519 secret, salted with both (pubKey, nonce, eph)
 * triples (sorted, so both sides compute the same salt). Throws on a degenerate DH result.
 */
export function sessionKeys(myEphPriv: KeyObject, me: { pubKey: string; nonce: string; eph: string }, peer: { pubKey: string; nonce: string; eph: string }): { sendKey: Buffer; recvKey: Buffer } {
  const peerPub = createPublicKey({ key: Buffer.concat([X25519_SPKI_PREFIX, Buffer.from(peer.eph, 'hex')]), format: 'der', type: 'spki' });
  const shared = diffieHellman({ privateKey: myEphPriv, publicKey: peerPub });
  if (shared.every((b) => b === 0)) throw new Error('degenerate key exchange');
  const sides = [`${me.pubKey}:${me.nonce}:${me.eph}`, `${peer.pubKey}:${peer.nonce}:${peer.eph}`].sort();
  const salt = createHash('sha256').update(domainBytes(KDF_DOMAIN, Buffer.from(sides.join('|'), 'utf8'))).digest();
  const key = (sender: string) => Buffer.from(hkdfSync('sha256', shared, salt, Buffer.from(`${KDF_DOMAIN}/send/${sender}`, 'utf8'), 32));
  return { sendKey: key(me.pubKey), recvKey: key(peer.pubKey) };
}

function frameNonce(ctr: bigint): Buffer {
  const n = Buffer.alloc(12);
  n.writeBigUInt64BE(ctr, 4);
  return n;
}

/** AEAD-seal one application frame (ChaCha20-Poly1305, implicit counter nonce) */
export function sealFrame(key: Buffer, ctr: bigint, plaintext: Buffer): Buffer {
  const c = createCipheriv('chacha20-poly1305', key, frameNonce(ctr), { authTagLength: TAG_BYTES });
  const body = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([body, c.getAuthTag()]);
}

/** open one frame; null if it does not authenticate */
export function openFrame(key: Buffer, ctr: bigint, frame: Buffer): Buffer | null {
  if (frame.length < TAG_BYTES) return null;
  try {
    const d = createDecipheriv('chacha20-poly1305', key, frameNonce(ctr), { authTagLength: TAG_BYTES });
    d.setAuthTag(frame.subarray(frame.length - TAG_BYTES));
    return Buffer.concat([d.update(frame.subarray(0, frame.length - TAG_BYTES)), d.final()]);
  } catch {
    return null;
  }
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
  private readonly connectLimiter = new KeyedRateLimiter(CONNECT_PER_IP_PER_SEC, CONNECT_PER_IP_BURST, 4096);
  private dialTimer: NodeJS.Timeout | null = null;
  private pingTimer: NodeJS.Timeout | null = null;
  private stopped = false;

  constructor(opts: P2POptions) {
    this.opts = opts;
    this.log = opts.log ?? silentLogger;
    this.myPub = toHex(opts.keys.pubKey);
    this.maxBytes = opts.maxMessageBytes ?? 16 * 1024 * 1024;
    // consensus needs a few dozen messages per second per peer; tx gossip and sync a few hundred
    this.rate = { msgsPerSec: 300, msgsBurst: 1000, bytesPerSec: 32 * 1024 * 1024, bytesBurst: 128 * 1024 * 1024, ...(opts.rate ?? {}) };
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
        if (!this.connectLimiter.take(ipBucket(ip)) || this.conns.size >= MAX_CONNECTIONS) {
          ws.close(1013, 'busy');
          return;
        }
        // Full pending table: evict the oldest unauthenticated inbound connection (preferring
        // ones that never sent a hello) instead of refusing the newcomer. Silent sockets would
        // otherwise keep every real validator out; a real peer finishes in one round trip.
        const pending = [...this.conns].filter((c) => !c.authed && !c.outbound);
        const fromIp = pending.filter((c) => c.ip === ipBucket(ip));
        if (fromIp.length >= MAX_PENDING_PER_IP) this.evictOldest(fromIp);
        else if (pending.length >= MAX_PENDING) this.evictOldest(pending);
        this.setup(ws, false, remote, null, ipBucket(ip));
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

  private evictOldest(list: Conn[]): void {
    const victim = [...list].sort((a, b) => Number(a.peerHello !== null) - Number(b.peerHello !== null) || a.openedAt - b.openedAt)[0];
    if (!victim) return;
    this.conns.delete(victim); // frees the slot now; the close event follows
    this.drop(victim, 1013, 'evicted: too many pending connections');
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

  private setup(ws: WebSocket, outbound: boolean, remote: string, expected: string | null, ip: string | null = null): Conn {
    const conn: Conn = {
      ws,
      outbound,
      remote,
      ip,
      openedAt: Date.now(),
      expected,
      myNonce: randomBytes(32).toString('hex'),
      myEph: ephemeralKey(),
      peerHello: null,
      session: null,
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
    const helloTimer = setTimeout(() => {
      if (!conn.peerHello && !conn.authed) this.drop(conn, 4008, 'no hello');
    }, HELLO_TIMEOUT_MS);
    helloTimer.unref();
    const sendHello = () =>
      this.sendRaw(conn, {
        t: 'hello',
        v: P2P_VERSION,
        chainId: this.opts.chainId,
        genesisHash: this.opts.genesisHash,
        pubKey: this.myPub,
        nonce: conn.myNonce,
        eph: conn.myEph.pub,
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
    // only AUTHENTICATED identities are banned (and authenticated sessions are cryptographically
    // bound to the peer's key: every frame carries a session MAC): an unauthenticated hello could
    // name any key, and banning it would let an attacker lock an honest validator out
    if (ban && conn.authed && conn.session && conn.peerHello) this.banned.set(conn.peerHello.pubKey, Date.now() + BAN_MS);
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
    let text: Buffer = buf;
    if (conn.authed) {
      // every application frame must authenticate under this session's key, in order
      const s = conn.session;
      if (!s || !isBinary) return this.drop(conn, 4006, 'unauthenticated frame');
      const plain = openFrame(s.recvKey, s.recvCtr, buf);
      if (!plain) return this.drop(conn, 4006, 'frame failed authentication'); // not the peer: no ban
      s.recvCtr++;
      text = plain;
    } else if (isBinary) return this.invalid(conn, 'binary frame before auth');
    // rate limits count only frames that are provably from the peer (or pre-auth traffic)
    if (!conn.msgs.take(1) || !conn.bytes.take(buf.length)) return this.drop(conn, 4029, 'rate limit exceeded', true);
    let msg: unknown;
    try {
      msg = JSON.parse(text.toString('utf8'));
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
      if (m.v !== P2P_VERSION) return this.drop(conn, 4002, 'unsupported protocol version');
      if (m.chainId !== this.opts.chainId || m.genesisHash !== this.opts.genesisHash) return this.drop(conn, 4001, 'different chain');
      if (!isHex(m.pubKey, 32) || !isHex(m.nonce, 32) || !isHex(m.eph, 32) || typeof m.name !== 'string' || m.name.length > 64) {
        return this.drop(conn, 4002, 'malformed hello');
      }
      const pub = m.pubKey;
      if (pub === this.myPub) return this.drop(conn, 4004, 'connected to self');
      if (conn.expected !== null && pub !== conn.expected) return this.drop(conn, 4003, 'unexpected peer key');
      if (conn.expected === null && !this.opts.isAllowed(pub)) return this.drop(conn, 4003, 'peer not allowed');
      if ((this.banned.get(pub) ?? 0) > Date.now()) return this.drop(conn, 4029, 'peer temporarily banned');
      conn.peerHello = { pubKey: pub, nonce: m.nonce as string, eph: m.eph as string, name: m.name };
      // the signature binds both ephemeral keys: relayed to anyone else it is useless, because
      // only the holder of conn.myEph can derive the session keys of this transcript
      const sig = sign(
        authPayload({
          chainId: this.opts.chainId,
          genesisHash: this.opts.genesisHash,
          signer: this.myPub,
          signerNonce: conn.myNonce,
          signerEph: conn.myEph.pub,
          peer: pub,
          peerNonce: conn.peerHello.nonce,
          peerEph: conn.peerHello.eph,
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
          signerEph: hello.eph,
          peer: this.myPub,
          peerNonce: conn.myNonce,
          peerEph: conn.myEph.pub,
        }),
        hello.pubKey,
      );
      if (!ok) return this.drop(conn, 4005, 'bad auth signature');
      try {
        const k = sessionKeys(conn.myEph.priv, { pubKey: this.myPub, nonce: conn.myNonce, eph: conn.myEph.pub }, hello);
        conn.session = { ...k, sendCtr: 0n, recvCtr: 0n };
      } catch {
        return this.drop(conn, 4005, 'key exchange failed');
      }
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

  /** seal and send one application message on an authenticated connection */
  private sendApp(conn: Conn, text: string): boolean {
    const s = conn.session;
    if (!s || conn.ws.readyState !== WebSocket.OPEN) return false;
    try {
      const frame = sealFrame(s.sendKey, s.sendCtr, Buffer.from(text, 'utf8'));
      s.sendCtr++;
      conn.ws.send(frame, { binary: true });
      return true;
    } catch {
      return false;
    }
  }

  /** send to one authenticated peer */
  send(peerId: string, msg: unknown): boolean {
    const c = this.byPeer.get(peerId);
    return c ? this.sendApp(c, typeof msg === 'string' ? msg : JSON.stringify(msg)) : false;
  }

  /** send to every authenticated peer (except one) */
  broadcast(msg: unknown, exceptPeer?: string): void {
    const text = JSON.stringify(msg);
    for (const [id, c] of this.byPeer) if (id !== exceptPeer) this.sendApp(c, text);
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

/** per-IP bucket for connection accounting: IPv6 by /64 (one host usually owns a whole /64) */
export function ipBucket(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4) return v4[1] as string;
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return `${groups.slice(0, 4).map((g) => (g || '0').toLowerCase().replace(/^0+(?=.)/, '')).join(':')}::/64`;
}
