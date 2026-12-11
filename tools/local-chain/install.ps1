<#
  Koinos Tools: local test chain, one-paste setup for Windows.

  Paste the one line from the guide page (site/local-chain, or tools/local-chain/README.md) into
  PowerShell. That line names one exact commit, checks this script's SHA-256 before running it,
  and passes the code's fingerprint, so nothing newer or changed on GitLab is ever run.

  To preview without changing anything, add -CheckOnly at the end of that line.

  To run EVERY test of every tool instead of starting the chain (about 1 to 2 hours), add -FullCheck
  at the end of that line.

  It also installs git and the test browser, then runs scripts/full-check.js and says what passed.

  What it does, in order (it says each step as it goes):
    1. Checks for Node.js 22+ and Docker Desktop. Installs whichever is missing with winget,
       Windows' own app installer (Windows may ask "Do you want to allow this app to make changes?": click Yes).
    2. Starts Docker Desktop and waits until it is ready.
    3. Downloads this repository (the exact version the line names, as a ZIP, checked against its fingerprint) into your user folder: %USERPROFILE%\Koinos-Tools.
       Running the line again replaces that folder with the version the line names.
    4. Installs the pinned libraries (npm ci, with install scripts turned off).
    5. Starts the local test chain. Press Ctrl+C to stop it.

  It never asks for or handles any key, never changes your PowerShell execution policy, never
  touches any other folder or Docker project, and never connects to Koinos mainnet.

  Options (for testing and advanced use):
    -InstallDir <folder>  install somewhere else
    -SourceDir <folder>   copy the code from this folder instead of downloading it
    -Commit, -TreeSha256  the pinned version and its code fingerprint (the guide's line sets both)
    -SkipPrereqs          do not check or install Node.js and Docker
    -NoStart              set up but do not start the chain
    -CheckOnly            only report what is installed and what would be done; change nothing
    -FullCheck            run every test (npm run full-check) instead of starting the chain

  Safe next to other Docker projects and Koinos nodes: the chain uses its own Docker project
  (koinos-tools-local) and ports 8280/8281 on 127.0.0.1, and stops if those ports are taken.
#>
param(
  [string]$InstallDir = (Join-Path $HOME 'Koinos-Tools'),
  [string]$SourceDir = '',
  [string]$Commit = '',
  [string]$TreeSha256 = '',
  [switch]$SkipPrereqs,
  [switch]$NoStart,
  [switch]$CheckOnly,
  [switch]$FullCheck
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # makes downloads much faster in Windows PowerShell 5.1
# Older Windows PowerShell may not offer TLS 1.2 by default; GitHub needs it.
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 } catch { }

$Marker = '.koinos-tools-install'
$MinNode = 22
$OnWindows = ($env:OS -eq 'Windows_NT')

function Step([string]$Text) { Write-Host "`n== $Text ==" -ForegroundColor Cyan }
function Ok([string]$Text) { Write-Host "   OK  $Text" -ForegroundColor Green }
function Info([string]$Text) { Write-Host "   $Text" }
function Fail([string]$Text) { Write-Host "`n   $Text`n" -ForegroundColor Red; throw 'Setup stopped.' }

# The code fingerprint: SHA-256 over "<sha256 of file> <path>\n" for every file, paths sorted
# byte by byte (scripts/installer-pin.js makes the same number from git for the pinned line).
function Get-TreeSha256([string]$Root) {
  $base = (Resolve-Path -LiteralPath $Root).ProviderPath.TrimEnd('\', '/')
  $files = @(Get-ChildItem -LiteralPath $base -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($base.Length + 1).Replace('\', '/') })
  [Array]::Sort($files, [StringComparer]::Ordinal)
  $sha = [Security.Cryptography.SHA256]::Create()
  $sb = New-Object Text.StringBuilder
  foreach ($f in $files) {
    $h = ([BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes((Join-Path $base $f)))) -replace '-', '').ToLowerInvariant()
    [void]$sb.Append($h).Append(' ').Append($f).Append("`n")
  }
  ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::ASCII.GetBytes($sb.ToString()))) -replace '-', '').ToLowerInvariant()
}

