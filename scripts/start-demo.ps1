# Starts Overhear for the demo: asks for the Vercel token (hidden), restarts the server on :8787,
# and opens a public HTTPS link with cloudflared so phones can scan the QR codes.
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts/start-demo.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
New-Item -ItemType Directory -Force "$root\data" | Out-Null

# Keys can live in voice/.env (gitignored) so restarts don't ask: VERCEL_TOKEN=..., ELEVENLABS_API_KEY=...
$envFile = "$root\voice\.env"
if (-not $env:VERCEL_TOKEN -and (Test-Path $envFile)) {
  $line = Select-String -Path $envFile -Pattern '^VERCEL_TOKEN=(.+)$' | Select-Object -First 1
  if ($line) { $env:VERCEL_TOKEN = $line.Matches[0].Groups[1].Value.Trim() }
}
if (-not $env:VERCEL_TOKEN) {
  $secure = Read-Host "Vercel token (input hidden; Enter to skip and host apps locally; or put VERCEL_TOKEN= in voice/.env)" -AsSecureString
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  if ($plain) { $env:VERCEL_TOKEN = $plain }
}
# The helper's voice (ElevenLabs). Skipped if voice/.env already has ELEVENLABS_API_KEY=.
$hasVoiceKey = (Test-Path "$root\voice\.env") -and (Select-String -Path "$root\voice\.env" -Pattern '^ELEVENLABS_API_KEY=.+' -Quiet)
if (-not $env:ELEVENLABS_API_KEY -and -not $hasVoiceKey) {
  $secure = Read-Host "ElevenLabs API key for the helper's voice (input hidden; Enter to skip = silent)" -AsSecureString
  $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
  if ($plain) { $env:ELEVENLABS_API_KEY = $plain }
}

# Stop an earlier Overhear server on 8787 (only node running server/index.ts).
Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
  $cmd = (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)").CommandLine
  if ($cmd -match 'server[\\/]index\.ts') { Stop-Process -Id $_.OwningProcess -Confirm:$false }
}
Start-Sleep 1

Write-Host "Building the UI..."
npm run build | Out-Null

# Public tunnel first, so generated apps (local fallback) get a public link too.
# Reuse a running tunnel: its URL is what the Vercel site points at, so restarting the server needs no redeploy.
$tunnelLog = "$root\data\tunnel.log"
$url = $null
$tunnel = Get-Process cloudflared -ErrorAction SilentlyContinue | Select-Object -First 1
if ($tunnel -and (Test-Path $tunnelLog)) {
  $url = (Select-String -Path $tunnelLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1).Matches.Value
  # Quick tunnels can die while cloudflared keeps running: any HTTP answer (even 502 while the server is down) means alive.
  if ($url) {
    $alive = $true
    try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 $url | Out-Null } catch { $alive = [bool]$_.Exception.Response }
    if (-not $alive) {
      Write-Host "Old tunnel $url is dead; starting a new one (update vercel.json and redeploy the site)." -ForegroundColor Yellow
      Stop-Process -Id $tunnel.Id -Confirm:$false -ErrorAction SilentlyContinue
      $url = $null
    }
  }
}
if (-not $url) {
  Remove-Item $tunnelLog -ErrorAction SilentlyContinue
  $tunnel = Start-Process -FilePath cloudflared -ArgumentList "tunnel --url http://localhost:8787" -RedirectStandardError $tunnelLog -WindowStyle Hidden -PassThru
  for ($i = 0; $i -lt 30 -and -not $url; $i++) {
    Start-Sleep 1
    if (Test-Path $tunnelLog) { $url = (Select-String -Path $tunnelLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1).Matches.Value }
  }
}
if ($url) { $env:PUBLIC_URL = $url }

$server = Start-Process -FilePath node -ArgumentList "server/index.ts" -WorkingDirectory $root `
  -RedirectStandardOutput "$root\data\server.out.log" -RedirectStandardError "$root\data\server.err.log" -WindowStyle Hidden -PassThru
Start-Sleep 3

Write-Host ""
Write-Host "Overhear server pid $($server.Id), tunnel pid $($tunnel.Id)"
Write-Host ("Helper voice: " + $(if ($env:ELEVENLABS_API_KEY -or $hasVoiceKey) { "ElevenLabs" } else { "off (no key)" }))
Write-Host ("Vercel deploys: " + $(if ($env:VERCEL_TOKEN) { "ON" } else { "off (apps hosted by this server)" }))
if ($url) { Write-Host "Open this on the projector so the QR codes work on phones:  $url" -ForegroundColor Green }
else { Write-Host "Tunnel did not start; local only: http://localhost:8787" -ForegroundColor Yellow }
Write-Host "Stop both:  Stop-Process -Id $($server.Id),$($tunnel.Id)"
