@echo off
rem Beat App helper - double-click to start. Keep this window open; it runs Lead Finder searches, live CBA checks and keeps the EOBI directory up to date.
cd /d "%~dp0"
python --version >nul 2>&1 || (
  echo Python is not installed. Install it from https://www.python.org/downloads/ ^(tick "Add python.exe to PATH"^), then run this again.
  pause
  exit /b 1
)
python -c "import playwright, requests, bs4, oracledb" 2>nul || (
  echo Installing the required Python packages ^(first run only^) ...
  python -m pip install -r requirements.txt
)
python beat_helper.py %*
pause
