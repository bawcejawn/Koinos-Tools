// Tests for install.ps1, the one-paste Windows setup.
// The static checks always run. The real runs are opt-in (KT_INSTALLER_TESTS=1, on a fresh test PC): they run the
// installer through PowerShell (Windows PowerShell 5.1 on Windows, pwsh elsewhere), copy the repo, run npm install and
// can call `docker version`, each a blocking call of up to 10 minutes. Left on by default they stalled `npm test` on
// a busy PC (the auto-update check), and they test the installer, not the site.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../install.ps1', import.meta.url));
const REPO = fileURLToPath(new URL('../../../', import.meta.url));
const text = readFileSync(SCRIPT, 'utf8');

const SHELL = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
const optedIn = process.env.KT_INSTALLER_TESTS === '1';
const hasShell = optedIn && spawnSync(SHELL, ['-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore' }).status === 0;
const skip = !optedIn ? 'installer runs are opt-in: set KT_INSTALLER_TESTS=1 (fresh test PC)' : hasShell ? false : `${SHELL} is not installed`;

function ps(...args) {
  const r = spawnSync(SHELL, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, ...args], {
    encoding: 'utf8', timeout: 10 * 60_000,
  });
  return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kt-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the script is plain ASCII (Windows PowerShell 5.1 misreads other characters)', () => {
  assert.doesNotMatch(text, /[^\x00-\x7F]/);
});

