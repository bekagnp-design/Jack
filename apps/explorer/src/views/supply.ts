import { TOTAL_SUPPLY } from '@ste/core';
import { h, s } from '../dom.js';
import { fmtInt, fmtPct, fmtSte, fmtSteCompact, fmtDuration } from '../format.js';
import { getLang, t } from '../i18n.js';
import { emissionEras, emissionParamsFromJson, maxMinted, subsidyAt, yearlySchedule, YEAR_MS, type EmissionParams, type YearRow } from '../emission.js';
import { page, section, stat, ste, table, type Ctx } from '../ui.js';
import { supplyCards } from './home.js';

const W = 720;
const H = 260;
const PAD = { l: 52, r: 16, t: 14, b: 30 };

/** Cumulative mined supply by year: single series (no legend; the title names it), hover crosshair + tooltip. */
export function emissionChart(rows: YearRow[]): HTMLElement {
  const wrap = h('div', { class: 'chart' });
  if (rows.length === 0) return wrap;
  const cap = TOTAL_SUPPLY;
  const n = rows.length;
  const x = (year: number) => PAD.l + (year / n) * (W - PAD.l - PAD.r);
  const y = (v: bigint) => PAD.t + (1 - Number((v * 10_000n) / cap) / 10_000) * (H - PAD.t - PAD.b);
  const pts: [number, number][] = [[x(0), y(0n)], ...rows.map((r) => [x(r.year), y(r.cumulative)] as [number, number])];
  const line = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
  const area = `${line}L${x(n).toFixed(1)},${y(0n).toFixed(1)}L${x(0).toFixed(1)},${y(0n).toFixed(1)}Z`;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'img', 'aria-label': t('chartTitle') });
  // recessive grid: 0 / 25 / 50 / 75 / 100 % of the cap
  for (const q of [0, 25, 50, 75, 100]) {
    const yy = y((cap * BigInt(q)) / 100n);
    svg.appendChild(s('line', { x1: PAD.l, x2: W - PAD.r, y1: yy, y2: yy, class: q === 0 ? 'axis' : 'grid' }));
    svg.appendChild(s('text', { x: PAD.l - 8, y: yy + 4, class: 'tick', 'text-anchor': 'end' }, q === 0 ? '0' : q === 100 ? '1B' : `${q * 10}M`));
  }
  const step = n > 60 ? 20 : n > 24 ? 10 : n > 12 ? 5 : 1;
  for (let yr = 0; yr <= n; yr += step) {
    svg.appendChild(s('text', { x: x(yr), y: H - 8, class: 'tick', 'text-anchor': 'middle' }, String(yr)));
  }
  svg.appendChild(s('path', { d: area, class: 'area' }));
  svg.appendChild(s('path', { d: line, class: 'line' }));
  const cross = s('line', { y1: PAD.t, y2: H - PAD.b, x1: 0, x2: 0, class: 'cross', visibility: 'hidden' });
  const dot = s('circle', { r: 5, cx: 0, cy: 0, class: 'dot', visibility: 'hidden' });
  svg.appendChild(cross);
  svg.appendChild(dot);
  const hit = s('rect', { x: PAD.l, y: PAD.t, width: W - PAD.l - PAD.r, height: H - PAD.t - PAD.b, class: 'hit' });
  svg.appendChild(hit);
  const tip = h('div', { class: 'tooltip', role: 'status', 'aria-live': 'polite' });
  tip.style.visibility = 'hidden';
  const show = (clientX: number) => {
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0) return;
    const vx = ((clientX - rect.left) / rect.width) * W;
    const yr = Math.max(1, Math.min(n, Math.round(((vx - PAD.l) / (W - PAD.l - PAD.r)) * n)));
    const r = rows[yr - 1];
    if (!r) return;
    const px = x(yr);
    const py = y(r.cumulative);
    cross.setAttribute('x1', String(px));
    cross.setAttribute('x2', String(px));
    cross.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', String(px));
    dot.setAttribute('cy', String(py));
    dot.setAttribute('visibility', 'visible');
    tip.textContent = '';
    tip.append(
      h('div', { class: 'tooltip-title' }, t('yearLabel', { y: yr })),
      h('div', null, `${t('cumulative')}: ${fmtSteCompact(r.cumulative)} STE (${fmtPct(r.cumulative, TOTAL_SUPPLY, 2)})`),
      h('div', { class: 'muted' }, `+${fmtSteCompact(r.minted)} STE`),
    );
    tip.style.visibility = 'visible';
    const left = (px / W) * rect.width;
    tip.style.left = `${Math.min(Math.max(left, 70), rect.width - 70)}px`;
    tip.style.top = `${(py / H) * rect.height}px`;
  };
  const hide = () => {
    cross.setAttribute('visibility', 'hidden');
    dot.setAttribute('visibility', 'hidden');
    tip.style.visibility = 'hidden';
  };
  svg.addEventListener('pointermove', (ev) => show(ev.clientX));
  svg.addEventListener('pointerdown', (ev) => show(ev.clientX));
  svg.addEventListener('pointerleave', hide);
  wrap.append(svg, tip);
  return wrap;
}

