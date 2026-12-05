import { h, type Child } from '../dom.js';
import { fmtAgo, fmtDuration, fmtInt, fmtPpm, fmtSte, fmtSteCompact, fmtTime, short } from '../format.js';
import { getLang, t, tDyn } from '../i18n.js';
import { href } from '../router.js';
import { addrLink, bar, blockLink, caseLink, empty, fullHash, kv, page, postArt, postLink, section, stat, statusBadge, ste, table, voteBar, type Ctx, type EpochResultJ, type PostJ } from '../ui.js';
import { notFoundView } from './misc.js';

/** How many past epoch results the top page lists. */
export const EPOCHS_LISTED = 7;

function postCard(ctx: Ctx, p: PostJ, rank: number): HTMLElement {
  return h(
    'a',
    { href: href.post(p.id), class: `postcard ${rank === 1 ? 'first' : ''}` },
    h('div', { class: 'postcard-rank' }, `#${rank}`),
    postArt(p.contentHash, p.mediaType),
    h(
      'div',
      { class: 'postcard-body' },
      h('div', { class: 'postcard-meta' }, tDyn('c_', p.category), ' · ', tDyn('m_', p.mediaType)),
      h('div', { class: 'votes' }, h('span', { class: 'up' }, `▲ ${p.likes}`), '  ', h('span', { class: 'down' }, `▼ ${p.dislikes}`)),
      voteBar(p.likes, p.dislikes),
      h('div', { class: 'postcard-score muted' }, fmtPpm(p.scorePpm)),
      h('div', { class: 'postcard-author mono muted' }, ctx.names.get(p.author) ?? short(p.author, 8, 4)),
    ),
  );
}

/**
 * Per-point value of a share: share / (weightedPoints / 100), where a full-weight point counts 100.
 * Returns base units per point (bigint) or null if nobody earned points.
 */
export function stePerPoint(share: string, weightedPoints: number): bigint | null {
  if (!Number.isSafeInteger(weightedPoints) || weightedPoints <= 0) return null;
  return (BigInt(share) * 100n) / BigInt(weightedPoints);
}

function splitTable(r: EpochResultJ): HTMLElement | null {
  if (!r.split) return null;
  const rows: Child[][] = (
    [
      ['scrollers', 45],
      ['creators', 40],
      ['validators', 15],
    ] as const
  ).map(([k, pct]) => {
    const s = r.split![k];
    const per = stePerPoint(s.share, s.weightedPoints);
    return [
      `${t(k)} · ${pct}%`,
      ste(s.share),
      fmtInt(Math.floor(s.weightedPoints / 100)),
      ste(s.paid),
      per === null ? h('span', { class: 'muted' }, t('noPointsRollover')) : [t('perPoint'), ' ', ste(per, 4)],
    ];
  });
  return table(['', t('share'), t('points'), t('paid'), ''], rows, 'split');
}

function epochSummary(r: EpochResultJ): HTMLElement {
  return h(
    'div',
    { class: 'stats' },
    stat(t('potTotal'), ste(r.pot ?? r.cap), r.minted !== undefined ? [t('minted'), ': ', fmtSteCompact(r.minted), ' STE'] : null),
    stat(t('paid'), ste(r.paidTotal)),
    stat(t('rollover'), ste(r.rollover ?? '0')),
    stat(t('rankedPosts'), fmtInt(r.rankedCount)),
  );
}

export async function topView(ctx: Ctx): Promise<HTMLElement> {
  const i = ctx.info;
  const past: number[] = [];
  for (let e = i.epoch - 1; e >= 0 && past.length < EPOCHS_LISTED; e--) past.push(e);
  const [feed, ...results] = await Promise.all([ctx.api.call('ste_getFeed', { sort: 'top', limit: 12 }), ...past.map((epoch) => ctx.api.call('ste_getEpochResult', { epoch }))]);
  const left = Math.max(0, i.epochEndHeight - i.height);
  const lang = getLang();
  const live = section(
    t('topLive', { e: i.epoch }),
    h('p', { class: 'muted' }, t('topEndsIn', { n: left, t: fmtDuration(left * i.params.blockTimeMs, lang) })),
    bar(((i.params.epochLengthBlocks - left) / i.params.epochLengthBlocks) * 100),
    feed.posts.length ? h('div', { class: 'postgrid' }, feed.posts.map((p, idx) => postCard(ctx, p, idx + 1))) : empty(t('topEmpty')),
  );
  const rows = results
    .filter((r): r is EpochResultJ => r !== null)
    .map((r) => {
      const win = r.top[0];
      return [
        h('a', { href: href.epoch(r.epoch), class: 'accent' }, t('epochTitle', { e: r.epoch })),
        h('span', { class: 'muted' }, t('heights', { a: r.startHeight, b: r.endHeight })),
        ste(r.pot ?? r.cap),
        ste(r.paidTotal),
        fmtInt(r.rankedCount),
        win ? postLink(win.postId) : '–',
      ];
    });
  return page(
    t('topTitle'),
    live,
    section(t('epochResults'), h('p', { class: 'muted' }, t('splitRule')), rows.length ? table([t('epoch'), '', t('potTotal'), t('paid'), t('rankedPosts'), t('winner')], rows) : empty(t('noEpochResults'))),
  );
}

