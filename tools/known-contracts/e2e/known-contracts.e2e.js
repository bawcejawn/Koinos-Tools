// The known contracts page in a real browser (Chromium), against a pretend node: never touches mainnet.
// Not part of "npm test". Run it with:  npm run test:known-contracts  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { fakeNode } from '../test/fake-node.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const LIST = JSON.parse(readFileSync(new URL('../../../site/known-contracts/mainnet.json', import.meta.url), 'utf8'));
const AFP = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const ROUTER = '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s';

test('known contracts page', { timeout: 5 * 60_000 }, async (t) => {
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

  async function open(query, codes, chainId) {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    const node = fakeNode(codes, chainId);
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
    for (const url of ['https://api.koinos.io', 'http://127.0.0.1:8280']) {
      await page.route(`${url}/**`, async (route) => {
        const res = await node.fetchFn(url, { body: route.request().postData() });
        return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(await res.json()) });
      });
    }
    await page.goto(`http://127.0.0.1:${port}/known-contracts/${query}`);
    await page.waitForSelector('#list .card, #list p');
    return { page, errors, node };
  }

  await t.test('lists every contract, A Few Pools first; search finds by address and project', async () => {
    const codes = Object.fromEntries(LIST.contracts.map((c) => [c.address, c.codeSha256]));
    const { page, errors, node } = await open('', codes);
    assert.equal(await page.locator('#list .card').count(), LIST.contracts.length);
    assert.equal(await page.locator('#list .card h3').first().textContent(), 'A Few Pools pool contract');
    assert.equal(await page.locator('#list .card').first().locator('a', { hasText: 'Try it in the playground' }).getAttribute('href'), `../contract-playground/?address=${LIST.contracts[0].address}`);
    assert.equal(node.calls.length, 0, 'nothing is read from a node until the check');
    await page.fill('#query', AFP);
    assert.equal(await page.locator('#list .card').count(), 1);
    await page.fill('#query', 'koincity');
    assert.equal(await page.locator('#list .card').count(), 2);
    await page.fill('#query', 'zzzz');
    assert.match(await page.textContent('#list'), /does not make it bad, only unknown/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('what its code can do: on each known contract, and for any mainnet address from the code audit', async () => {
    const { page, errors, node } = await open('', {});
    await page.waitForSelector('#list .audit');
    await page.fill('#query', '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz'); // not on the known list: Koinos Nicknames
    await page.waitForSelector('#list .card .audit');
    const text = await page.textContent('#list');
    assert.match(text, /Koinos Nicknames/);
    assert.match(text, /Not on the known list/);
    assert.match(text, /What its code can do/);
    await page.fill('#query', '1BTQCpospHJRA7VAtZ4wvitdcqYCvkwBCD'); // a KoinCity template token
    await page.waitForSelector('#list .card .audit');
    assert.match(await page.textContent('#list'), /KoinCity token template[\s\S]*Made its coins once, at launch[\s\S]*No one can replace its code/);
    assert.equal(node.calls.length, 0, 'the audit is a file on this site: no node is read');
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('check against the chain: same code, an expected change and an unexpected one', async () => {
    const codes = Object.fromEntries(LIST.contracts.map((c) => [c.address, c.codeSha256]));
    codes[AFP] = 'e'.repeat(64);
    codes[ROUTER] = 'f'.repeat(64);
    const { page, errors } = await open('', codes);
    await page.click('#check');
    await page.waitForFunction(() => /Done/.test(document.querySelector('#status').textContent));
    assert.match(await page.textContent('#status'), /2 differ from the list/);
    const cards = page.locator('#list .card');
    assert.match(await cards.nth(0).textContent(), /Code changed.*expected: update the list/);
    assert.equal(await cards.nth(0).locator('.pill-warning').count(), 1);
    assert.match(await page.locator('#list .card', { hasText: 'KoinDX' }).textContent(), /Find out why/);
    assert.equal(await page.locator('#list .card', { hasText: 'KoinDX' }).locator('.pill-danger').count(), 1);
    assert.match(await page.locator('#list .card', { hasText: 'Trade Koinos' }).textContent(), /Same code/);
    assert.deepEqual(errors, []);
    await page.close();
  });

  await t.test('local test chain: every contract is "not on this chain"', async () => {
    const { page } = await open('?network=local', {}, 'local');
    assert.equal(await page.getAttribute('details.advanced', 'open'), '');
    await page.click('#check');
    await page.waitForFunction(() => /Done/.test(document.querySelector('#status').textContent));
    assert.equal(await page.locator('#list .pill-danger').count(), LIST.contracts.length);
    await page.close();
  });
});
