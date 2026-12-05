// Shared UI pieces. All chain data goes through h() as text.
import type { Jsonify, RpcResultJson, SignedTx } from '@ste/core';
import { h, s, type Child } from './dom.js';
import { fmtSte, short, shortAddr, pctNumber } from './format.js';
import { t, tDyn } from './i18n.js';
import { href } from './router.js';
import type { ExplorerApi } from './api/types.js';
import type { BlockCache } from './data.js';

export type ChainInfoJ = RpcResultJson<'ste_chainInfo'>;
export type BlockJ = NonNullable<RpcResultJson<'ste_getBlock'>>;
export type TxLookupJ = NonNullable<RpcResultJson<'ste_getTx'>>;
export type PostJ = NonNullable<RpcResultJson<'ste_getPost'>>;
export type CaseJ = NonNullable<RpcResultJson<'ste_getCase'>>;
export type EpochResultJ = NonNullable<RpcResultJson<'ste_getEpochResult'>>;
export type SignedTxJ = Jsonify<SignedTx>;

export interface Ctx {
  api: ExplorerApi;
  blocks: BlockCache;
  info: ChainInfoJ;
  /** validator address -> display name */
  names: Map<string, string>;
  now(): number;
}

export function page(title: Child, ...children: Child[]): HTMLElement {
  return h('div', { class: 'page' }, h('h1', { class: 'page-title' }, title), ...children);
}

export function section(title: Child, ...children: Child[]): HTMLElement {
  return h('section', { class: 'card' }, title ? h('h2', { class: 'card-title' }, title) : null, ...children);
}

export function stat(label: string, value: Child, sub?: Child, extra?: Child): HTMLElement {
  return h('div', { class: 'stat' }, h('div', { class: 'stat-label' }, label), h('div', { class: 'stat-value' }, value), sub ? h('div', { class: 'stat-sub' }, sub) : null, extra ?? null);
}

export function bar(pct: number, kind = ''): HTMLElement {
  const w = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  return h('div', { class: `bar ${kind}`, role: 'progressbar', 'aria-label': `${w.toFixed(1)}%` }, h('div', { class: 'bar-fill', style: `width:${w.toFixed(2)}%` }));
}

export function kv(rows: [string, Child][]): HTMLElement {
  return h('dl', { class: 'kv' }, rows.map(([k, v]) => [h('dt', null, k), h('dd', null, v)]));
}

export function table(head: string[], rows: Child[][], cls = ''): HTMLElement {
  return h(
    'div',
    { class: 'table-wrap' },
    h('table', { class: `tbl ${cls}` }, h('thead', null, h('tr', null, head.map((x) => h('th', null, x)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c)))))),
  );
}

export function empty(msg: string): HTMLElement {
  return h('p', { class: 'empty' }, msg);
}

export function mono(s: string, title?: string): HTMLElement {
  return h('span', { class: 'mono', ...(title ? { title } : {}) }, s);
}

export function ste(v: string | bigint, decimals = 2): HTMLElement {
  return h('span', { class: 'amount' }, fmtSte(v, decimals), h('span', { class: 'unit' }, ' STE'));
}

export function addrLink(ctx: Ctx, a: string | null | undefined): Child {
  if (!a) return '–';
  const name = ctx.names.get(a);
  return h('a', { href: href.account(a), class: 'mono addr', title: a }, name ? h('span', { class: 'vname' }, name) : null, name ? ' ' : null, shortAddr(a));
}

export function blockLink(height: number): HTMLElement {
  return h('a', { href: href.block(height), class: 'mono' }, `#${height.toLocaleString('en-US')}`);
}

export function txLink(id: string): HTMLElement {
  return h('a', { href: href.tx(id), class: 'mono', title: id }, short(id, 10, 6));
}

export function postLink(id: string): HTMLElement {
  return h('a', { href: href.post(id), class: 'mono', title: id }, short(id, 10, 6));
}

export function caseLink(id: string): HTMLElement {
  return h('a', { href: href.case(id), class: 'mono', title: id }, short(id, 10, 6));
}

export function badge(text: string, kind = ''): HTMLElement {
  return h('span', { class: `badge ${kind}` }, text);
}

export function txTypeBadge(type: string): HTMLElement {
  return badge(tDyn('t_', type), `tx-${type}`);
}

