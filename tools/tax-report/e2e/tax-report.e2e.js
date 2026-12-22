// The Yearly tax report page in a real browser (Chromium), against a pretend Koinos mainnet node holding a made-up
// wallet history (swaps, a payment, an airdrop, a failed transaction, entries from the year before). Never mainnet.
// Not part of "npm test". Run it with:  npm run test:tax-report  (needs Playwright's Chromium).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage, MAINNET_CHAIN_ID } from '../../wallet-scanner/src/scanner.js';
import { addr } from '../../wallet-scanner/test/fake-node.js';
import { NICKNAMES_MAINNET } from '../../names/src/names.js';
import { KOINLY_COLUMNS } from '../src/tax-report.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
const ME = addr('me');
const FRIEND = addr('friend');
const FAKE = addr('junk-token');
const POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const ev = (source, name, fields) => ({ source, name, data: bytesToBase64url(encodeMessage(fields)), impacted: [ME] });
const transfer = (token, from, to, value) => ev(token, 'token.transfer_event', [[1, base58Decode(from)], [2, base58Decode(to)], [3, BigInt(value)]]);
const mint = (token, to, value) => ev(token, 'token.mint_event', [[1, base58Decode(to)], [2, BigInt(value)]]);
const txId = (n) => `0x1220${n.toString(16).padStart(64, '0')}`;
const blockId = (n) => `0x1220${(n + 1000).toString(16).padStart(64, '0')}`;
const Y = new Date().getUTCFullYear() - 1;
const at = (month, day) => Date.UTC(Y, month - 1, day, 12);

// seq, time, payer, events, reverted
const ENTRIES = [
  [8, at(12, 1), FRIEND, [transfer(FAKE, FRIEND, ME, 900_000_000)], false], // junk: a token named like a web address
  // A swap split over two routes: still one trade.
  [7, at(11, 20), ME, [transfer(KOIN, ME, POOL, 600_000_000), transfer(KOIN, ME, FRIEND, 400_000_000), transfer(UP, POOL, ME, 150_000_000), transfer(UP, FRIEND, ME, 50_000_000)], false],
  [6, at(9, 1), ME, [transfer(KOIN, ME, FRIEND, 500_000_000)], true],
  [5, at(6, 1), FRIEND, [transfer(KOIN, FRIEND, ME, 250_000_000)], false],
  [4, at(3, 3), ME, [mint(UP, ME, 100_000_000)], false],
  [3, at(1, 1) - 3600_000 * 13, ME, [transfer(KOIN, ME, FRIEND, 1)], false], // the year before
  [2, at(1, 1) - 3600_000 * 400, ME, [transfer(KOIN, ME, FRIEND, 2)], false],
];
const values = ENTRIES.map(([seq, , payer, events, reverted]) => ({
  seq_num: String(seq),
  trx: { transaction: { id: txId(seq), header: { payer }, operations: [{ call_contract: { contract_id: KOIN, entry_point: 0x27f576ca, args: '' } }] }, receipt: { reverted, rc_used: '1000', events } },
}));

function answer(method, params, calls) {
  calls.push(method);
  if (method === 'chain.get_chain_id') return { chain_id: MAINNET_CHAIN_ID };
  if (method === 'account_history.get_account_history') {
    const from = params.seq_num === undefined ? Infinity : Number(params.seq_num);
    return { values: values.filter((v) => Number(v.seq_num) <= from).slice(0, params.limit) };
  }
  if (method === 'transaction_store.get_transactions_by_id') {
    return { transactions: params.transaction_ids.map((id) => ({ transaction: { id }, containing_blocks: [blockId(Number.parseInt(id.slice(6), 16))] })) };
  }
  if (method === 'block_store.get_blocks_by_id') {
    return { block_items: params.block_ids.map((b) => {
      const seq = Number.parseInt(b.slice(6), 16) - 1000;
      return { block_id: b, block_height: String(1000 + seq), block: { header: { timestamp: String(ENTRIES.find((e) => e[0] === seq)[1]), height: String(1000 + seq) } } };
    }) };
  }
  if (method === 'chain.read_contract') {
    const text = { 0xb76a7ca1: 'FREE.top', 0x82a3537f: 'claim at free.top' }[params.entry_point];
    // The Nicknames contract: @my-shop is this wallet.
    if (params.contract_id === NICKNAMES_MAINNET) return { result: bytesToBase64url(encodeMessage([[1, base58Decode(ME)]])) };
    if (params.contract_id !== FAKE) throw new Error('not needed');
    return { result: bytesToBase64url(encodeMessage(text ? [[1, new TextEncoder().encode(text)]] : [[1, 8n]])) };
  }
  throw new Error(`unexpected ${method}`);
}

