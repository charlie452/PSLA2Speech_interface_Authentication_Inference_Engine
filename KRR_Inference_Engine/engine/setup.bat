@echo off
cd /d "%~dp0"
set PY=
for %%V in (3.12 3.11) do if not defined PY (py -%%V -c "import sys" >nul 2>&1 && set PY=py -%%V)
if not defined PY (python -c "import sys;sys.exit(0 if (3,11)<=sys.version_info[:2]<=(3,12) else 1)" >nul 2>&1 && set PY=python)
if not defined PY (
  echo Python 3.11 or 3.12 is required ^(3.13 does not work with MediaPipe^). Install it from python.org, tick "Add to PATH", then run setup.bat again.
  pause & exit /b 1
)
if not exist venv\Scripts\python.exe %PY% -m venv venv
venv\Scripts\python.exe -m pip install --upgrade pip
venv\Scripts\python.exe -m pip install -r requirements.txt
if errorlevel 1 ( echo Package install failed. Check your internet connection and run setup.bat again. & pause & exit /b 1 )
where swipl >nul 2>&1 || if not exist "C:\Program Files\swipl\bin\swipl.exe" (
  echo SWI-Prolog is missing. Install it from https://www.swi-prolog.org/Download.html ^(64-bit, tick "add to PATH"^) and run setup.bat again.
  pause & exit /b 1
)
venv\Scripts\python.exe tests\test_krr.py
if errorlevel 1 ( echo KRR tests failed. & pause & exit /b 1 )
echo.
echo Setup complete. Start the app with run.bat
