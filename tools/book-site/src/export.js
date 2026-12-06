// The picture book's own site (Carl, 2026-12-06): the book is published at https://sams-koinos-book.github.io/,
// its own origin, so no other page can read the guest wallet kept in the browser's storage. Its source stays in
// this repo (site/book/, with all its tests); this script makes the site's files:
//
//   node tools/book-site/src/export.js --out tools/book-site/out   the book's site, ready to copy into the
//                                                                  sams-koinos-book.github.io repository
//   node tools/book-site/src/export.js --forward site/book          (Pages build only) replaces the book on the
//                                                                  Koinos Tools site with a page that forwards
//
// The book sits at the root of its site, so its "../assets/", "../lib/" and "../tools.json" resolve to
// /assets/, /lib/ and /tools.json there. Links to the tools go to the Koinos Tools site (where.js).

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const BOOK_ORIGIN = 'https://sams-koinos-book.github.io/';
export const TOOLS_SITE = 'https://bawcejawn.github.io/Koinos-Tools/';

// [from (under site/), to (under the book's site)]. The pinned bundles come from site/lib (npm run build:site).
export const SHARED = [
  ['assets/style.css', 'assets/style.css'],
  ['assets/wallet.js', 'assets/wallet.js'],
  // wallet.js imports the site shell; it skips the book's page, but the import must resolve
  ['assets/shell.js', 'assets/shell.js'],
  ['assets/site-map.js', 'assets/site-map.js'],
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
  for (const f of LIB) {
    if (!existsSync(join(lib, f))) throw new Error(`lib/${f} is missing: run "npm run build:site" first`);
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const written = [];
  for (const file of readdirSync(join(site, 'book'))) {
    let text = readFileSync(join(site, 'book', file), 'utf8');
    if (file === 'where.js') text = text.replace("export const TOOLS_BASE = '../';", `export const TOOLS_BASE = '${TOOLS_SITE}';`);
    if (file === 'index.html') text = text.replace('<a class="back" href="../"', `<a class="back" href="${TOOLS_SITE}"`);
    writeFileSync(join(out, file), text);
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
  writeFileSync(join(out, 'README.md'), README);
  writeFileSync(join(out, 'LICENSE'), readFileSync(join(root, 'LICENSE'), 'utf8'));
  writeFileSync(join(out, '.nojekyll'), '');
  written.push('README.md', 'LICENSE', '.nojekyll');
  return written.sort();
}

export const FORWARD_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'">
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

// Replaces the book folder of a built Koinos Tools site with the forwarding page.
export function forwardBook(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), FORWARD_HTML);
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
