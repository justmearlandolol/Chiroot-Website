/**
 * Pure translation of a playback snapshot into a Discord Rich Presence
 * activity. Kept side-effect free so it can be unit tested without any
 * Discord or network dependency.
 */

import type { DiscordActivity, PlaybackSnapshot } from './types';

export const DISCORD_ACTIVITY_TYPE_LISTENING = 2;
export const MAX_TEXT_LENGTH = 128;

/** Trim and clamp free-form text to Discord's field limits. */
export function cleanText(value: unknown, maxLength: number = MAX_TEXT_LENGTH): string {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Discord fetches large_image URLs from its own servers, so only public
 * HTTPS URLs are usable. Loopback and private-network hosts are rejected
 * (Discord could never fetch them anyway) and fall back to the app asset.
 */
export function isPublicHttpsImageUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  if (host === 'localhost' || host === '::1' || host.endsWith('.local')) return false;
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const parts = ipv4.slice(1, 5).map(Number);
    if (parts.some((p) => p > 255)) return false;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 169 && b === 254) return false;
  }
  return true;
}

/**
 * Resolve the album artwork for the activity. Uses the song cover when it is
 * a publicly fetchable HTTPS URL, otherwise the configured fallback asset.
 */
export function resolveLargeImage(cover: unknown, fallbackImage: string): string {
  if (isPublicHttpsImageUrl(cover)) return cover;
  return fallbackImage;
}

/**
 * Build the Rich Presence activity for a snapshot.
 *
 * - type 2 (LISTENING), details = title, state = artist.
 * - large_image = album cover (or fallback), large_text = "title — artist".
 * - timestamps are only sent while playback is active: Discord derives the
 *   elapsed timer from `start`, and pausing must not let the timer keep
 *   running, so paused/stopped snapshots omit timestamps entirely.
 *
 * Returns null when there is no title to display.
 */
export function buildActivity(
  snapshot: PlaybackSnapshot,
  fallbackImage: string,
  now: number = Date.now(),
): DiscordActivity | null {
  if (!snapshot || typeof snapshot !== 'object') return null;
  const title = cleanText(snapshot.title);
  if (!title) return null;

  const artist = cleanText(snapshot.artist);
  const largeImage = resolveLargeImage(snapshot.cover, fallbackImage);

  const activity: DiscordActivity = {
    type: DISCORD_ACTIVITY_TYPE_LISTENING,
    details: title,
    assets: {
      large_image: largeImage,
      large_text: cleanText(artist ? `${title} — ${artist}` : title),
    },
  };
  if (artist) activity.state = artist;

  const duration = Number(snapshot.duration);
  const currentTime = Number(snapshot.currentTime);
  if (
    snapshot.isPlaying === true &&
    Number.isFinite(duration) &&
    duration > 0 &&
    Number.isFinite(currentTime) &&
    currentTime >= 0
  ) {
    const start = now - Math.round(currentTime * 1000);
    activity.timestamps = {
      start,
      end: start + Math.round(duration * 1000),
    };
  }
  return activity;
}
