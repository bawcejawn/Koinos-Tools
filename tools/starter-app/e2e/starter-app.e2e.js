// The Starter app page in a real browser (Chromium): the copy-paste command and file list. No node is read.
// Not part of "npm test". Run it with:  npm run test:starter-app  (needs Playwright's Chromium).
// The template app itself, sending on a local chain, is in template-app.e2e.js (needs Docker).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { watchPage } from '../../kit/testing/pretend-node.js';
import { FILES } from '../src/starter-app.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('starter-app page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const site = `http://127.0.0.1:${server.address().port}`;

  await t.test('the command follows the folder name; a bad name is refused in words', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const nodeCalls = [];
    page.on('request', (r) => { if (r.method() === 'POST') nodeCalls.push(r.url()); });
    await page.goto(`${site}/starter-app/`);
    assert.match(await page.textContent('#command'), /^npx\.cmd --yes degit@2\.8\.4 bawcejawn\/Koinos-Tools\/tools\/starter-app\/template my-koinos-app; cd my-koinos-app; npm\.cmd install; npm\.cmd start$/);
    assert.match(await page.textContent('#command-unix'), /^npx --yes degit@2\.8\.4 .* npm start$/);
    await page.fill('#folder', 'coffee-shop');
    assert.match(await page.textContent('#command'), / coffee-shop; cd coffee-shop;/);
    await page.fill('#folder', 'my app; del *');
    assert.match(await page.textContent('#folder-status'), /folder name/);
    assert.equal(await page.textContent('#command'), '', 'no line to copy until the name is fixed');
    assert.equal(await page.textContent('#command-unix'), '');
    await page.fill('#folder', 'coffee-shop');
    assert.match(await page.textContent('#command'), / coffee-shop; cd coffee-shop;/);
    assert.equal(await page.locator('#files li').count(), FILES.length);
    assert.equal(await page.getAttribute('#demo', 'href'), '../lib/starter-app/');
    assert.deepEqual(nodeCalls, [], 'the page reads no node');
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('the demo opens: the app on this site, waiting for Connect', async () => {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // The demo reads mainnet; here no request may leave this computer except to the preview's site, which is stopped.
    await page.route(/^https:\/\//, (route) => route.abort());
    await page.goto(`${site}/lib/starter-app/`);
    await page.waitForSelector('#wallet button.kit-connect');
    assert.equal(await page.textContent('#app-name'), 'My Koinos app');
    assert.match(await page.getAttribute('#swap', 'href'), /^https:\/\/afewpools\.com\/swap\.html\?from=19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK&to=17t977jJZ7DYKPQsjqtStbpvmde1DditXW/);
    assert.ok(await page.isDisabled('#send'), 'Send waits for a wallet');
    await page.waitForFunction(() => document.querySelector('#network').textContent.length > 0);
    assert.match(await page.textContent('#network'), /Could not reach the node/);
    assert.deepEqual(errors, []);
    await page.close();
  });
});
