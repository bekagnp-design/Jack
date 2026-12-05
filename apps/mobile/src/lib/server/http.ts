// REAL mode client of the off-chain server (docs/API.md section 2) with wallet-signed requests.
import { base64 } from '@scure/base';
import { addressFromPubKey, httpAuthSigningBytes, sha256, sign, toHex, utf8Encode, type KeyPair, type ReportReason } from '@ste/core';
import { checkCaption } from '@/lib/video/policy';
import { stripJpegMetadata } from '@/lib/video/jpeg';
import { describedBy, signVideoMeta } from './media';
import {
  ServerError,
  type AttestationResult,
  type MediaMetaResult,
  type MetaSig,
  type ModerationRules,
  type OtpStart,
  type OtpVerify,
  type ServerApi,
  type ServerConfig,
  type UploadResult,
} from './types';

/** Headers for a wallet-authenticated request: Ed25519 over httpAuthSigningBytes. */
export function signedHeaders(keys: KeyPair, method: string, path: string, body: Uint8Array, timestampMs: number): Record<string, string> {
  const address = addressFromPubKey(keys.pubKey);
  const bodySha256 = toHex(sha256(body));
  const sig = sign(httpAuthSigningBytes({ method: method.toUpperCase(), path, bodySha256, timestampMs, address }), keys.privKey);
  return {
    'X-STE-Address': address,
    'X-STE-PubKey': toHex(keys.pubKey),
    'X-STE-Timestamp': String(timestampMs),
    'X-STE-Signature': toHex(sig),
  };
}

