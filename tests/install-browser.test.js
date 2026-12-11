// The CI browser install retries when the runner's package mirror fails (scripts/install-browser.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ADD_ARCHIVE, INSTALL, REFRESH, installBrowser } from '../scripts/install-browser.js';

const root = new URL('../', import.meta.url);
const quiet = () => {};
const noWait = async () => {};

function fakeRun(codes) {
  const calls = [];
  const run = (cmd, args) => {
    calls.push([cmd, ...args].join(' '));
    return cmd === INSTALL[0] ? codes.shift() : 0;
  };
  return { run, calls };
}

test('works first time: one install, no refresh', async () => {
  const { run, calls } = fakeRun([0]);
  assert.equal(await installBrowser({ run, wait: noWait, platform: 'linux', log: quiet }), 1);
  assert.deepEqual(calls, ['npx playwright install --with-deps chromium']);
});

test('a failed install refreshes the package lists on Linux, then tries again', async () => {
  const { run, calls } = fakeRun([100, 0]);
  assert.equal(await installBrowser({ run, wait: noWait, platform: 'linux', log: quiet }), 2);
  assert.deepEqual(calls, [
    'npx playwright install --with-deps chromium',
    ...REFRESH.map(([c, a]) => [c, ...a].join(' ')),
    'npx playwright install --with-deps chromium',
  ]);
});

test('no apt refresh on Windows; gives up with an error after the last try', async () => {
  const { run, calls } = fakeRun([1, 1, 1]);
  await assert.rejects(installBrowser({ run, wait: noWait, platform: 'win32', log: quiet }), /failed 3 times/);
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.startsWith('npx ')));
});

test('waits longer before each retry', async () => {
  const waits = [];
  const { run } = fakeRun([1, 1, 0]);
  await installBrowser({ run, wait: async (ms) => waits.push(ms), platform: 'linux', log: quiet });
  assert.deepEqual(waits, [15_000, 30_000]);
});

test('every CI job and the starter kit template install the browser through the retrying script', () => {
  for (const file of ['.github/workflows/ci.yml', 'tools/kit/scaffold/templates.js']) {
    const text = readFileSync(new URL(file, root), 'utf8');
    assert.doesNotMatch(text, /run: npx playwright install/, file);
  }
  // Since 2026-12-10 the end-to-end tests share a few jobs (pages-N, chain-N): each of those installs the browser once.
  const ci = readFileSync(new URL('.github/workflows/ci.yml', root), 'utf8');
  for (const [, body] of ci.matchAll(/^ {2}(?:pages|chain)-\d+:\n([\s\S]*?)(?=^ {2}[a-z0-9-]+:\n|(?![\s\S]))/gm)) {
    assert.match(body, /run: node scripts\/install-browser\.js/);
  }
  assert.ok((ci.match(/run: node scripts\/install-browser\.js/g) ?? []).length >= 10);
});

test('a runner with no Ubuntu archive in its apt sources gets it back, once (seen 2026-12-09)', { skip: process.platform === 'win32' }, () => {
  assert.deepEqual(REFRESH[0], ['bash', ['-c', ADD_ARCHIVE]]);
  const dir = mkdtempSync(join(tmpdir(), 'apt-'));
  try {
    mkdirSync(join(dir, 'd'));
    const local = ADD_ARCHIVE
      .replace('/etc/apt/sources.list /etc/apt/sources.list.d/', `${join(dir, 'none')} ${join(dir, 'd')}/`)
      .replace('sudo tee /etc/apt/sources.list.d/', `tee ${join(dir, 'd')}/`);
    const first = execFileSync('bash', ['-c', local], { encoding: 'utf8' });
    assert.match(first, /^Types: deb\nURIs: http:\/\/azure\.archive\.ubuntu\.com\/ubuntu\/\nSuites: (\w+) \1-updates \1-security\nComponents: main universe\nSigned-By: \/usr\/share\/keyrings\/ubuntu-archive-keyring\.gpg\n$/);
    assert.equal(execFileSync('bash', ['-c', local], { encoding: 'utf8' }), '', 'an archive already listed is left alone');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
