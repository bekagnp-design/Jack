import { describe, expect, it } from 'vitest';
import { STE, keygen, supplyInvariant, toHex } from '@ste/core';
import { createDemoNetwork } from '@/lib/demo/network';
import { createLocalRpc } from '@/lib/chain/localRpc';
import { TxSender } from '@/lib/chain/txSender';
import { DEMO_PASSKEY_BYPASS, ServerError } from '@/lib/server/types';
import { encodeCard } from '@/lib/content/card';

const flush = () => new Promise((r) => setTimeout(r, 0));

/** advance block by block, letting async uploads (microtasks) settle between blocks like the app does */
async function run(net: ReturnType<typeof createDemoNetwork>, blocks: number) {
  for (let i = 0; i < blocks; i++) {
    net.sim.advanceBlocks(1);
    await flush();
  }
}

describe('demo network', () => {
  it('prefills a day of history with mined STE, posts, votes and an AI-flagged scam', async () => {
    const t0 = 1_900_000_000_000;
    const net = createDemoNetwork({ nowMs: t0, prefillBlocks: 64 });
    // pump in budgeted steps like the app's driver
    let guard = 0;
    while (!net.isReady(t0) && guard++ < 10_000) {
      net.pump(t0, 50);
      await flush();
    }
    const st = net.sim.getState();
    expect(st.height).toBeGreaterThanOrEqual(60);
    expect(st.epochResults.length).toBeGreaterThanOrEqual(1);
    expect(supplyInvariant(st).ok).toBe(true);
    const day0 = [...st.posts.values()].filter((p) => p.epoch === 0);
    expect(day0.length).toBeGreaterThanOrEqual(10);
    expect(day0.reduce((a, p) => a + p.likes + p.dislikes, 0)).toBeGreaterThan(20);
    // the scam card was flagged by the AI oracle (post hidden, case opened) and the community voted on it
    const oracleCase = [...st.cases.values()].find((c) => c.openedBy === 'oracle');
    expect(oracleCase?.reason).toBe('scam');
    expect(oracleCase!.votes.length).toBeGreaterThan(0);
    // validators earned their 15% (spendable: they are "old"), so the faucet works
    const r = st.epochResults[0]!;
    expect(r.rewards.some((e) => e.kind === 'validator')).toBe(true);
  }, 120_000);

  it('runs the full app flow through the same RPC + server interfaces as REAL mode', async () => {
    const t0 = 1_900_000_000_000;
    const net = createDemoNetwork({ nowMs: t0, prefillBlocks: 62 });
    while (!net.isReady(t0)) {
      net.pump(t0, 50);
      await flush();
    }
    const rpc = createLocalRpc(net.sim);
    const server = net.server;
    const me = keygen();
    const sender = new TxSender(rpc);

    // onboarding: OTP -> passkey (demo bypass) -> attestation -> register tx
    const start = await server.otpStart('+995555123456');
    expect(start.devCode).toMatch(/^\d{6}$/);
    await expect(server.otpVerify(start.requestId, start.devCode === '000000' ? '000001' : '000000')).rejects.toBeInstanceOf(ServerError);
    const ver = await server.otpVerify(start.requestId, start.devCode!);
    expect(ver.alreadyRegistered).toBe(false);
    await expect(server.passkeyRegisterVerify(ver.verificationToken, { type: 'webauthn' }, toHex(me.pubKey))).rejects.toThrow();
    const att = await server.passkeyRegisterVerify(ver.verificationToken, DEMO_PASSKEY_BYPASS, toHex(me.pubKey));
    const reg = await sender.send(
      { type: 'register', attestation: { ...att.attestation } } as never,
      me,
    );
    expect(reg.accepted).toBe(true);
    await run(net, 2);
    const acct = await rpc.call('ste_getAccount', { address: att.address });
    expect(acct.registered).toBe(true);

    // same phone again -> 409
    const s2 = await server.otpStart('+995555123456');
    const v2 = await server.otpVerify(s2.requestId, s2.devCode!);
    expect(v2.alreadyRegistered).toBe(true);
    await expect(server.passkeyRegisterVerify(v2.verificationToken, DEMO_PASSKEY_BYPASS, toHex(keygen().pubKey))).rejects.toMatchObject({
      code: 'PHONE_ALREADY_REGISTERED',
      status: 409,
    });

    // faucet from a validator's mined STE
    expect(net.faucet(att.address, 2n * STE)).toBe(true);
    await run(net, 2);
    const funded = await rpc.call('ste_getAccount', { address: att.address });
    expect(BigInt(funded.balance)).toBe(2n * STE);

    // create: upload a card (signed request) then post tx with the hash
    const bytes = encodeCard({ ka: 'ჩემი პირველი პოსტი', en: 'my first post', emoji: '✨', palette: 2, salt: 'test-1' });
    const up = await server.uploadMedia(me, bytes, 'text/plain');
    expect(up.mediaRef).toBe('srv:' + up.contentHash);
    const post = await sender.send(
      { type: 'post', contentHash: up.contentHash, mediaRef: up.mediaRef, mediaType: up.mediaType, category: 'general', size: up.size },
      me,
    );
    expect(post.accepted).toBe(true);
    await run(net, 6);

    // vote on two of today's posts back to back (local nonce tracking: both accepted in one block)
    const feed = await rpc.call('ste_getFeed', { sort: 'new', limit: 50 });
    const others = feed.posts.filter((p) => p.author !== att.address).slice(0, 2);
    expect(others.length).toBe(2);
    const v1 = await sender.send({ type: 'vote', postId: others[0]!.id, dir: 1 }, me);
    const vv2 = await sender.send({ type: 'vote', postId: others[1]!.id, dir: -1 }, me);
    expect(v1.accepted && vv2.accepted).toBe(true);
    await run(net, 2);
    const mine = await rpc.call('ste_getFeed', { author: att.address });
    expect(mine.posts.length).toBe(1);
    const txs = await rpc.call('ste_getAccountTxs', { address: att.address, limit: 20 });
    expect(txs.map((t) => t.stx.tx.type)).toEqual(expect.arrayContaining(['register', 'transfer', 'post', 'vote']));

    // transfer with burned fee
    const before = BigInt((await rpc.call('ste_chainInfo', {})).burned);
    const tr = await sender.send({ type: 'transfer', to: net.bots[0]!.address, amount: STE / 2n, memo: 'მადლობა' }, me);
    expect(tr.accepted).toBe(true);
    await run(net, 2);
    const after = await rpc.call('ste_chainInfo', {});
    expect(BigInt(after.burned) - before).toBe(BigInt(after.params.transferFee));

    // live reward estimate includes my votes
    const prev = net.preview();
    expect(prev.rewards.some((e) => e.address === att.address)).toBe(true);
  }, 120_000);
});
