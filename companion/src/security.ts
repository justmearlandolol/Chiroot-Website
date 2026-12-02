/**
 * Security helpers for the loopback-only control channel between the Chiroot
 * web frontend and this companion.
 *
 * Two controls protect the channel:
 *  1. Origin allowlist — browsers attach an Origin header to every fetch,
 *     and a malicious website cannot spoof it. Requests from origins outside
 *     the allowlist are rejected, so random web pages cannot drive the
 *     companion (defense against DNS-rebinding / CSRF-style attacks).
 *  2. Shared secret token — a random per-startup token that state updates
 *     must present in the X-Chiroot-RPC-Token header, so other local
 *     processes cannot use the channel by guessing a URL alone.
 */

import { createHash, randomBytes, timingSafeEqual } from 'crypto';

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** True when the Origin header value is permitted to use the channel. */
export function isOriginAllowed(origin: unknown, allowedOrigins: string[]): boolean {
  if (typeof origin !== 'string' || origin.length === 0 || origin.length > 2048) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  // Local development: the Chiroot site is served from a loopback origin.
  if (LOOPBACK_HOSTNAMES.has(host)) return true;
  return allowedOrigins.some((allowed) => allowed.toLowerCase() === origin.toLowerCase());
}

/**
 * Reject Host-header values that do not point at the loopback interface.
 * This blocks DNS-rebinding attacks where a malicious domain resolves to
 * 127.0.0.1 and tries to reach the channel through a rebinding hostname.
 */
export function isLoopbackHost(hostHeader: unknown): boolean {
  if (typeof hostHeader !== 'string' || hostHeader.length === 0) return false;
  let host = hostHeader.toLowerCase();
  // Strip the port and IPv6 brackets.
  if (host.startsWith('[')) {
    const end = host.indexOf(']');
    if (end === -1) return false;
    host = host.slice(1, end);
  } else {
    const colon = host.lastIndexOf(':');
    if (colon !== -1) host = host.slice(0, colon);
  }
  return LOOPBACK_HOSTNAMES.has(host);
}

/** Generate a fresh random shared token for this process. */
export function generateToken(): string {
  return randomBytes(32).toString('hex');
}

/** Constant-time comparison of the presented token against the expected one. */
export function safeTokenEqual(presented: unknown, expected: string): boolean {
  if (typeof presented !== 'string' || presented.length === 0) return false;
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

export interface CorsHeaders {
  'Access-Control-Allow-Origin': string;
  'Access-Control-Allow-Methods': string;
  'Access-Control-Allow-Headers': string;
  'Access-Control-Max-Age': string;
  Vary: string;
}

/** CORS headers permitting the given (already validated) origin. */
export function corsHeadersFor(origin: string): CorsHeaders {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Chiroot-RPC-Token',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}
