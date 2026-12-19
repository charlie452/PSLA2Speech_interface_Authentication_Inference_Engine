# Starts the PSL2Speech FastAPI backend on http://127.0.0.1:8000.
# SQLite data is stored in backend\psl2speech.db and survives restarts.
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$backend = Join-Path $root "backend"
$python = Join-Path $backend ".venv\Scripts\python.exe"

if (-not (Test-Path $python)) {
    Write-Error "Backend virtualenv not found: $python"
    exit 1
}

Set-Location $backend
Write-Host "Starting PSL2Speech backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
& $python -m uvicorn app.main:app --port 8000 --host 127.0.0.1
