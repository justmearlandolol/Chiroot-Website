# uninstall-autostart.ps1 — Windows
# Menghapus Scheduled Task autostart Chiroot Discord RPC companion.
# Companion yang sedang berjalan tetap hidup sampai dihentikan manual.

param(
  [string]$TaskName = 'ChirootDiscordRpc'
)

$ErrorActionPreference = 'Stop'

$Task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $Task) {
  Write-Host "[chiroot-rpc] Task '$TaskName' tidak terdaftar — tidak ada yang dilepas."
  exit 0
}

Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Host "[chiroot-rpc] Autostart task '$TaskName' dilepas. Companion berhenti di login berikutnya."