export async function supplyView(ctx: Ctx): Promise<HTMLElement> {
  const i = ctx.info;
  const ep = emissionParamsFromJson(i.params);
  const lang = getLang();
  const blocks: HTMLElement[] = [];
  if (ep) blocks.push(emissionSection(ep, i.height, i.params.epochLengthBlocks, lang));
  return page(
    t('supplyPageTitle'),
    section(t('supplyTitle'), supplyCards(ctx)),
    section(
      t('allocation'),
      h('p', { class: 'muted' }, t('allocationHint')),
      table(
        ['', '%', 'STE'],
        [
          [t('allocMining'), h('span', { class: 'accent strong' }, '100%'), fmtSteCompact(TOTAL_SUPPLY)],
          [t('allocPremine'), '0%', '0'],
        ],
      ),
      h('p', { class: 'muted' }, t('splitRule')),
    ),
    ...blocks,
  );
}

function emissionSection(ep: EmissionParams, height: number, epochLen: number, lang: 'ka' | 'en'): HTMLElement {
  const eraYears = (ep.halvingIntervalBlocks * ep.blockTimeMs) / YEAR_MS;
  const eras = emissionEras(ep, 12);
  const yearsShown = Math.min(100, Math.max(10, Math.ceil(eraYears * 10)));
  const rows = yearlySchedule(ep, yearsShown);
  const fmtYears = (v: number) => (v >= 10 ? Math.round(v).toString() : v.toFixed(v >= 1 ? 1 : 3));
  const eraRows = eras.map((e) => [
    String(e.era),
    `${fmtYears(e.startYear)}–${fmtYears(e.endYear)}`,
    ste(e.perBlock, 4),
    fmtSteCompact(e.perDay),
    fmtSteCompact(e.minted),
    fmtPct(e.cumulative, TOTAL_SUPPLY, 4),
  ]);
  return section(
    t('emission'),
    h('p', { class: 'muted' }, t('emissionHint', { n: fmtInt(ep.halvingIntervalBlocks), y: fmtYears(eraYears) })),
    h(
      'div',
      { class: 'stats' },
      stat(t('currentSubsidy'), ste(subsidyAt(Math.max(1, height + 1), ep), 4)),
      stat(t('everMinted'), [fmtSte(maxMinted(ep), 2), h('span', { class: 'unit' }, ' STE')], fmtPct(maxMinted(ep), TOTAL_SUPPLY, 6)),
      stat(t('blockTimeLabel'), fmtDuration(ep.blockTimeMs, lang)),
      stat(t('epochLength'), `${fmtInt(epochLen)} ${t('blocksUnit')}`, fmtDuration(epochLen * ep.blockTimeMs, lang)),
    ),
    h('h3', { class: 'sub' }, t('chartTitle')),
    emissionChart(rows),
    table([t('era'), t('years'), t('perBlock'), t('perDay'), t('minedInEra'), t('cumulative')], eraRows),
  );
}
