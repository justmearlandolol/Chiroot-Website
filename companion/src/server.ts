/**
 * Loopback-only HTTP control channel.
 *
 * The Chiroot web frontend discovers the companion via GET /api/health,
 * obtains a per-startup shared token via GET /api/token, and pushes
 * playback snapshots (or a clear signal) via POST /api/state.
 *
 * Every request is guarded:
 * - Origin header must be on the allowlist (blocks cross-site web pages),
 * - Host header must point at the loopback interface (blocks DNS rebinding),
 * - state updates must carry the shared token in X-Chiroot-RPC-Token.
 */

import * as http from 'http';

import {
  corsHeadersFor,
  generateToken,
  isLoopbackHost,
  isOriginAllowed,
  safeTokenEqual,
} from './security';
import type { DiscordActivity, Logger } from './types';
import type { RpcConfig } from './config';

const MAX_BODY_BYTES = 64 * 1024;

export interface RpcServerDeps {
  config: RpcConfig;
  /** Shared token issued to the frontend at startup. */
  token: string;
  /** Applies an activity payload, or clears it when null. */
  onActivity: (activity: DiscordActivity | null) => void;
  logger?: Logger;
}

export interface RpcServerHandle {
  server: http.Server;
  port: number;
  close(): Promise<void>;
}

function jsonResponse(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    ...headers,
  });
  res.end(payload);
}

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Create (but do not start) the HTTP server. */
export function createRpcServer(deps: RpcServerDeps): http.Server {
  const { config, token, onActivity, logger } = deps;
  const log = logger ?? {
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
  };

  return http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const hostHeader = req.headers.host;

    // DNS-rebinding guard: the Host header must be a loopback address.
    if (!isLoopbackHost(hostHeader)) {
      jsonResponse(res, 403, { ok: false, error: 'forbidden host' });
      return;
    }

    const originAllowed = isOriginAllowed(origin, config.allowedOrigins);
    const cors = originAllowed && typeof origin === 'string' ? corsHeadersFor(origin) : {};

    if (req.method === 'OPTIONS') {
      // Preflight for cross-origin fetches from the Chiroot site.
      if (!originAllowed) {
        jsonResponse(res, 403, { ok: false, error: 'forbidden origin' });
        return;
      }
      res.writeHead(204, cors);
      res.end();
      return;
    }

    if (!originAllowed) {
      // No CORS headers: a browser on a disallowed origin cannot read the
      // response, and the server still refuses to act on the request.
      jsonResponse(res, 403, { ok: false, error: 'forbidden origin' });
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url || '/', `http://${hostHeader || '127.0.0.1'}`);
    } catch {
      jsonResponse(res, 400, { ok: false, error: 'bad request url' }, cors);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      jsonResponse(
        res,
        200,
        { ok: true, service: 'chiroot-discord-rpc', clientId: config.clientId },
        cors,
      );
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/token') {
      jsonResponse(res, 200, { token }, cors);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/state') {
      const presented = req.headers['x-chiroot-rpc-token'];
      if (!safeTokenEqual(presented, token)) {
        jsonResponse(res, 401, { ok: false, error: 'invalid token' }, cors);
        return;
      }
      let activity: DiscordActivity | null = null;
      try {
        const text = await readBody(req);
        if (text.trim()) {
          const parsed: unknown = JSON.parse(text);
          if (parsed && typeof parsed === 'object' && 'activity' in parsed) {
            const value = (parsed as { activity?: unknown }).activity;
            if (value === null) {
              activity = null;
            } else if (value && typeof value === 'object') {
              activity = value as DiscordActivity;
            } else {
              throw new Error('invalid activity payload');
            }
          } else {
            throw new Error('invalid activity payload');
          }
        }
      } catch (err) {
        log.warn(`invalid state payload: ${(err as Error).message}`);
        jsonResponse(res, 400, { ok: false, error: 'invalid payload' }, cors);
        return;
      }
      try {
        onActivity(activity);
      } catch (err) {
        log.error(`onActivity failed: ${(err as Error).message}`);
        jsonResponse(res, 500, { ok: false, error: 'internal error' }, cors);
        return;
      }
      jsonResponse(res, 200, { ok: true, activity: activity ? 'set' : 'cleared' }, cors);
      return;
    }

    jsonResponse(res, 404, { ok: false, error: 'not found' }, cors);
  });
}

/** Start the server on the configured loopback address. */
export function startRpcServer(
  deps: RpcServerDeps,
  port: number = deps.config.port,
  host: string = deps.config.host,
): Promise<RpcServerHandle> {
  const server = createRpcServer(deps);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const address = server.address();
      const actualPort =
        typeof address === 'object' && address !== null ? address.port : port;
      resolve({
        server,
        port: actualPort,
        close: () =>
          new Promise<void>((resolveClose, rejectClose) => {
            server.close((err) => (err ? rejectClose(err) : resolveClose()));
          }),
      });
    });
  });
}

/** Convenience for tests/tools: create a fresh token. */
export function createSharedToken(): string {
  return generateToken();
}