# Only a pinned version is ever downloaded: the line on the guide page names the exact commit and
# the fingerprint of its code. Nothing from "main" is run.
if (-not $SourceDir -and -not $CheckOnly) {
  if ($Commit -notmatch '^[0-9a-f]{40}$' -or $TreeSha256 -notmatch '^[0-9a-f]{64}$') {
    Fail 'Please paste the whole line from the guide page: it names the exact version to install and its fingerprint. Nothing was changed.'
  }
}
# GitLab's API (project 90164035): its archive link answers scripts; the web /-/archive/ link may ask for a browser check.
$ZipUrl = "https://gitlab.com/api/v4/projects/90164035/repository/archive.zip?sha=$Commit"

# npm on Windows is npm.cmd; calling it by that name avoids the npm.ps1 shim, which the default
# execution policy blocks.
$Npm = 'npm'
if ($OnWindows) { $Npm = 'npm.cmd' }

function Refresh-Path {
  if (-not $OnWindows) { return }
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machine;$user"
}

function Has-Command([string]$Name) {
  return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

# Runs a program and returns its trimmed output, or $null if it failed. Errors are swallowed on
# purpose: Windows PowerShell 5.1 turns a program's error output into a stopping error otherwise.
function Quiet([string]$Exe, [string[]]$Arguments) {
  if (-not (Has-Command $Exe)) { return $null }
  $saved = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = (& $Exe @Arguments 2>$null | Out-String).Trim()
    $code = $LASTEXITCODE
    # Do not leave a failed check's exit code behind: callers (and CI) would read it as the
    # whole setup failing.
    $global:LASTEXITCODE = 0
    if ($code -ne 0) { return $null }
    return $out
  } catch {
    return $null
  } finally {
    $ErrorActionPreference = $saved
  }
}

function Node-Major {
  $v = Quiet 'node' @('--version')
  if ($v -match '^v(\d+)\.') { return [int]$Matches[1] }
  return 0
}

