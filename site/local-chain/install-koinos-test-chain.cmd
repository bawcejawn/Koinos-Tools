@echo off
rem Koinos Tools: one-click setup for the local test chain (Windows).
rem It runs tools/local-chain/install.ps1 from github.com/bawcejawn/Koinos-Tools at one pinned commit,
rem after checking its SHA-256; the script then checks the code's fingerprint before installing.
rem Read that script first if you like: https://github.com/bawcejawn/Koinos-Tools/blob/8f0cba5bb0f9fa91befeeb85374d2ef78c2f5b45/tools/local-chain/install.ps1
rem It changes no system settings and never asks for any key.
title Koinos Tools: local test chain
echo Koinos Tools: setting up the local test chain (a private chain on this computer, never mainnet).
echo.
powershell.exe -NoProfile -Command "$c='8f0cba5bb0f9fa91befeeb85374d2ef78c2f5b45'; $s=irm ('https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/'+$c+'/tools/local-chain/install.ps1'); if (([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-') -ne '9b130347741ccae6857aaf8db3e61ec17b46cfc17f4127802dbee9bc756d69f8') { throw 'This is not the pinned install.ps1. Nothing was run.' }; & ([scriptblock]::Create($s)) -Commit $c -TreeSha256 '7cd2a7713c325faba1b74b46d2dba48d8b252100802b1219f5659f523384c069'"
echo.
echo You can close this window.
pause
