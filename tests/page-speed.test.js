// scripts/page-speed.js: the publish step that names each page's scripts up front and lets the page show before the
// big wallet library. It must never change which scripts run, or their order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { END, START, moduleGraph, speedUp, speedUpSite, staticImports } from '../scripts/page-speed.js';

const SITE = fileURLToPath(new URL('../site/', import.meta.url));
const srcs = (html) => [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);

test('staticImports: imports and re-exports, several lines long too; never a later import() or a comment', () => {
  assert.deepEqual(staticImports(`import './a.js';
import { b,
  c } from "../b.js";
import d, * as e from './d.js';
export * from './f.js';
export { g } from './g.js';
// import './no1.js';
/* import './no2.js'; */
const later = await import('./no3.js');
import x from 'package';`), ['./a.js', '../b.js', './d.js', './f.js', './g.js']);
});

test('a made-up page: every script named once, libraries deferred in the same order, and running it twice changes nothing', (t) => {
  const site = mkdtempSync(join(tmpdir(), 'page-speed-'));
  t.after(() => rmSync(site, { recursive: true, force: true }));
  const put = (path, text) => { mkdirSync(dirname(join(site, path)), { recursive: true }); writeFileSync(join(site, path), text); };
  put('assets/a.js', "import './b.js';\nimport '../../outside.js';\nimport './missing.js';");
  put('assets/b.js', "import './a.js';"); // a circle
  put('one/app.js', "import { a } from '../assets/a.js';");
  put('one/index.html', `<head>
  <script src="../lib/long/index.js"></script>
  <script src="../lib/koilib/koinos.min.js"></script>
  <script type="module" src="app.js"></script>
  <script src="../lib/kondor-js/kondor.min.js"></script>
</head>`);
  put('two/index.html', '<head><meta http-equiv="refresh" content="0"></head>');
  assert.equal(speedUpSite(site), 1, 'a page with no script is left alone');
  const html = readFileSync(join(site, 'one/index.html'), 'utf8');
  assert.match(html, /<script defer src="\.\.\/lib\/long\/index\.js">[\s\S]*<script defer src="\.\.\/lib\/koilib\/koinos\.min\.js">/);
  assert.match(html, /<script src="\.\.\/lib\/kondor-js/, 'a library after the page\'s own script keeps its place in time');
  assert.deepEqual([...html.matchAll(/modulepreload" href="([^"]+)"/g)].map((m) => m[1]), ['../assets/a.js', '../assets/b.js']);
  assert.equal(speedUpSite(site), 0);
});

test('every real page keeps its scripts and their order, and every script named up front exists', () => {
  let pages = 0;
  let maps = 0;
  for (const d of readdirSync(SITE, { withFileTypes: true })) {
    const file = join(SITE, d.name, 'index.html');
    if (!d.isDirectory() || ['lib', 'assets', 'book'].includes(d.name) || !existsSync(file)) continue;
    const html = readFileSync(file, 'utf8');
    const fast = speedUp(html, file, SITE);
    assert.deepEqual(srcs(fast), srcs(html), d.name);
    assert.equal(fast.replace(new RegExp(`\\n {2}${START}[\\s\\S]*?${END}`), '').replaceAll('<script defer ', '<script '), html.replaceAll('<script defer ', '<script '), `${d.name}: nothing else changed`);
    for (const [, href] of fast.matchAll(/modulepreload" href="([^"]+)"/g)) assert.ok(existsSync(resolve(dirname(file), href)), `${d.name}: ${href}`);
    if (/assets\/wallet\.js/.test(html)) assert.match(fast, /href="\.\.\/assets\/shell\.js"/, d.name);
    // Older browsers ignore an import map that comes after a module or a preload: the page would never start.
    const map = fast.indexOf('type="importmap"');
    if (map >= 0) {
      maps += 1;
      assert.ok(map < fast.indexOf('rel="modulepreload"'), `${d.name}: the import map comes before every preload`);
      assert.ok(map < fast.indexOf('type="module"'), `${d.name}: the import map comes before every module`);
    }
    pages += 1;
  }
  assert.ok(maps > 20, `${maps} pages with an import map`);
  assert.ok(pages > 80, `${pages} pages`);
  assert.ok(moduleGraph(SITE, [join(SITE, 'assets/wallet.js')]).length >= 8);
});

test('the last step of every publish runs it', () => {
  assert.match(readFileSync(new URL('../tools/search-previews/scripts/build.js', import.meta.url), 'utf8'), /speedUpSite\(SITE\)/);
  const { site } = JSON.parse(readFileSync(new URL('../scripts/publish-steps.json', import.meta.url), 'utf8'));
  assert.deepEqual(site.at(-1), ['search-previews', 'feeds']);
});
