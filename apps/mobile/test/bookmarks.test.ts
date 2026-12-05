// Private bookmarks store + the pure helpers of the full-screen feed (share, counts, liked list).
import { describe, expect, it } from 'vitest';
import {
  BOOKMARKS_KEY,
  BookmarkStore,
  MAX_BOOKMARKS,
  addBookmark,
  hasBookmark,
  parseBookmarks,
  refreshSnapshots,
  removeBookmark,
  samePost,
  serializeBookmarks,
  toggleBookmark,
  type KeyValue,
} from '@/lib/bookmarks';
import type { PostJson } from '@/lib/chain/types';
import { fitWordFont, fmtCount } from '@/lib/format';
import { likedPostIds } from '@/lib/likedPosts';
import { appLink, isIosBrowserTab, shareExcerpt, shareMessage, sharePayload } from '@/lib/share';

const hex = (n: number) => n.toString(16).padStart(64, '0');

function post(n: number, over: Partial<PostJson> = {}): PostJson {
  return {
    id: hex(n),
    author: 'ste1author' + n,
    contentHash: hex(1000 + n),
    mediaRef: '',
    mediaType: 'application/vnd.ste.card+json',
    category: 'general',
    size: 10,
    height: n,
    timeMs: 1_700_000_000_000 + n,
    epoch: 0,
    likes: n,
    dislikes: 0,
    reportCount: 0,
    status: 'visible',
    caseId: null,
    scorePpm: 0,
    finalRank: null,
    ...over,
  } as PostJson;
}

class MemKV implements KeyValue {
  data = new Map<string, string>();
  writes = 0;
  failWrites = false;
  failReads = false;
  async getItem(k: string) {
    if (this.failReads) throw new Error('read failed');
    return this.data.get(k) ?? null;
  }
  async setItem(k: string, v: string) {
    this.writes++;
    if (this.failWrites) throw new Error('disk full');
    this.data.set(k, v);
  }
}

describe('bookmarks: pure list operations', () => {
  it('adds newest first, de-duplicates and moves a re-saved post to the top', () => {
    let l = addBookmark([], post(1), 10);
    l = addBookmark(l, post(2), 20);
    expect(l.map((b) => b.id)).toEqual([hex(2), hex(1)]);
    l = addBookmark(l, post(1, { likes: 99 }), 30);
    expect(l.map((b) => b.id)).toEqual([hex(1), hex(2)]);
    expect(l[0]).toMatchObject({ savedAt: 30, post: { likes: 99 } });
    expect(l).toHaveLength(2);
  });

  it('removes and toggles', () => {
    const l = addBookmark(addBookmark([], post(1), 1), post(2), 2);
    expect(removeBookmark(l, hex(1)).map((b) => b.id)).toEqual([hex(2)]);
    expect(removeBookmark(l, 'nope')).toHaveLength(2);
    const on = toggleBookmark([], post(3), 5);
    expect(on.saved).toBe(true);
    expect(hasBookmark(on.list, hex(3))).toBe(true);
    const off = toggleBookmark(on.list, post(3), 6);
    expect(off.saved).toBe(false);
    expect(off.list).toEqual([]);
  });

  it('does not mutate its input and snapshots the post', () => {
    const p = post(1);
    const l0 = addBookmark([], p, 1);
    const l1 = addBookmark(l0, post(2), 2);
    expect(l0).toHaveLength(1);
    p.likes = 1234;
    expect(l1[1]!.post?.likes).toBe(1);
  });

  it('caps the list (oldest dropped)', () => {
    let l = addBookmark([], post(0), 0);
    for (let i = 1; i <= MAX_BOOKMARKS + 5; i++) l = addBookmark(l, post(i), i);
    expect(l).toHaveLength(MAX_BOOKMARKS);
    expect(l[0]!.id).toBe(hex(MAX_BOOKMARKS + 5));
    expect(hasBookmark(l, hex(0))).toBe(false);
  });

  it('refreshes snapshots with chain data, keeping order and savedAt', () => {
    const l = addBookmark(addBookmark([], post(1), 1), post(2), 2);
    const r = refreshSnapshots(l, new Map([[hex(1), post(1, { likes: 50, status: 'hidden' })]]));
    expect(r.map((b) => [b.id, b.savedAt, b.post?.likes, b.post?.status])).toEqual([
      [hex(2), 2, 2, 'visible'],
      [hex(1), 1, 50, 'hidden'],
    ]);
  });

  it('returns the same list when the chain data did not change (new objects, same values)', () => {
    const l = addBookmark(addBookmark([], post(1), 1), post(2), 2);
    expect(refreshSnapshots(l, new Map([[hex(1), post(1)], [hex(2), post(2)]]))).toBe(l);
    expect(refreshSnapshots(l, new Map([[hex(9), post(9)]]))).toBe(l);
    expect(refreshSnapshots(l, new Map([[hex(2), post(2, { reportCount: 1 })]]))).not.toBe(l);
    expect(refreshSnapshots(l, new Map([[hex(2), post(2, { finalRank: 3 })]]))).not.toBe(l);
  });

  it('compares posts by value', () => {
    expect(samePost(post(1), post(1))).toBe(true);
    expect(samePost(post(1), post(1, { dislikes: 1 }))).toBe(false);
    expect(samePost(post(1), post(1, { status: 'removed' }))).toBe(false);
    expect(samePost(null, post(1))).toBe(false);
    expect(samePost(null, null)).toBe(true);
    const { caseId: _drop, ...fewer } = post(1);
    expect(samePost(post(1), fewer as PostJson)).toBe(false);
  });
});

