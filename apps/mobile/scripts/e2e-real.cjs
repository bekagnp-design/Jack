#!/usr/bin/env node
// Whole-system end-to-end run (DEV ONLY): the app's web export in REAL mode against a local devnet
// (packages/node) + the off-chain server (packages/server), then the explorer against the same RPC,
// then DEMO mode with no servers. See docs/RUNBOOK.md §12 for how to start the pieces.
//
//   APP_URL=http://localhost:8090 SERVER_LOG=.data/server.log IMAGE=photo.jpg OUT=e2e-shots \
//   EXPLORER_URL=http://localhost:8091 RPC_URL=http://127.0.0.1:8000/rpc SERVER_URL=http://127.0.0.1:8787 \
//   node apps/mobile/scripts/e2e-real.cjs
//
// The app must be served from http://localhost:<port> (WebAuthn RP id `localhost`), and that origin must be in
// the server's STE_WEBAUTHN_ORIGINS. Passkeys use Chromium's virtual authenticator (CDP WebAuthn domain), so the
// registrar's real WebAuthn verification runs. The OTP code is read from the server's log (console SMS provider).
const { chromium } = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

const env = (k, d) => process.env[k] ?? d;
const APP_URL = env('APP_URL', 'http://localhost:8090').replace(/\/+$/, '');
const EXPLORER_URL = env('EXPLORER_URL', 'http://localhost:8091').replace(/\/+$/, '');
const RPC_URL = env('RPC_URL', 'http://127.0.0.1:8000/rpc');
const SERVER_URL = env('SERVER_URL', 'http://127.0.0.1:8787');
const SERVER_LOG = env('SERVER_LOG', '');
const IMAGE = env('IMAGE', '');
const OUT = path.resolve(env('OUT', 'e2e-shots'));
const LANG = env('LANG_UI', 'ka');
const ONLY = env('ONLY', ''); // 'demo' to run only the DEMO check
// a fresh pair of test phone numbers per run (the registrar allows one account per phone)
const RUN = String(Number(env('RUN_ID', String(Date.now() % 10000))) % 10000).padStart(4, '0');
const PHONE_A = `555 ${RUN.slice(0, 2)} ${RUN.slice(2)} 31`;
const PHONE_B = `555 ${RUN.slice(0, 2)} ${RUN.slice(2)} 42`;
fs.mkdirSync(OUT, { recursive: true });

const log = (...a) => console.log('[e2e]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const errors = [];
let shotN = 0;

async function rpc(method, params = {}) {
  const r = await fetch(RPC_URL, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${j.error.message}`);
  return j.result;
}

const openPages = new Set();
async function check(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail ?? '' });
    log('PASS', name, detail ?? '', `(${Date.now() - t0} ms)`);
  } catch (e) {
    results.push({ name, ok: false, detail: e.message.split('\n')[0] });
    log('FAIL', name, e.message.split('\n')[0]);
    for (const p of openPages) {
      if (p.isClosed()) continue;
      const shots = await shot(p, `FAIL-${p.__label}`, 0).catch(() => null);
      const text = await p.innerText('body').catch(() => '');
      log('  page', p.__label, 'text:', text.replace(/\s+/g, ' ').slice(0, 400), shots ?? '');
    }
  }
}

function watchErrors(page, label) {
  page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${label} console: ${m.text().slice(0, 300)}`);
  });
}

async function shot(page, name, wait = 600) {
  shotN++;
  await sleep(wait);
  const file = path.join(OUT, `${String(shotN).padStart(2, '0')}-${name}.png`);
  await page.screenshot({ path: file });
  log('shot', file);
  return file;
}

const tid = (page, id) => page.locator(`[data-testid="${id}"]`).first();

function serverLogLines() {
  return SERVER_LOG && fs.existsSync(SERVER_LOG) ? fs.readFileSync(SERVER_LOG, 'utf8').split('\n') : [];
}

