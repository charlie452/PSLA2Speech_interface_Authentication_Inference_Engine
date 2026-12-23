@echo off
cd /d "%~dp0"
rem usage: record.bat yourname        (records salam, thanks, water, goodbye, 20 clips each)
venv\Scripts\python.exe record_data.py --signer %1 %2 %3 %4 %5 %6 %7 %8
