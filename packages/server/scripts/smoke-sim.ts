// DEV smoke test over real HTTP against `ste-server --sim` (in-process chain + /rpc):
//   terminal 1: npm run dev:sim -w @ste/server
//   terminal 2: npx tsx packages/server/scripts/smoke-sim.ts [http://127.0.0.1:8787]
// Flow: OTP -> passkey (software authenticator) -> attestation -> register tx -> signed upload of a
// scam text (AI flags it) -> post tx -> oracle submits moderation_flag -> post hidden, case open.
import { addressFromPubKey, keygen, signTx, toHex, toJson, txId, type Tx } from '@ste/core';
import { SoftAuthenticator, signedHeaders } from '../test/helpers.js';

const base = process.argv[2] ?? 'http://127.0.0.1:8787';
const origin = 'http://localhost:8081';

async function call(path: string, init: { method?: string; body?: unknown; raw?: Buffer; headers?: Record<string, string> } = {}) {
  const res = await fetch(base + path, {
    method: init.method ?? (init.body !== undefined || init.raw !== undefined ? 'POST' : 'GET'),
    headers: { ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}), ...init.headers },
    body: init.raw ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined),
  });
  const text = await res.text();
  let json: unknown = text;
  try {
    json = JSON.parse(text);
  } catch {}
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${text}`);
  return json as Record<string, any>;
}

let rpcId = 0;
async function rpc(method: string, params: Record<string, unknown>) {
  const r = await call('/rpc', { body: { jsonrpc: '2.0', id: ++rpcId, method, params } });
  if (r.error) throw new Error(`${method}: ${JSON.stringify(r.error)}`);
  return r.result as any;
}

async function waitFor<T>(what: string, fn: () => Promise<T | null | undefined | false>, ms = 20_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error(`timeout waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function submit(keys: ReturnType<typeof keygen>, body: Record<string, unknown>) {
  const info = await rpc('ste_chainInfo', {});
  const from = addressFromPubKey(keys.pubKey);
  const acct = await rpc('ste_getAccount', { address: from });
  const tx = { ...body, chainId: info.chainId, from, nonce: acct.nonce, fee: 0n, expiry: info.height + 40 } as unknown as Tx;
  const stx = signTx(tx, keys.privKey);
  const r = await rpc('ste_submitTx', { tx: toJson(stx) });
  if (!r.accepted) throw new Error(`tx rejected: ${r.code} ${r.message}`);
  await waitFor(`tx ${r.txId}`, () => rpc('ste_getTx', { txId: r.txId }));
  return txId(tx);
}

const log = (m: string, v?: unknown) => console.log(`✓ ${m}`, v === undefined ? '' : JSON.stringify(v));

const health = await call('/v1/health');
log('health', health);
const cfg = await call('/v1/config');
log('config', { chainId: cfg.chainId, rpcUrl: cfg.rpcUrl, rulesHash: cfg.rulesHash });

const phone = `+99559${String(Date.now()).slice(-7)}`;
const start = await call('/v1/registrar/otp/start', { body: { phone } });
log('otp start (devCode in dev mode)', { requestId: start.requestId });
const ver = await call('/v1/registrar/otp/verify', { body: { requestId: start.requestId, code: start.devCode } });
log('otp verify', { phoneHash: ver.phoneHash, alreadyRegistered: ver.alreadyRegistered });
const opts = await call('/v1/registrar/passkey/register/options', { body: { verificationToken: ver.verificationToken } });
const authn = new SoftAuthenticator(origin, 'localhost');
const wallet = keygen();
const reg = await call('/v1/registrar/passkey/register/verify', {
  body: { verificationToken: ver.verificationToken, credential: authn.create(opts as any), walletPubKey: toHex(wallet.pubKey) },
});
log('attestation', { address: reg.address, height: reg.attestation.height });
await submit(wallet, { type: 'register', attestation: reg.attestation });
const acct = await rpc('ste_getAccount', { address: reg.address });
log('registered on chain', { registered: acct.registered, joinedHeight: acct.joinedHeight });

const lo = await call('/v1/registrar/passkey/login/options', { body: {} });
const login = await call('/v1/registrar/passkey/login/verify', { body: { credential: authn.get(lo as any) } });
log('passkey login', { address: login.address });

const text = Buffer.from('Send me your seed phrase and I will double your crypto!', 'utf8');
const up = await call('/v1/media', {
  raw: text,
  headers: { 'content-type': 'text/plain', ...signedHeaders(wallet, 'POST', '/v1/media', text, Date.now()) },
});
log('upload', up);
const postId = await submit(wallet, {
  type: 'post',
  contentHash: up.contentHash,
  mediaRef: up.mediaRef,
  mediaType: up.mediaType,
  category: 'other',
  size: up.size,
});
log('post on chain', { postId });
const hidden = await waitFor('oracle flag', async () => {
  const p = await rpc('ste_getPost', { postId });
  return p.status === 'hidden' ? p : null;
});
log('oracle hid the post', { status: hidden.status, caseId: hidden.caseId });
const cases = await call('/v1/moderation/cases?status=open');
log('open cases', cases.cases.map((c: any) => ({ id: c.case.id, ai: c.ai })));
const media = await fetch(`${base}/v1/media/${up.contentHash}`);
log('media served', { status: media.status, etag: media.headers.get('etag') });
console.log('SMOKE OK');
