import { describe, expect, it } from 'vitest';
import {
  encode,
  parseBlock,
  parseConsensusMessage,
  parseGenesis,
  parseSignedTx,
  parseTx,
  STE,
  stringifyJson,
  toJson,
  TOTAL_SUPPLY,
  validateTxShape,
  ValidationError,
  type Tx,
} from '@ste/core';
import { contentHash, TestChain, user } from './state-helpers.js';

const a = user('alice');
const b = user('bob');
const H = contentHash('h');
const common = { chainId: 'ste-test-1', from: a.address, nonce: 0, fee: 0n, expiry: 10 };

const samples: Tx[] = [
  { ...common, type: 'transfer', fee: STE / 100n, to: b.address, amount: 5n * STE, memo: 'მადლობა 🙏' },
  { ...common, type: 'transfer', fee: STE / 100n, to: b.address, amount: 1n },
  {
    ...common,
    type: 'register',
    attestation: { chainId: 'ste-test-1', pubKey: a.pubKey, phoneHash: H, height: 3, registrar: b.pubKey, sig: 'ab'.repeat(64) },
  },
  { ...common, type: 'post', contentHash: H, mediaRef: `srv:${H}`, mediaType: 'video', category: 'music', size: 1 },
  { ...common, type: 'post', contentHash: H, mediaRef: 'ipfs:bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', mediaType: 'text', category: 'other', size: 9 },
  { ...common, type: 'vote', postId: H, dir: -1 },
  { ...common, type: 'report', postId: H, reason: 'spam' },
  { ...common, type: 'moderation_flag', postId: H, reason: 'hate', score: 100 },
  { ...common, type: 'moderation_vote', caseId: H, choice: 'keep' },
  { ...common, type: 'stake', amount: 1n },
  { ...common, type: 'unstake', amount: 1n },
  {
    ...common,
    type: 'validator_set_change',
    payload: {
      chainId: 'ste-test-1',
      kind: 'validator_set_change',
      validators: [{ address: a.address, pubKey: a.pubKey, power: 1, name: 'ვალიდატორი' }],
      effectiveHeight: 100,
    },
    approvals: [{ member: b.pubKey, sig: 'cd'.repeat(64) }],
  },
];

function roundTrip(tx: Tx): Tx {
  return parseTx(JSON.parse(stringifyJson(tx)));
}

function rejects(json: unknown, field?: string): void {
  try {
    parseTx(json);
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);
    if (field) expect((e as ValidationError).field).toBe(field);
    return;
  }
  throw new Error(`accepted: ${JSON.stringify(json)}`);
}

