// A block in wallet history used to print the word "null" under every "Made block" line, because the
// page handed a missing transaction link to the browser. This test uses a saved mainnet read (no
// network, no key) and checks the word is gone. Not part of "npm test" by itself; the wallet-history
// CI job runs it. Needs Playwright's Chromium.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { MAINNET_CHAIN_ID } from '../../wallet-scanner/src/scanner.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const fx = JSON.parse(readFileSync(new URL('../test/fixtures/mainnet-2026-12-05.json', import.meta.url), 'utf8'));

test('a made block does not print the word null', { timeout: 120_000 }, async (t) => {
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  const outside = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith(`http://127.0.0.1:${port}`)) return route.continue();
    if (url.startsWith('https://api.koinos.io')) {
      const body = route.request().postDataJSON();
      const { method, params, id } = body;
      let result = null;
      if (method === 'chain.get_chain_id') result = { chain_id: MAINNET_CHAIN_ID };
      else if (method === 'account_history.get_account_history') {
        const from = params.seq_num === undefined ? Infinity : Number(params.seq_num);
        result = { values: fx.producer.history.values.filter((v) => Number(v.seq_num) <= from).slice(0, params.limit) };
      } else if (method === 'transaction_store.get_transactions_by_id') result = { transactions: [] };
      else if (method === 'block_store.get_blocks_by_id') result = { block_items: [] };
      const payload = result === null
        ? { jsonrpc: '2.0', id, error: { message: `not used here: ${method}` } }
        : { jsonrpc: '2.0', id, result };
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(payload) });
    }
    outside.push(url);
    return route.abort('internetdisconnected');
  });
  await page.goto(`http://127.0.0.1:${port}/wallet-history/`);
  await page.fill('#owner', fx.producer.owner);
  await page.click('#show');
  await page.waitForSelector('#items li');
  const text = await page.textContent('#items');
  assert.match(text, /Made block/);
  assert.doesNotMatch(text, /null/);
  assert.match(await page.textContent('#summary'), /\d+ blocks? made/, 'the answer says what happened');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true);
  assert.deepEqual(outside, []);
  assert.deepEqual(errors, []);
  await page.close();
});
