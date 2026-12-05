// Private bookmarks of this device (AsyncStorage, the same store as the app settings). Never sent anywhere.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { BookmarkStore, type Bookmark } from '@/lib/bookmarks';
import type { PostJson } from '@/lib/chain/types';
import { rememberClip } from '@/lib/content/media';

interface BookmarksCtx {
  loaded: boolean;
  list: readonly Bookmark[];
  ids: ReadonlySet<string>;
  isSaved(id: string): boolean;
  /** returns true when the post is now saved; `clip` = the DEMO clip it shows (kept for after a demo restart) */
  toggle(post: PostJson, clip?: string | null): boolean;
  remove(id: string): void;
  /** update the stored snapshots with fresh chain data */
  refresh(fresh: ReadonlyMap<string, PostJson>): void;
}

const Ctx = createContext<BookmarksCtx | null>(null);

export function BookmarksProvider({ children }: { children: ReactNode }) {
  const [store] = useState(() => new BookmarkStore(AsyncStorage));
  const [list, setList] = useState<readonly Bookmark[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const unsub = store.subscribe(setList);
    let alive = true;
    store
      .load()
      .then((l) => {
        if (!alive) return;
        setList(l);
        setLoaded(true);
      })
      .catch(() => alive && setLoaded(true));
    return () => {
      alive = false;
      unsub();
    };
  }, [store]);

  const toggle = useCallback((post: PostJson, clip?: string | null) => store.toggle(post, clip), [store]);
  // saved DEMO clips stay playable after the in-app chain restarted (ids only, never bytes)
  useEffect(() => {
    for (const b of list) if (b.clip && b.post) rememberClip(b.post.contentHash, b.clip);
  }, [list]);
  const remove = useCallback((id: string) => store.remove(id), [store]);
  const refresh = useCallback((fresh: ReadonlyMap<string, PostJson>) => store.refresh(fresh), [store]);

  const value = useMemo<BookmarksCtx>(() => {
    const ids = new Set(list.map((b) => b.id));
    return { loaded, list, ids, isSaved: (id) => ids.has(id), toggle, remove, refresh };
  }, [loaded, list, toggle, remove, refresh]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useBookmarks(): BookmarksCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useBookmarks outside BookmarksProvider');
  return c;
}
