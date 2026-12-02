#!/usr/bin/env bash
# install-autostart.sh — macOS & Linux
# Memasang Chiroot Discord RPC companion agar berjalan otomatis saat login/boot:
#   - macOS:    launchd agent di ~/Library/LaunchAgents
#   - Linux:    systemd --user unit di ~/.config/systemd/user
# Companion dirancang hidup permanen; script ini hanya membuatnya mulai sendiri.
#
# Pasang:   bash scripts/install-autostart.sh
# Lepas:    bash scripts/install-autostart.sh --uninstall

set -euo pipefail

COMMAND="${1:-install}"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPANION_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
INDEX_JS="$COMPANION_DIR/dist/index.js"
TASK_NAME="com.chiroot.discord-rpc"

if [[ ! -f "$INDEX_JS" ]]; then
  echo "[chiroot-rpc] ERROR: $INDEX_JS tidak ditemukan. Jalankan 'npm run build' di folder companion dulu." >&2
  exit 1
fi

NODE_BIN="$(command -v node || true)"
if [[ -z "$NODE_BIN" ]]; then
  echo "[chiroot-rpc] ERROR: Node.js tidak ditemukan di PATH." >&2
  exit 1
fi

uninstall() {
  if [[ "$(uname)" == "Darwin" ]]; then
    launchctl unload "$HOME/Library/LaunchAgents/$TASK_NAME.plist" 2>/dev/null || true
    rm -f "$HOME/Library/LaunchAgents/$TASK_NAME.plist"
    echo "[chiroot-rpc] LaunchAgent $TASK_NAME dilepas."
  else
    systemctl --user disable --now chiroot-discord-rpc.service 2>/dev/null || true
    rm -f "$HOME/.config/systemd/user/chiroot-discord-rpc.service"
    systemctl --user daemon-reload 2>/dev/null || true
    echo "[chiroot-rpc] systemd unit chiroot-discord-rpc dilepas."
  fi
}

if [[ "$COMMAND" == "--uninstall" || "$COMMAND" == "uninstall" ]]; then
  uninstall
  exit 0
fi

if [[ "$(uname)" == "Darwin" ]]; then
  PLIST_DIR="$HOME/Library/LaunchAgents"
  PLIST="$PLIST_DIR/$TASK_NAME.plist"
  mkdir -p "$PLIST_DIR"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>$TASK_NAME</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE_BIN</string>
    <string>$INDEX_JS</string>
  </array>
  <key>WorkingDirectory</key>
  <string>$COMPANION_DIR</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>$COMPANION_DIR/chiroot-rpc.log</string>
  <key>StandardErrorPath</key>
  <string>$COMPANION_DIR/chiroot-rpc.log</string>
</dict>
</plist>
EOF
  launchctl unload "$PLIST" 2>/dev/null || true
  launchctl load "$PLIST"
  echo "[chiroot-rpc] Autostart terpasang (launchd): $PLIST"
else
  if ! command -v systemctl >/dev/null 2>&1; then
    echo "[chiroot-rpc] ERROR: systemd tidak ditemukan. Instal manual atau gunakan cara lain." >&2
    exit 1
  fi
  UNIT_DIR="$HOME/.config/systemd/user"
  mkdir -p "$UNIT_DIR"
  cat > "$UNIT_DIR/chiroot-discord-rpc.service" <<EOF
[Unit]
Description=Chiroot Discord Rich Presence companion
After=network.target

[Service]
WorkingDirectory=$COMPANION_DIR
ExecStart=$NODE_BIN $INDEX_JS
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now chiroot-discord-rpc.service
  echo "[chiroot-rpc] Autostart terpasang (systemd --user): chiroot-discord-rpc.service"
fi

echo "[chiroot-rpc] Companion akan jalan otomatis tiap login/boot. Lepas dengan: bash scripts/install-autostart.sh --uninstall"
