// "Liked" tab of the profile (pure, unit tested): posts I liked, newest first, from my vote txs on chain plus
// the likes of this session (the wallet's vote map) that may not be in a block yet.

export interface VoteTxLike {
  height: number;
  stx: { tx: { type: string; postId?: string; dir?: number } };
}

/**
 * @param txs my txs (any order; only `vote` txs with dir 1 count)
 * @param session my votes of this session, in insertion order (Map order = order of voting)
 * @param max cap of the result
 */
export function likedPostIds(txs: readonly VoteTxLike[], session: ReadonlyMap<string, 1 | -1>, max = 60): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
  };
  // session likes first (most recent action last in the map), unless the chain says I disliked it
  const sessionLikes = [...session].filter(([, d]) => d === 1).map(([id]) => id).reverse();
  for (const id of sessionLikes) push(id);
  const onChain = txs
    .filter((x) => x.stx.tx.type === 'vote' && x.stx.tx.dir === 1 && typeof x.stx.tx.postId === 'string')
    .slice()
    .sort((a, b) => b.height - a.height);
  for (const x of onChain) push(x.stx.tx.postId as string);
  return out.filter((id) => session.get(id) !== -1).slice(0, max);
}
