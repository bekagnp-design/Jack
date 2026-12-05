// @vitest-environment happy-dom
// Renders every page of the explorer against the demo chain (dispatcher over the real
// simulator) in a DOM, in both languages, and checks that chain data is inserted as text.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STE, txId, type RpcMethod } from '@ste/core';
import { createDemoEngine, type DemoEngine } from '../src/demo/engine.js';
import { mountApp, type App } from '../src/app.js';
import { ApiError, Listeners, type ApiStatus, type ExplorerApi, type HeadInfo } from '../src/api/types.js';
import { createDemoApi } from '../src/api/demo.js';
import { DispatchError } from '../src/api/dispatch.js';
import { h, isSafeHref } from '../src/dom.js';
import { setLang } from '../src/i18n.js';

const EVIL = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';

let engine: DemoEngine;
let api: ExplorerApi;
let app: App;
let root: HTMLElement;
const heads = new Listeners<HeadInfo>();
let evilTx = '';

beforeAll(async () => {
  engine = createDemoEngine({ seed: 'app-test', genesisTimeMs: 1_800_000_000_000, warmupBlocks: 70, outages: false });
  engine.fastForward(64);
  // a transfer whose memo is HTML: it must show up as text, never as markup
  const v = engine.sim.dev.validatorKeys[0]!;
  const user = engine.driver.users[0]!;
  const stx = engine.sim.dev.buildAndSign({ type: 'transfer', to: user.address, amount: STE / 10n, memo: EVIL.slice(0, 120) }, v);
  const res = engine.sim.submitTx(stx);
  expect(res.accepted).toBe(true);
  evilTx = txId(stx.tx);
  engine.fastForward(3);
  const statuses = new Listeners<ApiStatus>();
  api = {
    mode: 'demo',
    label: 'test',
    call: async <M extends RpcMethod>(m: M, p: unknown) => {
      try {
        return engine.call(m, p) as never;
      } catch (e) {
        throw e instanceof DispatchError ? new ApiError(e.code, e.message) : e;
      }
    },
    onHead: (cb) => heads.add(cb),
    onStatus: (cb) => statuses.add(cb),
    status: () => ({ state: 'live' }),
    close: () => undefined,
  };
  root = document.createElement('div');
  root.id = 'app';
  document.body.appendChild(root);
  location.hash = '#/';
  app = mountApp({ root, api, lang: 'ka', now: () => engine.sim.now() });
}, 120_000);

afterAll(() => app?.destroy());

async function go(hash: string): Promise<string> {
  location.hash = hash;
  await app.render('route');
  return root.querySelector('#content')!.textContent ?? '';
}

