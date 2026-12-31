// The picture book's own site (tools/book-site): the exported files, the links to the tools, the guest wallet
// rule (nothing else on the book's origin), and the page that forwards the old address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { BOOK_ORIGIN, FORGET_JS, FORWARD_HTML, TOOLS_SITE, HEADERS, exportBook, forwardBook, isForwardPage } from '../src/export.js';
import { BOOK_URL } from '../../../site/book/where.js';
import { publishCommands } from '../../../scripts/test-plan.js';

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
  // No other page shares the book's origin: one HTML file, and no tool code beyond the wallet bar. The only other HTML
  // file is the "page not found" page, which runs no script at all (its CSP allows none), so it can't read the guest wallet.
  assert.deepEqual(files.filter((f) => f.endsWith('.html')), ['404.html', 'index.html']);
  assert.doesNotMatch(readFileSync(join(out, '404.html'), 'utf8'), /<script|script-src/);
  assert.deepEqual(files.filter((f) => f.startsWith('assets/')), ['assets/egg-spots.js', 'assets/families.js', 'assets/install.js', 'assets/kondor-wait.js', 'assets/pocket-link.js', 'assets/ref-links.js', 'assets/search.js', 'assets/shell.js', 'assets/signs.js', 'assets/site-map.js', 'assets/spots.js', 'assets/style.css', 'assets/topics.js', 'assets/wallet.js', 'assets/why-off.js']);
  assert.equal(files.length, bookFiles.length + 16 + 8 + 3 + 1 + 1 + 1); // + sw.js + _headers + 404.html (16 shared files, with signs.js, spots.js, search.js, pocket-link.js, egg-spots.js, ref-links.js, install.js and kondor-wait.js)
  // AB-128: Cloudflare Pages reads _headers: no other site may frame the book (its key reveal and signing steps)
  assert.equal(readFileSync(join(out, '_headers'), 'utf8'), HEADERS);
  assert.match(HEADERS, /^\/\*\n {2}Content-Security-Policy: frame-ancestors 'none'\n {2}X-Frame-Options: DENY\n/);

  // Tool links go to the Koinos Tools site; everything the book loads stays on its own site.
  assert.equal(readFileSync(join(out, 'where.js'), 'utf8').match(/TOOLS_BASE = '([^']+)'/)[1], TOOLS_SITE);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  assert.match(html, new RegExp(`<a class="back" href="${TOOLS_SITE}" target="_blank"`));
  const csp = parseCsp(html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1]);
  assert.deepEqual(csp.get('connect-src'), ["'self'", 'https://api.koinos.io']);
  assert.deepEqual(csp.get('script-src'), ["'self'", "'unsafe-eval'"], 'koilib needs eval for real claims (built-in ABIs only)');
  for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
    const u = m[1];
    if (/^https:/.test(u)) continue;
    const local = u.replace(/^\.\.\//, '').replace(/^\.\//, '');
    assert.ok(existsSync(join(out, local)), `${u} resolves to a file on the book's site`);
  }
  // Only where.js differs from the source (and the back link in index.html).
  for (const f of bookFiles.filter((x) => !['where.js', 'index.html'].includes(x))) {
    assert.ok(readFileSync(join(out, f)).equals(readFileSync(join(root, 'site', 'book', f))), f);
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
  assert.deepEqual(readdirSync(dir).sort(), ['forget.js', 'index.html']);
  assert.equal(readFileSync(join(dir, 'index.html'), 'utf8'), FORWARD_HTML);
  assert.equal(readFileSync(join(dir, 'forget.js'), 'utf8'), FORGET_JS);
  assert.match(FORWARD_HTML, new RegExp(`<meta http-equiv="refresh" content="0; url=${BOOK_ORIGIN}">`));
  const csp = parseCsp(FORWARD_HTML.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1]);
  assert.deepEqual(csp.get('script-src'), ["'self'"], 'only its own one-line script');
  // AB-038: the only script removes a guest key the old book left on this site, before the page forwards, and never reads it
  assert.ok(FORWARD_HTML.indexOf('<script src="forget.js"></script>') < FORWARD_HTML.indexOf('http-equiv="refresh"'));
  assert.equal((FORWARD_HTML.match(/<script/g) ?? []).length, 1);
  assert.match(FORGET_JS, /localStorage\.removeItem\('koinos-tools\.book\.guest\.v1'\)/);
  assert.doesNotMatch(FORGET_JS, /getItem|fetch|XMLHttpRequest|sendBeacon|document\./);
  const store = new Map([['koinos-tools.book.guest.v1', 'old key'], ['other', 'kept']]);
  new Function('localStorage', FORGET_JS)({ removeItem: (k) => store.delete(k) });
  assert.deepEqual([...store.keys()], ['other']);
});

