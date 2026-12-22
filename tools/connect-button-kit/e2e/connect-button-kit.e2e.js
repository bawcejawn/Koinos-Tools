// The Connect button kit page in a real browser (Chromium), with a stand-in Kondor (window.kondor set before the
// page loads). Nothing reaches a node or a real wallet. Run it with:  npm run test:connect-button-kit  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK'; // a real address shape, only as text

test('connect-button-kit page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/connect-button-kit/`;

  // mode: 'ok' answers with an account, 'never' never answers (Kondor missing), 'no' refuses.
  async function open(mode, query = '') {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.addInitScript((m) => {
      window.kondor = {
        getAccounts: () => (m === 'ok' ? Promise.resolve([{ address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', name: 'main' }])
          : m === 'no' ? Promise.reject(new Error('Request rejected by the user')) : new Promise(() => {})),
        signer: () => { throw new Error('the demo must never ask to sign'); },
      };
    }, mode);
    await page.goto(base + query);
    return { page, seen, node };
  }

  await t.test('Kondor answers: the short address, a plain line, Disconnect; nothing read', async () => {
    const { page, seen, node } = await open('ok');
    assert.equal(await page.locator('#endings .ending').count(), 4, 'every ending is shown before anyone presses');
    assert.equal(await page.locator('#endings button').count(), 0, 'the pictures are not buttons');
    await page.click('#demo .kit-connect');
    await page.waitForFunction(() => /Disconnect/.test(document.querySelector('#demo .kit-connect').textContent));
    assert.equal(await page.textContent('#demo .kit-connect'), '19GYj…jHkK · Disconnect');
    assert.match(await page.textContent('#status'), new RegExp(`address ${ME}\\. That is all it gets: no key\\.`));
    await page.click('#demo .kit-connect');
    assert.equal(await page.textContent('#demo .kit-connect'), 'Connect wallet');
    assert.match(await page.textContent('#demo .kit-line'), /Disconnected/);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('Kondor never answers: the button stops by itself with the install link; Cancel stops sooner', async () => {
    const { page, seen } = await open('never', '?wait=1');
    await page.click('#demo .kit-connect');
    assert.ok(await page.locator('#demo .kit-cancel').isVisible());
    assert.match(await page.textContent('#demo .kit-connect'), /Waiting/);
    await page.waitForFunction(() => /Kondor did not answer/.test(document.querySelector('#demo .kit-line').textContent), null, { timeout: 5000 });
    assert.ok(await page.locator('#demo .kit-install').isVisible());
    assert.equal(await page.getAttribute('#demo .kit-install', 'rel'), 'noopener noreferrer');
    assert.equal(await page.textContent('#demo .kit-connect'), 'Connect wallet');
    assert.ok(await page.locator('#demo .kit-cancel').isHidden());

    await page.goto(base); // 8 seconds by default: Cancel well before
    await page.click('#demo .kit-connect');
    await page.click('#demo .kit-cancel');
    await page.waitForFunction(() => /Cancelled\. Nothing was shared or signed\./.test(document.querySelector('#demo .kit-line').textContent));
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('the wallet says no: a plain line, ready to try again', async () => {
    const { page, seen } = await open('no');
    await page.click('#demo .kit-connect');
    await page.waitForFunction(() => /The wallet said no/.test(document.querySelector('#demo .kit-line').textContent));
    assert.ok(await page.locator('#demo .kit-install').isHidden());
    assert.equal(await page.isDisabled('#demo .kit-connect'), false);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
