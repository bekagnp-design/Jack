// JSON-RPC over HTTP (POST /rpc) and WebSocket (/ws) for the app, explorer and server.
// Security: body size cap, JSON only, per-IP token-bucket rate limit (HTTP and WS share it),
// per-IP and total WS connection caps, per-connection WS message rate, slow-consumer cutoff,
// CORS allowlist ('*' only for dev), Origin check on WS upgrades, server timeouts, no
// internals in error messages. The client IP is the socket address (X-Forwarded-For is not
// trusted; put a reverse proxy with its own limits in front in production).
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { RPC_ERRORS, type RpcHandler } from '@ste/core';
import { KeyedRateLimiter, silentLogger, TokenBucket, type Logger } from './util.js';

export interface RpcServerOptions {
  handler: RpcHandler;
  host: string;
  port: number;
  corsOrigins: string[];
  maxBodyBytes?: number;
  ratePerSec?: number;
  rateBurst?: number;
  maxWsConnections?: number;
  maxWsPerIp?: number;
  /** max WS messages per second per connection (default 20, burst 100) */
  wsMsgsPerSec?: number;
  /** GET /health body */
  health?: () => Record<string, unknown>;
  log?: Logger;
}

export interface RpcServer {
  readonly port: number;
  close(): Promise<void>;
}

const WS_MAX_BUFFERED = 4 * 1024 * 1024;

function rpcError(code: number, message: string, id: string | number | null = null): string {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } });
}

