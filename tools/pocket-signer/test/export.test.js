// The Pocket Signer site export: only its own files, the tool code its page imports, pinned bundles and
// this site's public lists. Nothing from another site, and the CSP placeholder is filled in.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { LIB, LIB_SHA256, exportSite, importClosure, importMapHash, sha256, sourceCommit } from '../src/export.js';
import { spawnSync } from 'node:child_process';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));

// The browser bundles are built into a temp folder, never the shared site/lib: other test files (the installer test)
// copy the repo while this runs, and rewriting site/lib under them made those copies fail.
const LIB_DIR = mkdtempSync(join(tmpdir(), 'pocket-site-lib-'));
test.after(() => rmSync(LIB_DIR, { recursive: true, force: true }));
let built = false;
function libDir() {
  if (!built) buildSite({ out: LIB_DIR });
  built = true;
  return LIB_DIR;
}

test('the export holds the page, its code and nothing that loads from elsewhere', () => {
  const out = mkdtempSync(join(tmpdir(), 'pocket-export-'));
  try {
    const files = exportSite({ out, lib: libDir(), commit: 'unknown' });
    for (const f of ['index.html', 'app.js', 'pocket.css', 'lib/koilib/koinos.min.js', 'lib/long/index.js', 'lib/tools/pocket-signer/src/pocket.js',
      'data/token-list/mainnet.json', 'data/abi-registry/registry.json', 'LICENSE', 'README.md', '_headers', 'version.json', '404.html', 'legal.html']) {
      assert.ok(files.includes(f), `${f} is exported`);
    }
    assert.ok(!JSON.parse(readFileSync(join(out, 'version.json'), 'utf8')).files._headers, '_headers is read by Cloudflare, never served');
    assert.ok(JSON.parse(readFileSync(join(out, 'version.json'), 'utf8')).files['404.html'], 'the page-not-found page is in the fingerprint list');
    assert.ok(JSON.parse(readFileSync(join(out, 'version.json'), 'utf8')).files['legal.html'], 'the legal page is in the fingerprint list');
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
    // version.json: the source commit and the sha256 of every other file, so anyone can check what is live.
    const version = JSON.parse(readFileSync(join(out, 'version.json'), 'utf8'));
    assert.match(version.commit, /^([0-9a-f]{40}|unknown)$/);
    assert.deepEqual(Object.keys(version.files).sort(), files.filter((f) => f !== 'version.json' && f !== '_headers').sort());
    for (const [f, hash] of Object.entries(version.files)) assert.equal(hash, sha256(readFileSync(join(out, f))), f);
    assert.equal(version.files['lib/koilib/koinos.min.js'], LIB_SHA256['koilib/koinos.min.js']);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('the export refuses a koilib or long that is not the pinned build', () => {
  const lib = mkdtempSync(join(tmpdir(), 'pocket-lib-'));
  const out = mkdtempSync(join(tmpdir(), 'pocket-export-'));
  try {
    for (const f of LIB) cpSync(join(libDir(), f), join(lib, f));
    for (const f of Object.keys(LIB_SHA256)) {
      const good = readFileSync(join(lib, f));
      writeFileSync(join(lib, f), Buffer.concat([good, Buffer.from('\n;globalThis.stolen = 1;\n')]));
      assert.throws(() => exportSite({ out, lib, commit: 'unknown' }), /not the pinned build/, f);
      writeFileSync(join(lib, f), good);
    }
    assert.ok(exportSite({ out, lib, commit: 'a'.repeat(40) }).includes('version.json'));
  } finally {
    rmSync(lib, { recursive: true, force: true });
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
  // The fingerprint lock (src/lock.js) is the one place that stores anything: one locked copy, under one name.
  const lock = readFileSync(join(ROOT, 'tools/pocket-signer/src/lock.js'), 'utf8');
  assert.doesNotMatch(lock, /sessionStorage|indexedDB|document\.cookie|fetch\(|XMLHttpRequest|console\.|innerHTML/);
  assert.deepEqual([...lock.matchAll(/\.setItem\(([^,]+),/g)].map((m) => m[1]), ['STORE_KEY']);
  assert.match(lock, /setItem\(STORE_KEY, JSON\.stringify\(\{ v: 1, address, id: b64\(id\), salt: b64\(salt\), iv: b64\(iv\), locked: b64\(locked\), made: [^}]+\}\)\)/);
  assert.doesNotMatch(lock, /getPrivateKey|backupText|privateKey/, 'lock.js never reads the key itself: KeySession.lockWith encrypts it');
  // "Address shared with <site>" for this tab (src/share-memory.js): sessionStorage only, one name, public data only.
  const share = readFileSync(join(ROOT, 'tools/pocket-signer/src/share-memory.js'), 'utf8');
  assert.doesNotMatch(share, /localStorage|indexedDB|document\.cookie|fetch\(|XMLHttpRequest|console\.|innerHTML|postMessage/);
  assert.doesNotMatch(share, /getPrivateKey|backupText|privateKey|session\b|KeySession/, 'it never sees the key or the session');
  assert.deepEqual([...share.matchAll(/\.setItem\(([^,]+),/g)].map((m) => m[1]), ['SHARE_KEY']);
  assert.match(share, /setItem\(SHARE_KEY, JSON\.stringify\(\{ v: 1, origin, address \}\)\)/);
});

test('the ?koin= link for test chains only works when the page runs on this computer, never on mainnet', () => {
  const app = readFileSync(new URL('../app/app.js', import.meta.url), 'utf8');
  assert.match(app, /const TEST_ALLOWED = \['127\.0\.0\.1', 'localhost'\]\.includes\(location\.hostname\);/);
  assert.match(app, /const TEST_KOIN = TEST_ALLOWED \? new URLSearchParams\(location\.search\)\.get\('koin'\) : null;/);
  assert.match(app, /isMainnetChainId\(chainId\) \? KOIN_MAINNET : \(TEST_KOIN \|\| /);
  assert.equal(app.match(/TEST_KOIN/g).length, 2, 'used in one place only');
});

test('the address-bar check sits right above the key box, every time', () => {
  const html = readFileSync(join(ROOT, 'tools/pocket-signer/app/index.html'), 'utf8');
  // One line, with the "Why?" fold right under it, then the key box (redesign 2026-12-22: said once, next to the box).
  assert.match(html, /<p class="address-check">Only type your key at <strong>pocket-signer\.pages\.dev<\/strong>\. Check the address bar first\.<\/p>\s*<details class="why">\s*<summary>Why\?<\/summary>\s*<p>[^<]*close the tab[^<]*<\/p>\s*<\/details>\s*<label for="key-input">/);
  assert.equal(html.match(/address-check/g).length, 1);
  assert.equal(html.match(/pocket-signer\.pages\.dev/g).length, 1, 'the address rule is said once, next to the key box');
  // The first screen: two pills only (the scoreboard asked for a short first screen); hidden once a key is open.
  const facts = html.match(/<ul class="facts"[^>]*>([\s\S]*?)<\/ul>/)[1];
  assert.equal(facts.match(/<li>/g).length, 2);
  assert.match(readFileSync(join(ROOT, 'tools/pocket-signer/app/pocket.css'), 'utf8'), /body\.key-open header \.facts \{ display: none; \}/);
  // The wipe rule is said once, next to Disconnect.
  assert.equal(html.split('How Pocket Signer keeps your key safe')[0].match(/wipe/g).length, 1, 'once on the page (the folded safety notes say it again)');
  assert.match(html, /id="disconnect"[^>]*>Disconnect<\/button>\s*<\/div>\s*<p class="hint" id="idle-note">[^<]*wipe the key/);
});

test('Cloudflare headers: never in a frame, no opener cut (the Connect wallet link needs it)', async () => {
  const { HEADERS } = await import('../src/export.js');
  assert.match(HEADERS, /^\/\*\n/);
  assert.match(HEADERS, /Content-Security-Policy: frame-ancestors 'none'/);
  assert.match(HEADERS, /X-Frame-Options: DENY/);
  assert.match(HEADERS, /X-Content-Type-Options: nosniff/);
  assert.match(HEADERS, /Referrer-Policy: no-referrer/);
  assert.doesNotMatch(HEADERS, /Cross-Origin-Opener-Policy/);
});

test('the page runs only at its own address (not a Cloudflare <hash>. copy), before anything shows', () => {
  const app = readFileSync(join(ROOT, 'tools/pocket-signer/app/app.js'), 'utf8');
  const at = app.indexOf("if (location.origin !== POCKET_ORIGIN && !['127.0.0.1', 'localhost'].includes(location.hostname)) {");
  assert.ok(at > 0, 'origin check present');
  assert.ok(at < app.indexOf("if (!LINKED) $('page').hidden = false;"), 'before the page is shown');
  assert.match(app.slice(at, at + 400), /throw new Error/);
});

test('AB-144: Pocket Signer is exported only from committed code: a changed file of its own stops the export', { skip: spawnSync('git', ['--version']).status !== 0 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'pocket-git-'));
  const git = (...a) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'init.defaultBranch=main', ...a], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  try {
    git('init', '-q');
    cpSync(new URL('../app/index.html', import.meta.url), join(dir, 'tools', 'pocket-signer', 'app', 'index.html'), { recursive: true });
    writeFileSync(join(dir, 'other.txt'), 'a\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'x');
    const sha = git('rev-parse', 'HEAD');
    assert.equal(sourceCommit(dir), sha);
    writeFileSync(join(dir, 'other.txt'), 'changed\n'); // not Pocket Signer's: still exported, with the commit
    assert.equal(sourceCommit(dir), sha);
    writeFileSync(join(dir, 'tools', 'pocket-signer', 'app', 'index.html'), '<p>changed</p>\n');
    assert.throws(() => sourceCommit(dir), /differ from commit .*Nothing was exported/);
    writeFileSync(join(dir, 'tools', 'pocket-signer', 'app', 'new.js'), 'x\n');
    git('checkout', '-q', '--', '.');
    assert.throws(() => sourceCommit(dir), /differ from commit/, 'a new, uncommitted file counts too');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a real "page not found" page that runs no script, listed in version.json (walk-through, 2026-12-16)', async () => {
  const { NOT_FOUND_HTML } = await import('../src/export.js');
  assert.doesNotMatch(NOT_FOUND_HTML, /<script|script-src|<input|<form/i);
  assert.match(NOT_FOUND_HTML, /Content-Security-Policy" content="default-src 'none'/);
  assert.match(NOT_FOUND_HTML, /<a href="\/">Open Pocket Signer<\/a>/);
});
