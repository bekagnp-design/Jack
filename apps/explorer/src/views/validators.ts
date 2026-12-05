import { h } from '../dom.js';
import { t } from '../i18n.js';
import { liveness } from '../data.js';
import { addrLink, badge, bar, page, section, table, type Ctx } from '../ui.js';

export const VALIDATOR_WINDOW = 30;

export async function validatorsView(ctx: Ctx): Promise<HTMLElement> {
  const [vs, blocks] = await Promise.all([ctx.api.call('ste_getValidators', {}), ctx.blocks.latest(ctx.info.height, VALIDATOR_WINDOW)]);
  const live = liveness(blocks);
  const recent = liveness(blocks.slice(0, 10));
  const n = vs.validators.length;
  const quorum = Math.floor((2 * n) / 3) + 1;
  const rows = vs.validators.map((v) => {
    const signed = live.signed.get(v.address) ?? 0;
    const isOnline = (recent.signed.get(v.address) ?? 0) > 0;
    const pct = live.window ? (signed / live.window) * 100 : 0;
    return [
      h('span', { class: 'strong' }, v.name),
      addrLink(ctx, v.address),
      String(v.power),
      isOnline ? badge(t('online'), 'ok') : badge(t('offline'), 'bad'),
      h('div', { class: 'cellbar' }, `${signed} / ${live.window}`, bar(pct, isOnline ? '' : 'bad')),
      String(live.proposed.get(v.address) ?? 0),
    ];
  });
  return page(
    t('validatorsTitle'),
    section(null, h('p', { class: 'muted' }, t('validatorsHint')), h('p', { class: 'strong' }, t('quorumNeeded', { q: quorum, n }))),
    section(null, table([t('name'), t('address'), t('power'), t('status'), t('signedRecent', { n: live.window }), t('proposedRecent', { n: blocks.length })], rows)),
    vs.pending
      ? section(
          t('pendingSet', { h: vs.pending.effectiveHeight }),
          table(
            [t('name'), t('address'), t('power')],
            vs.pending.validators.map((v) => [v.name, addrLink(ctx, v.address), String(v.power)]),
          ),
        )
      : null,
  );
}