test('yearly tax report page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `http://127.0.0.1:${port}/tax-report/`;

  async function open(query) {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    const calls = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => { errors.push(`dialog ${d.message()}`); d.dismiss(); });
    await page.route('**/*', (route) => (route.request().url().startsWith(`http://127.0.0.1:${port}`) ? route.continue() : route.abort('internetdisconnected')));
    await page.route('https://api.koinos.io/**', async (route) => {
      const { method, params } = JSON.parse(route.request().postData());
      let body;
      try {
        body = { jsonrpc: '2.0', id: 1, result: answer(method, params, calls) };
      } catch (e) {
        body = { jsonrpc: '2.0', id: 1, error: { message: e.message } };
      }
      return route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
    });
    await page.goto(base + query);
    return { page, errors, calls, context };
  }

  await t.test('a year: the right rows, the year before left out, failed left out; read calls only', async () => {
    const { page, errors, calls, context } = await open(`?address=${ME}&year=${Y}`);
    await page.waitForSelector('#result:not([hidden])', { timeout: 60_000 });
    const rows = await page.$$eval('#rows tr', (trs) => trs.map((tr) => [...tr.children].map((td) => td.textContent)));
    assert.deepEqual(rows.map((r) => [r[1], r[2], r[3], r[4]]), [
      ['Received new tokens', '', '1 UP', ''],
      ['Received', '', '2.5 KOIN', '2.5'],
      ['Swap or trade', '10 KOIN', '2 UP', '10'],
    ]);
    assert.match(await page.textContent('#status'), new RegExp(`Done: 3 rows for ${Y}`));
    assert.ok(calls.every((m) => ['chain.get_chain_id', 'account_history.get_account_history', 'transaction_store.get_transactions_by_id', 'block_store.get_blocks_by_id', 'chain.read_contract'].includes(m)), calls.join());
    assert.equal(await page.textContent('#ready-big'), `Your ${Y} file is ready: 3 entries`, 'the answer comes first');
    assert.equal(await page.getAttribute('#ready', 'class'), 'answer good');
    assert.match(await page.textContent('#ready-notes'), /1 row of junk tokens left out/);
    assert.ok(await page.locator('#ready-check').isVisible(), 'the Koinly caution is not folded away');
    assert.match(await page.textContent('#ready-who'), new RegExp(ME));
    await page.uncheck('#skip-junk');
    assert.equal(await page.locator('#rows tr').count(), 4, 'unticked: the junk is listed too');
    await page.check('#skip-junk');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-koinly')]);
    assert.equal(download.suggestedFilename(), `koinos-${Y}-koinly-${ME}.csv`);
    const csv = readFileSync(await download.path(), 'utf8').trim().split('\r\n');
    assert.equal(csv[0], KOINLY_COLUMNS.join(','));
    assert.equal(csv.length, 4);
    assert.match(csv[3], new RegExp(`^${Y}-11-20 12:00:00,10,KOIN,2,UP:${UP},,,,,,`));
    const [plain] = await Promise.all([page.waitForEvent('download'), page.click('#save-plain')]);
    assert.match(readFileSync(await plain.path(), 'utf8'), /Swap or trade/);
    await page.fill('#address', 'hello');
    await page.click('#make');
    await page.waitForFunction(() => /Check for a typo/.test(document.querySelector('#status').textContent));
    assert.ok(await page.isHidden('#result'), 'the last wallet\'s report does not stay');
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test('an @name works too: it becomes its address', async () => {
    const { page, errors, context } = await open(`?year=${Y}`);
    await page.fill('#address', '@my-shop');
    await page.click('#make');
    await page.waitForSelector('#result:not([hidden])', { timeout: 60_000 });
    assert.equal(await page.inputValue('#address'), ME);
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test('the box changed while an @name is looked up: no report lands under another wallet', async () => {
    const { page, errors, context } = await open(`?year=${Y}`);
    let letGo;
    const held = new Promise((r) => { letGo = r; });
    await page.route('https://api.koinos.io/**', async (route) => { await held; return route.fallback(); });
    await page.fill('#address', '@my-shop');
    await page.click('#make');
    await page.waitForFunction(() => /Looking up/.test(document.querySelector('#status').textContent));
    assert.ok(await page.isDisabled('#make'), 'one report at a time, from the look-up on');
    await page.fill('#address', '@someone-else');
    letGo();
    await page.waitForFunction(() => /box changed/.test(document.querySelector('#status').textContent));
    assert.equal(await page.inputValue('#address'), '@someone-else', 'what the person typed stays');
    assert.ok(await page.isHidden('#result'));
    assert.ok(await page.isEnabled('#make'));
    assert.deepEqual(errors, []);
    await context.close();
  });

  await t.test('says so when the scam reports or the token list did not load', async () => {
    for (const path of ['**/report-scam/reports.json', '**/token-list/mainnet.json']) {
      const { page, context } = await open(`?address=${ME}&year=${Y}`);
      await page.route(path, (route) => route.fulfill({ status: 404, body: '' }));
      await page.click('#make');
      await page.waitForSelector('#result:not([hidden])', { timeout: 60_000 });
      assert.match(await page.textContent('#ready-notes'), /did not load, so junk and copied tokens may be in here/, path);
      assert.ok(await page.locator('#ready-notes').isVisible());
      assert.match(await page.textContent('#ready-big'), /but read this first$/);
      assert.equal(await page.getAttribute('#ready', 'class'), 'answer unsure', 'not green');
      await context.close();
    }
  });

  await t.test('a bad address is caught before any node call', async () => {
    const { page, calls, context } = await open('');
    await page.fill('#address', `${ME.slice(0, -1)}0`);
    await page.click('#make');
    await page.waitForFunction(() => /Check for a typo/.test(document.querySelector('#status').textContent));
    assert.equal(calls.length, 0);
    await context.close();
  });
});
