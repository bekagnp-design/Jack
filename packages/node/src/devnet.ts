// Local devnet: N validators + 1 RPC (full) node on 127.0.0.1, all DEV keys generated with a
// CSPRNG into a gitignored directory (default .devnet/). Layout:
//   .devnet/DEV-ONLY.txt                 warning
//   .devnet/devnet.json                  summary (URLs, pubkeys, key file paths) for other tools
//   .devnet/genesis.json
//   .devnet/keys/{validator-i,registrar,oracle,governance-i,rpc-node}.json   (mode 0600)
//   .devnet/<node>/config.json           validator-0..N-1, rpc
//   .devnet/<node>/data/                 block log, snapshots, sign guard
//   .devnet/<node>/node.log              (when started by `ste-node devnet`)
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildGenesis, STE, type ChainParamsOverrides, type ConsensusTimeouts } from '@ste/core';
import { defaultConfig, writeConfig, writeGenesisFile, type NodeConfig } from './config.js';
import { generateKeyFile } from './keys.js';

export interface DevnetOptions {
  dir: string;
  validators?: number;
  chainId?: string;
  host?: string;
  /** validator i: p2p basePort + i, rpc baseRpcPort + i */
  baseP2pPort?: number;
  baseRpcPort?: number;
  /** the RPC node: rpc port (default 8000) and p2p port (default 7000) */
  rpcNodePort?: number;
  rpcNodeP2pPort?: number;
  blockTimeMs?: number;
  epochLengthBlocks?: number;
  params?: ChainParamsOverrides;
  timeouts?: Partial<ConsensusTimeouts>;
  snapshotInterval?: number;
  genesisTimeMs?: number;
  logLevel?: NodeConfig['log']['level'];
}

export interface DevnetNode {
  name: string;
  mode: 'validator' | 'full';
  home: string;
  pubKey: string;
  address: string;
  rpcUrl: string;
  wsUrl: string;
  p2pUrl: string;
}

export interface DevnetLayout {
  dir: string;
  chainId: string;
  genesisHash: string;
  genesisFile: string;
  rpcUrl: string;
  wsUrl: string;
  nodes: DevnetNode[];
  keys: { registrar: string; oracle: string; governance: string[]; validators: string[]; rpcNode: string };
  registrarPubKey: string;
  oraclePubKey: string;
}

export const DEV_ONLY_TEXT = `DEV ONLY - Scroll to Earn local devnet.
Every key in this directory is an UNENCRYPTED development key generated for this machine.
Testnet only: STE has no value. Never use these keys for anything real and never commit this directory.
`;

export function devnetParams(blockTimeMs = 1000, epochLengthBlocks = 300, extra: ChainParamsOverrides = {}): ChainParamsOverrides {
  return {
    blockTimeMs,
    epochLengthBlocks,
    maxTxLifetimeBlocks: 600,
    attestationTtlBlocks: 300,
    ...extra,
    // a fresh mined chain: nobody holds STE early, so the removal quorum is small (like testParams)
    moderation: { votingPeriodBlocks: epochLengthBlocks, reportThreshold: 3, quorumWeight: 10n * STE, ...(extra.moderation ?? {}) },
  };
}

