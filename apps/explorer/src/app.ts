// App shell: header (brand, nav, search, language, source), router, live refresh.
import { h, clear } from './dom.js';
import { getLang, setLang, t, type Lang } from './i18n.js';
import { href, parseRoute, type Route } from './router.js';
import { BlockCache } from './data.js';
import type { ApiStatus, ExplorerApi } from './api/types.js';
import type { ChainInfoJ, Ctx } from './ui.js';
import { homeView } from './views/home.js';
import { blockView, blocksView } from './views/blocks.js';
import { txView } from './views/tx.js';
import { accountView } from './views/account.js';
import { epochView, postView, topView } from './views/posts.js';
import { caseView, moderationView } from './views/moderation.js';
import { validatorsView } from './views/validators.js';
import { supplyView } from './views/supply.js';
import { errorView, notFoundView, searchView } from './views/misc.js';

/** routes re-rendered when a new block arrives */
const LIVE: ReadonlySet<Route['name']> = new Set(['home', 'blocks', 'top', 'moderation', 'validators', 'supply', 'account', 'post', 'case']);
const MIN_REFRESH_MS = 1500;

export interface AppOptions {
  root: HTMLElement;
  api: ExplorerApi;
  lang: Lang;
  /** shown under the header (e.g. rejected RPC URL) */
  notice?: string | null;
  onLangChange?: (l: Lang) => void;
  now?: () => number;
}

export interface App {
  render(reason?: 'route' | 'head'): Promise<void>;
  destroy(): void;
}