describe('bookmarks: stored data is untrusted', () => {
  it('round-trips through serialize/parse', () => {
    const l = addBookmark(addBookmark([], post(1), 1), post(2), 2);
    expect(parseBookmarks(serializeBookmarks(l))).toEqual(l);
  });

  it('tolerates missing, empty and corrupt data', () => {
    for (const raw of [null, undefined, '', 'not json', '{', '[]', 'null', '42', '"x"', '{"v":1}', '{"items":"x"}', '{"items":{}}']) {
      expect(parseBookmarks(raw as string | null)).toEqual([]);
    }
  });

  it('drops bad entries, keeps good ones, and strips a malformed snapshot', () => {
    const good = post(7);
    const raw = JSON.stringify({
      v: 1,
      items: [
        null,
        7,
        'x',
        { id: 5 },
        { id: '' },
        { id: 'has space', savedAt: 1 },
        { id: 'a'.repeat(300), savedAt: 1 },
        { id: hex(7), savedAt: 70, post: good },
        { id: hex(8), savedAt: 'yesterday', post: { id: hex(8), likes: 'many' } },
        { id: hex(9), savedAt: -5, post: post(10) }, // snapshot of another post: dropped
        { id: hex(11), savedAt: NaN },
      ],
    });
    const l = parseBookmarks(raw);
    expect(l.map((b) => b.id)).toEqual([hex(7), hex(8), hex(9), hex(11)]);
    expect(l[0]!.post).toEqual(good);
    expect(l.find((b) => b.id === hex(8))).toMatchObject({ savedAt: 0, post: null });
    expect(l.find((b) => b.id === hex(9))).toMatchObject({ savedAt: 0, post: null });
  });

  it('de-duplicates by id (newest wins) and sorts newest first', () => {
    const raw = JSON.stringify({
      v: 1,
      items: [
        { id: hex(1), savedAt: 5 },
        { id: hex(2), savedAt: 50 },
        { id: hex(1), savedAt: 9, post: post(1) },
        { id: hex(1), savedAt: 7 },
      ],
    });
    const l = parseBookmarks(raw);
    expect(l.map((b) => [b.id, b.savedAt])).toEqual([
      [hex(2), 50],
      [hex(1), 9],
    ]);
    expect(l[1]!.post?.id).toBe(hex(1));
  });

  it('never returns more than the cap from storage', () => {
    const items = Array.from({ length: MAX_BOOKMARKS + 50 }, (_, i) => ({ id: hex(i), savedAt: i }));
    expect(parseBookmarks(JSON.stringify({ v: 1, items }))).toHaveLength(MAX_BOOKMARKS);
  });
});

