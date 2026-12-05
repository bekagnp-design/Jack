#!/usr/bin/env node
// ste-server CLI.
//   ste-server          -> talks to a node at STE_RPC_URL (default http://127.0.0.1:8000/rpc)
//   ste-server --sim    -> DEV ONLY: runs an in-process 4-validator simulator (core) in real time,
//                          uses the simulator's dev registrar/oracle keys, memory-only storage.
import { createSimulator } from '@ste/core';
import { createChainClient } from './chain/client.js';
import { registerSimRpcRoute } from './chain/sim-rpc.js';
import { sourceRpcCaller } from './chain/source.js';
import { loadConfig, SERVER_VERSION } from './config.js';
import { Db } from './db.js';
import { describeKeys, loadOrCreateKeys } from './keys.js';
import { MemoryMediaStore } from './media/store.js';
import { loadRules } from './moderation/rules.js';
import type { RpcCaller } from './chain/client.js';
import { createServer, type ServerDeps } from './server.js';

async function main(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  if (args.has('--help') || args.has('-h')) {
    console.log('usage: ste-server [--sim]   (configuration via environment, see packages/server/.env.example)');
    return;
  }
  const config = loadConfig();
  const deps: ServerDeps = { logger: { level: process.env.LOG_LEVEL ?? 'info' } };
  let simTimer: ReturnType<typeof setInterval> | null = null;
  let simCaller: RpcCaller | null = null;

  if (args.has('--sim')) {
    if (!config.devMode) throw new Error('--sim is DEV ONLY (set STE_DEV_MODE=1)');
    const rules = loadRules(config.rulesPath);
    const sim = createSimulator({
      seed: 'ste-server-sim',
      chainId: 'ste-sim-1',
      genesisTimeMs: Date.now(),
      params: { moderation: { rulesHash: rules.rulesHash } },
    });
    const fileKeys = loadOrCreateKeys({ ...config, dataDir: `${config.dataDir}-sim`, allowGenerate: true });
    if (fileKeys.generated.length > 0) console.warn(`[ste-server] DEV ONLY: generated ${fileKeys.generated.join(', ')} in ${config.dataDir}-sim/keys`);
    deps.keys = { registrar: sim.dev.registrar, oracle: sim.dev.oracle, pepper: fileKeys.pepper };
    deps.rules = rules;
    simCaller = sourceRpcCaller(sim);
    deps.chain = createChainClient(simCaller);
    config.rpcUrl = `http://${config.host}:${config.port}/rpc`;
    config.wsUrl = '';
    deps.db = new Db(null);
    deps.mediaStore = new MemoryMediaStore();
    const step = 200;
    simTimer = setInterval(() => sim.tick(step), step);
    console.warn('[ste-server] DEV ONLY: in-process simulator chain (ste-sim-1), dev keys, memory storage');
  }

  const server = await createServer(config, deps);
  if (simCaller !== null) registerSimRpcRoute(server.app, simCaller);
  if (server.generatedKeys.length > 0) {
    server.app.log.warn({ generated: server.generatedKeys, dir: `${config.dataDir}/keys` }, 'DEV ONLY: generated new server secrets (never use these in production)');
  }
  if (config.devMode) server.app.log.warn('DEV MODE: OTP codes are returned in API responses by the console SMS provider; never expose this server publicly');
  const k = describeKeys(server.keys);
  server.app.log.info({ version: SERVER_VERSION, ...k, devMode: config.devMode, rulesHash: server.rules.rulesHash }, 'ste-server starting');
  if (config.anthropicApiKey === null) server.app.log.info('AI moderation: local heuristic (set ANTHROPIC_API_KEY to enable Claude)');
  else server.app.log.info({ model: config.moderationModel }, 'AI moderation: Claude + local heuristic fallback');
  try {
    const info = await server.chain.chainInfo();
    if (info.params.moderation.rulesHash !== server.rules.rulesHash) {
      server.app.log.warn(
        { chain: info.params.moderation.rulesHash, file: server.rules.rulesHash },
        'moderation rulesHash on chain differs from docs/MODERATION_RULES.md',
      );
    }
  } catch {
    server.app.log.warn({ rpcUrl: config.rpcUrl }, 'chain node not reachable yet (registrar/uploads return 502 until it is)');
  }
  server.startJobs();
  await server.app.listen({ host: config.host, port: config.port });

  const shutdown = async () => {
    if (simTimer !== null) clearInterval(simTimer);
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((e: unknown) => {
  console.error(`[ste-server] fatal: ${(e as Error).message}`);
  process.exit(1);
});
