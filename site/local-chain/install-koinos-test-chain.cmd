@echo off
rem Koinos Tools: one-click setup for the local test chain (Windows).
rem It runs tools/local-chain/install.ps1 from github.com/bawcejawn/Koinos-Tools at one pinned commit,
rem after checking its SHA-256; the script then checks the code's fingerprint before installing.
rem Read that script first if you like: https://github.com/bawcejawn/Koinos-Tools/blob/e70f7609bef3b2bd8f0ea8d4126119b8bd47e19d/tools/local-chain/install.ps1
rem It changes no system settings and never asks for any key.
title Koinos Tools: local test chain
echo Koinos Tools: setting up the local test chain (a private chain on this computer, never mainnet).
echo.
powershell.exe -NoProfile -Command "$c='e70f7609bef3b2bd8f0ea8d4126119b8bd47e19d'; $s=irm ('https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/'+$c+'/tools/local-chain/install.ps1'); if (([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-') -ne '9b130347741ccae6857aaf8db3e61ec17b46cfc17f4127802dbee9bc756d69f8') { throw 'This is not the pinned install.ps1. Nothing was run.' }; & ([scriptblock]::Create($s)) -Commit $c -TreeSha256 '61174cb9b505fe3fadfdf10b59b5593a59780d456c2f3d5b6facf328c914d584'"
echo.
echo You can close this window.
pause