describe('BookmarkStore', () => {
  it('persists add / remove / toggle and loads them back', async () => {
    const kv = new MemKV();
    let now = 100;
    const s = new BookmarkStore(kv, BOOKMARKS_KEY, () => now++);
    await s.load();
    expect(s.isLoaded).toBe(true);
    s.add(post(1));
    expect(s.toggle(post(2))).toBe(true);
    expect(s.toggle(post(3))).toBe(true);
    expect(s.toggle(post(3))).toBe(false);
    s.remove(hex(1));
    s.remove('unknown'); // no-op, no write
    await s.flush();
    expect(s.list().map((b) => b.id)).toEqual([hex(2)]);
    expect(kv.writes).toBe(5);

    const again = new BookmarkStore(kv);
    await again.load();
    expect(again.list().map((b) => b.id)).toEqual([hex(2)]);
    expect(again.has(hex(2))).toBe(true);
    expect(again.list()[0]!.post?.id).toBe(hex(2));
  });

  it('writes the latest state last (serialized writes)', async () => {
    const kv = new MemKV();
    const s = new BookmarkStore(kv);
    await s.load();
    for (let i = 0; i < 10; i++) s.toggle(post(1));
    s.toggle(post(2));
    await s.flush();
    expect(parseBookmarks(kv.data.get(BOOKMARKS_KEY)).map((b) => b.id)).toEqual([hex(2)]);
  });

  it('starts empty on corrupt storage and on a failing read', async () => {
    const kv = new MemKV();
    kv.data.set(BOOKMARKS_KEY, '{"items":[{"id":');
    const s = new BookmarkStore(kv);
    expect(await s.load()).toEqual([]);
    const bad = new MemKV();
    bad.failReads = true;
    const s2 = new BookmarkStore(bad);
    expect(await s2.load()).toEqual([]);
    s2.add(post(1));
    expect(s2.has(hex(1))).toBe(true);
  });

  it('keeps working in memory when writes fail', async () => {
    const kv = new MemKV();
    kv.failWrites = true;
    const s = new BookmarkStore(kv);
    await s.load();
    expect(s.toggle(post(1))).toBe(true);
    await expect(s.flush()).resolves.toBeUndefined();
    expect(s.has(hex(1))).toBe(true);
    kv.failWrites = false;
    s.add(post(2));
    await s.flush();
    expect(parseBookmarks(kv.data.get(BOOKMARKS_KEY)).map((b) => b.id)).toEqual([hex(2), hex(1)]);
  });

  it('merges changes made before the stored list finished loading', async () => {
    const kv = new MemKV();
    kv.data.set(BOOKMARKS_KEY, serializeBookmarks(addBookmark(addBookmark([], post(1), 1), post(2), 2)));
    let release: () => void = () => undefined;
    const slow: KeyValue = {
      getItem: (k) => new Promise((r) => (release = () => r(kv.data.get(k) ?? null))),
      setItem: (k, v) => kv.setItem(k, v),
    };
    const s = new BookmarkStore(slow, BOOKMARKS_KEY, () => 10);
    const loading = s.load();
    s.add(post(3)); // saved while loading
    expect(s.toggle(post(2))).toBe(true); // the screen showed it as not saved yet: the tap saves it (fresh time)
    release();
    await loading;
    await s.flush();
    // nothing stored is lost, nothing duplicated
    expect(s.list().map((b) => b.id)).toEqual([hex(2), hex(3), hex(1)]);
    expect(parseBookmarks(kv.data.get(BOOKMARKS_KEY)).map((b) => b.id)).toEqual([hex(2), hex(3), hex(1)]);
  });

  it('notifies subscribers and refreshes snapshots', async () => {
    const s = new BookmarkStore(new MemKV());
    const seen: number[] = [];
    const unsub = s.subscribe((l) => seen.push(l.length));
    await s.load();
    s.add(post(1));
    s.refresh(new Map([[hex(1), post(1, { likes: 77 })]]));
    s.refresh(new Map([[hex(9), post(9)]])); // not saved: no change
    unsub();
    s.add(post(2));
    expect(seen).toEqual([0, 1, 1]);
    expect(s.list().find((b) => b.id === hex(1))?.post?.likes).toBe(77);
  });

  it('does not write or notify when a refresh brings nothing new (polling a saved post)', async () => {
    const kv = new MemKV();
    const s = new BookmarkStore(kv);
    await s.load();
    s.add(post(1));
    await s.flush();
    const writes = kv.writes;
    let calls = 0;
    s.subscribe(() => calls++);
    const before = s.list();
    for (let i = 0; i < 5; i++) s.refresh(new Map([[hex(1), post(1)]]));
    await s.flush();
    expect(kv.writes).toBe(writes);
    expect(calls).toBe(0);
    expect(s.list()).toBe(before);
    s.refresh(new Map([[hex(1), post(1, { likes: 2 })]]));
    await s.flush();
    expect(kv.writes).toBe(writes + 1);
    expect(calls).toBe(1);
  });
});

