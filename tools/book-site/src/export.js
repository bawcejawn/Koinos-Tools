// The picture book's own site (Carl, 2026-12-06): the book is published at https://sams-koinos-book.pages.dev/,
// its own origin, so no other page can read the guest wallet kept in the browser's storage. Its source stays in
// this repo (site/book/, with all its tests); this script makes the site's files:
//
//   node tools/book-site/src/export.js --out tools/book-site/out   the book's site, ready to copy into the
//                                                                  sams-koinos-book.pages.dev repository
//   node tools/book-site/src/export.js --forward site/book          (Pages build only) replaces the book on the
//                                                                  Koinos Tools site with a page that forwards
//
// The book sits at the root of its site, so its "../assets/", "../lib/" and "../tools.json" resolve to
// /assets/, /lib/ and /tools.json there. Links to the tools go to the Koinos Tools site (where.js).

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const BOOK_ORIGIN = 'https://sams-koinos-book.pages.dev/';
export const TOOLS_SITE = 'https://koinos-tools.pages.dev/';

// [from (under site/), to (under the book's site)]. The pinned bundles come from site/lib (npm run build:site).
export const SHARED = [
  ['assets/style.css', 'assets/style.css'],
  ['assets/wallet.js', 'assets/wallet.js'],
  // wallet.js imports the site shell; it skips the book's page, but the import must resolve
  ['assets/shell.js', 'assets/shell.js'],
  ['assets/why-off.js', 'assets/why-off.js'],
  // wallet.js also imports the hidden-egg spots; they skip the book's page too
  ['assets/egg-spots.js', 'assets/egg-spots.js'],
  ['assets/pocket-link.js', 'assets/pocket-link.js'],
  ['assets/site-map.js', 'assets/site-map.js'],
  ['assets/topics.js', 'assets/topics.js'],
  ['assets/signs.js', 'assets/signs.js'], // the drawings the shell and the wallet button use
  ['assets/spots.js', 'assets/spots.js'],
  ['assets/families.js', 'assets/families.js'],
  ['assets/ref-links.js', 'assets/ref-links.js'],
  ['assets/search.js', 'assets/search.js'], // shell.js's search box; not drawn on the book's pages
  // shell.js imports the hub's app set-up (manifest, offline copy); it never runs on the book's pages
  ['assets/install.js', 'assets/install.js'],
  // wallet.js: the way out when Kondor never answers a signing request
  ['assets/kondor-wait.js', 'assets/kondor-wait.js'],
  ['tools.json', 'tools.json'],
];
export const LIB = [
  'long/index.js', 'long/LICENSE',
  'koilib/koinos.min.js', 'koilib/koinos.min.js.LICENSE.txt', 'koilib/LICENSE',
  'kondor-js/kondor.min.js', 'kondor-js/kondor.min.js.LICENSE.txt', 'kondor-js/LICENSE',
];

const README = `# Sam's Big Koinos Day

The picture book from [Koinos Tools](${TOOLS_SITE}), on its own site: ${BOOK_ORIGIN}

Do not edit these files here. They are made from the book's source in
https://github.com/bawcejawn/Koinos-Tools (site/book/, tested there) by \`npm run book:export\`.

MIT licensed. Bundled: koilib, kondor-js and long (pinned builds, their own MIT/Apache licenses).
`;

