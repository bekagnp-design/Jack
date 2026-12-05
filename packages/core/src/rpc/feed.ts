// OWNER: node agent. Feed ordering for ste_getFeed (isomorphic, read-only, not consensus code).
//
// sort 'new'  : newest first (height desc, then postId desc). Keyset cursor.
// sort 'top'  : live Wilson score desc, then (likes - dislikes) desc, height asc, postId asc.
// sort 'mix'  : what the app shows ("for you"): a repeating pattern of
//                 [newest, fresh, top, fresh]
//               where "fresh" are the visible posts with the fewest votes, ties broken by a
//               seeded hash, so every new post gets exposure (half of all slots go to the
//               least-seen posts) while the feed still shows what is new and what is good.
//               The ordering is a pure function of (posts, seed); the seed travels inside the
//               cursor, so paging is stable for one session while the posts' order is random
//               between sessions. Each post appears once.
// Only posts with status 'visible' are returned (hidden/removed are excluded).
import { utf8Encode } from '../bytes.js';
import { hashDomain } from '../crypto/index.js';
import { wilsonLowerBoundPpm } from '../rewards/index.js';
import type { ChainState, Epoch, Post } from '../types.js';

export type FeedSort = 'new' | 'top' | 'mix';

/** a post with fewer votes than this counts as "fresh" (needs exposure) */
export const FEED_FRESH_VOTES = 10;
const MIX_PATTERN = ['new', 'fresh', 'top', 'fresh'] as const;

export interface FeedFilter {
  epoch: Epoch;
  category?: string;
  author?: string;
}

function cmpStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareNew(a: Post, b: Post): number {
  return b.height - a.height || cmpStr(b.id, a.id);
}

export function compareTop(a: Post, b: Post): number {
  return (
    wilsonLowerBoundPpm(b.likes, b.dislikes) - wilsonLowerBoundPpm(a.likes, a.dislikes) ||
    b.likes - b.dislikes - (a.likes - a.dislikes) ||
    a.height - b.height ||
    cmpStr(a.id, b.id)
  );
}

// per-state cache of the visible posts of an epoch (states are immutable snapshots per block)
const epochCache = new WeakMap<ChainState, Map<Epoch, Post[]>>();

/** Visible posts of `epoch` (any order). Cached per state object. */
export function visiblePostsOf(state: ChainState, epoch: Epoch): Post[] {
  let m = epochCache.get(state);
  if (!m) {
    m = new Map();
    epochCache.set(state, m);
  }
  const hit = m.get(epoch);
  if (hit) return hit;
  const out: Post[] = [];
  for (const p of state.posts.values()) if (p.epoch === epoch && p.status === 'visible') out.push(p);
  if (m.size >= 8) m.clear();
  m.set(epoch, out);
  return out;
}

export function filterPosts(posts: readonly Post[], f: FeedFilter): Post[] {
  return posts.filter((p) => (f.category === undefined || p.category === f.category) && (f.author === undefined || p.author === f.author));
}

// per-state cache of 'mix' orderings (paging through one feed must not re-hash every post)
const mixCache = new WeakMap<ChainState, Map<string, Post[]>>();

function cachedMix(state: ChainState, key: string, make: () => Post[]): Post[] {
  let m = mixCache.get(state);
  if (!m) {
    m = new Map();
    mixCache.set(state, m);
  }
  const hit = m.get(key);
  if (hit) return hit;
  const v = make();
  if (m.size >= 32) m.delete(m.keys().next().value as string);
  m.set(key, v);
  return v;
}