describe('share helpers', () => {
  it('builds the app link from origin + expo base path', () => {
    expect(appLink('https://x.github.io', '/Jack/app')).toBe('https://x.github.io/Jack/app/');
    expect(appLink('https://x.github.io/', 'Jack/app/')).toBe('https://x.github.io/Jack/app/');
    expect(appLink('http://localhost:8090', '')).toBe('http://localhost:8090/');
    expect(appLink('http://localhost:8090', undefined)).toBe('http://localhost:8090/');
    expect(appLink('', '/Jack/app')).toBe('/Jack/app/');
    expect(appLink('', null)).toBe('/');
  });

  it('shortens the first non-empty line of the post text', () => {
    expect(shareExcerpt('\n  hello world  \nsecond')).toBe('hello world');
    expect(shareExcerpt(undefined)).toBe('');
    const ka = 'ა'.repeat(200);
    const ex = shareExcerpt(ka, 50);
    expect([...ex]).toHaveLength(50);
    expect(ex.endsWith('…')).toBe(true);
    expect(shareExcerpt('😀'.repeat(10), 5)).toBe('😀😀😀😀…');
  });

  it('builds the payload and the single-message form', () => {
    const p = sharePayload('Look', 'hi', 'https://a/b/');
    expect(p).toEqual({ title: 'Scroll to Earn', text: 'Look: “hi”', url: 'https://a/b/' });
    expect(sharePayload('Look', '', 'u').text).toBe('Look');
    expect(shareMessage(p)).toBe('Look: “hi”\nhttps://a/b/');
  });
});

describe('rail counts and liked list', () => {
  it('formats counts compactly', () => {
    expect([0, -3, NaN, 7, 999, 1000, 1049, 1250, 9999, 10_000, 12_345, 999_999, 1_000_000, 3_456_789, 12_000_000].map(fmtCount)).toEqual([
      '0', '0', '0', '7', '999', '1K', '1K', '1.2K', '9.9K', '10K', '12K', '999K', '1M', '3.4M', '12M',
    ]);
  });

  it('lists liked posts: session likes first, then chain likes by height, no dislikes, no duplicates', () => {
    const tx = (postId: string, dir: number, height: number, type = 'vote') => ({ height, stx: { tx: { type, postId, dir } } });
    const txs = [tx('a', 1, 5), tx('b', -1, 6), tx('c', 1, 9), tx('d', 1, 7, 'report'), tx('e', 1, 3)];
    const session = new Map<string, 1 | -1>([
      ['x', 1],
      ['c', 1],
      ['y', -1],
      ['z', 1],
      ['e', -1], // chain says like, but this device knows it was a dislike: trust the newer local knowledge
    ]);
    expect(likedPostIds(txs, session)).toEqual(['z', 'c', 'x', 'a']);
    expect(likedPostIds(txs, new Map())).toEqual(['c', 'a', 'e']);
    expect(likedPostIds(txs, session, 2)).toEqual(['z', 'c']);
  });
});

describe('home-screen install hint', () => {
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
  const ipad = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
  const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
  it('is offered only in an iPhone / iPad browser tab', () => {
    expect(isIosBrowserTab(iphone, false)).toBe(true);
    expect(isIosBrowserTab(iphone, true)).toBe(false); // already the home-screen app
    expect(isIosBrowserTab(ipad, undefined, 5)).toBe(true);
    expect(isIosBrowserTab(ipad, undefined, 0)).toBe(false); // a real Mac
    expect(isIosBrowserTab(android, false, 5)).toBe(false);
  });
});

describe('thumbnail text size', () => {
  it('shrinks only as far as the longest word needs, within bounds', () => {
    // short words: the max size
    expect(fitWordFont('ორშაბათი. ყავა №3.', 97, 10.5, 8.5)).toBe(10.5);
    // a 12-letter Georgian word in an 80-px tile (320-px phone) gets smaller than 10.5
    const f = fitWordFont('მთვარე დღეს ჩვეულებრივზე დიდია.', 80, 10.5, 8.5);
    expect(f).toBeLessThan(10.5);
    expect(f * 0.7 * [...'ჩვეულებრივზე'].length).toBeLessThanOrEqual(80);
    // never below the minimum; unknown width or empty text: the max
    expect(fitWordFont('ა'.repeat(40), 80, 10.5, 8.5)).toBe(8.5);
    expect(fitWordFont('ნარიყალადან.', 0, 10.5, 8.5)).toBe(10.5);
    expect(fitWordFont('   ', 80, 10.5, 8.5)).toBe(10.5);
  });
});
