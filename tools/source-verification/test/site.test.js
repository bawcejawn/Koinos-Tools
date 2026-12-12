import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { fullCheckRunsScript, publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/source-verification/index.html');
const app = read('site/source-verification/app.js');

test('the page shows chain, record and file data as text only, and has no key or seed fields', () => {
  for (const code of [app, read('tools/source-verification/src/verify.js')]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 4);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
  assert.doesNotMatch(app, /privateKey|getPrivateKey|kondor|signTransaction|sendTransaction|localStorage|sessionStorage/);
  assert.match(page, /never asks for a key or seed phrase, and never sends a transaction/);
});

test('source links open only on github.com; app links only plain https, with the site name shown', () => {
  assert.match(app, /url\.protocol !== 'https:' \|\| url\.hostname !== 'github\.com'/);
  assert.match(app, /if \(!isWebLink\(href\)\) return node\('span', text\);/);
  assert.match(app, /`\$\{text\} \(\$\{url\.hostname\}\)`/);
  assert.equal([...app.matchAll(/rel: 'noopener noreferrer'/g)].length, 2);
  const links = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of links) assert.equal(host, 'github.com');
});

test('only scripts from this site; the CSP allows nothing else, and records come from this site', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/koilib/koinos.min.js', 'app.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self' 'unsafe-eval' 'sha256-[^']+'(;|$)/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.koinos\.io https:\/\/api\.koinosblocks\.com /, 'known nodes only (AB-042)');
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /form-action 'none'/);
  const inline = [...page.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(inline.length, 1);
  assert.ok(csp.includes(`'sha256-${createHash('sha256').update(inline[0]).digest('base64')}'`), 'CSP hash of the import map');
  assert.deepEqual(JSON.parse(inline[0]), { imports: { koilib: '../assets/koilib-global.js' } });
  assert.match(app, /registry\(new URL\('\.\/records\/', document\.baseURI\)\.href\)/);
  assert.ok(TOOL_SOURCES.includes('tools/source-verification/src'));
  assert.match(app, /from '\.\.\/lib\/tools\/source-verification\/src\/verify\.js'/);
});

test('every command box on the page has a Copy button', () => {
  const boxes = [...page.matchAll(/<pre id="([^"]+)">/g)].map((m) => m[1]);
  assert.ok(boxes.length >= 3);
  for (const id of boxes) assert.match(page, new RegExp(`data-copy="${id}">Copy</button><pre id="${id}">`), id);
  // The boxes the page adds for a record get one too.
  assert.match(app, /node\('button', 'Copy', \{ type: 'button', class: 'copy', 'data-copy': id \}\)/);
});

test('package.json: the commands, the end-to-end test and the rebuild of every record', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['verify-source'], 'node tools/source-verification/src/node/cli.js');
  assert.equal(pkg.scripts['test:source-verification'], 'node --test tools/source-verification/e2e/source-verification.e2e.js');
  assert.ok(fullCheckRunsScript('test:source-verification'), 'npm run full-check runs it');
  // AB-144: rebuilding downloads other people's sources, so it is never a publish step; it is a by-hand command (README).
  assert.doesNotMatch(publishCommands().join('\n'), /rebuild-all/);
  assert.match(read('tools/source-verification/README.md'), /npm run verify-source -- rebuild-all/);
});

test('the README documents every export', async () => {
  const readme = read('tools/source-verification/README.md');
  for (const mod of ['../src/verify.js', '../src/node/rebuild.js', '../src/node/cli.js']) {
    const api = await import(mod);
    for (const name of Object.keys(api)) {
      if (['MAINNET_CHAIN_ID', 'isAddress'].includes(name)) continue; // re-exported from the allowance checker
      assert.ok(readme.includes(`\`${name}`), `README is missing ${name}`);
    }
  }
});

test('the VERIFIED stamp shows only for a known address, never for a possible copy', () => {
  const app = read('site/source-verification/app.js');
  const known = app.indexOf('if (result.knownDeployment) {');
  const stamp = app.indexOf("'verified-stamp'");
  const copy = app.indexOf('Verified code: the same code as');
  assert.ok(known > 0 && stamp > known && stamp < copy, 'the stamp sits inside the known-address branch');
  assert.match(read('site/assets/style.css'), /\.verified-stamp \{/);
});
