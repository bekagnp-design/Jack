// Private bookmarks ("saved" posts): kept on THIS device only. No chain tx, no server call, no public count.
// Pure logic + a tiny store over a key-value backend (AsyncStorage in the app, a Map in tests).
// Stored data is untrusted on read: anything malformed is dropped, never thrown.
import type { PostJson } from '@/lib/chain/types';
import { isClipId } from '@/lib/content/clip';

export const BOOKMARKS_KEY = 'ste.bookmarks.v1';
/** oldest bookmarks are dropped beyond this, so the stored blob stays small */
export const MAX_BOOKMARKS = 500;

/**
 * A saved post. `post` is a snapshot taken when it was saved: the grid can still show it when the chain no
 * longer has the post (the DEMO chain restarts on every launch). Fresh chain data replaces it when available.
 */
export interface Bookmark {
  id: string;
  savedAt: number;
  post: PostJson | null;
  /**
   * DEMO: id of the bundled clip the post showed, so it still plays after the demo chain restarted. Only ids and
   * the chain snapshot are stored, never video bytes or object URLs.
   */
  clip?: string;
}

interface StoredV1 {
  v: 1;
  items: Bookmark[];
}

const ID_RE = /^[0-9A-Za-z_-]{1,128}$/;

export function isPostId(x: unknown): x is string {
  return typeof x === 'string' && ID_RE.test(x);
}

const str = (o: Record<string, unknown>, k: string) => typeof o[k] === 'string';
const num = (o: Record<string, unknown>, k: string) => typeof o[k] === 'number' && Number.isFinite(o[k] as number);

/** Shape check of a stored post snapshot (enough for the thumbnail and the viewer to render safely). */
export function isPostSnapshot(x: unknown, id: string): x is PostJson {
  if (!x || typeof x !== 'object') return false;
  const o = x as Record<string, unknown>;
  return (
    o.id === id &&
    str(o, 'author') &&
    str(o, 'contentHash') &&
    str(o, 'mediaType') &&
    str(o, 'category') &&
    str(o, 'status') &&
    num(o, 'timeMs') &&
    num(o, 'likes') &&
    num(o, 'dislikes')
  );
}

/** Parse the stored JSON. Corrupt input yields []; bad entries are skipped; duplicates keep the newest. */
export function parseBookmarks(raw: string | null | undefined): Bookmark[] {
  if (!raw) return [];
  let o: unknown;
  try {
    o = JSON.parse(raw);
  } catch {
    return [];
  }
  const items = o && typeof o === 'object' && Array.isArray((o as { items?: unknown }).items) ? (o as { items: unknown[] }).items : [];
  const byId = new Map<string, Bookmark>();
  for (const it of items) {
    if (!it || typeof it !== 'object') continue;
    const e = it as Record<string, unknown>;
    if (!isPostId(e.id)) continue;
    const savedAt = typeof e.savedAt === 'number' && Number.isFinite(e.savedAt) && e.savedAt >= 0 ? e.savedAt : 0;
    const prev = byId.get(e.id);
    if (prev && prev.savedAt >= savedAt) continue;
    const post = isPostSnapshot(e.post, e.id) ? e.post : null;
    byId.set(e.id, { id: e.id, savedAt, post, ...(post && isClipId(e.clip) ? { clip: e.clip } : {}) });
  }
  return sortBookmarks([...byId.values()]).slice(0, MAX_BOOKMARKS);
}

export function serializeBookmarks(list: readonly Bookmark[]): string {
  const v: StoredV1 = { v: 1, items: list.slice(0, MAX_BOOKMARKS) };
  return JSON.stringify(v);
}

/** newest first (stable for equal times) */
export function sortBookmarks(list: Bookmark[]): Bookmark[] {
  return list.map((b, i) => [b, i] as const).sort((a, b) => b[0].savedAt - a[0].savedAt || a[1] - b[1]).map(([b]) => b);
}

export function hasBookmark(list: readonly Bookmark[], id: string): boolean {
  return list.some((b) => b.id === id);
}

/** Save (or move to the top with a fresh snapshot if already saved). */
export function addBookmark(list: readonly Bookmark[], post: PostJson, nowMs: number, clip?: string | null): Bookmark[] {
  if (!isPostId(post.id)) return [...list];
  const rest = list.filter((b) => b.id !== post.id);
  return [{ id: post.id, savedAt: nowMs, post: { ...post }, ...(isClipId(clip) ? { clip } : {}) }, ...rest].slice(0, MAX_BOOKMARKS);
}