/** One-line human summary of a tx body. */
export function txSummary(ctx: Ctx, stx: SignedTxJ): Child {
  const tx = stx.tx;
  switch (tx.type) {
    case 'transfer':
      return [ste(tx.amount), ' → ', addrLink(ctx, tx.to)];
    case 'register':
      return t('registered');
    case 'post':
      return [tDyn('c_', tx.category), ' · ', tDyn('m_', tx.mediaType)];
    case 'vote':
      return [h('span', { class: tx.dir === 1 ? 'up' : 'down' }, tx.dir === 1 ? '▲ ' + t('like') : '▼ ' + t('dislike')), ' ', postLink(tx.postId)];
    case 'report':
      return [tDyn('rr_', tx.reason), ' ', postLink(tx.postId)];
    case 'moderation_flag':
      return [tDyn('rr_', tx.reason), ` · ${tx.score}`, ' ', postLink(tx.postId)];
    case 'moderation_vote':
      return [tx.choice === 'remove' ? t('remove') : t('keep'), ' ', caseLink(tx.caseId)];
    case 'stake':
    case 'unstake':
      return ste(tx.amount);
    case 'validator_set_change':
      return `${tx.payload.validators.length} → #${tx.payload.effectiveHeight}`;
    case 'keys_change':
      return `registrars ${tx.payload.registrars.length} · oracles ${tx.payload.moderationOracles.length}`;
    default:
      return '';
  }
}

/** Line icons for the media type (photo / video / text). */
export function mediaIcon(mediaType: string): SVGSVGElement {
  const svg = s('svg', { viewBox: '0 0 24 24', class: 'art-svg' });
  if (mediaType === 'video') svg.appendChild(s('path', { d: 'M8 5.5v13l11-6.5z', fill: 'rgba(255,255,255,0.9)' }));
  else if (mediaType === 'text') svg.appendChild(s('path', { d: 'M5 6h14M5 10h14M5 14h10M5 18h7' }));
  else {
    svg.appendChild(s('rect', { x: 3.5, y: 5, width: 17, height: 14, rx: 2.5 }));
    svg.appendChild(s('path', { d: 'M3.5 16l5-5 4 4 3-3 5 5' }));
    svg.appendChild(s('circle', { cx: 15.5, cy: 9, r: 1.6 }));
  }
  return svg;
}

/** Deterministic artwork for a post (we do not fetch media in the explorer): a gradient from the content hash. */
export function postArt(contentHash: string, mediaType: string, size = 'md'): HTMLElement {
  const n = (i: number) => parseInt(contentHash.slice(i, i + 2), 16) || 0;
  const h1 = Math.round((n(0) / 255) * 360);
  const h2 = (h1 + 40 + Math.round((n(2) / 255) * 120)) % 360;
  const angle = Math.round((n(4) / 255) * 360);
  const el = h('div', { class: `art art-${size}`, style: `background:linear-gradient(${angle}deg,hsl(${h1} 70% 45%),hsl(${h2} 75% 30%))`, 'aria-hidden': 'true' });
  el.appendChild(mediaIcon(mediaType));
  return el;
}

export function voteBar(likes: number, dislikes: number): HTMLElement {
  const total = likes + dislikes;
  const p = total === 0 ? 0 : (likes / total) * 100;
  return h('div', { class: 'votebar', title: `${likes} / ${dislikes}` }, h('div', { class: 'votebar-up', style: `width:${p.toFixed(1)}%` }));
}

export function weightBar(keep: string, remove: string): HTMLElement {
  const k = BigInt(keep);
  const r = BigInt(remove);
  const p = pctNumber(r, k + r);
  return h('div', { class: 'votebar mod', title: `${fmtSte(keep)} / ${fmtSte(remove)}` }, h('div', { class: 'votebar-down', style: `width:${p.toFixed(1)}%` }));
}

export function statusBadge(status: string): HTMLElement {
  const kind = status === 'visible' || status === 'kept' ? 'ok' : status === 'open' || status === 'hidden' ? 'warn' : 'bad';
  return badge(tDyn('postStatus_', status) !== status ? tDyn('postStatus_', status) : tDyn('case_', status), kind);
}

export function copyBtn(text: string): HTMLElement {
  const b = h('button', { class: 'copy', type: 'button', title: t('copy'), 'aria-label': t('copy') }, '⧉');
  b.addEventListener('click', () => {
    const done = () => {
      b.textContent = '✓';
      setTimeout(() => (b.textContent = '⧉'), 1200);
    };
    try {
      void navigator.clipboard?.writeText(text).then(done, () => undefined);
    } catch {
      // clipboard not available
    }
  });
  return b;
}

export function fullHash(s: string): HTMLElement {
  return h('span', { class: 'hashline' }, h('span', { class: 'mono break' }, s), copyBtn(s));
}

/** Pretty JSON in a <details>, as text. */
export function rawJson(v: unknown): HTMLElement {
  return h('details', { class: 'raw' }, h('summary', null, t('rawJson')), h('pre', { class: 'mono' }, JSON.stringify(v, null, 2)));
}
