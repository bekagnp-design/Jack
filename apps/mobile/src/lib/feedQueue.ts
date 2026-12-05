// Feed queue merge (pure, unit tested): keep the card order stable while the chain moves under it.
export interface QueuePost {
  id: string;
  author: string;
}

/**
 * - drops posts that left the feed (day ended, hidden by moderation) — except the top card, which is
 *   kept so it is not yanked away from under the user's finger (a vote on it may then fail cleanly)
 * - refreshes data (like counts) of posts still present
 * - appends new posts (not mine, not voted, not seen) at the end, in feed order
 */
export function mergeQueue<P extends QueuePost>(queue: P[], fresh: P[], me: string | null, exclude: Set<string>): P[] {
  const byId = new Map(fresh.map((p) => [p.id, p]));
  const out: P[] = [];
  const inQueue = new Set<string>();
  queue.forEach((p, i) => {
    if (exclude.has(p.id)) return;
    const f = byId.get(p.id);
    if (f) out.push(f);
    else if (i === 0) out.push(p);
    else return;
    inQueue.add(p.id);
  });
  for (const p of fresh) {
    if (inQueue.has(p.id) || exclude.has(p.id) || p.author === me) continue;
    out.push(p);
    inQueue.add(p.id);
  }
  return out;
}

/**
 * When the queue runs low (fewer than `min` cards), posts the user only SKIPPED today come back at its end, the
 * earliest skip first: a skip means "not now", and they can still be rated today. Never posts I voted on, hid or
 * wrote, never one already queued, never the one just swiped away (it would come straight back).
 * `seenOrder`: posts swiped away, oldest first; `rated`: voted or hidden.
 */
export function recycleSkipped<P extends QueuePost>(
  queue: P[],
  fresh: P[],
  me: string | null,
  seenOrder: readonly string[],
  rated: Set<string>,
  justSwiped: string | null,
  min = 2,
): P[] {
  if (queue.length >= min) return [];
  const byId = new Map(fresh.map((p) => [p.id, p]));
  const queued = new Set(queue.map((p) => p.id));
  const out: P[] = [];
  for (const id of seenOrder) {
    const p = byId.get(id);
    if (!p || queued.has(id) || rated.has(id) || id === justSwiped || p.author === me) continue;
    out.push(p);
    queued.add(id);
  }
  return out;
}
