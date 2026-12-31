// The Big holder moves page in a real browser (Chromium), against a pretend mainnet node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:big-holder-moves  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { READ_METHODS } from '../../kit/src/chain-read.js';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage, MAINNET_CHAIN_ID } from '../../wallet-scanner/src/scanner.js';
import { AFP_POOL, ENTRY } from '../src/big-holder-moves.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const T = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
const A = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';
const B = '1Mpmf2ERhjYpX7CCiM11WERuM4j17uT1sr';
const ev = (name, fields) => ({ source: T, name, data: bytesToBase64url(encodeMessage(fields)) });
const transfer = (from, to, v) => ev('token.transfer_event', [[1, base58Decode(from)], [2, base58Decode(to)], [3, BigInt(v)]]);
const num = (n) => bytesToBase64url(n ? encodeMessage([[1, BigInt(n)]]) : new Uint8Array());
const text = (s) => bytesToBase64url(encodeMessage([[1, new TextEncoder().encode(s)]]));
const TX = (n) => `0x1220${String(n).padStart(64, '0')}`;

// 3,000 entries of small moves, with a big sell into A Few Pools at 2,900, a big buy out of it at 2,500 and a big
// wallet-to-wallet move at 100 (only found after Read further back).
const ENTRIES = Array.from({ length: 3000 }, (_, n) => ({
  ...(n ? { seq_num: String(n) } : {}),
  trx: { transaction: { id: TX(n) }, receipt: { events: [n === 2900 ? transfer(A, AFP_POOL, 40_000) : n === 2500 ? transfer(AFP_POOL, B, 10_000) : n === 100 ? transfer(A, B, 300_000) : transfer(A, B, 10)] } },
})).reverse();

const answers = {
  'chain.get_chain_id': { chain_id: MAINNET_CHAIN_ID },
  'chain.read_contract': (p) => ({ result: p.entry_point === ENTRY.totalSupply ? num(1_000_000) : p.entry_point === ENTRY.symbol ? text('KOINDX') : num(0) }),
  'account_history.get_account_history': (p) => ({ values: ENTRIES.filter((e) => Number(e.seq_num ?? 0) <= Number(p.seq_num ?? 1e9)).slice(0, p.limit) }),
  'transaction_store.get_transactions_by_id': (p) => ({ transactions: [{ containing_blocks: [`0xb${p.transaction_ids[0]}`] }] }),
  'block_store.get_blocks_by_id': { block_items: [{ block: { header: { timestamp: String(Date.UTC(2026, 11, 10, 9, 30)) } } }] },
};

