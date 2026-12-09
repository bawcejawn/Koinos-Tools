// The Partner links page in a real browser (Chromium). Nothing outside the test's own site is reachable.
// Not part of "npm test". Run it with:  npm run test:partner-links  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { cards } from '../src/partner-links.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));

test('partner-links page', { timeout: 5 * 60_000 }, async (t) => {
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

  await t.test('every service is a card with its label and a safe link; nothing is read from outside', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const outside = [];
    page.on('request', (r) => { if (!r.url().startsWith(site)) outside.push(r.url()); });
    await pretendNode(page, { site });
    await page.goto(`${site}/partner-links/`);
    await page.waitForSelector('#partners li.partner');
    const shown = await page.$$eval('#partners li.partner', (lis) => lis.map((li) => ({
      id: li.id, label: li.querySelector('.tie').textContent, href: li.querySelector('h3 a').getAttribute('href'),
      target: li.querySelector('h3 a').target, rel: li.querySelector('h3 a').rel,
    })));
    assert.deepEqual(shown.map((s) => s.id), cards().map((c) => c.id));
    for (const [i, s] of shown.entries()) {
      assert.equal(s.label, cards()[i].label);
      assert.equal(s.target, '_blank');
      assert.equal(s.rel, 'noopener noreferrer');
    }
    assert.match(shown.find((s) => s.id === 'koinly').label, /pays us nothing/);
    assert.deepEqual(outside, []);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
