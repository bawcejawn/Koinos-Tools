// The safety and publishing claims in README.md, SECURITY.md, CLAUDE.md and docs/mainnet-readiness.md must match the
// code (audit AB-142): Carl and visitors rely on them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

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
