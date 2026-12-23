# Starts the PSL prototype inference engine (psl_prototype_final) on http://127.0.0.1:8100.
# Prefers the engine's own virtualenv (created by psl_prototype_final\psl_prototype\setup.bat),
# which has MediaPipe/OpenCV/scikit-learn for real-time sign detection. Without it the backend
# virtualenv is used: KRR sentence building still works, but camera detection reports 503.
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$engine = Join-Path $root "..\psl_prototype_final\psl_prototype"
$enginePython = Join-Path $engine "venv\Scripts\python.exe"
$backendPython = Join-Path $root "backend\.venv\Scripts\python.exe"

if (-not (Test-Path $engine)) {
    Write-Error "Inference engine folder not found: $engine"
    exit 1
}

$useEngineVenv = $false
if (Test-Path $enginePython) {
    & $enginePython -c "import fastapi, uvicorn" 2>$null | Out-Null
    $useEngineVenv = ($LASTEXITCODE -eq 0)
}
$python = if ($useEngineVenv) { $enginePython } else { $backendPython }
if (-not (Test-Path $python)) {
    Write-Error "No engine Python found. Run setup.bat in $engine or set up backend\.venv."
    exit 1
}
if (-not $useEngineVenv) {
    if (Test-Path $enginePython) {
        Write-Warning "Engine virtualenv exists at $enginePython but lacks FastAPI/Uvicorn. Re-run setup.bat in $engine to enable camera detection."
    } else {
        Write-Warning "Engine virtualenv not found at $enginePython. Camera detection needs it: run setup.bat in $engine."
    }
}

Set-Location $engine
Write-Host "Starting PSL engine from $engine on http://127.0.0.1:8100 using $python ..." -ForegroundColor Cyan
& $python -m uvicorn api.server:app --host 127.0.0.1 --port 8100
