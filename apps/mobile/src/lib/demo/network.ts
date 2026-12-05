// DEMO MODE: the real chain (core simulator: 4 BFT validators, real state machine, Proof of Taste mining)
// running inside the app, plus sample people who post and vote, an AI-oracle that flags scams, and the
// in-process mock server. No servers needed (Expo Go, GitHub Pages). DEV KEYS ONLY, testnet, no value.
//
// Time: the chain runs on the simulator's virtual clock. Genesis is placed `prefillBlocks` blocks in the
// past and `pump(Date.now())` lets virtual time catch up in small CPU-bounded steps, then follows the wall
// clock, so a "day" (epoch) passes in a few real minutes.
import {
  STE,
  addressFromPubKey,
  Prng,
  createSimulator,
  sha256,
  utf8Encode,
  epochStartHeight,
  previewEpochRewards,
  toHex,
  txId,
  type Block,
  type ChainParamsOverrides,
  type EpochResult,
  type KeyPair,
  type Simulator,
} from '@ste/core';
import { createMockServer, type MockServer } from '@/lib/server/mock';
import { topLabel } from '@/lib/server/heuristic';
import { DEMO_PEOPLE, SCAM_CAPTIONS, SCAM_Q, type DemoPerson } from './samples';
import { DEMO_CLIPS, type DemoClip } from '@/lib/demo/videoClips';

/** demo clips posted per demo day (each a full-screen video in the feed) */
export const CLIPS_PER_DAY = 16;
/** clips posted per block at the start of a day */
export const CLIPS_PER_BLOCK = 4;
/**
 * block of the day at which clip slot k is posted. The whole day's clips arrive in its first few blocks (8 s of a
 * 2-minute demo day): a short-video feed is swiped through quickly, and a day that drips one clip every 7 s left the
 * user on the "all caught up" screen after a handful of swipes, with no card behind the top one.
 */
export function clipSlotPosition(k: number): number {
  return 1 + Math.floor(k / CLIPS_PER_BLOCK);
}
const SLOTS_BY_POS = new Map<number, number[]>();
for (let k = 0; k < CLIPS_PER_DAY; k++) SLOTS_BY_POS.set(clipSlotPosition(k), [...(SLOTS_BY_POS.get(clipSlotPosition(k)) ?? []), k]);
/** block of the day of the scam post (the moderation demo; not a clip slot) */
export const SCAM_POS = clipSlotPosition(CLIPS_PER_DAY - 1) + 2;


export const DEMO_SEED = 'ste-demo';
export const DEMO_CHAIN_ID = 'ste-demo-1';

/** Demo chain params: 2 s blocks, a "day" = 60 blocks = 2 minutes, cases close after 1 minute. */
export const DEMO_PARAMS: ChainParamsOverrides = {
  blockTimeMs: 2000,
  epochLengthBlocks: 60,
  maxTxLifetimeBlocks: 60,
  attestationTtlBlocks: 30,
  moderation: { votingPeriodBlocks: 30, reportThreshold: 3, quorumWeight: 2n * STE },
};

export interface DemoBot extends DemoPerson {
  index: number;
  address: string;
  keys: KeyPair;
}

export interface DemoNetworkOptions {
  nowMs: number;
  validators?: number;
  /** blocks of history created at start (default 64: just past the first "day", so validators hold mined STE) */
  prefillBlocks?: number;
  seed?: string;
  /** bot activity on/off (tests) */
  bots?: boolean;
}

export interface DemoNetwork {
  readonly sim: Simulator;
  readonly server: MockServer;
  readonly bots: DemoBot[];
  readonly startHeight: number;
  /** advance virtual time toward `targetMs`, spending at most ~budgetMs of CPU; returns blocks committed */
  pump(targetMs: number, budgetMs?: number): number;
  /** true once the prefilled history is done */
  isReady(targetMs: number): boolean;
  /** live estimate of the running day (cached per height) */
  preview(): EpochResult;
  /** testnet faucet: a validator sends some of its MINED STE to `to` (validators earn 15% of every day) */
  faucet(to: string, amount: bigint): boolean;
  /** demo-only re-registration of a stored wallet after the demo chain restarted */
  demoPhoneFor(address: string): string;
  botName(address: string): DemoBot | undefined;
  /** quality hint used by bots when voting on a user post */
  setPostQuality(postId: string, q: number): void;
}