test('a publish forwards the old book address after the tests and the site build', () => {
  const pages = publishCommands().join('\n');
  assert.match(pages, /npm run book:forward/);
  assert.ok(pages.indexOf('npm run build:site') < pages.indexOf('npm run book:forward'));
  assert.ok(pages.indexOf('npm run book:forward') < pages.length);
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

// ---- the book as an app: install, icons, offline copy ----
const pngSize = (buf) => {
  assert.equal(buf.subarray(1, 4).toString('latin1'), 'PNG');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
};

test('the book is an installable app: manifest, icons of the right sizes, and the page links them', () => {
  const book = join(root, 'site', 'book');
  const m = JSON.parse(readFileSync(join(book, 'app.webmanifest'), 'utf8'));
  assert.equal(m.name, "Sam's Big Koinos Day");
  assert.ok(m.short_name.length <= 12, 'short name fits under a home screen icon');
  assert.equal(m.display, 'standalone');
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  for (const icon of m.icons) {
    assert.ok(existsSync(join(book, icon.src)), icon.src);
    if (icon.type === 'image/png') {
      const [w, h] = pngSize(readFileSync(join(book, icon.src)));
      assert.equal(`${w}x${h}`, icon.sizes, icon.src);
    }
  }
  assert.ok(m.icons.some((i) => i.sizes === '192x192') && m.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'));
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
  assert.deepEqual(pngSize(readFileSync(join(book, 'apple-touch-icon.png'))), [180, 180]);
  const html = readFileSync(join(book, 'index.html'), 'utf8');
  assert.match(html, /<link rel="manifest" href="\.\/app\.webmanifest">/);
  assert.match(html, /<link rel="apple-touch-icon" href="\.\/apple-touch-icon\.png">/);
  assert.match(html, /<script type="module" src="\.\/app\.js"><\/script>/);
  const csp = parseCsp(html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1]);
  assert.deepEqual(csp.get('manifest-src'), ["'self'"]);
  assert.deepEqual(csp.get('worker-src'), ["'self'"]);
  assert.deepEqual(csp.get('connect-src'), ["'self'", 'https://api.koinos.io'], 'only the public Koinos node besides itself');
  assert.equal(BOOK_URL, BOOK_ORIGIN, 'Share sends the book\'s own address');
});

test('the offline copy: only on the book\'s own site, lists every file, changes name when the book changes', (t) => {
  const src = readFileSync(join(root, 'site', 'book', 'where.js'), 'utf8');
  assert.match(src, /export const OWN_SITE = false;/, 'no service worker inside Koinos Tools');
  const tmp = mkdtempSync(join(tmpdir(), 'book-sw-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const lib = join(tmp, 'lib');
  buildSite({ out: lib });
  const out = join(tmp, 'out');
  const files = exportBook({ out, lib });
  assert.match(readFileSync(join(out, 'where.js'), 'utf8'), /export const OWN_SITE = true;/);
  const sw = readFileSync(join(out, 'sw.js'), 'utf8');
  const listed = JSON.parse(sw.match(/const FILES = (\[[\s\S]*?\]);/)[1]);
  assert.equal(listed[0], './');
  for (const f of listed.slice(1)) assert.ok(existsSync(join(out, f.slice(2))), f);
  for (const f of files.filter((x) => !x.startsWith('.') && !['sw.js', 'README.md', 'LICENSE', '_headers'].includes(x))) assert.ok(listed.includes(`./${f}`), `${f} is kept for offline`);
  assert.doesNotMatch(sw, /localStorage|https?:\/\//, 'no other site, no wallet storage');
  assert.match(sw, /origin !== self\.location\.origin\) return/, 'requests to other sites are left alone');
  const version = sw.match(/sams-book-([0-9a-f]{16})/)[1];
  // same files -> same name; one changed byte -> a new name
  const again = join(tmp, 'again');
  exportBook({ out: again, lib });
  assert.equal(readFileSync(join(again, 'sw.js'), 'utf8'), sw);
  const changed = join(tmp, 'changed');
  const libCopy = join(tmp, 'lib2');
  buildSite({ out: libCopy });
    appendFileSync(join(libCopy, 'long', 'LICENSE'), '\n');
  exportBook({ out: changed, lib: libCopy });
  assert.notEqual(readFileSync(join(changed, 'sw.js'), 'utf8').match(/sams-book-([0-9a-f]{16})/)[1], version);
});

test('the export refuses a forwarded site/book (book:forward ran), so the book site never forwards to itself', (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'book-site-fwd-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const lib = join(tmp, 'lib');
  buildSite({ out: lib });
  const copy = join(tmp, 'root');
  cpSync(join(root, 'site', 'book'), join(copy, 'site', 'book'), { recursive: true });
  cpSync(join(root, 'LICENSE'), join(copy, 'LICENSE'));
  forwardBook(join(copy, 'site', 'book'));
  assert.throws(() => exportBook({ out: join(tmp, 'out'), root: copy, lib }), /forwarding page/);
  assert.equal(isForwardPage(FORWARD_HTML), true);
  // A real export's front page never forwards.
  const out = join(tmp, 'real');
  exportBook({ out, lib });
  assert.equal(isForwardPage(readFileSync(join(out, 'index.html'), 'utf8')), false);
});

test('the book site has a real "page not found" page, so a wrong address is not the book (walk-through, 2026-12-16)', async () => {
  const { NOT_FOUND_HTML } = await import('../src/export.js');
  assert.match(NOT_FOUND_HTML, /This page is not in the book/);
  assert.match(NOT_FOUND_HTML, /<a href="\/">Open the book<\/a>/);
  assert.doesNotMatch(NOT_FOUND_HTML, /<script/);
  assert.match(NOT_FOUND_HTML, /Content-Security-Policy" content="default-src 'none'/);
  const src = (await import('node:fs')).readFileSync(new URL('../src/export.js', import.meta.url), 'utf8');
  assert.match(src, /writeFileSync\(join\(out, '404\.html'\), NOT_FOUND_HTML\)/);
});
