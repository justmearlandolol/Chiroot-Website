# Discord Rich Presence (Listening)

Chiroot can mirror the currently playing song to your Discord profile as a
**Listening** activity. This document describes the architecture, the manual
Discord Developer Portal steps, and troubleshooting.

## How it works

```
┌─────────────────────┐   localhost HTTP    ┌──────────────────────────┐   Discord IPC   ┌────────────────┐
│ Chiroot frontend    │ ──────────────────► │ Local companion          │ ───────────────► │ Discord desktop │
│ (Main.html player)  │  127.0.0.1:51841    │ (companion/, TypeScript) │  RPC handshake   │ (desktop app)  │
│ js/discord-rpc.js   │  shared token +     │  → type 2 LISTENING      │  with App ID     │                 │
│                     │  Origin check       │  activity / clear        │                  │                 │
└─────────────────────┘                     └──────────────────────────┘                  └────────────────┘
```

- **Frontend** (`js/discord-rpc.js`, loaded by `Main.html`) observes the
  existing player state (no duplicated playback logic) and pushes a
  playback snapshot over a loopback HTTP channel. It is a complete no-op
  when the companion is not running.
- **Companion** (`companion/`) is a small TypeScript/Node application that
  owns the Discord RPC connection: handshake with the Chiroot application
  ID, `setActivity` / `clearActivity`, reconnection with backoff, and
  graceful shutdown. See [companion/README.md](../companion/README.md).

## Rich Presence fields

| Field | Source |
|---|---|
| `type` | `2` (LISTENING) |
| `details` | song title |
| `state` | artist name |
| `assets.large_image` | album cover (public HTTPS URL) or Chiroot fallback art |
| `assets.large_text` | `"<title> — <artist>"` |
| `timestamps.start` | `now − currentTime` (Discord shows elapsed time) |
| `timestamps.end` | `start + duration` |

**Pause strategy:** Discord derives the elapsed timer from `timestamps.start`
and there is no native pause flag. While paused, the companion sends the
activity **without timestamps**, so the timer never runs on its own; on
resume, `timestamps.start` is recalculated from the current playback
position, so the elapsed display jumps to the correct place. When playback
stops or the page closes, the activity is cleared.

**Artwork:** Discord fetches `large_image` from its own servers, so only
public HTTPS URLs are used. Song covers stored in the public Supabase
buckets (`chiroot-shared` / `chiroot-crate`) are used directly. Blob/data
URLs and loopback images fall back to
`https://chiroot.my.id/assets/img/chiroot-cover.png`.

## Updates

The presence is pushed when a song starts/changes, on pause/resume, on
skip, on seek (debounced ~1.2 s), when playback ends, when the crate is
emptied, and cleared when the page is hidden/closed or the account is
switched. A 15 s heartbeat re-syncs the elapsed timer while playing. The
easter-egg Secret Track is never mirrored to Discord.

## Manual setup in the Discord Developer Portal

The portal configuration is done manually (not by this repository):

1. Open the **Chiroot** application
   (ID `1577483833044107404`) in the Discord Developer Portal.
2. Go to **Rich Presence → Art Assets** and upload a `large_image` fallback
   (optional — the companion sends public cover URLs directly, but a
   portal-hosted asset is a good safety net).
3. Make sure **Rich Presence** is enabled for the application.
4. No OAuth2 permissions or secrets are needed — the RPC handshake only
   requires the public application ID. The Discord public key is not used.

## Running the companion

```bash
cd companion
npm install
npm run build
npm start
```

Then open Chiroot and play a song. If Discord is not running, the companion
logs retry attempts and Chiroot behaves exactly as before.

### Permanent / automatic startup

The companion is a long-lived daemon: once started it never exits on its own,
keeps reconnecting to Discord, and only stops when you stop it explicitly.
The only manual step is starting it — to remove that step, install autostart:

```bash
# macOS / Linux
bash scripts/install-autostart.sh
# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
```

This registers the companion to start at login/boot (Scheduled Task on Windows,
launchd on macOS, systemd user unit on Linux). Uninstall with
`--uninstall` / `uninstall-autostart.ps1`. Detail:
[companion/README.md](../companion/README.md#autostart-jalan-otomatis-tiap-bootlogin).

## Troubleshooting

- **No activity appears:** make sure the companion is running
  (`curl http://127.0.0.1:51841/api/health`), that Discord desktop is
  running and logged in, and that Rich Presence is enabled in the portal.
- **"Discord RPC login failed: Could not connect" repeating:** Discord
  desktop is not running (or not fully started). This is expected — the
  companion keeps retrying with backoff and connects automatically the
  moment Discord is opened. No need to restart the companion.
- **Companion cannot connect:** the log shows `Discord RPC login failed`
  while Discord is closed; this is expected and retries automatically.
  Internal library errors from the IPC transport are reported once in a
  clear message and suppressed afterwards, so the log stays readable.
- **Cover art missing:** the song's cover must be a public HTTPS URL.
  Private/local covers fall back to the Chiroot app asset.
- **Wrong port:** set `CHIROOT_RPC_PORT` on the companion and open Chiroot
  with `?rpcPort=<port>` (or set `window.CHIROOT_RPC_PORT`).