export async function startRpcServer(opts: RpcServerOptions): Promise<RpcServer> {
  const log = opts.log ?? silentLogger;
  const maxBody = opts.maxBodyBytes ?? 64 * 1024;
  const limiter = new KeyedRateLimiter(opts.ratePerSec ?? 50, opts.rateBurst ?? 200);
  const maxWs = opts.maxWsConnections ?? 256;
  const maxWsPerIp = opts.maxWsPerIp ?? 32;
  const wsRate = opts.wsMsgsPerSec ?? 20;
  const anyOrigin = opts.corsOrigins.includes('*');
  const wsPerIp = new Map<string, number>();
  const sockets = new Set<WebSocket>();

  function allowedOrigin(origin: string | undefined): string | null {
    if (anyOrigin) return '*';
    if (origin && opts.corsOrigins.includes(origin)) return origin;
    return null;
  }

  function baseHeaders(req: IncomingMessage): Record<string, string> {
    const h: Record<string, string> = {
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    };
    const o = allowedOrigin(req.headers.origin);
    if (o) {
      h['access-control-allow-origin'] = o;
      h['access-control-allow-methods'] = 'POST, GET, OPTIONS';
      h['access-control-allow-headers'] = 'content-type';
      h['access-control-max-age'] = '600';
      if (o !== '*') h.vary = 'Origin';
    }
    return h;
  }

  function send(res: ServerResponse, req: IncomingMessage, status: number, body: string, extra: Record<string, string> = {}): void {
    res.writeHead(status, { ...baseHeaders(req), 'content-type': 'application/json; charset=utf-8', ...extra });
    res.end(body);
  }

  function ipOf(req: IncomingMessage): string {
    return req.socket.remoteAddress ?? 'unknown';
  }

  async function onRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = (req.url ?? '/').split('?')[0];
    if (req.method === 'OPTIONS') {
      res.writeHead(204, baseHeaders(req));
      res.end();
      return;
    }
    if (req.method === 'GET' && url === '/health') {
      send(res, req, 200, JSON.stringify({ ok: true, ...(opts.health?.() ?? {}) }));
      return;
    }
    if (url !== '/rpc') {
      send(res, req, 404, JSON.stringify({ error: 'not found' }));
      return;
    }
    if (req.method !== 'POST') {
      send(res, req, 405, rpcError(RPC_ERRORS.INVALID_REQUEST, 'use POST'), { allow: 'POST, OPTIONS' });
      return;
    }
    const ip = ipOf(req);
    if (!limiter.take(ip)) {
      send(res, req, 429, rpcError(RPC_ERRORS.RATE_LIMITED, 'rate limited'), { 'retry-after': String(limiter.retryAfterSec(ip)) });
      req.resume();
      return;
    }
    const ct = String(req.headers['content-type'] ?? '');
    if (!/^application\/json\b/i.test(ct)) {
      send(res, req, 415, rpcError(RPC_ERRORS.INVALID_REQUEST, 'content-type must be application/json'));
      req.resume();
      return;
    }
    const declared = Number(req.headers['content-length'] ?? '0');
    if (Number.isFinite(declared) && declared > maxBody) {
      send(res, req, 413, rpcError(RPC_ERRORS.INVALID_REQUEST, `body larger than ${maxBody} bytes`), { connection: 'close' });
      req.destroy();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    let tooBig = false;
    await new Promise<void>((resolve) => {
      req.on('data', (c: Buffer) => {
        size += c.length;
        if (size > maxBody) {
          tooBig = true;
          req.destroy();
          resolve();
          return;
        }
        chunks.push(c);
      });
      req.on('end', () => resolve());
      req.on('error', () => resolve());
      req.on('close', () => resolve());
    });
    if (tooBig) {
      if (!res.headersSent) send(res, req, 413, rpcError(RPC_ERRORS.INVALID_REQUEST, `body larger than ${maxBody} bytes`), { connection: 'close' });
      return;
    }
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      send(res, req, 200, rpcError(RPC_ERRORS.PARSE_ERROR, 'parse error'));
      return;
    }
    try {
      const out = await opts.handler.handle(body);
      if (out === null) {
        res.writeHead(204, baseHeaders(req));
        res.end();
      } else send(res, req, 200, JSON.stringify(out));
    } catch (e) {
      log.error('rpc handler crashed', { error: String(e) });
      send(res, req, 500, rpcError(RPC_ERRORS.INTERNAL, 'internal error'));
    }
  }

  const server: Server = createServer((req, res) => {
    onRequest(req, res).catch((e: unknown) => {
      log.error('http request failed', { error: String(e) });
      try {
        if (!res.headersSent) send(res, req, 500, rpcError(RPC_ERRORS.INTERNAL, 'internal error'));
        else res.end();
      } catch {
        /* socket gone */
      }
    });
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
  server.maxHeadersCount = 50;

  const wss = new WebSocketServer({ noServer: true, maxPayload: maxBody, perMessageDeflate: false });

  server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = (req.url ?? '/').split('?')[0];
    const ip = ipOf(req);
    const reject = (status: number, text: string) => {
      socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      socket.destroy();
    };
    if (url !== '/ws') return reject(404, 'Not Found');
    if (!anyOrigin && req.headers.origin !== undefined && !opts.corsOrigins.includes(req.headers.origin)) return reject(403, 'Forbidden');
    if (sockets.size >= maxWs || (wsPerIp.get(ip) ?? 0) >= maxWsPerIp) return reject(429, 'Too Many Requests');
    if (!limiter.take(ip)) return reject(429, 'Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => onWs(ws, ip));
  });

  function onWs(ws: WebSocket, ip: string): void {
    sockets.add(ws);
    wsPerIp.set(ip, (wsPerIp.get(ip) ?? 0) + 1);
    const bucket = new TokenBucket(wsRate, wsRate * 5);
    let alive = true;
    const sendText = (text: string) => {
      if (ws.readyState !== ws.OPEN) return;
      if (ws.bufferedAmount > WS_MAX_BUFFERED) {
        ws.close(1008, 'slow consumer');
        return;
      }
      ws.send(text);
    };
    const session = opts.handler.openSession((n) => sendText(JSON.stringify(n)));
    ws.on('pong', () => {
      alive = true;
    });
    const ping = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      try {
        ws.ping();
      } catch {
        /* closed */
      }
    }, 30_000);
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        sendText(rpcError(RPC_ERRORS.INVALID_REQUEST, 'text frames only'));
        return;
      }
      if (!bucket.take() || !limiter.take(ip)) {
        sendText(rpcError(RPC_ERRORS.RATE_LIMITED, 'rate limited'));
        return;
      }
      let body: unknown;
      try {
        body = JSON.parse((Array.isArray(data) ? Buffer.concat(data) : Buffer.from(data as ArrayBuffer)).toString('utf8'));
      } catch {
        sendText(rpcError(RPC_ERRORS.PARSE_ERROR, 'parse error'));
        return;
      }
      session
        .handle(body)
        .then((out) => {
          if (out !== null) sendText(JSON.stringify(out));
        })
        .catch((e: unknown) => {
          log.error('ws rpc handler crashed', { error: String(e) });
          sendText(rpcError(RPC_ERRORS.INTERNAL, 'internal error'));
        });
    });
    ws.on('close', () => {
      clearInterval(ping);
      session.close();
      sockets.delete(ws);
      const n = (wsPerIp.get(ip) ?? 1) - 1;
      if (n <= 0) wsPerIp.delete(ip);
      else wsPerIp.set(ip, n);
    });
    ws.on('error', () => {
      /* close follows */
    });
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host, () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : opts.port;
  log.info('rpc listening', { http: `http://${opts.host}:${port}/rpc`, ws: `ws://${opts.host}:${port}/ws` });

  return {
    port,
    close: async () => {
      for (const ws of sockets) ws.terminate();
      wss.close();
      server.closeAllConnections?.();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
