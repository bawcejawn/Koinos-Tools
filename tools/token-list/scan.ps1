<#
  Koinos Tools: whole-chain contract scan, using a Koinos node you already run. Windows, one paste.

  Paste the one line from tools/token-list/README.md into PowerShell (change 8080 at its end if
  your node's JSON-RPC uses another port). That line names one exact commit, checks this script's
  SHA-256 before running it, and passes the code's fingerprint.

  To only check that your node answers, and change nothing, add -CheckOnly at the end of that line.

  What it does, in order (it says each step as it goes):
    1. Checks for Node.js 22+ and installs it with winget if it is missing.
    2. Asks your node which chain it is on and how high it is (read only). Stops unless it is mainnet.
    3. Downloads this repository (the exact version the line names, as a ZIP, checked against its fingerprint) into %USERPROFILE%\Koinos-Tools-Scan.
       Running the line again replaces that folder with the version the line names.
    4. Installs the pinned libraries (npm ci, with install scripts turned off).
    5. Reads every block from your node and finds every contract ever uploaded, then reads each
       contract's code fingerprint and, for tokens, its symbol, name and decimals.
       Progress is saved in %USERPROFILE%\Koinos-Tools-Scan-Data after every few hundred blocks:
       press Ctrl+C to stop, paste the same line again to carry on where it stopped.
    6. When it is done, opens the GitHub page to hand the result back, and opens the folder with
       the result file selected, ready to drag onto that page.

  READ ONLY: the scanner refuses every node method except five read methods. It never asks for or
  handles any key, never signs or sends anything, never changes your node, its settings or its
  Docker containers, and never changes your PowerShell execution policy.

  Options (for testing and advanced use):
    -Port <number>        your node's JSON-RPC port on this computer (default 8080)
    -Node <address>       the node's full address instead, like http://192.168.1.20:8080
    -InstallDir <folder>  put the code somewhere else
    -DataDir <folder>     keep the scan's progress and result somewhere else
    -SourceDir <folder>   copy the code from this folder instead of downloading it
    -Commit, -TreeSha256  the pinned version and its code fingerprint (the guide's line sets both)
    -SkipPrereqs          do not check or install Node.js
    -To <height>          stop at this block height (for a short test run)
    -NoOpen               do not open the browser and folder at the end
    -CheckOnly            only report what is installed and whether the node answers; change nothing
#>
param(
  [int]$Port = 8080,
  [string]$Node = '',
  [string]$InstallDir = (Join-Path $HOME 'Koinos-Tools-Scan'),
  [string]$DataDir = (Join-Path $HOME 'Koinos-Tools-Scan-Data'),
  [string]$SourceDir = '',
  [string]$Commit = '',
  [string]$TreeSha256 = '',
  [switch]$SkipPrereqs,
  [long]$To = 0,
  [switch]$NoOpen,
  [switch]$CheckOnly
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue' # makes downloads much faster in Windows PowerShell 5.1
try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072 } catch { }

$IssueUrl = 'https://gitlab.com/bawcejawn-group/koinos-tools/-/issues/new?issue[title]=Contract%20scan%20result'
$Mainnet = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA=='
$Marker = '.koinos-tools-scan'
$MinNode = 22
$OnWindows = ($env:OS -eq 'Windows_NT')

function Step([string]$Text) { Write-Host "`n== $Text ==" -ForegroundColor Cyan }
function Ok([string]$Text) { Write-Host "   OK  $Text" -ForegroundColor Green }
function Info([string]$Text) { Write-Host "   $Text" }
function Fail([string]$Text) { Write-Host "`n   $Text`n" -ForegroundColor Red; throw 'Scan stopped.' }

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

$Npm = 'npm'
if ($OnWindows) { $Npm = 'npm.cmd' }

function Refresh-Path {
  if (-not $OnWindows) { return }
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machine;$user"
}

function Has-Command([string]$Name) { return [bool](Get-Command $Name -ErrorAction SilentlyContinue) }

function Node-Major {
  if (-not (Has-Command 'node')) { return 0 }
  $saved = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $v = (& node --version 2>$null | Out-String).Trim()
    $global:LASTEXITCODE = 0
    if ($v -match '^v(\d+)\.') { return [int]$Matches[1] }
    return 0
  } catch { return 0 } finally { $ErrorActionPreference = $saved }
}

# One read-only JSON-RPC call to the node. Only these two methods are ever sent from this script;
# the scanner itself has its own read-only allowlist.
function Ask-Node([ValidateSet('chain.get_chain_id', 'chain.get_head_info')][string]$Method) {
  $body = '{"jsonrpc":"2.0","id":1,"method":"' + $Method + '","params":{}}'
  $answer = Invoke-RestMethod -Uri $NodeUrl -Method Post -Body $body -ContentType 'application/json' -TimeoutSec 20 -UseBasicParsing
  if ($answer.error) { throw "$Method : $($answer.error.message)" }
  return $answer.result
}

# The node's address: plain http(s), host and port only.
if ($Node) { $NodeUrl = $Node.Trim() } else { $NodeUrl = "http://127.0.0.1:$Port" }
if ($NodeUrl -notmatch '^https?://[A-Za-z0-9.\-\[\]:]+/?$') { Fail "-Node must look like http://127.0.0.1:8080 (got: $NodeUrl)" }
if ($Port -lt 1 -or $Port -gt 65535) { Fail '-Port must be a number from 1 to 65535.' }

$InstallDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($InstallDir)
$DataDir = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($DataDir)
Write-Host 'Koinos Tools: contract scan from your own node (read only)' -ForegroundColor Cyan

function Check-Node {
  try {
    $chain = (Ask-Node 'chain.get_chain_id').chain_id
    $head = (Ask-Node 'chain.get_head_info').head_topology.height
  } catch {
    return @{ ok = $false; text = "no answer from $NodeUrl ($($_.Exception.Message))" }
  }
  if ($chain -ne $Mainnet) { return @{ ok = $false; text = "$NodeUrl answers, but it is not Koinos mainnet (chain id $chain)" } }
  return @{ ok = $true; text = "$NodeUrl is Koinos mainnet, at block $head" }
}

if ($CheckOnly) {
  $nodeMajor = Node-Major
  if ($nodeMajor -ge $MinNode) { Write-Host "Node.js:   OK (version $nodeMajor)" } else { Write-Host 'Node.js:   would install Node.js LTS with winget' }
  $n = Check-Node
  if ($n.ok) { Write-Host "Node:      OK, $($n.text)" } else { Write-Host "Node:      $($n.text)" }
  if (-not (Test-Path -LiteralPath $InstallDir)) { Write-Host "Code:      would download into $InstallDir" }
  elseif (Test-Path -LiteralPath (Join-Path $InstallDir $Marker)) { Write-Host "Code:      would replace $InstallDir with the version the line names" }
  else { Write-Host "Code:      $InstallDir exists and is not ours: would stop without touching it" }
  $progressFile = Join-Path $DataDir 'progress.json'
  if (Test-Path -LiteralPath $progressFile) {
    $p = Get-Content -Raw -LiteralPath $progressFile | ConvertFrom-Json
    Write-Host "Progress:  saved in $DataDir (next block $($p.next) of $($p.target)): would carry on"
  } else { Write-Host "Progress:  none yet; would save it in $DataDir" }
  Write-Host 'Nothing was changed.'
  return
}

# ---------- 1. Node.js ----------
if (-not $SkipPrereqs) {
  if (-not $OnWindows) { Fail 'This script is for Windows. Elsewhere run: npm run contract-scan -- --node <address> (see tools/token-list/README.md).' }
  Step '1/6 Node.js'
  if ((Node-Major) -ge $MinNode) { Ok "Node.js $(& node --version)" }
  else {
    if (-not (Has-Command 'winget')) {
      Fail "winget (Windows' app installer) is missing. Install Node.js yourself from https://nodejs.org (the LTS button), then paste the line again."
    }
    Info 'Installing Node.js with winget (Windows may ask for permission: click Yes)...'
    & winget install --id OpenJS.NodeJS.LTS --exact --source winget --silent --accept-source-agreements --accept-package-agreements
    if ($LASTEXITCODE -ne 0 -and $LASTEXITCODE -ne -1978335189) { Fail "Installing Node.js failed (winget exit code $LASTEXITCODE). Restart your PC and paste the line again." }
    Refresh-Path
    if ((Node-Major) -lt $MinNode) { Fail 'Node.js was installed but this window cannot see it yet (or an older one is used first). Close PowerShell, open a new one, and paste the line again.' }
    Ok "Node.js $(& node --version)"
  }
}

# ---------- 2. The node ----------
Step '2/6 Your Koinos node (read only)'
$n = Check-Node
if (-not $n.ok) {
  Fail ("Could not use the node: $($n.text). Check that your node is running and that its JSON-RPC port is right " +
    '(add -Port <number> at the end of the line, or -Node http://<address>:<port> for another computer).')
}
Ok $n.text

# ---------- 3. The code ----------
Step '3/6 Getting the Koinos Tools code'
if (Test-Path -LiteralPath $InstallDir) {
  if (-not (Test-Path -LiteralPath (Join-Path $InstallDir $Marker))) {
    Fail "$InstallDir already exists and was not made by this script, so it was left alone. Move or rename it, or use -InstallDir to pick another folder."
  }
  $old = "$InstallDir.old-" + [Guid]::NewGuid().ToString('N').Substring(0, 8)
  try { Rename-Item -LiteralPath $InstallDir -NewName (Split-Path -Leaf $old) }
  catch { Fail "Could not replace $InstallDir (a file in it is in use). Close any window still running the scan, then paste the line again." }
  Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue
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
    if (@('.git', 'node_modules') -contains $item.Name -or $item.Name -like '.env*') { continue }
    Copy-Item -LiteralPath $item.FullName -Destination $InstallDir -Recurse -Force
  }
  Set-Content -LiteralPath (Join-Path $InstallDir $Marker) -Value 'Made by tools/token-list/scan.ps1. Safe to delete this folder (the scan progress is kept elsewhere).'
} finally {
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
Ok $InstallDir

# ---------- 4. Libraries ----------
Step '4/6 Installing libraries (npm ci)'
Push-Location -LiteralPath $InstallDir
try {
  & $Npm ci --no-audit --no-fund --ignore-scripts
  if ($LASTEXITCODE -ne 0) { Fail 'npm ci failed. Check your internet connection and paste the line again.' }
  Ok 'libraries installed'

  # ---------- 5. Scan ----------
  Step '5/6 Scanning every block (this takes hours; Ctrl+C stops, the same line carries on)'
  Info "Progress is saved in $DataDir"
  $scanArgs = @((Join-Path $InstallDir 'tools\token-list\src\chain-scan.js'), '--node', $NodeUrl, '--out', $DataDir)
  if ($To -gt 0) { $scanArgs += @('--to', "$To") }
  # node.exe directly (not npm.cmd): Ctrl+C then stops cleanly, without "Terminate batch job (Y/N)?".
  & node @scanArgs
  if ($LASTEXITCODE -ne 0) { Fail 'The scan stopped with an error (shown above). Paste the same line again to carry on from the last saved block.' }
} finally {
  Pop-Location
}

# ---------- 6. Hand back ----------
$result = Join-Path $DataDir 'contract-index.json.gz'
if (-not (Test-Path -LiteralPath $result)) { Fail "The scan finished but $result is missing." }
Step '6/6 Hand the result back'
Info '1. A GitHub page opens (sign in if asked).'
Info "2. Drag the file $result from the folder that opens into the big comment box."
Info '3. Wait until the file name shows in the box, then click "Submit new issue".'
if ($OnWindows -and -not $NoOpen) {
  Start-Process $IssueUrl
  Start-Process explorer.exe -ArgumentList "/select,`"$result`""
}
Ok "Done. Result: $result"