export function createDemoNetwork(opts: DemoNetworkOptions): DemoNetwork {
  const seed = opts.seed ?? DEMO_SEED;
  const prefill = opts.prefillBlocks ?? 64;
  const blockTime = DEMO_PARAMS.blockTimeMs as number;
  const sim = createSimulator({
    validators: opts.validators ?? 4,
    seed,
    chainId: DEMO_CHAIN_ID,
    params: DEMO_PARAMS,
    genesisTimeMs: opts.nowMs - prefill * blockTime - blockTime,
    demoAccounts: DEMO_PEOPLE.length,
    network: { minDelayMs: 15, maxDelayMs: 90, dropPercent: 0 },
  });
  const server = createMockServer(sim);
  const bots: DemoBot[] = sim.dev.demoAccounts.map((a, i) => ({ ...DEMO_PEOPLE[i]!, index: i, address: a.address, keys: a.keys }));
  const byAddr = new Map(bots.map((b) => [b.address, b]));
  const rng = new Prng(seed + '/director');
  const rf = () => rng.nextU32() / 4294967296;
  const quality = new Map<string, number>(); // postId -> like probability
  const contentQuality = new Map<string, number>(); // contentHash -> q
  const voted = new Set<string>(); // bot:postId
  const caseVoted = new Set<string>(); // bot:caseId
  const pendingFlags: { postId: string; reason: ReturnType<typeof topLabel>; score: number }[] = [];
  let postCounter = 0;
  let previewCache: { h: number; r: EpochResult } | null = null;
  const botsOn = opts.bots !== false;

  /**
   * A demo bot posts a bundled clip. Its upload goes through the mock server like the app's (registered account);
   * the stored file is a descriptor naming the clip (a unique hash per post, see content/clip.ts).
   */
  function botPostClip(bot: DemoBot, clip: DemoClip, epoch: number, scam?: { ka: string; en: string }): void {
    postCounter++;
    const q = scam ? SCAM_Q : clip.q;
    void server.uploadDemoClip(bot.keys, clip.id, `${seed}/${epoch}/${postCounter}`, scam).then((up) => {
      contentQuality.set(up.contentHash, q);
      sim.submitTx(
        sim.dev.buildAndSign(
          { type: 'post', contentHash: up.contentHash, mediaRef: up.mediaRef, mediaType: 'video', category: scam ? 'other' : clip.category, size: up.size },
          bot.keys,
        ),
      );
    });
  }

  function onBlock(block: Block): void {
    const st = sim.getState();
    const L = st.params.epochLengthBlocks;
    // 1. index new posts, queue AI-oracle flags for flagged uploads
    for (const stx of block.txs) {
      if (stx.tx.type !== 'post') continue;
      const id = txId(stx.tx);
      const q = contentQuality.get(stx.tx.contentHash);
      if (q !== undefined) quality.set(id, q);
      const m = server.media.get(stx.tx.contentHash);
      if (m?.moderation.flagged) pendingFlags.push({ postId: id, reason: topLabel(m.moderation), score: m.moderation.score });
    }
    for (const f of pendingFlags.splice(0)) sim.dev.oracleFlag(f.postId, f.reason, f.score);
    if (!botsOn) return;

    // 2. bots post (next block's position in the day)
    const nextH = st.height + 1;
    const epoch = st.epoch;
    const pos = nextH - epochStartHeight(epoch, L);
    for (const slot of SLOTS_BY_POS.get(pos) ?? []) {
      if (DEMO_CLIPS.length === 0) break;
      // every clip once a day (with 16 clips), in a different order each day; the clip's own person posts it
      const clip = DEMO_CLIPS[(slot + epoch * 5) % DEMO_CLIPS.length]!;
      botPostClip(bots[clip.person % bots.length]!, clip, epoch);
    }
    if (pos === SCAM_POS && DEMO_CLIPS.length > 0) {
      const bot = bots[epoch % bots.length]!;
      botPostClip(bot, DEMO_CLIPS[(epoch * 3 + 1) % DEMO_CLIPS.length]!, epoch, SCAM_CAPTIONS[epoch % SCAM_CAPTIONS.length]);
    }

    // 3. bots vote on today's visible posts (earlier posts first, like real early spotters)
    const today = [...st.posts.values()].filter((p) => p.epoch === epoch && p.status === 'visible').sort((a, b) => a.height - b.height);
    let votes = 0;
    for (let attempt = 0; attempt < 12 && votes < 3 && today.length > 0; attempt++) {
      const bot = bots[rng.int(bots.length)]!;
      const post = today[Math.min(today.length - 1, Math.floor(rf() ** 1.6 * today.length))]!;
      if (post.author === bot.address) continue;
      const key = bot.address + ':' + post.id;
      if (voted.has(key)) continue;
      voted.add(key);
      const q = quality.get(post.id) ?? 0.75;
      sim.submitTx(sim.dev.buildAndSign({ type: 'vote', postId: post.id, dir: rf() < q ? 1 : -1 }, bot.keys));
      votes++;
    }

    // 4. community moderation: bots vote on open cases (remove scams, keep good posts)
    for (const c of st.cases.values()) {
      if (c.status !== 'open' || c.closesHeight <= nextH) continue;
      const post = st.posts.get(c.postId);
      const bot = bots[rng.int(bots.length)]!;
      if (!post || post.author === bot.address) continue;
      const key = bot.address + ':' + c.id;
      if (caseVoted.has(key) || rf() > 0.35) continue;
      caseVoted.add(key);
      const q = quality.get(c.postId) ?? 0.75;
      sim.submitTx(sim.dev.buildAndSign({ type: 'moderation_vote', caseId: c.id, choice: q < 0.3 ? 'remove' : 'keep' }, bot.keys));
    }
  }

  sim.subscribe((ev) => {
    if (ev.type === 'block') onBlock(ev.block);
  });

  const startHeight = prefill;

  return {
    sim,
    server,
    bots,
    startHeight,
    pump(targetMs, budgetMs = 60) {
      const t0 = Date.now();
      const h0 = sim.getHeight();
      while (sim.now() < targetMs) {
        sim.tick(Math.min(250, targetMs - sim.now()));
        if (Date.now() - t0 >= budgetMs) break;
      }
      return sim.getHeight() - h0;
    },
    isReady(targetMs) {
      return sim.getHeight() >= startHeight || sim.now() >= targetMs - blockTime;
    },
    preview() {
      const st = sim.getState();
      if (!previewCache || previewCache.h !== st.height) previewCache = { h: st.height, r: previewEpochRewards(st) };
      return previewCache.r;
    },
    faucet(to, amount) {
      const st = sim.getState();
      let best: { keys: KeyPair; bal: bigint } | null = null;
      for (const keys of sim.dev.validatorKeys) {
        const bal = st.accounts.get(addressFromPubKey(keys.pubKey))?.balance ?? 0n;
        if (!best || bal > best.bal) best = { keys, bal };
      }
      if (!best || best.bal < amount + st.params.transferFee) return false;
      const r = sim.submitTx(sim.dev.buildAndSign({ type: 'transfer', to, amount, memo: 'testnet faucet (demo)' }, best.keys));
      return r.accepted;
    },
    demoPhoneFor(address) {
      return '+99550' + (parseInt(toHex(sha256(utf8Encode('demo-phone/' + address))).slice(0, 8), 16) % 10_000_000).toString().padStart(7, '0');
    },
    botName: (a) => byAddr.get(a),
    setPostQuality(postId, q) {
      quality.set(postId, q);
    },
  };
}
