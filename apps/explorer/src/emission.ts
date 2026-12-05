// Emission schedule from the chain's own params (display only, bigint math). The closed form is
// the same as core's mintedThrough (a test checks they agree), so the explorer can compute it
// from the JSON params an RPC node returns without rebuilding a ChainParams object.

export interface EmissionParams {
  /** base units per block before any halving */
  blockSubsidy: bigint;
  halvingIntervalBlocks: number;
  blockTimeMs: number;
}

/** 365.25-day years */
export const YEAR_MS = 365.25 * 24 * 3600 * 1000;

export function blocksPerYear(p: EmissionParams): number {
  return Math.floor(YEAR_MS / p.blockTimeMs);
}

export function blocksPerDay(p: EmissionParams): number {
  return Math.floor((24 * 3600 * 1000) / p.blockTimeMs);
}

export function subsidyAt(height: number, p: EmissionParams): bigint {
  if (!Number.isSafeInteger(height) || height < 1 || p.halvingIntervalBlocks < 1) return 0n;
  const halvings = Math.floor((height - 1) / p.halvingIntervalBlocks);
  if (halvings >= 256) return 0n;
  return p.blockSubsidy >> BigInt(halvings);
}

/** Sum of subsidies of heights 1..height. */
export function mintedAt(height: number, p: EmissionParams): bigint {
  if (!Number.isSafeInteger(height) || height < 1 || p.halvingIntervalBlocks < 1) return 0n;
  let remaining = height;
  let total = 0n;
  for (let i = 0; remaining > 0 && i < 256; i++) {
    const s = p.blockSubsidy >> BigInt(i);
    if (s === 0n) break;
    const n = Math.min(remaining, p.halvingIntervalBlocks);
    total += BigInt(n) * s;
    remaining -= n;
  }
  return total;
}

export function maxMinted(p: EmissionParams): bigint {
  if (p.halvingIntervalBlocks < 1) return 0n;
  let total = 0n;
  for (let i = 0; i < 256; i++) {
    const s = p.blockSubsidy >> BigInt(i);
    if (s === 0n) break;
    total += BigInt(p.halvingIntervalBlocks) * s;
  }
  return total;
}

export interface EraRow {
  era: number;
  /** era length in years (float, display only) */
  startYear: number;
  endYear: number;
  perBlock: bigint;
  perDay: bigint;
  minted: bigint;
  cumulative: bigint;
}

export function emissionEras(p: EmissionParams, maxEras = 12): EraRow[] {
  const rows: EraRow[] = [];
  const eraYears = (p.halvingIntervalBlocks * p.blockTimeMs) / YEAR_MS;
  const bpd = BigInt(blocksPerDay(p));
  let cumulative = 0n;
  for (let i = 0; i < Math.min(maxEras, 256); i++) {
    const perBlock = p.blockSubsidy >> BigInt(i);
    if (perBlock === 0n) break;
    const minted = perBlock * BigInt(p.halvingIntervalBlocks);
    cumulative += minted;
    rows.push({ era: i + 1, startYear: i * eraYears, endYear: (i + 1) * eraYears, perBlock, perDay: perBlock * bpd, minted, cumulative });
  }
  return rows;
}

export interface YearRow {
  year: number;
  minted: bigint;
  cumulative: bigint;
}

/** Minted per calendar year of the chain (year 1 = blocks of the first 365.25 days). */
export function yearlySchedule(p: EmissionParams, years: number): YearRow[] {
  const bpy = blocksPerYear(p);
  const out: YearRow[] = [];
  let prev = 0n;
  for (let y = 1; y <= years; y++) {
    const h = y * bpy;
    if (!Number.isSafeInteger(h)) break;
    const cum = mintedAt(h, p);
    out.push({ year: y, minted: cum - prev, cumulative: cum });
    prev = cum;
  }
  return out;
}

/** Read the emission params out of a JSON ChainParams (decimal strings for bigint). */
export function emissionParamsFromJson(params: { blockTimeMs: number; mining: { blockSubsidy: string; halvingIntervalBlocks: number } }): EmissionParams | null {
  const s = params?.mining?.blockSubsidy;
  if (typeof s !== 'string' || !/^[0-9]{1,30}$/.test(s)) return null;
  const hi = params.mining.halvingIntervalBlocks;
  const bt = params.blockTimeMs;
  if (!Number.isSafeInteger(hi) || hi < 1 || !Number.isSafeInteger(bt) || bt < 1) return null;
  return { blockSubsidy: BigInt(s), halvingIntervalBlocks: hi, blockTimeMs: bt };
}
