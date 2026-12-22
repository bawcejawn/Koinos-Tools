// The safety and publishing claims in README.md, SECURITY.md, CLAUDE.md and docs/mainnet-readiness.md must match the
// code (audit AB-142): Carl and visitors rely on them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('README and SECURITY.md name the three places that hold a key on purpose, and promise nothing else', () => {
  const keyBox = /<input id="key-input"/.test(read('tools/pocket-signer/app/index.html'));
  const bookSigns = /Signer\.fromWif\(/.test(read('site/book/real.js'));
  for (const f of ['README.md', 'SECURITY.md']) {
    const doc = read(f);
    assert.doesNotMatch(doc, /No page or script here ever asks for a private key|signed in your own wallet, never by this code\.$|Nothing in this repo should ever ask for, store or send a private key/m, f);
    if (keyBox) assert.match(doc, /Pocket Signer|pocket-signer\.pages\.dev/, `${f} must say Pocket Signer holds a key`);
    if (bookSigns) assert.match(doc, /guest wallet/, `${f} must say the book's guest wallet holds a key`);
    assert.match(doc, /Gift links|gift links/, `${f} must say gift links carry a one-time key`);
  }
});

test('no doc says GitHub publishes or tests the site, or that anything runs on a timer', () => {
  assert.doesNotMatch(read('SECURITY.md'), /published by `\.github\/workflows\/pages\.yml`/);
  // Security reports go to GitHub's private vulnerability reporting (back on GitHub, 2026-12-12), never a public issue.
  assert.match(read('SECURITY.md'), /https:\/\/github\.com\/bawcejawn\/Koinos-Tools\/security\/advisories\/new/);
  if (!existsSync(new URL('../.gitlab-ci.yml', import.meta.url))) {
    assert.doesNotMatch(read('README.md'), /Each merge to `main` republishes the website|Every pull request runs the same tests/);
  }
  const claude = read('CLAUDE.md');
  assert.doesNotMatch(claude, /The Pages build runs once an hour/);
  assert.doesNotMatch(claude, /that site's own workflow rebuilds it/);
  assert.doesNotMatch(claude, /published from a pinned Koinos-Tools commit/);
});

test('docs/mainnet-readiness.md lists the current build of every contract, and the live state of escrow and the book', () => {
  const doc = read('docs/mainnet-readiness.md');
  const table = doc.slice(doc.indexOf('<!-- current-builds -->'), doc.indexOf('<!-- /current-builds -->'));
  const rows = [...table.matchAll(/^\| `tools\/([\w-]+)` \([^)]*\) \| `([0-9a-f]{8})…`/gm)];
  assert.ok(rows.length >= 10, 'the current-builds table is there');
  for (const [, tool, hash] of rows) {
    const now = read(`tools/${tool}/contract/wasm.sha256`).trim();
    assert.ok(now.startsWith(hash), `${tool}: the doc says ${hash}…, the build is ${now.slice(0, 8)}…: update the table`);
  }
  const live = /DEPLOYMENTS = Object\.freeze\(\{ mainnet: '(1[1-9A-HJ-NP-Za-km-z]{25,34})' \}\)/.exec(read('tools/escrow/src/escrow.js'));
  if (live) assert.ok(table.includes(live[1]), 'the live escrow address is in the table');
  assert.doesNotMatch(doc, /\| Escrow \(`tools\/escrow`\) \| \*\*Pass\*\* \| Carl's upload/);
  const sponsor = /sponsor: '(1[1-9A-HJ-NP-Za-km-z]{25,34})'/.exec(read('site/book/real.js'));
  if (sponsor) {
    assert.doesNotMatch(doc, /real claims stay off/);
    assert.ok(table.includes(sponsor[1]), 'the sponsor the book uses is in the table');
  }
});

// Checked before the 2026-12-22 audit: guides still named workflows deleted on 2026-12-12, and pages promised emails
// and weekly checks that no longer happen.
const tracked = spawnSync('git', ['ls-files', '-z'], { cwd: fileURLToPath(new URL('../', import.meta.url)), encoding: 'utf8' }).stdout.split('\0').filter(Boolean);
const HISTORY = /^docs\/(research|upstream|chain-memory)\/|^tests\/|^tools\/event-recipes\/|\/test\/|\/e2e\//;

test('no guide, page or code comment says one of our deleted GitHub workflows still runs', () => {
  const files = tracked.filter((f) => /\.(md|js|html|json)$/.test(f) && !HISTORY.test(f) && f !== 'docs/ops/data-refresh.md' && existsSync(new URL(`../${f}`, import.meta.url)));
  assert.ok(files.length > 300, 'the repo files were listed');
  const bad = files.filter((f) => /\.github\/workflows\/[\w-]+\.yml/.test(read(f)));
  assert.deepEqual(bad, [], 'say where the check runs now: docs/ops/data-refresh.md');
});

test('no summary promises an email or a check on a timer that nothing sends or runs', () => {
  const { tools } = JSON.parse(read('site/tools.json'));
  for (const t of tools.filter((x) => x.status === 'live')) {
    assert.doesNotMatch(`${t.summary} ${t.tagline}`, /email alerts|get an email|GitHub issue for each|every hour|tested weekly|every day, by itself/i, t.id);
  }
});

test('README.md: every file it links to and every npm script it names exists', () => {
  const doc = read('README.md');
  const { scripts } = JSON.parse(read('package.json'));
  const links = [...doc.matchAll(/\]\((?!https?:|#)([^)#\s]+)[^)]*\)/g)].map((m) => m[1]);
  assert.ok(links.length > 50);
  assert.deepEqual(links.filter((p) => !existsSync(new URL(`../${p}`, import.meta.url))), []);
  const named = [...doc.matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]);
  assert.deepEqual(named.filter((s) => !scripts[s]), []);
});

test('README.md sends beginners straight to the picture book\'s own site', () => {
  assert.match(read('README.md'), /\[Sam's Big Koinos Day\]\(https:\/\/sams-koinos-book\.pages\.dev\/\)/);
});

test('contract pages do not claim a CI rebuilds the code (there is none), and do refuse any other build', () => {
  for (const id of ['community-polls', 'dao-voting', 'escrow', 'multisig', 'token-launch', 'token-lock']) {
    assert.doesNotMatch(read(`site/${id}/index.html`), /\bCI\b/, id);
    assert.match(read(`site/${id}/index.html`), /refuses to upload any other code/, id);
    assert.match(read(`site/${id}/app.js`), /await sha256Hex\(\w+\) !== TEMPLATE_SHA256/, id);
    assert.match(read(`tools/${id}/e2e/${id}.e2e.js`), /assert\.equal\(got, TEMPLATE_SHA256\)/, `${id}: the end-to-end test checks the rebuilt code`);
  }
  assert.doesNotMatch(read('site/tools.json'), /\bour CI\b/);
});