test('big holder moves page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/big-holder-moves/`;

  await t.test('big moves of a token: a sell and a buy, sizes, times, further back; read calls only', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers });
    await page.goto(base);
    await page.fill('#address', T);
    await page.click('#check');
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#status'), /Read 2,000 history entries: 2 big moves\./);
    const rows = await page.$$eval('#rows tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)));
    assert.deepEqual(rows.map((r) => r.slice(0, 3)), [
      ['2026-12-10 09:30', 'Into a pool: most likely a sell', '40,000 KOINDX (4.00%)'],
      ['2026-12-10 09:30', 'Out of a pool: most likely a buy', '10,000 KOINDX (1.00%)'],
    ]);
    assert.match(rows[0][3], /A Few Pools/);
    assert.match(await page.textContent('#summary'), /1\s*Into a pool/);
    assert.match(await page.textContent('#summary'), /Big holders sold [\d.]+% of all \S+ into pools and bought [\d.]+%\./, 'the answer in one line, first');
    assert.match(await page.textContent('#summary > :first-child'), /^What this means: /, 'the answer in words comes before the numbers');
    assert.equal(await page.getAttribute('#rows tr:first-child td:nth-child(3)', 'data-label'), 'Amount', 'on a phone each cell names its column');
    await page.selectOption('#min', '0.05');
    assert.equal(await page.locator('#rows tr').count(), 0);
    assert.match(await page.textContent('#summary'), /in what was read\. Try a smaller size, or read further back/);
    await page.selectOption('#min', '0.005');
    await page.click('#more');
    assert.deepEqual(await page.$$eval('#check, #check-all, #pick', (all) => all.map((b) => b.disabled)), [true, true, true], 'one read at a time');
    await page.waitForFunction(() => /That is the whole history/.test(document.querySelector('#status').textContent));
    assert.equal(await page.locator('#rows tr').count(), 3);
    assert.ok(await page.locator('#more').isHidden());
    assert.match(page.url(), new RegExp(`token=${T}`));
    for (const c of node.calls) assert.ok(READ_METHODS.includes(c.method), c.method);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await page.close();
  });

  await t.test('picking a token from the list starts by itself, one read at a time; the example goes away', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers });
    await page.goto(base);
    await page.waitForSelector('#pick option:nth-child(2)', { state: 'attached' });
    assert.ok(await page.locator('.sample').isVisible());
    await page.evaluate((v) => document.getElementById('pick').append(new Option('Test token', v)), T);
    await page.selectOption('#pick', T);
    assert.ok(await page.isDisabled('#pick'), 'a second pick waits');
    await page.waitForSelector('#result:not([hidden])');
    assert.equal(await page.inputValue('#address'), T);
    assert.ok(await page.locator('.sample').isHidden());
    await page.waitForFunction(() => !document.getElementById('pick').disabled);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('every known token at once: who is selling, one press to its moves, and an unread token is named', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
    await pretendNode(page, { site, answers: { ...answers,
      'account_history.get_account_history': (p) => {
        if (p.address === KOIN) throw new Error('busy');
        return p.address === T ? answers['account_history.get_account_history'](p) : { values: [{ trx: { transaction: { id: TX(1) }, receipt: { events: [] } } }] };
      } } });
    await page.goto(base);
    // One token first: its answer never comes back beside the answer for all, whatever is pressed meanwhile.
    await page.fill('#address', T);
    await page.click('#check');
    await page.waitForSelector('#result:not([hidden])');
    await page.waitForFunction(() => !document.getElementById('check-all').disabled);
    await page.click('#check-all');
    await page.selectOption('#min', '0.05');
    await page.press('#address', 'Enter');
    await page.waitForSelector('#all:not([hidden])', { timeout: 60_000 });
    assert.match(await page.textContent('#all-says'), /a move of 0\.5% or more/, 'the size it was started with');
    await page.selectOption('#min', '0.005');
    assert.ok(await page.isHidden('#result'));
    assert.match(await page.textContent('#all-says'), /^Big holders sold more than they bought of one token: KOINDX\./);
    assert.match(await page.textContent('#all-says'), /Looked at the newest moves of 34 tokens: 1 had a move/);
    assert.match(await page.textContent('#status'), /1 could not be read: KOIN\./);
    assert.ok(await page.locator('.sample').isHidden());
    await page.click('#all-rows button');
    await page.waitForSelector('#result:not([hidden])');
    assert.ok(await page.isHidden('#all'));
    assert.equal(await page.inputValue('#address'), T);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });

  await t.test('no big move in the whole history: never told to read further back', async () => {
    const page = await browser.newPage();
    const one = [{ trx: { transaction: { id: TX(1) }, receipt: { events: [transfer(A, B, 10)] } } }];
    await pretendNode(page, { site, answers: { ...answers, 'account_history.get_account_history': () => ({ values: one }) } });
    await page.goto(`${base}?token=${T}`);
    await page.waitForSelector('#result:not([hidden])');
    await page.waitForFunction(() => /That is the whole history/.test(document.querySelector('#status').textContent));
    assert.match(await page.textContent('#summary'), /in its whole history\. Try a smaller size\./);
    assert.doesNotMatch(await page.textContent('#summary'), /further back/);
    await page.close();
  });

  await t.test('a sell into a real KoinDX pool counts as a sell', async () => {
    const page = await browser.newPage();
    const KOINDX_POOL = '14U6hjB6mdDj3HtHiT2Cgjmv2TfKmcveXR'; // KOINDX and KOIN, from site/known-contracts/koindx-pairs.json
    const one = [{ seq_num: '1', trx: { transaction: { id: TX(1) }, receipt: { events: [transfer(A, KOINDX_POOL, 40_000)] } } }];
    await pretendNode(page, { site, answers: { ...answers, 'account_history.get_account_history': { values: one } } });
    await page.goto(`${base}?token=${T}`);
    await page.waitForSelector('#result:not([hidden])');
    assert.equal(await page.textContent('#rows tr td:nth-child(2)'), 'Into a pool: most likely a sell');
    assert.match(await page.textContent('#summary'), /When big holders sell more than they buy, the price can go down/);
    await page.close();
  });

  await t.test('the KoinDX pool list does not load: the answer says so and is not green', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site, answers });
    await page.route(/koindx-pairs\.json/, (route) => route.abort());
    await page.goto(`${base}?token=${T}`);
    await page.waitForSelector('#result:not([hidden])');
    assert.match(await page.textContent('#summary'), /The list of KoinDX pools did not load/);
    assert.doesNotMatch(await page.textContent('#summary'), /No big rush/);
    assert.equal(await page.locator('#summary .meaning-warn').count(), 1);
    await page.close();
  });

  await t.test('not a token, and no node: plain words', async () => {
    const page = await browser.newPage();
    await pretendNode(page, { site, answers: { ...answers, 'chain.read_contract': () => { throw new Error('contract not found'); } } });
    await page.goto(`${base}?token=${A}`);
    await page.waitForSelector('#status.bad');
    assert.ok(await page.locator('#result').isHidden());
    await page.close();
    const p2 = await browser.newPage();
    await pretendNode(p2, { site, down: ['https://api.koinos.io', 'https://api.koinosblocks.com'] });
    await p2.goto(`${base}?token=${T}`);
    await p2.waitForFunction(() => /Could not reach a Koinos node/.test(document.querySelector('#status').textContent));
    await p2.close();
  });
});
