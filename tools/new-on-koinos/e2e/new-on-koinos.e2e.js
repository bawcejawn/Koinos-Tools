// The New on Koinos page in a real browser (Chromium). The page reads only new.json from this site: the test
// serves a known list in its place and blocks every other request (no node, no other site).
// Not part of "npm test". Run it with:  npm run test:new-on-koinos  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { NEW_STANDARD } from '../src/new-on-koinos.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const NOW = Date.now();
const H = 3_600_000;
const A = {
  token: '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9',
  copy: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK',
  plain: '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj',
  old: '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh',
};
const MAKER = '1HGN9h47CzoFwU2bQZwe6BYoX4TM6pXc4b';
const LIST = {
  standard: NEW_STANDARD, chainId: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==', scannedTo: 41700000, asOf: NOW, days: 30,
  items: [
    { kind: 'upgrade', address: A.plain, height: 41699000, time: NOW - 1 * H, title: 'Contract with one-off code', uploads: 3, sameCode: 0, flags: [] },
    { kind: 'token', address: A.copy, height: 41698000, time: NOW - 2 * H, title: 'Ether (ETH)', symbol: 'ETH', grade: 'F', maker: MAKER, makerMade: 1, sameCode: 4, flags: ['copied-name', 'famous-name', 'new-maker'] },
    { kind: 'token', address: A.token, height: 41600000, time: NOW - 3 * 24 * H, about: true, title: 'Bun token (BUN)', symbol: 'BUN', grade: 'A', maker: MAKER, makerMade: 5, sameCode: 10, flags: [] },
    { kind: 'contract', address: A.old, height: 41000000, time: NOW - 20 * 24 * H, title: 'Contract with one-off code', sameCode: 0, flags: ['new-code'] },
  ],
};

