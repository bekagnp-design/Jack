// Node configuration (`<home>/config.json`) and genesis files. Every field is validated; paths are
// resolved relative to the home directory.
import { readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { genesisHash, isHex, parseGenesis, stringifyJson, validateGenesis, type ConsensusTimeouts, type GenesisConfig } from '@ste/core';
import { writeFileAtomic } from './storage/files.js';
import type { LogLevel } from './util.js';

export interface PeerConfig {
  /** ws://host:port/p2p */
  url: string;
  /** expected Ed25519 pubkey of the peer (hex) */
  pubKey: string;
  name?: string;
}

export interface NodeConfig {
  v: 1;
  name: string;
  /** validator: signs blocks with keyFile; full: follows the chain (RPC node) */
  mode: 'validator' | 'full';
  genesisFile: string;
  /** node key: the validator key for validators; its own key for full nodes (p2p identity) */
  keyFile: string;
  dataDir: string;
  p2p: {
    host: string;
    /** 0 = do not listen (outbound only) */
    port: number;
    peers: PeerConfig[];
    /** extra pubkeys (besides the validator set) allowed to connect, e.g. RPC nodes */
    trustedPeers: string[];
    maxMessageBytes: number;
  };
  rpc: {
    enabled: boolean;
    host: string;
    port: number;
    /** ['*'] = any origin (dev); otherwise exact origins */
    corsOrigins: string[];
    maxBodyBytes: number;
    /** per-IP requests per second and burst */
    ratePerSec: number;
    rateBurst: number;
    maxWsConnections: number;
    maxWsPerIp: number;
  };
  consensus: { timeouts: Partial<ConsensusTimeouts> };
  storage: { snapshotInterval: number };
  mempool: { maxTxs: number; maxPerSender: number; ttlMs: number };
  log: { level: LogLevel };
}

export function defaultConfig(name: string): NodeConfig {
  return {
    v: 1,
    name,
    mode: 'validator',
    genesisFile: 'genesis.json',
    keyFile: 'node_key.json',
    dataDir: 'data',
    p2p: { host: '127.0.0.1', port: 7001, peers: [], trustedPeers: [], maxMessageBytes: 16 * 1024 * 1024 },
    rpc: {
      enabled: true,
      host: '127.0.0.1',
      port: 8001,
      corsOrigins: ['*'],
      maxBodyBytes: 64 * 1024,
      ratePerSec: 50,
      rateBurst: 200,
      maxWsConnections: 256,
      maxWsPerIp: 32,
    },
    consensus: { timeouts: {} },
    storage: { snapshotInterval: 100 },
    mempool: { maxTxs: 10_000, maxPerSender: 64, ttlMs: 10 * 60_000 },
    log: { level: 'info' },
  };
}

type Obj = Record<string, unknown>;

function obj(v: unknown, path: string): Obj {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error(`config ${path}: must be an object`);
  return v as Obj;
}

function str(o: Obj, k: string, path: string, max = 1024): string {
  const v = o[k];
  if (typeof v !== 'string' || v.length === 0 || v.length > max) throw new Error(`config ${path}.${k}: must be a non-empty string`);
  return v;
}

function int(o: Obj, k: string, path: string, min: number, max: number): number {
  const v = o[k];
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < min || v > max) throw new Error(`config ${path}.${k}: must be an integer in ${min}..${max}`);
  return v;
}

function onlyKeys(o: Obj, keys: string[], path: string): void {
  for (const k of Object.keys(o)) if (!keys.includes(k)) throw new Error(`config ${path}.${k}: unknown field`);
}

const PEER_URL_RE = /^wss?:\/\/[A-Za-z0-9.[\]:-]{1,255}(:\d{1,5})?(\/[A-Za-z0-9/_-]{0,64})?$/;
const TIMEOUT_KEYS = ['proposeMs', 'prevoteMs', 'precommitMs', 'deltaMs', 'commitMs', 'rebroadcastMs'];

