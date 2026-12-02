# Chiroot Discord RPC Companion

Local companion application that mirrors the song playing in the Chiroot web
player to **Discord Rich Presence** (activity type `2` — LISTENING).

A normal browser cannot reach Discord's local RPC socket, so this process:

1. listens on a **loopback-only** HTTP channel (`127.0.0.1`) for playback
   snapshots pushed by the Chiroot frontend (`js/discord-rpc.js`),
2. authenticates the RPC handshake with the Chiroot application ID,
3. updates the Rich Presence activity (title, artist, album cover, elapsed /
   end timestamps),
4. clears the activity when playback stops or the companion shuts down,
5. retries in the background when Discord is closed — Chiroot keeps working
   normally when Discord is not installed or running.

## Run

```bash
cd companion
npm install
npm run build
npm start            # node dist/index.js
```

The companion prints the control-channel address and starts retrying the
Discord connection. Open Chiroot (`Main.html`) in your browser and play a
song — your Discord profile shows a **Listening to Chiroot** activity.

> **Hidup permanen:** companion ini dirancang untuk tetap berjalan selamanya
> setelah dinyalakan — ia tidak pernah mati sendiri, terus melakukan reconnect
> ke Discord, dan hanya berhenti bila dihentikan secara eksplisit. Satu-satunya
> langkah manual adalah memulainya. Agar mulai otomatis tiap boot/login, pasang
> autostart di bawah ini.

## Autostart (jalan otomatis tiap boot/login)

```bash
# macOS / Linux
bash scripts/install-autostart.sh          # pasang
bash scripts/install-autostart.sh --uninstall  # lepas

# Windows (PowerShell)
powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
powershell -ExecutionPolicy Bypass -File scripts\uninstall-autostart.ps1
```

- **Windows** — membuat Scheduled Task `ChirootDiscordRpc` (login + startup,
  restart otomatis, tanpa batas waktu eksekusi).
- **macOS** — launchd agent `com.chiroot.discord-rpc` di
  `~/Library/LaunchAgents` (`KeepAlive`).
- **Linux** — systemd unit user `chiroot-discord-rpc.service`
  (`Restart=always`, `enabled`).

Setelah terpasang, companion mulai sendiri saat perangkat menyala — tidak perlu
di-run manual lagi. Log companion di macOS ditulis ke `companion/chiroot-rpc.log`;
di Windows lihat lewat **Task Scheduler** atau terminal yang dijalankan manual.

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `CHIROOT_RPC_PORT` | `51841` | TCP port for the loopback control channel |
| `CHIROOT_RPC_HOST` | `127.0.0.1` | Bind address (keep it loopback) |
| `CHIROOT_RPC_CLIENT_ID` | `1577483833044107404` | Discord application ID for the RPC handshake |
| `CHIROOT_RPC_ALLOWED_ORIGINS` | — | Extra comma-separated origins allowed to talk to the channel |
| `CHIROOT_RPC_FALLBACK_IMAGE` | `https://chiroot.my.id/assets/img/chiroot-cover.png` | Artwork used when a song has no public cover URL |

The frontend port can be matched with `Main.html?rpcPort=<port>` or
`window.CHIROOT_RPC_PORT` if you change the default.

## Security model

The control channel is deliberately locked down:

- **Loopback only** — the server binds `127.0.0.1`, never `0.0.0.0`.
- **Origin allowlist** — requests must come from an allowlisted origin
  (`https://chiroot.my.id`, `https://www.chiroot.my.id`,
  `https://chiroots.vercel.app`, plus loopback dev origins). A malicious web
  page cannot drive the companion because browsers cannot spoof `Origin`.
- **Host header check** — requests whose `Host` does not point at the
  loopback interface are rejected (DNS-rebinding defense).
- **Shared token** — a random per-startup token is issued via
  `GET /api/token` and must be presented as `X-Chiroot-RPC-Token` on
  `POST /api/state`. The token is never a secret against local processes;
  it prevents accidental drive-by use from other local pages.

## API

| Endpoint | Auth | Purpose |
|---|---|---|
| `GET /api/health` | origin | Discovery probe (`{ ok, service, clientId }`) |
| `GET /api/token` | origin | Issue the per-startup shared token |
| `POST /api/state` | origin + token | `{ activity }` to set, `{ activity: null }` to clear |

## Tests

```bash
npm test    # builds with tsc, then runs node:test suites
```

The suites cover the activity mapping, timestamp math, pause/resume/stop
behavior, cover URL handling, the RPC handshake/reconnect logic (with a
mocked transport), and the loopback channel security controls.
