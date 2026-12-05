#!/usr/bin/env node
// ste-node: Scroll to Earn validator / full node CLI (TESTNET PROTOTYPE, STE has no value).
//
//   ste-node keygen  --out FILE [--label NAME]
//   ste-node init    --home DIR --genesis FILE [--key FILE] [--name N] [--mode validator|full]
//                    [--p2p-host H] [--p2p-port P] [--rpc-host H] [--rpc-port P] [--no-rpc]
//                    [--peer PUBKEY@ws://host:port/p2p]... [--trusted PUBKEY]... [--cors ORIGIN]...
//   ste-node start   --home DIR
//   ste-node devnet  [--dir .devnet] [--reset] [--validators 4] [--block-ms 1000] [--epoch-blocks 300] [--rules docs/MODERATION_RULES.md] [--no-start]
//   ste-node status  [--rpc http://127.0.0.1:8000/rpc]
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createRpcClient, formatSte, httpTransport, isHex, type ChainParamsOverrides } from '@ste/core';
import { defaultConfig, readConfig, readGenesisFile, resolveIn, writeConfig, type NodeConfig } from './config.js';
import { generateDevnet, readDevnet, resetDevnet, spawnNode, type DevnetLayout } from './devnet.js';
import { generateKeyFile, readKeyFile } from './keys.js';
import { SteNode } from './node.js';
import { createLogger, NODE_VERSION } from './util.js';

const USAGE = `ste-node ${NODE_VERSION} - Scroll to Earn node (TESTNET ONLY: STE has no value)

  ste-node keygen  --out FILE [--label NAME]
  ste-node init    --home DIR --genesis FILE [--key FILE] [--name N] [--mode validator|full]
                   [--p2p-host H] [--p2p-port P] [--rpc-host H] [--rpc-port P] [--no-rpc]
                   [--peer PUBKEY@ws://host:port/p2p]... [--trusted PUBKEY]... [--cors ORIGIN]...
  ste-node start   --home DIR
  ste-node devnet  [--dir .devnet] [--reset] [--validators 4] [--block-ms 1000] [--epoch-blocks 300] [--rules docs/MODERATION_RULES.md] [--no-start]
  ste-node status  [--rpc http://127.0.0.1:8000/rpc]
`;

function fail(msg: string): never {
  process.stderr.write(`ste-node: ${msg}\n`);
  process.exit(1);
}

function intArg(v: string | undefined, name: string, def: number, min: number, max: number): number {
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < min || n > max) fail(`--${name} must be an integer in ${min}..${max}`);
  return n;
}

async function cmdKeygen(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { out: { type: 'string' }, label: { type: 'string' } } });
  if (!values.out) fail('keygen needs --out FILE');
  const out = resolve(values.out);
  if (existsSync(out)) fail(`${out} exists; refusing to overwrite a key`);
  const kf = generateKeyFile(out, values.label ?? 'node');
  process.stdout.write(`DEV ONLY key written to ${out} (mode 0600)\n  pubKey  ${kf.pubKey}\n  address ${kf.address}\n`);
}

