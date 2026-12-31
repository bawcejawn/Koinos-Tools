// The Top tokens this week ticker board in a real browser (Chromium). Never touches mainnet: node calls are answered
// by a pretend node holding real mainnet pool answers (tools/pool-depth/test/fixtures.js).
// Not part of "npm test". Run it with:  npm run test:top-tokens  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { fixtureFetch } from '../../pool-depth/test/fixtures.js';
import { SNAPSHOT_FORMAT } from '../src/top-tokens.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

test('top tokens page', { timeout: 5 * 60_000 }, async (t) => {
  const { chromium } = await import('playwright');
  buildSite();
  const server = createSiteServer(SITE);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/top-tokens/`;

  async function open(query = '', { node = fixtureFetch(), down = [], snapshots = null } = {}) {
    const page = await browser.newPage();
    const errors = [];
    const dialogs = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    page.on('console', (m) => { if (m.type() === 'error' && !/404|Failed to load resource|net::ERR/.test(m.text())) errors.push(m.text()); });
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
    if (snapshots) await page.route('**/top-tokens/snapshots.json', (route) => route.fulfill({ contentType: 'application/json', body: JSON.stringify(snapshots) }));
    for (const url of NODES) {
      await page.route(`${url}/**`, async (route) => {
        if (down.includes(url)) return route.abort('connectionrefused');
        const answer = await node.fetchFn(url, { body: route.request().postData() });
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await answer.json()) });
      });
    }
    await page.goto(base + query);
    return { page, errors, dialogs, node };
  }
  const symbols = (page) => page.$$eval('#rows th[scope="row"] > a', (as) => as.map((a) => a.textContent));
  const ready = (page) => page.waitForSelector('#board:not([hidden])', { timeout: 60_000 });

  await t.test('opens by itself: every KOIN pool, biggest first, KOIN prices only and why, links; read calls only', async () => {
    const { page, errors, dialogs, node } = await open();
    await ready(page);
    const rows = await page.locator('#rows tr').count();
    assert.ok(rows >= 8, `${rows} tokens`);
    const depth = await page.$$eval('#rows tr td:nth-child(3)', (tds) => tds.map((td) => Number(td.textContent.replace(/,/g, ''))));
    assert.deepEqual(depth, [...depth].sort((a, b) => b - a), 'KOIN in pools, biggest first');
    assert.equal(await page.getAttribute('th:has(button[data-sort="depth"])', 'aria-sort'), 'descending');
    const usdt = page.locator('#rows tr', { has: page.locator('a', { hasText: /^vUSDT$/ }) });
    assert.ok(await page.locator('button[data-sort="usd"]').isHidden(), 'no dollar column while vUSDT and vUSDC are not sure dollars');
    assert.doesNotMatch(await page.textContent('#rows'), /\$/);
    assert.match(await page.textContent('#no-dollars'), /^Prices are in KOIN only for now\. .*paused since December 12\. See what happened\.$/);
    assert.match(await usdt.locator('td').nth(2).textContent(), /A Few Pools, KoinDX/);
    assert.equal(await usdt.locator('th > a').getAttribute('href'), `../token-report-card/?token=${VUSDT}`);
    const swap = usdt.locator('a', { hasText: 'Swap' });
    assert.match(await swap.getAttribute('href'), /^https:\/\/afewpools\.com\/swap\.html\?.*from=KOIN.*to=vUSDT/);
    assert.equal(await swap.getAttribute('rel'), 'noopener noreferrer');
    assert.equal(await usdt.locator('a', { hasText: 'Chart' }).getAttribute('href'), 'https://koinflow.netlify.app/trade/vUSDT-KOIN');
    assert.match(await page.textContent('#week-note'), /^Collecting prices: /);
    assert.equal(await usdt.locator('td.change').count(), 0, 'no empty This week column: the note says when it appears');
    assert.ok(await page.locator('button[data-sort="week"]').isHidden());
    assert.ok(await page.locator('#movers').isHidden());
    assert.match(await page.textContent('#status'), /tokens, read .*Nothing was signed or sent/);
    assert.ok(node.calls.every((c) => ['chain.get_chain_id', 'chain.read_contract'].includes(c.method)));
    assert.deepEqual(errors, []);
    assert.deepEqual(dialogs, []);
    await page.close();
  });

  await t.test('on a phone the board fits: the pool under the name, no sideways scrolling', async () => {
    const { page, errors } = await open();
    await page.setViewportSize({ width: 390, height: 800 });
    await ready(page);
    const usdt = page.locator('#rows tr', { has: page.locator('a', { hasText: /^vUSDT$/ }) });
    await page.waitForFunction(() => document.querySelector('[data-sort="usd"]').closest('th').hidden);
    assert.doesNotMatch(await usdt.locator('td').first().innerText(), /\$/);
    assert.match(await usdt.locator('th').innerText(), /[\d,]+ KOIN/);
    assert.ok(await usdt.locator('a', { hasText: /^Swap$/ }).isVisible(), 'Swap is in reach without a sideways swipe');
    assert.equal(await usdt.locator('a', { hasText: /^Chart$/ }).count(), 1);
    const wide = await page.$eval('.table-wrap', (w) => w.scrollWidth - w.clientWidth);
    assert.ok(wide <= 0, `the board is ${wide} px too wide`);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('sort by any column, click again to flip; search narrows the board', async () => {
    const { page, errors } = await open();
    await ready(page);
    const old = await open('?sort=usd'); // a shared link from when there were dollars
    await ready(old.page);
    assert.equal(await old.page.getAttribute('th:has(button[data-sort="depth"])', 'aria-sort'), 'descending', 'sorted by the usual column');
    await old.page.close();
    await page.click('button[data-sort="symbol"]');
    const az = await symbols(page);
    assert.deepEqual(az, [...az].sort((a, b) => a.localeCompare(b)));
    assert.match(await page.textContent('button[data-sort="symbol"]'), /▲$/);
    await page.click('button[data-sort="symbol"]');
    assert.deepEqual(await symbols(page), [...az].reverse());
    await page.click('button[data-sort="price"]');
    const prices = await page.$$eval('#rows tr td:nth-child(2)', (tds) => tds.map((td) => Number(td.textContent.replace(/,/g, ''))));
    assert.deepEqual(prices, [...prices].sort((a, b) => b - a));
    await page.fill('#search', 'vusd');
    assert.deepEqual((await symbols(page)).sort(), ['vUSDC', 'vUSDT']);
    await page.fill('#search', 'zzzz');
    assert.match(await page.textContent('#rows'), /No token matches/);
    // Upgrade pass: a starred token stays on top whatever the sort, and is remembered after a reload.
    await page.fill('#search', '');
    await page.click('button[data-sort="symbol"]');
    const last = (await symbols(page)).at(-1);
    await page.click(`#rows tr:last-child button.star`);
    assert.equal((await symbols(page))[0], last);
    assert.equal(await page.getAttribute('#rows tr:first-child button.star', 'aria-pressed'), 'true');
    await page.reload();
    await ready(page);
    assert.equal((await symbols(page))[0], last);
    await page.click('#rows tr:first-child button.star');
    assert.notEqual(await page.getAttribute('#rows tr:first-child button.star', 'aria-pressed'), 'true');
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('a week of saved prices: the change column and the movers fill in', async () => {
    const now = Date.now();
    const first = await open();
    await ready(first.page);
    const usdtPrice = Number((await first.page.locator('#rows tr', { has: first.page.locator('a', { hasText: /^vUSDT$/ }) }).locator('td').first().textContent()).replace(/,/g, ''));
    await first.page.close();
    const snapshots = { format: SNAPSHOT_FORMAT, snapshots: [{ t: now - 7 * 24 * 3600_000, prices: { [VUSDT]: usdtPrice / 2 }, depth: {}, from: { [VUSDT]: 'afp' } }] };
    const { page, errors } = await open('?sort=week', { snapshots });
    await ready(page);
    const usdt = page.locator('#rows tr', { has: page.locator('a', { hasText: /^vUSDT$/ }) });
    assert.match(await usdt.locator('td').nth(1).textContent(), /^\+(99|100)\.\d%$|^\+100%$/);
    assert.equal(await symbols(page).then((s) => s[0]), 'vUSDT', 'sorted by this week from the link');
    assert.ok(await page.locator('#movers').isVisible());
    assert.match(await page.textContent('#movers-up'), /vUSDT/);
    assert.match(await page.textContent('#week-note'), /This week = since/);
    for (const width of [360, 390, 768, 901, 960, 961, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(150);
      const over = await page.$eval('.table-wrap', (w) => [w, w.querySelector('table')].map((x) => x.scrollWidth - x.clientWidth));
      assert.ok(over.every((x) => x <= 0), `at ${width} px the board hides ${over} px: This week must be on the screen`);
      const split = await page.$$eval('#rows td.num', (tds) => tds.filter((td) => { const r = document.createRange(); r.selectNodeContents(td.firstChild); return r.getClientRects().length > 1; }).length);
      assert.equal(split, 0, `at ${width} px a price is broken over two lines`);
      const edge = await page.$eval('#rows tr td.change', (td) => document.querySelector('.table-wrap').getBoundingClientRect().right - td.getBoundingClientRect().right);
      assert.ok(edge >= -1, `at ${width} px This week ends ${-edge} px off the board`);
    }
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('first node down: the second one is used; both down: one plain message', async () => {
    const one = await open('', { down: [NODES[0]] });
    await ready(one.page);
    assert.ok(await one.page.locator('#rows tr').count() >= 8);
    await one.page.close();
    const { page, dialogs } = await open('', { down: NODES });
    await page.waitForFunction(() => /Could not/.test(document.querySelector('#status').textContent), null, { timeout: 60_000 });
    assert.ok(await page.locator('#board').isHidden());
    assert.equal(await page.isDisabled('#refresh'), false);
    assert.deepEqual(dialogs, []);
    await page.close();
  });
});
