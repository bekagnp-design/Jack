// P2P handshake and limits: mutual authentication with node keys over fresh nonces, allowlist,
// chain/genesis binding, expected peer keys, forged or replayed auth, pre-auth size limit,
// rate limits, duplicate connections, reconnect.
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { keygen, sign, toHex, type KeyPair } from '@ste/core';
import { authPayload, P2P, type PeerInfo } from '../src/p2p.js';
import { sleep } from './helpers.js';

const CHAIN = 'ste-p2p-test';
const GEN = 'ab'.repeat(32);
const nodes: P2P[] = [];

afterEach(async () => {
  for (const n of nodes.splice(0)) await n.stop();
});

interface Made {
  p2p: P2P;
  keys: KeyPair;
  port: number;
  got: Record<string, unknown>[];
  ups: PeerInfo[];
}

async function make(name: string, opts: { allowed?: string[]; peers?: { url: string; pubKey: string }[]; keys?: KeyPair; rate?: { msgsPerSec: number; msgsBurst: number }; chainId?: string; listen?: boolean } = {}): Promise<Made> {
  const keys = opts.keys ?? keygen();
  const got: Record<string, unknown>[] = [];
  const ups: PeerInfo[] = [];
  const allowed = new Set(opts.allowed ?? []);
  const p2p = new P2P({
    chainId: opts.chainId ?? CHAIN,
    genesisHash: GEN,
    keys,
    name,
    ...(opts.listen === false ? {} : { listen: { host: '127.0.0.1', port: 0 } }),
    peers: opts.peers ?? [],
    isAllowed: (pub) => allowed.has(pub),
    ...(opts.rate ? { rate: opts.rate } : {}),
    onMessage: (_peer, msg) => got.push(msg),
    onPeerUp: (p) => ups.push(p),
  });
  nodes.push(p2p);
  const { port } = await p2p.start();
  return { p2p, keys, port: port ?? 0, got, ups };
}

async function waitFor(fn: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout');
    await sleep(20);
  }
}

