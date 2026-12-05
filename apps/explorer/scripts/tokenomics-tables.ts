// Prints the number tables of docs/TOKENOMICS.md from the SYSTEM.md emission parameters, using
// the same bigint math as core (`mintedThrough`). Run: npx tsx apps/explorer/scripts/tokenomics-tables.ts
import { STE, TOTAL_SUPPLY, defaultParams, maxMintable, mergeParams, mintedThrough } from '../../../packages/core/src/index.ts';
import { SPEC_BLOCK_SUBSIDY, SPEC_HALVING_INTERVAL_BLOCKS } from '../src/demo/engine.ts';
import { blocksPerDay, blocksPerYear, emissionEras } from '../src/emission.ts';
import { fmtPct, fmtSte } from '../src/format.ts';

const params = mergeParams(defaultParams(), { mining: { blockSubsidy: SPEC_BLOCK_SUBSIDY, halvingIntervalBlocks: SPEC_HALVING_INTERVAL_BLOCKS } });
const ep = { blockSubsidy: SPEC_BLOCK_SUBSIDY, halvingIntervalBlocks: SPEC_HALVING_INTERVAL_BLOCKS, blockTimeMs: params.blockTimeMs };
const bpy = blocksPerYear(ep);
const bpd = BigInt(blocksPerDay(ep));
const s = (v: bigint, d = 2) => fmtSte(v, d, true);

console.log('R0', s(SPEC_BLOCK_SUBSIDY, 9), 'blocks/year', bpy, 'interval', SPEC_HALVING_INTERVAL_BLOCKS);
console.log('max mintable', s(maxMintable(params), 9), fmtPct(maxMintable(params), TOTAL_SUPPLY, 7));
console.log('day 1', s(SPEC_BLOCK_SUBSIDY * bpd));

console.log('\n| Year | Block subsidy (STE) | Per day (STE) | Mined that year (STE) | Mined total (STE) | % of 1B cap |');
console.log('|---:|---:|---:|---:|---:|---:|');
const years = [...Array(30).keys()].map((i) => i + 1).concat([40, 50, 60, 70, 80, 90, 100]);
for (const y of years) {
  const end = mintedThrough(y * bpy, params);
  const start = mintedThrough((y - 1) * bpy, params);
  const sub = params.mining.blockSubsidy >> BigInt(Math.floor(((y - 1) * bpy) / SPEC_HALVING_INTERVAL_BLOCKS));
  console.log(`| ${y} | ${s(sub, 4)} | ${s(sub * bpd, 0)} | ${s(end - start, 0)} | ${s(end, 0)} | ${fmtPct(end, TOTAL_SUPPLY, 3)} |`);
}

console.log('\n| Era | Years | Subsidy / block | Per day | Mined in era | Total after era |');
console.log('|---:|---|---:|---:|---:|---:|');
for (const e of emissionEras(ep, 12)) {
  console.log(`| ${e.era} | ${Math.round(e.startYear)}–${Math.round(e.endYear)} | ${s(e.perBlock, 9)} | ${s(e.perDay, 0)} | ${s(e.minted, 0)} | ${s(e.cumulative, 0)} (${fmtPct(e.cumulative, TOTAL_SUPPLY, 4)}) |`);
}

// a day-1 example
const pot = SPEC_BLOCK_SUBSIDY * bpd;
const sc = (pot * 45n) / 100n;
const cr = (pot * 40n) / 100n;
const va = (pot * 15n) / 100n;
console.log('\nday-1 pot', s(pot), 'scrollers', s(sc), 'creators', s(cr), 'validators', s(va));
const perPoint = (share: bigint, weighted: bigint) => (share * 100n) / weighted; // base units per full point
const scP = perPoint(sc, 2_000_000n * 100n);
const crP = perPoint(cr, 1_500_000n * 100n);
const vaP = perPoint(va, 4n * 43_200n * 100n);
console.log('1 scroller pt', s(scP, 6), '1 creator pt', s(crP, 6), '1 validator pt', s(vaP, 6));
console.log('500 scroller pts', s(scP * 500n, 4), 'young 50%', s((scP * 500n) / 2n, 4));
console.log('creator #1 with 1000 likes: 7000 pts', s(crP * 7000n, 4));
console.log('validator 43200 sigs', s(vaP * 43_200n, 4));
console.log('STE', STE);
