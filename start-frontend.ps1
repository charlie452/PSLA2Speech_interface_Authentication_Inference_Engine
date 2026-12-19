# Starts the PSL2Speech React frontend (Vite) on http://localhost:5173
# The Vite dev server proxies /api to the backend at http://127.0.0.1:8000.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location (Join-Path $root "frontend")

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "Node.js / npm was not found on PATH. Install Node.js 20+ and reopen the terminal."
}

if (-not (Test-Path "node_modules")) {
    Write-Host "[frontend] Installing npm dependencies..." -ForegroundColor Cyan
    npm install
}

Write-Host "[frontend] Starting Vite at http://localhost:5173" -ForegroundColor Green
npm run dev
