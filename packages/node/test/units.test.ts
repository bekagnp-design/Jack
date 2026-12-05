// Node units: mempool (nonce chains, TTL, fair eviction), config parsing, key files, sign guard.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  addressFromPubKey,
  createSimulator,
  devKey,
  hashDomain,
  keygen,
  makeTx,
  sign,
  signTx,
  toHex,
  utf8Encode,
  voteSigningBytes,
  type ChainState,
  type ConsensusMessage,
  type KeyPair,
  type SignedTx,
  type Tx,
  type TxBody,
} from '@ste/core';
import { defaultConfig, parseConfig, readGenesisFile, writeGenesisFile } from '../src/config.js';
import { generateDevnet, readDevnet, resetDevnet } from '../src/devnet.js';
import { generateKeyFile, readKeyFile } from '../src/keys.js';
import { NodeMempool } from '../src/mempool.js';
import { SignGuard } from '../src/sign-guard.js';
import { KeyedRateLimiter, TokenBucket } from '../src/util.js';
import { tempDir } from './helpers.js';

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});
function dir(): string {
  const t = tempDir('units');
  cleanups.push(t.cleanup);
  return t.dir;
}

let state: ChainState;
const users: KeyPair[] = [0, 1, 2].map((i) => devKey(`units/user/${i}`));

beforeAll(() => {
  const sim = createSimulator({ seed: 'units', params: { epochLengthBlocks: 50 } });
  users.forEach((k, i) => {
    const phoneHash = hashDomain('STE/test/phone', utf8Encode(`units-${i}`));
    sim.submitTx(sim.dev.buildAndSign({ type: 'register', attestation: sim.dev.attestRegistration(toHex(k.pubKey), phoneHash) }, k));
  });
  sim.advanceBlocks(2);
  state = sim.getState();
});

function postTx(k: KeyPair, nonce: number, tag: string): SignedTx {
  const contentHash = hashDomain('STE/test/media', utf8Encode(tag));
  const body: TxBody = { type: 'post', contentHash, mediaRef: `srv:${contentHash}`, mediaType: 'text', category: 'general', size: 1 };
  const tx = makeTx(body, { chainId: state.chainId, from: addressFromPubKey(k.pubKey), nonce, fee: 0n, expiry: state.height + 20 }) as Tx;
  return signTx(tx, k.privKey);
}

describe('NodeMempool', () => {
  it('accepts consecutive nonces per sender, rejects gaps and duplicates', () => {
    const m = new NodeMempool();
    const k = users[0]!;
    const n0 = state.accounts.get(addressFromPubKey(k.pubKey))!.nonce;
    expect(m.add(postTx(k, n0, 'a'), state).accepted).toBe(true);
    expect(m.add(postTx(k, n0 + 1, 'b'), state).accepted).toBe(true);
    expect(m.add(postTx(k, n0 + 3, 'c'), state)).toMatchObject({ accepted: false, code: 'BAD_NONCE' });
    expect(m.add(postTx(k, n0, 'a'), state)).toMatchObject({ accepted: false, code: 'DUPLICATE_TX' });
    expect(m.reap(10).map((s) => s.tx.nonce)).toEqual([n0, n0 + 1]);
  });

  it('evicts txs after the TTL (and the later txs of the same sender)', () => {
    let now = 1000;
    const m = new NodeMempool({ ttlMs: 5000, now: () => now });
    const k = users[1]!;
    const n0 = state.accounts.get(addressFromPubKey(k.pubKey))!.nonce;
    m.add(postTx(k, n0, 'ttl-a'), state);
    now = 4000;
    m.add(postTx(k, n0 + 1, 'ttl-b'), state);
    m.add(postTx(users[2]!, state.accounts.get(addressFromPubKey(users[2]!.pubKey))!.nonce, 'ttl-other'), state);
    now = 7000; // first tx is 6 s old
    const dropped = m.afterCommit([], state);
    expect(dropped.map((d) => d.code).sort()).toEqual(['BAD_NONCE', 'EXPIRED']);
    expect(m.size).toBe(1);
  });

  it('when full, a quiet sender can evict the newest tx of the biggest sender', () => {
    const m = new NodeMempool({ maxTxs: 4, maxPerSender: 4 });
    const spam = users[0]!;
    const n0 = state.accounts.get(addressFromPubKey(spam.pubKey))!.nonce;
    for (let i = 0; i < 4; i++) expect(m.add(postTx(spam, n0 + i, `spam-${i}`), state).accepted).toBe(true);
    const quiet = users[1]!;
    const q0 = state.accounts.get(addressFromPubKey(quiet.pubKey))!.nonce;
    expect(m.add(postTx(quiet, q0, 'quiet'), state).accepted).toBe(true);
    expect(m.size).toBe(4);
    const nonces = m.list().filter((s) => s.tx.from === addressFromPubKey(spam.pubKey)).map((s) => s.tx.nonce);
    expect(nonces).toEqual([n0, n0 + 1, n0 + 2]);
    // the spammer cannot push the quiet sender out again
    expect(m.add(postTx(spam, n0 + 3, 'spam-3b'), state)).toMatchObject({ accepted: false, code: 'MEMPOOL_FULL' });
  });

  it('drops txs that the new committed state makes invalid', () => {
    const m = new NodeMempool();
    const k = users[2]!;
    const n0 = state.accounts.get(addressFromPubKey(k.pubKey))!.nonce;
    const t = postTx(k, n0, 'recheck');
    m.add(t, state);
    const later = { ...state, height: state.height + 100 }; // tx expired at this height
    expect(m.afterCommit([], later).map((d) => d.code)).toEqual(['EXPIRED']);
    expect(m.size).toBe(0);
  });
});

