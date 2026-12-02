/**
 * Chiroot Discord Rich Presence companion.
 *
 * Runs locally next to the Chiroot web app:
 *  1. listens on a loopback-only HTTP channel for playback snapshots from
 *     the Chiroot frontend,
 *  2. mirrors the current song to the Discord desktop client through the
 *     Discord RPC IPC interface (type 2 = LISTENING).
 *
 * The process is designed to be bulletproof: if Discord is not installed or
 * not running it keeps retrying in the background and Chiroot keeps working
 * exactly as before.
 */

import * as discordRpc from 'discord-rpc';

import { loadConfig } from './config';
import { DiscordRpcClient, isKnownDiscordIpcNoise } from './rpc-client';
import { createSharedToken, startRpcServer } from './server';
import type { Logger, RpcTransport } from './types';

const logger: Logger = {
  info: (message) => console.log(`[chiroot-rpc] ${message}`),
  warn: (message) => console.warn(`[chiroot-rpc] ${message}`),
  error: (message) => console.error(`[chiroot-rpc] ${message}`),
};

async function main(): Promise<void> {
  const config = loadConfig();
  const token = createSharedToken();

  const rpc = new DiscordRpcClient({
    clientId: config.clientId,
    createTransport: () =>
      new discordRpc.Client({ transport: 'ipc' }) as unknown as RpcTransport,
    logger,
  });

  const handle = await startRpcServer(
    {
      config,
      token,
      onActivity: (activity) => {
        if (activity) {
          void rpc.setActivity(activity);
        } else {
          void rpc.clearActivity();
        }
      },
      logger,
    },
    config.port,
    config.host,
  );

  logger.info(`Control channel listening on http://${config.host}:${handle.port}`);
  logger.info(`Discord application ID: ${config.clientId}`);
  rpc.start();

  let shuttingDown = false;
  const shutdown = (signal: string): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received, shutting down…`);
    void (async () => {
      try {
        // Clear the activity so Discord does not keep showing a stale song.
        await rpc.clearActivity();
      } finally {
        await rpc.stop();
        await handle.close();
        process.exit(0);
      }
    })();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  // Never crash the companion on an unexpected async failure. The discord-rpc
  // library can emit an internal unhandled rejection while Discord is not
  // running; it is expected (the login-failure warning already covers it), so
  // report it once instead of spamming the log on every retry.
  let ipcNoiseReported = false;
  process.on('unhandledRejection', (reason) => {
    if (isKnownDiscordIpcNoise(reason)) {
      if (!ipcNoiseReported) {
        ipcNoiseReported = true;
        logger.warn('Discord belum terhubung — companion terus mencoba menyambung ulang (internal IPC error diabaikan).');
      }
      return;
    }
    logger.error(`unhandled rejection: ${String(reason)}`);
  });
  process.on('uncaughtException', (err) => {
    logger.error(`uncaught exception: ${err.message}`);
  });
}

main().catch((err) => {
  logger.error(`fatal startup error: ${(err as Error).message}`);
  process.exit(1);
});
