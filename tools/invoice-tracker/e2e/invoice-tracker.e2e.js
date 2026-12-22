// The Invoice tracker page in a real browser (Chromium), against a pretend node: never mainnet.
// Not part of "npm test". Run it with:  npm run test:invoice-tracker  (needs Playwright's Chromium).
// History answers use the real account history layout (Pay me links test helpers).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { buildSite } from '../../../scripts/build-site.js';
import { createSiteServer } from '../../../scripts/serve.js';
import { pretendNode, watchPage } from '../../kit/testing/pretend-node.js';
import { memoFor, readRequestLink } from '../../pay-links/src/request.js';
import { payEntry } from '../../pay-links/test/helpers.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';

const SITE = fileURLToPath(new URL('../../../site/', import.meta.url));
const ME = addressFrom('invoice-e2e-me');
const CLIENT = addressFrom('invoice-e2e-client');
const E8 = 100000000n;

function historyAnswer(entries) {
  return (params) => {
    const list = [...(params.address === ME ? entries : [])].sort((a, b) => Number(b.seq_num) - Number(a.seq_num));
    const before = params.seq_num === undefined ? Infinity : Number(params.seq_num);
    return { values: list.filter((e) => Number(e.seq_num) <= before).slice(0, params.limit) };
  };
}

async function fillInvoice(page, { billTo, lines, payTo, payAmount, due }) {
  await page.fill('#bill-to', billTo);
  if (due) await page.fill('#due', due);
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) await page.click('#add-line');
    const row = page.locator('#lines tr').nth(i);
    await row.locator('input').nth(0).fill(lines[i][0]);
    await row.locator('input').nth(1).fill(lines[i][1]);
    await row.locator('input').nth(2).fill(lines[i][2]);
  }
  if (payTo) {
    await page.click('#koin-box summary');
    await page.fill('#pay-to', payTo);
    await page.fill('#pay-amount', payAmount);
  }
}

