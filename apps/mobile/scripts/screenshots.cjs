#!/usr/bin/env node
// Drives the web export in DEMO mode through every screen at iPhone 15 size (393x852) and saves PNGs.
// Feed selectors: top-card (its <video data-testid="post-video"> plays muted inline), and the rail on it: btn-like,
// btn-nope, btn-save, btn-share, btn-sound, btn-report, btn-skip. Create: pick-video / record-video, create-caption.
//   node scripts/serve.mjs dist 8090 &   then   node scripts/screenshots.cjs http://127.0.0.1:8090 out-dir [ka|en]
// Uses the globally installed playwright (require('playwright')); a Chromium with H.264 (Chrome for Testing) plays
// the clips. The video posted on the create screen is generated with ffmpeg (testsrc) when ffmpeg is installed.
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const base = (process.argv[2] ?? 'http://127.0.0.1:8090').replace(/\/+$/, '');
const out = path.resolve(process.argv[3] ?? 'screenshots');
const lang = process.argv[4] ?? 'ka';
fs.mkdirSync(out, { recursive: true });

const log = (...a) => console.log('[shots]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** a small portrait H.264 clip to post (ffmpeg testsrc2); falls back to a bundled demo clip */
function sampleVideo() {
  const file = path.join(out, 'sample-upload.mp4');
  try {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=360x640:rate=30:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', 'main', '-movflags', '+faststart', '-an', file]);
    return file;
  } catch {
    const dir = path.join(__dirname, '..', 'assets', 'demo-videos');
    const any = fs.existsSync(dir) ? fs.readdirSync(dir).find((f) => f.endsWith('.mp4')) : null;
    return any ? path.join(dir, any) : null;
  }
}

/** state of the one shared <video> element */
const videoState = (page) =>
  page.evaluate(() => {
    const v = document.querySelector('video[data-testid="post-video"]');
    return v ? { paused: v.paused, muted: v.muted, t: v.currentTime, playsinline: v.hasAttribute('playsinline'), mutedAttr: v.hasAttribute('muted'), count: document.querySelectorAll('video').length, src: v.currentSrc } : null;
  });
const waitPlaying = (page, timeout = 20000) =>
  page.waitForFunction(
    () => {
      const v = document.querySelector('video[data-testid="post-video"]');
      return !!v && !v.paused && v.currentTime > 0.4 && v.readyState >= 2;
    },
    null,
    { timeout },
  );

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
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
    // the top card's clip autoplays muted + inline; it is the only <video> on the page
    await waitPlaying(page);
    const vs = await videoState(page);
    log('video', JSON.stringify(vs));
    if (!vs || !vs.muted || !vs.playsinline || !vs.mutedAttr || vs.count !== 1) errors.push('feed video not muted/inline/single: ' + JSON.stringify(vs));
    await shot('feed', { wait: 300 });
    // tap = pause (play icon), tap again = play
    const vb = await tid('top-card').boundingBox();
    await page.touchscreen.tap(vb.x + vb.width * 0.4, vb.y + vb.height * 0.4);
    await tid('video-paused').waitFor({ timeout: 3000 });
    if (!(await videoState(page)).paused) errors.push('tap did not pause the video');
    await shot('feed-paused', { wait: 300 });
    await page.touchscreen.tap(vb.x + vb.width * 0.4, vb.y + vb.height * 0.4);
    await waitPlaying(page, 5000);
    // sound on inside the tap, then muted again (remembered in the settings)
    await tid('btn-sound').click();
    await sleep(300);
    if ((await videoState(page)).muted) errors.push('sound button did not unmute');
    await shot('feed-sound-on', { wait: 200 });
    await tid('btn-sound').click();
    await sleep(200);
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
    await tid('pick-video').waitFor();
    await shot('create-empty', { wait: 600 });
    const file = sampleVideo();
    if (!file) throw new Error('no sample video (install ffmpeg)');
    const chooser = page.waitForEvent('filechooser');
    await tid('pick-video').click();
    await (await chooser).setFiles(file);
    await tid('create-preview').waitFor({ timeout: 10000 });
    await page.waitForFunction(() => /\d:\d\d/.test(document.querySelector('[data-testid="create-duration"]')?.textContent ?? ''), null, { timeout: 10000 });
    await tid('create-caption').fill(lang === 'en' ? 'My first video on Scroll to Earn ✨' : 'ჩემი პირველი ვიდეო Scroll to Earn-ზე ✨');
    await tid('cat-art').click();
    await waitPlaying(page, 10000);
    await shot('create', { wait: 500 });
    await tid('publish').click();
    await page.waitForFunction(() => /გამოქვეყნდა|Published/.test(document.body.innerText), null, { timeout: 30000 });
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
    await waitPlaying(page, 10000).catch(() => errors.push('viewer video did not play'));
    await shot('post-viewer', { wait: 400 });
    await back();
    await tid('profile-tab-posts').click();
    // my own uploaded video: poster thumbnail with duration; it plays in the viewer
    await tid('thumb-posts-0').waitFor({ timeout: 15000 });
    await shot('profile-my-videos', { wait: 1200 });
    await tid('thumb-posts-0').click();
    await tid('post-viewer').waitFor();
    await waitPlaying(page, 10000).catch(() => errors.push('my video did not play in the viewer'));
    await shot('post-viewer-mine', { wait: 400 });
    await back();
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
