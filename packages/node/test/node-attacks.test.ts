// Node-level regressions from the Dec 2026 review: tampered block bodies with valid commits,
// unsolicited sync blocks, lying status heights, bad-signature consensus spam.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addressFromPubKey,
  blockHash,
  createRpcHandler,
  createSimulator,
  devKey,
  hashDomain,
  proposalSigningBytes,
  sign,
  toHex,
  toJson,
  utf8Encode,
  voteSigningBytes,
  type Block,
  type GenesisConfig,
} from '@ste/core';
import { defaultConfig } from '../src/config.js';
import { SteNode } from '../src/node.js';
import { ChainStore } from '../src/storage/store.js';
import { makeChain } from './helpers.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

interface Internals {
  onPeerMessage: (p: unknown, m: unknown, b: number) => void;
  tickStatus: () => void;
  sync: { peer: string; from: number; deadline: number } | null;
  p2p: { send: (id: string, m: unknown) => boolean; reportInvalid: (id: string, why: string) => void; broadcast: (m: unknown) => void };
}

function mkNode(genesis: GenesisConfig, tag: string) {
  const home = mkdtempSync(join(tmpdir(), `ste-atk-${tag}-`));
  const cfg = defaultConfig(tag);
  cfg.mode = 'full';
  cfg.p2p.port = 0;
  cfg.rpc.enabled = false;
  const kp = devKey(`atk/${tag}`);
  const node = new SteNode({
    home,
    config: cfg,
    genesis,
    key: { keys: kp, label: tag, pubKey: toHex(kp.pubKey), address: addressFromPubKey(kp.pubKey), loosePermissions: false },
  });
  cleanups.push(() => rmSync(home, { recursive: true, force: true }));
  return { node, home, n: node as unknown as Internals };
}

/** capture what the node sends / reports instead of using real sockets */
function capture(n: Internals) {
  const sent: { to: string; m: Record<string, unknown> }[] = [];
  const invalid: { peer: string; why: string }[] = [];
  n.p2p.send = (to, m) => {
    sent.push({ to, m: m as Record<string, unknown> });
    return true;
  };
  n.p2p.reportInvalid = (peer, why) => invalid.push({ peer, why });
  n.p2p.broadcast = () => {};
  return { sent, invalid };
}

const peer = (id: string, name: string) => ({ id: id.repeat(32), name, outbound: false, remote: name });

describe('node: tampered block bodies with valid commits', () => {
  const { genesis, items } = makeChain(6, 'atk-tamper');
  const K = items.findIndex((it) => it.block.txs.length >= 2);
  const H = K + 1;
  const b1 = items[K]!.block;
  const pre = items.slice(0, K).map((it) => ({ block: toJson(it.block), commit: toJson(it.commit) }));
  // same header (same hash, commit stays valid), txs reordered -> txRoot no longer matches
  const tampered: Block = { ...b1, txs: [b1.txs[1]!, b1.txs[0]!, ...b1.txs.slice(2)] };
  const honestItems = items.map((it) => ({ block: toJson(it.block), commit: toJson(it.commit) }));
  const evil = peer('ee', 'evil');
  const good = peer('aa', 'good');

  it('test setup: the tampered block has the honest header hash', () => {
    expect(K).toBeGreaterThanOrEqual(0);
    expect(blockHash(tampered.header)).toBe(blockHash(b1.header));
  });

  it('unsolicited "blocks" are ignored; a tampered body from the asked peer is reported and does not wedge the node', async () => {
    const { node, n } = mkNode(genesis, 'wedge');
    await node.start();
    const cap = capture(n);
    // unsolicited: nobody asked evil
    n.onPeerMessage(evil, { t: 'blocks', items: honestItems }, 0);
    expect(node.status().height).toBe(0);
    n.sync = { peer: evil.id, from: 1, deadline: Date.now() + 5000 };
    n.onPeerMessage(evil, { t: 'blocks', items: [...pre, { block: toJson(tampered), commit: toJson(items[K]!.commit) }] }, 0);
    expect(node.status().height).toBe(K);
    expect(cap.invalid.map((x) => x.peer)).toEqual([evil.id]);
    // the honest peer can still serve the same height afterwards
    n.sync = { peer: good.id, from: K + 1, deadline: Date.now() + 5000 };
    n.onPeerMessage(good, { t: 'blocks', items: honestItems.slice(K) }, 0);
    expect(node.status().height).toBe(6);
    expect(node.getBlock(H)!.txs).toEqual(b1.txs);
    await node.stop();
  });

  it('validated honest proposal + tampered catch-up body: the honest body is persisted and the store replays', async () => {
    const { node, home, n } = mkNode(genesis, 'persist');
    await node.start();
    capture(n);
    n.sync = { peer: good.id, from: 1, deadline: Date.now() + 5000 };
    if (pre.length) n.onPeerMessage(good, { t: 'blocks', items: pre }, 0);
    expect(node.status().height).toBe(K);
    const sim = createSimulator({ seed: 'atk-tamper', params: { epochLengthBlocks: 8 } });
    const key = sim.dev.validatorKeys.find((k) => addressFromPubKey(k.pubKey) === b1.header.proposer)!;
    const hash = blockHash(b1.header);
    const p = {
      height: H,
      round: b1.header.round,
      polRound: -1,
      block: b1,
      proposer: b1.header.proposer,
      sig: toHex(sign(proposalSigningBytes({ chainId: genesis.chainId, height: H, round: b1.header.round, polRound: -1, blockHash: hash }), key.privKey)),
    };
    n.onPeerMessage(good, { t: 'cons', m: toJson({ kind: 'proposal', proposal: p }) }, 0);
    n.sync = { peer: evil.id, from: H, deadline: Date.now() + 5000 };
    n.onPeerMessage(evil, { t: 'blocks', items: [{ block: toJson(tampered), commit: toJson(items[K]!.commit) }] }, 0);
    expect(node.status().height).toBe(K);
    n.sync = { peer: good.id, from: H, deadline: Date.now() + 5000 };
    n.onPeerMessage(good, { t: 'blocks', items: [honestItems[K]] }, 0);
    expect(node.status().height).toBe(H);
    expect(node.getBlock(H)!.txs).toEqual(b1.txs);
    const rc = items[K]!.receipts[0]!;
    expect(node.getTx(rc.txId)!.stx).toEqual(b1.txs[0]);
    // crash (no final snapshot): the log replays
    node.store.close();
    const reopened = ChainStore.open(join(home, 'data'), genesis);
    expect(reopened.height).toBe(H);
    reopened.close();
  });

  it('ChainStore.append refuses a body that does not match its header', () => {
    const home = mkdtempSync(join(tmpdir(), 'ste-atk-store-'));
    cleanups.push(() => rmSync(home, { recursive: true, force: true }));
    const store = ChainStore.open(join(home, 'data'), genesis);
    for (let i = 0; i < K; i++) store.append(items[i]!.block, items[i]!.commit, items[i]!.receipts, items[i]!.state);
    expect(() => store.append(tampered, items[K]!.commit, items[K]!.receipts, items[K]!.state)).toThrow(/body does not match/);
    store.append(b1, items[K]!.commit, items[K]!.receipts, items[K]!.state);
    expect(store.height).toBe(H);
    store.close();
  });
});

