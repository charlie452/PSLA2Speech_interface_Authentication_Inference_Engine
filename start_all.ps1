# Opens three terminals: backend (8000), KRR inference engine (8100) and frontend (5173).
# Run from PowerShell:  .\start_all.ps1
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot

$scripts = @(
    @{ Title = "PSL2Speech backend :8000"; File = "run_backend.ps1" },
    @{ Title = "PSL2Speech engine  :8100"; File = "run_engine.ps1" },
    @{ Title = "PSL2Speech frontend :5173"; File = "run_frontend.ps1" }
)

foreach ($item in $scripts) {
    $path = Join-Path $root $item.File
    Start-Process powershell -ArgumentList @(
        "-NoExit",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        "`$Host.UI.RawUI.WindowTitle = '$($item.Title)'; & '$path'"
    )
}

Start-Sleep -Seconds 4
Write-Host ""
Write-Host "PSL2Speech is starting in three new windows:" -ForegroundColor Green
Write-Host "  Backend  : http://127.0.0.1:8000/api/health"
Write-Host "  Engine   : http://127.0.0.1:8100/health"
Write-Host "  Frontend : http://localhost:5173/"
Write-Host ""
Write-Host "Wait a few seconds, then open http://localhost:5173/ in your browser."
