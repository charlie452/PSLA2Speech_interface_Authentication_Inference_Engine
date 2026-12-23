@echo off
cd /d "%~dp0"
if not exist venv\Scripts\python.exe call setup.bat
venv\Scripts\python.exe realtime_app.py %*
if errorlevel 1 pause
