// Fastify app: security middleware + REST routes of docs/API.md section 2.
import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { toHex } from '@ste/core';
import { withChain, type ChainClient } from '../chain/client.js';
import { ACCEPTED_TYPES, SERVER_VERSION, type AcceptedMime, type ServerConfig } from '../config.js';
import type { Db, MediaMeta } from '../db.js';
import { ApiError, badRequest } from '../errors.js';
import type { ServerKeys } from '../keys.js';
import type { MediaService } from '../media/service.js';
import type { ModerationRules } from '../moderation/rules.js';
import { clientKey, RateLimiter } from '../ratelimit.js';
import type { Registrar } from '../registrar/service.js';
import { parseSignedHeaders, RequestVerifier } from './auth.js';
import {
  BackupBody,
  CasesQuery,
  LoginOptionsBody,
  LoginVerifyBody,
  OtpStartBody,
  OtpVerifyBody,
  parse,
  RegisterVerifyBody,
  ReportBody,
  VerificationTokenBody,
  VideoMetaBody,
} from './validate.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody: Buffer | null;
  }
}

export interface AppContext {
  config: ServerConfig;
  keys: ServerKeys;
  db: Db;
  chain: ChainClient;
  media: MediaService;
  registrar: Registrar;
  rules: ModerationRules;
  limiter: RateLimiter;
  verifier: RequestVerifier;
  now: () => number;
  /** pino logger options or false */
  logger?: boolean | Record<string, unknown>;
}

const JSON_LIMIT = 64 * 1024;
const HOUR = 3600_000;
const HASH_PARAM = /^[0-9a-f]{64}$/;

function mimeOf(req: FastifyRequest): string {
  return String(req.headers['content-type'] ?? '')
    .split(';')[0]!
    .trim()
    .toLowerCase();
}

function sendError(reply: FastifyReply, e: ApiError): FastifyReply {
  if (e.retryAfterSec !== undefined) reply.header('retry-after', String(e.retryAfterSec));
  return reply.status(e.status).send(e.toBody());
}

/**
 * Single byte-range answers (RFC 9110): iOS Safari plays a <video> only from a server that honours Range (it probes
 * with "bytes=0-1"). One range per request; anything else gets the whole body.
 */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  if (header === undefined) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
    if (m[2] !== '' && Number(m[2]) < start) return null;
  }
  if (!Number.isSafeInteger(start) || start >= size) return 'unsatisfiable';
  return { start, end };
}

function sendRange(req: FastifyRequest, reply: FastifyReply, bytes: Uint8Array): FastifyReply {
  reply.header('accept-ranges', 'bytes');
  const r = parseRange(typeof req.headers.range === 'string' ? req.headers.range : undefined, bytes.length);
  if (r === 'unsatisfiable') return reply.status(416).header('content-range', `bytes */${bytes.length}`).send();
  if (r === null) return reply.send(Buffer.from(bytes));
  return reply
    .status(206)
    .header('content-range', `bytes ${r.start}-${r.end}/${bytes.length}`)
    .send(Buffer.from(bytes.subarray(r.start, r.end + 1)));
}

function mediaMetaView(m: MediaMeta) {
  return {
    contentHash: m.contentHash,
    size: m.size,
    mediaType: m.mediaType,
    mime: m.mime,
    uploadedBy: m.uploadedBy,
    createdAtMs: m.createdAtMs,
    moderation: { flagged: m.moderation.flagged, score: m.moderation.score, labels: m.moderation.labels },
    posts: m.posts,
    // videos: what the uploader stored with the file (the post's srv: mediaRef points here)
    caption: m.caption ?? null,
    durationMs: m.durationMs ?? null,
    poster: m.posterHash !== undefined,
    // the uploader's signature over (contentHash, caption, posterHash): clients verify it against the post's author
    posterHash: m.posterHash ?? null,
    metaSig: m.metaSig ?? null,
  };
}

/**
 * Fastify trust function. A hop count N trusts the socket peer and the N-1 right-most
 * X-Forwarded-For entries (the ones our own proxies appended), so req.ip is the address N entries
 * from the right; whatever a client writes further left is ignored. The proxy port must be the
 * only way in (firewall), since a hop count cannot tell a proxy from a direct client.
 */
export function trustProxyOption(tp: ServerConfig['trustProxy']): false | string[] | ((addr: string, i: number) => boolean) {
  if (typeof tp === 'number') return (_addr: string, i: number) => i < tp;
  return tp;
}