/** Generate keys, genesis and node homes. Throws if `dir` already holds a devnet (use reset). */
export function generateDevnet(opts: DevnetOptions): DevnetLayout {
  const dir = resolve(opts.dir);
  if (existsSync(join(dir, 'devnet.json'))) throw new Error(`${dir} already contains a devnet (use --reset to replace it)`);
  const n = opts.validators ?? 4;
  if (!Number.isSafeInteger(n) || n < 1 || n > 32) throw new Error('validators must be 1..32');
  const host = opts.host ?? '127.0.0.1';
  const chainId = opts.chainId ?? 'ste-devnet-1';
  const baseP2p = opts.baseP2pPort ?? 7001;
  const baseRpc = opts.baseRpcPort ?? 8001;
  const rpcNodePort = opts.rpcNodePort ?? 8000;
  const rpcNodeP2p = opts.rpcNodeP2pPort ?? 7000;
  mkdirSync(join(dir, 'keys'), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'DEV-ONLY.txt'), DEV_ONLY_TEXT);

  const keyPath = (label: string) => join(dir, 'keys', `${label}.json`);
  const vKeys = Array.from({ length: n }, (_, i) => generateKeyFile(keyPath(`validator-${i}`), `validator-${i}`));
  const registrar = generateKeyFile(keyPath('registrar'), 'registrar');
  const oracle = generateKeyFile(keyPath('oracle'), 'moderation-oracle');
  const gov = [0, 1, 2].map((i) => generateKeyFile(keyPath(`governance-${i}`), `governance-${i}`));
  const rpcKey = generateKeyFile(keyPath('rpc-node'), 'rpc-node');

  const genesis = buildGenesis({
    chainId,
    genesisTimeMs: opts.genesisTimeMs ?? Date.now(),
    params: devnetParams(opts.blockTimeMs, opts.epochLengthBlocks, opts.params),
    validators: vKeys.map((k, i) => ({ address: k.address, pubKey: k.pubKey, power: 1, name: `validator-${i}` })),
    registrars: [registrar.pubKey],
    moderationOracles: [oracle.pubKey],
    governance: { members: gov.map((k) => k.pubKey), threshold: 2 },
  });
  const genesisFile = join(dir, 'genesis.json');
  const genesisHash = writeGenesisFile(genesisFile, genesis);

  const nodes: DevnetNode[] = [];
  const p2pUrl = (port: number) => `ws://${host}:${port}/p2p`;
  for (let i = 0; i < n; i++) {
    nodes.push({
      name: `validator-${i}`,
      mode: 'validator',
      home: join(dir, `validator-${i}`),
      pubKey: vKeys[i]!.pubKey,
      address: vKeys[i]!.address,
      rpcUrl: `http://${host}:${baseRpc + i}/rpc`,
      wsUrl: `ws://${host}:${baseRpc + i}/ws`,
      p2pUrl: p2pUrl(baseP2p + i),
    });
  }
  nodes.push({
    name: 'rpc',
    mode: 'full',
    home: join(dir, 'rpc'),
    pubKey: rpcKey.pubKey,
    address: rpcKey.address,
    rpcUrl: `http://${host}:${rpcNodePort}/rpc`,
    wsUrl: `ws://${host}:${rpcNodePort}/ws`,
    p2pUrl: p2pUrl(rpcNodeP2p),
  });

  const timeouts: Partial<ConsensusTimeouts> = opts.timeouts ?? {};
  nodes.forEach((node, idx) => {
    mkdirSync(node.home, { recursive: true, mode: 0o700 });
    const c = defaultConfig(node.name);
    const isRpcNode = node.mode === 'full';
    c.mode = node.mode;
    c.genesisFile = '../genesis.json';
    c.keyFile = isRpcNode ? '../keys/rpc-node.json' : `../keys/validator-${idx}.json`;
    c.p2p.host = host;
    c.p2p.port = Number(new URL(node.p2pUrl.replace(/^ws/, 'http')).port);
    // full mesh, dialed from BOTH ends: every node dials every validator (the p2p layer keeps one
    // connection per pair), so a link comes back even if one side's listener is unreachable or
    // flooded; validators accept the RPC node's key as a trusted peer
    c.p2p.peers = nodes.filter((o) => o.mode === 'validator' && o.name !== node.name).map((o) => ({ url: o.p2pUrl, pubKey: o.pubKey, name: o.name }));
    c.p2p.trustedPeers = isRpcNode ? [] : [rpcKey.pubKey];
    c.rpc.host = host;
    c.rpc.port = Number(new URL(node.rpcUrl).port);
    c.consensus.timeouts = timeouts;
    c.storage.snapshotInterval = opts.snapshotInterval ?? 100;
    c.log.level = opts.logLevel ?? 'info';
    writeConfig(node.home, c);
  });

  const layout: DevnetLayout = {
    dir,
    chainId,
    genesisHash,
    genesisFile,
    rpcUrl: nodes[nodes.length - 1]!.rpcUrl,
    wsUrl: nodes[nodes.length - 1]!.wsUrl,
    nodes,
    keys: {
      registrar: keyPath('registrar'),
      oracle: keyPath('oracle'),
      governance: [0, 1, 2].map((i) => keyPath(`governance-${i}`)),
      validators: vKeys.map((_, i) => keyPath(`validator-${i}`)),
      rpcNode: keyPath('rpc-node'),
    },
    registrarPubKey: registrar.pubKey,
    oraclePubKey: oracle.pubKey,
  };
  writeFileSync(join(dir, 'devnet.json'), JSON.stringify({ devOnly: true, ...layout }, null, 2) + '\n');
  return layout;
}

export function readDevnet(dir: string): DevnetLayout {
  const raw = JSON.parse(readFileSync(join(resolve(dir), 'devnet.json'), 'utf8')) as DevnetLayout;
  return raw;
}

export function resetDevnet(dir: string): void {
  const d = resolve(dir);
  if (existsSync(join(d, 'devnet.json')) || existsSync(join(d, 'DEV-ONLY.txt'))) rmSync(d, { recursive: true, force: true });
  else if (existsSync(d)) throw new Error(`${d} does not look like a devnet directory; refusing to delete it`);
}

/** Spawn one `ste-node start` process per node; stdout/stderr go to <home>/node.log. */
export function spawnNode(node: DevnetNode, cli: { cliPath: string; execArgv?: string[] }, logToFile = true): ChildProcess {
  const out = logToFile ? openSync(join(node.home, 'node.log'), 'a') : 'inherit';
  return spawn(process.execPath, [...(cli.execArgv ?? []), cli.cliPath, 'start', '--home', node.home], {
    stdio: ['ignore', out, out],
    env: { ...process.env },
  });
}
