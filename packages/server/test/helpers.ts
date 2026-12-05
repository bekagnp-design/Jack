// Test harness: real core simulator chain + server (in-memory) + a software WebAuthn authenticator.
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto';
import {
  addressFromPubKey,
  createSimulator,
  httpAuthSigningBytes,
  keygen,
  sign,
  toHex,
  txId,
  type KeyPair,
  type Simulator,
  type TxBody,
} from '@ste/core';
import { createChainClient, type ChainClient } from '../src/chain/client.js';
import { sourceRpcCaller } from '../src/chain/source.js';
import { testConfig, type ServerConfig } from '../src/config.js';
import { MemorySmsProvider } from '../src/registrar/sms.js';
import { createServer, type ServerDeps, type SteServer } from '../src/server.js';

export const ORIGIN = 'http://localhost:8081';
export const RP_ID = 'localhost';

export interface Clock {
  t: number;
  now: () => number;
}

export function makeClock(start = 1_900_000_000_000): Clock {
  const c: Clock = { t: start, now: () => c.t };
  return c;
}

export interface Harness {
  sim: Simulator;
  server: SteServer;
  clock: Clock;
  sms: MemorySmsProvider;
  chain: ChainClient;
  close(): Promise<void>;
}

export async function makeHarness(
  opts: { config?: Partial<ServerConfig>; deps?: Partial<ServerDeps>; sim?: Simulator; chain?: ChainClient } = {},
): Promise<Harness> {
  const sim = opts.sim ?? createSimulator({ seed: 'srv-test', chainId: 'ste-test-1' });
  const clock = makeClock();
  // a dev (code-echoing) SMS provider is refused outside dev mode
  const sms = new MemorySmsProvider(opts.config?.devMode ?? true);
  const chain = opts.chain ?? createChainClient(sourceRpcCaller(sim));
  const server = await createServer(testConfig({ origins: [ORIGIN], rpId: RP_ID, ...opts.config }), {
    keys: { registrar: sim.dev.registrar, oracle: sim.dev.oracle, pepper: new Uint8Array(32).fill(7) },
    chain,
    sms,
    now: clock.now,
    ...opts.deps,
  });
  return { sim, server, clock, sms, chain, close: () => server.close() };
}

// ---- signed requests ------------------------------------------------------------------------

export function signedHeaders(
  keys: KeyPair,
  method: string,
  path: string,
  body: Uint8Array | string,
  timestampMs: number,
): Record<string, string> {
  const raw = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  const address = addr(keys);
  const msg = httpAuthSigningBytes({
    method,
    path,
    bodySha256: createHash('sha256').update(raw).digest('hex'),
    timestampMs,
    address,
  });
  return {
    'x-ste-address': address,
    'x-ste-pubkey': toHex(keys.pubKey),
    'x-ste-timestamp': String(timestampMs),
    'x-ste-signature': toHex(sign(msg, keys.privKey)),
  };
}

export function addr(keys: KeyPair): string {
  return addressFromPubKey(keys.pubKey);
}

// ---- minimal CBOR encoder (enough for WebAuthn attestation objects / COSE keys) ----------------

type Cbor = number | string | Uint8Array | Cbor[] | Map<Cbor, Cbor>;

function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n];
  if (n < 256) return [(major << 5) | 24, n];
  if (n < 65536) return [(major << 5) | 25, n >> 8, n & 255];
  return [(major << 5) | 26, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
}

export function cbor(v: Cbor): Uint8Array {
  const out: number[] = [];
  const enc = (x: Cbor) => {
    if (typeof x === 'number') {
      if (x >= 0) out.push(...head(0, x));
      else out.push(...head(1, -1 - x));
    } else if (typeof x === 'string') {
      const b = Buffer.from(x, 'utf8');
      out.push(...head(3, b.length), ...b);
    } else if (x instanceof Uint8Array) {
      out.push(...head(2, x.length), ...x);
    } else if (Array.isArray(x)) {
      out.push(...head(4, x.length));
      x.forEach(enc);
    } else {
      out.push(...head(5, x.size));
      for (const [k, val] of x) {
        enc(k);
        enc(val);
      }
    }
  };
  enc(v);
  return Uint8Array.from(out);
}

// ---- software passkey (ES256 platform authenticator) ------------------------------------------

const b64u = (b: Uint8Array | Buffer) => Buffer.from(b).toString('base64url');
const sha256 = (b: Uint8Array | string) => createHash('sha256').update(b).digest();

export class SoftAuthenticator {
  readonly credentialId = randomBytes(16);
  private readonly privateKey: KeyObject;
  private readonly cose: Uint8Array;
  counter = 0;
  userHandle: string | null = null;

