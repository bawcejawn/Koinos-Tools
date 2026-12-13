// AB-127: every copy-paste line that downloads and runs our code is pinned to one commit, checks the script's SHA-256
// before running it, and the script checks the code's fingerprint before installing. These tests check the pin is
// true (from git), every page shows exactly the pinned line, and no line or script downloads from main.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ROOT, SCRIPTS, SHOWN_IN, STARTER_TEMPLATE, archiveAt, archiveTreeSha256, blobTreeSha256, fileSha256, lines, readPin, readTree, treeSha256,
} from '../scripts/installer-pin.js';
import { treeSha256 as getTreeSha256 } from '../tools/starter-app/get.mjs';

const pin = readPin();
const git = (...args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
const isRepo = git('rev-parse', '--is-inside-work-tree').stdout.trim() === 'true';
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

test('the pin names a full commit that is part of this history (so GitLab serves it)', { skip: !isRepo && 'not a git copy' }, () => {
  assert.match(pin.commit, /^[0-9a-f]{40}$/);
  assert.equal(git('merge-base', '--is-ancestor', pin.commit, 'HEAD').status, 0,
    'the pinned commit must be in main\'s history: merge with a merge commit, never squash');
});

test('the pinned fingerprints are true for that commit', { skip: !isRepo && 'not a git copy' }, () => {
  for (const p of Object.values(SCRIPTS)) assert.equal(pin.scripts[p], fileSha256(pin.commit, p), p);
  assert.equal(pin.treeSha256, archiveTreeSha256(pin.commit), 'whole code fingerprint, as the archive ZIP unpacks');
  assert.equal(pin.starterTreeSha256, blobTreeSha256(pin.commit, STARTER_TEMPLATE), 'starter template fingerprint');
});

test('the archive reader sees every file, with .gitattributes line endings', { skip: !isRepo && 'not a git copy' }, () => {
  const files = archiveAt(pin.commit);
  const listed = git('ls-tree', '-r', '--name-only', pin.commit).stdout.trim().split('\n');
  assert.deepEqual(files.map((f) => f.path).sort(), listed.sort());
  const cmd = files.find((f) => f.path === 'site/local-chain/install-koinos-test-chain.cmd');
  assert.match(cmd.bytes.toString(), /\r\n/, '.cmd files come out with CRLF, as in the ZIP');
  for (const f of files) assert.match(f.path, /^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/, `plain ASCII path: ${f.path}`);
});

test('every page and README shows exactly the pinned lines', () => {
  const L = lines(pin);
  const esc = (s) => s.replaceAll('&', '&amp;');
  assert.ok(read('tools/local-chain/README.md').includes(L.localChain));
  assert.equal(read('site/local-chain/index.html').split(esc(L.localChain)).length - 1, 2, 'both tabs of the guide');
  assert.ok(read('site/local-chain/install-koinos-test-chain.cmd').includes(L.localChainCmd));
  assert.ok(read('docs/mainnet-readiness.md').includes(L.localChainFull));
  assert.ok(read('tools/token-list/README.md').includes(L.scan));
  for (const l of Object.values(L)) assert.doesNotMatch(l, /[^\x20-\x7e]/, 'ASCII only');
  assert.ok(read('tools/starter-app/src/starter-app.js').includes(`commit: '${pin.commit}'`));
});

test('the lines check the script before running it, and pass the code fingerprint', () => {
  const L = lines(pin);
  for (const [line, script] of [[L.localChain, SCRIPTS.localChain], [L.scan, SCRIPTS.scan]]) {
    const check = line.indexOf(`-ne '${pin.scripts[script]}') { throw`);
    assert.ok(check > 0 && check < line.indexOf('[scriptblock]::Create($s)'), 'checks before it runs');
    assert.ok(line.includes(`-Commit $c -TreeSha256 '${pin.treeSha256}'`));
    assert.ok(line.includes(`irm ('https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/'+$c+'/${script}')`));
    assert.doesNotMatch(line, /gitlab|%/, 'GitHub raw link, nothing a .cmd file would mangle');
  }
});

test('nothing downloads from main any more (pages, READMEs, scripts)', { skip: !isRepo && 'not a git copy' }, () => {
  const files = git('ls-files').stdout.trim().split('\n').filter((f) => !/\.(png|jpe?g|gif|ico|wasm|gz|zip|woff2?)$/i.test(f));
  const bad = [];
  for (const f of files) {
    let t;
    try { t = read(f); } catch { continue; }
    if (f === 'tests/installer-pin.test.js') continue;
    if (/koinos-tools\/-\/(raw|archive)\/main\/[^\s'"`)]*\.(ps1|zip|tar\.gz|mjs)/.test(t) || /degit@/.test(t)) bad.push(f);
  }
  assert.deepEqual(bad, []);
  for (const f of SHOWN_IN) assert.ok(files.includes(f), f);
});

test('the scripts refuse to download without a pinned version, and only fetch that commit', () => {
  for (const p of [SCRIPTS.localChain, SCRIPTS.scan]) {
    const t = read(p);
    assert.doesNotMatch(t, /[^\x00-\x7F]/, `${p} is ASCII (the line hashes its text as UTF-8)`);
    assert.match(t, /\[string\]\$Commit = '',\n  \[string\]\$TreeSha256 = ''/);
    assert.match(t, /\$ZipUrl = "https:\/\/codeload\.github\.com\/bawcejawn\/Koinos-Tools\/zip\/\$Commit"/);
    assert.match(t, /if \(\$Commit -notmatch '\^\[0-9a-f\]\{40\}\$' -or \$TreeSha256 -notmatch '\^\[0-9a-f\]\{64\}\$'\)/);
    const dl = t.indexOf('Invoke-WebRequest -Uri $ZipUrl');
    const check = t.indexOf('if ($got -ne $TreeSha256) { Fail');
    const copy = t.indexOf('New-Item -ItemType Directory -Path $InstallDir');
    assert.ok(dl > 0 && dl < check && check < copy, `${p}: fingerprint checked after download, before anything is installed`);
  }
  const fn = (p) => read(p).match(/function Get-TreeSha256[\s\S]*?\n}\n/)[0];
  assert.equal(fn(SCRIPTS.localChain), fn(SCRIPTS.scan), 'both scripts compute the fingerprint the same way');
});

const fixture = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kt-tree-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'a', 'b'), { recursive: true });
  mkdirSync(join(dir, 'B'));
  writeFileSync(join(dir, '.hidden'), 'x');
  writeFileSync(join(dir, 'a', 'b', 'c.txt'), 'line\r\nline\n');
  writeFileSync(join(dir, 'B', 'z'), Buffer.from([0, 255, 10]));
  writeFileSync(join(dir, 'a-b.js'), '');
  return dir;
};

