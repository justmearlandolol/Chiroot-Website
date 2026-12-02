/**
 * Runtime configuration for the companion, resolved from environment
 * variables with safe defaults. Nothing here is a secret: the shared
 * token used for the loopback channel is generated at startup, never
 * configured through the environment.
 */

export interface RpcConfig {
  /** Discord application (client) ID used for the RPC handshake. */
  clientId: string;
  /** TCP port the loopback HTTP channel listens on. */
  port: number;
  /** Bind address. Must stay on the loopback interface. */
  host: string;
  /** Extra origins (comma-separated env) added to the default allowlist. */
  allowedOrigins: string[];
  /** Public HTTPS URL used when a song has no usable cover art. */
  fallbackImage: string;
}

export const DEFAULT_CLIENT_ID = '1577483833044107404';
export const DEFAULT_PORT = 51841;
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_FALLBACK_IMAGE =
  'https://chiroot.my.id/assets/img/chiroot-cover.png';

/**
 * Origins allowed to talk to the loopback channel. Loopback dev origins
 * (http://localhost, http://127.0.0.1 on any port) are always permitted so
 * local development works; production origins must be listed explicitly.
 */
export const DEFAULT_ALLOWED_ORIGINS = [
  'https://chiroot.my.id',
  'https://www.chiroot.my.id',
  'https://chiroots.vercel.app',
];

function parsePort(raw: string | undefined): number {
  const n = Number.parseInt(String(raw || ''), 10);
  if (!Number.isInteger(n) || n < 0 || n > 65535) return DEFAULT_PORT;
  return n;
}

function parseOrigins(raw: string | undefined): string[] {
  return String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): RpcConfig {
  const allowedOrigins = DEFAULT_ALLOWED_ORIGINS.concat(parseOrigins(env.CHIROOT_RPC_ALLOWED_ORIGINS));
  return {
    clientId: String(env.CHIROOT_RPC_CLIENT_ID || '').trim() || DEFAULT_CLIENT_ID,
    port: parsePort(env.CHIROOT_RPC_PORT),
    host: String(env.CHIROOT_RPC_HOST || '').trim() || DEFAULT_HOST,
    allowedOrigins,
    fallbackImage:
      String(env.CHIROOT_RPC_FALLBACK_IMAGE || '').trim() || DEFAULT_FALLBACK_IMAGE,
  };
}