async function otpFromServerLog(afterLine, masked) {
  for (let i = 0; i < 50; i++) {
    const lines = serverLogLines().slice(afterLine);
    for (const l of lines.reverse()) {
      const m = /\[DEV SMS -> ([^\]]+)\].*your code is (\d{6})/.exec(l);
      if (m && (!masked || m[1].endsWith(masked))) return { code: m[2], line: m[0] };
    }
    await sleep(200);
  }
  throw new Error('no OTP in server log');
}

async function newPhone(browser, label, settings) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (settings) await ctx.addInitScript((s) => localStorage.setItem('ste.settings.v1', s), JSON.stringify(settings));
  const page = await ctx.newPage();
  page.__label = label;
  openPages.add(page);
  watchErrors(page, label);
  return { ctx, page };
}

async function addVirtualAuthenticator(ctx, page) {
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { cdp, authenticatorId };
}

/** Onboarding through the real UI. Returns the wallet address. */
async function onboard(page, ctx, who, phone, { real }) {
  await page.goto(APP_URL + '/', { waitUntil: 'networkidle' });
  await tid(page, 'start').waitFor({ timeout: 60000 });
  await page.waitForFunction(() => /#\d+/.test(document.body.innerText), null, { timeout: 60000 });
  await shot(page, `${who}-welcome`, 800);
  await tid(page, 'start').click();
  await tid(page, 'phone-input').waitFor();
  await tid(page, 'phone-input').fill(phone);
  const before = serverLogLines().length;
  await tid(page, 'send-code').click();
  await tid(page, 'otp-input').waitFor({ timeout: 20000 });
  let code;
  if (real) {
    const otp = await otpFromServerLog(Math.max(0, before - 1), phone.replace(/\D/g, '').slice(-2));
    code = otp.code;
    log(`${who} OTP from server log:`, otp.line.replace(/\d{6}/g, '******'));
  } else {
    code = (await page.innerText('body')).match(/(?:კოდია|code is) (\d{6})/)?.[1];
  }
  await shot(page, `${who}-otp`);
  await tid(page, 'otp-input').fill(code ?? '000000');
  if (real) {
    await addVirtualAuthenticator(ctx, page);
    await tid(page, 'passkey-create').waitFor({ timeout: 15000 });
    await shot(page, `${who}-passkey`);
    await tid(page, 'passkey-create').click();
  } else {
    await tid(page, 'passkey-bypass').waitFor({ timeout: 15000 });
    await tid(page, 'passkey-bypass').click();
  }
  await tid(page, 'create-wallet').waitFor({ timeout: 20000 });
  await tid(page, 'create-wallet').click();
  await tid(page, 'wallet-continue').waitFor({ timeout: 45000 });
  await shot(page, `${who}-wallet-registered`);
  await tid(page, 'wallet-continue').click();
  // recovery phrase + quiz
  await tid(page, 'reveal').waitFor();
  await tid(page, 'reveal').click();
  await tid(page, 'word-0').waitFor();
  const words = [];
  for (let i = 0; i < 24; i++) words.push((await tid(page, 'word-' + i).innerText()).trim());
  await tid(page, 'written').click();
  await sleep(300);
  const ids = await page.locator('[data-testid^="quiz-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  for (const id of ids) {
    const m = /^quiz-(\d+)$/.exec(id ?? '');
    if (m) await tid(page, id).fill(words[Number(m[1])]);
  }
  await tid(page, 'quiz-check').click();
  await tid(page, 'backup-done').waitFor();
  await tid(page, 'backup-done').click();
  await page.waitForFunction(() => /\/feed/.test(location.pathname), null, { timeout: 20000 });
  const address = await page.evaluate(() => {
    const m = /ste1[02-9ac-hj-np-z]{38}/.exec(document.body.innerText);
    return m ? m[0] : null;
  });
  return address;
}

async function addressOf(page) {
  await tid(page, 'tab-wallet').click();
  await tid(page, 'wallet-total').waitFor();
  await tid(page, 'btn-receive').click();
  await tid(page, 'qr').waitFor();
  // the receive screen shows the address as ste1 + groups of 4 characters
  const a = await page.evaluate(() => {
    const m = /ste1\s*((?:[02-9ac-hj-np-z]{1,4}\s*){10})/.exec(document.body.innerText);
    return m ? 'ste1' + m[1].replace(/\s+/g, '') : null;
  });
  if (!a || !/^ste1[02-9ac-hj-np-z]{38}$/.test(a)) throw new Error('address not found on the receive screen: ' + a);
  await page.locator('[data-testid="header-back"]').last().click();
  await sleep(400);
  return a;
}

async function swipe(page, dir) {
  const box = await tid(page, 'top-card').boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const s = dir === 'like' ? 1 : -1;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  for (let i = 1; i <= 16; i++) {
    await page.mouse.move(cx + s * i * 14, cy + i * 2);
    await sleep(16); // one frame per step: the pan gesture needs real movement over time
  }
  await page.mouse.up();
}

/** A unique test photo per run (the chain refuses to post the same content hash twice: DUPLICATE_POST), with EXIF. */
async function makeImage() {
  if (IMAGE) return IMAGE;
  const sharp = require(require.resolve('sharp', { paths: [path.join(__dirname, '../../../packages/server')] }));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="960"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ff8a1f"/><stop offset="1" stop-color="#6fa4ff"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/><circle cx="360" cy="420" r="180" fill="#ffc83d" opacity="0.85"/>
    <text x="360" y="760" font-size="64" text-anchor="middle" fill="#0e0f13" font-family="sans-serif">Tbilisi sunset</text>
    <text x="360" y="840" font-size="36" text-anchor="middle" fill="#0e0f13" font-family="monospace">e2e run ${RUN}</text></svg>`;
  const file = path.join(OUT, `photo-${RUN}.jpg`);
  await sharp(Buffer.from(svg)).jpeg({ quality: 85 }).withExif({ IFD0: { Make: 'E2E-Camera', Model: 'GPS-Test' } }).toFile(file);
  return file;
}

async function main() {
  const image = ONLY === 'demo' ? null : await makeImage();
  const browser = await chromium.launch();
  const realSettings = { v: 1, lang: LANG, backend: 'real', rpcUrl: RPC_URL, serverUrl: SERVER_URL };
  let A, B, addrA, addrB, postId, startEpoch;

  if (ONLY !== 'demo') {
    const info0 = await rpc('ste_chainInfo');
    startEpoch = info0.epoch;
    log('chain', info0.chainId, 'height', info0.height, 'epoch', info0.epoch, 'epoch end', info0.epochEndHeight);
    A = await newPhone(browser, 'A', realSettings);
    B = await newPhone(browser, 'B', realSettings);

    await check('A onboarding (phone, OTP from server log, WebAuthn passkey, device wallet, register tx)', async () => {
      await onboard(A.page, A.ctx, 'A', PHONE_A, { real: true });
      addrA = await addressOf(A.page);
      const acc = await rpc('ste_getAccount', { address: addrA });
      if (!acc.registered) throw new Error('A not registered on chain');
      return addrA;
    });

    await check('B onboarding (second phone)', async () => {
      await onboard(B.page, B.ctx, 'B', PHONE_B, { real: true });
      addrB = await addressOf(B.page);
      const acc = await rpc('ste_getAccount', { address: addrB });
      if (!acc.registered) throw new Error('B not registered');
      return addrB;
    });

    await check('wait for a fresh epoch (the feed shows the current epoch)', async () => {
      let info = await rpc('ste_chainInfo');
      const left = info.epochEndHeight - info.height;
      if (left < 40) {
        const e = info.epoch;
        while (info.epoch === e) {
          await sleep(500);
          info = await rpc('ste_chainInfo');
        }
      }
      startEpoch = info.epoch;
      return `epoch ${info.epoch}, ${info.epochEndHeight - info.height} blocks left`;
    });

    await check('A creates an image post (signed upload, server re-encode, hash verified, post tx)', async () => {
      const page = A.page;
      await tid(page, 'tab-create').click();
      await tid(page, 'create-text').waitFor();
      await page.getByText(LANG === 'en' ? 'Photo / video' : 'ფოტო / ვიდეო', { exact: true }).first().click();
      await tid(page, 'pick-media').waitFor();
      const chooser = page.waitForEvent('filechooser', { timeout: 10000 });
      await tid(page, 'pick-media').click();
      await (await chooser).setFiles(image);
      await sleep(1200);
      await shot(page, 'A-create-image');
      await tid(page, 'publish').click();
      await page.waitForFunction(() => /გამოქვეყნდა|Published/.test(document.body.innerText), null, { timeout: 30000 });
      await shot(page, 'A-published', 400);
      const body = await page.innerText('body');
      const hash = /\b[0-9a-f]{64}\b/.exec(body)?.[0];
      // wait for the post to be in a block
      for (let i = 0; i < 30; i++) {
        const feed = await rpc('ste_getFeed', { sort: 'new', author: addrA, limit: 5 });
        const p = feed.posts[0];
        if (p) {
          postId = p.id;
          if (p.contentHash !== hash) throw new Error(`on-chain hash ${p.contentHash} != shown ${hash}`);
          break;
        }
        await sleep(1000);
      }
      if (!postId) throw new Error('post not found on chain');
      const media = await fetch(`${SERVER_URL}/v1/media/${hash}`);
      const bytes = Buffer.from(await media.arrayBuffer());
      const crypto = require('node:crypto');
      if (crypto.createHash('sha256').update(bytes).digest('hex') !== hash) throw new Error('served bytes do not match hash');
      const exifLeft = bytes.includes(Buffer.from('E2E-Camera'));
      if (exifLeft) throw new Error('EXIF not stripped');
      return `post ${postId}, sha256 ${hash.slice(0, 16)}…, ${bytes.length} bytes served, EXIF stripped`;
    });

    await check('B likes A\'s post in the swipe feed (signed vote tx)', async () => {
      const page = B.page;
      await tid(page, 'tab-feed').click();
      await tid(page, 'top-card').waitFor({ timeout: 30000 });
      await shot(page, 'B-feed', 2500);
      await swipe(page, 'like');
      await shot(page, 'B-liked', 300);
      let how = 'swipe';
      for (let i = 0; i < 30; i++) {
        const p = await rpc('ste_getPost', { postId });
        if (p && p.likes >= 1) return `via ${how}: likes=${p.likes}, dislikes=${p.dislikes}, score ${p.scorePpm} ppm`;
        if (i === 6) {
          log('swipe vote not on chain after 6 s, pressing the like button');
          how = 'like button';
          await tid(page, 'btn-like').click();
        }
        await sleep(1000);
      }
      throw new Error('vote not on chain');
    });

    await check('A sees the post in the profile', async () => {
      const page = A.page;
      await tid(page, 'tab-profile').click();
      await shot(page, 'A-profile', 2500);
    });

    await check('epoch closes and rewards are paid (A author, B voter)', async () => {
      let info = await rpc('ste_chainInfo');
      const target = startEpoch;
      log('waiting for epoch', target, 'to end at height', info.epochEndHeight, '(now', info.height + ')');
      await shot(B.page, 'B-rewards-before', 0);
      for (let i = 0; i < 240 && info.epoch <= target; i++) {
        await sleep(1000);
        info = await rpc('ste_chainInfo');
      }
      const res = await rpc('ste_getEpochResult', { epoch: target });
      const rA = await rpc('ste_getRewards', { address: addrA });
      const rB = await rpc('ste_getRewards', { address: addrB });
      const aA = await rpc('ste_getAccount', { address: addrA });
      const aB = await rpc('ste_getAccount', { address: addrB });
      if (!res) throw new Error('no epoch result');
      const mine = (addr) => res.rewards.filter((r) => r.address === addr);
      if (mine(addrA).length === 0 && mine(addrB).length === 0) throw new Error('no reward entries for A or B: ' + JSON.stringify(res).slice(0, 400));
      return `epoch ${target}: ranked ${res.rankedCount}, pot ${res.pot}, paid ${res.paidTotal}; A rewards ${JSON.stringify(rA).slice(0, 300)} acct ${JSON.stringify(aA).slice(0, 300)}; B rewards ${JSON.stringify(rB).slice(0, 300)} acct ${JSON.stringify(aB).slice(0, 300)}`;
    });

    await check('rewards screens after the epoch', async () => {
      for (const [who, page] of [['A', A.page], ['B', B.page]]) {
        await tid(page, 'tab-rewards').click();
        await tid(page, 'epoch-countdown').waitFor();
        await shot(page, `${who}-rewards`, 3000);
        await page.mouse.move(195, 420);
        await page.mouse.wheel(0, 2600);
        await shot(page, `${who}-rewards-history`, 1200);
        await tid(page, 'tab-wallet').click();
        await tid(page, 'wallet-total').waitFor();
        await shot(page, `${who}-wallet`, 2500);
      }
    });

    await check('explorer against the devnet RPC: home, supply, account, post', async () => {
      const ectx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      const ep = await ectx.newPage();
      watchErrors(ep, 'explorer');
      const q = `?rpc=${encodeURIComponent(RPC_URL)}`;
      await ep.goto(`${EXPLORER_URL}/${q}`, { waitUntil: 'networkidle' });
      await sleep(4000);
      await shot(ep, 'explorer-home', 0);
      await ep.goto(`${EXPLORER_URL}/${q}#/supply`, { waitUntil: 'networkidle' });
      await sleep(3000);
      await shot(ep, 'explorer-supply', 0);
      const supplyText = await ep.innerText('body');
      await ep.goto(`${EXPLORER_URL}/${q}#/account/${addrA}`, { waitUntil: 'networkidle' });
      await sleep(3000);
      await shot(ep, 'explorer-account-A', 0);
      await ep.goto(`${EXPLORER_URL}/${q}#/post/${postId}`, { waitUntil: 'networkidle' });
      await sleep(3000);
      await shot(ep, 'explorer-post', 0);
      await ep.goto(`${EXPLORER_URL}/${q}#/top`, { waitUntil: 'networkidle' });
      await sleep(3000);
      await shot(ep, 'explorer-top', 0);
      await ectx.close();
      const sup = await rpc('ste_getSupply');
      if (!/STE/.test(supplyText)) throw new Error('supply page has no STE figures');
      return `supply ${JSON.stringify(sup).slice(0, 300)}`;
    });
  }

  await check('DEMO mode with no servers (fresh browser, default settings)', async () => {
    const D = await newPhone(browser, 'demo', { v: 1, lang: LANG, backend: 'demo', rpcUrl: 'http://127.0.0.1:1/rpc', serverUrl: 'http://127.0.0.1:1' });
    // block every request that is not the app itself: DEMO must not need any server
    await D.ctx.route('**/*', (route) => (route.request().url().startsWith(APP_URL) ? route.continue() : route.abort()));
    await onboard(D.page, D.ctx, 'demo', '555 99 88 77', { real: false });
    await tid(D.page, 'top-card').waitFor({ timeout: 30000 });
    await shot(D.page, 'demo-feed', 1500);
    await tid(D.page, 'btn-like').click();
    await sleep(1500);
    // private bookmark: saved on the device only, listed under profile > saved
    await tid(D.page, 'btn-save').click();
    await D.page.waitForFunction(() => /შენახულია|Saved/.test(document.body.innerText), null, { timeout: 5000 });
    await tid(D.page, 'tab-profile').click();
    await tid(D.page, 'profile-tab-saved').click();
    await tid(D.page, 'thumb-saved-0').waitFor({ timeout: 10000 });
    await tid(D.page, 'profile-tab-liked').click();
    await tid(D.page, 'thumb-liked-0').waitFor({ timeout: 15000 });
    await shot(D.page, 'demo-profile-liked', 800);
    await tid(D.page, 'tab-rewards').click();
    await tid(D.page, 'epoch-countdown').waitFor();
    await shot(D.page, 'demo-rewards', 1500);
    await D.ctx.close();
  });

  await browser.close();
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, errors }, null, 2));
  log('---');
  for (const r of results) log(r.ok ? 'PASS' : 'FAIL', r.name, r.detail);
  log('page/console errors:', errors.length);
  for (const e of errors.slice(0, 30)) log('  ', e);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(2);
});
