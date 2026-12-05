import { h } from '../dom.js';
import { fmtSte } from '../format.js';
import { t, tDyn } from '../i18n.js';
import { addrLink, blockLink, caseLink, empty, fullHash, kv, page, postLink, section, statusBadge, ste, table, weightBar, type CaseJ, type Ctx } from '../ui.js';
import { notFoundView } from './misc.js';

function caseRow(ctx: Ctx, c: CaseJ) {
  const when =
    c.status === 'open'
      ? h('span', { class: 'muted' }, t('closesAt', { h: c.closesHeight }), ' · ', t('inBlocks', { n: Math.max(0, c.closesHeight - ctx.info.height) }))
      : h('span', { class: 'muted' }, t('resolvedAt', { h: c.resolvedHeight ?? c.closesHeight }));
  return [
    caseLink(c.id),
    statusBadge(c.status),
    c.openedBy === 'oracle' ? [tDyn('openedBy_', c.openedBy), c.aiScore !== null ? ` · ${c.aiScore}` : ''] : tDyn('openedBy_', c.openedBy),
    tDyn('rr_', c.reason),
    postLink(c.postId),
    h('div', { class: 'modvotes' }, h('span', { class: 'up' }, fmtSte(c.keepWeight, 0)), ' / ', h('span', { class: 'down' }, fmtSte(c.removeWeight, 0)), weightBar(c.keepWeight, c.removeWeight)),
    when,
  ];
}

export async function moderationView(ctx: Ctx): Promise<HTMLElement> {
  const [open, closed] = await Promise.all([ctx.api.call('ste_listCases', { status: 'open', limit: 50 }), ctx.api.call('ste_listCases', { limit: 50 })]);
  const done = closed.filter((c) => c.status !== 'open');
  const head = [t('caseId'), t('status'), t('openedBy'), t('reason'), t('post'), `${t('keep')} / ${t('remove')} (STE)`, ''];
  return page(
    t('moderationTitle'),
    section(null, h('p', { class: 'muted' }, t('moderationHint')), h('p', { class: 'muted small' }, t('quorum', { q: fmtSte(ctx.info.params.moderation.quorumWeight, 0) }))),
    section(`${t('case_open')} (${open.length})`, open.length ? table(head, open.map((c) => caseRow(ctx, c))) : empty(t('noCases'))),
    section(`${t('case_kept')} / ${t('case_removed')}`, done.length ? table(head, done.map((c) => caseRow(ctx, c))) : empty(t('noCases'))),
  );
}

export async function caseView(ctx: Ctx, caseId: string): Promise<HTMLElement> {
  const c = await ctx.api.call('ste_getCase', { caseId });
  if (!c) return notFoundView(caseId);
  const votes = c.votes.map((v) => [addrLink(ctx, v.voter), h('span', { class: v.choice === 'remove' ? 'down' : 'up' }, v.choice === 'remove' ? t('remove') : t('keep')), ste(v.weight)]);
  return page(
    [t('caseTitle'), ' ', statusBadge(c.status)],
    section(
      null,
      kv([
        [t('caseId'), fullHash(c.id)],
        [t('post'), postLink(c.postId)],
        [t('openedBy'), tDyn('openedBy_', c.openedBy)],
        [t('reason'), tDyn('rr_', c.reason)],
        [t('score'), c.aiScore !== null ? `${c.aiScore} / 100` : '–'],
        [t('block'), [blockLink(c.openedHeight), ' → ', blockLink(c.closesHeight)]],
        [`${t('keep')} / ${t('remove')}`, [ste(c.keepWeight), ' / ', ste(c.removeWeight), weightBar(c.keepWeight, c.removeWeight)]],
        [t('status'), c.resolvedHeight !== null ? t('resolvedAt', { h: c.resolvedHeight }) : t('closesAt', { h: c.closesHeight })],
      ]),
      h('p', { class: 'muted small' }, t('quorum', { q: fmtSte(ctx.info.params.moderation.quorumWeight, 0) })),
    ),
    section(t('votes'), votes.length ? table([t('voter'), t('choice'), t('weight')], votes) : empty(t('noVotes'))),
  );
}
