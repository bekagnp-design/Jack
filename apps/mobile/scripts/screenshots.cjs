#!/usr/bin/env node
// Drives the web export in DEMO mode through every screen at 390x844 and saves PNGs.
// Feed selectors: top-card, and the rail on it: btn-like, btn-nope, btn-save, btn-share, btn-report, btn-skip.
//   node scripts/serve.mjs dist 8090 &   then   node scripts/screenshots.cjs http://127.0.0.1:8090 out-dir [ka|en]
// Uses the globally installed playwright (require('playwright')).
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const base = (process.argv[2] ?? 'http://127.0.0.1:8090').replace(/\/+$/, '');
const out = path.resolve(process.argv[3] ?? 'screenshots');
const lang = process.argv[4] ?? 'ka';
fs.mkdirSync(out, { recursive: true });

const log = (...a) => console.log('[shots]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push('console: ' + m.text());
  });
  let n = 0;
  const shot = async (name, opts = {}) => {
    n++;
    const file = path.join(out, `${String(n).padStart(2, '0')}-${name}.png`);
    await sleep(opts.wait ?? 600);
    await page.screenshot({ path: file, fullPage: false });
    log('saved', path.basename(file));
  };
  const tid = (id) => page.locator(`[data-testid="${id}"]`).first();
  const step = async (name, fn) => {
    try {
      await fn();
    } catch (e) {
      log('STEP FAILED', name, e.message.split('\n')[0]);
      errors.push('step ' + name + ': ' + e.message.split('\n')[0]);
    }
  };

  if (lang === 'en') {
    await page.addInitScript(() => localStorage.setItem('ste.settings.v1', JSON.stringify({ v: 1, lang: 'en', backend: 'demo' })));
  }
  await page.goto(base + '/', { waitUntil: 'networkidle' });

  await step('welcome', async () => {
    await tid('start').waitFor({ timeout: 30000 });
    await page.waitForFunction(() => /#\d+/.test(document.body.innerText), null, { timeout: 60000 });
    await shot('welcome', { wait: 1200 });
  });
  await step('phone', async () => {
    await tid('start').click();
    await tid('phone-input').waitFor();
    await tid('phone-input').fill('555 12 34 56');
    await shot('phone');
    await tid('send-code').click();
  });
  await step('otp', async () => {
    await tid('otp-input').waitFor();
    await sleep(400);
    const code = (await page.innerText('body')).match(/(?:კოდია|code is) (\d{6})/)?.[1];
    await shot('otp');
    await tid('otp-input').fill(code ?? '000000');
  });
  await step('passkey', async () => {
    await tid('passkey-bypass').waitFor({ timeout: 10000 });
    await shot('passkey');
    await tid('passkey-bypass').click();
  });
  await step('wallet', async () => {
    await tid('create-wallet').waitFor();
    await shot('wallet-create');
    await tid('create-wallet').click();
    await tid('wallet-continue').waitFor({ timeout: 30000 });
    await shot('wallet-ready');
    await tid('wallet-continue').click();
  });
  await step('backup', async () => {
    await tid('reveal').waitFor();
    await shot('backup-intro');
    await tid('reveal').click();
    await tid('word-0').waitFor();
    const words = [];
    for (let i = 0; i < 24; i++) words.push((await tid('word-' + i).innerText()).trim());
    await shot('backup-phrase');
    await tid('written').click();
    await sleep(300);
    const ids = await page.locator('[data-testid^="quiz-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
    for (const id of ids) {
      const m = /^quiz-(\d+)$/.exec(id ?? '');
      if (m) await tid(id).fill(words[Number(m[1])]);
    }
    await shot('backup-quiz');
    await tid('quiz-check').click();
    await tid('backup-done').waitFor();
    await shot('backup-encrypted');
    await tid('backup-done').click();
  });
  await step('feed', async () => {
    await tid('top-card').waitFor({ timeout: 30000 });
    await shot('feed', { wait: 1500 });
    const box = await tid('top-card').boundingBox();
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(cx + i * 14, cy + i * 2);
    await shot('feed-like-drag', { wait: 250 });
    for (let i = 11; i <= 16; i++) await page.mouse.move(cx + i * 14, cy + i * 2);
    await page.mouse.up();
    await shot('feed-plus-one', { wait: 350 });
    await sleep(800);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(cx - i * 14, cy + i);
    await shot('feed-nope-drag', { wait: 250 });
    for (let i = 11; i <= 16; i++) await page.mouse.move(cx - i * 14, cy + i);
    await page.mouse.up();
    await sleep(1200);
    await tid('btn-like').click();
    await sleep(1500);
    // double-tap = like (big heart)
    const b2 = await tid('top-card').boundingBox();
    await page.touchscreen.tap(b2.x + b2.width * 0.4, b2.y + b2.height * 0.45);
    await sleep(80);
    await page.touchscreen.tap(b2.x + b2.width * 0.4, b2.y + b2.height * 0.45);
    await shot('feed-double-tap', { wait: 220 });
    await sleep(1500);
    // private bookmark (device only)
    await tid('btn-save').click();
    await shot('feed-saved', { wait: 350 });
    await sleep(1500);
  });
  // everything below navigates inside the app (a reload would restart the in-app demo chain)
  const back = async () => {
    await page.locator('[data-testid="header-back"]').last().click();
    await sleep(500);
  };
  const scroll = async (dy) => {
    await page.mouse.move(195, 420);
    await page.mouse.wheel(0, dy);
  };
  await step('rewards', async () => {
    await tid('tab-rewards').click();
    await tid('epoch-countdown').waitFor();
    await shot('rewards', { wait: 1500 });
    await scroll(650);
    await shot('rewards-pot', { wait: 700 });
    await scroll(700);
    await shot('rewards-table', { wait: 700 });
    await scroll(2000);
    await shot('rewards-history', { wait: 700 });
  });
  await step('create', async () => {
    await tid('tab-create').click();
    await tid('create-text').waitFor();
    await tid('create-text').fill(lang === 'en' ? 'My first post on Scroll to Earn ✨' : 'ჩემი პირველი პოსტი Scroll to Earn-ზე ✨');
    await shot('create', { wait: 800 });
    await tid('publish').click();
    await page.waitForFunction(() => /გამოქვეყნდა|Published/.test(document.body.innerText), null, { timeout: 20000 });
    await shot('create-published', { wait: 400 });
  });
  await step('wallet', async () => {
    await tid('tab-wallet').click();
    await tid('wallet-total').waitFor();
    await shot('wallet', { wait: 1200 });
    await tid('faucet').click();
    await page.waitForFunction(() => !/^0$/.test((document.querySelector('[data-testid="wallet-total"]') || {}).innerText || '0'), null, { timeout: 20000 });
    await shot('wallet-funded', { wait: 1500 });
  });
  await step('send', async () => {
    await tid('btn-send').click();
    await tid('send-to').waitFor();
    await shot('send-empty');
    await tid('peer-0').click();
    await tid('send-amount').fill('0.5');
    await tid('send-memo').fill(lang === 'en' ? 'thanks!' : 'მადლობა!');
    await shot('send-filled');
    await tid('send-review').click();
    await tid('send-confirm').waitFor();
    await shot('send-confirm');
    await tid('send-confirm').click();
    await tid('send-finish').waitFor({ timeout: 20000 });
    await shot('send-done');
    await tid('send-finish').click();
    await sleep(4500);
    await shot('wallet-history', { wait: 300 });
  });
  await step('receive', async () => {
    await tid('btn-receive').click();
    await tid('qr').waitFor();
    await shot('receive', { wait: 800 });
    await back();
  });
  await step('profile', async () => {
    await tid('tab-profile').click();
    await shot('profile', { wait: 2500 });
    await tid('profile-tab-liked').click();
    await scroll(450);
    await shot('profile-liked', { wait: 1500 });
    await tid('profile-tab-saved').click();
    await shot('profile-saved', { wait: 1000 });
    await tid('thumb-saved-0').click();
    await tid('post-viewer').waitFor();
    await shot('post-viewer', { wait: 1200 });
    await back();
    await tid('profile-tab-posts').click();
    await scroll(800);
    await shot('profile-more', { wait: 700 });
  });
  await step('cases', async () => {
    await tid('open-cases').click();
    await shot('cases', { wait: 2500 });
    await back();
  });
  await step('settings', async () => {
    await tid('open-settings').click();
    await shot('settings', { wait: 1200 });
    await scroll(900);
    await shot('settings-more', { wait: 600 });
    await scroll(1500);
    await shot('settings-about', { wait: 600 });
    await back();
  });
  await step('report', async () => {
    await tid('tab-feed').click();
    await tid('top-card').waitFor({ timeout: 30000 });
    await tid('btn-report').click();
    await tid('report-send').waitFor();
    await tid('reason-spam').click();
    await shot('report');
    await tid('report-send').click();
    await sleep(1500);
    await shot('report-sent');
  });

  fs.writeFileSync(path.join(out, 'errors.txt'), errors.join('\n') + '\n');
  log('errors:', errors.length);
  for (const e of errors.slice(0, 20)) log(' ', e);
  await browser.close();
})();
