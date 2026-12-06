// The picture book's own site (tools/book-site): the exported files, the links to the tools, the guest wallet
// rule (nothing else on the book's origin), and the page that forwards the old address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { BOOK_ORIGIN, FORWARD_HTML, TOOLS_SITE, exportBook, forwardBook } from '../src/export.js';

const parseCsp = (text) => new Map(text.split(';').map((p) => p.trim().split(/\s+/)).filter(([n]) => n).map(([n, ...v]) => [n, v]));
const root = fileURLToPath(new URL('../../../', import.meta.url));

test('the export is the book, the few shared files it loads, and nothing else', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'book-site-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const lib = join(tmp, 'lib');
  buildSite({ out: lib });
  const out = join(tmp, 'out');
  const files = exportBook({ out, lib });
  const bookFiles = readdirSync(join(root, 'site', 'book'));
  for (const f of bookFiles) assert.ok(files.includes(f), f);
  assert.ok(files.includes('assets/wallet.js') && files.includes('tools.json') && files.includes('lib/koilib/koinos.min.js'));
  assert.ok(files.includes('lib/koilib/LICENSE') && files.includes('LICENSE') && files.includes('.nojekyll'));
  // No other page shares the book's origin: one HTML file, and no tool code beyond the wallet bar.
  assert.deepEqual(files.filter((f) => f.endsWith('.html')), ['index.html']);
  assert.deepEqual(files.filter((f) => f.startsWith('assets/')), ['assets/shell.js', 'assets/site-map.js', 'assets/style.css', 'assets/wallet.js']);
  assert.equal(files.length, bookFiles.length + 5 + 8 + 3);

  // Tool links go to the Koinos Tools site; everything the book loads stays on its own site.
  assert.equal(readFileSync(join(out, 'where.js'), 'utf8').match(/TOOLS_BASE = '([^']+)'/)[1], TOOLS_SITE);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  assert.match(html, new RegExp(`<a class="back" href="${TOOLS_SITE}" target="_blank"`));
  const csp = parseCsp(html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1]);
  assert.deepEqual(csp.get('connect-src'), ["'self'"]);
  assert.deepEqual(csp.get('script-src'), ["'self'"]);
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const u = m[1];
    if (/^https:/.test(u)) continue;
    const local = u.replace(/^\.\.\//, '').replace(/^\.\//, '');
    assert.ok(existsSync(join(out, local)), `${u} resolves to a file on the book's site`);
  }
  // Only where.js differs from the source (and the back link in index.html).
  for (const f of bookFiles.filter((x) => !['where.js', 'index.html'].includes(x))) {
    assert.equal(readFileSync(join(out, f), 'utf8'), readFileSync(join(root, 'site', 'book', f), 'utf8'), f);
  }
});

test('the book links to tools only through where.js', () => {
  const book = readFileSync(join(root, 'site', 'book', 'book.js'), 'utf8');
  assert.doesNotMatch(book, /href = [`'"]\.\.\//, 'a tool link that skips TOOLS_BASE');
  assert.match(readFileSync(join(root, 'site', 'book', 'where.js'), 'utf8'), /export const TOOLS_BASE = '\.\.\/';/);
});

test('the old address forwards to the book\'s own site', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'book-forward-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const dir = join(tmp, 'book');
  forwardBook(dir);
  assert.deepEqual(readdirSync(dir), ['index.html']);
  assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), FORWARD_HTML);
  assert.match(FORWARD_HTML, new RegExp(`<meta http-equiv="refresh" content="0; url=${BOOK_ORIGIN}">`));
  const csp = parseCsp(FORWARD_HTML.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1]);
  assert.equal(csp.get('script-src'), undefined, 'no scripts at all');
  assert.doesNotMatch(FORWARD_HTML, /<script/);
});

test('the Pages build forwards the old book address after the tests and the site build', () => {
  const pages = readFileSync(join(root, '.github', 'workflows', 'pages.yml'), 'utf8');
  assert.match(pages, /npm run book:forward/);
  assert.ok(pages.indexOf('npm run build:site') < pages.indexOf('npm run book:forward'));
  assert.ok(pages.indexOf('npm run book:forward') < pages.indexOf('upload-pages-artifact'));
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts['book:forward'], 'node tools/book-site/src/export.js --forward site/book');
  assert.equal(pkg.scripts['book:export'], 'npm run build:site && node tools/book-site/src/export.js --out tools/book-site/out');
});

test('the hub shows the book\'s own address with a Copy button', async () => {
  const { readFile } = await import('node:fs/promises');
  const hub = await readFile(new URL('../../../site/index.html', import.meta.url), 'utf8');
  assert.match(hub, new RegExp(`<code id="book-link">${BOOK_ORIGIN}</code>`));
  assert.match(hub, /<button type="button" class="copy" data-copy="book-link">/);
  assert.match(hub, /<script type="module" src="\.\/assets\/copy\.js"><\/script>/);
});

test('every module wallet.js imports is exported with it, so the book site loads', async () => {
  const { SHARED } = await import('../src/export.js');
  const { readFileSync } = await import('node:fs');
  const sent = new Set(SHARED.map(([from]) => from));
  const seen = ['assets/wallet.js'];
  for (const file of seen) {
    const src = readFileSync(new URL(`../../../site/${file}`, import.meta.url), 'utf8');
    for (const [, rel] of src.matchAll(/^import[^'"]*['"](\.\/[^'"]+)['"]/gm)) {
      const dep = `assets/${rel.slice(2)}`;
      assert.ok(sent.has(dep), `${file} imports ${dep}: add it to SHARED`);
      if (!seen.includes(dep)) seen.push(dep);
    }
  }
});
