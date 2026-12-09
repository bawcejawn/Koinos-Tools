// The Pocket Signer site export: only its own files, the tool code its page imports, pinned bundles and
// this site's public lists. Nothing from another site, and the CSP placeholder is filled in.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { exportSite, importClosure, importMapHash } from '../src/export.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

test('the export holds the page, its code and nothing that loads from elsewhere', () => {
  buildSite();
  const out = mkdtempSync(join(tmpdir(), 'pocket-export-'));
  try {
    const files = exportSite({ out });
    for (const f of ['index.html', 'app.js', 'pocket.css', 'lib/koilib/koinos.min.js', 'lib/long/index.js', 'lib/tools/pocket-signer/src/pocket.js',
      'data/token-list/mainnet.json', 'data/abi-registry/registry.json', 'LICENSE', 'README.md', '.nojekyll']) {
      assert.ok(files.includes(f), `${f} is exported`);
    }
    assert.ok(!files.some((f) => f.includes('kondor')), 'no Kondor bundle: this page never talks to a wallet extension');
    assert.ok(!files.some((f) => /(^|\/)(test|e2e)\//.test(f)), 'no tests on the site');
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    assert.ok(!html.includes('IMPORTMAP_HASH'));
    assert.ok(html.includes(`'sha256-${importMapHash(html)}'`));
    for (const f of files.filter((x) => /\.(js|html|css)$/.test(x) && !x.startsWith('lib/koilib') && !x.startsWith('lib/long'))) {
      const text = readFileSync(join(out, f), 'utf8');
      assert.doesNotMatch(text, /<script[^>]+src="https?:/, `${f} loads no outside script`);
      assert.doesNotMatch(text, /\bimport\s*\(\s*['"]https?:/, `${f} imports nothing from outside`);
    }
    assert.ok(!existsSync(join(out, 'sw.js')), 'no service worker yet');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('importClosure follows relative imports and reports bare ones', () => {
  const { files, bare } = importClosure([join(ROOT, 'tools/pocket-signer/src/pocket.js')]);
  assert.ok(files.includes('tools/pocket-signer/src/pocket.js'));
  assert.ok(files.includes('tools/pay-links/src/pay.js'));
  assert.deepEqual(bare, ['koilib']);
});

test('importClosure follows side-effect imports and refuses dynamic ones', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const dir = mkdtempSync(join(tmpdir(), 'closure-'));
  try {
    writeFileSync(join(dir, 'a.js'), "import './b.js';\nexport const a = 1;\n");
    writeFileSync(join(dir, 'b.js'), 'export const b = 2;\n');
    assert.deepEqual(importClosure([join(dir, 'a.js')], dir).files, ['a.js', 'b.js']);
    writeFileSync(join(dir, 'c.js'), "const m = await import('./b.js');\n");
    assert.throws(() => importClosure([join(dir, 'c.js')], dir), /dynamic import/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the page source never writes to storage, logs, or builds HTML from text', () => {
  const app = readFileSync(join(ROOT, 'tools/pocket-signer/app/app.js'), 'utf8');
  const core = readFileSync(join(ROOT, 'tools/pocket-signer/src/pocket.js'), 'utf8');
  for (const [name, text] of [['app.js', app], ['pocket.js', core]]) {
    assert.doesNotMatch(text, /localStorage|sessionStorage|indexedDB|document\.cookie/, `${name}: no storage`);
    assert.doesNotMatch(text, /console\.(log|info|warn|error|debug)/, `${name}: no logging`);
    assert.doesNotMatch(text, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/, `${name}: no HTML from text`);
  }
  assert.doesNotMatch(core, /signHash|fetch\(/, 'the key code signs no raw hash and calls no network itself');
});

test('the ?koin= link for test chains only works when the page runs on this computer, never on mainnet', () => {
  const app = readFileSync(new URL('../app/app.js', import.meta.url), 'utf8');
  assert.match(app, /const TEST_ALLOWED = \['127\.0\.0\.1', 'localhost'\]\.includes\(location\.hostname\);/);
  assert.match(app, /const TEST_KOIN = TEST_ALLOWED \? new URLSearchParams\(location\.search\)\.get\('koin'\) : null;/);
  assert.match(app, /chainId === MAINNET_CHAIN_ID \? KOIN_MAINNET : \(TEST_KOIN \|\| /);
  assert.equal(app.match(/TEST_KOIN/g).length, 2, 'used in one place only');
});
