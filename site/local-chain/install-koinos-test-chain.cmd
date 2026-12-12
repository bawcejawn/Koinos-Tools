@echo off
rem Koinos Tools: one-click setup for the local test chain (Windows).
rem It runs tools/local-chain/install.ps1 from gitlab.com/bawcejawn-group/koinos-tools at one pinned commit,
rem after checking its SHA-256; the script then checks the code's fingerprint before installing.
rem Read that script first if you like: https://gitlab.com/bawcejawn-group/koinos-tools/-/blob/f677e916a45b2d0bef541ca6536c7a9c2a7beb17/tools/local-chain/install.ps1
rem It changes no system settings and never asks for any key.
title Koinos Tools: local test chain
echo Koinos Tools: setting up the local test chain (a private chain on this computer, never mainnet).
echo.
powershell.exe -NoProfile -Command "$c='f677e916a45b2d0bef541ca6536c7a9c2a7beb17'; $s=irm ('https://gitlab.com/api/v4/projects/90164035/repository/files/tools%%2Flocal-chain%%2Finstall.ps1/raw?ref='+$c); if (([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-') -ne 'e2db90839b2d3eae96e7876c2c35454631f6cbcd95dfdb8ff0d8e26ff640626c') { throw 'This is not the pinned install.ps1. Nothing was run.' }; & ([scriptblock]::Create($s)) -Commit $c -TreeSha256 '1edebef36cd0302a471cc10ed633cea98a9a70f4b959155bcfdfcf5b2f07957c'"
echo.
echo You can close this window.
pause
