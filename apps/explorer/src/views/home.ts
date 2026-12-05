import { TOTAL_SUPPLY } from '@ste/core';
import { h } from '../dom.js';
import { fmtAgo, fmtDuration, fmtInt, fmtPct, fmtSteCompact, pctNumber } from '../format.js';
import { getLang, t } from '../i18n.js';
import { href } from '../router.js';
import { liveness, txsOfBlocks } from '../data.js';
import { addrLink, bar, blockLink, empty, section, stat, table, txLink, txSummary, txTypeBadge, type Ctx } from '../ui.js';

export const LIVENESS_WINDOW = 10;

/** Supply cards (shared by home and supply page). */
export function supplyCards(ctx: Ctx): HTMLElement {
  const i = ctx.info;
  const cap = TOTAL_SUPPLY;
  const mined = BigInt(i.totalSupply);
  const toMine = cap - mined;
  return h(
    'div',
    { class: 'supply' },
    h(
      'div',
      { class: 'supply-main' },
      h('div', { class: 'stat-label' }, t('mined')),
      h('div', { class: 'supply-big' }, fmtSteCompact(mined), h('span', { class: 'unit' }, ' STE')),
      h('div', { class: 'stat-sub' }, t('ofCap', { p: fmtPct(mined, cap, 6) }), ' · ', t('cap'), ' ', fmtSteCompact(cap)),
      bar(Math.max(pctNumber(mined, cap), mined > 0n ? 0.6 : 0), 'accent'),
    ),
    h(
      'div',
      { class: 'supply-grid' },
      stat(t('toMine'), [fmtSteCompact(toMine), h('span', { class: 'unit' }, ' STE')]),
      stat(t('pot'), [fmtSteCompact(i.rewardsPool), h('span', { class: 'unit' }, ' STE')], t('potHint')),
      stat(t('burned'), [fmtSteCompact(i.burned), h('span', { class: 'unit' }, ' STE')], t('burnedHint')),
      stat(t('circulating'), [fmtSteCompact(i.circulating), h('span', { class: 'unit' }, ' STE')], t('circulatingHint')),
    ),
  );
}

export async function homeView(ctx: Ctx): Promise<HTMLElement> {
  const i = ctx.info;
  const L = i.params.epochLengthBlocks;
  const blocks = await ctx.blocks.latest(i.height, Math.max(LIVENESS_WINDOW, 12));
  const live = liveness(blocks.slice(0, LIVENESS_WINDOW));
  const online = i.validators.filter((v) => (live.signed.get(v.address) ?? 0) > 0).length;
  const inEpoch = Math.max(0, i.height - i.epochStartHeight + 1);
  const lang = getLang();
  const now = ctx.now();
  const txs = txsOfBlocks(blocks, 10);
  const quorum = Math.floor((2 * i.validators.length) / 3) + 1;

  const stats = h(
    'div',
    { class: 'stats' },
    stat(t('height'), h('a', { href: href.block(Math.max(1, i.height)) }, fmtInt(i.height)), i.chainId),
    stat(t('epoch'), fmtInt(i.epoch), t('epochProgress', { a: inEpoch, b: L }), bar((inEpoch / L) * 100)),
    stat(
      t('validatorsOnline'),
      h('a', { href: href.validators(), class: online >= quorum ? 'ok' : 'bad' }, `${online} / ${i.validators.length}`),
      t('validatorsOnlineHint', { n: LIVENESS_WINDOW }),
    ),
    stat(t('lastBlock'), i.height > 0 ? fmtAgo(i.lastBlockTimeMs, now, lang) : '–', `${t('blockTime')} ${fmtDuration(i.params.blockTimeMs, lang)}`),
  );

  const blockRows = blocks.slice(0, 8).map((b) => [
    blockLink(b.header.height),
    h('span', { class: 'muted nowrap' }, fmtAgo(b.header.timeMs, now, lang)),
    addrLink(ctx, b.header.proposer),
    h('span', { class: b.txs.length ? '' : 'muted' }, String(b.txs.length)),
    b.lastCommit ? `${b.lastCommit.sigs.length}/${i.validators.length}` : '–',
  ]);

  const txRows = txs.map((x) => [
    x.txId ? txLink(x.txId) : '–',
    txTypeBadge(x.stx.tx.type),
    addrLink(ctx, x.stx.tx.from),
    h('span', { class: 'summary' }, txSummary(ctx, x.stx)),
    blockLink(x.height),
  ]);

  return h(
    'div',
    { class: 'page home' },
    stats,
    section(t('supplyTitle'), supplyCards(ctx), h('p', { class: 'more' }, h('a', { href: href.supply() }, t('emission'), ' →'))),
    h(
      'div',
      { class: 'two-col' },
      section(
        [t('latestBlocks'), h('a', { href: href.blocks(), class: 'card-link' }, t('viewAll'))],
        table([t('block'), t('age'), t('proposer'), t('txs'), 'commit'], blockRows, 'blocks'),
      ),
      section(t('latestTxs'), txRows.length ? table(['tx', t('type'), t('from'), '', t('block')], txRows, 'txs') : empty(t('noTxsYet'))),
    ),
  );
}
