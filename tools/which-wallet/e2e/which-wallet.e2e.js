// The Which wallet should I use? page in a real browser (Chromium): no node, nothing saved.
// Not part of "npm test". Run it with:  npm run test:which-wallet  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { WALLETS } from '../src/which-wallet.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('which-wallet page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/which-wallet/`;

  await t.test('every wallet card, the rules; answer three questions and get a pick; change an answer', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    await page.goto(base);
    assert.equal(await page.locator('#wallets .ww-card').count(), WALLETS.length);
    for (const a of await page.locator('#wallets a').all()) {
      assert.equal(await a.getAttribute('target'), '_blank');
      assert.equal(await a.getAttribute('rel'), 'noopener noreferrer');
    }
    assert.equal(await page.locator('#rules li').count(), 5);
    assert.ok(await page.locator('#wallets').isHidden(), 'the questions come first');
    await page.click('#all-wallets > summary');
    assert.ok(await page.locator('#wallets').isVisible(), 'every wallet is one tap away');
    assert.ok(await page.locator('#pick').isHidden());
    await page.click('[data-question="device"][data-answer="phone"]');
    await page.click('[data-question="backup"][data-answer="passkey"]');
    assert.ok(await page.locator('#pick').isHidden());
    await page.click('[data-question="use"][data-answer="send"]');
    await page.waitForSelector('#pick:not([hidden])');
    assert.equal(await page.getAttribute('#pick-card .ww-card', 'data-wallet'), 'koin-vault');
    assert.equal(await page.getAttribute('#also-card .ww-card', 'data-wallet'), 'pocket-signer');
    assert.equal(await page.getAttribute('[data-question="backup"][data-answer="passkey"]', 'aria-pressed'), 'true');
    assert.match(page.url(), /device=phone&backup=passkey&use=send/);
    await page.click('[data-question="device"][data-answer="computer"]');
    await page.click('[data-question="backup"][data-answer="seed"]');
    assert.equal(await page.getAttribute('#pick-card .ww-card', 'data-wallet'), 'kondor');
    assert.deepEqual(node.calls, []);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('a shared link opens the same pick; bad answers in a link are ignored', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site });
    await page.goto(`${base}?device=phone&backup=seed&use=build`);
    await page.waitForSelector('#pick:not([hidden])');
    assert.equal(await page.getAttribute('#pick-card .ww-card', 'data-wallet'), 'cli');
    await page.goto(`${base}?device=<b>x</b>&backup=seed&use=apps`);
    assert.ok(await page.locator('#pick').isHidden());
    assert.equal(await page.locator('b').count(), 0);
    await page.close();
  });
});
