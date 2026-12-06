// The book as an app, in a real browser (Playwright's Chromium): the exported site (as on
// sams-koinos-book.github.io) is served on 127.0.0.1. It checks the install details the browser reads,
// that the book opens again with no internet after one visit, Get the app's steps, and Share.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { BOOK_ORIGIN, exportBook } from '../src/export.js';

let tmp;
let server;
let base;
let browser;

before(async () => {
  tmp = mkdtempSync(join(tmpdir(), 'book-app-'));
  buildSite({ out: join(tmp, 'lib') });
  exportBook({ out: join(tmp, 'site'), lib: join(tmp, 'lib') });
  server = createSiteServer(join(tmp, 'site'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
  rmSync(tmp, { recursive: true, force: true });
});

async function open(options = {}) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
  const page = await context.newPage();
  const problems = [];
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.goto(base);
  await page.waitForSelector('.spread');
  return { context, page, problems };
}

test('the browser can install it: the manifest and its icons load under the page\'s own rules', async () => {
  const { context, page, problems } = await open();
  try {
    const manifest = await page.evaluate(async () => {
      const link = document.querySelector('link[rel="manifest"]');
      const res = await fetch(link.href);
      return { type: res.headers.get('content-type'), body: await res.json() };
    });
    assert.match(manifest.type, /manifest\+json/);
    assert.equal(manifest.body.display, 'standalone');
    for (const icon of manifest.body.icons) {
      const res = await page.request.get(new URL(icon.src, base).href);
      assert.equal(res.status(), 200, icon.src);
    }
    assert.equal(await page.getAttribute('meta[name="theme-color"]', 'content'), '#5b3cc4');
    assert.deepEqual(problems, []);
  } finally {
    await context.close();
  }
});

test('after one visit the book opens with no internet', async () => {
  const { context, page, problems } = await open();
  try {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForSelector('.spread');
    assert.equal(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)), true, 'the offline copy is in charge');
    const cached = await page.evaluate(async () => {
      const names = await caches.keys();
      const urls = [];
      for (const n of names) for (const r of await (await caches.open(n)).keys()) urls.push(r.url);
      return { names, urls };
    });
    assert.equal(cached.names.length, 1);
    assert.match(cached.names[0], /^sams-book-[0-9a-f]{16}$/);
    assert.ok(cached.urls.every((u) => u.startsWith(base)), 'only this site\'s files are kept');
    assert.ok(cached.urls.some((u) => u.endsWith('/lib/koilib/koinos.min.js')));

    await context.setOffline(true);
    await page.reload();
    await page.waitForSelector('.spread');
    assert.match(await page.textContent('h1'), /Sam's Big Koinos Day/);
    await page.click('#next');
    await page.waitForSelector('.spread');
    assert.ok((await page.textContent('.words')).trim().length > 10, 'pages turn offline');
    await page.goto(`${base}?from=home-screen`);
    await page.waitForSelector('.spread');
    assert.deepEqual(problems.filter((p) => !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(p)), []);
  } finally {
    await context.close();
  }
});

test('Get the app shows plain steps when the browser has no install button; Share copies the book\'s link', async () => {
  const { context, page } = await open({ permissions: ['clipboard-read', 'clipboard-write'] });
  try {
    await page.evaluate(() => { delete Navigator.prototype.share; });
    await page.click('#get-app');
    const help = await page.textContent('#app-help');
    assert.match(help, /home screen/i);
    assert.match(help, /Install app|Add to Home/);
    await page.click('#app-help button');
    assert.equal(await page.$('#app-help'), null);
    await page.click('#share-book');
    assert.match(await page.textContent('#app-help'), new RegExp(`Link copied: ${BOOK_ORIGIN}`));
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), BOOK_ORIGIN);
  } finally {
    await context.close();
  }
});

test('on an iPhone, Get the app gives the Safari steps', async () => {
  const { context, page } = await open({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  try {
    await page.click('#get-app');
    const help = await page.textContent('#app-help');
    assert.match(help, /Share button/);
    assert.match(help, /Add to Home Screen/);
  } finally {
    await context.close();
  }
});
