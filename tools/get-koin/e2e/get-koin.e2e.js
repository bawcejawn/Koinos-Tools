// The Get KOIN safely page in a real browser (Chromium): never mainnet, no node at all.
// Not part of "npm test". Run it with:  npm run test:get-koin  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { KOIN, OLD_KOIN, ROUTES, VKOIN_ETH } from '../src/get-koin.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('get-koin page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/get-koin/`;

  await t.test('pick a way in, follow its links, read the traps; no node is read', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    await page.goto(base);
    assert.equal(await page.locator('#routes button').count(), ROUTES.length);
    assert.ok(await page.locator('#route').isHidden());
    await page.click('#routes button[data-route="ethereum"]');
    assert.match(await page.textContent('#route-title'), /I have coins on Ethereum/);
    assert.equal(await page.getAttribute('#routes button[data-route="ethereum"]', 'aria-selected'), 'true');
    assert.match(await page.innerText('#route-stop'), /no safe way to move coins from Ethereum to Koinos right now/);
    assert.match(await page.textContent('#route-steps'), /hacked on December 10, 2026/);
    const links = await page.locator('#route-steps a').evaluateAll((as) => as.map((a) => [a.getAttribute('href'), a.target, a.rel]));
    assert.deepEqual(links, [['../vortex-exploit/', '', ''], ['https://koinos.io/get-koin', '_blank', 'noopener noreferrer'], ['../pay-links/', '', '']]);
    assert.match(page.url(), /[?&]way=ethereum/);
    await page.click('#routes button[data-route="exchange"]');
    assert.ok(await page.locator('#route-stop').isHidden(), 'the warning belongs to the Ethereum way only');
    assert.equal(await page.locator('#route-steps li').count(), 5);
    assert.match(await page.textContent('#route-steps'), /network must say Koinos/);
    assert.equal(await page.locator('#traps li').count(), 5);
    assert.match(await page.textContent('#checked'), /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(node.calls, []);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('the address check: real KOIN, old KOIN, vKOIN, a typo, an Ethereum address, nonsense', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site });
    await page.goto(`${base}?way=friend`);
    assert.match(await page.textContent('#route-title'), /A friend will send me some/);
    const ask = async (text) => {
      await page.fill('#address', text);
      await page.press('#address', 'Enter');
      await page.waitForFunction(() => document.querySelector('#status').dataset.kind);
      const r = [await page.getAttribute('#status', 'data-kind'), await page.getAttribute('#status', 'class')];
      await page.evaluate(() => { delete document.querySelector('#status').dataset.kind; });
      return r;
    };
    assert.deepEqual(await ask(KOIN), ['real-koin', 'result good']);
    assert.deepEqual(await ask(OLD_KOIN), ['old-koin', 'result bad']);
    assert.deepEqual(await ask(VKOIN_ETH), ['vkoin-eth', 'result bad']);
    assert.deepEqual(await ask(`${KOIN.slice(0, -1)}J`), ['typo', 'result bad']);
    assert.deepEqual(await ask(`0x${'2'.repeat(40)}`), ['ethereum', 'result bad']);
    assert.deepEqual(await ask('<b>hi</b>'), ['not', 'result bad']);
    assert.equal(await page.locator('#status b').count(), 0);
    await page.close();
  });

  await t.test('a link with an address checks it at once; the look-alike list missing still works', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site });
    await page.route('**/token-list/same-names.json', (route) => route.fulfill({ status: 404, body: 'gone' }));
    await page.goto(`${base}?address=${OLD_KOIN}&way=nope`);
    await page.waitForFunction(() => document.querySelector('#status').dataset.kind === 'old-koin');
    assert.ok(await page.locator('#route').isHidden());
    await page.close();
  });
});
