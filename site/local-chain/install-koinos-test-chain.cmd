@echo off
rem Koinos Tools: one-click setup for the local test chain (Windows).
rem It runs tools/local-chain/install.ps1 from github.com/bawcejawn/Koinos-Tools at one pinned commit,
rem after checking its SHA-256; the script then checks the code's fingerprint before installing.
rem Read that script first if you like: https://github.com/bawcejawn/Koinos-Tools/blob/ba8c6a735e1dba54b777561efba3f23aa13e0eb5/tools/local-chain/install.ps1
rem It changes no system settings and never asks for any key.
title Koinos Tools: local test chain
echo Koinos Tools: setting up the local test chain (a private chain on this computer, never mainnet).
echo.
powershell.exe -NoProfile -Command "$c='ba8c6a735e1dba54b777561efba3f23aa13e0eb5'; $s=irm ('https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/'+$c+'/tools/local-chain/install.ps1'); if (([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-') -ne '0ff53eb5ad0f1ad62e856809522d639a0fedd014cef7899a1b5f4c6c1fe27d49') { throw 'This is not the pinned install.ps1. Nothing was run.' }; & ([scriptblock]::Create($s)) -Commit $c -TreeSha256 '096778162624cc795dc6cd3277938e3d9e1ea1f47443199a865a4a57e09ab570'"
echo.
echo You can close this window.
pause