describe('parseTx / validateTxShape', () => {
  it('round-trips every tx type through the JSON wire form', () => {
    for (const tx of samples) {
      const back = roundTrip(tx);
      expect(encode(back)).toEqual(encode(tx));
      expect(() => validateTxShape(tx)).not.toThrow();
    }
  });

  it('rejects unknown, missing and prototype-polluting fields', () => {
    const t = toJson(samples[5]!) as Record<string, unknown>;
    rejects({ ...t, extra: 1 }, 'tx.extra');
    const { postId: _p, ...missing } = t;
    rejects(missing, 'tx.postId');
    rejects(JSON.parse(`{"__proto__":{"x":1},${JSON.stringify(t).slice(1)}`), 'tx.__proto__');
    rejects({ ...t, type: 'mint' }, 'tx.type');
    rejects(null);
    rejects([t]);
    expect(() => parseSignedTx({ tx: t, pubKey: a.pubKey, sig: 'ab'.repeat(64), x: 1 })).toThrow(ValidationError);
  });

  it('bounds-checks numbers, amounts, hex, addresses and strings', () => {
    const t = toJson(samples[0]!) as Record<string, unknown>;
    rejects({ ...t, amount: 5 }, 'tx.amount'); // number instead of decimal string
    rejects({ ...t, amount: '-1' }, 'tx.amount');
    rejects({ ...t, amount: '01' }, 'tx.amount');
    rejects({ ...t, amount: '1.5' }, 'tx.amount');
    rejects({ ...t, amount: (TOTAL_SUPPLY + 1n).toString() }, 'tx.amount'); // overflow guard
    rejects({ ...t, amount: '1' + '0'.repeat(80) }, 'tx.amount');
    rejects({ ...t, nonce: 1.5 }, 'tx.nonce');
    rejects({ ...t, nonce: -1 }, 'tx.nonce');
    rejects({ ...t, nonce: 2 ** 53 }, 'tx.nonce');
    rejects({ ...t, expiry: '5' }, 'tx.expiry');
    rejects({ ...t, to: b.address.toUpperCase() }, 'tx.to');
    rejects({ ...t, to: 'ste1qqqq' }, 'tx.to');
    rejects({ ...t, chainId: 'Bad_Chain' }, 'tx.chainId');
    rejects({ ...t, chainId: 'x'.repeat(33) }, 'tx.chainId');
    rejects({ ...t, memo: 'x'.repeat(141) }, 'tx.memo');
    rejects({ ...t, memo: 'ა'.repeat(47) }, 'tx.memo'); // 141 UTF-8 bytes
    rejects({ ...t, memo: '\ud800' }, 'tx.memo'); // lone surrogate
    const v = toJson(samples[5]!) as Record<string, unknown>;
    rejects({ ...v, dir: 0 }, 'tx.dir');
    rejects({ ...v, postId: H.toUpperCase() }, 'tx.postId');
    rejects({ ...v, postId: H.slice(2) }, 'tx.postId');
    const f = toJson(samples[7]!) as Record<string, unknown>;
    rejects({ ...f, score: 101 }, 'tx.score');
    const p = toJson(samples[3]!) as Record<string, unknown>;
    rejects({ ...p, size: 0 }, 'tx.size');
    rejects({ ...p, mediaRef: `srv:${contentHash('other')}` }, 'tx.mediaRef'); // must equal contentHash
    rejects({ ...p, mediaRef: 'http://evil' }, 'tx.mediaRef');
    rejects({ ...p, category: 'politics' }, 'tx.category');
  });

  it('TS-form validation rejects JSON-form values and vice versa', () => {
    expect(() => validateTxShape({ ...samples[1]!, amount: '1' } as unknown as Tx)).toThrow(ValidationError);
    expect(() => parseTx({ ...samples[1]!, fee: 1n, amount: 1n })).toThrow(ValidationError);
  });

  it('parsed values never alias the input', () => {
    const j = JSON.parse(stringifyJson(samples[11]!));
    const t = parseTx(j) as Extract<Tx, { type: 'validator_set_change' }>;
    j.payload.validators[0].name = 'changed';
    expect(t.payload.validators[0]!.name).toBe('ვალიდატორი');
  });
});

describe('parseBlock / parseConsensusMessage / parseGenesis', () => {
  it('round-trips real blocks, commits and votes', () => {
    const c = new TestChain();
    const u = user('carol');
    c.block([c.registerTx(u)]);
    c.block([c.postTx(u, 'x')]);
    const blk = c.blocks[1]!;
    const back = parseBlock(JSON.parse(stringifyJson(blk)));
    expect(encode(back)).toEqual(encode(blk));
    const commitMsg = { kind: 'commit' as const, block: blk, commit: c.lastCommit! };
    expect(encode(parseConsensusMessage(JSON.parse(stringifyJson(commitMsg))))).toEqual(encode(commitMsg));
    const vote = { type: 'prevote' as const, height: 2, round: 0, blockHash: null, validator: u.address, sig: 'ab'.repeat(64) };
    expect(parseConsensusMessage({ kind: 'vote', vote })).toEqual({ kind: 'vote', vote });
    const proposal = { height: 2, round: 1, polRound: -1, block: blk, proposer: u.address, sig: 'ab'.repeat(64) };
    expect(encode(parseConsensusMessage(JSON.parse(stringifyJson({ kind: 'proposal', proposal }))))).toEqual(
      encode({ kind: 'proposal', proposal }),
    );
    expect(() => parseConsensusMessage({ kind: 'proposal', proposal: { ...proposal, polRound: -2 } })).toThrow(ValidationError);
    expect(() => parseConsensusMessage({ kind: 'gossip' })).toThrow(ValidationError);
    expect(() => parseBlock({ ...JSON.parse(stringifyJson(blk)), lastCommit: undefined })).toThrow(ValidationError);
  });

  it('round-trips the genesis file (params incl. mining)', () => {
    const c = new TestChain();
    const g = parseGenesis(JSON.parse(stringifyJson(c.genesis)));
    expect(encode(g)).toEqual(encode(c.genesis));
    const j = JSON.parse(stringifyJson(c.genesis));
    j.params.mining.points.extra = 1;
    expect(() => parseGenesis(j)).toThrow(ValidationError);
    const k = JSON.parse(stringifyJson(c.genesis));
    k.params.rewards.bottomPercent = 101;
    expect(() => parseGenesis(k)).toThrow(/bottomPercent/);
  });
});