function Winget-Install([string]$Id, [string]$Name) {
  if (-not (Has-Command 'winget')) {
    $links = @{ 'Docker Desktop' = 'https://www.docker.com/products/docker-desktop/'; 'Node.js' = 'https://nodejs.org (the LTS button)'; 'git' = 'https://git-scm.com/download/win' }
    Fail ("winget (Windows' app installer) is missing, so $Name cannot be installed for you. " +
      "Install $Name yourself from $($links[$Name]), or install `"App Installer`" from the Microsoft Store, then paste the line again.")
  }
  Info "Installing $Name with winget (Windows may ask for permission: click Yes)..."
  & winget install --id $Id --exact --source winget --silent --accept-source-agreements --accept-package-agreements
  # -1978335189 (0x8A15002B) means "already installed, nothing newer": fine.
  if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189) { Fail "Installing $Name failed (winget exit code $LASTEXITCODE). Restart your PC and paste the line again." }
  Refresh-Path
}

# 'missing', 'stopped', 'windows' (set to Windows containers) or 'ready'.
function Docker-State {
  if (-not (Has-Command 'docker')) { return 'missing' }
  $os = Quiet 'docker' @('version', '--format', '{{.Server.Os}}')
  if ($os -eq 'linux') { return 'ready' }
  if ($os -eq 'windows') { return 'windows' }
  return 'stopped'
}

function Docker-Ready { return ((Docker-State) -eq 'ready') }

# Resolve relative paths against PowerShell's current folder (GetFullPath would use the process's).
$InstallDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($InstallDir)
Write-Host 'Koinos Tools: local test chain setup (a private chain on this computer, never mainnet)' -ForegroundColor Cyan

if ($CheckOnly) {
  $nodeMajor = Node-Major
  $docker = Docker-State
  $installedHere = Test-Path -LiteralPath (Join-Path $InstallDir $Marker)
  Write-Host "Windows:            $OnWindows"
  Write-Host "winget:             $(Has-Command 'winget')"
  if ($nodeMajor -ge $MinNode) { Write-Host "Node.js:            OK (version $nodeMajor)" } else { Write-Host 'Node.js:            would install Node.js LTS with winget' }
  switch ($docker) {
    'ready'   { Write-Host 'Docker:             OK (running, Linux containers)' }
    'missing' { Write-Host 'Docker:             would install Docker Desktop with winget' }
    'windows' { Write-Host 'Docker:             installed, but set to Windows containers (needs Linux containers)' }
    default   { Write-Host 'Docker:             installed, would start Docker Desktop' }
  }
  if (-not (Test-Path -LiteralPath $InstallDir)) { Write-Host "Folder:             would create $InstallDir" }
  elseif ($installedHere) { Write-Host "Folder:             would replace $InstallDir with the version the line names" }
  else { Write-Host "Folder:             $InstallDir exists and is not ours: would stop without touching it" }
  Write-Host 'Nothing was changed.'
  return
}

# ---------- 1. Node.js and Docker Desktop ----------
if (-not $SkipPrereqs) {
  if (-not $OnWindows) { Fail 'This setup is for Windows. On Mac or Linux, see tools/local-chain/README.md.' }

  Step '1/5 Node.js'
  if ((Node-Major) -ge $MinNode) { Ok "Node.js $(& node --version)" }
  else {
    Winget-Install 'OpenJS.NodeJS.LTS' 'Node.js'
    if ((Node-Major) -lt $MinNode) {
      $found = Get-Command node -ErrorAction SilentlyContinue
      if ($found) {
        Fail ("An older Node.js ($(Quiet 'node' @('--version'))) at $($found.Source) is used first. " +
          "Uninstall it (Settings > Apps) or update it to version $MinNode or newer, then paste the line again.")
      }
      Fail 'Node.js was installed but this window cannot see it yet. Close PowerShell, open a new one, and paste the line again.'
    }
    Ok "Node.js $(& node --version)"
  }

  if ($FullCheck) {
    Step 'git (the full check needs it)'
    if (Has-Command 'git') { Ok "git $(Quiet 'git' @('--version'))" }
    else { Winget-Install 'Git.Git' 'git'; if (-not (Has-Command 'git')) { Fail 'git was installed but this window cannot see it yet. Close PowerShell, open a new one, and paste the line again.' }; Ok 'git installed' }
  }

  Step '2/5 Docker Desktop'
  # Docker Desktop's own install path, in case its folder is not on PATH yet.
  $dockerBin = Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin'
  if ((-not (Has-Command 'docker')) -and (Test-Path -LiteralPath (Join-Path $dockerBin 'docker.exe'))) { $env:Path = "$env:Path;$dockerBin" }
  if (-not (Has-Command 'docker')) {
    Info 'Docker Desktop is not installed. Installing it now (free for personal use; https://www.docker.com/products/docker-desktop/).'
    Winget-Install 'Docker.DockerDesktop' 'Docker Desktop'
    # A fresh Docker Desktop needs a restart (it turns on Windows features and adds you to the
    # docker-users group), so stop here with a clear next step instead of waiting and failing.
    Write-Host ''
    Write-Host '   Docker Desktop is installed. A restart is needed (Docker may ask for one more later):' -ForegroundColor Yellow
    Write-Host '   1. Restart your PC.'
    Write-Host '   2. Open Docker Desktop from the Start menu, accept its terms (you can skip the sign-in),'
    Write-Host '      and wait until it says "Engine running". If it asks to update WSL, click to allow it.'
    Write-Host '   3. Open PowerShell and paste the same line again. It continues from here.'
    return
  }
  if (Docker-Ready) { Ok 'Docker is running (your existing Docker apps are left alone)' }
  else {
    $exe = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if (Test-Path $exe) { Start-Process $exe }
    Info 'Waiting for Docker Desktop to start (up to 10 minutes).'
    Info 'The first time, Docker shows a window: accept the terms, and you can skip the sign-in.'
    $deadline = (Get-Date).AddMinutes(10)
    while ($true) {
      $state = Docker-State # one docker call per check
      if ($state -eq 'ready') { break }
      if ($state -eq 'windows') {
        Fail 'Docker is set to Windows containers. Right-click the Docker whale icon near the clock, choose "Switch to Linux containers...", then paste the line again.'
      }
      if ((Get-Date) -gt $deadline) {
        Fail ('Docker Desktop did not start. Restart your PC, open Docker Desktop from the Start menu, wait for "Engine running", then paste the line again. ' +
          'If it still does not start, check that virtualization is on: open Task Manager, click Performance, then CPU, and look for "Virtualization: Enabled".')
      }
      Start-Sleep -Seconds 5
    }
    Ok 'Docker is running'
  }
}

# ---------- 2. The code ----------
Step '3/5 Getting the Koinos Tools code'
if (Test-Path -LiteralPath $InstallDir) {
  # Only ever replace a folder this setup made itself.
  if (-not (Test-Path -LiteralPath (Join-Path $InstallDir $Marker))) {
    Fail "$InstallDir already exists and was not made by this setup, so it was left alone. Move or rename it, or use -InstallDir to pick another folder."
  }
  # Rename first: if a file is in use the rename fails and nothing is lost (a half-deleted folder
  # would lose its marker and lock the user out). Then delete the renamed copy.
  $old = "$InstallDir.old-" + [Guid]::NewGuid().ToString('N').Substring(0, 8)
  try {
    Rename-Item -LiteralPath $InstallDir -NewName (Split-Path -Leaf $old)
  } catch {
    Fail "Could not replace $InstallDir (a file in it is in use). Close any window where the local chain is running, and any program with a file from that folder open, then paste the line again."
  }
  Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue
  if (Test-Path -LiteralPath $old) { Info "Note: could not delete the old copy $old. You can delete it later." }
}
$work = Join-Path ([IO.Path]::GetTempPath()) ('koinos-tools-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
  if ($SourceDir) {
    $from = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($SourceDir)
    Info "Copying from $from"
  } else {
    Info "Downloading $ZipUrl"
    $zip = Join-Path $work 'code.zip'
    Invoke-WebRequest -Uri $ZipUrl -OutFile $zip -UseBasicParsing
    Expand-Archive -LiteralPath $zip -DestinationPath $work
    $top = @(Get-ChildItem -LiteralPath $work -Directory)
    if ($top.Count -ne 1) { Fail 'The download did not look like the Koinos Tools repository. Nothing was installed.' }
    $from = $top[0].FullName
    if (-not (Test-Path -LiteralPath (Join-Path $from 'package.json'))) { Fail 'The download did not look like the Koinos Tools repository. Nothing was installed.' }
    $got = Get-TreeSha256 $from
    if ($got -ne $TreeSha256) { Fail "The download does not match the pinned fingerprint (got $got). Nothing was installed." }
    Ok "code fingerprint matches the pinned version $($Commit.Substring(0, 12))"
  }
  New-Item -ItemType Directory -Path $InstallDir | Out-Null
  foreach ($item in Get-ChildItem -LiteralPath $from -Force) {
    if (@('.git', 'node_modules', 'local-chain-data') -contains $item.Name -or $item.Name -like '.env*') { continue }
    Copy-Item -LiteralPath $item.FullName -Destination $InstallDir -Recurse -Force
  }
  Set-Content -LiteralPath (Join-Path $InstallDir $Marker) -Value 'Made by tools/local-chain/install.ps1. Safe to delete this folder.'
} finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
Ok $InstallDir

# ---------- 3. Libraries ----------
Step '4/5 Installing libraries (npm ci)'
Push-Location -LiteralPath $InstallDir
try {
  & $Npm ci --no-audit --no-fund --ignore-scripts
  if ($LASTEXITCODE -ne 0) { Fail 'npm ci failed. Check your internet connection and paste the line again.' }
  Ok 'libraries installed'

  # ---------- 4. Start ----------
  # node.exe directly (not npm.cmd): Ctrl+C then stops the chain cleanly, without cmd.exe's
  # "Terminate batch job (Y/N)?" question.
  $cli = Join-Path $InstallDir 'tools\local-chain\src\cli.js'
  if ($FullCheck) {
    Step '5/5 Running every test (about 1 to 2 hours; keep this window open)'
    & $Npm exec --no -- playwright install chromium
    if ($LASTEXITCODE -ne 0) { Fail 'Could not download the test browser. Check your internet connection and paste the line again.' }
    & node (Join-Path $InstallDir 'scripts\full-check.js')
    $code = $LASTEXITCODE
    Write-Host ''
    if ($code -eq 0) { Write-Host 'EVERYTHING PASSED.' -ForegroundColor Green }
    else { Write-Host "Some tests failed. Send Claude the file $InstallDir\test-results\summary.md and the .log files of the failed ones." -ForegroundColor Red }
    Write-Host "Summary: $InstallDir\test-results\summary.md"
    return
  }
  if ($NoStart) {
    Write-Host "`nSet up in $InstallDir. Start the chain with:  node `"$cli`" start" -ForegroundColor Cyan
    return
  }
  Step '5/5 Starting the local test chain'
  Info 'Keep this window open while you use the chain. Press Ctrl+C to stop it.'
  Info "To get test tokens, open another PowerShell window and run:  node `"$cli`" fund <your address>"
  & node $cli start
} finally {
  Pop-Location
}
