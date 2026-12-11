@echo off
rem Koinos Tools: one-click setup for the local test chain (Windows).
rem It runs tools/local-chain/install.ps1 from gitlab.com/bawcejawn-group/koinos-tools at one pinned commit,
rem after checking its SHA-256; the script then checks the code's fingerprint before installing.
rem Read that script first if you like: https://gitlab.com/bawcejawn-group/koinos-tools/-/blob/d566160dac7cc723cf55cd90bad97d937b42ac2c/tools/local-chain/install.ps1
rem It changes no system settings and never asks for any key.
title Koinos Tools: local test chain
echo Koinos Tools: setting up the local test chain (a private chain on this computer, never mainnet).
echo.
powershell.exe -NoProfile -Command "$c='d566160dac7cc723cf55cd90bad97d937b42ac2c'; $s=irm ('https://gitlab.com/api/v4/projects/90164035/repository/files/tools%%2Flocal-chain%%2Finstall.ps1/raw?ref='+$c); if (([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-') -ne 'e2db90839b2d3eae96e7876c2c35454631f6cbcd95dfdb8ff0d8e26ff640626c') { throw 'This is not the pinned install.ps1. Nothing was run.' }; & ([scriptblock]::Create($s)) -Commit $c -TreeSha256 '0a9c2599643f004f63117cc36b73c7771d4210014b8e5516a70ffaa536ed0d71'"
echo.
echo You can close this window.
pause
