// The Report a scam page in a real browser (Chromium). Every request outside the test's own site is blocked:
// the page reads only its own reports.json, never a node, and "Open the report form" only opens a GitHub tab.
// Not part of "npm test". Run it with:  npm run test:report-scam  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { buildReports } from '../src/report-scam.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const SCAM = '1AFMFjbSzpnK58xbwt6cyAnhLF77qm5FeC'; // a real address shape, only as text
const CLEAN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const issue = (number, kind, target, reason) => ({ number, labels: ['scam-confirmed'], created_at: '2026-12-08T10:00:00Z',
  body: `### What is it?\n\n${kind}\n\n### Address or link\n\n${target}\n\n### What kind of scam?\n\n${reason}` });
const FILE = buildReports([
  issue(3, 'A token', SCAM, 'Fake airdrop or giveaway'),
  issue(4, 'A website', 'https://k0indx.com/claim', 'Fake website'),
], { updated: '2026-12-08' });

async function openPage(browser, site, url, { file = FILE } = {}) {
  const page = await browser.newPage();
  const seen = watchPage(page);
  const node = await pretendNode(page, { site });
  await page.route('**/report-scam/reports.json', (route) => (file === null
    ? route.fulfill({ status: 500, body: 'down' })
    : route.fulfill({ contentType: 'application/json', body: JSON.stringify(file) })));
  // Record what "Open the report form" opens instead of leaving for GitHub.
  await page.addInitScript(() => {
    window.__opened = [];
    window.open = (...args) => { window.__opened.push(args); return null; };
  });
  await page.goto(url);
  return { page, seen, node };
}

test('report-scam page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/report-scam/`;

  await t.test('lists every checked report, and a search finds a reported address or site', async () => {
    const { page, seen, node } = await openPage(browser, site, base);
    await page.waitForFunction(() => /2 checked reports/.test(document.querySelector('#status').textContent));
    assert.equal(await page.locator('#reports li').count(), 2);
    assert.match(await page.textContent('#updated'), /2026-12-08/);
    await page.fill('#q', SCAM);
    assert.match(await page.textContent('#status'), /Reported as a scam/);
    const text = await page.textContent('#reports');
    assert.match(text, /fake airdrop or giveaway/);
    assert.match(text, /Report #3/);
    assert.equal(await page.getAttribute('#reports a', 'href'), 'https://github.com/bawcejawn/Koinos-Tools/issues/3');
    assert.equal(await page.getAttribute('#reports a', 'rel'), 'noopener noreferrer');
    await page.fill('#q', 'https://www.K0INDX.com/anything');
    assert.match(await page.textContent('#status'), /Reported as a scam/);
    assert.match(await page.textContent('#reports'), /k0indx\.com/);
    assert.equal(node.calls.length, 0, 'no node is read');
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('not reported: says so plainly, and fills the report form', async () => {
    const { page, seen } = await openPage(browser, site, `${base}?q=claim-free-koin.xyz`);
    await page.waitForFunction(() => /Not reported here/.test(document.querySelector('#status').textContent));
    assert.equal(await page.inputValue('#target'), 'claim-free-koin.xyz');
    assert.equal(await page.inputValue('#kind'), 'site');
    await page.selectOption('#reason', 'fake-site');
    await page.click('#open');
    const opened = await page.evaluate(() => window.__opened);
    assert.equal(opened.length, 1);
    const [href, target, features] = opened[0];
    const u = new URL(href);
    assert.equal(u.origin + u.pathname, 'https://github.com/bawcejawn/Koinos-Tools/issues/new');
    assert.equal(u.searchParams.get('template'), 'scam-report.yml');
    assert.equal(u.searchParams.get('kind'), 'A website');
    assert.equal(u.searchParams.get('target'), 'claim-free-koin.xyz');
    assert.equal(u.searchParams.get('reason'), 'Fake website');
    assert.equal(target, '_blank');
    assert.equal(features, 'noopener,noreferrer');
    assert.match(await page.textContent('#report-status'), /GitHub opened in a new tab/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('typing a site first and an address after it: the kind follows, so the form never refuses a good address', async () => {
    const { page, seen } = await openPage(browser, site, base);
    await page.waitForFunction(() => /checked reports/.test(document.querySelector('#status').textContent));
    await page.fill('#q', 'claim-free-koin.xyz');
    assert.equal(await page.inputValue('#kind'), 'site');
    assert.match(await page.getAttribute('a[data-check="official-links"]', 'href'), /\?link=claim-free-koin\.xyz$/);
    await page.fill('#q', CLEAN);
    assert.equal(await page.inputValue('#kind'), 'token');
    assert.ok((await page.getAttribute('a[data-check="contract-safety"]', 'href')).endsWith(`?address=${CLEAN}`));
    await page.selectOption('#kind', 'wallet');
    await page.fill('#target', CLEAN);
    assert.equal(await page.inputValue('#kind'), 'wallet', 'a kind the person picked is kept');
    await page.click('#open');
    assert.match(await page.textContent('#report-status'), /GitHub opened in a new tab/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('no GitHub account: a warning to paste in a chat, never sent, said to be unchecked', async () => {
    const { page, seen } = await openPage(browser, site, base);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.waitForFunction(() => /checked reports/.test(document.querySelector('#status').textContent));
    await page.click('#copy-warning');
    assert.match(await page.textContent('#report-status'), /starts with 1/);
    await page.fill('#target', 'https://claim-free-koin.xyz/now');
    await page.click('#copy-warning');
    await page.waitForFunction(() => /Copied/.test(document.querySelector('#report-status').textContent));
    assert.match(await page.textContent('#report-status'), /does not reach our list/);
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /website may be a scam: claim-free-koin\[\.\]xyz[\s\S]*nobody has checked it yet/);
    assert.equal((await page.evaluate(() => window.__opened)).length, 0);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('the report form refuses a bad address, and an address already reported', async () => {
    const { page } = await openPage(browser, site, base);
    await page.waitForFunction(() => /checked reports/.test(document.querySelector('#status').textContent));
    await page.selectOption('#kind', 'token');
    await page.fill('#target', 'not an address');
    await page.click('#open');
    assert.match(await page.textContent('#report-status'), /starts with 1/);
    await page.fill('#target', SCAM);
    await page.click('#open');
    assert.match(await page.textContent('#report-status'), /already reported/);
    await page.fill('#target', CLEAN);
    await page.click('#open');
    assert.equal((await page.evaluate(() => window.__opened)).length, 1);
    await page.close();
  });

  await t.test('chain or person text is shown as text, and a damaged or missing list is refused', async () => {
    const tampered = { ...FILE, reports: [{ kind: 'site', target: '<img src=x onerror=alert(1)>', reason: 'other', issue: 1 }] };
    const { page, seen } = await openPage(browser, site, base, { file: tampered });
    await page.waitForFunction(() => /did not load/.test(document.querySelector('#status').textContent));
    assert.equal(await page.locator('#reports li').count(), 0);
    assert.equal(await page.locator('#reports img').count(), 0);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
    const down = await openPage(browser, site, base, { file: null });
    await down.page.waitForFunction(() => /did not load/.test(document.querySelector('#status').textContent));
    await down.page.close();
  });

  await t.test('the real committed list loads', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site });
    await page.goto(base);
    await page.waitForFunction(() => /checked report|No checked reports yet/.test(document.querySelector('#status').textContent));
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
