#!/usr/bin/env node
// Renders the DEMO short-video clips: canvas scenes (scenes/*.js) drawn frame by frame in headless
// Chromium on a virtual clock (t = frame / 30, never the real clock), JPEG frames -> ffmpeg/libx264.
//
//   node scripts/demo-videos/build.cjs                      # every clip -> assets/demo-videos + videoClips.ts
//   node scripts/demo-videos/build.cjs --only tbilisi-sunset,coffee-steam
//   node scripts/demo-videos/build.cjs --preview tbilisi-sunset --at 0,0.25,0.5,0.75 [--out dir]
//   node scripts/demo-videos/build.cjs --manifest-only                     # rewrite videoClips.ts from clips.cjs
//
// Needs ffmpeg/ffprobe (libx264) on PATH and `playwright` with Chromium resolvable (NODE_PATH works).
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const CLIPS = require('./clips.cjs');

const HERE = __dirname;
const APP = path.resolve(HERE, '../..');
const OUT_DIR = path.join(APP, 'assets/demo-videos');
const MANIFEST = path.join(APP, 'src/lib/demo/videoClips.ts');
const FPS = 30;
const W = 720;
const H = 1280;
const MIN_BYTES = 400 * 1024;
const MAX_BYTES = 1150 * 1024;
const POSTER_MAX = 120 * 1024;
const TOTAL_MAX = 14 * 1024 * 1024;

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? def : process.argv[i + 1];
}

function run(cmd, args) {
  return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).toString();
}

async function openPage(browser) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#000"><canvas id="c" width="${W}" height="${H}"></canvas></body></html>`);
  await page.addScriptTag({ path: path.join(HERE, 'lib.js') });
  for (const f of fs.readdirSync(path.join(HERE, 'scenes')).sort()) {
    if (f.endsWith('.js')) await page.addScriptTag({ path: path.join(HERE, 'scenes', f) });
  }
  const errors = [];
  page.on('pageerror', (e) => errors.push(e));
  page.errors = errors;
  return page;
}

async function frameJpeg(page, id, t, quality = 0.95) {
  const clip = CLIPS.find((c) => c.id === id) || {};
  const opts = { offset: clip.offset || 0, camera: clip.camera || null };
  const url = await page.evaluate(
    ([id, t, q, opts]) => {
      renderFrame(id, t, opts);
      return document.getElementById('c').toDataURL('image/jpeg', q);
    },
    [id, t, quality, opts],
  );
  if (page.errors.length) throw page.errors[0];
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
}

/** Top-level MP4 boxes in file order. */
function topBoxes(file) {
  const buf = fs.readFileSync(file);
  const boxes = [];
  let off = 0;
  while (off + 8 <= buf.length) {
    let size = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    if (size === 1) size = Number(buf.readBigUInt64BE(off + 8));
    else if (size === 0) size = buf.length - off;
    boxes.push(type);
    if (size < 8) break;
    off += size;
  }
  return boxes;
}

function encode(framesDir, out, crf) {
  run('ffmpeg', [
    '-y', '-v', 'error',
    '-framerate', String(FPS),
    '-i', path.join(framesDir, '%04d.jpg'),
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf),
    '-profile:v', 'high', '-level', '4.0', '-pix_fmt', 'yuv420p',
    '-g', String(FPS * 4), '-x264-params', 'threads=4',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-an', '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact',
    '-movflags', '+faststart',
    out,
  ]);
  return fs.statSync(out).size;
}

function poster(firstFrame, out) {
  // quality ~80 (ffmpeg mjpeg q 5); step down until it fits the poster budget
  for (const q of [5, 6, 7, 8, 10, 12]) {
    run('ffmpeg', ['-y', '-v', 'error', '-i', firstFrame, '-q:v', String(q), '-map_metadata', '-1', '-fflags', '+bitexact', out]);
    const size = fs.statSync(out).size;
    if (size <= POSTER_MAX) return size;
  }
  throw new Error(`poster over budget: ${out}`);
}

