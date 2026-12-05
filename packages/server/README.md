# @ste/server: off-chain service (registrar, media, moderation oracle)

**Testnet prototype. STE has no value.** REST API: [docs/API.md](../../docs/API.md) section 2.

| Part | What it does |
|---|---|
| Registrar | Phone OTP (pluggable `SmsProvider`; dev provider prints the code, masked phone) -> WebAuthn passkey (`@simplewebauthn/server`, UV required, discoverable) -> registrar-signed attestation `{chainId, pubKey, phoneHash, height, registrar}`. The app submits the `register` tx itself. One phone -> one account (chain enforces `phoneHash` once ever; the registrar refuses phones already registered, max 3 wallet keys per phone). Phone stored only as `HMAC-SHA256(pepper, E.164)`. OTP codes and bearer tokens stored only as hashes. Passkey sign-in -> 24 h session -> encrypted key backup (`PUT/GET /v1/backup`, ciphertext only). |
| Media | Wallet-signed upload (`X-STE-*` headers, 5 min skew, 10 min replay cache), registered accounts only, magic-byte sniffing, image re-encode with `sharp` (EXIF/GPS dropped, orientation applied, pixel and side caps), MP4 metadata boxes blanked (top-level allowlist `ftyp/moov/mdat/free/skip/wide`; `udta`/`meta`/`uuid` inside `moov`/`trak`; offsets kept), strict UTF-8 text. SHA-256 of the **stored** bytes = on-chain `contentHash`; served by hash with immutable caching + ETag; local disk store behind `MediaStore` (IPFS stub). Unreferenced uploads deleted after 24 h; removed-by-vote files deleted and blocked from re-upload. |
| Moderation | `ModerationProvider` interface. Default: local heuristic (English + Georgian deny-list for scams/threats/illegal sales, spam signals, exact SHA-256 deny list; image/video checks are a placeholder). Optional Claude provider only when `ANTHROPIC_API_KEY` is set (model `STE_MODERATION_MODEL`, default `claude-opus-5-5`, structured output, refusal fallback; heuristic fallback on errors; the AI can only raise, never lower, the local verdict). The oracle watches blocks, links posts to files (checks hash/size/type) and submits `moderation_flag` txs with its own key. Reports intake + cases view. Rules: [docs/MODERATION_RULES.md](../../docs/MODERATION_RULES.md) (SHA-256 = `params.moderation.rulesHash`). |
| Security | zod strict schemas everywhere, helmet (CSP `default-src 'none'`, HSTS outside dev), CORS allow-list (`*` only in dev), per-IP global limit + per-phone/IP/account limits with `Retry-After` (IPv6 per /64; OTP/passkey limits on a fail-closed limiter; X-Forwarded-For only via `STE_TRUST_PROXY_HOPS`/`_IPS`), 64 KiB JSON limit, per-type upload limits, uniform error envelope without internals. No secrets in the repo: see [.env.example](.env.example). |

## Run

```bash
npm run build                                  # from the repo root
node --env-file=packages/server/.env packages/server/dist/main.js   # talks to a node at STE_RPC_URL
npm run dev:sim -w @ste/server                 # DEV ONLY: in-process 4-validator simulator + POST /rpc, memory storage
npx tsx packages/server/scripts/smoke-sim.ts http://127.0.0.1:8787   # end-to-end smoke over real HTTP
```

In dev mode (`STE_DEV_MODE=1`, opt-in) the registrar key, oracle key and phone pepper are generated on
first start into `STE_DATA_DIR/keys/` (mode 0600, gitignored, **DEV ONLY**) unless given via env; outside
dev mode a missing secret, or the console SMS provider, is a startup error. Their public keys are logged at startup and
must be listed in the chain genesis (`registrars`, `moderationOracles`).

## Test

`npm test -w @ste/server` (vitest, runs against the real core simulator; no network). `npm run typecheck:test -w @ste/server` typechecks the tests.
