@echo off
rem Double-click this file to start the local Koinos test chain on Windows.
rem It needs Docker Desktop (running) and Node.js 22 or newer. See README.md in this folder.
setlocal
title Local Koinos test chain
cd /d "%~dp0..\.."

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)

set NEED_INSTALL=
if not exist "node_modules\koilib\package.json" set NEED_INSTALL=1
if not exist "node_modules\@roamin\local-koinos\package.json" set NEED_INSTALL=1
if defined NEED_INSTALL (
  echo First run: installing the code this kit needs. This takes a minute...
  call npm ci --no-audit --no-fund
  if errorlevel 1 (
    echo Installing failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

call npm run chain
echo.
echo The local chain has stopped. You can close this window.
pause
