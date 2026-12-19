# Starts the Vite dev server for the PSL2Speech frontend on http://localhost:5173.
# Falls back to the portable Node install when npm is not on PATH.
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$frontend = Join-Path $root "frontend"
$portableNode = "D:\Temp\opencode\node-v22.24.0-win-x64"

if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue) -and (Test-Path $portableNode)) {
    $env:Path = "$portableNode;$env:Path"
}
if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
    Write-Error "npm was not found. Install Node.js LTS from https://nodejs.org or use the portable copy."
    exit 1
}

Set-Location $frontend
Write-Host "Starting PSL2Speech frontend on http://localhost:5173 ..." -ForegroundColor Cyan
& npm.cmd run dev
