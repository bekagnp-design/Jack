# Runbook: running Scroll to Earn nodes (v0.1, testnet)

> **Testnet only. STE has no value.** Every key the tools below create is an **unencrypted DEV key** on
> disk. Never use them for anything real, never commit them (`.devnet/` and `.data/` are gitignored).

## 1. Local devnet (4 validators + 1 RPC node)

```bash
npm install
npm run devnet                                  # builds core + node, starts 5 processes
npm run devnet -w @ste/node -- --reset          # throw the old chain away and start a new one
STE_DEVNET_RESET=1 npm run devnet               # same, via env (root script does not forward flags)
npm run devnet -w @ste/node -- --block-ms 500 --epoch-blocks 60   # faster blocks / shorter epochs (new devnet only)
node packages/node/dist/cli.js status           # height, epoch, minted / pot / burned
```

What `npm run devnet` does (first run):
1. generates with a CSPRNG into `.devnet/keys/` (mode 0600): `validator-0..3`, `registrar`, `oracle`
   (moderation oracle), `governance-0..2` (2-of-3 multisig), `rpc-node`;
2. writes `.devnet/genesis.json` (chain `ste-devnet-1`, 1 s blocks, 300-block = 5 min epochs, **zero balances**:
   everything is mined, see `docs/TOKENOMICS.md`);
3. writes a home per node (`.devnet/validator-i/`, `.devnet/rpc/`) with `config.json`;
4. starts every node as its own process (`ste-node start --home ...`), logs to `.devnet/<node>/node.log`;
5. prints the URLs. Ctrl+C stops all nodes; the next `npm run devnet` continues the same chain.

| What | URL |
|---|---|
| RPC for the app / explorer / server | `http://127.0.0.1:8000/rpc`, `ws://127.0.0.1:8000/ws` |
| validator i RPC | `http://127.0.0.1:800(1+i)/rpc` |
| validator i p2p | `ws://127.0.0.1:700(1+i)/p2p` (RPC node p2p: 7000) |
| health | `GET http://127.0.0.1:8000/health` |

`.devnet/devnet.json` lists all of it (URLs, pubkeys, key file paths) for other tools. The server
(`packages/server`) signs registration attestations with `.devnet/keys/registrar.json` and moderation
flags with `.devnet/keys/oracle.json`; their pubkeys are in the genesis.

Users start with 0 STE. Validators (not registered, so they count as "old" accounts) receive the 15 %
validator share of every epoch's pot immediately; to fund test users, transfer from a validator key.

## 2. One node by hand

```bash
ste-node keygen --out mykey.json --label my-validator         # DEV key, 0600
ste-node init --home ./n1 --genesis genesis.json --key mykey.json --name n1 \
  --p2p-port 7101 --rpc-port 8101 \
  --peer <PUBKEY>@ws://10.0.0.2:7001/p2p --trusted <RPC_NODE_PUBKEY> --cors https://app.example
ste-node start --home ./n1
```
`--mode full` makes an RPC/full node (follows the chain, never signs). A validator's key must be in the
genesis validator set (or added later by a `validator_set_change` governance tx).

### `config.json`
| Field | Default | Meaning |
|---|---|---|
| `mode` | `validator` | `validator` signs with `keyFile`; `full` only follows |
| `genesisFile`, `keyFile`, `dataDir` | `genesis.json`, `node_key.json`, `data` | relative to the home |
| `p2p.host/port` | `127.0.0.1:7001` | listen address (`port: 0` = outbound only) |
| `p2p.peers[]` | `[]` | `{url, pubKey}` peers this node dials; the dialed key must match |
| `p2p.trustedPeers[]` | `[]` | extra pubkeys allowed inbound (validators are always allowed) |
| `p2p.maxMessageBytes` | 16 MiB | per p2p message |
| `rpc.enabled/host/port` | `true`, `127.0.0.1:8001` | JSON-RPC HTTP `/rpc` + WS `/ws` |
| `rpc.corsOrigins` | `["*"]` | **set real origins in production** |
| `rpc.maxBodyBytes` | 64 KiB | HTTP body / WS message |
| `rpc.ratePerSec/rateBurst` | 50 / 200 | per client IP (HTTP + WS share it) |
| `rpc.maxWsConnections/maxWsPerIp` | 256 / 32 | |
| `consensus.timeouts` | engine defaults | `proposeMs, prevoteMs, precommitMs, deltaMs, commitMs, rebroadcastMs` |
| `storage.snapshotInterval` | 100 | blocks between state snapshots |
| `mempool.maxTxs/maxPerSender/ttlMs` | 10 000 / 64 / 10 min | |
| `log.level` | `info` | `debug` shows every engine step |

## 3. Data directory and recovery

```
<home>/data/blocks.log            append-only: [magic 'STEB' | len | crc32 | canonical {height, hash, block, commit, receipts}]
<home>/data/snapshots/snap-*.bin  canonical state, every snapshotInterval blocks (2 kept), written atomically
<home>/data/sign_state.json       validators: last signed (height, round, type) per message (double-sign guard)
<home>/data/LOCK                  pid of the process using the directory
```
- Every committed block is appended and **fsync'd before** the node acts on it.
- On start: the log is scanned; a torn or corrupt tail (crash mid-write) is **truncated** to the last
  complete record; the hash chain is checked (block 1 must link to this genesis); the newest snapshot whose
  state root equals the root in that block's header is loaded (corrupt ones are skipped and deleted); the
  remaining blocks are replayed with full verification. Log line: `chain recovered {height, fromSnapshot, replayed, truncatedBytes}`.
- A node behind its peers catches up by block sync (32 blocks per request, each verified by its commit
  certificate and the state machine). While more than 3 blocks behind, `ste_chainInfo.syncing` is true and
  `ste_submitTx` answers `SYNCING`.
- `kill -9` is safe for the data. A restarted validator will not send a vote/proposal that conflicts
  with one it signed before the crash (sign guard).
- Start over: stop the node, delete `<home>/data` (it re-syncs from peers).

## 4. Troubleshooting
| Symptom | Check |
|---|---|
| `data directory ... is in use by process N` | another node runs on this home; or delete a stale `LOCK` if N is gone |
| `belongs to a different genesis` | the data dir was made for another chain; delete `data/` |
| peers never connect | `node.log`: `peer not allowed` (add the key to `trustedPeers`), `different chain` (wrong genesis), `unexpected peer key` (peer pubkey in `peers[]` is wrong) |
| chain stalls | fewer than 3 of 4 validators online (BFT needs > 2/3); clocks more than `maxClockDriftMs` (10 s) apart |
| `double-sign prevented` warning | expected once after a validator crash mid-height |

## 5. Production gaps (do NOT run real value on v0.1)
- Validator keys are plain files: use an HSM / remote signer. p2p is plain `ws://`: use TLS (wss) or a
  private network; messages are authenticated (signed handshake, signed votes/txs) but not encrypted.
- Put the RPC behind a reverse proxy with TLS and its own limits; the node trusts the socket IP only.
- In-memory tx/address indexes and full-log scans on start are fine for a testnet, not for years of blocks.
- An external security audit of the chain is required before any launch.