test('new-on-koinos page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/new-on-koinos/`;

  async function open(query = '', list = LIST) {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site });
    await page.route(`${base}new.json`, (route) => route.fulfill({ contentType: 'application/json', body: typeof list === 'string' ? list : JSON.stringify(list) }));
    await page.goto(`${base}${query}`);
    await page.waitForFunction(() => !/Loading/.test(document.querySelector('#status').textContent));
    return { page, seen, node };
  }
  const shown = (page) => page.$$eval('#feed .new-card', (els) => els.map((e) => e.dataset.address));
  const stats = (page) => page.$$eval('#counts .stat', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));

  await t.test('the last week by default, grouped by day, with counts and nothing read from a node', async () => {
    const { page, seen, node } = await open();
    assert.deepEqual(await shown(page), [A.plain, A.copy, A.token]);
    assert.deepEqual(await stats(page), ['2new tokens', '0new contracts', '1upgrades', '1with warning signs']);
    const days = await page.$$eval('#feed .new-day h3', (els) => els.map((e) => e.textContent));
    assert.ok(days.length >= 2 && ['Today', 'Yesterday'].includes(days[0]), days.join());
    assert.equal(await page.getAttribute('[data-hours="168"]', 'aria-pressed'), 'true');
    assert.equal(await page.getAttribute('.new-tools a.feed-link', 'href'), 'feed.xml', 'the RSS feed is beside the filters');
    assert.match(await page.textContent('#status'), /3 shown · up to block 41,700,000/);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('a card: kind, warning signs in words, grade, maker, and the right links', async () => {
    const { page } = await open();
    const copy = page.locator(`.new-card[data-address="${A.copy}"]`);
    const text = await copy.textContent();
    assert.match(text, /New token/);
    assert.match(text, /Ether \(ETH\)/);
    assert.match(text, /Graded F on its report card/);
    assert.match(text, /Another token already uses this name/);
    assert.match(text, /Uses the name of a coin from another chain/);
    assert.match(text, /The wallet that made it never made anything before/);
    assert.match(text, /their first contract/);
    assert.equal(await copy.locator('.grade-badge').textContent(), 'F');
    assert.equal(await copy.locator('a', { hasText: 'What is it?' }).getAttribute('href'), `../chain-memory/?address=${A.copy}`);
    assert.equal(await copy.locator('a', { hasText: 'Report card' }).getAttribute('href'), `../token-report-card/?token=${A.copy}`);
    assert.equal(await copy.locator(`a[href="../chain-memory/?address=${MAKER}"]`).count(), 1);
    const old = page.locator(`.new-card[data-address="${A.token}"]`);
    assert.match(await old.textContent(), /about /, 'an estimated time says so');
    assert.match(await old.textContent(), /has made 5 contracts/);
    const up = page.locator(`.new-card[data-address="${A.plain}"]`);
    assert.match(await up.textContent(), /Upgrade \(upload 3\)/);
    assert.equal(await up.locator('a', { hasText: 'Report card' }).count(), 0, 'no report card for a contract');
    await page.close();
  });

  await t.test('an old list says so before the cards; a fresh one does not; uploads of one day are one card', async () => {
    const fresh = await open();
    assert.ok(await fresh.page.isHidden('#old'));
    await fresh.page.close();
    const back = 16 * 24 * H;
    const first = { ...LIST.items[0], time: NOW - back - 1000 };
    const old = { ...LIST, asOf: NOW - back, items: [first, { ...first, height: first.height - 1, time: first.time - 1000 }] };
    const { page, seen } = await open('', old);
    assert.match(await page.textContent('#old'), /This list is from 16 days ago, so anything newer is missing/);
    assert.match(await page.textContent('#status'), /16 days ago/);
    assert.deepEqual(await shown(page), [A.plain]);
    assert.match(await page.textContent('#feed'), /2 uploads that day/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('a maker with many contracts is no warning; the same code uploaded again that day is one card with the others listed', async () => {
    const made = (address, over = {}) => ({ kind: 'contract', address, height: 41699500, time: NOW - 1000, title: 'Likely: Same code as a build in Justyoureverydaynormalguybob/koinos-pq', maker: MAKER, makerMade: 41, sameCode: 188, code: '0123456789abcdef', flags: ['busy-maker'], ...over });
    const { page, seen } = await open('', { ...LIST, items: [made(A.plain), made(A.old), made(A.token, { code: 'fedcba9876543210', flags: ['new-code'] }), made(A.copy, { code: 'aaaaaaaaaaaaaaaa', flags: ['new-code'] })] });
    assert.deepEqual(await shown(page), [A.plain, A.token, A.copy], 'two unknown programs with one title stay two cards, each with its warning');
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0, `a long title makes the page too wide at ${width} px`);
    }
    const first = page.locator(`.new-card[data-address="${A.plain}"]`);
    assert.equal(await first.locator('.why-warn').count(), 0, 'many contracts is a fact, not a warning');
    assert.match(await first.textContent(), /has made 41 contracts/);
    assert.match(await first.textContent(), /1 more with the very same code/);
    assert.equal(await first.locator(`details a[href="../chain-memory/?address=${A.old}"]`).count(), 1);
    assert.deepEqual(await stats(page), ['0new tokens', '3new contracts', '0upgrades', '2with warning signs']);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('pick the time, the kind and only warning signs', async () => {
    const { page } = await open();
    await page.click('[data-hours="24"]');
    assert.deepEqual(await shown(page), [A.plain, A.copy]);
    await page.click('[data-hours="720"]');
    assert.deepEqual(await shown(page), [A.plain, A.copy, A.token, A.old]);
    await page.click('[data-kind="token"]');
    assert.deepEqual(await shown(page), [A.copy, A.token]);
    assert.equal(await page.getAttribute('[data-kind="token"]', 'aria-pressed'), 'true');
    await page.check('#warnings');
    assert.deepEqual(await shown(page), [A.copy]);
    await page.click('[data-kind="all"]');
    assert.deepEqual(await shown(page), [A.copy, A.old]);
    await page.click('[data-kind="upgrade"]');
    assert.deepEqual(await shown(page), []);
    assert.match(await page.textContent('#status'), /Nothing risky new here in this time/);
    await page.close();
  });

  await t.test('a link can open with picks made', async () => {
    const { page } = await open('?kind=contract&hours=720&warnings=1');
    assert.deepEqual(await shown(page), [A.old]);
    assert.ok(await page.isChecked('#warnings'));
    await page.close();
  });

  await t.test('text from the list stays text', async () => {
    const sneaky = { ...LIST, items: [{ ...LIST.items[1], title: 'Evil (EVIL)', symbol: 'EVIL' }] };
    sneaky.items[0].title = 'Evil (EVIL)';
    const { page } = await open('', sneaky);
    assert.equal(await page.locator('#feed img, #feed script').count(), 0);
    await page.close();
    // A title with markup does not pass the list check, so the page shows nothing from it.
    const bad = { ...LIST, items: [{ ...LIST.items[1], title: '<img src=x onerror=alert(1)>' }] };
    const { page: p2, seen } = await open('', bad);
    assert.match(await p2.textContent('#status'), /did not load/);
    assert.equal(await p2.locator('#feed .new-card').count(), 0);
    assert.deepEqual(seen.dialogs, []);
    await p2.close();
  });

  await t.test('a damaged list: one plain message', async () => {
    const { page } = await open('', 'not json');
    assert.match(await page.textContent('#status'), /did not load/);
    assert.ok(await page.locator('#status.bad').count());
    await page.close();
  });

  await t.test('no email alerts (no GitHub timers, 2026-12-10): the page says so and offers no recipe', async () => {
    const { page } = await open();
    assert.equal(await page.locator('#alert-recipe').count(), 0);
    assert.match(await page.textContent('main'), /There are no email alerts/);
    assert.doesNotMatch(await page.textContent('main'), /gh issue create/);
    await page.close();
  });
});
