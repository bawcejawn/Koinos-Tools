// Install the hub as an app, in a real browser (Chromium): the manifest, the offline copy (online fresh,
// offline the saved page, an unsaved page shows the "No internet" page), what it never saves, and the page.
// Not part of "npm test". Run it with:  npm run test:installable-app  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('installable app', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  // The offline copy is off in browser tests unless a test turns it on (site/assets/install.js).
  const on = async (target) => { await target.addInitScript(() => { globalThis.__koinosToolsSwTest = true; }); return target; };
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = `http://127.0.0.1:${server.address().port}`;
  const ready = (page) => page.evaluate(async () => { await navigator.serviceWorker.ready; return navigator.serviceWorker.controller ? 'controlled' : 'ready'; });
  const cached = (page) => page.evaluate(async () => {
    const out = [];
    for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) out.push(new URL(r.url).pathname);
    return out;
  });

  await t.test('every page links the manifest, and the manifest loads', async () => {
    const page = await on(await browser.newPage());
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${site}/glossary/`);
    await page.waitForSelector('link[rel="manifest"]', { state: 'attached' });
    const href = await page.getAttribute('link[rel="manifest"]', 'href');
    assert.equal(href, `${site}/app.webmanifest`);
    assert.equal((await page.request.get(href)).status(), 200);
    assert.ok(await page.$('link[rel="apple-touch-icon"]'));
    await ready(page);
    assert.deepEqual(errors, [], 'no CSP or script errors');
    await page.close();
  });

  await t.test('offline: a page you opened still opens; one you did not shows the No internet page', async () => {
    const context = await on(await browser.newContext());
    const page = await context.newPage();
    await page.goto(`${site}/glossary/`);
    await ready(page);
    await page.reload(); // now the offline copy controls the page and saves what it loads
    await page.waitForSelector('body.shell-ready');
    await page.goto(`${site}/sign-preview/`); // never saved
    await page.waitForLoadState('load');
    const saved = await cached(page);
    assert.ok(saved.includes('/glossary/'), saved.join(' '));
    assert.ok(saved.some((p) => p.startsWith('/assets/')));
    assert.ok(!saved.some((p) => p.startsWith('/sign-preview/')), 'the preview add-on and its page are never saved');
    await context.setOffline(true);
    await page.goto(`${site}/glossary/`);
    await page.waitForSelector('body.shell-ready');
    assert.match(await page.title(), /Glossary|glossary|Plain-word/i);
    await page.goto(`${site}/chain-memory/`);
    assert.match(await page.textContent('h1'), /No internet/);
    await context.setOffline(false);
    await page.goto(`${site}/chain-memory/`);
    assert.doesNotMatch(await page.textContent('h1'), /No internet/, 'online again: fresh pages');
    await context.close();
  });

  await t.test('browser tests that did not ask get no offline copy', async () => {
    const page = await browser.newPage();
    await page.goto(`${site}/glossary/`);
    await page.waitForSelector('body.shell-ready');
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length), 0);
    await page.close();
  });

  await t.test('the page: install steps where there is no install box, saved count, clear', async () => {
    const context = await on(await browser.newContext());
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${site}/installable-app/`);
    await ready(page);
    await page.reload();
    await page.waitForFunction(() => !/…/.test(document.querySelector('#saved').textContent));
    assert.match(await page.textContent('#state'), /Press the button|can install/);
    await page.click('#install');
    await page.waitForSelector('#steps-box:not([hidden])');
    assert.equal(await page.locator('#steps li').count(), 3);
    assert.match(await page.textContent('#saved'), /files saved on this device/);
    await page.click('#clear');
    await page.waitForFunction(() => /Nothing saved yet/.test(document.querySelector('#saved').textContent));
    assert.deepEqual(await cached(page), []);
    assert.deepEqual(errors, []);
    await context.close();
  });
});
