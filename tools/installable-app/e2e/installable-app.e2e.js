// Install the hub as an app, in a real browser (Chromium): the manifest, the offline copy (online fresh,
// offline the saved page, an unsaved page shows the "No internet" page), what it never saves, and the page.
// Not part of "npm test". Run it with:  npm run test:installable-app  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('installable app', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  // A copy of the site, so a test can change a file on the "server" and check the app gets the new one.
  const COPY = mkdtempSync(join(tmpdir(), 'installable-app-'));
  cpSync(SITE, COPY, { recursive: true });
  t.after(() => rmSync(COPY, { recursive: true, force: true }));
  const server = createSiteServer(COPY);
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
    await page.goto(`${site}/pay-links/?to=1abc&amount=5&memo=lunch`); // kept by path only
    await page.waitForSelector('body.shell-ready');
    await page.goto(`${site}/token-list/`); // reads its .json list: never kept
    await page.waitForSelector('body.shell-ready');
    await page.waitForTimeout(500);
    const saved = await cached(page);
    assert.ok(saved.includes('/pay-links/'), 'page kept by its path');
    assert.ok(!saved.some((p) => /\?|memo|lunch/.test(p)), 'no link contents kept');
    assert.ok(!saved.some((p) => p.endsWith('.json')), `no data files kept: ${saved.filter((p) => p.endsWith('.json'))}`);
    assert.ok(saved.includes('/glossary/'), saved.join(' '));
    assert.ok(saved.some((p) => p.startsWith('/assets/')));
    assert.ok(!saved.some((p) => p.startsWith('/sign-preview/')), 'the preview add-on and its page are never saved');
    await context.setOffline(true);
    await page.goto(`${site}/glossary/`);
    await page.waitForSelector('body.shell-ready');
    assert.match(await page.title(), /Glossary|glossary|Plain-word/i);
    await page.waitForFunction(() => /saved copy of this page, saved today\. Tools that read/.test(document.querySelector('#offline-note')?.textContent ?? ''));
    // Internet comes back: the page is still the old copy, so the note stays, with a Reload that brings the fresh page.
    await context.setOffline(false);
    await page.waitForFunction(() => /Internet is back, but this is still the saved copy/.test(document.querySelector('#offline-note')?.textContent ?? ''));
    await Promise.all([page.waitForNavigation(), page.click('#offline-note button')]);
    await page.waitForSelector('body.shell-ready');
    assert.equal(await page.$('#offline-note'), null, 'fresh page, no note');
    await context.setOffline(true);
    await page.goto(`${site}/chain-memory/`);
    assert.match(await page.textContent('h1'), /No internet/);
    await context.setOffline(false);
    await page.goto(`${site}/chain-memory/`);
    assert.doesNotMatch(await page.textContent('h1'), /No internet/, 'online again: fresh pages');
    assert.equal(await page.$('#offline-note'), null);
    await context.close();
  });

  await t.test('online, a changed file on the site arrives at once, even after it was saved', async () => {
    const context = await on(await browser.newContext());
    const page = await context.newPage();
    await page.goto(`${site}/glossary/`);
    await ready(page);
    await page.reload();
    await page.waitForSelector('body.shell-ready');
    assert.ok((await cached(page)).includes('/glossary/'));
    const file = join(COPY, 'glossary', 'index.html');
    const { readFileSync } = await import('node:fs');
    writeFileSync(file, readFileSync(file, 'utf8').replace('<h1>', '<h1 data-new="yes">'));
    await page.reload();
    await page.waitForSelector('body.shell-ready');
    assert.equal(await page.getAttribute('h1', 'data-new'), 'yes');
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
    await page.click('details:has(#clear) > summary');
    await page.click('#clear');
    await page.waitForFunction(() => /Nothing saved yet/.test(document.querySelector('#saved').textContent));
    assert.deepEqual(await cached(page), []);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test('"Get the app" on every page: one tap installs where the browser can, else the 3 taps (iPhone too)', async () => {
    // A browser with no install box: the taps.
    let context = await browser.newContext();
    let page = await context.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${site}/glossary/`);
    await page.waitForSelector('.site-app-button');
    assert.match(await page.textContent('.site-app-button'), /Get the app/);
    await page.click('.site-app-button');
    await page.waitForSelector('.site-app-panel:not([hidden])');
    assert.match(await page.textContent('.site-app-title'), /as an app in 3 taps/);
    assert.equal(await page.locator('.site-app-panel li').count(), 3);
    assert.equal(await page.getAttribute('.site-app-panel a', 'href'), `${site}/installable-app/`);
    await page.keyboard.press('Escape');
    assert.equal(await page.isHidden('.site-app-panel'), true);
    await context.close();
    // An iPhone: Safari's Share, Add to Home Screen; only the 📲 shows on a small screen.
    context = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', viewport: { width: 390, height: 800 } });
    page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${site}/`);
    await page.waitForSelector('.site-app-button');
    assert.ok((await page.locator('.site-app-label').boundingBox()).width <= 1, 'the words are out of sight');
    assert.equal(await page.getByRole('button', { name: 'Get the app' }).count(), 1, 'and a screen reader still says them');
    await page.click('.site-app-button');
    await page.waitForSelector('.site-app-panel:not([hidden])');
    assert.match(await page.textContent('.site-app-title'), /iPhone/);
    assert.match(await page.textContent('.site-app-panel'), /Add to Home Screen/);
    await context.close();
    // A browser that can install (Chrome on Android): one tap opens its own install box.
    context = await browser.newContext();
    page = await context.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${site}/glossary/`);
    await page.waitForSelector('.site-app-button');
    await page.evaluate(() => {
      const e = new Event('beforeinstallprompt', { cancelable: true });
      e.prompt = async () => { globalThis.prompted = true; };
      e.userChoice = Promise.resolve({ outcome: 'accepted' });
      dispatchEvent(e);
    });
    await page.click('.site-app-button');
    await page.waitForFunction(() => /Installed/.test(document.querySelector('.site-app-button').textContent));
    assert.equal(await page.evaluate(() => globalThis.prompted), true);
    assert.match(await page.textContent('.site-app-title'), /in your apps/);
    assert.deepEqual(errors, []);
    await context.close();
  });
});
