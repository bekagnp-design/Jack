// Demo activity: a small seeded population that uses the chain the way the app would
// (register via the dev registrar, post, like/dislike, report, moderation votes, tips).
// It only ever SUBMITS signed transactions through the simulator's mempool; the real state
// machine decides what is valid. DEV KEYS ONLY (derived from the seed with core's devKey).
//
// Not consensus code: a seeded PRNG keeps it reproducible for tests, nothing more.
import {
  DOMAIN,
  STE,
  addressFromPubKey,
  devKey,
  hashDomain,
  lockedOf,
  normalizedAccount,
  toHex,
  utf8Encode,
  type Address,
  type Hash,
  type KeyPair,
  type MediaType,
  type PostCategory,
  type ReportReason,
  type Simulator,
  type TxBody,
} from '@ste/core';

/** mulberry32 seeded from a string (FNV-1a). Deterministic, display-only randomness. */
export function prng(seed: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DemoUser {
  index: number;
  keys: KeyPair;
  address: Address;
  /** 0..1: how often this user's taste agrees with the crowd */
  taste: number;
  /** 0..1: how often this user creates posts */
  creator: number;
  registered: boolean;
  registerSubmitted: boolean;
}

export interface DriverStats {
  submitted: number;
  rejected: number;
  byType: Record<string, number>;
}

export interface DemoDriver {
  readonly users: DemoUser[];
  readonly stats: DriverStats;
  /** call once per committed block (from a simulator 'block' listener or after advanceBlocks) */
  onBlock(height: number): void;
  /** hidden "quality" 0..1 of a demo post (what the crowd will tend to like) */
  quality(postId: Hash): number;
}

export interface DriverOptions {
  seed: string;
  /** population size (default 18) */
  users?: number;
  /** users registered right at the start (default 6); the rest join over time */
  initialUsers?: number;
  /** activity multiplier (default 1) */
  activity?: number;
}

const CATEGORIES: PostCategory[] = ['humor', 'art', 'music', 'sports', 'news', 'tech', 'food', 'travel', 'nature', 'general'];
const MEDIA: MediaType[] = ['image', 'image', 'image', 'video', 'video', 'text'];
const BAD_REASONS: ReportReason[] = ['spam', 'scam', 'misinformation', 'harassment'];
const MEMOS = ['მადლობა!', 'კარგი პოსტისთვის', 'tip', 'gl hf', 'საჩუქარი', ''];

export function createDemoDriver(sim: Simulator, opts: DriverOptions): DemoDriver {
  const rnd = prng(`${opts.seed}/driver`);
  const n = Math.max(2, Math.min(64, opts.users ?? 18));
  const initial = Math.max(1, Math.min(n, opts.initialUsers ?? 6));
  const activity = Math.max(0.1, Math.min(5, opts.activity ?? 1));
  const stats: DriverStats = { submitted: 0, rejected: 0, byType: {} };
  const users: DemoUser[] = [];
  for (let i = 0; i < n; i++) {
    const keys = devKey(`${opts.seed}/demo-user/${i}`);
    users.push({
      index: i,
      keys,
      address: addressFromPubKey(keys.pubKey),
      taste: 0.55 + rnd() * 0.4,
      creator: rnd(),
      registered: false,
      registerSubmitted: false,
    });
  }
  const qualities = new Map<Hash, number>();
  /** `${postId}/${address}` of votes/reports submitted (pending ones are not in state yet) */
  const voted = new Set<string>();
  const reported = new Set<string>();
  const caseVoted = new Set<string>();
  const flagged = new Set<Hash>();
  let postCounter = 0;

  const pick = <T>(arr: readonly T[]): T | undefined => (arr.length ? arr[Math.floor(rnd() * arr.length)] : undefined);

  function submit(body: TxBody, keys: KeyPair): boolean {
    try {
      const stx = sim.dev.buildAndSign(body, keys);
      const res = sim.submitTx(stx);
      stats.submitted++;
      if (!res.accepted) {
        stats.rejected++;
        return false;
      }
      stats.byType[body.type] = (stats.byType[body.type] ?? 0) + 1;
      return true;
    } catch {
      stats.rejected++;
      return false;
    }
  }

  function quality(postId: Hash): number {
    let q = qualities.get(postId);
    if (q === undefined) {
      // posts not made by this driver: derive a stable pseudo-quality from the id
      q = parseInt(postId.slice(0, 6), 16) / 0xffffff;
      qualities.set(postId, q);
    }
    return q;
  }

  function registerUser(u: DemoUser): void {
    if (u.registerSubmitted) return;
    const phoneHash = hashDomain(DOMAIN.phone, utf8Encode(`demo-phone/${opts.seed}/${u.index}`));
    const att = sim.dev.attestRegistration(toHex(u.keys.pubKey), phoneHash);
    if (submit({ type: 'register', attestation: att }, u.keys)) u.registerSubmitted = true;
  }

  function onBlock(height: number): void {
    const st = sim.getState();
    const L = st.params.epochLengthBlocks;
    const posInEpoch = (height % L) / L; // 0..1 within the epoch of the NEXT block
    for (const u of users) if (!u.registered && st.accounts.get(u.address)?.registered) u.registered = true;
    const active = users.filter((u) => u.registered);

    // onboarding: a few at once, then one new user every ~6 blocks
    if (height <= 1) for (const u of users.slice(0, initial)) registerUser(u);
    else if (height % 6 === 0) {
      const next = users.find((u) => !u.registerSubmitted);
      if (next) registerUser(next);
    }
    if (active.length === 0) return;

    // creators post during the first 70 % of the epoch (votes are only accepted in the post's epoch)
    if (posInEpoch < 0.7) {
      const tries = rnd() < 0.55 * activity ? 1 + (rnd() < 0.25 ? 1 : 0) : 0;
      for (let i = 0; i < tries; i++) {
        const author = active.find((u) => rnd() < u.creator * 0.5) ?? pick(active);
        if (!author) break;
        const tag = `${opts.seed}/post/${postCounter++}`;
        const contentHash = hashDomain('STE/demo/media', utf8Encode(tag));
        const mediaType = pick(MEDIA) ?? 'image';
        const size = mediaType === 'text' ? 200 + Math.floor(rnd() * 3000) : mediaType === 'video' ? 2_000_000 + Math.floor(rnd() * 30_000_000) : 80_000 + Math.floor(rnd() * 3_000_000);
        const body: TxBody = { type: 'post', contentHash, mediaRef: `srv:${contentHash}`, mediaType, category: pick(CATEGORIES) ?? 'general', size };
        // quality is known before the id: store it under the id once included (id = txId)
        const stx = sim.dev.buildAndSign(body, author.keys);
        const res = sim.submitTx(stx);
        stats.submitted++;
        if (res.accepted) {
          stats.byType.post = (stats.byType.post ?? 0) + 1;
          // a few posts are junk (reported / flagged), most are fine, a few are great
          const r = rnd();
          qualities.set(res.txId, r < 0.12 ? r : 0.25 + rnd() * 0.75);
        } else stats.rejected++;
      }
    }

    // votes on the current epoch's visible posts
    const current = [...st.posts.values()].filter((p) => p.epoch === st.epoch && p.status === 'visible');
    if (current.length) {
      const votes = Math.round((2 + rnd() * 5) * activity);
      for (let i = 0; i < votes; i++) {
        const voter = pick(active);
        const post = pick(current);
        if (!voter || !post || post.author === voter.address) continue;
        const key = `${post.id}/${voter.address}`;
        if (voted.has(key) || (st.postVotes.get(post.id) ?? []).some((v) => v.voter === voter.address)) continue;
        const q = quality(post.id);
        const agrees = rnd() < voter.taste;
        const likes = agrees ? rnd() < q + 0.15 : rnd() < 0.5;
        if (submit({ type: 'vote', postId: post.id, dir: likes ? 1 : -1 }, voter.keys)) voted.add(key);
      }
    }

    // junk gets reported (3 reporters open a community case; the post stays visible meanwhile)
    for (const post of current) {
      if (quality(post.id) >= 0.12 || post.caseId !== null || rnd() > 0.35) continue;
      const reporter = pick(active);
      if (!reporter || reporter.address === post.author) continue;
      const key = `${post.id}/${reporter.address}`;
      if (reported.has(key)) continue;
      if (submit({ type: 'report', postId: post.id, reason: pick(BAD_REASONS) ?? 'spam' }, reporter.keys)) reported.add(key);
    }

    // the dev moderation oracle ("AI") flags the worst junk: hidden until the community decides
    if (rnd() < 0.08) {
      const junk = current.find((p) => quality(p.id) < 0.06 && p.caseId === null && !flagged.has(p.id));
      if (junk) {
        flagged.add(junk.id);
        const res = sim.dev.oracleFlag(junk.id, pick(BAD_REASONS) ?? 'spam', 80 + Math.floor(rnd() * 20));
        stats.submitted++;
        if (!res.accepted) stats.rejected++;
        else stats.byType.moderation_flag = (stats.byType.moderation_flag ?? 0) + 1;
      }
    }

    // moderation votes by users who hold STE (weight = balance + locked vesting, capped)
    for (const c of st.cases.values()) {
      if (c.status !== 'open' || rnd() > 0.6) continue;
      const post = st.posts.get(c.postId);
      const voter = pick(active);
      if (!post || !voter || voter.address === post.author) continue;
      const key = `${c.id}/${voter.address}`;
      if (caseVoted.has(key) || c.votes.some((v) => v.voter === voter.address)) continue;
      const acc = st.accounts.get(voter.address);
      if (!acc) continue;
      const a = normalizedAccount(acc, st.height, st.epoch);
      if (a.balance + lockedOf(a) < STE) continue;
      const remove = quality(c.postId) < 0.2 ? rnd() < 0.85 : rnd() < 0.15;
      if (submit({ type: 'moderation_vote', caseId: c.id, choice: remove ? 'remove' : 'keep' }, voter.keys)) caseVoted.add(key);
    }

    // validators (unregistered, so their 15 % is spendable at once) tip active users
    if (height % 5 === 0) {
      const vi = Math.floor(height / 5) % sim.dev.validatorKeys.length;
      const vk = sim.dev.validatorKeys[vi];
      const to = pick(active);
      if (vk && to) {
        const acc = st.accounts.get(addressFromPubKey(vk.pubKey));
        const bal = acc ? normalizedAccount(acc, st.height, st.epoch).balance : 0n;
        // validator rewards are small on a young chain: tip 1..5 STE, at most a third of the balance
        const want = BigInt(1 + Math.floor(rnd() * 5)) * STE;
        const amount = want < bal / 3n ? want : bal / 3n;
        if (amount >= STE / 10n) {
          const memo = pick(MEMOS) ?? '';
          submit({ type: 'transfer', to: to.address, amount, ...(memo ? { memo } : {}) }, vk);
        }
      }
    }
    // and users with spendable STE occasionally send some to each other
    if (rnd() < 0.12) {
      const from = pick(active);
      const to = pick(active);
      if (from && to && from !== to) {
        const acc = st.accounts.get(from.address);
        const bal = acc ? normalizedAccount(acc, st.height, st.epoch).balance : 0n;
        if (bal > 3n * STE) submit({ type: 'transfer', to: to.address, amount: bal / 4n }, from.keys);
      }
    }
  }

  return { users, stats, onBlock, quality };
}
