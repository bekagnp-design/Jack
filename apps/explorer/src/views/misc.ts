import { isValidAddress } from '@ste/core';
import { h } from '../dom.js';
import { t } from '../i18n.js';
import { classifySearch, href } from '../router.js';
import { page, section, type Ctx } from '../ui.js';

export function notFoundView(what: string): HTMLElement {
  return page(t('notFound'), section(null, h('p', { class: 'muted' }, t('notFoundHint')), h('p', { class: 'mono break' }, what.slice(0, 120)), h('a', { href: href.home(), class: 'btn' }, t('navHome'))));
}

export function errorView(message: string, retry: () => void): HTMLElement {
  const b = h('button', { class: 'btn', type: 'button' }, t('retry'));
  b.addEventListener('click', retry);
  return page(t('errorTitle'), section(null, h('p', { class: 'mono muted' }, message.slice(0, 300)), b));
}

/**
 * Resolve a search string to a route. Hashes are tried as tx, block, post, then case.
 * Returns the hash route to go to, or null.
 */
export async function resolveSearch(ctx: Ctx, q: string): Promise<string | null> {
  const k = classifySearch(q);
  switch (k.kind) {
    case 'height':
      return k.height <= ctx.info.height ? href.block(k.height) : null;
    case 'address':
      return isValidAddress(k.address) ? href.account(k.address) : null;
    case 'hash': {
      const [tx, block, post, cs] = await Promise.all([
        ctx.api.call('ste_getTx', { txId: k.hash }).catch(() => null),
        ctx.api.call('ste_getBlock', { hash: k.hash }).catch(() => null),
        ctx.api.call('ste_getPost', { postId: k.hash }).catch(() => null),
        ctx.api.call('ste_getCase', { caseId: k.hash }).catch(() => null),
      ]);
      if (tx) return href.tx(k.hash);
      if (block) return href.block(block.header.height);
      if (post) return href.post(k.hash);
      if (cs) return href.case(k.hash);
      return null;
    }
    default:
      return null;
  }
}

export async function searchView(ctx: Ctx, q: string): Promise<HTMLElement | string> {
  if (q) {
    const target = await resolveSearch(ctx, q);
    if (target) return target;
  }
  return page(t('searchTitle'), section(null, q ? h('p', null, t('searchNothing', { q })) : null, h('p', { class: 'muted' }, t('searchHint'))));
}