test('the fingerprint is the same in node and in get.mjs, sorted byte by byte', (t) => {
  const dir = fixture(t);
  const tree = readTree(dir);
  assert.equal(getTreeSha256(tree), treeSha256(tree));
  assert.equal(treeSha256(tree), treeSha256([...tree].reverse()));
  assert.notEqual(treeSha256(tree), treeSha256(tree.map((e, i) => (i ? e : { ...e, bytes: Buffer.from('y') }))));
});

const PWSH = process.platform === 'win32' ? null : (spawnSync('pwsh', ['-v']).status === 0 ? 'pwsh' : null);
test('PowerShell computes the same fingerprint, and the installer refuses an unpinned run', { skip: !PWSH && 'pwsh not installed' }, (t) => {
  const dir = fixture(t);
  const fn = read(SCRIPTS.localChain).match(/function Get-TreeSha256[\s\S]*?\n}\n/)[0];
  const r = spawnSync(PWSH, ['-NoProfile', '-Command', `${fn}\nGet-TreeSha256 '${dir}'`], { encoding: 'utf8' });
  assert.equal(r.stdout.trim(), treeSha256(readTree(dir)), r.stderr);
  for (const p of [SCRIPTS.localChain, SCRIPTS.scan]) {
    const home = mkdtempSync(join(tmpdir(), 'kt-home-'));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    const run = spawnSync(PWSH, ['-NoProfile', '-File', join(ROOT, p), '-SkipPrereqs', '-InstallDir', join(home, 'x')], { encoding: 'utf8', timeout: 60_000 });
    assert.notEqual(run.status, 0, p);
    assert.match(run.stdout + run.stderr, /paste the whole line/, p);
  }
});