  constructor(
    readonly origin = ORIGIN,
    readonly rpId = RP_ID,
  ) {
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    this.privateKey = privateKey;
    const jwk = publicKey.export({ format: 'jwk' });
    this.cose = cbor(
      new Map<Cbor, Cbor>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x!, 'base64url')],
        [-3, Buffer.from(jwk.y!, 'base64url')],
      ]),
    );
  }

  get id(): string {
    return b64u(this.credentialId);
  }

  /** navigator.credentials.create() equivalent; `tweak` lets tests forge bad responses */
  create(
    options: { challenge: string; user: { id: string } },
    tweak: { origin?: string; rpId?: string; flags?: number; type?: string } = {},
  ) {
    this.userHandle = options.user.id;
    const clientData = Buffer.from(
      JSON.stringify({ type: tweak.type ?? 'webauthn.create', challenge: options.challenge, origin: tweak.origin ?? this.origin, crossOrigin: false }),
    );
    const flags = tweak.flags ?? 0x45; // UP | UV | AT
    const idLen = Buffer.from([this.credentialId.length >> 8, this.credentialId.length & 255]);
    const authData = Buffer.concat([
      sha256(tweak.rpId ?? this.rpId),
      Buffer.from([flags]),
      Buffer.from([0, 0, 0, 0]),
      Buffer.alloc(16), // aaguid
      idLen,
      this.credentialId,
      Buffer.from(this.cose),
    ]);
    const attestationObject = cbor(
      new Map<Cbor, Cbor>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key' as const,
      authenticatorAttachment: 'platform' as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientData),
        attestationObject: b64u(attestationObject),
        transports: ['internal' as const],
      },
    };
  }

  /** navigator.credentials.get() equivalent */
  get(options: { challenge: string }, tweak: { origin?: string; flags?: number; counter?: number } = {}) {
    this.counter = tweak.counter ?? this.counter + 1;
    const clientData = Buffer.from(
      JSON.stringify({ type: 'webauthn.get', challenge: options.challenge, origin: tweak.origin ?? this.origin, crossOrigin: false }),
    );
    const c = this.counter;
    const authData = Buffer.concat([
      sha256(this.rpId),
      Buffer.from([tweak.flags ?? 0x05]),
      Buffer.from([(c >>> 24) & 255, (c >>> 16) & 255, (c >>> 8) & 255, c & 255]),
    ]);
    const signer = createSign('SHA256');
    signer.update(Buffer.concat([authData, sha256(clientData)]));
    const signature = signer.sign(this.privateKey);
    return {
      id: this.id,
      rawId: this.id,
      type: 'public-key' as const,
      authenticatorAttachment: 'platform' as const,
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64u(clientData),
        authenticatorData: b64u(authData),
        signature: b64u(signature),
        ...(this.userHandle !== null ? { userHandle: this.userHandle } : {}),
      },
    };
  }
}

// ---- end-to-end helpers ------------------------------------------------------------------------

let phoneCounter = 0;
export function nextPhone(): string {
  phoneCounter += 1;
  return `+99555500${String(phoneCounter).padStart(4, '0')}`;
}

export interface Onboarded {
  keys: KeyPair;
  address: string;
  authenticator: SoftAuthenticator;
  phoneHash: string;
}

type Inject = SteServer['app']['inject'];
async function post(app: SteServer['app'], url: string, payload: unknown) {
  const res = await (app.inject as Inject)({ method: 'POST', url, payload: payload as object });
  return res;
}

/** phone -> OTP -> passkey -> attestation -> register tx on the simulator chain. */
export async function onboard(h: Harness, phone = nextPhone(), keys: KeyPair = keygen()): Promise<Onboarded> {
  const app = h.server.app;
  const start = await post(app, '/v1/registrar/otp/start', { phone });
  if (start.statusCode !== 200) throw new Error(`otp start ${start.statusCode} ${start.body}`);
  const { requestId, devCode } = start.json();
  const ver = await post(app, '/v1/registrar/otp/verify', { requestId, code: devCode });
  if (ver.statusCode !== 200) throw new Error(`otp verify ${ver.statusCode} ${ver.body}`);
  const { verificationToken, phoneHash } = ver.json();
  const opt = await post(app, '/v1/registrar/passkey/register/options', { verificationToken });
  if (opt.statusCode !== 200) throw new Error(`options ${opt.statusCode} ${opt.body}`);
  const authenticator = new SoftAuthenticator();
  const credential = authenticator.create(opt.json());
  const reg = await post(app, '/v1/registrar/passkey/register/verify', {
    verificationToken,
    credential,
    walletPubKey: toHex(keys.pubKey),
  });
  if (reg.statusCode !== 200) throw new Error(`register verify ${reg.statusCode} ${reg.body}`);
  const { attestation } = reg.json();
  const r = h.sim.submitTx(h.sim.dev.buildAndSign({ type: 'register', attestation } as TxBody, keys));
  if (!r.accepted) throw new Error(`register tx rejected: ${r.code} ${r.message}`);
  waitIncluded(h, r.txId);
  return { keys, address: addr(keys), authenticator, phoneHash };
}

/** advance the chain block by block until the tx is committed */
export function waitIncluded(h: Harness, id: string, maxBlocks = 6): void {
  for (let i = 0; i < maxBlocks; i++) {
    if (h.sim.getTx(id) !== undefined) return;
    h.sim.advanceBlocks(1);
  }
  if (h.sim.getTx(id) === undefined) throw new Error(`tx ${id} not included after ${maxBlocks} blocks`);
}

/** submit a post tx for an uploaded file; returns the postId */
export function submitPost(
  h: Harness,
  keys: KeyPair,
  m: { contentHash: string; mediaRef: string; size: number; mediaType: 'image' | 'video' | 'text' },
): string {
  const stx = h.sim.dev.buildAndSign(
    { type: 'post', contentHash: m.contentHash, mediaRef: m.mediaRef, mediaType: m.mediaType, category: 'humor', size: m.size } as TxBody,
    keys,
  );
  const r = h.sim.submitTx(stx);
  if (!r.accepted) throw new Error(`post rejected: ${r.code} ${r.message}`);
  return txId(stx.tx);
}

export async function upload(h: Harness, keys: KeyPair, body: Uint8Array | string, contentType: string, ts = h.clock.now()) {
  const raw = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body);
  return h.server.app.inject({
    method: 'POST',
    url: '/v1/media',
    payload: raw,
    headers: { 'content-type': contentType, ...signedHeaders(keys, 'POST', '/v1/media', raw, ts) },
  });
}
