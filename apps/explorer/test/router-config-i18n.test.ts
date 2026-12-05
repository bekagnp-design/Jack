import { describe, expect, it } from 'vitest';
import { classifySearch, href, parseRoute } from '../src/router.js';
import { DEFAULT_SEED, parseConfig, rpcRejected, validateRpcUrl } from '../src/config.js';
import { MESSAGES, setLang, t, tDyn } from '../src/i18n.js';

const H = 'ab'.repeat(32);
const ADDR = 'ste1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq';

describe('router', () => {
  it('parses every route and validates arguments', () => {
    expect(parseRoute('')).toEqual({ name: 'home' });
    expect(parseRoute('#/')).toEqual({ name: 'home' });
    expect(parseRoute('#/blocks')).toEqual({ name: 'blocks', before: null });
    expect(parseRoute('#/blocks/40')).toEqual({ name: 'blocks', before: 40 });
    expect(parseRoute('#/block/12')).toEqual({ name: 'block', height: 12 });
    expect(parseRoute(`#/block/${H}`)).toEqual({ name: 'blockHash', hash: H });
    expect(parseRoute(`#/tx/${H}`)).toEqual({ name: 'tx', txId: H });
    expect(parseRoute(`#/account/${ADDR}`)).toEqual({ name: 'account', address: ADDR });
    expect(parseRoute(`#/post/${H}`)).toEqual({ name: 'post', postId: H });
    expect(parseRoute('#/top')).toEqual({ name: 'top' });
    expect(parseRoute('#/epoch/3')).toEqual({ name: 'epoch', epoch: 3 });
    expect(parseRoute('#/moderation')).toEqual({ name: 'moderation' });
    expect(parseRoute(`#/case/${H}`)).toEqual({ name: 'case', caseId: H });
    expect(parseRoute('#/validators')).toEqual({ name: 'validators' });
    expect(parseRoute('#/supply')).toEqual({ name: 'supply' });
    expect(parseRoute('#/search/hello%20world')).toEqual({ name: 'search', q: 'hello world' });
  });

  it('rejects malformed arguments', () => {
    expect(parseRoute('#/block/0').name).toBe('notFound');
    expect(parseRoute('#/block/-1').name).toBe('notFound');
    expect(parseRoute('#/block/1e5').name).toBe('notFound');
    expect(parseRoute('#/tx/XYZ').name).toBe('notFound');
    expect(parseRoute(`#/tx/${H.toUpperCase()}`).name).toBe('notFound');
    expect(parseRoute('#/account/0xabc').name).toBe('notFound');
    expect(parseRoute('#/epoch/x').name).toBe('notFound');
    expect(parseRoute('#/nope').name).toBe('notFound');
    expect(parseRoute('#/' + 'a'.repeat(400)).name).toBe('notFound');
    expect(parseRoute('#/search/%E0%A4%A').name).toBe('search'); // bad escape -> empty query, no throw
  });

  it('round-trips hrefs', () => {
    expect(parseRoute(href.block(7))).toEqual({ name: 'block', height: 7 });
    expect(parseRoute(href.search('ste1 ?#/'))).toEqual({ name: 'search', q: 'ste1 ?#/' });
  });

  it('classifies search input', () => {
    expect(classifySearch('42')).toEqual({ kind: 'height', height: 42 });
    expect(classifySearch(' 0x' + H.toUpperCase())).toEqual({ kind: 'hash', hash: H });
    expect(classifySearch(ADDR.toUpperCase())).toEqual({ kind: 'address', address: ADDR });
    expect(classifySearch('<script>')).toEqual({ kind: 'none' });
    expect(classifySearch('0')).toEqual({ kind: 'none' });
  });
});