/** Parse and validate a config object (merged over defaults). */
export function parseConfig(raw: unknown): NodeConfig {
  const o = obj(raw, '');
  onlyKeys(o, ['v', 'name', 'mode', 'genesisFile', 'keyFile', 'dataDir', 'p2p', 'rpc', 'consensus', 'storage', 'mempool', 'log'], '');
  if (o.v !== 1) throw new Error('config v: must be 1');
  const name = str(o, 'name', '', 64);
  const d = defaultConfig(name);
  const mode = o.mode ?? d.mode;
  if (mode !== 'validator' && mode !== 'full') throw new Error('config mode: validator | full');

  const p2p = obj(o.p2p ?? {}, 'p2p');
  onlyKeys(p2p, ['host', 'port', 'peers', 'trustedPeers', 'maxMessageBytes'], 'p2p');
  const peersRaw = p2p.peers ?? [];
  if (!Array.isArray(peersRaw) || peersRaw.length > 64) throw new Error('config p2p.peers: array of at most 64');
  const peers: PeerConfig[] = peersRaw.map((p, i) => {
    const po = obj(p, `p2p.peers[${i}]`);
    onlyKeys(po, ['url', 'pubKey', 'name'], `p2p.peers[${i}]`);
    const url = str(po, 'url', `p2p.peers[${i}]`, 300);
    if (!PEER_URL_RE.test(url)) throw new Error(`config p2p.peers[${i}].url: must be ws://host:port/path`);
    if (!isHex(po.pubKey, 32)) throw new Error(`config p2p.peers[${i}].pubKey: 64 hex chars`);
    return { url, pubKey: po.pubKey as string, ...(typeof po.name === 'string' ? { name: po.name.slice(0, 64) } : {}) };
  });
  const trustedRaw = p2p.trustedPeers ?? [];
  if (!Array.isArray(trustedRaw) || trustedRaw.length > 256 || !trustedRaw.every((k) => isHex(k, 32))) {
    throw new Error('config p2p.trustedPeers: array of 64-hex pubkeys');
  }

  const rpc = obj(o.rpc ?? {}, 'rpc');
  onlyKeys(rpc, ['enabled', 'host', 'port', 'corsOrigins', 'maxBodyBytes', 'ratePerSec', 'rateBurst', 'maxWsConnections', 'maxWsPerIp'], 'rpc');
  const cors = rpc.corsOrigins ?? d.rpc.corsOrigins;
  if (!Array.isArray(cors) || cors.length > 64 || !cors.every((c) => typeof c === 'string' && c.length <= 200)) {
    throw new Error('config rpc.corsOrigins: array of strings');
  }

  const cons = obj(o.consensus ?? {}, 'consensus');
  onlyKeys(cons, ['timeouts'], 'consensus');
  const to = obj(cons.timeouts ?? {}, 'consensus.timeouts');
  onlyKeys(to, TIMEOUT_KEYS, 'consensus.timeouts');
  const timeouts: Partial<ConsensusTimeouts> = {};
  for (const k of TIMEOUT_KEYS) if (to[k] !== undefined) (timeouts as Record<string, number>)[k] = int(to, k, 'consensus.timeouts', 10, 600_000);

  const storage = obj(o.storage ?? {}, 'storage');
  onlyKeys(storage, ['snapshotInterval'], 'storage');
  const mempool = obj(o.mempool ?? {}, 'mempool');
  onlyKeys(mempool, ['maxTxs', 'maxPerSender', 'ttlMs'], 'mempool');
  const log = obj(o.log ?? {}, 'log');
  onlyKeys(log, ['level'], 'log');
  const level = log.level ?? d.log.level;
  if (!['debug', 'info', 'warn', 'error'].includes(level as string)) throw new Error('config log.level: debug | info | warn | error');

  const withDef = (src: Obj, def: Obj): Obj => ({ ...def, ...src });
  const p2pM = withDef(p2p, d.p2p as unknown as Obj);
  const rpcM = withDef(rpc, d.rpc as unknown as Obj);
  const stM = withDef(storage, d.storage as unknown as Obj);
  const mpM = withDef(mempool, d.mempool as unknown as Obj);
  return {
    v: 1,
    name,
    mode,
    genesisFile: o.genesisFile === undefined ? d.genesisFile : str(o, 'genesisFile', ''),
    keyFile: o.keyFile === undefined ? d.keyFile : str(o, 'keyFile', ''),
    dataDir: o.dataDir === undefined ? d.dataDir : str(o, 'dataDir', ''),
    p2p: {
      host: str(p2pM, 'host', 'p2p', 255),
      port: int(p2pM, 'port', 'p2p', 0, 65535),
      peers,
      trustedPeers: trustedRaw as string[],
      maxMessageBytes: int(p2pM, 'maxMessageBytes', 'p2p', 64 * 1024, 256 * 1024 * 1024),
    },
    rpc: {
      enabled: rpcM.enabled === undefined ? true : rpcM.enabled === true,
      host: str(rpcM, 'host', 'rpc', 255),
      port: int(rpcM, 'port', 'rpc', 0, 65535),
      corsOrigins: cors as string[],
      maxBodyBytes: int(rpcM, 'maxBodyBytes', 'rpc', 1024, 16 * 1024 * 1024),
      ratePerSec: int(rpcM, 'ratePerSec', 'rpc', 1, 1_000_000),
      rateBurst: int(rpcM, 'rateBurst', 'rpc', 1, 1_000_000),
      maxWsConnections: int(rpcM, 'maxWsConnections', 'rpc', 0, 100_000),
      maxWsPerIp: int(rpcM, 'maxWsPerIp', 'rpc', 0, 10_000),
    },
    consensus: { timeouts },
    storage: { snapshotInterval: int(stM, 'snapshotInterval', 'storage', 1, 1_000_000) },
    mempool: {
      maxTxs: int(mpM, 'maxTxs', 'mempool', 1, 1_000_000),
      maxPerSender: int(mpM, 'maxPerSender', 'mempool', 1, 10_000),
      ttlMs: int(mpM, 'ttlMs', 'mempool', 1000, 7 * 24 * 3600_000),
    },
    log: { level: level as LogLevel },
  };
}

export function resolveIn(home: string, p: string): string {
  return isAbsolute(p) ? p : resolve(home, p);
}

export function readConfig(home: string): NodeConfig {
  const path = resolve(home, 'config.json');
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`cannot read ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  return parseConfig(raw);
}

export function writeConfig(home: string, config: NodeConfig): void {
  writeFileAtomic(resolve(home, 'config.json'), JSON.stringify(config, null, 2) + '\n', 0o644);
}

/** Read + strictly validate a genesis JSON file. */
export function readGenesisFile(path: string): GenesisConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new Error(`cannot read genesis ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  const g = parseGenesis(raw);
  validateGenesis(g);
  return g;
}

export function writeGenesisFile(path: string, genesis: GenesisConfig): string {
  validateGenesis(genesis);
  writeFileAtomic(path, JSON.stringify(JSON.parse(stringifyJson(genesis)), null, 2) + '\n', 0o644);
  return genesisHash(genesis);
}