/** raw client that speaks the handshake by hand (attacker / protocol tests) */
function raw(port: number): Promise<{ ws: WebSocket; msgs: Record<string, unknown>[]; closed: Promise<number> }> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/p2p`);
    const msgs: Record<string, unknown>[] = [];
    const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
    ws.on('message', (d) => msgs.push(JSON.parse(String(d)) as Record<string, unknown>));
    ws.on('error', () => {});
    ws.on('open', () => resolve({ ws, msgs, closed }));
  });
}

describe('p2p', () => {
  it('two allowed nodes authenticate and exchange messages both ways', async () => {
    const bKeys = keygen();
    const a2 = await make('a2', { allowed: [toHex(bKeys.pubKey)] });
    const b2 = await make('b2', { keys: bKeys, peers: [{ url: `ws://127.0.0.1:${a2.port}/p2p`, pubKey: toHex(a2.keys.pubKey) }], listen: false });
    await waitFor(() => a2.ups.length === 1 && b2.ups.length === 1);
    expect(a2.ups[0]!.id).toBe(toHex(bKeys.pubKey));
    expect(b2.ups[0]!.outbound).toBe(true);
    a2.p2p.broadcast({ t: 'status', height: 5 });
    b2.p2p.send(toHex(a2.keys.pubKey), { t: 'status', height: 7 });
    await waitFor(() => a2.got.length === 1 && b2.got.length === 1);
    expect(b2.got[0]).toEqual({ t: 'status', height: 5 });
    expect(a2.got[0]).toEqual({ t: 'status', height: 7 });
  });

  it('refuses peers that are not allowed, a different chain, or the wrong expected key', async () => {
    const a = await make('a'); // allows nobody
    const intruder = await make('x', { peers: [{ url: `ws://127.0.0.1:${a.port}/p2p`, pubKey: toHex(a.keys.pubKey) }], listen: false });
    await sleep(600);
    expect(a.ups.length).toBe(0);
    expect(intruder.ups.length).toBe(0);

    const k = keygen();
    const c = await make('c', { allowed: [toHex(k.pubKey)] });
    const otherChain = await make('d', { keys: k, chainId: 'other-chain', peers: [{ url: `ws://127.0.0.1:${c.port}/p2p`, pubKey: toHex(c.keys.pubKey) }], listen: false });
    await sleep(600);
    expect(c.ups.length + otherChain.ups.length).toBe(0);

    // outbound dial where the listener is not the configured key
    const e = await make('e', { allowed: [toHex(k.pubKey)] });
    const wrong = await make('f', { keys: k, peers: [{ url: `ws://127.0.0.1:${e.port}/p2p`, pubKey: toHex(keygen().pubKey) }], listen: false });
    await sleep(600);
    expect(wrong.ups.length).toBe(0);
  });

  it('rejects a forged auth (claims an allowed key without its private key) and a replayed signature', async () => {
    const victim = keygen();
    const a = await make('a', { allowed: [toHex(victim.pubKey)] });
    const { ws, msgs, closed } = await raw(a.port);
    await waitFor(() => msgs.length >= 1);
    const hello = msgs[0] as { nonce: string; pubKey: string };
    const myNonce = 'cd'.repeat(32);
    ws.send(JSON.stringify({ t: 'hello', v: 1, chainId: CHAIN, genesisHash: GEN, pubKey: toHex(victim.pubKey), nonce: myNonce, name: 'fake' }));
    // signature made with the wrong key over the right payload
    const attacker = keygen();
    const sig = sign(authPayload({ chainId: CHAIN, genesisHash: GEN, signer: toHex(victim.pubKey), signerNonce: myNonce, peer: hello.pubKey, peerNonce: hello.nonce }), attacker.privKey);
    ws.send(JSON.stringify({ t: 'auth', sig: toHex(sig) }));
    expect(await closed).toBe(4005);
    expect(a.ups.length).toBe(0);

    // a VALID signature from an earlier session (other nonce) does not work for a new connection
    const old = sign(authPayload({ chainId: CHAIN, genesisHash: GEN, signer: toHex(victim.pubKey), signerNonce: myNonce, peer: hello.pubKey, peerNonce: hello.nonce }), victim.privKey);
    const r2 = await raw(a.port);
    await waitFor(() => r2.msgs.length >= 1);
    r2.ws.send(JSON.stringify({ t: 'hello', v: 1, chainId: CHAIN, genesisHash: GEN, pubKey: toHex(victim.pubKey), nonce: myNonce, name: 'replay' }));
    r2.ws.send(JSON.stringify({ t: 'auth', sig: toHex(old) }));
    expect(await r2.closed).toBe(4005);

    // the forged attempts did not get the real key banned: the real owner still connects
    const real = await make('victim', { keys: victim, peers: [{ url: `ws://127.0.0.1:${a.port}/p2p`, pubKey: toHex(a.keys.pubKey) }], listen: false });
    await waitFor(() => real.ups.length === 1);
  });

  it('drops oversized pre-auth messages, application messages before auth, and junk', async () => {
    const a = await make('a');
    const r1 = await raw(a.port);
    r1.ws.send('x'.repeat(10_000));
    expect(await r1.closed).toBe(1009);
    const r2 = await raw(a.port);
    r2.ws.send(JSON.stringify({ t: 'tx', tx: {} }));
    expect(await r2.closed).toBe(4002);
    const r3 = await raw(a.port);
    r3.ws.send('not json');
    expect(await r3.closed).toBe(4002);
  });

  it('disconnects a peer that exceeds the message rate', async () => {
    const bKeys = keygen();
    const a = await make('a', { allowed: [toHex(bKeys.pubKey)], rate: { msgsPerSec: 5, msgsBurst: 10 } });
    const b = await make('b', { keys: bKeys, peers: [{ url: `ws://127.0.0.1:${a.port}/p2p`, pubKey: toHex(a.keys.pubKey) }], listen: false });
    await waitFor(() => b.ups.length === 1);
    for (let i = 0; i < 50; i++) b.p2p.broadcast({ t: 'status', height: i });
    await waitFor(() => b.p2p.peers().length === 0);
    expect(a.got.length).toBeLessThan(50);
  });

  it('keeps one connection when both sides dial each other, and reconnects after the peer restarts', async () => {
    const ka = keygen();
    const kb = keygen();
    const a = await make('a', { keys: ka, allowed: [toHex(kb.pubKey)] });
    const b = await make('b', { keys: kb, allowed: [toHex(ka.pubKey)], peers: [{ url: `ws://127.0.0.1:${a.port}/p2p`, pubKey: toHex(ka.pubKey) }] });
    // a also dials b: restart a with b as a peer
    await waitFor(() => a.p2p.peers().length === 1);
    const portA = a.port;
    await a.p2p.stop();
    nodes.splice(nodes.indexOf(a.p2p), 1);
    await waitFor(() => b.p2p.peers().length === 0);
    const a2 = new P2P({
      chainId: CHAIN,
      genesisHash: GEN,
      keys: ka,
      name: 'a2',
      listen: { host: '127.0.0.1', port: portA },
      peers: [{ url: `ws://127.0.0.1:${b.port}/p2p`, pubKey: toHex(kb.pubKey) }],
      isAllowed: (p) => p === toHex(kb.pubKey),
      onMessage: () => {},
    });
    nodes.push(a2);
    await a2.start();
    await waitFor(() => a2.peers().length === 1 && b.p2p.peers().length === 1, 15_000);
    await sleep(500);
    expect(a2.peers().length).toBe(1);
    expect(b.p2p.peers().length).toBe(1);
  }, 30_000);
});
