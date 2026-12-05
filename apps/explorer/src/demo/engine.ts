// Demo chain for the explorer: 4 validators running the REAL consensus engine and state machine
// (core simulator) + the demo population, paced to the wall clock after a fast warm-up.
// Environment-agnostic: the Web Worker (worker.ts) and the in-thread fallback both use it.
import { createSimulator, type ChainParamsOverrides, type Simulator } from '@ste/core';
import { createDispatcher, DispatchError } from '../api/dispatch.js';
import { createDemoDriver, type DemoDriver } from './driver.js';

/** SYSTEM.md (5 Dec 2026): 10 years of 2 s blocks (365.25-day years) */
export const SPEC_HALVING_INTERVAL_BLOCKS = 157_788_000;
/** floor(500,000,000 STE / SPEC_HALVING_INTERVAL_BLOCKS) in base units */
export const SPEC_BLOCK_SUBSIDY = 3_168_808_781n;

/** Demo chain params on top of core's testParams(): 30-block epochs (30 s), short vesting so it is visible. */
export const DEMO_PARAMS: ChainParamsOverrides = {
  // mainnet block time and the SYSTEM.md emission (R0 = floor(500M STE / 157,788,000), 10-year halving),
  // so the supply page shows the real schedule; only the "day" is short (30 blocks = 1 minute).
  blockTimeMs: 2000,
  epochLengthBlocks: 30,
  mining: { blockSubsidy: SPEC_BLOCK_SUBSIDY, halvingIntervalBlocks: SPEC_HALVING_INTERVAL_BLOCKS },
  seniority: { vestIfYoungerThanEpochs: 6, rewardVestEpochs: 2, welcomeVestEpochs: 2, youngAccountEpochs: 2, youngWeightPercent: 50 },
  moderation: { votingPeriodBlocks: 12, reportThreshold: 3 },
};

export const DEMO_VALIDATORS = 4;
/** blocks produced at full speed before pacing to real time (2 full epochs + a bit) */
export const DEFAULT_WARMUP_BLOCKS = 66;
/** a validator outage is simulated every this many blocks (after warm-up) */
export const OUTAGE_EVERY = 180;
export const OUTAGE_LENGTH = 30;

export interface DemoEngineOptions {
  seed: string;
  genesisTimeMs: number;
  warmupBlocks?: number;
  /** simulate a validator outage now and then (default true) */
  outages?: boolean;
}

export interface DemoEngine {
  readonly sim: Simulator;
  readonly driver: DemoDriver;
  readonly warmupBlocks: number;
  /** answer a read-only JSON-RPC method (JSON wire result) */
  call(method: string, params: unknown): unknown;
  /** produce up to `n` blocks at full speed (warm-up); returns the new height */
  fastForward(n: number): number;
  /** advance virtual time towards `realNowMs` (max `maxStepMs` per call); returns the new height */
  pump(realNowMs: number, maxStepMs?: number): number;
  height(): number;
  lastBlockTimeMs(): number;
}

export function createDemoEngine(opts: DemoEngineOptions): DemoEngine {
  const sim = createSimulator({
    seed: opts.seed,
    chainId: 'ste-demo-1',
    validators: DEMO_VALIDATORS,
    genesisTimeMs: opts.genesisTimeMs,
    params: DEMO_PARAMS,
  });
  const driver = createDemoDriver(sim, { seed: opts.seed });
  const warmupBlocks = Math.max(0, Math.min(1000, opts.warmupBlocks ?? DEFAULT_WARMUP_BLOCKS));
  const outages = opts.outages !== false;
  const dispatch = createDispatcher(sim);
  // activity is generated right after each committed block (listeners may submit txs)
  sim.subscribe((ev) => {
    if (ev.type === 'block') driver.onBlock(ev.block.header.height);
  });
  driver.onBlock(0);

  function applyOutage(): void {
    if (!outages) return;
    const h = sim.getHeight();
    if (h < warmupBlocks) return;
    const phase = (h - warmupBlocks) % OUTAGE_EVERY;
    const shouldBeOffline = phase >= OUTAGE_EVERY - OUTAGE_LENGTH;
    const node = sim.nodes()[DEMO_VALIDATORS - 1];
    if (node && node.online === shouldBeOffline) sim.setOnline(DEMO_VALIDATORS - 1, !shouldBeOffline);
  }

  return {
    sim,
    driver,
    warmupBlocks,
    call(method, params) {
      return dispatch(method, params);
    },
    fastForward(n) {
      for (let i = 0; i < n; i++) sim.advanceBlocks(1);
      return sim.getHeight();
    },
    pump(realNowMs, maxStepMs = 3000) {
      applyOutage();
      const delta = Math.floor(realNowMs - sim.now());
      if (delta > 0) sim.tick(Math.min(delta, maxStepMs));
      return sim.getHeight();
    },
    height: () => sim.getHeight(),
    lastBlockTimeMs: () => sim.getState().lastBlockTimeMs,
  };
}