export function mountApp(opts: AppOptions): App {
  const { root, api } = opts;
  const now = opts.now ?? (() => Date.now());
  setLang(opts.lang);
  const blocks = new BlockCache(api);
  let seq = 0;
  let lastRefresh = 0;
  let pendingTimer: ReturnType<typeof setTimeout> | null = null;
  let destroyed = false;

  const content = h('main', { class: 'content', id: 'content' });
  const statusEl = h('span', { class: 'status' });
  const navEl = h('nav', { class: 'nav', 'aria-label': 'main' });
  const header = h('header', { class: 'top' });
  const banner = h('div', { class: 'banner', role: 'note' });
  const footer = h('footer', { class: 'footer' });

  function renderStatus(s: ApiStatus): void {
    clear(statusEl);
    statusEl.className = `status ${s.state}`;
    const label =
      s.state === 'live'
        ? t('statusLive')
        : s.state === 'warming'
          ? `${t('statusWarming')} ${s.height}/${s.target}`
          : s.state === 'error'
            ? `${t('statusError')}: ${s.message.slice(0, 60)}`
            : t('statusConnecting');
    statusEl.append(h('span', { class: 'dot', 'aria-hidden': 'true' }), label);
  }

  function buildChrome(): void {
    clear(header);
    clear(navEl);
    clear(banner);
    clear(footer);
    const route = parseRoute(location.hash);
    const items: [string, string, Route['name'][]][] = [
      [href.home(), t('navHome'), ['home']],
      [href.blocks(), t('navBlocks'), ['blocks', 'block', 'blockHash', 'tx']],
      [href.top(), t('navTop'), ['top', 'epoch', 'post']],
      [href.moderation(), t('navModeration'), ['moderation', 'case']],
      [href.validators(), t('navValidators'), ['validators']],
      [href.supply(), t('navSupply'), ['supply']],
    ];
    for (const [link, label, names] of items) {
      navEl.append(h('a', { href: link, class: names.includes(route.name) ? 'active' : '', ...(names.includes(route.name) ? { 'aria-current': 'page' } : {}) }, label));
    }
    const input = h('input', { type: 'search', placeholder: t('searchPlaceholder'), 'aria-label': t('search') });
    const form = h('form', { class: 'search', role: 'search' }, input);
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const q = input.value.trim();
      if (q) location.hash = href.search(q);
    });
    const langBtn = h('button', { class: 'lang', type: 'button', title: getLang() === 'ka' ? 'English' : 'ქართული' }, t('langToggle'));
    langBtn.addEventListener('click', () => {
      const next: Lang = getLang() === 'ka' ? 'en' : 'ka';
      setLang(next);
      document.documentElement.lang = next;
      opts.onLangChange?.(next);
      buildChrome();
      void render('route');
    });
    const source =
      api.mode === 'demo'
        ? h('span', { class: 'source demo', title: t('modeDemoHint') }, t('modeDemo'))
        : h('span', { class: 'source rpc', title: api.label }, `${t('modeRpc')} · ${api.label}`);
    header.append(
      h(
        'div',
        { class: 'top-row' },
        h('a', { href: href.home(), class: 'brand' }, h('span', { class: 'logo', 'aria-hidden': 'true' }, 'S'), h('span', null, t('brand')), h('span', { class: 'brand-sub' }, t('explorer'))),
        form,
        h('div', { class: 'top-right' }, statusEl, langBtn),
      ),
      h('div', { class: 'nav-row' }, navEl, source),
    );
    banner.append(h('strong', null, 'TESTNET'), ' · ', t('testnetBanner'));
    if (opts.notice) banner.append(h('span', { class: 'notice' }, ' ', opts.notice));
    footer.append(h('div', null, t('footer')), h('div', { class: 'muted small' }, `${t('sourceLabel')}: ${api.mode === 'demo' ? t('modeDemoHint') : api.label}`));
    renderStatus(api.status());
  }

  async function view(ctx: Ctx, route: Route): Promise<HTMLElement | string> {
    switch (route.name) {
      case 'home':
        return homeView(ctx);
      case 'blocks':
        return blocksView(ctx, route.before);
      case 'block':
        return blockView(ctx, { height: route.height });
      case 'blockHash':
        return blockView(ctx, { hash: route.hash });
      case 'tx':
        return txView(ctx, route.txId);
      case 'account':
        return accountView(ctx, route.address);
      case 'post':
        return postView(ctx, route.postId);
      case 'top':
        return topView(ctx);
      case 'epoch':
        return epochView(ctx, route.epoch);
      case 'moderation':
        return moderationView(ctx);
      case 'case':
        return caseView(ctx, route.caseId);
      case 'validators':
        return validatorsView(ctx);
      case 'supply':
        return supplyView(ctx);
      case 'search':
        return searchView(ctx, route.q);
      case 'notFound':
        return notFoundView(route.path);
    }
  }

  async function render(reason: 'route' | 'head' = 'route'): Promise<void> {
    if (destroyed) return;
    const route = parseRoute(location.hash);
    if (reason === 'head') {
      if (!LIVE.has(route.name) || (route.name === 'blocks' && route.before !== null)) return;
      // do not pull the page from under a reader who is selecting text or hovering the chart
      const sel = typeof window.getSelection === 'function' ? window.getSelection() : null;
      if (sel && sel.toString().length > 0) return;
      if (root.querySelector('.chart:hover, details[open]')) return;
    }
    const my = ++seq;
    if (reason === 'route' && !content.firstChild) content.append(h('div', { class: 'loading' }, t('loading')));
    let el: HTMLElement | string;
    try {
      const info: ChainInfoJ = await api.call('ste_chainInfo', {});
      blocks.setChain(`${info.chainId}/${info.genesisHash}`);
      const names = new Map(info.validators.map((v) => [v.address, v.name] as [string, string]));
      el = await view({ api, info, names, blocks, now }, route);
    } catch (e) {
      el = errorView(e instanceof Error ? e.message : String(e), () => void render('route'));
    }
    if (my !== seq || destroyed) return;
    if (typeof el === 'string') {
      location.replace(el);
      return;
    }
    const y = window.scrollY;
    clear(content);
    content.append(el);
    if (reason === 'head') window.scrollTo(0, y);
    lastRefresh = now();
  }

  function onHead(): void {
    if (pendingTimer) return;
    const wait = Math.max(0, MIN_REFRESH_MS - (now() - lastRefresh));
    pendingTimer = setTimeout(() => {
      pendingTimer = null;
      void render('head');
    }, wait);
  }

  const onHash = () => {
    buildChrome();
    window.scrollTo(0, 0);
    void render('route');
  };
  window.addEventListener('hashchange', onHash);
  const offHead = api.onHead(onHead);
  const offStatus = api.onStatus(renderStatus);

  document.documentElement.lang = opts.lang;
  clear(root);
  root.append(banner, header, content, footer);
  buildChrome();
  void render('route');

  return {
    render,
    destroy() {
      destroyed = true;
      window.removeEventListener('hashchange', onHash);
      offHead();
      offStatus();
      if (pendingTimer) clearTimeout(pendingTimer);
    },
  };
}
