// The Every token, graded page in a real browser (Chromium). The page reads only grades.json from this site:
// the test serves a known list in its place, and blocks every other request (no node, no other site).
// Not part of "npm test". Run it with:  npm run test:token-grades  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { GRADES_STANDARD } from '../src/token-grades.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const NOW = Date.now();
const ABC = 'abcdefghijkmnopqrstuvwxyz'; // base58 letters, for made-up addresses
const T = {
  good: '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9',
  risky: '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh',
  scam: '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj',
  waiting: '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL',
  sneaky: '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ',
};
const LIST = {
  standard: GRADES_STANDARD, chainId: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', scannedTo: 41649700, generatedAt: NOW,
  tokens: [
    { address: T.good, symbol: 'GOOD', name: 'Good token', firstHeight: 300, letter: 'A', score: 95, worst: [{ level: 'unknown', title: 'Holders: could not be read' }], pool: 'afp', checkedAt: NOW - 2 * 3_600_000 },
    { address: T.risky, symbol: 'RISK', name: 'Risky token', firstHeight: 200, letter: 'D', score: 45, worst: [{ level: 'bad', title: 'One wallet holds 92%' }, { level: 'warn', title: 'The owner can mint more' }], pool: 'koindx', checkedAt: NOW - 600_000 },
    { address: T.scam, symbol: 'USDT', name: 'Tether', firstHeight: 100, letter: 'F', score: 30, worst: [{ level: 'bad', title: 'Look-alike of vUSDT' }], pool: 'afp', checkedAt: NOW - 600_000 },
    { address: T.waiting, symbol: 'WAIT', name: 'Not graded yet', firstHeight: 400 },
    { address: T.sneaky, symbol: '<img src=x onerror=1>', name: '<b>bold</b>', firstHeight: 50, letter: 'C', score: 60, worst: [{ level: 'warn', title: '<script>alert(1)</script>' }], pool: null, checkedAt: NOW - 600_000 },
  ],
};