test('it downloads only this repo, installs only the two known apps, runs no docker commands itself, and never changes policy', () => {
  const urls = [...text.matchAll(/https?:\/\/[^\s'")]+/g)].map((m) => m[0]);
  for (const url of urls) {
    // This repo, plus the official download pages named in help messages (never downloaded by the script).
    assert.match(url, /^https:\/\/(gitlab\.com\/bawcejawn-group\/koinos-tools\/|www\.docker\.com\/products\/docker-desktop\/$|nodejs\.org$|git-scm\.com\/download\/win$)/, url);
  }
  // The only thing it downloads is this repo's ZIP.
  assert.deepEqual([...text.matchAll(/Invoke-WebRequest -Uri (\S+)/g)].map((m) => m[1]), ['$ZipUrl']);
  assert.doesNotMatch(text, /\birm\b(?! https:\/\/gitlab\.com\/bawcejawn-group\/koinos-tools\/-\/raw\/main\/)|Invoke-RestMethod|Start-BitsTransfer|DownloadFile/);
  const ids = [...text.matchAll(/Winget-Install '([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(ids, ['Docker.DockerDesktop', 'Git.Git', 'OpenJS.NodeJS.LTS']);
  // git is installed only for the full check, and the full check runs the repo's own test runner.
  assert.match(text, /if \(\$FullCheck\) \{\s*Step 'git[^']*'\s*if \(Has-Command 'git'\)[^\n]*\n\s*else \{ Winget-Install 'Git\.Git'/);
  assert.match(text, /& \$Npm exec --no -- playwright install chromium/);
  assert.match(text, /& node \(Join-Path \$InstallDir 'scripts\\full-check\.js'\)/);
  assert.doesNotMatch(text, /Set-ExecutionPolicy/i);
  assert.doesNotMatch(text, /docker\s+(rm|stop|kill|system|volume|compose\s+down)/i);
  assert.match(text, /\$Npm = 'npm\.cmd'/, 'calls npm.cmd so the default execution policy cannot block it');
  assert.match(text, /& node \$cli start/, 'starts the chain with node.exe so Ctrl+C stops it cleanly');
  assert.match(text, /--source winget/);
  assert.match(text, /\$global:LASTEXITCODE = 0/, 'a failed check (e.g. Docker not running) must not leak its exit code');
  assert.match(text, /Rename-Item -LiteralPath \$InstallDir/, 'renames before deleting, so a locked file loses nothing');
  assert.match(text, /--ignore-scripts/);
});

test('the guide page and README show the same one line, pointing at this script on main', () => {
  const line = '& ([scriptblock]::Create((irm https://gitlab.com/bawcejawn-group/koinos-tools/-/raw/main/tools/local-chain/install.ps1)))';
  assert.ok(text.includes(line), 'install.ps1 header');
  const page = readFileSync(join(REPO, 'site/local-chain/index.html'), 'utf8');
  assert.ok(page.includes(line.replaceAll('&', '&amp;')), 'guide page');
  assert.ok(readFileSync(join(REPO, 'tools/local-chain/README.md'), 'utf8').includes(line), 'tool README');
});

test('CheckOnly reports and changes nothing', { skip }, (t) => {
  const dir = join(tempDir(t), 'Koinos-Tools');
  const r = ps('-CheckOnly', '-InstallDir', dir);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /would create/);
  assert.match(r.out, /Nothing was changed/);
  assert.equal(existsSync(dir), false);
});

test('it never touches a folder it did not make', { skip }, (t) => {
  const dir = join(tempDir(t), 'Koinos-Tools');
  mkdirSync(dir);
  writeFileSync(join(dir, 'my-file.txt'), 'keep me');
  const check = ps('-CheckOnly', '-InstallDir', dir);
  assert.match(check.out, /is not ours/);
  const r = ps('-SkipPrereqs', '-NoStart', '-SourceDir', REPO, '-InstallDir', dir);
  assert.notEqual(r.code, 0);
  assert.match(r.out, /was not made by this setup/);
  assert.equal(readFileSync(join(dir, 'my-file.txt'), 'utf8'), 'keep me');
});

test('it sets up a working copy, and running it again replaces its own copy', { skip, timeout: 10 * 60_000 }, (t) => {
  const dir = join(tempDir(t), 'Koinos Tools copy'); // a space in the path, like many Windows user folders
  const first = ps('-SkipPrereqs', '-NoStart', '-SourceDir', REPO, '-InstallDir', dir);
  assert.equal(first.code, 0, first.out);
  for (const f of ['.koinos-tools-install', 'package.json', 'tools/local-chain/src/cli.js', 'node_modules/koilib/package.json']) {
    assert.ok(existsSync(join(dir, f)), `missing ${f}`);
  }
  assert.equal(existsSync(join(dir, '.git')), false);
  assert.equal(existsSync(join(dir, 'tools/local-chain/local-chain-data')), false);
  const help = spawnSync(process.execPath, ['tools/local-chain/src/cli.js', '--help'], { cwd: dir, encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /npm run chain/);

  writeFileSync(join(dir, 'old-file.txt'), 'from the last install');
  assert.equal(existsSync(join(dir, '.env')), false, '.env files are never copied');
  const again = ps('-SkipPrereqs', '-NoStart', '-SourceDir', REPO, '-InstallDir', dir);
  assert.equal(again.code, 0, again.out);
  assert.equal(existsSync(join(dir, 'old-file.txt')), false);
  assert.ok(existsSync(join(dir, '.koinos-tools-install')));
});

test('the guide and README say what to do with or without Docker, with the download link', () => {
  const page = readFileSync(join(REPO, 'site/local-chain/index.html'), 'utf8');
  const readme = readFileSync(join(REPO, 'tools/local-chain/README.md'), 'utf8');
  for (const doc of [page, readme]) {
    assert.match(doc, /Already have Docker/);
    assert.match(doc, /Don(&#39;|')t have Docker\?/);
    assert.ok(doc.includes('https://www.docker.com/products/docker-desktop/'));
  }
  assert.match(text, /Install \$Name yourself from/, 'the no-winget message names where to get it');
});

test('the script changes nothing outside its own folder: no registry, profile, settings or policy', () => {
  for (const bad of [/Set-ItemProperty|New-ItemProperty|Remove-ItemProperty/i, /\breg(\.exe)?\s+(add|delete|import)/i,
    /\bsetx\b/i, /SetEnvironmentVariable/i, /\$PROFILE/i, /machine\.config/i, /Set-ExecutionPolicy/i,
    /HKLM:|HKCU:|Registry::/i, /Out-File/i]) {
    assert.doesNotMatch(text, bad);
  }
  // The only file it writes itself is the marker in its own folder.
  assert.deepEqual([...text.matchAll(/Set-Content -LiteralPath (\S+)/g)].map((m) => m[1]), ['(Join-Path']);
  assert.match(text, /Set-Content -LiteralPath \(Join-Path \$InstallDir \$Marker\)/);
});

test('the one-click file runs exactly the documented line, and nothing else', () => {
  const raw = readFileSync(join(REPO, 'site/local-chain/install-koinos-test-chain.cmd'));
  const cmd = raw.toString('utf8');
  assert.match(cmd, /\r\n/, 'cmd files need Windows line endings');
  assert.doesNotMatch(cmd, /[^\r]\n/, 'every line ends in CRLF');
  assert.doesNotMatch(cmd, /[^\x00-\x7F]/);
  const commands = cmd.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(@echo off|rem\b|title\b|echo\b|pause$)/i.test(l));
  assert.deepEqual(commands, [
    'powershell.exe -NoProfile -Command "& ([scriptblock]::Create((irm https://gitlab.com/bawcejawn-group/koinos-tools/-/raw/main/tools/local-chain/install.ps1)))"',
  ]);
  assert.doesNotMatch(cmd, /ExecutionPolicy/i);
  const page = readFileSync(join(REPO, 'site/local-chain/index.html'), 'utf8');
  assert.match(page, /href="\.\/install-koinos-test-chain\.cmd" download/);
});
