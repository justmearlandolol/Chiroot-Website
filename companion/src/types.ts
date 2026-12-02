/**
 * Shared types for the Chiroot Discord Rich Presence companion.
 *
 * The companion receives a playback snapshot from the Chiroot web frontend
 * over a loopback-only HTTP channel and translates it into a Discord
 * Rich Presence activity (type 2 = LISTENING).
 */

/** Playback state as reported by the Chiroot frontend. */
export interface PlaybackSnapshot {
  /** Song title. Absent/empty means there is nothing worth displaying. */
  title?: string | null;
  /** Artist name. */
  artist?: string | null;
  /** Album cover URL. Must be a publicly fetchable HTTPS URL for Discord. */
  cover?: string | null;
  /** Song duration in seconds (may be unknown). */
  duration?: number | null;
  /** Current playback position in seconds. */
  currentTime?: number | null;
  /** True while playback is actively running, false when paused/stopped. */
  isPlaying?: boolean;
}

/** Discord Rich Presence activity payload (subset used by Chiroot). */
export interface DiscordActivity {
  /** 2 = LISTENING */
  type: number;
  /** Current song title. */
  details?: string;
  /** Artist name. */
  state?: string;
  assets?: {
    large_image?: string;
    large_text?: string;
  };
  timestamps?: {
    /** Epoch milliseconds when playback of the current position began. */
    start?: number;
    /** Epoch milliseconds when the song is expected to end. */
    end?: number;
  };
}

/** Minimal contract of a Discord RPC transport (discord-rpc Client). */
export interface RpcTransport {
  login(options: { clientId: string }): Promise<void>;
  setActivity(activity: DiscordActivity): Promise<void>;
  clearActivity(): Promise<void>;
  destroy(): void;
  on(event: string, listener: (...args: unknown[]) => void): RpcTransport;
  off?(event: string, listener: (...args: unknown[]) => void): RpcTransport;
}

export interface Logger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}
