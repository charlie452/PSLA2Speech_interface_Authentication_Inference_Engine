# Starts the PSL2Speech FastAPI backend on http://127.0.0.1:8000
# Creates the virtual environment and installs dependencies on first run.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location (Join-Path $root "backend")

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "[backend] Creating virtual environment..." -ForegroundColor Cyan
    python -m venv .venv
}

if (-not (Test-Path ".venv\Lib\site-packages\fastapi")) {
    Write-Host "[backend] Installing dependencies..." -ForegroundColor Cyan
    & ".\.venv\Scripts\python.exe" -m pip install -r requirements.txt
}

if (-not (Test-Path ".env")) {
    Copy-Item ".env.example" ".env"
}

Write-Host "[backend] Starting API at http://127.0.0.1:8000 (docs at /api/docs)" -ForegroundColor Green
& ".\.venv\Scripts\python.exe" -m uvicorn app.main:app --reload --port 8000
