// The Event decoder page in a real browser (Chromium), against a pretend mainnet node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:event-decoder  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { READ_METHODS } from '../../kit/src/chain-read.js';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage, MAINNET_CHAIN_ID } from '../../wallet-scanner/src/scanner.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const A = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';
const B = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const STRANGE = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
const TX = (n) => `0x1220${String(n).padStart(64, '0')}`;
const transfer = (from, to, v) => ({ source: KOIN, name: 'koinos.contracts.token.transfer_event', data: bytesToBase64url(encodeMessage([[1, base58Decode(from)], [2, base58Decode(to)], [3, BigInt(v)]])), impacted: [to, from] });
const mint = (to, v) => ({ source: KOIN, name: 'koinos.contracts.token.mint_event', data: bytesToBase64url(encodeMessage([[1, base58Decode(to)], [2, BigInt(v)]])), impacted: [to] });

// KOIN's history: 60 entries, newest first; each a transfer, every 10th a mint, entry 30 reverted.
const ENTRIES = Array.from({ length: 60 }, (_, seq) => ({
  ...(seq ? { seq_num: String(seq) } : {}),
  trx: { transaction: { id: TX(seq) }, receipt: { reverted: seq === 30, events: [seq % 10 === 0 ? mint(A, 100_000_000) : transfer(A, B, 250_000_000)] } },
})).reverse();

const answers = {
  'chain.get_chain_id': { chain_id: MAINNET_CHAIN_ID },
  'account_history.get_account_history': (p) => ({ values: ENTRIES.filter((e) => Number(e.seq_num ?? 0) <= Number(p.seq_num ?? 1e9)).slice(0, p.limit) }),
  'transaction_store.get_transactions_by_id': (p) => ({ transactions: [{ transaction: { id: p.transaction_ids[0] }, containing_blocks: ['0xblock'] }] }),
  'block_store.get_blocks_by_id': { block_items: [{ receipt: { transaction_receipts: [{ id: TX(77), events: [transfer(B, A, 1_000_000_000), { source: STRANGE, name: 'game.win_event', data: 'CgEA' }] }] } }] },
  'chain.get_head_info': { head_topology: { height: '500', id: '0xhead' } },
  'block_store.get_blocks_by_height': { block_items: [{ receipt: { transaction_receipts: [{ id: TX(88), events: [transfer(A, B, 500_000_000)] }], events: [mint(B, 20_000_000)] } }] },
  'chain.get_contract_meta': () => { throw new Error('no meta'); },
  'contract_meta_store.get_contract_meta': () => { throw new Error('no meta'); },
};

test('event decoder page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/event-decoder/`;

  async function open(query = '') {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers });
    await page.goto(base + query);
    return { page, seen, node, context };
  }

  await t.test('a contract: its events in plain words, older ones, a name filter, saved as a file; read calls only', async () => {
    const { page, seen, node, context } = await open();
    await page.fill('#query', KOIN);
    await page.click('#check');
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#status'), /^49 events read/);
    const first = await page.$$eval('#rows tr', (trs) => trs.map((tr) => tr.children[1].textContent));
    assert.match(first[0], new RegExp(`2.5 KOIN moved from ${A} to ${B}`));
    assert.ok(first.some((x) => /1 KOIN created for/.test(x)));
    assert.equal(await page.getAttribute('#rows tr:first-child a', 'href'), `../tx-explainer/?id=${TX(59)}`);
    await page.click('#older');
    await page.waitForFunction(() => /That is all of them/.test(document.querySelector('#status').textContent));
    assert.equal(await page.locator('#rows tr').count(), 59, 'all 60 entries less the reverted one');
    await page.fill('#filter', 'mint');
    assert.equal(await page.locator('#rows tr').count(), 5, 'entry 30 was reverted');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
    const file = JSON.parse(readFileSync(await download.path(), 'utf8'));
    assert.equal(file.standard, 'koinos-events/1');
    assert.equal(file.events.length, 5);
    assert.equal(file.events[0].args.value, '100000000');
    // Upgrade pass: the same events as a spreadsheet.
    const [sheet] = await Promise.all([page.waitForEvent('download'), page.click('#save-csv')]);
    assert.match(sheet.suggestedFilename(), /\.csv$/);
    const csv = readFileSync(await sheet.path(), 'utf8').trim().split('\n');
    assert.equal(csv[0], 'transaction,contract,event,what it says,raw data');
    assert.equal(csv.length, 6);
    for (const c of node.calls) assert.ok(READ_METHODS.includes(c.method), c.method);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await context.close();
  });

  await t.test('a transaction: decoded where a checked ABI fits, raw where none does; a block with its reward', async () => {
    const { page, seen, context } = await open(`?tx=${TX(77)}`);
    await page.waitForSelector('#result:not([hidden])');
    const rows = await page.$$eval('#rows tr', (trs) => trs.map((tr) => tr.children[1].textContent));
    assert.match(rows[0], new RegExp(`10 KOIN moved from ${B} to ${A}`));
    assert.match(rows[1], /no description to read it/);
    assert.match(rows[1], /Raw data: CgEA/);
    await page.fill('#query', '250');
    await page.click('#check');
    await page.waitForFunction(() => /2 events read/.test(document.querySelector('#status').textContent));
    assert.equal(await page.textContent('#rows tr:last-child td:last-child'), 'Block reward');
    assert.deepEqual(seen.errors, []);
    await context.close();
  });

  await t.test('bad input and no node: plain words', async () => {
    const { page, context } = await open();
    await page.fill('#query', 'hello');
    await page.click('#check');
    assert.match(await page.textContent('#status'), /not a Koinos address/);
    await page.fill('#query', '999');
    await page.click('#check');
    await page.waitForFunction(() => /not made yet/.test(document.querySelector('#status').textContent));
    await context.close();
    const p2 = await browser.newPage();
    await pretendNode(p2, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await p2.goto(`${base}?address=${KOIN}`);
    await p2.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#status').textContent));
    assert.ok(await p2.locator('#result').isHidden());
    await p2.close();
  });
});
