@echo off
rem Koinos Tools: one-click setup for the local test chain (Windows).
rem It runs tools/local-chain/install.ps1 from github.com/bawcejawn/Koinos-Tools (main branch).
rem Read that script first if you like: https://github.com/bawcejawn/Koinos-Tools/blob/main/tools/local-chain/install.ps1
rem It changes no system settings and never asks for any key.
title Koinos Tools: local test chain
echo Koinos Tools: setting up the local test chain (a private chain on this computer, never mainnet).
echo.
powershell.exe -NoProfile -Command "& ([scriptblock]::Create((irm https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/main/tools/local-chain/install.ps1)))"
echo.
echo You can close this window.
pause
