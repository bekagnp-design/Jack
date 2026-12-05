import { isValidAddress } from '@ste/core';
import { h } from '../dom.js';
import { fmtAgo, fmtInt, fmtSte, short } from '../format.js';
import { getLang, t, tDyn } from '../i18n.js';
import { href } from '../router.js';
import { txIdOfJson } from '../data.js';
import { badge, blockLink, empty, fullHash, page, postArt, section, stat, ste, table, txLink, txSummary, txTypeBadge, voteBar, type Ctx, type PostJ } from '../ui.js';
import { notFoundView } from './misc.js';

/** How many past epochs the account page scans for the author's posts. */
export const POST_EPOCHS_SCANNED = 6;

export interface SeniorityInfo {
  young: boolean;
  youngUntilEpoch: number;
  vests: boolean;
  vestUntilEpoch: number;
}

/** Seniority status of a registered account at the current epoch (mirrors the reward rules, display only). */
export function seniorityOf(joinedHeight: number, height: number, p: { epochLengthBlocks: number; seniority: { youngAccountEpochs: number; vestIfYoungerThanEpochs: number } }): SeniorityInfo {
  const L = p.epochLengthBlocks;
  const age = height - joinedHeight;
  const youngLimit = p.seniority.youngAccountEpochs * L;
  const vestLimit = p.seniority.vestIfYoungerThanEpochs * L;
  return {
    young: age < youngLimit,
    youngUntilEpoch: Math.floor((joinedHeight + youngLimit) / L),
    vests: age < vestLimit,
    vestUntilEpoch: Math.floor((joinedHeight + vestLimit) / L),
  };
}

export async function accountView(ctx: Ctx, address: string): Promise<HTMLElement> {
  if (!isValidAddress(address)) return notFoundView(address);
  const i = ctx.info;
  const epochs: number[] = [];
  for (let e = i.epoch; e >= 0 && epochs.length < POST_EPOCHS_SCANNED; e--) epochs.push(e);
  const [acc, txs, rewards, ...feeds] = await Promise.all([
    ctx.api.call('ste_getAccount', { address }),
    ctx.api.call('ste_getAccountTxs', { address, limit: 25 }),
    ctx.api.call('ste_getRewards', { address, limit: 60 }),
    ...epochs.map((epoch) => ctx.api.call('ste_getFeed', { epoch, author: address, sort: 'new', limit: 20 })),
  ]);
  const posts: PostJ[] = feeds.flatMap((f) => f.posts);
  const lang = getLang();
  const now = ctx.now();
  const validatorName = ctx.names.get(address);
  const p = i.params;

  const badges = h(
    'div',
    { class: 'badges' },
    validatorName ? badge(`${t('validatorBadge')} · ${validatorName}`, 'accent') : null,
    acc.registered ? badge(t('registered'), 'ok') : badge(t('notRegistered'), ''),
    acc.registered && acc.joinedHeight !== null ? h('span', { class: 'muted' }, t('joined', { h: acc.joinedHeight })) : null,
  );

  const stats = h(
    'div',
    { class: 'stats' },
    stat(t('available'), ste(acc.balance)),
    stat(t('vesting'), ste(acc.locked)),
    stat(t('total'), ste(acc.total)),
    stat(t('reputation'), fmtInt(acc.reputation), `${t('nonce')} ${acc.nonce}`),
  );

  const vestRows = acc.vesting
    .filter((v) => v.unlockHeight > i.height)
    .map((v) => [ste(v.amount, 4), blockLink(v.unlockHeight), h('span', { class: 'muted' }, t('inBlocks', { n: v.unlockHeight - i.height }))]);

  let seniorityBlock: HTMLElement | null = null;
  if (acc.registered && acc.joinedHeight !== null) {
    const s = seniorityOf(acc.joinedHeight, i.height, p);
    seniorityBlock = section(
      t('seniority'),
      h(
        'ul',
        { class: 'bullets' },
        h('li', null, s.young ? t('seniorityYoung', { p: p.seniority.youngWeightPercent, e: s.youngUntilEpoch }) : t('seniorityFull')),
        h('li', null, s.vests ? t('seniorityVest', { n: p.seniority.rewardVestEpochs, e: s.vestUntilEpoch }) : t('seniorityNoVest')),
        acc.usage.epoch === i.epoch
          ? h(
              'li',
              null,
              t('usageToday'),
              ': ',
              t('usageLine', {
                v: acc.usage.votes,
                vm: p.limits.votesPerEpoch,
                p: acc.usage.posts,
                pm: p.limits.postsPerEpoch,
                r: acc.usage.reports,
                rm: p.limits.reportsPerEpoch,
              }),
            )
          : null,
      ),
    );
  }

  const postRows = posts.map((x) => [
    h('a', { href: href.post(x.id), class: 'row' }, postArt(x.contentHash, x.mediaType, 'xs'), h('span', { class: 'mono' }, short(x.id, 8, 4))),
    h('a', { href: href.epoch(x.epoch) }, String(x.epoch)),
    tDyn('c_', x.category),
    h('div', { class: 'votes' }, h('span', { class: 'up' }, `▲${x.likes}`), ' ', h('span', { class: 'down' }, `▼${x.dislikes}`), voteBar(x.likes, x.dislikes)),
    x.finalRank !== null ? `#${x.finalRank}` : '–',
  ]);

  const rewardRows = rewards.map((r) => [
    h('a', { href: href.epoch(r.epoch) }, String(r.epoch)),
    tDyn('r_', r.entry.kind),
    r.entry.points !== undefined ? fmtInt(r.entry.points) : '–',
    r.entry.weightPercent !== undefined ? `${r.entry.weightPercent}%` : '–',
    ste(r.entry.amount, 4),
    r.entry.unlockHeight !== null ? blockLink(r.entry.unlockHeight) : h('span', { class: 'muted' }, t('immediately')),
  ]);

  const txRows = txs.map((x) => {
    const id = txIdOfJson(x.stx) ?? x.txId;
    const incoming = x.stx.tx.from !== address;
    return [
      txLink(id),
      txTypeBadge(x.stx.tx.type),
      incoming ? badge('IN', 'ok') : badge('OUT', ''),
      h('span', { class: 'summary' }, txSummary(ctx, x.stx)),
      blockLink(x.height),
      h('span', { class: 'muted' }, fmtAgo(x.timeMs, now, lang)),
    ];
  });

  return page(
    [t('account'), ' ', h('span', { class: 'accent' }, short(address, 10, 6))],
    section(null, fullHash(address), badges, acc.exists ? null : h('p', { class: 'muted' }, t('unknownAccount'))),
    stats,
    section(t('vestingSchedule'), vestRows.length ? table([t('amount'), t('unlockAt'), ''], vestRows) : empty(t('noVesting'))),
    seniorityBlock,
    section(t('rewardsHistory'), rewardRows.length ? table([t('epoch'), t('kind'), t('points'), t('weight'), t('amount'), t('unlockAt')], rewardRows) : empty(t('noRewards'))),
    section(t('accountPosts'), postRows.length ? table([t('post'), t('epoch'), t('category'), t('votes'), t('finalRank')], postRows) : empty(t('noPosts'))),
    section(t('accountTxs'), txRows.length ? table(['tx', t('type'), '', '', t('block'), t('age')], txRows, 'txs') : empty(t('noAccountTxs'))),
    h('p', { class: 'muted small' }, `${t('fee')}: ${fmtSte(p.transferFee, 9)} STE`),
  );
}