// ---- message protocol shared by the worker and the in-thread fallback ------------------------

export type HostToDemo =
  | { kind: 'init'; seed: string; genesisTimeMs: number; warmupBlocks?: number }
  | { kind: 'call'; id: number; method: string; params: unknown };

export type DemoToHost =
  | { kind: 'warming'; height: number; target: number }
  | { kind: 'live' }
  | { kind: 'head'; height: number; timeMs: number }
  | { kind: 'result'; id: number; result: unknown }
  | { kind: 'error'; id: number; code: number; message: string }
  | { kind: 'fatal'; message: string };

export interface DemoLoopEnv {
  post(msg: DemoToHost): void;
  now(): number;
  schedule(fn: () => void, ms: number): void;
}

/** Runs a demo engine behind the message protocol. Returns the message handler. */
export function createDemoLoop(env: DemoLoopEnv): (msg: HostToDemo) => void {
  let engine: DemoEngine | null = null;
  const queued: Extract<HostToDemo, { kind: 'call' }>[] = [];
  let lastHeight = -1;

  function answer(m: Extract<HostToDemo, { kind: 'call' }>): void {
    if (!engine) {
      queued.push(m);
      return;
    }
    try {
      env.post({ kind: 'result', id: m.id, result: engine.call(m.method, m.params) });
    } catch (e) {
      const code = e instanceof DispatchError ? e.code : -32603;
      const message = e instanceof DispatchError ? e.message : 'internal error';
      env.post({ kind: 'error', id: m.id, code, message });
    }
  }

  function head(): void {
    if (!engine) return;
    const h = engine.height();
    if (h !== lastHeight) {
      lastHeight = h;
      env.post({ kind: 'head', height: h, timeMs: engine.lastBlockTimeMs() });
    }
  }

  function warm(): void {
    if (!engine) return;
    try {
      // a few blocks per slice so calls are answered in between
      if (engine.height() < engine.warmupBlocks) {
        engine.fastForward(Math.min(3, engine.warmupBlocks - engine.height()));
        env.post({ kind: 'warming', height: engine.height(), target: engine.warmupBlocks });
        head();
        env.schedule(warm, 0);
        return;
      }
      env.post({ kind: 'live' });
      env.schedule(live, 250);
    } catch (e) {
      env.post({ kind: 'fatal', message: e instanceof Error ? e.message : 'demo chain stopped' });
    }
  }

  function live(): void {
    if (!engine) return;
    try {
      engine.pump(env.now());
      head();
      env.schedule(live, 250);
    } catch (e) {
      env.post({ kind: 'fatal', message: e instanceof Error ? e.message : 'demo chain stopped' });
    }
  }

  return (msg) => {
    if (msg.kind === 'init') {
      if (engine) return;
      try {
        const warmup = msg.warmupBlocks ?? DEFAULT_WARMUP_BLOCKS;
        engine = createDemoEngine({ seed: msg.seed, genesisTimeMs: msg.genesisTimeMs, warmupBlocks: warmup });
      } catch (e) {
        env.post({ kind: 'fatal', message: e instanceof Error ? e.message : 'demo init failed' });
        return;
      }
      for (const q of queued.splice(0)) answer(q);
      head();
      env.schedule(warm, 0);
      return;
    }
    if (msg.kind === 'call') answer(msg);
  };
}

/**
 * Genesis time so that the warmed-up chain ends at about "now": warm-up blocks are produced
 * faster than real time, so the chain starts in the past (block time ≈ 1 s + consensus delays).
 */
export function demoGenesisTime(realNowMs: number, warmupBlocks: number): number {
  return Math.floor(realNowMs) - warmupBlocks * 2200;
}
