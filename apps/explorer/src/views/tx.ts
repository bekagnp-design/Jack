import { h, type Child } from '../dom.js';
import { fmtAgo, fmtInt, fmtSte, fmtTime } from '../format.js';
import { getLang, t, tDyn } from '../i18n.js';
import { addrLink, badge, blockLink, caseLink, fullHash, kv, page, postArt, postLink, rawJson, section, ste, table, txTypeBadge, type Ctx, type TxLookupJ } from '../ui.js';
import { notFoundView } from './misc.js';

type EventJ = TxLookupJ['receipt']['events'][number];

function eventRow(ctx: Ctx, e: EventJ): Child[] {
  switch (e.type) {
    case 'transfer':
      return [e.type, [addrLink(ctx, e.from), ' → ', addrLink(ctx, e.to), ' ', ste(e.amount), e.fee !== '0' ? ` (${t('fee')} ${fmtSte(e.fee)})` : '']];
    case 'registered':
      return [e.type, [addrLink(ctx, e.address), ` · unlock #${e.unlockHeight}`]];
    case 'post_created':
      return [e.type, [postLink(e.postId), ' · ', addrLink(ctx, e.author)]];
    case 'voted':
      return [e.type, [postLink(e.postId), ' ', e.dir === 1 ? '▲' : '▼']];
    case 'reported':
      return [e.type, [postLink(e.postId), ' · ', tDyn('rr_', e.reason)]];
    case 'case_opened':
      return [e.type, [caseLink(e.caseId), ' · ', tDyn('openedBy_', e.openedBy)]];
    case 'case_voted':
      return [e.type, [caseLink(e.caseId), ' · ', e.choice === 'remove' ? t('remove') : t('keep'), ' · ', ste(e.weight)]];
    case 'case_resolved':
      return [e.type, [caseLink(e.caseId), ' · ', tDyn('case_', e.outcome)]];
    case 'post_status':
      return [e.type, [postLink(e.postId), ' · ', tDyn('postStatus_', e.status)]];
    case 'case_escalated':
      return [e.type, [caseLink(e.caseId), ' · ', tDyn('openedBy_', 'oracle'), ` · ${e.score}`]];
    case 'keys_changed':
      return [e.type, `registrars ${e.registrars} · oracles ${e.moderationOracles}`];
    default:
      return [e.type, h('span', { class: 'mono muted' }, JSON.stringify(e).slice(0, 200))];
  }
}

function bodyRows(ctx: Ctx, lk: TxLookupJ): [string, Child][] {
  const tx = lk.stx.tx;
  switch (tx.type) {
    case 'transfer':
      return [[t('to'), addrLink(ctx, tx.to)], [t('amount'), ste(tx.amount, 9)], ...(tx.memo !== undefined ? ([[t('memo'), h('span', { class: 'memo' }, tx.memo)]] as [string, Child][]) : [])];
    case 'register':
      return [
        [t('attestationRegistrar'), h('span', { class: 'mono break' }, tx.attestation.registrar)],
        [t('phoneHash'), [h('span', { class: 'mono break' }, tx.attestation.phoneHash), h('div', { class: 'muted small' }, t('phoneHashHint'))]],
        [t('attestationHeight'), blockLink(tx.attestation.height)],
      ];
    case 'post':
      return [
        [t('post'), h('div', { class: 'row' }, postArt(tx.contentHash, tx.mediaType, 'sm'), postLink(lk.txId))],
        [t('contentHash'), h('span', { class: 'mono break' }, tx.contentHash)],
        [t('mediaRef'), h('span', { class: 'mono break' }, tx.mediaRef)],
        [t('mediaType'), tDyn('m_', tx.mediaType)],
        [t('category'), tDyn('c_', tx.category)],
        [t('size'), `${fmtInt(tx.size)} B`],
      ];
    case 'vote':
      return [
        [t('post'), postLink(tx.postId)],
        [t('vote'), h('span', { class: tx.dir === 1 ? 'up' : 'down' }, tx.dir === 1 ? '▲ ' + t('like') : '▼ ' + t('dislike'))],
      ];
    case 'report':
      return [
        [t('post'), postLink(tx.postId)],
        [t('reason'), tDyn('rr_', tx.reason)],
      ];
    case 'moderation_flag':
      return [
        [t('post'), postLink(tx.postId)],
        [t('reason'), tDyn('rr_', tx.reason)],
        [t('score'), `${tx.score} / 100`],
      ];
    case 'moderation_vote':
      return [
        [t('caseId'), caseLink(tx.caseId)],
        [t('choice'), tx.choice === 'remove' ? t('remove') : t('keep')],
      ];
    case 'stake':
    case 'unstake':
      return [[t('amount'), ste(tx.amount, 9)]];
    case 'validator_set_change':
      return [
        ['effectiveHeight', String(tx.payload.effectiveHeight)],
        [t('validators'), tx.payload.validators.map((v) => h('div', null, v.name, ' ', addrLink(ctx, v.address)))],
        ['approvals', String(tx.approvals.length)],
      ];
    case 'keys_change':
      return [
        ['registrars', tx.payload.registrars.map((k) => h('div', { class: 'mono' }, k))],
        ['moderationOracles', tx.payload.moderationOracles.map((k) => h('div', { class: 'mono' }, k))],
        ['expiresHeight', String(tx.payload.expiresHeight)],
        ['approvals', String(tx.approvals.length)],
      ];
    default:
      return [];
  }
}

export async function txView(ctx: Ctx, txId: string): Promise<HTMLElement> {
  const lk = await ctx.api.call('ste_getTx', { txId });
  if (!lk) return notFoundView(txId);
  const tx = lk.stx.tx;
  const fee = tx.fee === '0' ? t('feeFree') : t('feeBurned', { fee: fmtSte(tx.fee, 9) });
  const okBadge = lk.receipt.ok ? badge('OK', 'ok') : badge(lk.receipt.error?.code ?? 'ERROR', 'bad');
  return page(
    [t('tx'), ' ', txTypeBadge(tx.type)],
    section(
      null,
      kv([
        ['txId', fullHash(lk.txId)],
        [t('status'), [okBadge, ' ', t('included', { i: lk.index }), ' ', blockLink(lk.height)]],
        [t('time'), `${fmtTime(lk.timeMs)} · ${fmtAgo(lk.timeMs, ctx.now(), getLang())}`],
        [t('from'), addrLink(ctx, tx.from)],
        ...bodyRows(ctx, lk),
        [t('fee'), fee],
        [t('nonce'), String(tx.nonce)],
        [t('expiry'), String(tx.expiry)],
        [t('signer'), h('span', { class: 'mono break muted' }, lk.stx.pubKey)],
      ]),
    ),
    lk.receipt.events.length ? section(t('events'), table([t('type'), ''], lk.receipt.events.map((e) => eventRow(ctx, e)))) : null,
    rawJson(lk),
  );
}