async function cmdInit(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      home: { type: 'string' },
      genesis: { type: 'string' },
      key: { type: 'string' },
      name: { type: 'string' },
      mode: { type: 'string' },
      'p2p-host': { type: 'string' },
      'p2p-port': { type: 'string' },
      'rpc-host': { type: 'string' },
      'rpc-port': { type: 'string' },
      'no-rpc': { type: 'boolean' },
      peer: { type: 'string', multiple: true },
      trusted: { type: 'string', multiple: true },
      cors: { type: 'string', multiple: true },
    },
  });
  if (!values.home || !values.genesis) fail('init needs --home DIR and --genesis FILE');
  const home = resolve(values.home);
  if (existsSync(resolve(home, 'config.json'))) fail(`${home} is already initialised`);
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const genesis = readGenesisFile(resolve(values.genesis));
  copyFileSync(resolve(values.genesis), resolve(home, 'genesis.json'));
  const c: NodeConfig = defaultConfig(values.name ?? 'node');
  if (values.mode !== undefined && values.mode !== 'validator' && values.mode !== 'full') fail('--mode must be validator or full');
  c.mode = (values.mode as NodeConfig['mode'] | undefined) ?? 'validator';
  if (values.key) c.keyFile = resolve(values.key);
  else generateKeyFile(resolve(home, c.keyFile), c.name);
  const key = readKeyFile(resolveIn(home, c.keyFile));
  c.p2p.host = values['p2p-host'] ?? c.p2p.host;
  c.p2p.port = intArg(values['p2p-port'], 'p2p-port', c.p2p.port, 0, 65535);
  c.rpc.host = values['rpc-host'] ?? c.rpc.host;
  c.rpc.port = intArg(values['rpc-port'], 'rpc-port', c.rpc.port, 0, 65535);
  c.rpc.enabled = !values['no-rpc'];
  c.p2p.peers = (values.peer ?? []).map((p) => {
    const at = p.indexOf('@');
    const pubKey = p.slice(0, at);
    const url = p.slice(at + 1);
    if (at < 0 || !isHex(pubKey, 32)) fail(`--peer must be PUBKEY@ws://host:port/p2p, got ${p}`);
    return { url, pubKey };
  });
  c.p2p.trustedPeers = values.trusted ?? [];
  if (values.cors) c.rpc.corsOrigins = values.cors;
  writeConfig(home, c);
  readConfig(home); // validate what we wrote
  const inSet = genesis.validators.some((v) => v.pubKey === key.pubKey);
  process.stdout.write(
    `initialised ${home}\n  chain   ${genesis.chainId}\n  mode    ${c.mode}${c.mode === 'validator' && !inSet ? ' (WARNING: key not in the genesis validator set)' : ''}\n  pubKey  ${key.pubKey}\n  address ${key.address}\n`,
  );
}

export async function startFromHome(homeArg: string): Promise<SteNode> {
  const home = resolve(homeArg);
  const config = readConfig(home);
  const log = createLogger(config.name, config.log.level);
  const genesis = readGenesisFile(resolveIn(home, config.genesisFile));
  const key = readKeyFile(resolveIn(home, config.keyFile));
  if (key.loosePermissions) log.warn('key file is readable by other users; chmod 600 it', { file: config.keyFile });
  log.warn('TESTNET PROTOTYPE: STE has no value; keys on disk are DEV ONLY');
  const node = new SteNode({
    home,
    config,
    genesis,
    key,
    log,
    onFatal: (e) => {
      log.error('FATAL: stopping the node', { error: e instanceof Error ? (e.stack ?? e.message) : String(e) });
      void node.stop().finally(() => process.exit(1));
    },
  });
  await node.start();
  return node;
}

