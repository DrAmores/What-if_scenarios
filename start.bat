@echo off
REM ── Bay Sandbox launcher for Windows ─────────────────────────────────────────
REM Double-click this file. It checks for Node.js, installs dependencies the
REM first time, and starts the app (a browser tab opens automatically).

setlocal
cd /d "%~dp0"
title Bay Sandbox

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed.
  echo   Bay Sandbox needs Node.js LTS to run ^(one-time install^).
  echo.
  echo   Opening the download page in your browser...
  echo   Install Node.js LTS, then double-click this file again.
  echo.
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo Installing dependencies ^(first run only, this can take a couple of minutes^)...
  call npm install
  if errorlevel 1 (
    echo.
    echo   npm install failed. Check the messages above and try again.
    pause
    exit /b 1
  )
)

echo.
echo   Starting Bay Sandbox...
echo   A browser tab will open at http://localhost:5173
echo   Keep this window open while you use the app.
echo   Close it ^(or press Ctrl+C^) to stop.
echo.
call npm start
pause
