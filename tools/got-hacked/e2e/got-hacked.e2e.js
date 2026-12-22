// The I think I got hacked page in a real browser (Chromium). Nothing outside the test's own site is reachable.
// Not part of "npm test". Run it with:  npm run test:got-hacked  (needs Playwright's Chromium).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

test('got-hacked page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => { await browser.close(); server.close(); });
  const site = `http://127.0.0.1:${server.address().port}`;

  await t.test('the plan in order; an address fills every step that takes one; ticks count; a typo says so', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    const outside = [];
    page.on('request', (r) => { if (!r.url().startsWith(site)) outside.push(r.url()); });
    await page.goto(`${site}/got-hacked/`);
    await page.waitForSelector('#plan li');
    assert.deepEqual(await page.locator('#plan h3').allTextContents(), ['1. Stop and breathe', '2. Cancel spending rights', '3. Make a new wallet', '4. Move what is left', '5. Check who controls the account', '6. See what happened', '7. Warn others']);
    assert.equal(await page.getAttribute('#step-approvals a', 'href'), '../allowances/');
    const next = () => page.$$eval('.hack-step.is-next', (x) => x.map((li) => li.id));
    assert.deepEqual(await next(), ['step-stop'], 'one step stands out');
    await page.fill('#address', ME);
    await page.click('#use');
    await page.waitForFunction(() => /now opens for this wallet/.test(document.querySelector('#status').textContent));
    assert.equal(await page.getAttribute('#step-approvals a', 'href'), `../allowances/?address=${ME}`);
    assert.equal(await page.getAttribute('#step-move a', 'href'), `../portfolio/?address=${ME}`);
    assert.equal(await page.getAttribute('#step-new-wallet a', 'href'), '../which-wallet/');
    await page.check('#done-stop');
    await page.check('#done-approvals');
    assert.equal(await page.textContent('#plan-count'), '2 of 7 done');
    assert.deepEqual(await next(), ['step-new-wallet']);
    assert.ok(await page.isVisible('#step-new-wallet .now-tag'));
    assert.ok(await page.isVisible('#step-move a'), 'later steps can still be opened');
    await page.fill('#address', '1abc');
    await page.click('#use');
    await page.waitForFunction(() => /not a Koinos address/.test(document.querySelector('#status').textContent));
    assert.equal(await page.getAttribute('#step-approvals a', 'href'), '../allowances/');
    assert.equal(await page.isChecked('#done-stop'), true, 'ticks stay while the page is open');
    // the approvals link opens the allowances page for this wallet
    await page.fill('#address', ME);
    await page.click('#use');
    const [tab] = await Promise.all([page.context().waitForEvent('page'), page.click('#step-approvals a')]);
    await tab.waitForLoadState();
    assert.ok(tab.url().endsWith(`/allowances/?address=${ME}`));
    await tab.close();
    assert.deepEqual(node.calls, []);
    assert.deepEqual(outside, []);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
