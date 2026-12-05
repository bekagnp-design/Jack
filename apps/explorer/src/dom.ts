// Tiny DOM builder. Everything from the chain (memos, names, hashes) is untrusted: it is only
// ever inserted as text nodes. This module never uses innerHTML, and links are restricted to
// in-app hash routes or http(s) URLs.

export type Child = Node | string | number | null | undefined | false | Child[];

export interface Attrs {
  class?: string;
  id?: string;
  href?: string;
  title?: string;
  style?: string;
  role?: string;
  'aria-label'?: string;
  'aria-live'?: string;
  'aria-hidden'?: string;
  'aria-current'?: string;
  'data-k'?: string;
  type?: string;
  value?: string;
  placeholder?: string;
  target?: string;
  rel?: string;
  lang?: string;
  tabindex?: string;
  onclick?: (ev: MouseEvent) => void;
  onsubmit?: (ev: SubmitEvent) => void;
  oninput?: (ev: Event) => void;
}

const SAFE_HREF = /^(#\/[^\s]*|https?:\/\/[^\s]+|\.{0,2}\/[^\s]*)$/;

/** True if `href` is safe to put in an anchor (hash route, relative path, http(s)). */
export function isSafeHref(href: string): boolean {
  return typeof href === 'string' && href.length <= 2048 && SAFE_HREF.test(href) && !/^javascript:/i.test(href);
}

export function append(el: Element, child: Child): void {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    for (const c of child) append(el, c);
    return;
  }
  if (typeof child === 'string' || typeof child === 'number') {
    el.appendChild(document.createTextNode(String(child)));
    return;
  }
  el.appendChild(child);
}

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === 'onclick') el.addEventListener('click', v as EventListener);
      else if (k === 'onsubmit') el.addEventListener('submit', v as EventListener);
      else if (k === 'oninput') el.addEventListener('input', v as EventListener);
      else if (k === 'href') {
        if (isSafeHref(v as string)) el.setAttribute('href', v as string);
      } else if (k === 'class') el.className = v as string;
      else el.setAttribute(k, String(v));
    }
  }
  for (const c of children) append(el, c);
  return el;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** SVG element with numeric/string attributes (values are set as attributes, never parsed as markup). */
export function s<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, ...children: (SVGElement | string | null)[]): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of children) {
    if (c === null) continue;
    if (typeof c === 'string') el.appendChild(document.createTextNode(c));
    else el.appendChild(c);
  }
  return el;
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}
