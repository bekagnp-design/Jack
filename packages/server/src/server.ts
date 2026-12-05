// Composition root: wires config, keys, store, chain client, moderation, registrar, oracle and
// the HTTP app. Every dependency can be injected (tests, `--sim` dev mode).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createChainClient, httpRpcCaller, type ChainClient } from './chain/client.js';
import type { ServerConfig } from './config.js';
import { Db } from './db.js';
import { buildApp } from './http/app.js';
import { RequestVerifier } from './http/auth.js';
import { loadOrCreateKeys, type ServerKeys } from './keys.js';
import { MediaService } from './media/service.js';
import { LocalDiskMediaStore, MemoryMediaStore, type MediaStore } from './media/store.js';
import { ClaudeProvider } from './moderation/claude.js';
import { ModerationOracle, type OracleLog } from './moderation/oracle.js';
import { FallbackProvider, HeuristicProvider, type ModerationProvider } from './moderation/provider.js';
import { loadRules, type ModerationRules } from './moderation/rules.js';
import { RateLimiter } from './ratelimit.js';
import { Registrar } from './registrar/service.js';
import { ConsoleSmsProvider, type SmsProvider } from './registrar/sms.js';

export interface ServerDeps {
  keys?: ServerKeys;
  chain?: ChainClient;
  db?: Db;
  mediaStore?: MediaStore;
  sms?: SmsProvider;
  moderation?: ModerationProvider;
  rules?: ModerationRules;
  now?: () => number;
  logger?: boolean | Record<string, unknown>;
}

export interface SteServer {
  app: FastifyInstance;
  config: ServerConfig;
  keys: ServerKeys;
  db: Db;
  chain: ChainClient;
  media: MediaService;
  registrar: Registrar;
  oracle: ModerationOracle;
  moderation: ModerationProvider;
  rules: ModerationRules;
  limiter: RateLimiter;
  /** start background jobs (oracle polling, media GC) */
  startJobs(): void;
  close(): Promise<void>;
}

export function loadDenyHashes(path: string | null): Set<string> {
  if (path === null) return new Set();
  const out = new Set<string>();
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const t = line.trim().toLowerCase();
    if (/^[0-9a-f]{64}$/.test(t)) out.add(t);
  }
  return out;
}

export function defaultModeration(config: ServerConfig, rules: ModerationRules, onError: (e: unknown) => void): ModerationProvider {
  const heuristic = new HeuristicProvider(config.flagThreshold, loadDenyHashes(config.denyHashesPath));
  if (config.anthropicApiKey === null) return heuristic;
  const claude = new ClaudeProvider({
    apiKey: config.anthropicApiKey,
    model: config.moderationModel,
    threshold: config.flagThreshold,
    rulesText: rules.full,
  });
  return new FallbackProvider(claude, heuristic, onError);
}

export async function createServer(config: ServerConfig, deps: ServerDeps = {}): Promise<SteServer> {
  const now = deps.now ?? Date.now;
  const keys =
    deps.keys ??
    loadOrCreateKeys({
      dataDir: config.dataDir,
      registrarKeyHex: config.registrarKeyHex,
      oracleKeyHex: config.oracleKeyHex,
      phonePepperHex: config.phonePepperHex,
    });
  const db = deps.db ?? new Db(config.persist ? join(config.dataDir, 'db.json') : null);
  const chain = deps.chain ?? createChainClient(httpRpcCaller(config.rpcUrl));
  const rules = deps.rules ?? loadRules(config.rulesPath);
  const store = deps.mediaStore ?? (config.persist ? new LocalDiskMediaStore(join(config.dataDir, 'media')) : new MemoryMediaStore());
  const limiter = new RateLimiter({ now });

  const app0Log: OracleLog = { info: () => {}, warn: () => {} };
  const logRef = { current: app0Log };
  const moderation =
    deps.moderation ?? defaultModeration(config, rules, (e) => logRef.current.warn({ err: (e as Error).message }, 'AI moderation failed, used heuristic'));
  const media = new MediaService(db, store, moderation, config, now);
  const registrar = new Registrar({ db, chain, keys, sms: deps.sms ?? new ConsoleSmsProvider(), config, now, limiter });
  const app = await buildApp({
    config,
    keys,
    db,
    chain,
    media,
    registrar,
    rules,
    limiter,
    verifier: new RequestVerifier(now),
    now,
    ...(deps.logger !== undefined ? { logger: deps.logger } : {}),
  });
  logRef.current = { info: (o, m) => app.log.info(o, m), warn: (o, m) => app.log.warn(o, m) };
  const oracle = new ModerationOracle(chain, db, media, keys, now, logRef.current);

  let gcTimer: ReturnType<typeof setInterval> | null = null;
  return {
    app,
    config,
    keys,
    db,
    chain,
    media,
    registrar,
    oracle,
    moderation,
    rules,
    limiter,
    startJobs() {
      oracle.start(config.oraclePollMs);
      if (gcTimer === null) {
        gcTimer = setInterval(() => {
          media.gcUnreferenced().catch((e: unknown) => app.log.warn({ err: (e as Error).message }, 'media gc failed'));
        }, 15 * 60_000);
        gcTimer.unref?.();
      }
    },
    async close() {
      oracle.stop();
      if (gcTimer !== null) clearInterval(gcTimer);
      await app.close();
      db.flush();
    },
  };
}
