# install-autostart.ps1 — Windows
# Mendaftarkan Chiroot Discord RPC companion sebagai Scheduled Task yang
# berjalan otomatis saat login (dan saat boot, bila pengguna sedang login).
# Companion ini dirancang hidup permanen: setelah ini dipasang, companion
# berjalan sendiri tiap kali Windows dinyalakan dan tidak perlu di-run manual.
#
# Cara pakai (dari folder companion):
#   powershell -ExecutionPolicy Bypass -File scripts\install-autostart.ps1
# Lepaskan nanti dengan:
#   powershell -ExecutionPolicy Bypass -File scripts\uninstall-autostart.ps1

param(
  [string]$TaskName = 'ChirootDiscordRpc'
)

$ErrorActionPreference = 'Stop'

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CompanionDir = Split-Path -Parent $ScriptDir
$IndexJs = Join-Path $CompanionDir 'dist\index.js'

if (-not (Test-Path $IndexJs)) {
  Write-Error "dist\index.js tidak ditemukan di '$CompanionDir'. Jalankan 'npm run build' dulu di folder companion."
}

$Node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $Node) {
  Write-Error "Node.js tidak ditemukan di PATH. Install Node.js (LTS) dulu, lalu jalankan script ini ulang."
}

# -Argument dengan path berkutip supaya path yang mengandung spasi tetap valid.
$Action = New-ScheduledTaskAction -Execute $Node -Argument "`"$IndexJs`"" -WorkingDirectory $CompanionDir

$TriggerLogOn = New-ScheduledTaskTrigger -AtLogOn
$TriggerBoot = New-ScheduledTaskTrigger -AtStartup

$Settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -StartWhenAvailable `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 3 `
  -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger $TriggerLogOn, $TriggerBoot `
  -Settings $Settings `
  -Description "Chiroot Discord Rich Presence companion — berjalan permanen di background." `
  -Force | Out-Null

Write-Host "[chiroot-rpc] Autostart terpasang: task '$TaskName' akan berjalan di startup/login."
Write-Host "[chiroot-rpc] Companion: $CompanionDir"
Write-Host "[chiroot-rpc] Coba: restart PC lalu buka Discord dan Chiroot — activity harus tampil."