export function createHttpServer(baseUrl: string, opts: { fetchImpl?: typeof fetch; now?: () => number } = {}): ServerApi {
  const base = baseUrl.replace(/\/+$/, '');
  const f = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => Date.now());

  async function request<T>(method: string, path: string, body?: Uint8Array | string, headers: Record<string, string> = {}): Promise<T> {
    let res: Response;
    try {
      const init: RequestInit = { method, headers };
      if (body !== undefined) init.body = body as BodyInit;
      res = await f(base + path, init);
    } catch (e) {
      throw new ServerError('NETWORK', 0, e instanceof Error ? e.message : String(e));
    }
    const text = await res.text();
    let json: unknown = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        throw new ServerError('BAD_RESPONSE', res.status, 'invalid JSON');
      }
    }
    if (!res.ok) {
      const err = (json as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
      throw new ServerError(err?.code ?? 'HTTP_' + res.status, res.status, (err?.message ?? 'request failed').slice(0, 300), err?.details);
    }
    return json as T;
  }

  const jsonBody = (o: unknown) => JSON.stringify(o);
  const jsonHeaders = { 'content-type': 'application/json' };

  return {
    kind: 'http',
    config: () => request<ServerConfig>('GET', '/v1/config'),
    otpStart: (phone) => request<OtpStart>('POST', '/v1/registrar/otp/start', jsonBody({ phone }), jsonHeaders),
    otpVerify: (requestId, code) => request<OtpVerify>('POST', '/v1/registrar/otp/verify', jsonBody({ requestId, code }), jsonHeaders),
    passkeyRegisterOptions: (verificationToken) =>
      request<Record<string, unknown>>('POST', '/v1/registrar/passkey/register/options', jsonBody({ verificationToken }), jsonHeaders),
    passkeyRegisterVerify: (verificationToken, credential, walletPubKey) =>
      request<AttestationResult>(
        'POST',
        '/v1/registrar/passkey/register/verify',
        jsonBody({ verificationToken, credential, walletPubKey }),
        jsonHeaders,
      ),
    async uploadMedia(keys, bytes, mime) {
      const path = '/v1/media';
      return request<UploadResult>('POST', path, bytes, { 'content-type': mime, ...signedHeaders(keys, 'POST', path, bytes, now()) });
    },
    async fetchMedia(contentHash) {
      if (!/^[0-9a-f]{64}$/.test(contentHash)) return null;
      let res: Response;
      try {
        res = await f(`${base}/v1/media/${contentHash}`);
      } catch {
        return null;
      }
      if (!res.ok) return null;
      return { bytes: new Uint8Array(await res.arrayBuffer()), mime: res.headers.get('content-type') ?? 'application/octet-stream' };
    },
    async setMediaMeta(keys, contentHash, meta) {
      if (!/^[0-9a-f]{64}$/.test(contentHash)) throw new ServerError('BAD_REQUEST', 400, 'contentHash');
      const path = `/v1/media/${contentHash}/meta`;
      const o: Record<string, unknown> = {};
      // the caption exactly as the server stores it, the poster without metadata: the signature covers these bytes
      const cc = meta.caption === undefined ? undefined : checkCaption(meta.caption);
      const caption = cc === undefined ? undefined : cc.ok ? cc.caption : meta.caption;
      const poster = meta.poster === undefined ? undefined : (stripJpegMetadata(meta.poster) ?? meta.poster);
      if (caption !== undefined) o.caption = caption;
      if (meta.durationMs !== undefined) o.durationMs = meta.durationMs;
      if (poster !== undefined) o.poster = base64.encode(poster);
      if (caption !== undefined || poster !== undefined) o.sig = signVideoMeta(keys, contentHash, caption ?? null, poster ?? null).sig;
      const body = utf8Encode(JSON.stringify(o));
      const r = await request<{ moderation?: MediaMetaResult['moderation'] }>('PUT', path, body, { ...jsonHeaders, ...signedHeaders(keys, 'PUT', path, body, now()) });
      return { moderation: r?.moderation ?? { flagged: false, score: 0, labels: [] } };
    },
    async mediaInfo(contentHash) {
      if (!/^[0-9a-f]{64}$/.test(contentHash)) return null;
      let m: { caption?: unknown; durationMs?: unknown; poster?: unknown; posterHash?: unknown; metaSig?: unknown };
      try {
        m = await request('GET', `/v1/media/${contentHash}/meta`);
      } catch (e) {
        if (e instanceof ServerError && e.status === 404) return null;
        throw e;
      }
      const caption = typeof m.caption === 'string' && m.caption.length > 0 ? m.caption.slice(0, 600) : null;
      const posterHash = m.poster === true && typeof m.posterHash === 'string' && /^[0-9a-f]{64}$/.test(m.posterHash) ? m.posterHash : null;
      // shown only when the uploader's signature covers exactly this caption and poster (checked against the
      // post's author by the UI); an unsigned or altered description is dropped
      const signer = describedBy(contentHash, caption, posterHash, m.metaSig as MetaSig | null);
      let posterUri: string | null = null;
      if (signer !== null && posterHash !== null) {
        let res: Response;
        try {
          res = await f(`${base}/v1/media/${contentHash}/poster`);
        } catch (e) {
          throw new ServerError('NETWORK', 0, e instanceof Error ? e.message : String(e));
        }
        if (res.ok) {
          const bytes = new Uint8Array(await res.arrayBuffer());
          // the poster served must be the one the uploader signed
          if (bytes.length > 0 && bytes.length <= 64 * 1024 && toHex(sha256(bytes)) === posterHash) posterUri = 'data:image/jpeg;base64,' + base64.encode(bytes);
        }
      }
      return {
        caption: signer !== null ? caption : null,
        durationMs: typeof m.durationMs === 'number' && Number.isFinite(m.durationMs) && m.durationMs > 0 ? m.durationMs : null,
        posterUri,
        signer,
      };
    },
    mediaUrl: (contentHash) => (/^[0-9a-f]{64}$/.test(contentHash) ? `${base}/v1/media/${contentHash}` : null),
    async report(keys, postId, reason: ReportReason, details) {
      const path = '/v1/moderation/reports';
      const body = utf8Encode(JSON.stringify(details ? { postId, reason, details: details.slice(0, 500) } : { postId, reason }));
      await request('POST', path, body, { ...jsonHeaders, ...signedHeaders(keys, 'POST', path, body, now()) });
    },
    moderationRules: () => request<ModerationRules>('GET', '/v1/moderation/rules'),
  };
}