export function exportBook({ out, root = ROOT, lib = join(root, 'site', 'lib') } = {}) {
  if (!out) throw new TypeError('out is required');
  const site = join(root, 'site');
  // After `npm run book:forward` (the Pages build), site/book is only a forwarding page: exporting that would make the
  // book's own site forward to itself forever. Export from a clean checkout, before book:forward.
  const index = join(site, 'book', 'index.html');
  if (!existsSync(index) || isForwardPage(readFileSync(index, 'utf8')) || !existsSync(join(site, 'book', 'chapters.js'))) {
    throw new Error('site/book is the forwarding page, not the book (book:forward ran here). Export the book from a clean checkout, before book:forward.');
  }
  for (const f of LIB) {
    if (!existsSync(join(lib, f))) throw new Error(`lib/${f} is missing: run "npm run build:site" first`);
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const written = [];
  for (const file of readdirSync(join(site, 'book'))) {
    if (file === 'where.js') {
      const text = readFileSync(join(site, 'book', file), 'utf8')
        .replace("export const TOOLS_BASE = '../';", `export const TOOLS_BASE = '${TOOLS_SITE}';`)
        .replace('export const OWN_SITE = false;', 'export const OWN_SITE = true;');
      writeFileSync(join(out, file), text);
    } else if (file === 'index.html') {
      const text = readFileSync(join(site, 'book', file), 'utf8').replace('<a class="back" href="../"', `<a class="back" href="${TOOLS_SITE}"`);
      writeFileSync(join(out, file), text);
    } else cpSync(join(site, 'book', file), join(out, file)); // pictures stay byte for byte
    written.push(file);
  }
  for (const [from, to] of SHARED) {
    mkdirSync(dirname(join(out, to)), { recursive: true });
    cpSync(join(site, from), join(out, to));
    written.push(to);
  }
  for (const f of LIB) {
    mkdirSync(dirname(join(out, 'lib', f)), { recursive: true });
    cpSync(join(lib, f), join(out, 'lib', f));
    written.push(`lib/${f}`);
  }
  // Cloudflare Pages serves 404.html for an address with no file. Without it, it serves the book's front page with
  // 200 for ANY address, so a mistyped link or a missing file looks like the book (walk-through, 2026-12-16; the main
  // site had the same problem: a missing JSON file came back as the home page).
  writeFileSync(join(out, '404.html'), NOT_FOUND_HTML);
  written.push('404.html');
  writeFileSync(join(out, 'sw.js'), serviceWorker(out, written));
  written.push('sw.js');
  writeFileSync(join(out, 'README.md'), README);
  writeFileSync(join(out, 'LICENSE'), readFileSync(join(root, 'LICENSE'), 'utf8'));
  writeFileSync(join(out, '.nojekyll'), '');
  // Cloudflare Pages reads _headers (never served as a file): no other site may show the book in a frame, so the
  // guest wallet's key reveal and the signing steps can't be clickjacked (audit AB-128).
  writeFileSync(join(out, '_headers'), HEADERS);
  written.push('README.md', 'LICENSE', '.nojekyll', '_headers');
  if (isForwardPage(readFileSync(join(out, 'index.html'), 'utf8'))) throw new Error('the exported book index.html forwards elsewhere: refusing');
  return written.sort();
}

/** The book site's "page not found" page: no scripts, a link back to the book. */
export const NOT_FOUND_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
  <meta name="robots" content="noindex">
  <title>Page not found · Sam's Big Koinos Day</title>
  <link rel="stylesheet" href="/assets/style.css">
</head>
<body>
  <main class="guide">
    <h1>📖 This page is not in the book</h1>
    <p>There is nothing at this address. The link may have a typo.</p>
    <p><a href="/">Open the book</a> or <a href="${TOOLS_SITE}">go to Koinos Tools</a>.</p>
  </main>
</body>
</html>
`;

/** Cloudflare Pages headers for every file of the book's site. */
export const HEADERS = `/*
  Content-Security-Policy: frame-ancestors 'none'
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
`;

// The offline copy (the book as an app). Its name carries a fingerprint of every file, so each new version of
// the book makes a new copy and the old one is deleted. Pages are fetched fresh first and the copy is used
// only without internet, so readers always get the newest book when online. Only this site's own files are
// kept: nothing from other sites, and never the guest wallet (it lives in localStorage, not in requests).
/** True for a page that sends the reader elsewhere (the forwarding page). */
export function isForwardPage(html) {
  return /<meta[^>]+http-equiv=["']?refresh/i.test(String(html));
}

export function serviceWorker(out, files) {
  const keep = files.filter((f) => !f.startsWith('.') && f !== 'sw.js').sort();
  const hash = createHash('sha256');
  for (const f of keep) hash.update(f).update('\0').update(readFileSync(join(out, f))).update('\0');
  const version = hash.digest('hex').slice(0, 16);
  return `// Made by tools/book-site (npm run book:export). Do not edit.
const CACHE = 'sams-book-${version}';
const FILES = ${JSON.stringify(['./', ...keep.map((f) => `./${f}`)], null, 2)};

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith('sams-book-') && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request).then((response) => {
    if (response.ok && response.type === 'basic') {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(request, copy));
    }
    return response;
  }).catch(async () => (await caches.match(request, { ignoreSearch: true }))
    ?? (request.mode === 'navigate' ? caches.match('./index.html') : Response.error())));
});
`;
}

export const FORWARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
  <script src="forget.js"></script>
  <meta http-equiv="refresh" content="0; url=${BOOK_ORIGIN}">
  <title>The picture book moved · Koinos Tools</title>
  <link rel="stylesheet" href="../assets/style.css">
</head>
<body>
  <header>
    <a class="back" href="../">← All tools</a>
    <h1>The picture book has its own home now</h1>
  </header>
  <main class="guide">
    <p>Read <a href="${BOOK_ORIGIN}">Sam's Big Koinos Day at ${BOOK_ORIGIN}</a>. It has its own site so your guest
      wallet stays private to the book.</p>
  </main>
</body>
</html>
`;

// Before the book had its own site (6 Dec 2026, about 00:34 to 03:30 UTC) its guest wallet was kept on this
// site's origin. Those keys only ever held practice coins (real claims came later, on the book's own site).
// The forwarding page removes any such key, so no Koinos Tools page can ever read it (audit AB-038).
// It only removes: it never reads the key.
export const FORGET_JS = `// Removes a guest wallet key left on this site by the old picture book (it lives on its own site now).
try { localStorage.removeItem('koinos-tools.book.guest.v1'); } catch (e) { /* storage blocked: nothing kept */ }
`;

// Replaces the book folder of a built Koinos Tools site with the forwarding page.
export function forwardBook(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), FORWARD_HTML);
  writeFileSync(join(dir, 'forget.js'), FORGET_JS);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [flag, path] = process.argv.slice(2);
  if (flag === '--out' && path) console.log(exportBook({ out: path }).join('\n'));
  else if (flag === '--forward' && path) forwardBook(path);
  else {
    console.error('usage: export.js --out <dir> | --forward <site/book>');
    process.exit(2);
  }
}