export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  const { config } = ctx;
  const app = Fastify({
    logger:
      ctx.logger === undefined || ctx.logger === false
        ? false
        : {
            ...(typeof ctx.logger === 'object' ? ctx.logger : {}),
            redact: ['req.headers.authorization', 'req.headers["x-ste-signature"]'],
          },
    bodyLimit: JSON_LIMIT,
    trustProxy: trustProxyOption(config.trustProxy),
    genReqId: () => randomUUID(),
    return503OnClosing: true,
  });
  app.decorateRequest('rawBody', null);

  // ---- security middleware -------------------------------------------------------------
  await app.register(helmet, {
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    hsts: config.devMode ? false : { maxAge: 31_536_000, includeSubDomains: true },
  });
  await app.register(cors, {
    origin: config.corsOrigins.includes('*') ? '*' : config.corsOrigins,
    methods: ['GET', 'POST', 'PUT', 'OPTIONS'],
    allowedHeaders: ['content-type', 'authorization', 'x-ste-address', 'x-ste-pubkey', 'x-ste-timestamp', 'x-ste-signature'],
    exposedHeaders: ['retry-after', 'etag'],
    maxAge: 600,
  });

  app.addHook('onRequest', async (req) => {
    ctx.limiter.enforce(`global:${clientKey(req.ip)}`, config.rateLimits.globalPerIpPerMin, 60_000);
  });

  // ---- body parsers (keep raw bytes for signature checks) --------------------------------
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: JSON_LIMIT }, (req, body, done) => {
    const buf = body as Buffer;
    req.rawBody = buf;
    if (buf.length === 0) return done(null, undefined);
    try {
      done(null, JSON.parse(buf.toString('utf8')));
    } catch {
      done(badRequest('body is not valid JSON', 'body'), undefined);
    }
  });
  const mediaParser = (req: FastifyRequest, body: Buffer | string, done: (err: Error | null, body?: unknown) => void) => {
    if (req.routeOptions.url !== '/v1/media') {
      return done(new ApiError('UNSUPPORTED_MEDIA_TYPE', 'use application/json'), undefined);
    }
    req.rawBody = body as Buffer;
    done(null, body);
  };
  app.addContentTypeParser(['image/jpeg', 'image/png', 'image/webp'], { parseAs: 'buffer', bodyLimit: config.limits.imageBytes }, mediaParser);
  app.addContentTypeParser('video/mp4', { parseAs: 'buffer', bodyLimit: config.limits.videoBytes }, mediaParser);
  app.addContentTypeParser('text/plain', { parseAs: 'buffer', bodyLimit: config.limits.textBytes }, mediaParser);

  // ---- errors ----------------------------------------------------------------------------
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ApiError) return sendError(reply, err);
    const e = err as { code?: string; statusCode?: number; message?: string };
    if (e.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return sendError(reply, new ApiError('PAYLOAD_TOO_LARGE', 'request body too large'));
    if (e.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE') {
      return sendError(reply, new ApiError('UNSUPPORTED_MEDIA_TYPE', 'unsupported Content-Type', { accepted: ACCEPTED_TYPES }));
    }
    if (typeof e.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 500) {
      return sendError(reply, badRequest(e.message ?? 'bad request'));
    }
    req.log.error({ err }, 'unhandled error');
    return sendError(reply, new ApiError('INTERNAL', 'internal error'));
  });
  app.setNotFoundHandler((_req, reply) => sendError(reply, new ApiError('NOT_FOUND', 'not found')));

  // ---- helpers ---------------------------------------------------------------------------
  const requireSigned = (req: FastifyRequest): string =>
    ctx.verifier.verify({ method: req.method, url: req.url, headers: req.headers, rawBody: req.rawBody ?? Buffer.alloc(0) });

  /** for signed requests: a failure here (chain down, not registered yet) releases the replay entry */
  const requireRegistered = async (address: string, req?: FastifyRequest): Promise<void> => {
    try {
      const acct = await withChain(() => ctx.chain.getAccount(address));
      if (!acct.registered) throw new ApiError('NOT_REGISTERED', 'register the wallet on chain first');
    } catch (e) {
      if (req !== undefined) ctx.verifier.release(req.headers);
      throw e;
    }
  };

  const bearerAddress = (req: FastifyRequest): string => {
    const h = req.headers.authorization;
    const m = typeof h === 'string' ? /^Bearer ([A-Za-z0-9_-]{20,128})$/.exec(h) : null;
    const address = m ? ctx.registrar.sessionAddress(m[1]!) : null;
    if (address === null) throw new ApiError('UNAUTHORIZED', 'missing or invalid session token');
    return address;
  };

  let chainIdCache: { id: string; at: number } | null = null;
  const knownChainId = async (): Promise<string | null> => {
    if (config.chainId !== null) return config.chainId;
    if (chainIdCache !== null && ctx.now() - chainIdCache.at < 60_000) return chainIdCache.id;
    try {
      const info = await ctx.chain.chainInfo();
      chainIdCache = { id: info.chainId, at: ctx.now() };
      return info.chainId;
    } catch {
      return chainIdCache?.id ?? null;
    }
  };

  // ---- health / config -------------------------------------------------------------------
  app.get('/v1/health', async () => ({ ok: true, version: SERVER_VERSION }));

  app.get('/v1/config', async () => ({
    chainId: await knownChainId(),
    rpcUrl: config.rpcUrl,
    wsUrl: config.wsUrl,
    registrarPubKey: toHex(ctx.keys.registrar.pubKey),
    oraclePubKey: toHex(ctx.keys.oracle.pubKey),
    maxUploadBytes: Math.max(config.limits.imageBytes, config.limits.videoBytes, config.limits.textBytes),
    uploadLimits: { image: config.limits.imageBytes, video: config.limits.videoBytes, text: config.limits.textBytes },
    acceptedTypes: ACCEPTED_TYPES,
    rulesHash: ctx.rules.rulesHash,
    devMode: config.devMode,
  }));

  // ---- registrar -------------------------------------------------------------------------
  app.post('/v1/registrar/otp/start', async (req) => {
    const body = parse(OtpStartBody, req.body);
    return ctx.registrar.startOtp(body.phone, req.ip);
  });

  app.post('/v1/registrar/otp/verify', async (req) => {
    const body = parse(OtpVerifyBody, req.body);
    return ctx.registrar.verifyOtp(body.requestId, body.code, req.ip);
  });

  app.post('/v1/registrar/passkey/register/options', async (req) => {
    const body = parse(VerificationTokenBody, req.body);
    return ctx.registrar.registrationOptions(body.verificationToken, req.ip);
  });

  app.post('/v1/registrar/passkey/register/verify', async (req) => {
    const body = parse(RegisterVerifyBody, req.body);
    return ctx.registrar.registrationVerify(
      body.verificationToken,
      body.credential as RegistrationResponseJSON,
      body.walletPubKey,
      req.ip,
    );
  });

  app.post('/v1/registrar/passkey/login/options', async (req) => {
    parse(LoginOptionsBody, req.body);
    return ctx.registrar.loginOptions(req.ip);
  });

  app.post('/v1/registrar/passkey/login/verify', async (req) => {
    const body = parse(LoginVerifyBody, req.body);
    return ctx.registrar.loginVerify(body.credential as AuthenticationResponseJSON, req.ip);
  });

  // ---- encrypted key backup (ciphertext only) ---------------------------------------------
  app.put('/v1/backup', async (req) => {
    const address = bearerAddress(req);
    const body = parse(BackupBody, req.body);
    ctx.limiter.enforce(`backup:${address}`, 20, HOUR);
    ctx.db.backups.set(address, { address, ...body, updatedAtMs: ctx.now() });
    ctx.db.changed();
    return { ok: true };
  });

  app.get('/v1/backup', async (req) => {
    const address = bearerAddress(req);
    const b = ctx.db.backups.get(address);
    if (b === undefined) throw new ApiError('NOT_FOUND', 'no backup for this account');
    return { ciphertext: b.ciphertext, nonce: b.nonce, kdf: b.kdf, updatedAtMs: b.updatedAtMs };
  });

  // ---- media -----------------------------------------------------------------------------
  app.post(
    '/v1/media',
    {
      // reject unsigned uploads before reading a large body
      onRequest: async (req) => {
        parseSignedHeaders(req.headers);
      },
    },
    async (req, reply) => {
      const address = requireSigned(req);
      const mime = mimeOf(req);
      if (!(ACCEPTED_TYPES as readonly string[]).includes(mime)) {
        throw new ApiError('UNSUPPORTED_MEDIA_TYPE', 'unsupported Content-Type', { accepted: ACCEPTED_TYPES });
      }
      await requireRegistered(address, req);
      ctx.limiter.enforce(`upload:${address}`, config.rateLimits.uploadsPerAccountPerHour, HOUR);
      const raw = req.rawBody ?? Buffer.alloc(0);
      const meta = await ctx.media.upload(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength), mime as AcceptedMime, address);
      return reply.status(201).send({
        mediaRef: `srv:${meta.contentHash}`,
        contentHash: meta.contentHash,
        size: meta.size,
        mediaType: meta.mediaType,
        mime: meta.mime,
        moderation: { flagged: meta.moderation.flagged, score: meta.moderation.score, labels: meta.moderation.labels },
      });
    },
  );

  app.get<{ Params: { hash: string } }>('/v1/media/:hash', async (req, reply) => {
    const h = req.params.hash;
    if (!HASH_PARAM.test(h)) throw badRequest('hash must be 64 lowercase hex chars', 'hash');
    const etag = `"${h}"`;
    const found = await ctx.media.read(h);
    if (found === null) throw new ApiError('NOT_FOUND', 'media not found');
    reply
      .header('etag', etag)
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .header('cross-origin-resource-policy', 'cross-origin')
      .header('content-disposition', 'inline')
      .header('content-type', found.meta.mime === 'text/plain' ? 'text/plain; charset=utf-8' : found.meta.mime);
    if (req.headers['if-none-match'] === etag) return reply.status(304).send();
    return sendRange(req, reply, found.bytes);
  });

  app.get<{ Params: { hash: string } }>('/v1/media/:hash/meta', async (req) => {
    const h = req.params.hash;
    if (!HASH_PARAM.test(h)) throw badRequest('hash must be 64 lowercase hex chars', 'hash');
    const meta = ctx.media.getMeta(h);
    if (meta === undefined || meta.removed) throw new ApiError('NOT_FOUND', 'media not found');
    return mediaMetaView(meta);
  });

  // caption / poster / duration of a video: signed by its uploader, once, before a post uses the file
  app.put<{ Params: { hash: string } }>('/v1/media/:hash/meta', async (req) => {
    const address = requireSigned(req);
    const h = req.params.hash;
    if (!HASH_PARAM.test(h)) throw badRequest('hash must be 64 lowercase hex chars', 'hash');
    const body = parse(VideoMetaBody, req.body);
    ctx.limiter.enforce(`media-meta:${address}`, config.rateLimits.uploadsPerAccountPerHour, HOUR);
    const meta = await ctx.media.setVideoMeta(
      h,
      address,
      {
        ...(body.caption !== undefined ? { caption: body.caption } : {}),
        ...(body.durationMs !== undefined ? { durationMs: body.durationMs } : {}),
        ...(body.poster !== undefined ? { poster: new Uint8Array(Buffer.from(body.poster, 'base64')) } : {}),
        ...(body.sig !== undefined ? { sig: body.sig } : {}),
      },
      parseSignedHeaders(req.headers).pubKey,
    );
    return mediaMetaView(meta);
  });

  app.get<{ Params: { hash: string } }>('/v1/media/:hash/poster', async (req, reply) => {
    const h = req.params.hash;
    if (!HASH_PARAM.test(h)) throw badRequest('hash must be 64 lowercase hex chars', 'hash');
    const bytes = await ctx.media.readPoster(h);
    if (bytes === null) throw new ApiError('NOT_FOUND', 'poster not found');
    return reply
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .header('cross-origin-resource-policy', 'cross-origin')
      .header('content-disposition', 'inline')
      .header('content-type', 'image/jpeg')
      .send(Buffer.from(bytes));
  });


  // ---- moderation ------------------------------------------------------------------------
  app.get('/v1/moderation/rules', async () => ({
    version: ctx.rules.version,
    rulesHash: ctx.rules.rulesHash,
    text: ctx.rules.text,
  }));

  app.post('/v1/moderation/reports', async (req, reply) => {
    const address = requireSigned(req);
    const body = parse(ReportBody, req.body);
    ctx.limiter.enforce(`report:${address}`, config.rateLimits.reportsPerAccountPerHour, HOUR);
    await requireRegistered(address, req);
    const post = await withChain(() => ctx.chain.getPost(body.postId));
    if (post === null) throw new ApiError('NOT_FOUND', 'post not found');
    const details = body.details?.trim();
    ctx.db.addReport({
      id: randomUUID(),
      postId: body.postId,
      reason: body.reason,
      details: details === undefined || details === '' ? null : details,
      reporter: address,
      createdAtMs: ctx.now(),
    });
    return reply.status(202).send({ received: true });
  });

  app.get('/v1/moderation/cases', async (req) => {
    const q = parse(CasesQuery, req.query);
    const cases = await withChain(() => ctx.chain.listCases(q.status, q.limit ?? 20));
    const out = [];
    for (const c of cases) {
      const post = await withChain(() => ctx.chain.getPost(c.postId));
      const meta = post === null ? undefined : ctx.media.getMeta(post.contentHash);
      out.push({
        case: c,
        post,
        ai: meta === undefined ? null : { score: meta.moderation.score, labels: meta.moderation.labels },
      });
    }
    return { cases: out };
  });

  return app;
}