async function cmdStart(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { home: { type: 'string' } } });
  if (!values.home) fail('start needs --home DIR');
  const node = await startFromHome(values.home);
  let stopping = false;
  const shutdown = (sig: string) => {
    if (stopping) return;
    stopping = true;
    node.log.info('shutting down', { signal: sig });
    void node.stop().then(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

async function waitHealthy(url: string, timeoutMs: number): Promise<boolean> {
  const health = url.replace(/\/rpc$/, '/health');
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const r = await fetch(health);
      if (r.ok) return true;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
}

function printDevnet(layout: DevnetLayout): void {
  const lines = [
    '',
    'Scroll to Earn devnet (DEV ONLY, testnet: STE has no value)',
    `  chain id      ${layout.chainId}`,
    `  genesis       ${layout.genesisFile}`,
    `  RPC (app)     ${layout.rpcUrl}`,
    `  WebSocket     ${layout.wsUrl}`,
    ...layout.nodes.filter((n) => n.mode === 'validator').map((n) => `  ${n.name.padEnd(13)} rpc ${n.rpcUrl}   p2p ${n.p2pUrl}`),
    `  registrar key ${layout.keys.registrar}`,
    `  oracle key    ${layout.keys.oracle}`,
    `  logs          ${layout.dir}/<node>/node.log`,
    '',
    'Press Ctrl+C to stop all nodes (the chain is kept; --reset starts a new one).',
    '',
  ];
  process.stdout.write(lines.join('\n'));
}

// docs/MODERATION_RULES.md relative to packages/node/{src,dist}/cli.*
const DEFAULT_RULES_PATH = fileURLToPath(new URL('../../../docs/MODERATION_RULES.md', import.meta.url));

/** genesis params.moderation.rulesHash = SHA-256 of the published rules file (the server checks it). */
function rulesHashParams(path: string): { params?: ChainParamsOverrides } {
  if (!existsSync(path)) {
    process.stderr.write(`warning: moderation rules ${path} not found; genesis rulesHash stays zero\n`);
    return {};
  }
  const rulesHash = createHash('sha256').update(readFileSync(path)).digest('hex');
  return { params: { moderation: { rulesHash } } };
}

async function cmdDevnet(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      dir: { type: 'string' },
      reset: { type: 'boolean' },
      validators: { type: 'string' },
      'block-ms': { type: 'string' },
      'epoch-blocks': { type: 'string' },
      'no-start': { type: 'boolean' },
      rules: { type: 'string' },
    },
  });
  // `npm run devnet` runs in packages/node; INIT_CWD is where the user typed it (repo root)
  const base = process.env.INIT_CWD ?? process.cwd();
  const dir = resolve(base, values.dir ?? '.devnet');
  if (values.reset || process.env.STE_DEVNET_RESET === '1') resetDevnet(dir);
  let layout: DevnetLayout;
  if (existsSync(resolve(dir, 'devnet.json'))) {
    layout = readDevnet(dir);
    process.stdout.write(`using existing devnet in ${dir}\n`);
  } else {
    layout = generateDevnet({
      dir,
      validators: intArg(values.validators, 'validators', 4, 1, 32),
      blockTimeMs: intArg(values['block-ms'], 'block-ms', 1000, 100, 60_000),
      epochLengthBlocks: intArg(values['epoch-blocks'], 'epoch-blocks', 300, 2, 1_000_000),
      ...rulesHashParams(values.rules ? resolve(base, values.rules) : DEFAULT_RULES_PATH),
    });
    process.stdout.write(`generated a new devnet in ${dir}\n`);
  }
  if (values['no-start']) {
    printDevnet(layout);
    return;
  }
  const cliPath = fileURLToPath(import.meta.url);
  const children = layout.nodes.map((n) => ({ node: n, proc: spawnNode(n, { cliPath, execArgv: process.execArgv }) }));
  let stopping = false;
  for (const c of children) {
    c.proc.on('exit', (code) => {
      if (!stopping) process.stderr.write(`node ${c.node.name} exited (code ${code}); see ${c.node.home}/node.log\n`);
    });
  }
  const stopAll = () => {
    if (stopping) return;
    stopping = true;
    process.stdout.write('\nstopping devnet...\n');
    for (const c of children) c.proc.kill('SIGTERM');
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', stopAll);
  process.on('SIGTERM', stopAll);
  const ok = await waitHealthy(layout.rpcUrl, 30_000);
  printDevnet(layout);
  if (!ok) process.stderr.write(`warning: ${layout.rpcUrl} is not answering yet; check the node logs\n`);
}

async function cmdStatus(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { rpc: { type: 'string' } } });
  const client = createRpcClient(httpTransport(values.rpc ?? 'http://127.0.0.1:8000/rpc'));
  const info = await client.call('ste_chainInfo', {});
  process.stdout.write(
    [
      `chain     ${info.chainId}  (${info.nodeVersion}${info.syncing ? ', syncing' : ''})`,
      `height    ${info.height}  epoch ${info.epoch} (${info.epochStartHeight}..${info.epochEndHeight})`,
      `minted    ${formatSte(BigInt(info.totalSupply))} STE   pot ${formatSte(BigInt(info.rewardsPool))} STE   burned ${formatSte(BigInt(info.burned))} STE`,
      `validators ${info.validators.map((v) => v.name).join(', ')}`,
      '',
    ].join('\n'),
  );
}

export async function main(argv: string[]): Promise<void> {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case 'keygen':
      return cmdKeygen(rest);
    case 'init':
      return cmdInit(rest);
    case 'start':
      return cmdStart(rest);
    case 'devnet':
      return cmdDevnet(rest);
    case 'status':
      return cmdStatus(rest);
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(USAGE);
      return;
    default:
      fail(`unknown command ${cmd}\n\n${USAGE}`);
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main(process.argv.slice(2)).catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
}
