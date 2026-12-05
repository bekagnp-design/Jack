# Scroll to Earn: wire APIs (v0.1, testnet)

Two services:
1. **Node** (`packages/node`): JSON-RPC 2.0 over HTTP `POST /rpc` and WebSocket `/ws` (subscriptions).
   The exact TypeScript contract is `packages/core/src/rpc/types.ts` (`RpcMethods`); this page is the prose version.
2. **Server** (`packages/server`): REST `/v1/...` for registrar, media and moderation.

Demo mode (no servers): the app/explorer use `createSimulator()` + `createRpcHandler(sim)` +
`inProcessTransport(handler)` with the same `RpcClient`, and a **mock server** implementing the
REST shapes below in-process (owned by the mobile agent; the simulator's `dev.attestRegistration` plays registrar).

## Conventions

- JSON wire form of every type = TS type with **bigint -> decimal string** (`"1000000000"` = 1 STE),
  bytes -> lowercase hex. Hashes/keys/signatures: lowercase hex, no `0x`. Addresses: `ste1...`.
- Absent optional fields are omitted (never `null` unless the type says `| null`).
- Default local ports (devnet): validators RPC `8001-8004`, p2p `7001-7004`; RPC-only node `8000`
  (`http://127.0.0.1:8000/rpc`, `ws://127.0.0.1:8000/ws`); server `8787`; explorer `5173`; Expo web `8081`.
- CORS: node RPC and server allow `*` origins in dev; configurable allowlist in prod.
- Limits: HTTP body 64 KiB on RPC (media: see upload), batch <= 20 requests, 16 subscriptions per WS.

## 1. Node JSON-RPC

Request: `{"jsonrpc":"2.0","id":1,"method":"ste_getAccount","params":{"address":"ste1..."}}`
Response: `{"jsonrpc":"2.0","id":1,"result":{...}}` or `{"jsonrpc":"2.0","id":1,"error":{"code":-32602,"message":"...","data":{...}}}`.
Params are always a **named object** (never positional).

### Methods

| Method | Params | Result |
|---|---|---|
| `ste_chainInfo` | `{}` | `ChainInfo` |
| `ste_getBlock` | `{height}` or `{hash}` | `Block \| null` |
| `ste_getBlocks` | `{beforeHeight?, limit? (1..100, 20)}` | `BlockSummary[]` newest first |
| `ste_getTx` | `{txId}` | `TxLookup \| null` |
| `ste_getAccount` | `{address}` | `AccountView` (unknown address -> zero account, `exists:false`) |
| `ste_getAccountTxs` | `{address, beforeHeight?, limit?}` | `TxLookup[]` newest first |
| `ste_submitTx` | `{tx: SignedTx}` | `SubmitResult` (rejection is a result, not an error) |
| `ste_getPost` | `{postId}` | `PostView \| null` |
| `ste_getFeed` | `{epoch?, sort?: "new"\|"top", category?, author?, limit? (1..50), cursor?}` | `FeedPage` |
| `ste_getEpochResult` | `{epoch}` | `EpochResult \| null` (last `epochResultsKept` epochs) |
| `ste_getRewards` | `{address, limit?}` | `RewardHistoryItem[]` |
| `ste_getCase` | `{caseId}` | `ModerationCase \| null` |
| `ste_listCases` | `{status?: "open"\|"kept"\|"removed", limit?}` | `ModerationCase[]` |
| `ste_getValidators` | `{}` | `{validators: ValidatorInfo[], pending: PendingValidatorSet \| null}` |
| `ste_getSupply` | `{}` | `SupplyInfo` |
| `ste_getMempool` | `{limit?}` | `{size, txIds}` |
| `ste_subscribe` (WS only) | `{topic: "blocks"\|"txs"\|"epochs"\|"posts", address?}` | subscription id (string) |
| `ste_unsubscribe` (WS only) | `{subscription}` | `boolean` |

Notification (WS): `{"jsonrpc":"2.0","method":"ste_subscription","params":{"subscription":"s1","result":ChainNotification}}`
where `ChainNotification` is `{"topic":"blocks","block":BlockSummary}` | `{"topic":"txs","tx":TxLookup}` (filtered by
`address` = sender or recipient when given) | `{"topic":"epochs","result":EpochResult}` | `{"topic":"posts","post":PostView}`.

### Shapes (wire form)

```jsonc
// SignedTx (transfer)
{ "tx": { "type": "transfer", "chainId": "ste-devnet-1", "from": "ste1...", "nonce": 3, "fee": "10000000",
          "expiry": 1234, "to": "ste1...", "amount": "5000000000", "memo": "მადლობა" },
  "pubKey": "<64 hex>", "sig": "<128 hex>" }
// other tx bodies (plus the common fields chainId/from/nonce/fee("0")/expiry):
{ "type": "register", "attestation": { "chainId": "...", "pubKey": "<64hex>", "phoneHash": "<64hex>", "height": 100, "registrar": "<64hex>", "sig": "<128hex>" } }
{ "type": "post", "contentHash": "<64hex>", "mediaRef": "srv:<64hex>", "mediaType": "image", "category": "humor", "size": 183422 }
{ "type": "vote", "postId": "<64hex>", "dir": 1 }
{ "type": "report", "postId": "<64hex>", "reason": "spam" }
{ "type": "moderation_flag", "postId": "<64hex>", "reason": "nudity", "score": 93 }
{ "type": "moderation_vote", "caseId": "<64hex>", "choice": "remove" }
{ "type": "stake", "amount": "1000000000" }            // rejected in v0.1 (STAKING_DISABLED)
{ "type": "validator_set_change", "payload": { "chainId": "...", "kind": "validator_set_change", "validators": [ValidatorInfo], "effectiveHeight": 5000 },
  "approvals": [ { "member": "<64hex>", "sig": "<128hex>" } ] }
{ "type": "keys_change", "payload": { "chainId": "...", "kind": "keys_change", "registrars": ["<64hex>"], "moderationOracles": ["<64hex>"], "expiresHeight": 5000 },
  "approvals": [ { "member": "<64hex>", "sig": "<128hex>" } ] }   // replaces the registrar / oracle key lists

// SubmitResult
{ "accepted": true, "txId": "<64hex>" }
{ "accepted": false, "txId": "<64hex>", "code": "BAD_NONCE", "message": "expected nonce 4" }

// AccountView
{ "address": "ste1...", "pubKey": "<64hex>|null", "balance": "0", "vesting": [ { "amount": "1000000000000", "unlockHeight": 302400 } ],
  "nonce": 0, "registered": true, "joinedHeight": 12, "reputation": 0, "staked": "0",
  "usage": { "epoch": 0, "votes": 3, "posts": 1, "reports": 0, "moderationVotes": 0 },
  "exists": true, "locked": "1000000000000", "total": "1000000000000" }

// PostView
{ "id": "<64hex>", "author": "ste1...", "contentHash": "<64hex>", "mediaRef": "srv:<64hex>", "mediaType": "image",
  "category": "humor", "size": 183422, "height": 40, "timeMs": 1800000080000, "epoch": 0,
  "likes": 12, "dislikes": 2, "reportCount": 0, "status": "visible", "caseId": null, "scorePpm": 604720, "finalRank": null }

// ChainInfo
{ "chainId": "ste-devnet-1", "genesisHash": "<64hex>", "height": 1234, "lastBlockHash": "<64hex>", "lastBlockTimeMs": 1800002468000,
  "epoch": 0, "epochStartHeight": 1, "epochEndHeight": 43200, "totalSupply": "1000000000000000000", "rewardsPool": "...",
  "burned": "0", "circulating": "...", "validators": [ { "address": "ste1...", "pubKey": "<64hex>", "power": 1, "name": "v0" } ],
  "params": ChainParams, "nodeVersion": "0.1.0", "syncing": false }

// BlockSummary
{ "height": 1234, "hash": "<64hex>", "timeMs": 1800002468000, "round": 0, "proposer": "ste1...", "txCount": 3 }
// TxLookup
{ "txId": "<64hex>", "stx": SignedTx, "height": 1234, "index": 0, "blockHash": "<64hex>", "timeMs": 1800002468000,
  "receipt": { "txId": "<64hex>", "ok": true, "fee": "0", "events": [ { "type": "voted", "postId": "<64hex>", "voter": "ste1...", "dir": 1 } ] } }
// FeedPage
{ "posts": [PostView], "nextCursor": "opaque-string-or-null" }
// RewardHistoryItem
{ "epoch": 3, "entry": { "address": "ste1...", "kind": "spotter_top10", "amount": "100000000000", "postId": "<64hex>", "unlockHeight": 172800 } }
// SupplyInfo
{ "totalSupply": "...", "rewardsPool": "...", "burned": "...", "circulating": "...",
  "allocations": [ { "label": "team", "address": "ste1...", "genesisAmount": "...", "currentBalance": "...", "locked": "..." } ] }
```
`Block`, `EpochResult`, `ModerationCase`, `ChainParams` follow `packages/core/src/types.ts` field for field.

### Error codes (JSON-RPC `error.code`)

| Code | Name | When |
|---|---|---|
| -32700 | PARSE_ERROR | body is not JSON |
| -32600 | INVALID_REQUEST | not a JSON-RPC 2.0 request, batch too large |
| -32601 | METHOD_NOT_FOUND | unknown method, or `ste_subscribe` over HTTP |
| -32602 | INVALID_PARAMS | params fail validation (`data: {field}`), incl. unparsable SignedTx |
| -32603 | INTERNAL | bug; no internals leaked |
| -32001 | NOT_FOUND | reserved (lookups return `null` instead) |
| -32005 | RATE_LIMITED | per-IP request limit |
| -32006 | SYNCING | node not caught up (writes refused) |
| -32007 | SUBSCRIPTION_LIMIT | too many subscriptions |

Tx rejection codes (`SubmitResult.code`): every `TxErrorCode` in `types.ts`
(MALFORMED, TOO_LARGE, BAD_CHAIN_ID, BAD_SIGNATURE, SENDER_MISMATCH, BAD_NONCE, EXPIRED, FEE_MISMATCH,
INSUFFICIENT_FUNDS, INVALID_AMOUNT, SELF_TRANSFER, NOT_REGISTERED, ALREADY_REGISTERED, PHONE_ALREADY_USED,
BAD_ATTESTATION, ATTESTATION_EXPIRED, RATE_LIMITED, DUPLICATE_POST, UNKNOWN_POST, POST_CLOSED, POST_HIDDEN,
ALREADY_VOTED, SELF_VOTE, ALREADY_REPORTED, NOT_ORACLE, CASE_EXISTS, UNKNOWN_CASE, CASE_CLOSED,
AUTHOR_CANNOT_VOTE, STAKING_DISABLED, NOT_GOVERNANCE, BAD_GOVERNANCE_APPROVALS, INVALID_VALIDATOR_SET)
plus `MEMPOOL_FULL` and `DUPLICATE_TX`.

## 2. Server REST (`/v1`)

Errors: HTTP status + `{"error":{"code":"OTP_INVALID","message":"human readable (en)","details":{}}}`.

| HTTP | `error.code` |
|---|---|
| 400 | `BAD_REQUEST` (validation, `details.field`), `OTP_INVALID`, `OTP_EXPIRED`, `PASSKEY_FAILED`, `HASH_MISMATCH`, `CAPTION_TOO_LONG`, `CAPTION_INVALID`, `VIDEO_TOO_LONG` |
| 401 | `UNAUTHORIZED` (missing/bad signature, stale timestamp, replay, bad session) |
| 403 | `FORBIDDEN`, `NOT_REGISTERED` (wallet not registered on chain) |
| 404 | `NOT_FOUND` |
| 409 | `PHONE_ALREADY_REGISTERED`, `CONFLICT` (video description is final) |
| 413 | `PAYLOAD_TOO_LARGE` |
| 415 | `UNSUPPORTED_MEDIA_TYPE` |
| 429 | `RATE_LIMITED` (`Retry-After` header) |
| 502 | `CHAIN_UNAVAILABLE` |
| 500 | `INTERNAL` |

### Request signing (wallet-authenticated endpoints)

Headers: `X-STE-Address: ste1...`, `X-STE-PubKey: <64hex>`, `X-STE-Timestamp: <ms>`, `X-STE-Signature: <128hex>`
where the signature is Ed25519 over `httpAuthSigningBytes({method, path, bodySha256, timestampMs, address})`
(`path` includes the query string; `bodySha256` = hex SHA-256 of the raw body). Server checks: address ==
addressFromPubKey(pubKey), signature, `|now - timestamp| <= 5 min`, `(address, signature)` not seen in the last 10 min.

### Health / config

- `GET /v1/health` -> `{"ok":true,"version":"0.1.0"}`
- `GET /v1/config` -> `{"chainId":"ste-devnet-1","rpcUrl":"http://127.0.0.1:8000/rpc","wsUrl":"ws://127.0.0.1:8000/ws","registrarPubKey":"<64hex>","oraclePubKey":"<64hex>","maxUploadBytes":52428800,"acceptedTypes":["image/jpeg","image/png","image/webp","video/mp4","text/plain"],"devMode":true}`

### Registrar (phone OTP + passkey -> on-chain registration attestation)

1. `POST /v1/registrar/otp/start` `{"phone":"+995555123456"}` (E.164)
   -> `{"requestId":"<uuid>","expiresInSec":300,"devCode":"123456"}` (`devCode` ONLY when the server runs in dev mode
   with the console SMS provider). Limits: 3 starts / phone / hour, 10 / IP / hour.
2. `POST /v1/registrar/otp/verify` `{"requestId":"...","code":"123456"}`
   -> `{"verificationToken":"<opaque, 10 min>","phoneHash":"<64hex>","alreadyRegistered":false}`. 5 attempts max.
   `phoneHash = HMAC-SHA256(server pepper, E.164 phone)` (pepper in gitignored `.data/` / env, never on chain).
3. `POST /v1/registrar/passkey/register/options` `{"verificationToken":"..."}` -> WebAuthn
   `PublicKeyCredentialCreationOptionsJSON` (@simplewebauthn/server).
4. `POST /v1/registrar/passkey/register/verify`
   `{"verificationToken":"...","credential":RegistrationResponseJSON,"walletPubKey":"<64hex>"}`
   -> `{"attestation":{"chainId":"...","pubKey":"<64hex>","phoneHash":"<64hex>","height":1234,"registrar":"<64hex>","sig":"<128hex>"},"address":"ste1..."}`
   (`height` = current chain height; the app must submit the `register` tx within `attestationTtlBlocks`).
   409 `PHONE_ALREADY_REGISTERED` if the phoneHash is used on chain.
5. Sign-in on a known device: `POST /v1/registrar/passkey/login/options` `{}` -> `PublicKeyCredentialRequestOptionsJSON`;
   `POST /v1/registrar/passkey/login/verify` `{"credential":AuthenticationResponseJSON}` -> `{"sessionToken":"<opaque, 24 h>","address":"ste1..."}`.
6. Optional in v0.1 (encrypted key backup for recovery; server stores ciphertext only, key derived on device
   from the passkey PRF extension): `PUT /v1/backup` (Authorization: Bearer sessionToken)
   `{"ciphertext":"<base64>","nonce":"<base64>","kdf":"webauthn-prf-v1"}` -> `{"ok":true}`; `GET /v1/backup` -> same object or 404.

### Media

- `POST /v1/media` (signed request, account must be registered on chain). Body = raw file bytes,
  `Content-Type` in `acceptedTypes`, max `maxUploadBytes` (images 10 MiB, video 50 MiB, text 4 KiB UTF-8).
  Server: sniff magic bytes (must match Content-Type), re-encode images (strips EXIF/GPS), blank MP4 metadata boxes
  in place, SHA-256 of the **stored** bytes, AI moderation check, rate limit 30 uploads / account / hour. A video's
  duration is read from the file (`moov/mvhd`): longer than 60.6 s is `400 VIDEO_TOO_LONG`, a file that states no
  duration is `400 BAD_REQUEST`.
  -> `201 {"mediaRef":"srv:<64hex>","contentHash":"<64hex>","size":183422,"mediaType":"image","mime":"image/jpeg","moderation":{"flagged":false,"score":3,"labels":[]}}`
  The app then submits a `post` tx with these values. Uploads not referenced by a post within 24 h are deleted.
- `GET /v1/media/<contentHash>` -> the bytes (`Content-Type` stored, `ETag: "<contentHash>"`,
  `Cache-Control: public, max-age=31536000, immutable`, `X-Content-Type-Options: nosniff`, `Accept-Ranges: bytes`).
  A single `Range: bytes=a-b` gets `206` + `Content-Range` (`416` past the end): iOS Safari plays `<video>` only
  from servers that honour ranges. Clients SHOULD verify SHA-256 == contentHash. 404 if missing or removed by
  moderation.
- `GET /v1/media/<contentHash>/meta` -> `{"contentHash":"...","size":183422,"mediaType":"image","mime":"image/jpeg","uploadedBy":"ste1...","createdAtMs":1800000000000,"moderation":{"flagged":false,"score":3,"labels":[]},"caption":null,"durationMs":null,"poster":false,"posterHash":null,"metaSig":null}`
  (`caption`, `poster`, `posterHash` (SHA-256 of the poster JPEG) and `metaSig` (`{"pubKey","sig"}`) are set for
  videos described with `PUT .../meta`; `durationMs` is the duration read from a video file).
- `PUT /v1/media/<contentHash>/meta` (signed request, the uploader only, videos only) — describe a video
  **before** a post uses it: body `{"caption"?: string, "poster"?: base64 JPEG ≤ 40 KiB, "sig"?: 128 hex,
  "durationMs"?: 1..60600}` (no other fields; an empty body changes nothing). The caption is trimmed and
  whitespace-folded (NFC, `\s+` -> one space), ≤ 150 code points, no control or bidi-override characters
  (`CAPTION_TOO_LONG` / `CAPTION_INVALID`). The poster must be a JPEG ≤ 1280 px a side **without metadata
  segments** (APP1..APP15, COM: the app strips them first) and is stored exactly as sent. Caption and poster are
  one description: `sig` is required with either and is the uploader's Ed25519 signature over
  `videoMetaSigningBytes({contentHash, caption, posterSha256})` (`@ste/core`; `''` for an absent caption /
  poster), checked against the request's public key. Clients show a caption / poster only when `metaSig`
  verifies and its signer is the post's author, and only a poster whose bytes hash to `posterHash`: neither the
  server operator nor its database can change what a post says. Both are moderated (caption as text, poster as an
  image): a flagged description flags the file, so the oracle flags its post. Until a post uses the file the
  uploader may send a new description (it replaces the old one; a moderation verdict is never lowered); the server
  asks the chain itself (the oracle catches up to the tip first), and once a post uses the file every change is
  `409 CONFLICT` (`502 CHAIN_UNAVAILABLE` when the chain cannot be read: fail closed). A client `durationMs` only
  fills a record without a file-derived duration. Not part of the chain (the post tx and consensus rules are
  unchanged). -> `200` with the meta view above. Rate-limited per account.
- `GET /v1/media/<contentHash>/poster` -> the video's poster JPEG (`Cache-Control: immutable`, `nosniff`,
  `Cross-Origin-Resource-Policy: cross-origin`); 404 without one. Deleted with its video (moderation removal or
  the 24 h unreferenced-upload GC).

Storage is behind an interface (`MediaStore { put, get, has, delete }`) so IPFS can replace the local disk store (`ipfs:<cid>` mediaRefs).

### Moderation

- AI check on upload (provider interface; default local heuristic, optional Claude API when `ANTHROPIC_API_KEY`
  is set, never required). When a flagged file appears in a `post` tx on chain, the oracle submits
  `moderation_flag` with its own key (pubkey in genesis `moderationOracles`).
- `GET /v1/moderation/rules` -> `{"version":1,"rulesHash":"<64hex>","text":{"ka":"...","en":"..."}}`
  (`rulesHash` == `params.moderation.rulesHash` on chain; source `docs/MODERATION_RULES.md`).
- `POST /v1/moderation/reports` (signed request) `{"postId":"<64hex>","reason":"spam","details":"optional free text <= 500 chars"}`
  -> `202 {"received":true}`. Off-chain details only; the on-chain `report` tx is what counts.
- `GET /v1/moderation/cases?status=open&limit=20` -> `{"cases":[{"case":ModerationCase,"post":PostView,"ai":{"score":93,"labels":["nudity"]}|null}]}`
  (chain data via node RPC, enriched with AI info).
