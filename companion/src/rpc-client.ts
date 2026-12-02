/**
 * Discord RPC client wrapper.
 *
 * Owns the lifecycle of the Discord IPC connection:
 * - logs in with the Chiroot application ID (the RPC handshake),
 * - applies the latest activity whenever the connection is up,
 * - reconnects with exponential backoff when Discord is closed, crashes or
 *   the IPC socket disappears,
 * - never lets connection failures crash the process: a missing Discord
 *   client simply means the activity stays cleared until it comes back.
 */

import type { DiscordActivity, Logger, RpcTransport } from './types';

export interface DiscordRpcClientOptions {
  clientId: string;
  /** Factory creating the transport; injected so tests can mock Discord. */
  createTransport: () => RpcTransport;
  logger?: Logger;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
}

interface AttachedListeners {
  onReady: () => void;
  onDisconnected: () => void;
  onError: (err: unknown) => void;
}

export class DiscordRpcClient {
  private readonly clientId: string;
  private readonly createTransport: () => RpcTransport;
  private readonly logger: Logger;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;

  private transport: RpcTransport | null = null;
  private listeners: AttachedListeners | null = null;
  private connected = false;
  private stopped = false;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  /** Last activity requested, re-applied after a reconnect. */
  private lastActivity: DiscordActivity | null = null;

  constructor(options: DiscordRpcClientOptions) {
    this.clientId = options.clientId;
    this.createTransport = options.createTransport;
    this.logger = options.logger ?? {
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    };
    this.reconnectBaseMs = options.reconnectBaseMs ?? 2000;
    this.reconnectMaxMs = options.reconnectMaxMs ?? 30000;
  }

  isConnected(): boolean {
    return this.connected;
  }

  /** Start the connection loop. Resolves immediately; failures retry in background. */
  start(): void {
    if (this.stopped) return;
    this.connect();
  }

  private connect(): void {
    if (this.stopped) return;
    // A reconnect always replaces the previous (dead) transport.
    if (this.transport) this.destroyTransport(this.transport);
    let transport: RpcTransport;
    try {
      transport = this.createTransport();
    } catch (err) {
      this.logger.warn(`Discord transport unavailable: ${describeError(err)}`);
      this.scheduleReconnect();
      return;
    }
    this.transport = transport;
    transport
      .login({ clientId: this.clientId })
      .then(() => {
        if (this.stopped || this.transport !== transport) return;
        this.reconnectAttempts = 0;
        this.attach(transport);
      })
      .catch((err: unknown) => {
        if (this.stopped) return;
        // Discord not running / IPC socket missing: expected, keep trying.
        this.logger.warn(`Discord RPC login failed: ${describeError(err)}`);
        this.detach(transport);
        this.destroyTransport(transport);
        this.scheduleReconnect();
      });
  }

  private attach(transport: RpcTransport): void {
    const onReady = () => {
      if (this.transport !== transport) return;
      this.connected = true;
      this.reconnectAttempts = 0;
      this.logger.info('Discord RPC connected');
      if (this.lastActivity) {
        void this.applyActivity(this.lastActivity).catch((err: unknown) =>
          this.logger.warn(`Re-apply activity failed: ${describeError(err)}`),
        );
      }
    };
    const onDisconnected = () => {
      if (this.transport !== transport) return;
      this.connected = false;
      this.logger.warn('Discord RPC disconnected');
      this.scheduleReconnect();
    };
    const onError = (err: unknown) => {
      if (this.transport !== transport) return;
      this.logger.warn(`Discord RPC error: ${describeError(err)}`);
      // A transport-level error usually means the socket is gone; force a
      // fresh connection instead of waiting for a possibly silent close.
      this.connected = false;
      this.detach(transport);
      this.destroyTransport(transport);
      this.scheduleReconnect();
    };
    transport.on('ready', onReady);
    transport.on('disconnected', onDisconnected);
    transport.on('error', onError);
    this.listeners = { onReady, onDisconnected, onError };
  }

  private detach(transport: RpcTransport): void {
    if (!this.listeners) return;
    const { onReady, onDisconnected, onError } = this.listeners;
    try {
      if (typeof transport.off === 'function') {
        transport.off('ready', onReady);
        transport.off('disconnected', onDisconnected);
        transport.off('error', onError);
      }
    } catch {
      // ignore — best effort listener cleanup
    }
    this.listeners = null;
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    const delay = Math.min(
      this.reconnectBaseMs * 2 ** this.reconnectAttempts,
      this.reconnectMaxMs,
    );
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
    // Do not keep the process alive purely for reconnect attempts.
    if (typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref();
  }

  /** Update the Rich Presence activity. No-op until Discord is connected. */
  async setActivity(activity: DiscordActivity): Promise<void> {
    this.lastActivity = activity;
    if (!this.connected || !this.transport) return;
    await this.applyActivity(activity);
  }

  private async applyActivity(activity: DiscordActivity): Promise<void> {
    if (!this.transport) return;
    try {
      await this.transport.setActivity(activity);
    } catch (err) {
      this.logger.warn(`setActivity failed: ${describeError(err)}`);
    }
  }

  /** Clear the activity (playback stopped / companion shutting down). */
  async clearActivity(): Promise<void> {
    this.lastActivity = null;
    if (!this.connected || !this.transport) return;
    try {
      await this.transport.clearActivity();
    } catch (err) {
      this.logger.warn(`clearActivity failed: ${describeError(err)}`);
    }
  }

  private destroyTransport(transport: RpcTransport): void {
    this.detach(transport);
    try {
      transport.destroy();
    } catch {
      // ignore
    }
    if (this.transport === transport) this.transport = null;
  }

  /** Stop reconnecting, clear the activity and release the transport. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.connected = false;
    const transport = this.transport;
    this.transport = null;
    this.listeners = null;
    if (transport) {
      try {
        await transport.clearActivity();
      } catch {
        // ignore — best effort on shutdown
      }
      try {
        transport.destroy();
      } catch {
        // ignore
      }
    }
  }
}

function describeError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/**
 * discord-rpc's IPC transport can leave an internal unhandled rejection
 * (a TypeError from writing to a null socket) when the Discord client is
 * not running. The library already reports the real problem through the
 * login-failure warning, so this internal noise is expected and should be
 * suppressed instead of spamming the log on every reconnect attempt.
 */
export function isKnownDiscordIpcNoise(reason: unknown): boolean {
  if (!(reason instanceof TypeError)) return false;
  const message = reason.message || '';
  return /reading 'write'|Cannot read properties of null|socket|ipc/i.test(message);
}