function verify(file, duration) {
  const info = JSON.parse(run('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]));
  const v = info.streams.find((s) => s.codec_type === 'video');
  const problems = [];
  if (info.streams.some((s) => s.codec_type === 'audio')) problems.push('has audio');
  if (!v || v.codec_name !== 'h264') problems.push('not h264');
  if (v && !/High|Main/.test(v.profile)) problems.push(`profile ${v.profile}`);
  if (v && v.pix_fmt !== 'yuv420p') problems.push(`pix_fmt ${v.pix_fmt}`);
  if (v && (v.width !== W || v.height !== H)) problems.push(`size ${v.width}x${v.height}`);
  if (v && v.r_frame_rate !== `${FPS}/1`) problems.push(`fps ${v.r_frame_rate}`);
  const dur = Number(info.format.duration);
  if (Math.abs(dur - duration) > 0.05) problems.push(`duration ${dur}`);
  const boxes = topBoxes(file);
  if (boxes.indexOf('moov') < 0 || boxes.indexOf('moov') > boxes.indexOf('mdat')) problems.push(`not faststart: ${boxes.join(',')}`);
  if (problems.length) throw new Error(`${path.basename(file)}: ${problems.join('; ')}`);
  return { profile: v.profile, level: v.level, frames: Number(v.nb_frames), duration: dur, boxes };
}

async function buildClip(page, clip, tmpRoot) {
  const frames = Math.round(clip.duration * FPS);
  const dir = path.join(tmpRoot, clip.id);
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  for (let i = 0; i < frames; i++) fs.writeFileSync(path.join(dir, `${String(i).padStart(4, '0')}.jpg`), await frameJpeg(page, clip.id, i / FPS));
  const renderMs = Date.now() - t0;
  const mp4 = path.join(OUT_DIR, `${clip.id}.mp4`);
  let crf = clip.crf || 26;
  let size = encode(dir, mp4, crf);
  for (let n = 0; n < 8 && (size > MAX_BYTES || size < MIN_BYTES); n++) {
    if (size > MAX_BYTES && crf < 36) crf += size > MAX_BYTES * 1.4 ? 2 : 1;
    else if (size < MIN_BYTES && crf > 18) crf -= size < MIN_BYTES * 0.7 ? 2 : 1;
    else break;
    size = encode(dir, mp4, crf);
  }
  // the poster is the clip's first frame (the feed shows it until the video paints, then the video continues from it)
  const posterSize = poster(path.join(dir, '0000.jpg'), path.join(OUT_DIR, `${clip.id}.jpg`));
  const v = verify(mp4, clip.duration);
  fs.rmSync(dir, { recursive: true, force: true });
  const r = { id: clip.id, crf, size, posterSize, frames: v.frames, durationMs: Math.round(v.duration * 1000), renderMs };
  console.log(
    `${clip.id.padEnd(20)} ${(size / 1024).toFixed(0).padStart(5)} KB  crf ${crf}  poster ${(posterSize / 1024).toFixed(0)} KB  ` +
      `${v.frames} frames  ${v.profile}@${v.level}  boxes ${v.boxes.join(',')}  (${(renderMs / 1000).toFixed(1)} s render)`,
  );
  return r;
}

function writeManifest() {
  const lines = [];
  lines.push('// Short vertical demo videos (720x1280, H.264, silent, looping) used by DEMO mode.');
  lines.push('// GENERATED by scripts/demo-videos/build.cjs from scripts/demo-videos/clips.cjs; do not edit by hand.');
  lines.push('// The clips are original canvas animations rendered locally (no stock footage, no real people or brands).');
  lines.push("import type { PostCategory } from '@ste/core';");
  lines.push('');
  lines.push('export interface DemoClip {');
  lines.push('  id: string;');
  lines.push('  /** require() of the .mp4 asset */');
  lines.push('  video: number;');
  lines.push('  /** require() of the first-frame .jpg poster */');
  lines.push('  poster: number;');
  lines.push('  durationMs: number;');
  lines.push('  width: 720;');
  lines.push('  height: 1280;');
  lines.push('  ka: string;');
  lines.push('  en: string;');
  lines.push('  category: PostCategory;');
  lines.push('  /** hidden quality 0..1: probability a demo bot likes it */');
  lines.push('  q: number;');
  lines.push('  /** index into DEMO_PEOPLE */');
  lines.push('  person: number;');
  lines.push('}');
  lines.push('');
  lines.push('export const DEMO_CLIPS: DemoClip[] = [');
  for (const c of CLIPS) {
    const s = (x) => `'${String(x).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
    lines.push('  {');
    lines.push(`    id: ${s(c.id)},`);
    lines.push(`    video: require('../../../assets/demo-videos/${c.id}.mp4'),`);
    lines.push(`    poster: require('../../../assets/demo-videos/${c.id}.jpg'),`);
    lines.push(`    durationMs: ${Math.round(c.duration * 1000)},`);
    lines.push('    width: 720,');
    lines.push('    height: 1280,');
    lines.push(`    ka: ${s(c.ka)},`);
    lines.push(`    en: ${s(c.en)},`);
    lines.push(`    category: ${s(c.category)},`);
    lines.push(`    q: ${c.q},`);
    lines.push(`    person: ${c.person},`);
    lines.push('  },');
  }
  lines.push('];');
  lines.push('');
  fs.writeFileSync(MANIFEST, lines.join('\n'));
}

async function preview(browser, ids) {
  const at = (arg('at', '0,0.25,0.5,0.75') || '').split(',').map(Number);
  const out = arg('out', path.join(os.tmpdir(), 'demo-video-preview'));
  fs.mkdirSync(out, { recursive: true });
  const page = await openPage(browser);
  for (const id of ids) {
    const clip = CLIPS.find((c) => c.id === id);
    const inputs = [];
    for (const u of at) {
      const f = path.join(out, `${id}-${u}.jpg`);
      fs.writeFileSync(f, await frameJpeg(page, id, Math.min(u, 0.9999) * clip.duration, 0.9));
      inputs.push(f);
    }
    const sheet = path.join(out, `${id}.jpg`);
    const filter = inputs.map((_, i) => `[${i}]scale=360:640[s${i}]`).join(';') + ';' + inputs.map((_, i) => `[s${i}]`).join('') + `hstack=${inputs.length}`;
    run('ffmpeg', ['-y', '-v', 'error', ...inputs.flatMap((f) => ['-i', f]), '-filter_complex', inputs.length > 1 ? filter : '[0]scale=360:640', '-q:v', '3', sheet]);
    console.log(sheet);
  }
}

async function main() {
  const only = arg('only', '');
  const prev = arg('preview', '');
  if (process.argv.includes('--manifest-only')) {
    writeManifest();
    return;
  }
  const { chromium } = require('playwright');
  const browser = await chromium.launch({ args: ['--disable-gpu', '--font-render-hinting=none'] });
  try {
    if (prev) {
      await preview(browser, prev === 'all' ? CLIPS.map((c) => c.id) : prev.split(','));
      return;
    }
    fs.mkdirSync(OUT_DIR, { recursive: true });
    const todo = only ? CLIPS.filter((c) => only.split(',').includes(c.id)) : CLIPS;
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-videos-'));
    const conc = Math.max(1, Math.min(Number(arg('jobs', '3')), todo.length));
    const queue = [...todo];
    const results = [];
    await Promise.all(
      Array.from({ length: conc }, async () => {
        const page = await openPage(browser);
        while (queue.length) results.push(await buildClip(page, queue.shift(), tmpRoot));
        await page.close();
      }),
    );
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    writeManifest();
    let total = 0;
    for (const c of CLIPS) {
      const f = path.join(OUT_DIR, `${c.id}.mp4`);
      if (fs.existsSync(f)) total += fs.statSync(f).size + fs.statSync(path.join(OUT_DIR, `${c.id}.jpg`)).size;
    }
    console.log(`total ${(total / 1024 / 1024).toFixed(2)} MB (videos + posters) -> ${path.relative(APP, OUT_DIR)}, ${path.relative(APP, MANIFEST)}`);
    if (total > TOTAL_MAX) throw new Error('total over 14 MB budget');
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
