# Starts the PSL prototype KRR inference engine (psl_prototype_final) on http://127.0.0.1:8100.
# Uses the backend virtualenv (FastAPI + Uvicorn are already installed there) and the
# SWI-Prolog installation on this machine. Keep this window open while using the app.
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$engine = Join-Path $root "..\psl_prototype_final\psl_prototype"
$python = Join-Path $root "backend\.venv\Scripts\python.exe"

if (-not (Test-Path $engine)) {
    Write-Error "Inference engine folder not found: $engine"
    exit 1
}
if (-not (Test-Path $python)) {
    Write-Error "Backend virtualenv not found: $python"
    exit 1
}

Set-Location $engine
Write-Host "Starting PSL KRR engine from $engine on http://127.0.0.1:8100 ..." -ForegroundColor Cyan
& $python -m uvicorn api.server:app --host 127.0.0.1 --port 8100