export function removeBookmark(list: readonly Bookmark[], id: string): Bookmark[] {
  return list.filter((b) => b.id !== id);
}

export function toggleBookmark(list: readonly Bookmark[], post: PostJson, nowMs: number, clip?: string | null): { list: Bookmark[]; saved: boolean } {
  return hasBookmark(list, post.id) ? { list: removeBookmark(list, post.id), saved: false } : { list: addBookmark(list, post, nowMs, clip), saved: true };
}

/** Same post data (the chain hands out new objects on every call, mostly with nothing changed). */
export function samePost(a: PostJson | null, b: PostJson | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a) as (keyof PostJson)[];
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => {
    const x = a[k];
    const y = b[k];
    return x === y || (typeof x === 'object' && typeof y === 'object' && JSON.stringify(x) === JSON.stringify(y));
  });
}

/**
 * Replace snapshots with fresh chain data (keeps order and savedAt; posts the chain no longer knows keep their
 * snapshot). Returns the SAME array when nothing changed, so callers can skip the write.
 */
export function refreshSnapshots(list: readonly Bookmark[], fresh: ReadonlyMap<string, PostJson>): readonly Bookmark[] {
  let changed = false;
  const next = list.map((b) => {
    const p = fresh.get(b.id);
    if (!p || samePost(b.post, p)) return b;
    changed = true;
    return { ...b, post: p };
  });
  return changed ? next : list;
}

/** The storage this needs: AsyncStorage satisfies it. */
export interface KeyValue {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/**
 * Bookmarks of one device. Writes are serialized so a quick save/unsave never persists an older state last.
 * A failing backend never throws to the UI: the in-memory list stays authoritative for the session.
 */
export class BookmarkStore {
  private items: Bookmark[] = [];
  private loaded = false;
  /** load() finished */
  private ready = false;
  /** ids added/removed before load() finished */
  private readonly touched = new Set<string>();
  private writing: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<(list: readonly Bookmark[]) => void>();

  constructor(
    private readonly kv: KeyValue,
    private readonly key: string = BOOKMARKS_KEY,
    private readonly now: () => number = Date.now,
  ) {}

  async load(): Promise<readonly Bookmark[]> {
    let raw: string | null = null;
    try {
      raw = await this.kv.getItem(this.key);
    } catch {
      raw = null;
    }
    const stored = parseBookmarks(raw);
    if (this.loaded) {
      // changed before the load finished: keep those changes and add back the stored ones not touched since
      const merged = [...this.items, ...stored.filter((b) => !this.touched.has(b.id) && !hasBookmark(this.items, b.id))];
      if (merged.length !== this.items.length) this.set(sortBookmarks(merged).slice(0, MAX_BOOKMARKS));
    } else {
      this.items = stored;
      this.loaded = true;
      this.emit();
    }
    this.touched.clear();
    this.ready = true;
    return this.items;
  }

  get isLoaded(): boolean {
    return this.ready;
  }

  list(): readonly Bookmark[] {
    return this.items;
  }

  has(id: string): boolean {
    return hasBookmark(this.items, id);
  }

  add(post: PostJson, clip?: string | null): void {
    this.touch(post.id);
    this.set(addBookmark(this.items, post, this.now(), clip));
  }

  remove(id: string): void {
    if (!this.has(id)) return;
    this.touch(id);
    this.set(removeBookmark(this.items, id));
  }

  /** returns true when the post is now saved */
  toggle(post: PostJson, clip?: string | null): boolean {
    this.touch(post.id);
    const r = toggleBookmark(this.items, post, this.now(), clip);
    this.set(r.list);
    return r.saved;
  }

  /** no write and no re-render unless a saved post's data really changed */
  refresh(fresh: ReadonlyMap<string, PostJson>): void {
    if (fresh.size === 0) return;
    const next = refreshSnapshots(this.items, fresh);
    if (next !== this.items) this.set([...next]);
  }

  subscribe(fn: (list: readonly Bookmark[]) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  /** resolves when every write queued so far has been attempted */
  flush(): Promise<void> {
    return this.writing;
  }

  private touch(id: string): void {
    if (!this.ready) this.touched.add(id);
  }

  private set(next: Bookmark[]): void {
    this.items = next;
    this.loaded = true;
    this.emit();
    const blob = serializeBookmarks(next);
    this.writing = this.writing.then(() => this.kv.setItem(this.key, blob)).catch(() => undefined);
  }

  private emit(): void {
    for (const l of this.listeners) l(this.items);
  }
}
