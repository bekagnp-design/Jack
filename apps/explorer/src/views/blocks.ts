import { blockHash, parseBlock } from '@ste/core';
import { h } from '../dom.js';
import { fmtAgo, fmtInt, fmtTime } from '../format.js';
import { getLang, t } from '../i18n.js';
import { href } from '../router.js';
import { txIdOfJson } from '../data.js';
import { addrLink, blockLink, empty, fullHash, kv, page, rawJson, section, table, txLink, txSummary, txTypeBadge, type BlockJ, type Ctx } from '../ui.js';
import { notFoundView } from './misc.js';

const PAGE = 25;

export async function blocksView(ctx: Ctx, before: number | null): Promise<HTMLElement> {
  const tip = ctx.info.height;
  const start = before === null ? tip : Math.min(tip, before - 1);
  const list = await ctx.api.call('ste_getBlocks', { beforeHeight: start + 1, limit: PAGE });
  const now = ctx.now();
  const lang = getLang();
  const rows = list.map((b) => [
    blockLink(b.height),
    h('span', { class: 'mono muted', title: b.hash }, b.hash.slice(0, 16) + '…'),
    h('span', { class: 'muted' }, fmtAgo(b.timeMs, now, lang)),
    addrLink(ctx, b.proposer),
    String(b.round),
    String(b.txCount),
  ]);
  const last = list[list.length - 1];
  const nav = h(
    'div',
    { class: 'pager' },
    before !== null ? h('a', { href: href.blocks(Math.min(tip + 1, start + PAGE + 1) > tip ? undefined : start + PAGE + 1), class: 'btn' }, t('newer')) : h('span'),
    last && last.height > 1 ? h('a', { href: href.blocks(last.height), class: 'btn' }, t('older')) : h('span'),
  );
  return page(t('blocksTitle'), section(null, table([t('block'), t('hash'), t('age'), t('proposer'), t('round'), t('txs')], rows, 'blocks'), nav));
}

function headerRows(ctx: Ctx, b: BlockJ, hash: string): [string, ReturnType<typeof h> | string | (string | HTMLElement)[]][] {
  const hd = b.header;
  return [
    [t('hash'), fullHash(hash)],
    [t('time'), `${fmtTime(hd.timeMs)} · ${fmtAgo(hd.timeMs, ctx.now(), getLang())}`],
    [t('proposer'), h('span', null, addrLink(ctx, hd.proposer))],
    [t('round'), String(hd.round)],
    [t('txs'), String(b.txs.length)],
    [t('prevHash'), hd.height > 1 ? h('a', { href: href.block(hd.height - 1), class: 'mono break' }, hd.prevHash) : h('span', { class: 'mono break' }, hd.prevHash)],
    [t('stateRoot'), h('span', { class: 'mono break' }, hd.stateRoot)],
    [t('txRoot'), h('span', { class: 'mono break' }, hd.txRoot)],
    [t('validatorsHash'), h('span', { class: 'mono break' }, hd.validatorsHash)],
  ];
}

/** Recompute the header hash locally (the block is parsed strictly first). */
export function verifiedBlockHash(b: BlockJ): string | null {
  try {
    return blockHash(parseBlock(b).header);
  } catch {
    return null;
  }
}

export async function blockView(ctx: Ctx, ref: { height: number } | { hash: string }): Promise<HTMLElement> {
  const b = 'height' in ref ? await ctx.blocks.get(ref.height) : await ctx.api.call('ste_getBlock', { hash: ref.hash });
  if (!b) return notFoundView('height' in ref ? `#${ref.height}` : ref.hash);
  const hd = b.header;
  const hash = verifiedBlockHash(b) ?? '?';
  const total = ctx.info.validators.length;
  const commit = b.lastCommit;
  const commitSection = section(
    t('commitTitle'),
    commit
      ? [
          h('p', { class: 'muted' }, t('commitHint', { h: commit.height, n: commit.sigs.length, total })),
          table(
            [t('name'), t('address'), t('signature')],
            commit.sigs.map((s) => [ctx.names.get(s.validator) ?? '–', addrLink(ctx, s.validator), h('span', { class: 'mono muted' }, s.sig.slice(0, 24) + '…')]),
          ),
        ]
      : empty(t('noCommit')),
  );
  const txRows = b.txs.map((stx, i) => {
    const id = txIdOfJson(stx);
    return [String(i), id ? txLink(id) : '–', txTypeBadge(stx.tx.type), addrLink(ctx, stx.tx.from), h('span', { class: 'summary' }, txSummary(ctx, stx))];
  });
  const nav = h(
    'div',
    { class: 'pager' },
    hd.height > 1 ? h('a', { href: href.block(hd.height - 1), class: 'btn' }, t('prev')) : h('span'),
    hd.height < ctx.info.height ? h('a', { href: href.block(hd.height + 1), class: 'btn' }, t('next')) : h('span'),
  );
  return page(
    [t('block'), ' ', h('span', { class: 'accent' }, `#${fmtInt(hd.height)}`)],
    nav,
    section(null, kv(headerRows(ctx, b, hash))),
    section(t('txs'), txRows.length ? table(['#', 'tx', t('type'), t('from'), ''], txRows, 'txs') : empty(t('noTxsInBlock'))),
    commitSection,
    b.evidence.length ? section(t('evidence'), h('pre', { class: 'mono' }, JSON.stringify(b.evidence, null, 2))) : null,
    rawJson(b),
  );
}