describe('config', () => {
  it('accepts only http(s) RPC URLs without credentials', () => {
    expect(validateRpcUrl('http://127.0.0.1:8000/rpc')).toBe('http://127.0.0.1:8000/rpc');
    expect(validateRpcUrl('https://node.example/rpc')).toBe('https://node.example/rpc');
    expect(validateRpcUrl('javascript:alert(1)')).toBeNull();
    expect(validateRpcUrl('data:text/html,hi')).toBeNull();
    expect(validateRpcUrl('ftp://x/y')).toBeNull();
    expect(validateRpcUrl('http://user:pw@host/rpc')).toBeNull();
    expect(validateRpcUrl('not a url')).toBeNull();
    expect(validateRpcUrl('http://x/' + 'a'.repeat(600))).toBeNull();
    expect(validateRpcUrl(null)).toBeNull();
  });

  it('picks the mode, language and seed from the query', () => {
    expect(parseConfig('')).toEqual({ mode: 'demo', rpcUrl: null, lang: null, seed: DEFAULT_SEED });
    expect(parseConfig('?rpc=http%3A%2F%2F127.0.0.1%3A8000%2Frpc&lang=en&seed=abc')).toEqual({
      mode: 'rpc',
      rpcUrl: 'http://127.0.0.1:8000/rpc',
      lang: 'en',
      seed: 'abc',
    });
    expect(parseConfig('?rpc=javascript:alert(1)&lang=fr&seed=%3Cx%3E')).toEqual({ mode: 'demo', rpcUrl: null, lang: null, seed: DEFAULT_SEED });
    expect(rpcRejected('?rpc=javascript:alert(1)')).toBe(true);
    expect(rpcRejected('?rpc=http://ok/rpc')).toBe(false);
    expect(rpcRejected('')).toBe(false);
  });
});

describe('i18n', () => {
  it('has every key in both languages, non-empty, with the same placeholders', () => {
    const ka = MESSAGES.ka;
    const en = MESSAGES.en;
    expect(Object.keys(en).sort()).toEqual(Object.keys(ka).sort());
    const ph = (s: string) => (s.match(/\{[a-zA-Z]+\}/g) ?? []).sort().join(',');
    for (const k of Object.keys(ka) as (keyof typeof ka)[]) {
      expect(ka[k].trim().length, `ka.${k}`).toBeGreaterThan(0);
      expect(en[k].trim().length, `en.${k}`).toBeGreaterThan(0);
      expect(ph(en[k]), `placeholders of ${k}`).toBe(ph(ka[k]));
    }
  });

  it('Georgian is used for Georgian text (default) and English on request', () => {
    setLang('ka');
    expect(t('navHome')).toBe('მთავარი');
    expect(t('epochProgress', { a: 3, b: 30 })).toBe('3 / 30 ბლოკი');
    setLang('en');
    expect(t('navHome')).toBe('Home');
    expect(t('epochProgress', { a: 3 })).toBe('3 / {b} blocks');
    expect(tDyn('t_', 'transfer')).toBe('Transfer');
    expect(tDyn('t_', 'unknown_type')).toBe('unknown_type');
    setLang('ka');
  });

  it('covers every tx type, reward kind, category, media type and report reason', async () => {
    const core = await import('@ste/core');
    const types = ['transfer', 'register', 'post', 'vote', 'report', 'moderation_flag', 'moderation_vote', 'stake', 'unstake', 'validator_set_change'];
    const kinds = ['welcome', 'vote', 'spotter_top100', 'spotter_top10', 'spotter_top1', 'correct_dislike', 'creator_like', 'creator_top10', 'creator_top1', 'validator'];
    const keys = Object.keys(MESSAGES.ka);
    for (const x of types) expect(keys).toContain(`t_${x}`);
    for (const x of kinds) expect(keys).toContain(`r_${x}`);
    for (const x of core.POST_CATEGORIES) expect(keys).toContain(`c_${x}`);
    for (const x of core.MEDIA_TYPES) expect(keys).toContain(`m_${x}`);
    for (const x of core.REPORT_REASONS) expect(keys).toContain(`rr_${x}`);
  });
});