describe('explorer pages (Georgian default)', () => {
  it('home: stats, supply, latest blocks and txs, live updates', async () => {
    const text = await go('#/');
    expect(root.querySelector('.banner')!.textContent).toContain('ტესტნეტი');
    expect(text).toContain('ბლოკის სიმაღლე');
    expect(text).toContain('4 / 4');
    expect(text).toContain('მოპოვებულია');
    expect(text).toContain('დღის ქვაბი');
    expect(root.querySelectorAll('table.blocks tbody tr').length).toBe(8);
    expect(root.querySelectorAll('table.txs tbody tr').length).toBeGreaterThan(0);
    expect(root.querySelector('nav a.active')!.textContent).toBe('მთავარი');
    const before = root.querySelector('.stat-value')!.textContent;
    engine.fastForward(1);
    await app.render('head');
    expect(root.querySelector('.stat-value')!.textContent).not.toBe(before);
  });

  it('blocks list and block detail with commit signatures', async () => {
    let text = await go('#/blocks');
    expect(root.querySelectorAll('table.blocks tbody tr').length).toBe(25);
    text = await go('#/block/10');
    expect(text).toContain('#10');
    expect(text).toContain('commit');
    expect(root.querySelectorAll('.card table').length).toBeGreaterThan(0);
    const hash = root.querySelector('.hashline .mono')!.textContent!;
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    text = await go(`#/block/${hash}`);
    expect(text).toContain('#10');
    text = await go('#/block/999999');
    expect(text).toContain('ვერ მოიძებნა');
  });

  it('tx page shows an HTML memo as plain text (no injection)', async () => {
    const text = await go(`#/tx/${evilTx}`);
    expect(text).toContain('<img src=x');
    expect(root.querySelector('#content img')).toBeNull();
    expect(root.querySelector('#content script')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    expect(text).toContain('დაიწვა'); // fee burned
  });

  it('account page: balances, vesting, seniority, rewards, posts, txs', async () => {
    const st = engine.sim.getState();
    const creator = [...st.posts.values()][0]!.author;
    const text = await go(`#/account/${creator}`);
    expect(text).toContain('ხელმისაწვდომი');
    expect(text).toContain('ვესტინგის განრიგი');
    expect(text).toContain('სტაჟი');
    expect(text).toContain('ჯილდოები');
    expect(root.querySelectorAll('.art').length).toBeGreaterThan(0);
    const validator = st.validators[0]!;
    const vtext = await go(`#/account/${validator.address}`);
    expect(vtext).toContain(validator.name);
    expect(vtext).toContain('ვალიდატორი: ხელმოწერები');
  });

  it("today's top, epoch result with the 45/40/15 split, post page", async () => {
    let text = await go('#/top');
    expect(text).toContain('ცოცხალი რეიტინგი');
    expect(root.querySelectorAll('.postcard').length).toBeGreaterThan(0);
    expect(text).toContain('ეპოქა 1');
    text = await go('#/epoch/1');
    expect(text).toContain('45%');
    expect(text).toContain('40%');
    expect(text).toContain('15%');
    expect(text).toContain('1 ქულა ≈');
    const postHref = root.querySelector('a[href^="#/post/"]')!.getAttribute('href')!;
    text = await go(postHref);
    expect(text).toContain('ფაილის SHA-256');
    expect(text).toContain('srv:');
  });

  it('moderation list and case page', async () => {
    let text = await go('#/moderation');
    expect(text).toContain('მოდერაციის საქმეები');
    const caseHref = root.querySelector('a[href^="#/case/"]')?.getAttribute('href');
    expect(caseHref).toBeTruthy();
    text = await go(caseHref!);
    expect(text).toContain('მოდერაციის საქმე');
  });

  it('validators and supply pages', async () => {
    let text = await go('#/validators');
    expect(text).toContain('კვორუმი: 3 / 4');
    expect(root.querySelectorAll('.badge.ok').length).toBe(4);
    text = await go('#/supply');
    expect(text).toContain('100%');
    expect(text).toContain('ემისიის განრიგი');
    expect(root.querySelector('svg.chart-svg path.line')).not.toBeNull();
    expect(text).toContain('~10 წელი');
  });

  it('search resolves heights, hashes and addresses', async () => {
    await go('#/search/5');
    expect(location.hash).toBe('#/block/5');
    await go(`#/search/${evilTx}`);
    expect(location.hash).toBe(`#/tx/${evilTx}`);
    const text = await go('#/search/%3Cb%3Ehello');
    expect(text).toContain('<b>hello');
    expect(root.querySelector('#content b')).toBeNull();
  });

  it('switches to English', async () => {
    setLang('en');
    const text = await go('#/validators');
    expect(text).toContain('Quorum: 3 / 4');
    setLang('ka');
  });
});

describe('dom helpers', () => {
  it('only allows safe links', () => {
    expect(isSafeHref('#/block/1')).toBe(true);
    expect(isSafeHref('https://example.com/x')).toBe(true);
    expect(isSafeHref('./app/')).toBe(true);
    expect(isSafeHref('javascript:alert(1)')).toBe(false);
    expect(isSafeHref('JaVaScRiPt:alert(1)')).toBe(false);
    expect(isSafeHref('data:text/html,x')).toBe(false);
    const a = h('a', { href: 'javascript:alert(1)' }, 'x');
    expect(a.getAttribute('href')).toBeNull();
    const t = h('div', null, '<b>x</b>');
    expect(t.querySelector('b')).toBeNull();
  });
});

describe('demo api (in-thread engine)', () => {
  it('warms up, emits heads and answers calls', async () => {
    const demo = createDemoApi({ seed: 'host', warmupBlocks: 4, inThread: true });
    const seen: number[] = [];
    demo.onHead((x) => seen.push(x.height));
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('not live')), 30_000);
      demo.onStatus((s) => {
        if (s.state === 'live') {
          clearTimeout(timer);
          resolve();
        }
      });
    });
    const info = await demo.call('ste_chainInfo', {});
    expect(info.height).toBeGreaterThanOrEqual(4);
    expect(seen.length).toBeGreaterThan(0);
    await expect(demo.call('ste_getBlock', { height: -1 } as never)).rejects.toBeInstanceOf(ApiError);
    demo.close();
    await expect(demo.call('ste_chainInfo', {})).rejects.toBeInstanceOf(ApiError);
  }, 40_000);
});
