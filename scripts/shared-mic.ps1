# Starts the shared mic for one room: each voice joins as Speaker 1, Speaker 2, ... (docs/shared-mic.md).
# Usage: powershell -File scripts/shared-mic.ps1 ABCDE [-Server http://localhost:8787]
# Needs ELEVENLABS_API_KEY in voice/.env. Ctrl+C stops it.
param(
  [Parameter(Mandatory = $true)][string]$Room,
  [string]$Server = "http://localhost:8787"
)
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root "voice/.venv/Scripts/python.exe"
if (-not (Test-Path $python)) {
  Write-Host "Setting up the voice packages (one time)..."
  py -3.11 -m venv (Join-Path $root "voice/.venv")
  & $python -m pip install -q -r (Join-Path $root "voice/requirements.txt")
}
& $python (Join-Path $root "voice/shared_mic.py") --room $Room.ToUpper() --server $Server