describe('config, genesis and key files', () => {
  it('parses a config over defaults and rejects unknown or invalid fields', () => {
    const c = parseConfig({ v: 1, name: 'n1', rpc: { port: 9000 } });
    expect(c.rpc.port).toBe(9000);
    expect(c.rpc.maxBodyBytes).toBe(64 * 1024);
    expect(c.p2p.port).toBe(7001);
    expect(() => parseConfig({ v: 1, name: 'n', bogus: 1 })).toThrow(/unknown field/);
    expect(() => parseConfig({ v: 1, name: 'n', rpc: { port: 70000 } })).toThrow(/rpc.port/);
    expect(() => parseConfig({ v: 1, name: 'n', p2p: { peers: [{ url: 'http://x', pubKey: 'ab' }] } })).toThrow(/url/);
    expect(() => parseConfig({ v: 1, name: 'n', consensus: { timeouts: { proposeMs: 1 } } })).toThrow(/proposeMs/);
    expect(() => parseConfig({ ...defaultConfig('x'), mode: 'miner' })).toThrow(/mode/);
  });

  it('key files: 0600, round trip, mismatch and permission warnings', () => {
    const d = dir();
    const p = join(d, 'k.json');
    const kf = generateKeyFile(p, 'test');
    const loaded = readKeyFile(p);
    expect(loaded.pubKey).toBe(kf.pubKey);
    expect(loaded.loosePermissions).toBe(false);
    chmodSync(p, 0o644);
    expect(readKeyFile(p).loosePermissions).toBe(true);
    const other = keygen();
    writeFileSync(p, JSON.stringify({ ...kf, pubKey: toHex(other.pubKey) }));
    expect(() => readKeyFile(p)).toThrow(/does not match/);
    writeFileSync(p, JSON.stringify({ ...kf, privKey: 'zz' }));
    expect(() => readKeyFile(p)).toThrow(/privKey/);
  });

  it('devnet generation: keys, genesis with zero balances, configs; reset only deletes devnet dirs', () => {
    const d = dir();
    const layout = generateDevnet({ dir: join(d, 'dn'), validators: 4, genesisTimeMs: 1_800_000_000_000 });
    expect(layout.nodes.map((n) => n.name)).toEqual(['validator-0', 'validator-1', 'validator-2', 'validator-3', 'rpc']);
    const g = readGenesisFile(layout.genesisFile);
    expect(g.allocations).toEqual([]);
    expect(g.rewardsPool).toBe(0n);
    expect(g.registrars).toEqual([layout.registrarPubKey]);
    expect(readKeyFile(layout.keys.validators[0]!).loosePermissions).toBe(false);
    expect(readDevnet(layout.dir).chainId).toBe('ste-devnet-1');
    expect(() => generateDevnet({ dir: layout.dir })).toThrow(/already contains/);
    // genesis file round trip keeps the hash
    expect(writeGenesisFile(join(d, 'g2.json'), g)).toBe(layout.genesisHash);
    resetDevnet(layout.dir);
    expect(() => resetDevnet(d)).toThrow(/refusing/);
  });

  it('`ste-node devnet` puts the SHA-256 of docs/MODERATION_RULES.md into genesis params.moderation.rulesHash', () => {
    const d = dir();
    const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
    const rules = fileURLToPath(new URL('../../../docs/MODERATION_RULES.md', import.meta.url));
    const r = spawnSync(process.execPath, ['--conditions=@ste/source', '--import', 'tsx', cli, 'devnet', '--dir', join(d, 'dn'), '--epoch-blocks', '60', '--no-start'], {
      cwd: fileURLToPath(new URL('..', import.meta.url)), // packages/node: resolves tsx
      env: { ...process.env, INIT_CWD: d },
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(r.status, r.stderr).toBe(0);
    const g = readGenesisFile(join(d, 'dn', 'genesis.json'));
    expect(g.params.moderation.rulesHash).toBe(createHash('sha256').update(readFileSync(rules)).digest('hex'));
    expect(g.params.epochLengthBlocks).toBe(60);
    expect(g.params.moderation.quorumWeight).toBe(10n * 1_000_000_000n); // devnet override kept next to rulesHash
  });
});

describe('SignGuard', () => {
  it('refuses a conflicting vote for the same (height, round, type), also after a restart', () => {
    const d = dir();
    const k = keygen();
    const self = addressFromPubKey(k.pubKey);
    const vote = (h: number, r: number, hash: string | null): ConsensusMessage => ({
      kind: 'vote',
      vote: {
        type: 'precommit',
        height: h,
        round: r,
        blockHash: hash,
        validator: self,
        sig: toHex(sign(voteSigningBytes({ chainId: 'c', type: 'precommit', height: h, round: r, blockHash: hash }), k.privKey)),
      },
    });
    const path = join(d, 'sign_state.json');
    const g1 = new SignGuard(path, self);
    expect(g1.allow(vote(5, 0, 'aa'.repeat(32)))).toBe(true);
    expect(g1.allow(vote(5, 0, 'aa'.repeat(32)))).toBe(true); // rebroadcast is fine
    expect(g1.allow(vote(5, 0, 'bb'.repeat(32)))).toBe(false);
    expect(g1.allow(vote(5, 1, 'bb'.repeat(32)))).toBe(true);
    const g2 = new SignGuard(path, self); // "restart"
    expect(g2.lastHeight).toBe(5);
    expect(g2.allow(vote(5, 0, null))).toBe(false);
    expect(g2.allow(vote(6, 0, null))).toBe(true);
    // other validators' votes pass through untouched
    expect(new SignGuard(path, 'ste1other').allow(vote(5, 0, 'cc'.repeat(32)))).toBe(true);
    writeFileSync(path, '{broken');
    expect(() => new SignGuard(path, self)).toThrow(/unreadable/);
  });
});

describe('rate limiters', () => {
  it('token bucket refills over time; keyed limiter is bounded', () => {
    let t = 0;
    const b = new TokenBucket(2, 2, () => t);
    expect([b.take(), b.take(), b.take()]).toEqual([true, true, false]);
    t = 500;
    expect(b.take()).toBe(true);
    const k = new KeyedRateLimiter(1, 1, 2, () => t);
    expect(k.take('a')).toBe(true);
    expect(k.take('a')).toBe(false);
    k.take('b');
    k.take('c'); // evicts 'a'
    expect(k.take('a')).toBe(true);
  });
});