test('token-grades page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/token-grades/`;

  async function open(query = '', list = LIST) {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    await page.route(`${base}grades.json`, (route) => route.fulfill({ contentType: 'application/json', body: typeof list === 'string' ? list : JSON.stringify(list) }));
    await page.goto(`${base}${query}`);
    return { page, seen, node };
  }
  const symbols = (page) => page.$$eval('#tokens .grade-row strong', (els) => els.map((e) => e.textContent));

  await t.test('the grade wall: a tile per grade with its count, best grades first, nothing read from a node', async () => {
    const { page, seen, node } = await open();
    await page.waitForSelector('#tokens:not([hidden])');
    const tiles = await page.$$eval('#wall .grade-tile', (els) => els.map((e) => [e.dataset.grade, e.querySelector('.tile-count').textContent]));
    assert.deepEqual(tiles, [['A', '1'], ['B', '0'], ['C', '1'], ['D', '1'], ['F', '1'], ['waiting', '1']]);
    assert.ok(await page.locator('#ungraded').isHidden(), 'only shown while no token has a grade');
    assert.deepEqual(await symbols(page), ['GOOD', '<img src=x onerror=1>', 'RISK', 'USDT', 'WAIT']);
    assert.match(await page.textContent('#status'), /5 tokens · 4 graded so far/);
    assert.match(await page.textContent('#unread'), /The one A token was graded without a full look at who holds/);
    assert.deepEqual(await page.$$eval('.grade-row', (els) => els.filter((e) => /Holders not checked/.test(e.textContent)).map((e) => e.dataset.address)), [T.good]);
    assert.equal(await page.$$eval('#spread span', (els) => els.length), 5);
    assert.equal(node.calls.length, 0, 'the page never reads the chain');
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('each row: reasons as text, report card link, a swap button only for a graded token with a pool that is not an F', async () => {
    const { page, seen } = await open();
    await page.waitForSelector('#tokens:not([hidden])');
    const row = (a) => page.locator(`.grade-row[data-address="${a}"]`);
    assert.match(await row(T.risky).textContent(), /One wallet holds 92%.*The owner can mint more/);
    assert.match(await row(T.risky).textContent(), /Checked 10 min ago/);
    assert.equal(await row(T.good).locator('a', { hasText: 'Full report card' }).getAttribute('href'), `../token-report-card/?token=${T.good}`);
    const swap = await row(T.good).locator('a', { hasText: 'Swap on A Few Pools' }).getAttribute('href');
    const u = new URL(swap);
    assert.equal(u.origin, 'https://afewpools.com');
    assert.equal(u.searchParams.get('to'), T.good);
    assert.equal(u.searchParams.get('ref'), 'tools');
    assert.equal(await row(T.good).locator('a', { hasText: 'Swap' }).getAttribute('rel'), 'noopener noreferrer');
    assert.equal(await row(T.scam).locator('a', { hasText: 'Swap' }).count(), 0, 'no buy button on an F');
    assert.equal(await row(T.waiting).locator('a', { hasText: 'Swap' }).count(), 0);
    assert.match(await row(T.waiting).textContent(), /Waiting for its first grade/);
    // Text from the list stays text.
    assert.equal(await page.locator('#tokens img, #tokens script, #tokens b').count(), 0);
    assert.match(await row(T.sneaky).textContent(), /<script>alert\(1\)<\/script>/);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('tap a grade, search, pool only and sort', async () => {
    const { page } = await open();
    await page.waitForSelector('#tokens:not([hidden])');
    await page.click('#wall [data-grade="F"]');
    assert.deepEqual(await symbols(page), ['USDT']);
    assert.equal(await page.getAttribute('#wall [data-grade="F"]', 'aria-pressed'), 'true');
    await page.click('#wall [data-grade="D"]');
    assert.deepEqual(await symbols(page), ['RISK', 'USDT']);
    assert.match(await page.textContent('#status'), /2 of 5 tokens/);
    await page.click('#wall [data-grade="F"]');
    await page.click('#wall [data-grade="D"]');
    await page.check('#pool-only');
    assert.deepEqual(await symbols(page), ['GOOD', 'RISK', 'USDT']);
    await page.uncheck('#pool-only');
    await page.fill('#find', 'risky');
    await page.waitForFunction(() => document.querySelectorAll('#tokens .grade-row').length === 1);
    assert.deepEqual(await symbols(page), ['RISK']);
    await page.fill('#find', 'no such token');
    await page.waitForFunction(() => /No token matches/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#tokens').isHidden());
    await page.fill('#find', '');
    await page.selectOption('#sort', 'new');
    await page.waitForFunction(() => document.querySelector('#tokens strong')?.textContent === 'WAIT');
    assert.deepEqual(await symbols(page), ['WAIT', 'GOOD', 'RISK', 'USDT', '<img src=x onerror=1>']);
    await page.close();
  });

  await t.test('a link can open with a grade, search and pool filter picked', async () => {
    const { page } = await open('?grade=a,d&pool=1&sort=name');
    await page.waitForSelector('#tokens:not([hidden])');
    assert.deepEqual(await symbols(page), ['GOOD', 'RISK']);
    assert.ok(await page.isChecked('#pool-only'));
    await page.close();
  });

  await t.test('a long list shows 60 at a time', async () => {
    const many = { ...LIST, tokens: Array.from({ length: 130 }, (_, i) => ({ ...LIST.tokens[0], address: `1${'A'.repeat(25)}${ABC[Math.floor(i / 25)]}${ABC[i % 25]}`, symbol: `T${i}` })) };
    const { page } = await open('', many);
    await page.waitForSelector('#tokens:not([hidden])');
    assert.equal(await page.locator('#tokens .grade-row').count(), 60);
    await page.click('#more');
    assert.equal(await page.locator('#tokens .grade-row').count(), 120);
    await page.click('#more');
    assert.equal(await page.locator('#tokens .grade-row').count(), 130);
    assert.ok(await page.locator('#more').isHidden());
    await page.close();
  });

  await t.test('a damaged or missing list: one plain message, nothing shown', async () => {
    for (const bad of ['not json', JSON.stringify({ ...LIST, tokens: [{ ...LIST.tokens[0], letter: 'Z' }] })]) {
      const { page, seen } = await open('', bad);
      await page.waitForFunction(() => /did not load/.test(document.querySelector('#status').textContent));
      assert.ok(await page.locator('#tokens').isHidden());
      assert.deepEqual(seen.dialogs, []);
      await page.close();
    }
  });
});