describe('node: lying status heights', () => {
  it('a liar is penalised (growing), honest peers stay credible, the RPC keeps accepting txs', async () => {
    const { genesis, items } = makeChain(6, 'atk-eclipse');
    const { node, n } = mkNode(genesis, 'ecl');
    await node.start();
    const cap = capture(n);
    const honest = peer('aa', 'honest');
    const liar = peer('bb', 'liar');
    const handler = createRpcHandler(node);
    let syncingSamples = 0;
    for (let sec = 0; sec < 30; sec++) {
      n.onPeerMessage(honest, { t: 'status', height: 0, hash: 'x' }, 0);
      n.onPeerMessage(liar, { t: 'status', height: 1_000_000_000, hash: 'x' }, 0);
      if (node.status().syncing) syncingSamples++;
      if (n.sync) n.sync.deadline = 0; // the liar never answers
      n.tickStatus();
    }
    expect(syncingSamples).toBeLessThanOrEqual(1);
    expect(cap.sent.filter((s) => s.m.t === 'getBlocks' && s.to === liar.id).length).toBe(1);
    n.onPeerMessage(liar, { t: 'status', height: 1_000_000_000, hash: 'x' }, 0);
    expect(node.status().syncing).toBe(false);
    const stx = items.find((it) => it.block.txs.length > 0)!.block.txs[0]!;
    const res = JSON.stringify(await handler.handle({ jsonrpc: '2.0', id: 1, method: 'ste_submitTx', params: { tx: toJson(stx) } }));
    expect(res).not.toMatch(/syncing/);
    // an honest peer that is really ahead is still used and believed
    n.onPeerMessage(honest, { t: 'status', height: 6, hash: 'x' }, 0);
    expect(node.status().syncing).toBe(true);
    const ask = cap.sent.filter((s) => s.m.t === 'getBlocks').at(-1)!;
    expect(ask.to).toBe(honest.id);
    n.onPeerMessage(honest, { t: 'blocks', items: items.map((it) => ({ block: toJson(it.block), commit: toJson(it.commit) })) }, 0);
    expect(node.status().height).toBe(6);
    expect(node.status().syncing).toBe(false);
    await node.stop();
  });
});

describe('node: consensus spam', () => {
  it('bad-signature votes are reported to p2p (the peer gets banned after a few)', async () => {
    const { genesis } = makeChain(1, 'atk-spam');
    const { node, n } = mkNode(genesis, 'spam');
    await node.start();
    const cap = capture(n);
    const sim = createSimulator({ seed: 'atk-spam', params: { epochLengthBlocks: 8 } });
    const vk = sim.dev.validatorKeys[1]!;
    const addr = addressFromPubKey(vk.pubKey);
    const goodSig = toHex(sign(voteSigningBytes({ chainId: genesis.chainId, type: 'prevote', height: 1, round: 0, blockHash: null }), vk.privKey));
    const spammer = peer('cc', 'spammer');
    for (let i = 0; i < 30; i++) {
      const vote = { type: 'prevote', height: 1, round: 0, blockHash: hashDomain('STE/test/spam', utf8Encode(String(i))), validator: addr, sig: goodSig };
      n.onPeerMessage(spammer, { t: 'cons', m: toJson({ kind: 'vote', vote }) }, 0);
    }
    expect(cap.invalid.length).toBe(30);
    expect(cap.invalid.every((x) => x.peer === spammer.id)).toBe(true);
    // the per-peer budget stops signature work once exhausted (burst 200)
    for (let i = 0; i < 400; i++) {
      const vote = { type: 'prevote', height: 1, round: 0, blockHash: hashDomain('STE/test/spam2', utf8Encode(String(i))), validator: addr, sig: goodSig };
      n.onPeerMessage(spammer, { t: 'cons', m: toJson({ kind: 'vote', vote }) }, 0);
    }
    expect(cap.invalid.length).toBeLessThan(30 + 400);
    await node.stop();
  });
});