export async function epochView(ctx: Ctx, epoch: number): Promise<HTMLElement> {
  const r = await ctx.api.call('ste_getEpochResult', { epoch });
  if (!r) {
    if (epoch >= ctx.info.epoch) return topView(ctx);
    return page(t('epochTitle', { e: epoch }), section(null, empty(t('epochNotKept', { n: ctx.info.params.epochResultsKept }))));
  }
  const topRows = r.top.slice(0, 20).map((p) => [
    h('span', { class: p.rank === 1 ? 'accent strong' : '' }, `#${p.rank}`),
    postLink(p.postId),
    addrLink(ctx, p.author),
    h('span', { class: 'up' }, String(p.likes)),
    h('span', { class: 'down' }, String(p.dislikes)),
    fmtPpm(p.scorePpm),
  ]);
  const rewardRows = r.rewards
    .slice()
    .sort((a, b) => (BigInt(b.amount) > BigInt(a.amount) ? 1 : BigInt(b.amount) < BigInt(a.amount) ? -1 : 0))
    .slice(0, 60)
    .map((e) => [
      addrLink(ctx, e.address),
      tDyn('r_', e.kind),
      e.postId ? postLink(e.postId) : '–',
      e.points !== undefined ? fmtInt(e.points) : '–',
      e.weightPercent !== undefined ? `${e.weightPercent}%` : '–',
      ste(e.amount, 4),
      e.unlockHeight !== null ? blockLink(e.unlockHeight) : h('span', { class: 'muted' }, t('immediately')),
    ]);
  const nav = h(
    'div',
    { class: 'pager' },
    epoch > 0 ? h('a', { href: href.epoch(epoch - 1), class: 'btn' }, t('prev')) : h('span'),
    epoch + 1 < ctx.info.epoch ? h('a', { href: href.epoch(epoch + 1), class: 'btn' }, t('next')) : h('span'),
  );
  return page(
    [t('epochTitle', { e: epoch }), ' ', h('span', { class: 'muted small' }, t('heights', { a: r.startHeight, b: r.endHeight }))],
    nav,
    epochSummary(r),
    section(t('split'), splitTable(r)),
    section(t('topOfEpoch'), topRows.length ? table([t('rank'), t('post'), t('author'), t('likes'), t('dislikes'), t('wilson')], topRows) : empty(t('topEmpty'))),
    section(`${t('rewards')} (${r.rewards.length})`, rewardRows.length ? table([t('address'), t('kind'), t('post'), t('points'), t('weight'), t('amount'), t('unlockAt')], rewardRows) : empty(t('noRewards'))),
  );
}

export async function postView(ctx: Ctx, postId: string): Promise<HTMLElement> {
  const [p, tx] = await Promise.all([ctx.api.call('ste_getPost', { postId }), ctx.api.call('ste_getTx', { txId: postId })]);
  if (!p) return notFoundView(postId);
  const lang = getLang();
  return page(
    [t('postTitle'), ' ', statusBadge(p.status)],
    h(
      'div',
      { class: 'post-hero' },
      postArt(p.contentHash, p.mediaType, 'lg'),
      h(
        'div',
        { class: 'post-hero-body' },
        h('div', { class: 'votes big' }, h('span', { class: 'up' }, `▲ ${p.likes}`), '   ', h('span', { class: 'down' }, `▼ ${p.dislikes}`)),
        voteBar(p.likes, p.dislikes),
        h('div', { class: 'muted' }, `${t('wilson')}: ${fmtPpm(p.scorePpm)}`),
        p.finalRank !== null ? h('div', { class: 'accent strong' }, `${t('finalRank')}: #${p.finalRank}`) : null,
        h('p', { class: 'muted small' }, t('mediaNote')),
      ),
    ),
    section(
      null,
      kv([
        ['postId', fullHash(p.id)],
        [t('author'), addrLink(ctx, p.author)],
        [t('epoch'), h('a', { href: href.epoch(p.epoch) }, String(p.epoch))],
        [t('block'), [blockLink(p.height), ' · ', fmtTime(p.timeMs), ' · ', fmtAgo(p.timeMs, ctx.now(), lang)]],
        [t('category'), tDyn('c_', p.category)],
        [t('mediaType'), tDyn('m_', p.mediaType)],
        [t('size'), `${fmtInt(p.size)} B`],
        [t('contentHash'), h('span', { class: 'mono break' }, p.contentHash)],
        [t('mediaRef'), h('span', { class: 'mono break' }, p.mediaRef)],
        [t('reports'), String(p.reportCount)],
        [t('caseId'), p.caseId ? caseLink(p.caseId) : '–'],
        [t('tx'), tx ? h('a', { href: href.tx(p.id), class: 'mono' }, short(p.id, 10, 6)) : '–'],
      ]),
    ),
  );
}