/** The full 'mix' ordering of `posts` for `seed`. */
export function mixOrder(posts: readonly Post[], seed: string): Post[] {
  const newest = [...posts].sort(compareNew);
  const top = [...posts].sort(compareTop);
  const key = new Map<string, string>();
  for (const p of posts) key.set(p.id, hashDomain('STE/feed/mix/v1', utf8Encode(`${seed}/${p.id}`)));
  const fresh = posts
    .filter((p) => p.likes + p.dislikes < FEED_FRESH_VOTES)
    .sort((a, b) => a.likes + a.dislikes - (b.likes + b.dislikes) || cmpStr(key.get(a.id) as string, key.get(b.id) as string));
  const lists = { new: newest, fresh, top };
  const pos = { new: 0, fresh: 0, top: 0 };
  const seen = new Set<string>();
  const out: Post[] = [];
  let slot = 0;
  while (out.length < posts.length) {
    const first = MIX_PATTERN[slot % MIX_PATTERN.length] as keyof typeof lists;
    slot++;
    // take from the slot's list; if it is exhausted, fall back to the others in a fixed order
    let picked: Post | undefined;
    for (const name of [first, 'fresh', 'new', 'top'] as const) {
      const list = lists[name];
      while (pos[name] < list.length && seen.has((list[pos[name]] as Post).id)) pos[name]++;
      if (pos[name] < list.length) {
        picked = list[pos[name]] as Post;
        pos[name]++;
        break;
      }
    }
    if (!picked) break;
    seen.add(picked.id);
    out.push(picked);
  }
  return out;
}

const NEW_CURSOR_RE = /^n:(0|[1-9][0-9]{0,15}):([0-9a-f]{64})$/;
const OFFSET_CURSOR_RE = /^t:(0|[1-9][0-9]{0,6})$/;
const MIX_CURSOR_RE = /^m:(0|[1-9][0-9]{0,6}):([A-Za-z0-9_-]{1,64})$/;
export const FEED_SEED_RE = /^[A-Za-z0-9_-]{1,64}$/;

export type ParsedCursor =
  | { sort: 'new'; height: number; postId: string }
  | { sort: 'top'; offset: number }
  | { sort: 'mix'; offset: number; seed: string };

export function parseFeedCursor(c: string): ParsedCursor | null {
  let m = NEW_CURSOR_RE.exec(c);
  if (m) {
    const height = Number(m[1]);
    return Number.isSafeInteger(height) ? { sort: 'new', height, postId: m[2] as string } : null;
  }
  m = OFFSET_CURSOR_RE.exec(c);
  if (m) return { sort: 'top', offset: Number(m[1]) };
  m = MIX_CURSOR_RE.exec(c);
  if (m) return { sort: 'mix', offset: Number(m[1]), seed: m[2] as string };
  return null;
}

export interface FeedQuery extends FeedFilter {
  sort: FeedSort;
  limit: number;
  cursor?: ParsedCursor;
  /** mix only; ignored when the cursor carries one */
  seed?: string;
}

/** One page of posts plus the next cursor (null = end). `randomSeed` is used for 'mix' without a seed. */
export function feedPage(state: ChainState, q: FeedQuery, randomSeed: () => string): { posts: Post[]; nextCursor: string | null } {
  const posts = filterPosts(visiblePostsOf(state, q.epoch), q);
  if (q.sort === 'new') {
    const sorted = posts.sort(compareNew);
    let start = 0;
    const c = q.cursor;
    if (c && c.sort === 'new') {
      // first post strictly after the cursor post in 'new' order
      start = sorted.findIndex((p) => p.height < c.height || (p.height === c.height && p.id < c.postId));
      if (start === -1) start = sorted.length;
    }
    const page = sorted.slice(start, start + q.limit);
    const last = page[page.length - 1];
    const more = start + page.length < sorted.length;
    return { posts: page, nextCursor: more && last ? `n:${last.height}:${last.id}` : null };
  }
  if (q.sort === 'top') {
    const sorted = posts.sort(compareTop);
    const start = q.cursor && q.cursor.sort === 'top' ? q.cursor.offset : 0;
    const page = sorted.slice(start, start + q.limit);
    const next = start + page.length;
    return { posts: page, nextCursor: next < sorted.length ? `t:${next}` : null };
  }
  const seed = q.cursor && q.cursor.sort === 'mix' ? q.cursor.seed : (q.seed ?? randomSeed());
  const start = q.cursor && q.cursor.sort === 'mix' ? q.cursor.offset : 0;
  const ordered = cachedMix(state, `${q.epoch}/${q.category ?? ''}/${q.author ?? ''}/${seed}`, () => mixOrder(posts, seed));
  const page = ordered.slice(start, start + q.limit);
  const next = start + page.length;
  return { posts: page, nextCursor: next < ordered.length ? `m:${next}:${seed}` : null };
}
