// Spam token filter (item 141) in a real browser (Chromium): the portfolio and the wallet history hide junk tokens
// airdropped to a wallet, with a switch to show them. A pretend local test chain answers; never mainnet.
// Not part of "npm test". Run it with:  npm run test:spam-filter  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { base58Decode, base64ToBytes, base58Encode, bytesToBase64url, decodeFields } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const LOCAL = 'http://127.0.0.1:8280';
const ME = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';
const SPAMMER = '1Mpmf2ERhjYpX7CCiM11WERuM4j17uT1sr';
const GOOD = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
const JUNK = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const TOKENS = { [GOOD]: ['GOOD', 'Good token', 500_000_000n], [JUNK]: ['CLAIM', 'Visit koinbonus.xyz', 100_000_000_000n] };
const TX = (n) => `0x1220${String(n).padStart(64, '0')}`;
const transfer = (token, from, to, v) => ({ source: token, name: 'token.transfer_event', impacted: [to, from], data: bytesToBase64url(encodeMessage([[1, base58Decode(from)], [2, base58Decode(to)], [3, BigInt(v)]])) });
const text = (s) => bytesToBase64url(encodeMessage([[1, new TextEncoder().encode(s)]]));
const num = (n) => bytesToBase64url(n ? encodeMessage([[1, BigInt(n)]]) : new Uint8Array());
const ENTRIES = [
  { seq_num: '2', trx: { transaction: { id: TX(2), header: { payer: SPAMMER }, operations: [] }, receipt: { events: [transfer(JUNK, SPAMMER, ME, 100_000_000_000)] } } },
  { seq_num: '1', trx: { transaction: { id: TX(1), header: { payer: GOOD }, operations: [] }, receipt: { events: [transfer(GOOD, GOOD, ME, 500_000_000)] } } },
];
const answers = {
  'chain.get_chain_id': { chain_id: 'EiAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==' },
  'account_history.get_account_history': (p) => (p.address === ME ? { values: ENTRIES.filter((e) => Number(e.seq_num) <= Number(p.seq_num ?? 99)).slice(0, p.limit) } : {}),
  'chain.read_contract': (p) => {
    const t = TOKENS[p.contract_id];
    if (!t) throw new Error('contract not found');
    if (p.entry_point === 0xb76a7ca1) return { result: text(t[0]) };
    if (p.entry_point === 0x82a3537f) return { result: text(t[1]) };
    if (p.entry_point === 0xee80fd2f) return { result: num(8) };
    if (p.entry_point === 0x5c721497) return { result: num(base58Encode(decodeFields(base64ToBytes(p.args))[1][0]) === ME ? t[2] : 0) };
    return { result: num(0) };
  },
  'transaction_store.get_transactions_by_id': (p) => ({ transactions: p.transaction_ids.map((id) => ({ transaction: { id }, containing_blocks: ['0xb'] })) }),
  'block_store.get_blocks_by_id': { block_items: [{ block_id: '0xb', block_height: '10', block: { header: { timestamp: '1765000000000', height: '10' } } }] },
};

test('spam token filter in the portfolio and the wallet history', { timeout: 5 * 60_000 }, async (t) => {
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

  await t.test('portfolio: the junk token is hidden, Show hidden shows it, Not junk keeps it', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, nodes: [LOCAL], answers });
    await page.goto(`${site}/portfolio/?network=local`);
    await page.fill('#owners', ME);
    await page.click('#show');
    await page.waitForSelector('#results:not([hidden])');
    const tokens = () => page.$$eval('#rows tr:not(.note) td:first-child strong', (s) => s.map((x) => x.textContent));
    assert.deepEqual(await tokens(), ['GOOD']);
    assert.match(await page.textContent('#spam-count'), /1 junk token hidden/);
    await page.check('#show-spam');
    assert.deepEqual(await tokens(), ['GOOD', 'CLAIM']);
    assert.match(await page.textContent('#rows'), /Hidden as junk: Its name is a web address/);
    await page.click('#rows button:has-text("Not junk")');
    assert.ok(await page.locator('#spam-line').isHidden(), 'nothing hidden any more');
    assert.deepEqual((await tokens()).sort(), ['CLAIM', 'GOOD']);
    // Kept in this browser: reading again shows it with no switch.
    await page.reload();
    await page.fill('#owners', ME);
    await page.click('#show');
    await page.waitForSelector('#results:not([hidden])');
    assert.deepEqual((await tokens()).sort(), ['CLAIM', 'GOOD']);
    assert.equal(await page.evaluate(() => localStorage.getItem('koinos-tools.not-spam')), JSON.stringify([JUNK]));
    assert.deepEqual(seen.errors, []);
    await context.close();
  });

  await t.test('wallet history: the junk airdrop entry is hidden until the box is ticked', async () => {
    const page = await browser.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, nodes: [LOCAL], answers });
    await page.goto(`${site}/wallet-history/?network=local`);
    await page.fill('#owner', ME);
    await page.click('#show');
    await page.waitForSelector('#results:not([hidden])');
    await page.waitForSelector('#items li.finding');
    assert.equal(await page.locator('#items li.finding').count(), 1);
    assert.match(await page.textContent('#items'), /GOOD/);
    assert.match(await page.textContent('#spam-line'), /1 entry with only junk tokens sent to this wallet hidden/);
    await page.check('#show-spam');
    assert.equal(await page.locator('#items li.finding').count(), 2);
    assert.match(await page.textContent('#items'), /CLAIM/);
    assert.deepEqual(seen.errors, []);
    await page.close();
  });
});