test('invoice-tracker page', { timeout: 5 * 60_000 }, async (t) => {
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
  const base = `${site}/invoice-tracker/`;

  await t.test('make, print view, mark paid by hand, kept after a reload, no node read', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    const node = await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    assert.match(await page.inputValue('#number'), /^\d{4}-001$/);
    await fillInvoice(page, { billTo: 'Sam\'s Bakery <b>', lines: [['Logo', '1', '250'], ['Flyers', '2.5', '40.10']] });
    assert.equal(await page.textContent('#total'), '350.25 USD');
    assert.match(await page.textContent('#look-paper'), /Total 350\.25 USD/, 'the invoice fills in beside the form');
    assert.equal(await page.textContent('#look .sample-tag'), 'Your invoice so far');
    assert.equal(await page.locator('#look h2').count(), 0, 'a picture, not a heading on the page');
    await page.click('#save');
    await page.waitForSelector('#paper-box:not([hidden])');
    const paper = await page.textContent('#paper');
    assert.match(paper, /Sam's Bakery <b>/, 'shown as text');
    assert.match(paper, /Total 350\.25 USD/);
    assert.equal(await page.locator('#paper b').count(), 0);
    assert.ok(await page.locator('#copy-link').isHidden());
    assert.match(await page.getAttribute('#copy-text', 'data-copy-text'), /Flyers: 2\.5 x 40\.10 = 100\.25 USD/);
    assert.match(await page.inputValue('#number'), /^\d{4}-002$/, 'next number ready');
    await page.click('#list button:has-text("Mark paid")');
    await page.waitForFunction(() => /Paid/.test(document.querySelector('#list').textContent));
    await page.reload();
    await page.waitForSelector('#list-table:not([hidden])');
    assert.match(await page.textContent('#list'), /Sam's Bakery[\s\S]*350\.25 USD[\s\S]*Paid/);
    await page.evaluate(() => { window.print = () => { window.printed = true; }; });
    await page.click('#list button:has-text("Open")');
    await page.click('#print');
    assert.equal(await page.evaluate(() => window.printed), true);
    assert.equal(await page.evaluate(() => document.querySelector('#paper').classList.contains('printing')), true);
    assert.equal(node.calls.length, 0);
    assert.deepEqual(seen.errors, []);
    assert.deepEqual(seen.dialogs, []);
    await context.close();
  });

  await t.test('a KOIN invoice: Pay me link, part paid then paid from the chain, history reads only', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const seen = watchPage(page);
    const history = [];
    // The payment was made on 2 December, whatever day it is checked.
    const PAID_BLOCK = `0x1220${'ab'.repeat(32)}`;
    const node = await pretendNode(page, { site, answers: {
      'account_history.get_account_history': historyAnswer(history),
      'transaction_store.get_transactions_by_id': ({ transaction_ids: ids }) => ({ transactions: ids.map((id) => ({ transaction: { id }, containing_blocks: [PAID_BLOCK] })) }),
      'block_store.get_blocks_by_id': () => ({ block_items: [{ block_id: PAID_BLOCK, block_height: '5', block: { header: { timestamp: String(Date.UTC(2026, 11, 2, 12)) } } }] }),
    } });
    await page.goto(base);
    await fillInvoice(page, { billTo: 'Lee', lines: [['Lessons', '4', '25']], payTo: ME, payAmount: '100' });
    await page.click('#save');
    await page.waitForSelector('#copy-link:not([hidden])');
    const link = await page.getAttribute('#copy-link', 'data-copy-text');
    assert.ok(link.startsWith(`${site}/pay-links/?`), link);
    const req = await readRequestLink(new URL(link).search);
    assert.equal(req.to, ME);
    assert.equal(req.amount, '100');
    history.push(await payEntry(1, { from: CLIENT, to: ME, value: 40n * E8, memo: memoFor(req.id) }));
    await page.click('#check');
    await page.waitForFunction(() => /No new payments/.test(document.querySelector('#list-status').textContent));
    assert.match(await page.textContent('#list'), /Part paid[\s\S]*40\.00 of 100 KOIN/);
    history.push(await payEntry(2, { from: CLIENT, to: ME, value: 60n * E8, memo: memoFor(req.id) }));
    await page.click('#check');
    await page.waitForFunction(() => /1 invoice\(s\) are now paid/.test(document.querySelector('#list-status').textContent));
    assert.match(await page.textContent('#list'), /Paid/);
    assert.match(await page.textContent('#paper'), /Paid/);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('koinos-tools.invoices')).invoices[0].paid.on), '2026-12-02');
    // The history, and the date of the payment that finished it. Reads only.
    for (const c of node.calls) assert.match(c.method, /^(account_history\.get_account_history|transaction_store\.get_transactions_by_id|block_store\.get_blocks_by_id)$/);
    assert.deepEqual(seen.errors, []);
    await context.close();
  });

  await t.test('mistakes in plain words; a saved file opens on another device; delete asks twice', async () => {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    await page.click('#save');
    await page.waitForFunction(() => /Say who the invoice is for/.test(document.querySelector('#status').textContent));
    await fillInvoice(page, { billTo: 'Ana', lines: [['Cake', '1', '1,000']] });
    await page.click('#save');
    await page.waitForFunction(() => /leave out commas/.test(document.querySelector('#status').textContent));
    await page.locator('#lines tr input').nth(2).fill('80');
    await page.click('#save');
    await page.waitForSelector('#list-table:not([hidden])');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-file')]);
    const file = await download.path();
    const other = await (await browser.newContext()).newPage();
    await pretendNode(other, { site, answers: {} });
    await other.goto(base);
    await other.setInputFiles('#open-file', file);
    await other.waitForFunction(() => /Added 1 invoice/.test(document.querySelector('#list-status').textContent));
    assert.match(await other.textContent('#list'), /Ana[\s\S]*80\.00 USD/);
    // Upgrade pass: a file dropped on the list box goes in as if picked (shared drop-files.js).
    const listText = await (await import('node:fs/promises')).readFile(file, 'utf8');
    const third = await (await browser.newContext()).newPage();
    await pretendNode(third, { site, answers: {} });
    await third.goto(base);
    await third.waitForSelector('.drop-zone');
    await third.evaluate((text) => {
      const zone = document.getElementById('open-file').closest('.drop-zone');
      const dt = new DataTransfer();
      dt.items.add(new File([text], 'list.json', { type: 'application/json' }));
      zone.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true }));
      zone.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    }, listText);
    await third.waitForFunction(() => /Added 1 invoice/.test(document.querySelector('#list-status').textContent));
    assert.equal(await third.evaluate(() => document.querySelector('.drop-over')), null);
    await other.setInputFiles('#open-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"nope":1}') });
    await other.waitForFunction(() => /not an invoice list/.test(document.querySelector('#list-status').textContent));
    // Upgrades: what is still to come in, a reminder to copy, and Copy as new.
    assert.match(await page.textContent('#summary'), /Still to come in: 80\.00 USD\./);
    assert.match(await page.getAttribute('#list button:has-text("Copy reminder")', 'data-copy-text'), /^Hi Ana,\n\nA friendly reminder about invoice \S+ for 80\.00 USD\./);
    await page.click('#list button:has-text("Copy as new")');
    assert.equal(await page.inputValue('#bill-to'), 'Ana');
    assert.equal(await page.locator('#lines tr input').nth(0).inputValue(), 'Cake');
    assert.match(await page.textContent('#status'), /Copied from/);
    await page.click('#list button:has-text("Delete")');
    assert.equal(await page.locator('#list tr').count(), 1, 'first press only asks');
    await page.click('#list button:has-text("Sure? Delete")');
    await page.waitForSelector('#list-table[hidden]', { state: 'attached' });
    await context.close();
  });

  await t.test('nothing is lost: a wallet address in the closed KOIN part, a damaged list, two tabs, a phone screen', async () => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
    const page = await context.newPage();
    const seen = watchPage(page);
    await pretendNode(page, { site, answers: {} });
    await page.goto(base);
    // Connect wallet fills the address while "Get paid in KOIN" stays closed: a plain USD invoice still saves.
    await page.evaluate((a) => { document.querySelector('#pay-to').value = a; }, ME);
    await fillInvoice(page, { billTo: 'Ana', lines: [['Cake', '1', '80']] });
    const box = await page.locator('#lines input').nth(0).boundingBox();
    assert.ok(box.width > 250, `the description box is wide on a phone (${box.width}px)`);
    assert.ok(await page.locator('#list-table').isHidden(), 'no empty table headings');
    await page.click('#save');
    await page.waitForFunction(() => /saved/.test(document.querySelector('#status').textContent));
    assert.ok(await page.locator('#copy-link').isHidden());
    // Opened, with no amount: a clear message.
    await page.click('#koin-box summary');
    await page.evaluate((a) => { document.querySelector('#pay-to').value = a; }, ME);
    await fillInvoice(page, { billTo: 'Ben', lines: [['Pie', '1', '9']] });
    await page.click('#save');
    await page.waitForFunction(() => /Type the amount in KOIN/.test(document.querySelector('#status').textContent));
    // A second tab sees what the first one saved, so it cannot write over it.
    const second = await context.newPage();
    await pretendNode(second, { site, answers: {} });
    await second.goto(base);
    await page.fill('#pay-amount', '7');
    await page.click('#save');
    await second.waitForFunction(() => document.querySelectorAll('#list tr').length === 2);
    // A list that cannot be read is put aside, not thrown away.
    await page.evaluate(() => localStorage.setItem('koinos-tools.invoices', '{"broken'));
    await page.reload();
    await page.waitForFunction(() => /could not be read/.test(document.querySelector('#list-status').textContent));
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-damaged')]);
    assert.equal(await (await import('node:fs/promises')).readFile(await download.path(), 'utf8'), '{"broken');
    assert.deepEqual(seen.errors, []);
    await context.close();
  });
});
